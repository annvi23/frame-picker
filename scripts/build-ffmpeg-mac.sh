#!/bin/bash
# 從官方原始碼編譯 Mac 用的 ffmpeg，只含 LGPL 元件，可以合法散布
# 用法：build-ffmpeg-mac.sh [arm64|x86_64]，預設 arm64
set -euo pipefail
VERSION=8.1.4
NASM_VERSION=2.16.03
ARCH="${1:-arm64}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
JOBS="$(sysctl -n hw.ncpu)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cd "$WORK"

EXTRA=()
if [ "$ARCH" = x86_64 ]; then
  OUT="$ROOT/vendor/mac-x64"
  # Intel 版的加速程式碼需要 nasm；電腦上沒有就編一份暫時用的
  if ! command -v nasm >/dev/null; then
    curl -fsSL "https://www.nasm.us/pub/nasm/releasebuilds/$NASM_VERSION/nasm-$NASM_VERSION.tar.xz" | tar xJ
    (cd "nasm-$NASM_VERSION" && ./configure >/dev/null && make -j"$JOBS" nasm >/dev/null)
    export PATH="$WORK/nasm-$NASM_VERSION:$PATH"
  fi
  [ "$(uname -m)" = x86_64 ] || EXTRA=(--enable-cross-compile --target-os=darwin)
else
  OUT="$ROOT/vendor/mac-arm64"
fi

curl -fsSL "https://ffmpeg.org/releases/ffmpeg-$VERSION.tar.xz" | tar xJ
cd "ffmpeg-$VERSION"
FLAGS="-arch $ARCH -mmacosx-version-min=12.0"
./configure --arch="$ARCH" --cc=clang ${EXTRA[@]+"${EXTRA[@]}"} \
  --disable-autodetect --enable-videotoolbox --enable-audiotoolbox --enable-zlib \
  --disable-network --disable-doc --disable-debug --disable-ffplay --disable-ffprobe \
  --extra-cflags="$FLAGS" --extra-ldflags="$FLAGS"
make -j"$JOBS" ffmpeg
mkdir -p "$OUT"
cp ffmpeg "$OUT/ffmpeg"
cp COPYING.LGPLv2.1 "$ROOT/licenses/ffmpeg-mac-LGPL-2.1.txt"
