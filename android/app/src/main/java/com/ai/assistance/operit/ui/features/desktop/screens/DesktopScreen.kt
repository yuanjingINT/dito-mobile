package com.ai.assistance.operit.ui.features.desktop.screens

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.LinkOff
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import android.media.MediaRecorder
import androidx.compose.material.icons.filled.Mic
import com.ai.assistance.operit.desktop.DesktopChatMessage
import com.ai.assistance.operit.desktop.DesktopConnection
import com.ai.assistance.operit.desktop.DesktopConnectionState
import com.ai.assistance.operit.desktop.DesktopToolsInstaller

/**
 * 「电脑」屏幕：扫码/粘贴配对链接连接 Dito 桌面端，与电脑上的 Dito 远程对话。
 */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
fun DesktopScreen(onBackPressed: () -> Unit) {
    val context = LocalContext.current
    val connection = remember { DesktopConnection.getInstance(context) }
    val state by connection.state.collectAsState()
    val messages by connection.messages.collectAsState()
    val pairing by connection.pairing.collectAsState()
    var input by remember { mutableStateOf("") }
    var pairingUrl by remember { mutableStateOf("") }
    var recorder by remember { mutableStateOf<MediaRecorder?>(null) }
    var recording by remember { mutableStateOf(false) }
    var recStartAt by remember { mutableStateOf(0L) }

    fun startRecording() {
        if (recording) return
        try {
            val mr = if (android.os.Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else @Suppress("DEPRECATION") MediaRecorder()
            mr.setAudioSource(MediaRecorder.AudioSource.MIC)
            mr.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            mr.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            mr.setAudioEncodingBitRate(64_000)
            mr.setAudioSamplingRate(16_000)
            val file = java.io.File(context.cacheDir, "dito-voice-${'$'}{System.currentTimeMillis()}.m4a")
            mr.setOutputFile(file.absolutePath)
            mr.prepare()
            mr.start()
            recorder = mr
            recording = true
            recStartAt = System.currentTimeMillis()
        } catch (_: Exception) {
            recording = false
            recorder = null
        }
    }

    fun stopRecording(send: Boolean) {
        val mr = recorder ?: return
        recorder = null
        recording = false
        val duration = System.currentTimeMillis() - recStartAt
        try {
            mr.stop()
        } catch (_: Exception) {
            return
        } finally {
            mr.release()
        }
        if (!send || duration < 600) return
        val target = context.cacheDir.listFiles { f -> f.name.startsWith("dito-voice-") }?.maxByOrNull { it.lastModified() }
        if (target != null && target.length() > 0) {
            val b64 = android.util.Base64.encodeToString(target.readBytes(), android.util.Base64.NO_WRAP)
            connection.sendVoice(b64, "audio/mp4")
            target.delete()
        }
    }
    val listState = rememberLazyListState()

    LaunchedEffect(Unit) {
        connection.onPaired = { pairing ->
            DesktopToolsInstaller.install(context, pairing)
        }
        if (pairing?.isPaired == true && state is DesktopConnectionState.Idle) {
            connection.connectIfPaired()
        }
    }
    LaunchedEffect(messages.size, messages.lastOrNull()?.text) {
        if (messages.isNotEmpty()) listState.animateScrollToItem(messages.size - 1)
    }

    Scaffold(
            topBar = {
                TopAppBar(
                        title = { Text("电脑上的 Dito") },
                        actions = {
                            if (pairing?.isPaired == true) {
                                IconButton(onClick = {
                                    connection.unpair()
                                    DesktopToolsInstaller.remove(context)
                                }) {
                                    Icon(Icons.Default.LinkOff, contentDescription = "解除配对")
                                }
                            }
                        }
                )
            }
    ) { padding ->
        Column(modifier = Modifier.fillMaxSize().padding(padding)) {
            when (val s = state) {
                is DesktopConnectionState.Idle, is DesktopConnectionState.Failed -> PairingPanel(
                        pairingUrl = pairingUrl,
                        onPairingUrlChange = { pairingUrl = it },
                        onConnect = { connection.startPairing(pairingUrl) },
                        error = (s as? DesktopConnectionState.Failed)?.message,
                )
                else -> {
                    ConnectionBanner(state)
                    LazyColumn(
                            state = listState,
                            modifier = Modifier.weight(1f).fillMaxWidth(),
                            contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(messages) { message ->
                            MessageBubble(message)
                        }
                    }
                    Row(
                            modifier = Modifier.fillMaxWidth().imePadding().padding(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                    ) {
                        OutlinedTextField(
                                value = input,
                                onValueChange = { input = it },
                                modifier = Modifier.weight(1f),
                                placeholder = { Text("跟电脑上的 Dito 说点什么…") },
                                maxLines = 4,
                        )
                        Box(
                                modifier = Modifier.combinedClickable(
                                        enabled = state is DesktopConnectionState.Connected,
                                        onClick = { if (recording) stopRecording(send = true) else startRecording() },
                                        onLongClick = { stopRecording(send = false) },
                                ).padding(8.dp),
                        ) {
                            Icon(
                                Icons.Default.Mic,
                                contentDescription = if (recording) "再点发送，长按取消" else "点按说话",
                                tint = if (recording) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        IconButton(
                                onClick = {
                                    connection.sendChat(input)
                                    input = ""
                                },
                                enabled = state is DesktopConnectionState.Connected && input.isNotBlank(),
                        ) {
                            Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "发送")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PairingPanel(
        pairingUrl: String,
        onPairingUrlChange: (String) -> Unit,
        onConnect: () -> Unit,
        error: String?,
) {
    Column(
            modifier = Modifier.fillMaxSize().padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
    ) {
        Icon(
                Icons.Default.Computer,
                contentDescription = null,
                modifier = Modifier.height(64.dp),
                tint = MaterialTheme.colorScheme.primary,
        )
        Spacer(Modifier.height(16.dp))
        Text("连接电脑上的 Dito", style = MaterialTheme.typography.titleLarge)
        Spacer(Modifier.height(8.dp))
        Text(
                "在电脑上运行 dito mobile，终端会显示配对二维码和链接。" +
                        "用手机相机扫码，或把链接粘贴到下面。",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(24.dp))
        OutlinedTextField(
                value = pairingUrl,
                onValueChange = onPairingUrlChange,
                modifier = Modifier.fillMaxWidth(),
                label = { Text("配对链接") },
                placeholder = { Text("https://…/p/r-xxxxxxxx?k=…") },
                singleLine = true,
        )
        Spacer(Modifier.height(12.dp))
        Button(onClick = onConnect, modifier = Modifier.fillMaxWidth()) {
            Text("连接")
        }
        if (error != null) {
            Spacer(Modifier.height(12.dp))
            Text(error, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
private fun ConnectionBanner(state: DesktopConnectionState) {
    val text = when (state) {
        is DesktopConnectionState.Pairing -> "正在配对，请在电脑终端确认…"
        is DesktopConnectionState.Connecting -> "正在连接电脑…"
        is DesktopConnectionState.Connected -> "已连接"
        else -> ""
    }
    if (text.isEmpty()) return
    Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
    ) {
        if (state !is DesktopConnectionState.Connected) {
            CircularProgressIndicator(modifier = Modifier.height(16.dp).widthIn(max = 16.dp), strokeWidth = 2.dp)
            Spacer(Modifier.padding(horizontal = 4.dp))
        }
        Text(text, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun MessageBubble(message: DesktopChatMessage) {
    val isUser = message.role == DesktopChatMessage.Role.USER
    val bubbleColor =
            when {
                isUser -> MaterialTheme.colorScheme.primary
                message.role == DesktopChatMessage.Role.ERROR -> MaterialTheme.colorScheme.errorContainer
                message.role == DesktopChatMessage.Role.STATUS || message.role == DesktopChatMessage.Role.TOOL ->
                        MaterialTheme.colorScheme.surfaceVariant
                else -> MaterialTheme.colorScheme.secondaryContainer
            }
    val textColor =
            if (isUser) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface

    Box(modifier = Modifier.fillMaxWidth(), contentAlignment = if (isUser) Alignment.CenterEnd else Alignment.CenterStart) {
        Card(
                colors = CardDefaults.cardColors(containerColor = bubbleColor),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.widthIn(max = 320.dp),
        ) {
            Text(
                    message.text,
                    color = textColor,
                    style = if (message.role == DesktopChatMessage.Role.TOOL || message.role == DesktopChatMessage.Role.STATUS)
                        MaterialTheme.typography.labelSmall else MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(10.dp),
            )
        }
    }
}
