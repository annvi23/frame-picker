// 用法：electron test/gif.js <測試影片資料夾> <輸出資料夾>　驗證把出入點輸出成 GIF
const { app, dialog, BrowserWindow } = require('electron');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const [dir, base] = process.argv.slice(-2).map((p) => path.resolve(p));
fs.mkdirSync(base, { recursive: true });
const outDir = fs.mkdtempSync(path.join(base, 'gif-'));
const mac = process.platform === 'darwin';
const ffmpeg = path.join(__dirname, '..', 'vendor', mac ? `mac-${process.arch}/ffmpeg` : 'win/ffmpeg.exe');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'fp-test-')));
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [outDir] });
dialog.showMessageBoxSync = () => 0;
require('../src/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', m); };
const gifs = () => fs.readdirSync(outDir).filter((f) => f.endsWith('.gif'));

// 讀出 GIF 每一格畫面上的影格編號
function readGif(file, w, h) {
  const raw = execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 2e9 });
  const size = w * h * 3;
  const list = [];
  for (let f = 0; f * size < raw.length; f++) {
    let n = 0;
    for (let i = 0; i < 12; i++) if (raw[f * size + (Math.floor(h / 30) * w + Math.floor((i + 0.5) * w / 12)) * 3 + 1] > 128) n |= 1 << i;
    list.push(n);
  }
  const o = (Math.floor(h * 0.7) * w + Math.floor(w / 2)) * 3;
  return { list, whole: raw.length % size === 0, rgb: [...raw.subarray(o, o + 3)], head: fs.readFileSync(file) };
}

app.whenReady().then(async () => {
  await wait(1500);
  const win = BrowserWindow.getAllWindows()[0];
  const js = (s) => win.webContents.executeJavaScript(s);
  win.webContents.on('console-message', (e) => console.log('console:', e.message));
  const open = (f) => js(`openVideo(${JSON.stringify(path.join(dir, f))})`);
  const range = (a, b) => js(`current.in=${a}; current.out=${b}; renderRange()`);
  const until = async (cond, ms = 40000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(30)) if (await js(cond)) return true; return false; };
  const make = async (size, fps) => {
    const before = gifs();
    await js(`if (!gifOpen) $('gif').click(); $('gifSize').value='${size}'; $('gifFps').value='${fps}'; $('gifMake').click()`);
    await until('gifRunning', 3000);
    await until('!gifRunning');
    return gifs().find((f) => !before.includes(f));
  };

  await open('h264_25.mov');
  ok(await js(`$('gif').hidden`), '沒有出入點時不顯示 GIF 按鈕');
  await js('toggleGif()');
  ok(await js(`$('gifBox').hidden && $('toast').textContent === t('gifNeedRange')`), '沒有出入點時按 G 會提示');

  const cases = [
    ['h264_25.mov', 50, 65, 480, 25, [480, 270]], ['h264_25.mov', 0, 199, 720, 15, [720, 405]], ['h264_25.mov', 184, 199, 0, 25, [1280, 720]],
    ['h264_2997.mp4', 100, 160, 480, 10, [480, 270]], ['hevc_60.mp4', 300, 420, 720, 25, [720, 405]], ['hevc_60.mp4', 10, 11, 480, 10, [480, 270]],
    ['prores_23976.mov', 30, 90, 480, 25, [480, 270]],
  ];
  for (const [f, a, b, size, fps, [w, h]] of cases) {
    await open(f); await range(a, b);
    const name = await make(size, fps);
    if (!name) { ok(false, `${f} ${a}–${b} 沒有產生 GIF：${await js(`$('toast').textContent`)}`); continue; }
    const g = readGif(path.join(outDir, name), w, h);
    const src = await js('current.fps');
    const rate = Math.min(src, Math.max(fps, 2 * src / (b - a + 1)));
    const count = (b - a + 1) / src * rate;
    const gap = Math.ceil(src / rate);
    const rising = g.list.every((n, i) => !i || n > g.list[i - 1]);
    const all = rate < src || g.list.join() === Array.from({ length: b - a + 1 }, (_x, i) => a + i).join();
    ok(g.whole && g.list.length > 1 && g.head.toString('latin1', 0, 6) === 'GIF89a' && g.head.includes('NETSCAPE2.0') && Math.abs(g.list.length - count) <= 1
      && g.list[0] >= a && g.list[0] <= a + gap && g.list.at(-1) <= b && g.list.at(-1) >= b - gap && rising && all,
      `${f} ${a}–${b} ${w}×${h} ${fps}fps → ${g.list[0]}–${g.list.at(-1)} 共 ${g.list.length} 張 色彩 ${g.rgb}　${name}`);
  }

  // 同名不覆蓋、完成訊息
  await open('h264_25.mov'); await range(50, 65);
  const again = await make(480, 25);
  ok(/_2\.gif$/.test(again), `同名不覆蓋 ${again}`);
  ok(await js(`$('gifBox').hidden && /MB/.test($('toast').textContent) && !!$('toast button')`.replace("$('toast button')", "document.querySelector('#toast button')")), '完成後收起並顯示檔案大小');

  // 進度與取消；輸出中仍可換影片、截圖
  // 接成較長的影片，才來得及在輸出途中操作；用每台電腦都能直接播放的 H.264
  const long = path.join(outDir, 'long.mov');
  execFileSync(ffmpeg, ['-v', 'error', '-stream_loop', '29', '-i', path.join(dir, 'h264_25.mov'), '-map', '0:v', '-c', 'copy', long]);
  await js(`openVideo(${JSON.stringify(long)})`); await range(0, 5000);
  const n = gifs().length;
  await js(`$('gif').click(); $('gifSize').value='0'; $('gifFps').value='25'; $('gifMake').click()`);
  ok(await until(`gifRunning && $('gifBar').value > 0`), '看得到進度');
  await open('h264_25.mov'); await js(`clearRange(); seekTo(20); shoot()`);
  ok(await js(`gifRunning && !$('gifBox').hidden && !$('gif').hidden && shots.length === 1`), '輸出中可以換影片與截圖');
  await js(`$('gifCancel').click()`);
  ok(await until('!gifRunning', 3000) && gifs().length === n && await js(`$('gif').hidden && $('gifBox').hidden`), '取消後沒有留下檔案');
  const mine = path.join(os.tmpdir(), fs.readdirSync(os.tmpdir()).find((x) => x.startsWith(`frame-picker-${process.pid}-`)));
  ok(!fs.readdirSync(mine).some((f) => f.startsWith('gif-')), '暫存已清除');

  // 資料夾不存在
  await range(50, 65);
  await js(`folder = ${JSON.stringify(path.join(outDir, '不存在'))}; if (!gifOpen) $('gif').click(); $('gifMake').click()`);
  ok(await until(`$('toast').classList.contains('show') && $('toast').textContent.startsWith(t('gifFailed', { error: '' }))`, 5000) && await js(`!$('gifBox').hidden`), `無法寫入時有說明：${await js(`$('toast').textContent`)}`);

  // 三種語言與小視窗的版面
  for (const lang of ['ja', 'en', 'zh']) {
    await js(`applyLanguage('${lang}')`);
    for (const [w, h] of [[1440, 840], [980, 540]]) {
      win.setSize(w, h); await wait(300);
      ok(await js(`(() => { const r = (x) => x.getBoundingClientRect(), b = r($('gifBox')), s = r($('stage'));
        const items = [...document.querySelectorAll('#gifBox button, #gifBox select, #gifBox strong, #gifBox span')].filter((x) => x.offsetWidth);
        const row = r($('controls')), keys = [...document.querySelectorAll('#controls .row button')].filter((x) => x.offsetWidth).map(r);
        return b.top >= s.top && b.bottom <= s.bottom && b.left >= s.left && b.right <= s.right && items.every((x) => r(x).left >= b.left && r(x).right <= b.right && (x.tagName !== 'BUTTON' || x.scrollWidth <= x.clientWidth + 1))
          && keys.every((k, i) => k.left >= row.left && k.right <= row.right && keys.every((q, j) => i === j || k.right <= q.left + 1 || q.right <= k.left + 1 || k.bottom <= q.top + 1 || q.bottom <= k.top + 1)); })()`), `${lang} 視窗 ${w}×${h} 版面`);
      fs.writeFileSync(path.join(base, `ui-gif-${lang}-${w}.png`), (await win.webContents.capturePage()).toPNG());
    }
  }
  await js(`document.activeElement.blur()`);
  for (const t of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type: t, keyCode: 'Escape' });
  await wait(150);
  ok(await js(`$('gifBox').hidden && hasRange()`), 'Esc 收起，出入點還在');
  console.log('失敗數', fails);
  win.close();
});
setTimeout(() => { console.log('逾時'); app.exit(1); }, 100000);
