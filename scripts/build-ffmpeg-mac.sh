#!/bin/bash
# 從官方原始碼編譯 Mac（Apple 晶片）用的 ffmpeg，只含 LGPL 元件，可以合法散布
set -euo pipefail
VERSION=8.1.4
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cd "$WORK"
curl -fsSL "https://ffmpeg.org/releases/ffmpeg-$VERSION.tar.xz" | tar xJ
cd "ffmpeg-$VERSION"
./configure --arch=arm64 --disable-autodetect --enable-videotoolbox --enable-audiotoolbox --enable-zlib \
  --disable-network --disable-doc --disable-debug --disable-ffplay --disable-ffprobe \
  --extra-cflags=-mmacosx-version-min=12.0 --extra-ldflags=-mmacosx-version-min=12.0
make -j"$(sysctl -n hw.ncpu)" ffmpeg
mkdir -p "$ROOT/vendor/mac"
cp ffmpeg "$ROOT/vendor/mac/ffmpeg"
cp COPYING.LGPLv2.1 "$ROOT/licenses/ffmpeg-mac-LGPL-2.1.txt"
