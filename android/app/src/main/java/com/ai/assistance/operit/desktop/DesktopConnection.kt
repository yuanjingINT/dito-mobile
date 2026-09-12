package com.ai.assistance.operit.desktop

import android.content.Context
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** 连接状态 */
sealed class DesktopConnectionState {
    data object Idle : DesktopConnectionState()
    data object Pairing : DesktopConnectionState()
    data object Connecting : DesktopConnectionState()
    data object Connected : DesktopConnectionState()
    data class Failed(val message: String) : DesktopConnectionState()
}

/** 一条聊天消息（远程对话界面用） */
data class DesktopChatMessage(
        val turnId: String,
        val role: Role,
        val text: String,
) {
    enum class Role { USER, ASSISTANT, TOOL, ERROR, STATUS }
}

/**
 * 与 Dito 桌面端的远程聊天连接（经中继 WebSocket）。
 *
 * 协议（payload 层）：
 *  发送 pair.hello / chat.user；接收 pair.ok / chat.delta / chat.tool / chat.end /
 *  chat.error / device.ok / replaced / host.lost。
 * 中继转发信封（forward）由中继实现处理，客户端无感。
 */
class DesktopConnection private constructor(private val context: Context) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val json = Json { ignoreUnknownKeys = true }
    private val client =
            OkHttpClient.Builder()
                    .connectTimeout(15, TimeUnit.SECONDS)
                    .readTimeout(0, TimeUnit.MILLISECONDS) // 长连接
                    .pingInterval(20, TimeUnit.SECONDS)
                    .build()

    private val wsRef = AtomicReference<WebSocket?>(null)
    private val pairingStore = DesktopPairingStore(context)

    private val _state = MutableStateFlow<DesktopConnectionState>(DesktopConnectionState.Idle)
    val state: StateFlow<DesktopConnectionState> = _state.asStateFlow()

    private val _messages = MutableStateFlow<List<DesktopChatMessage>>(emptyList())
    val messages: StateFlow<List<DesktopChatMessage>> = _messages.asStateFlow()

    private val _pairing = MutableStateFlow<DesktopPairing?>(null)
    val pairing: StateFlow<DesktopPairing?> = _pairing.asStateFlow()

    /** 配对成功回调（供 MCP 工具安装等使用） */
    var onPaired: ((DesktopPairing) -> Unit)? = null

    private var reconnectAttempt = 0
    @Volatile private var closedByUser = false

    init {
        _pairing.value = pairingStore.load()
    }

    fun ensureLoaded(): DesktopPairing? = _pairing.value ?: pairingStore.load().also { _pairing.value = it }

    /** 用配对 URL 发起首次配对 */
    fun startPairing(pairingUrl: String) {
        val parsed = DesktopPairing.fromPairingUrl(pairingUrl)
        if (parsed == null) {
            _state.value = DesktopConnectionState.Failed("无法识别配对链接，请检查内容")
            return
        }
        closedByUser = false
        _messages.value = emptyList()
        _state.value = DesktopConnectionState.Pairing
        connect(parsed)
    }

    /** 以已配对设备身份重连 */
    fun connectIfPaired(): Boolean {
        val existing = ensureLoaded() ?: return false
        if (!existing.isPaired) return false
        closedByUser = false
        _state.value = DesktopConnectionState.Connecting
        connect(existing)
        return true
    }

    fun disconnect() {
        closedByUser = true
        wsRef.get()?.close(1000, "bye")
        wsRef.set(null)
        _state.value = DesktopConnectionState.Idle
    }

    /** 解除配对（同时清掉本地令牌） */
    fun unpair() {
        disconnect()
        pairingStore.clear()
        _pairing.value = null
        _messages.value = emptyList()
    }

    /** 语音消息：桌面端 MiMo/whisper ASR 后走正常对话流程 */
    fun sendVoice(audioBase64: String, mime: String) {
        if (audioBase64.isBlank()) return
        append(DesktopChatMessage(UUID.randomUUID().toString(), DesktopChatMessage.Role.USER, "🎙（语音）"))
        send(
                buildJsonObject {
                    put("type", JsonPrimitive("chat.voice"))
                    put("id", JsonPrimitive(UUID.randomUUID().toString()))
                    put("mime", JsonPrimitive(mime))
                    put("audioB64", JsonPrimitive(audioBase64))
                }
        )
    }

    fun sendChat(text: String) {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return
        val turnId = UUID.randomUUID().toString()
        append(DesktopChatMessage(turnId, DesktopChatMessage.Role.USER, trimmed))
        send(
                buildJsonObject {
                    put("type", JsonPrimitive("chat.user"))
                    put("id", JsonPrimitive(turnId))
                    put("text", JsonPrimitive(trimmed))
                }
        )
    }

    // ── 内部实现 ────────────────────────────────────────────────────

    private fun connect(pairing: DesktopPairing) {
        val request = Request.Builder().url(pairing.wsUrl()).build()
        val ws = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                wsRef.set(webSocket)
                if (pairing.isPaired) {
                    _state.value = DesktopConnectionState.Connected
                    appendStatus("已连接到电脑")
                } else {
                    _state.value = DesktopConnectionState.Pairing
                    send(
                            buildJsonObject {
                                put("type", JsonPrimitive("pair.hello"))
                                put("name", JsonPrimitive(android.os.Build.MODEL ?: "Android 手机"))
                                put("platform", JsonPrimitive("android"))
                            }
                    )
                }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                handleMessage(pairing, text)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (!closedByUser) scheduleReconnect(pairing)
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (closedByUser) return
                Log.e(TAG, "desktop connection failed", t)
                val wasPairing = _state.value is DesktopConnectionState.Pairing
                if (wasPairing) {
                    _state.value = DesktopConnectionState.Failed("连接中继失败：${t.message ?: "网络错误"}")
                } else {
                    appendStatus("连接断开，正在重连…")
                    scheduleReconnect(pairing)
                }
            }
        })
        wsRef.set(ws)
    }

    private fun scheduleReconnect(pairing: DesktopPairing) {
        val attempt = ++reconnectAttempt
        val backoff = (3L shl attempt.coerceAtMost(4)).coerceAtMost(30_000L)
        _state.value = DesktopConnectionState.Connecting
        scope.launch {
            delay(backoff)
            if (isActive && !closedByUser) connect(pairing)
        }
    }

    /** 安全取字符串字段（缺失 / null / 类型不符一律返回 null，不抛异常） */
    private fun JsonObject.str(key: String): String? =
            (this[key] as? JsonPrimitive)?.contentOrNull

    private fun handleMessage(pairing: DesktopPairing, raw: String) {
        val obj = try {
            json.parseToJsonElement(raw) as? JsonObject ?: return
        } catch (_: Exception) {
            return
        }
        val type = (obj["type"] as? JsonPrimitive)?.contentOrNull ?: return

        when (type) {
            "pair.ok" -> {
                val deviceToken = obj.str("deviceToken") ?: return
                val desktopName = (obj["desktop"] as? JsonObject)?.let { it.str("name") }
                pairingStore.applyDeviceToken(deviceToken, desktopName)
                val paired = pairing.copy(deviceToken = deviceToken, desktopName = desktopName)
                _pairing.value = paired
                _state.value = DesktopConnectionState.Connected
                reconnectAttempt = 0
                appendStatus("配对成功，已连接到电脑${desktopName?.let { "（$it）" } ?: ""}")
                onPaired?.invoke(paired)
            }
            "pair.rejected" -> {
                _state.value = DesktopConnectionState.Failed("电脑端拒绝了配对")
                closedByUser = true
                wsRef.get()?.close(1000, "rejected")
            }
            "device.ok" -> Unit
            "replaced" -> appendStatus("本连接在其他地方被顶替")
            "host.lost" -> appendStatus("电脑端已断开，等待其重新上线")
            "chat.delta" -> {
                val turnId = obj.str("id") ?: return
                val delta = obj.str("delta") ?: return
                appendDelta(turnId, delta)
            }
            "chat.tool" -> {
                val turnId = obj.str("id") ?: return
                val name = obj.str("name") ?: return
                val args = obj.str("argsShort") ?: ""
                append(DesktopChatMessage(turnId, DesktopChatMessage.Role.TOOL, "⚙ $name $args"))
            }
            "chat.error" -> {
                val turnId = obj.str("id") ?: ""
                val message = obj.str("message") ?: "未知错误"
                append(DesktopChatMessage(turnId, DesktopChatMessage.Role.ERROR, "出错：$message"))
            }
            "chat.end" -> Unit // delta 已累计完整文本
        }
    }

    private fun send(payload: JsonObject): Boolean {
        val ws = wsRef.get() ?: return false
        return ws.send(payload.toString())
    }

    private fun append(message: DesktopChatMessage) {
        _messages.value = _messages.value + message
    }

    private fun appendStatus(text: String) {
        append(DesktopChatMessage(UUID.randomUUID().toString(), DesktopChatMessage.Role.STATUS, text))
    }

    private fun appendDelta(turnId: String, delta: String) {
        val current = _messages.value
        val last = current.lastOrNull()
        if (last != null && last.turnId == turnId && last.role == DesktopChatMessage.Role.ASSISTANT) {
            _messages.value = current.dropLast(1) + last.copy(text = last.text + delta)
        } else {
            _messages.value = current + DesktopChatMessage(turnId, DesktopChatMessage.Role.ASSISTANT, delta)
        }
    }

    companion object {
        private const val TAG = "DesktopConnection"

        @Volatile private var instance: DesktopConnection? = null

        fun getInstance(context: Context): DesktopConnection =
                instance ?: synchronized(this) {
                    instance ?: DesktopConnection(context.applicationContext).also { instance = it }
                }
    }
}
