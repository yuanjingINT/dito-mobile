package com.ai.assistance.operit.desktop

import android.content.Context
import android.content.SharedPreferences
import android.net.Uri

/**
 * 与 Dito 桌面端的配对信息。
 *
 * 配对二维码内容为 URL：https://<relay>/p/<room>?k=<一次性令牌>
 * 配对成功后持有长期 deviceToken（协议见桌面端仓库 docs/protocol.md）。
 */
data class DesktopPairing(
        /** 中继基址，如 https://relay.example.com 或 http://192.168.1.10:8787 */
        val relayBase: String,
        /** 房间 ID（r-xxxxxxxx） */
        val room: String,
        /** 一次性配对令牌（仅首次连接用） */
        val pairToken: String? = null,
        /** 配对成功后换发的长期设备令牌 */
        val deviceToken: String? = null,
        val desktopName: String? = null,
) {
    val isPaired: Boolean
        get() = !deviceToken.isNullOrBlank()

    /** WebSocket 连接地址（优先用 deviceToken 重连） */
    fun wsUrl(): String {
        val wsBase = relayBase.replaceFirst("https://", "wss://").replaceFirst("http://", "ws://")
        val token = deviceToken?.let { "device=$it" } ?: "pair=$pairToken"
        return "$wsBase/ws/$room?$token"
    }

    /** 手机端 MCP 客户端端点：经中继 HTTP 隧道到达桌面 MCP Server */
    fun mcpEndpoint(): String = "$relayBase/t/$room/mcp/"

    companion object {
        /** 从扫码/粘贴的配对 URL 解析 */
        fun fromPairingUrl(text: String): DesktopPairing? {
            val trimmed = text.trim()
            if (!trimmed.contains("/p/")) return null
            return try {
                val uri = Uri.parse(trimmed)
                val room = uri.lastPathSegment ?: return null
                val k = uri.getQueryParameter("k") ?: return null
                if (room.isBlank() || k.isBlank()) return null
                val base = "${uri.scheme ?: "https"}://${uri.host}${if (uri.port != -1) ":${uri.port}" else ""}"
                DesktopPairing(relayBase = base, room = room, pairToken = k)
            } catch (_: Exception) {
                null
            }
        }
    }
}

/** 配对信息持久化（单设备） */
class DesktopPairingStore(context: Context) {
    private val prefs: SharedPreferences =
            context.getSharedPreferences("dito_desktop_pairing", Context.MODE_PRIVATE)

    fun load(): DesktopPairing? {
        val relay = prefs.getString(KEY_RELAY, null) ?: return null
        val room = prefs.getString(KEY_ROOM, null) ?: return null
        return DesktopPairing(
                relayBase = relay,
                room = room,
                deviceToken = prefs.getString(KEY_DEVICE_TOKEN, null),
                desktopName = prefs.getString(KEY_DESKTOP_NAME, null),
        )
    }

    fun save(pairing: DesktopPairing) {
        prefs.edit()
                .putString(KEY_RELAY, pairing.relayBase)
                .putString(KEY_ROOM, pairing.room)
                .putString(KEY_DEVICE_TOKEN, pairing.deviceToken)
                .putString(KEY_DESKTOP_NAME, pairing.desktopName)
                .apply()
    }

    /** 配对成功：保留中继与房间，写入长期令牌 */
    fun applyDeviceToken(deviceToken: String, desktopName: String?) {
        prefs.edit()
                .putString(KEY_DEVICE_TOKEN, deviceToken)
                .putString(KEY_DESKTOP_NAME, desktopName)
                .apply()
    }

    fun clear() {
        prefs.edit().clear().apply()
    }

    private companion object {
        const val KEY_RELAY = "relay_base"
        const val KEY_ROOM = "room"
        const val KEY_DEVICE_TOKEN = "device_token"
        const val KEY_DESKTOP_NAME = "desktop_name"
    }
}
