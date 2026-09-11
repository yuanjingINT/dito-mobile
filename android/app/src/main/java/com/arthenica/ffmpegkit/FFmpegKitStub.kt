/**
 * FFmpegKit 源码级降级桩（Dito Mobile 专用）。
 *
 * 上游 Operit 依赖预编译的 libs/ffmpeg-kit-local.aar（FFmpegKit，LGPL/GPL 混合许可）。
 * 为摆脱该外部产物，本工程用同名最小 API 桩替代：编译可通过，运行时所有媒体
 * 处理能力返回失败/空信息，由调用方的既有空值分支优雅降级。
 *
 * 注意：若后续要恢复真实 FFmpegKit，请删除本目录（src/main/java/com/arthenica），
 * 并在 app/build.gradle.kts 恢复 libs/ffmpeg-kit-local.aar 依赖，避免类冲突。
 *
 * API 面仅覆盖本工程实际调用的符号（与 com.arthenica:ffmpeg-kit 原型保持一致）。
 */
package com.arthenica.ffmpegkit

/** 会话返回码：桩实现永远表示「未执行/失败」 */
class ReturnCode private constructor(val value: Int) {
    companion object {
        const val SUCCESS: Int = 0
        const val ERROR: Int = 1
        const val CANCEL: Int = 255

        fun isSuccess(returnCode: ReturnCode?): Boolean = returnCode?.value == SUCCESS
        fun isCancel(returnCode: ReturnCode?): Boolean = returnCode?.value == CANCEL
        fun isError(returnCode: ReturnCode?): Boolean = returnCode?.value == ERROR
    }
}

open class FFmpegSession {
    val returnCode: ReturnCode = ReturnCode(ReturnCode.ERROR)
    val output: String? = "FFmpegKit is not included in this Dito Mobile build"
    val state: String = "FAILED"
    val failStackTrace: String? = null
    val logs: List<Any> = emptyList()
}

class MediaInformationSession {
    val mediaInformation: MediaInformation? = null
    val returnCode: ReturnCode = ReturnCode(ReturnCode.ERROR)
    val output: String? = null
}

class MediaInformation {
    val format: String? = null
    val duration: String? = null
    val bitrate: String? = null
    val size: String? = null
    val streams: List<StreamInformation>? = null
    val allProperties: Map<String, Any?>? = null
}

class StreamInformation {
    val index: Int? = null
    val type: String? = null
    val codec: String? = null
    val codecLongName: String? = null
    val width: Int? = null
    val height: Int? = null
    val sampleFormat: String? = null
    val sampleRate: String? = null
    val channels: Int? = null
    val allProperties: Map<String, Any?>? = null
}

object FFmpegKit {
    /** 桩实现：不执行任何命令，直接返回失败会话 */
    @JvmStatic
    fun execute(command: String): FFmpegSession = FFmpegSession()

    @JvmStatic
    fun executeAsync(command: String, callback: Any? = null): FFmpegSession = execute(command)

    @JvmStatic
    fun cancel(): Unit = Unit
}

object FFprobeKit {
    /** 桩实现：媒体信息探测恒为 null（调用方均判空处理） */
    @JvmStatic
    fun getMediaInformation(path: String): MediaInformationSession? = MediaInformationSession()
}

object FFmpegKitConfig {
    @JvmStatic
    fun getVersion(): String = "unavailable (stub)"

    @JvmStatic
    fun getBuildDate(): String = "unavailable (stub)"

    @JvmStatic
    fun getFFmpegVersion(): String = "unavailable (stub)"
}
