package com.ai.assistance.operit.util.ripgrep

/**
 * 原生 ripgrep 绑定。
 *
 * Dito Mobile 默认不再随包附带 liboperit_ripgrep.so（上游由外部产物 jniLibs.zip 提供）。
 * 通过 [available] 探测加载结果：不可用时调用方应走降级/报错路径，
 * 直接调用 [searchJson] 会抛 UnsatisfiedLinkError。
 */
internal object NativeRipgrep {
    /** 原生库是否成功加载（探测一次，结果缓存） */
    val available: Boolean = try {
        System.loadLibrary("operit_ripgrep")
        true
    } catch (t: Throwable) {
        false
    }

    @JvmStatic
    external fun searchJson(
        path: String,
        patterns: Array<String>,
        filePattern: String,
        caseInsensitive: Boolean,
        literal: Boolean,
        contextLines: Int,
        maxResults: Int
    ): String
}
