package com.ai.assistance.operit.desktop

import android.content.Context
import android.util.Log
import com.ai.assistance.operit.data.mcp.MCPRepository
import com.ai.assistance.operit.data.mcp.MCPLocalServer
import com.ai.assistance.operit.util.AppLogger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * 配对成功后，把桌面端 MCP Server 自动注册为远程 MCP 服务器：
 * 手机的 AI 由此获得 pc_ 开头的远程工具（知识库 / 记忆 / 联网搜索 / 命令行等，
 * 视桌面端 plugins.mcp.server 配置而定）。
 */
object DesktopToolsInstaller {
    private const val TAG = "DesktopToolsInstaller"
    private const val SERVER_ID = "dito-desktop"

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** 幂等安装/更新「Dito 电脑」远程 MCP 服务器 */
    fun install(context: Context, pairing: DesktopPairing) {
        val deviceToken = pairing.deviceToken ?: return
        scope.launch {
            try {
                val repository = MCPRepository(context)
                val metadata = MCPLocalServer.PluginMetadata(
                        id = SERVER_ID,
                        name = "Dito 电脑",
                        description = "主人电脑上的 Dito 工具（经中继隧道访问）",
                        author = "dito",
                        type = "remote",
                        endpoint = pairing.mcpEndpoint(),
                        connectionType = "httpStream",
                        bearerToken = deviceToken,
                        headers = mapOf("Authorization" to "Bearer $deviceToken"),
                        isInstalled = true,
                )
                repository.addRemoteServer(metadata)
                repository.registerToolsForPlugin(SERVER_ID)
                AppLogger.i(TAG, "桌面端工具已接入：${pairing.mcpEndpoint()}")
            } catch (e: Exception) {
                Log.e(TAG, "install desktop MCP tools failed", e)
            }
        }
    }

    /** 解除配对时移除桌面端工具 */
    fun remove(context: Context) {
        scope.launch {
            try {
                val repository = MCPRepository(context)
                repository.removeRemoteServer(SERVER_ID)
                AppLogger.i(TAG, "桌面端工具已移除")
            } catch (e: Exception) {
                Log.e(TAG, "remove desktop MCP tools failed", e)
            }
        }
    }
}
