# Dito Mobile（蒂特 · 安卓端）

Dito 桌面端（https://github.com/yuanjingINT/Dito ）的移动端：一个运行在 Android
手机上的本地智能体，可以操作这台手机，也能通过扫码配对连接家里的电脑，
调用电脑上 Dito 的工具（知识库 / 记忆 / 联网搜索 / 命令行等，走 MCP）。

- 配对：`dito mobile`（桌面端）显示二维码 → 本应用扫码 → 终端确认 → 建立通道
- 通信协议见桌面端仓库 `docs/protocol.md`
- 许可证：GPL-3.0-only（见 LICENSE 与 NOTICE）

## 出处与许可证声明

本工程基于 [Operit](https://github.com/AAswordman/Operit)（LGPL-3.0-only）深度修改而来，
依 LGPL-3.0 §3 以 GPL-3.0-only 发布，主要修改点见 [NOTICE](NOTICE)。感谢 Operit 上游
贡献者的出色工作。

## 构建

要求：JDK 21、Android SDK（compileSdk 36 / build-tools 34+）、NDK 25.1+，
Android Studio 或命令行均可：

```bash
scripts/fetch-terminal-rootfs.sh   # 首次：拉取终端模块的 Ubuntu rootfs（62MB）
./gradlew :app:assembleDebug
```

构建已与上游的 Google Drive 预编译产物解耦（FFmpegKit / ripgrep 以降级桩提供，
见 NOTICE），无需再手动下载 subpack.zip / jniLibs.zip / libs.zip。

## 使用

1. 桌面端运行 `dito mobile`，终端显示配对二维码与链接
2. 手机上「电脑」屏幕粘贴配对链接（或用相机扫描二维码复制链接）→ 连接
3. 在电脑终端按 y 确认配对 → 即可与电脑上的 Dito 对话
4. 配对成功后自动接入桌面端 MCP 工具（pc_* 远程工具，需桌面端开启 MCP 服务）
