#!/usr/bin/env bash
# 拉取 Dito Mobile 终端模块的 Ubuntu rootfs 资产（62MB，不入库）。
# 用法：scripts/fetch-terminal-rootfs.sh  （可设 MIRROR_OVERRIDE= 换下载源）
set -euo pipefail
DEST="$(cd "$(dirname "$0")/.." && pwd)/terminal/src/main/assets/ubuntu-noble-aarch64-pd-v4.18.0.tar.xz"
SRC="https://github.com/AAswordman/OperitTerminalCore/raw/main/src/main/assets/ubuntu-noble-aarch64-pd-v4.18.0.tar.xz"
MIRROR="https://ghfast.top/${SRC}"
if [ -s "$DEST" ]; then echo "已存在：$DEST"; exit 0; fi
mkdir -p "$(dirname "$DEST")"
echo "下载 rootfs …"
curl -fL --retry 3 -o "$DEST" "${MIRROR_OVERRIDE:-$MIRROR}"
ls -lh "$DEST"
