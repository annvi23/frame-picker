# FramePicker

從影片裡挑畫面、一次匯出很多張截圖的小工具。支援 Mac 和 Windows，免費使用。

**English**: Grab frames from videos and export many at once. Free for Mac and Windows. Download below, then choose English from the menu at the top right.

**日本語**：動画からフレームを選び、まとめて書き出せる無料ツールです（Mac／Windows）。下の表からダウンロードし、右上のメニューで日本語を選んでください。

![FramePicker 畫面](docs/screenshot.png)

## 下載

| 你的電腦 | 下載 |
|---|---|
| Mac（Apple 晶片，M1 以後） | [FramePicker-mac.dmg](https://github.com/annvi23/frame-picker/releases/latest/download/FramePicker-mac.dmg) |
| Mac（Intel 晶片） | [FramePicker-mac-intel.dmg](https://github.com/annvi23/frame-picker/releases/latest/download/FramePicker-mac-intel.dmg) |
| Windows（64 位元，安裝版） | [FramePicker-windows-setup.exe](https://github.com/annvi23/frame-picker/releases/latest/download/FramePicker-windows-setup.exe) |
| Windows（64 位元，免安裝） | [FramePicker-windows-portable.exe](https://github.com/annvi23/frame-picker/releases/latest/download/FramePicker-windows-portable.exe) |

Mac 需要 macOS 13 以上。不確定是哪一種晶片，可以點左上角「蘋果選單 → 關於這台 Mac」：寫「晶片 Apple M…」選 Apple 晶片版，寫「處理器 Intel…」選 Intel 版。

遇到問題歡迎到 [Issues](https://github.com/annvi23/frame-picker/issues) 回報。

### 第一次打開

這個 app 沒有購買開發者簽章，所以第一次打開時，系統會跳出警告。請只從這個頁面下載。

**Mac**

1. 打開 dmg，把 FramePicker 拖進「應用程式」。
2. 打開 FramePicker，看到警告後先關掉。
3. 到「系統設定 → 隱私權與安全性」，往下捲，在 FramePicker 旁邊按「強制打開」。

**Windows**

看到「Windows 已保護您的電腦」時，按「其他資訊 → 仍要執行」。

## 怎麼用

1. 把一個資料夾拖進視窗，左側會列出裡面的影片和子資料夾。點一下影片就會打開。
2. 找到想要的畫面，按 `S` 截圖。想截幾張都可以，換影片也不會不見。
3. 右側是所有截圖，點一下可以取消或重新選取，點兩下會跳回那一格。
4. 按「匯出」，選好資料夾，選取的截圖會一次存成 PNG 或 JPG。

關閉 app 後，這次的截圖記錄會全部清除；已經匯出的圖片不受影響。

### 語言

介面有中文、日文和英文，在右上角的選單切換，app 會記住你的選擇。

### 播放

- **速度**：0.1 到 3 倍。
- **時間／影格**：兩種顯示方式隨時切換。點一下左下角的數字可以直接輸入位置（例如 `1:23.5`），按 Enter 跳過去。
- **出入點**：設好入點和出點後，會在這一段裡一直重播。時間軸上的兩個把手可以直接拖移調整。
- **輸出 GIF**：設好出入點後按「GIF」，選尺寸和每秒張數，就能把這一段存成 GIF。會存到右側選好的匯出資料夾，GIF 以原速播放。
- **重複播放**：播完停止、重複同一支影片，或循環左側列表裡的所有影片。

### 快捷鍵

| 按鍵 | 功能 |
|---|---|
| `空白鍵` | 播放／暫停 |
| `←` `→` | 上一格／下一格 |
| `Shift` + `←` `→` | 往前／往後 1 秒 |
| `↑` `↓` | 上一支／下一支影片 |
| `S` | 截圖 |
| `I` `O` `X` | 設入點／設出點／清除 |
| `G` | 把出入點輸出成 GIF |
| `L` | 切換重複播放方式 |
| `[` `]` | 變慢／變快 |

Mac 用 `⌘`、Windows 用 `Ctrl`：`O` 開啟影片、`Shift`+`O` 開啟資料夾、`E` 匯出、`A` 全選。

### 支援的影片

MP4、MOV、MKV、WebM、AVI、MXF 等常見格式。ProRes 這類不能直接播放的影片，會先轉一份暫存的預覽檔，長片需要等一下；截圖仍然取自原始檔。

影片全程只在你的電腦上處理，不會上傳。

## 從原始碼執行

需要 Node.js，以及一台 Apple 晶片的 Mac（編譯 ffmpeg 需要 Xcode Command Line Tools）。

```bash
npm install
npm run setup:mac    # 編譯 Mac 版 ffmpeg
npm start
```

打包：

| 版本 | 準備 ffmpeg | 打包 |
|---|---|---|
| Mac（Apple 晶片） | `npm run setup:mac` | `npm run dist:mac` |
| Mac（Intel） | `npm run setup:mac-intel` | `npm run dist:mac-intel` |
| Windows | `npm run setup:win` | `npm run dist:win` |

測試（需要另外安裝 ffmpeg）：

```bash
mkdir -p /tmp/fp-videos && bash test/make-videos.sh /tmp/fp-videos
npx electron test/e2e.js /tmp/fp-videos /tmp/fp-out
npx electron test/loop.js /tmp/fp-videos
npx electron test/gif.js /tmp/fp-videos /tmp/fp-out
npx electron test/lang.js /tmp/fp-videos /tmp/fp-out
```

## 使用的開源軟體

- [Electron](https://www.electronjs.org/)（MIT）
- [FFmpeg](https://ffmpeg.org/)：Mac 版為 LGPL 2.1，Windows 版為 GPL 3。授權全文與原始碼出處見 [licenses](licenses/README.txt)。
