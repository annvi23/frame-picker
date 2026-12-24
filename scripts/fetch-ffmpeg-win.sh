#!/bin/bash
# 取得 Windows 用的 ffmpeg（gyan.dev 6.1.1 essentials，GPL v3），來源是 ffmpeg-static 套件
set -euo pipefail
cd "$(dirname "$0")/../node_modules/ffmpeg-static"
npm_config_platform=win32 npm_config_arch=x64 node install.js
mkdir -p ../../vendor/win
cp ffmpeg.exe ../../vendor/win/ffmpeg.exe
