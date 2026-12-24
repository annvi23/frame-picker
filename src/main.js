const { app, BrowserWindow, protocol, ipcMain, dialog, shell, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const { parseProbe, buildName, buildGifName } = require('./util');
const { LANGUAGES, translate } = require('./i18n');

const isMac = process.platform === 'darwin';
const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'mxf', 'mts', 'm2ts', 'ts', 'wmv', 'flv', 'mpg', 'mpeg', '3gp'];
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska' };

const ffmpegPath = app.isPackaged
  ? path.join(process.resourcesPath, isMac ? 'ffmpeg' : 'ffmpeg.exe')
  : path.join(__dirname, '..', 'vendor', isMac ? `mac-${process.arch}/ffmpeg` : 'win/ffmpeg.exe');

// 所有截圖與預覽檔都放在這個暫存資料夾，關閉 app 就整個刪除
const TMP_PREFIX = 'frame-picker-';
let session;
const videos = new Map(); // id -> { path, proxy, info }
const shots = new Map(); // id -> { file, video, frame, time, exported }
const opened = new Map(); // 影片路徑 -> 讀取結果（Promise），同一支只讀一次
const jobs = new Set();
let proxyRun = null; // 正在轉預覽檔的影片
let gifRun = null; // 正在輸出的 GIF
let nextId = 1;
let win;
let language = 'zh';
const t = (key, values) => translate(language, key, values);
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

// 語言是唯一會保留到下次開啟的設定
function loadLanguage() {
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')).language;
    if (Object.hasOwn(LANGUAGES, saved)) language = saved;
  } catch { /* 第一次開啟，使用預設的中文 */ }
}
let quitting = false;

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

function runFfmpeg(args, onStderr, onSpawn) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, ['-hide_banner', '-nostdin', ...args], { windowsHide: true });
    jobs.add(p);
    onSpawn?.(p);
    let log = '';
    p.stderr.on('data', (d) => {
      const s = d.toString();
      log = (log + s).slice(-20000);
      onStderr?.(s);
    });
    p.on('error', (e) => { jobs.delete(p); reject(e); });
    p.on('close', (code) => { jobs.delete(p); resolve({ code, log }); });
  });
}

async function serveFile(file, request) {
  const { size } = await fsp.stat(file);
  const headers = {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
  };
  const m = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') || '');
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (m && (m[1] || m[2])) {
    if (m[1]) {
      start = +m[1];
      if (m[2]) end = Math.min(+m[2], end);
    } else {
      start = Math.max(0, size - +m[2]);
    }
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = String(end - start + 1);
  const stream = fs.createReadStream(file, { start, end });
  return new Response(Readable.toWeb(stream), { status, headers });
}

// 只提供 UI 檔案，以及這次開啟過的影片與截圖
async function handleRequest(request) {
  const parts = new URL(request.url).pathname.split('/').filter(Boolean);
  let file;
  if (parts[0] === 'video') file = videos.get(parts[1])?.path;
  else if (parts[0] === 'proxy') file = videos.get(parts[1])?.proxy;
  else if (parts[0] === 'thumb') file = videos.get(parts[1])?.thumb;
  else if (parts.length === 1 && ['index.html', 'i18n.js', 'renderer.js', 'style.css'].includes(parts[0])) file = path.join(__dirname, parts[0]);
  if (!file) return new Response('not found', { status: 404 });
  try {
    return await serveFile(file, request);
  } catch {
    return new Response('not found', { status: 404 });
  }
}

// 還原成正方形像素；影片沒有標示色彩規格時，依畫面高度判斷，顏色才不會偏
function squarePixels(info) {
  const color = info.colorTagged ? '' : `:in_color_matrix=${info.height >= 720 ? 'bt709' : 'bt601'}`;
  return `scale=iw*sar:ih${color},setsar=1`;
}

// 檔名已存在就換下一個編號，絕不覆蓋。write 遇到同名檔案時要丟出 EEXIST
async function writeUnique(folder, base, ext, write) {
  for (let n = 1; ; n++) {
    const target = path.join(folder, `${base}${n > 1 ? `_${n}` : ''}.${ext}`);
    try {
      await write(target);
      return target;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

function addVideo(file) {
  if (!opened.has(file)) {
    opened.set(file, readVideo(file).then((r) => {
      if (r.error) opened.delete(file);
      return r;
    }));
  }
  return opened.get(file);
}

async function readVideo(file) {
  const { log } = await runFfmpeg(['-i', file]);
  const info = parseProbe(log);
  if (!info) return { error: t('notVideo', { name: path.basename(file) }) };
  const id = String(nextId++);
  videos.set(id, { path: file, info });
  return { id, path: file, name: path.basename(file), ...info };
}

async function listFolder(folder) {
  const order = new Intl.Collator('zh-Hant-TW', { numeric: true });
  const folders = [];
  const files = [];
  let entries;
  try {
    entries = await fsp.readdir(folder, { withFileTypes: true });
  } catch {
    return { error: t('folderError', { name: path.basename(folder) || folder }) };
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name.startsWith('$')) continue;
    const item = { name: e.name, path: path.join(folder, e.name) };
    let kind = e;
    if (e.isSymbolicLink()) kind = await fsp.stat(item.path).catch(() => null);
    if (!kind) continue;
    const ext = path.extname(e.name).slice(1).toLowerCase();
    if (kind.isDirectory()) { if (ext !== 'app') folders.push(item); }
    else if (VIDEO_EXT.includes(ext)) files.push(item);
  }
  const byName = (a, b) => order.compare(a.name, b.name);
  const parent = path.dirname(folder);
  return {
    path: folder, name: path.basename(folder) || folder, parent: parent === folder ? null : parent,
    folders: folders.sort(byName), files: files.sort(byName),
  };
}

// 縮圖一次最多做 3 張，避免大資料夾拖慢電腦
let thumbSlots = 3;
const thumbQueue = [];
async function makeThumb(file) {
  if (thumbSlots > 0) thumbSlots--;
  else await new Promise((r) => thumbQueue.push(r));
  try {
    // 只存在雲端、還沒下載的檔案不做縮圖，免得一打開資料夾就全部下載
    const st = await fsp.stat(file);
    if (isMac && st.size > 0 && st.blocks === 0) return { cloud: true };
    const info = await addVideo(file);
    if (info.error) return { error: true };
    const v = videos.get(info.id);
    if (!v.thumb) {
      const out = path.join(session, `thumb-${info.id}.jpg`);
      await runFfmpeg(['-ss', (info.duration * 0.1).toFixed(3), '-i', file, '-map', '0:v:0', '-frames:v', '1',
        '-vf', "scale=iw*sar:ih,setsar=1,scale=320:320:force_original_aspect_ratio=decrease", '-pix_fmt', 'yuvj420p', '-y', out]);
      if (fs.existsSync(out)) v.thumb = out;
    }
    return { duration: info.duration, url: v.thumb ? `app://local/thumb/${info.id}` : null };
  } catch {
    return { error: true };
  } finally {
    const next = thumbQueue.shift();
    if (next) next(); else thumbSlots++;
  }
}

function cancelProxy(exceptId) {
  if (!proxyRun || proxyRun.id === exceptId) return;
  const v = videos.get(proxyRun.id);
  if (v) v.proxyJob = null;
  proxyRun.process?.kill('SIGKILL');
  proxyRun = null;
}

async function chooseFolderToBrowse() {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], buttonLabel: t('open') });
  return r.canceled ? [] : r.filePaths;
}

function notifyOpen(files) {
  if (win && files.length) win.webContents.send('open-files', files);
}

async function chooseVideos() {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: t('videos'), extensions: VIDEO_EXT }, { name: t('allFiles'), extensions: ['*'] }],
  });
  return r.canceled ? [] : r.filePaths;
}

ipcMain.handle('get-language', () => language);
ipcMain.handle('set-language', async (_e, next) => {
  if (!Object.hasOwn(LANGUAGES, next)) return;
  language = next;
  buildMenu();
  await fsp.writeFile(settingsFile(), JSON.stringify({ language })).catch(() => {});
});
ipcMain.handle('choose-videos', chooseVideos);
ipcMain.handle('choose-browse', chooseFolderToBrowse);
ipcMain.handle('add-video', (_e, file) => addVideo(file));
ipcMain.handle('list-folder', (_e, folder) => listFolder(folder));
ipcMain.handle('thumb', (_e, file) => makeThumb(file));
ipcMain.handle('cancel-proxy', (_e, exceptId) => cancelProxy(exceptId));
ipcMain.handle('split-paths', async (_e, paths) => {
  const out = { folders: [], files: [] };
  for (const p of paths) {
    const st = await fsp.stat(p).catch(() => null);
    if (st) (st.isDirectory() ? out.folders : out.files).push(p);
  }
  return out;
});

// 系統無法直接播放的格式（ProRes、DNxHD 等）：轉一份預覽檔，截圖仍取自原始檔
ipcMain.handle('make-proxy', async (e, id) => {
  const v = videos.get(id);
  if (!v) return false;
  if (v.proxy) return true;
  cancelProxy(id);
  const job = v.proxyJob ??= (async () => {
    const out = path.join(session, `proxy-${id}-${nextId++}.mp4`);
    const run = proxyRun = { id };
    const { code } = await runFfmpeg([
      '-i', v.path, '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', "scale=trunc(iw*sar/2)*2:trunc(ih/2)*2,setsar=1,scale='min(1920,iw)':-2",
      ...(isMac ? ['-c:v', 'h264_videotoolbox', '-allow_sw', '1', '-b:v', '16M'] : ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18']),
      '-g', '15', '-bf', '0', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ac', '2', '-b:a', '160k', '-movflags', '+faststart', '-y', out,
    ], (s) => {
      const m = /time=(\d+):(\d+):([\d.]+)/.exec(s);
      if (m && v.info.duration && !e.sender.isDestroyed()) {
        const t = +m[1] * 3600 + +m[2] * 60 + +m[3];
        e.sender.send('proxy-progress', id, Math.min(1, t / v.info.duration));
      }
    }, (p) => { run.process = p; });
    if (proxyRun === run) proxyRun = null;
    if (code !== 0) {
      await fsp.rm(out, { force: true });
      return false;
    }
    v.proxy = out;
    return true;
  })();
  const ok = await job;
  if (!ok && v.proxyJob === job) v.proxyJob = null;
  return ok;
});

// data 有值：直接存畫面；沒有值：用 ffmpeg 從原始檔取出該影格
ipcMain.handle('save-shot', async (_e, { videoId, frame, time, data }) => {
  const v = videos.get(videoId);
  if (!v) return null;
  const id = String(nextId++);
  const file = path.join(session, `shot-${id}.png`);
  if (data) {
    await fsp.writeFile(file, Buffer.from(data));
  } else {
    const { code } = await runFfmpeg([
      '-ss', Math.max(0, (frame - 0.5) / v.info.fps).toFixed(6), '-i', v.path, '-map', '0:v:0',
      '-frames:v', '1', '-vf', squarePixels(v.info), '-pix_fmt', 'rgb24', '-y', file,
    ]);
    if (code !== 0 || !fs.existsSync(file)) return null;
  }
  shots.set(id, { file, video: path.parse(v.path).name, frame, time, fps: v.info.fps, exported: false });
  return id;
});

ipcMain.handle('delete-shots', async (_e, ids) => {
  for (const id of ids) {
    const s = shots.get(id);
    shots.delete(id);
    if (s) await fsp.rm(s.file, { force: true });
  }
});

ipcMain.handle('choose-folder', async (_e, current) => {
  const r = await dialog.showOpenDialog(win, {
    title: t('chooseFolderTip'), buttonLabel: t('choose'), defaultPath: current || app.getPath('pictures'),
    properties: ['openDirectory', 'createDirectory'],
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('export-shots', async (_e, { ids, folder, format }) => {
  let done = 0;
  try {
    for (const id of ids) {
      const s = shots.get(id);
      if (!s) continue;
      const base = buildName(s);
      const body = format === 'jpg'
        ? nativeImage.createFromPath(s.file).toJPEG(95)
        : await fsp.readFile(s.file);
      await writeUnique(folder, base, format, (target) => fsp.writeFile(target, body, { flag: 'wx' }));
      s.exported = true;
      done++;
    }
    return { done };
  } catch (err) {
    return { done, error: err.message };
  }
});

// 把入點到出點（兩格都包含）存成 GIF。先分析整段的顏色，再用這組顏色輸出；一律取自原始檔
ipcMain.handle('export-gif', async (e, { videoId, from, to, size, fps, folder }) => {
  const v = videos.get(videoId);
  if (!v || gifRun) return { error: 'busy' };
  const run = gifRun = { cancelled: false };
  const id = nextId++;
  const palette = path.join(session, `gif-${id}.png`);
  const out = path.join(session, `gif-${id}.gif`);
  const seconds = (to - from + 1) / v.info.fps;
  const input = ['-ss', Math.max(0, (from - 0.5) / v.info.fps).toFixed(6), '-t', seconds.toFixed(6), '-i', v.path];
  // 不超過影片本身的格數；範圍極短時提高張數，至少留下兩張
  const rate = Math.min(v.info.fps, Math.max(fps, 2 / seconds));
  const frames = `[0:v:0]setpts=PTS-STARTPTS,fps=${rate},${squarePixels(v.info)}`
    + (size ? `,scale='min(${size},iw)':'min(${size},ih)':force_original_aspect_ratio=decrease:flags=lanczos` : '');
  const step = async (args, onStderr) => {
    if (run.cancelled) return false;
    const { code, log } = await runFfmpeg([...input, ...args], onStderr, (p) => { run.process = p; });
    if (run.cancelled) return false;
    if (code !== 0) throw new Error(log.trim().split('\n').at(-1));
    return true;
  };
  try {
    if (!await fsp.access(folder, fs.constants.W_OK).then(() => true, () => false)) {
      return { error: t('folderError', { name: path.basename(folder) || folder }) };
    }
    const ok = await step(['-filter_complex', `${frames},palettegen=reserve_transparent=0`, '-frames:v', '1', '-y', palette])
      && await step(['-i', palette, '-filter_complex', `${frames}[x];[x][1:v]paletteuse=dither=sierra2_4a:diff_mode=rectangle`, '-loop', '0', '-y', out], (s) => {
        const m = /time=(\d+):(\d+):([\d.]+)/.exec(s);
        if (m && !e.sender.isDestroyed()) e.sender.send('gif-progress', Math.min(1, (+m[1] * 3600 + +m[2] * 60 + +m[3]) / seconds));
      });
    if (!ok) return { cancelled: true };
    const name = buildGifName({ video: path.parse(v.path).name, from, to, fps: v.info.fps });
    const file = await writeUnique(folder, name, 'gif', (target) => fsp.copyFile(out, target, fs.constants.COPYFILE_EXCL));
    return { file, bytes: (await fsp.stat(file)).size };
  } catch (err) {
    return { error: err.message };
  } finally {
    gifRun = null;
    await Promise.all([palette, out].map((f) => fsp.rm(f, { force: true }).catch(() => {})));
  }
});
ipcMain.handle('cancel-gif', () => {
  if (!gifRun) return;
  gifRun.cancelled = true;
  gifRun.process?.kill('SIGKILL');
});

ipcMain.handle('open-folder', (_e, folder) => shell.openPath(folder));

function buildMenu() {
  const send = (cmd) => () => win?.webContents.send('command', cmd);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ label: app.name, submenu: [
      { role: 'about', label: t('about', { app: app.name }) }, { type: 'separator' },
      { role: 'hide', label: t('hide') }, { role: 'hideOthers', label: t('hideOthers') }, { type: 'separator' },
      { role: 'quit', label: t('quit') }] }] : []),
    { label: t('menuFile'), submenu: [
      { label: t('menuOpenVideo'), accelerator: 'CmdOrCtrl+O', click: async () => notifyOpen(await chooseVideos()) },
      { label: t('menuOpenFolder'), accelerator: 'CmdOrCtrl+Shift+O', click: async () => notifyOpen(await chooseFolderToBrowse()) },
      { label: t('menuExport'), accelerator: 'CmdOrCtrl+E', click: send('export') },
      { label: t('menuGif'), accelerator: 'CmdOrCtrl+G', click: send('gif') },
      ...(isMac ? [] : [{ type: 'separator' }, { role: 'quit', label: t('quit') }])] },
    { label: t('menuCaptures'), submenu: [
      { label: t('menuSelectAll'), accelerator: 'CmdOrCtrl+A', click: send('select-all') },
      { label: t('menuDelete'), accelerator: 'CmdOrCtrl+Backspace', click: send('delete') }] },
    { label: t('menuWindow'), submenu: [
      { role: 'minimize', label: t('minimize') }, { role: 'togglefullscreen', label: t('fullscreen') }] },
  ]));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 840, minWidth: 980, minHeight: 540,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    autoHideMenuBar: true,
    backgroundColor: '#1c1c1e',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    if (quitting) return;
    const left = [...shots.values()].filter((s) => !s.exported).length;
    if (!left) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning', buttons: [t('closeYes'), t('cancel')], defaultId: 1, cancelId: 1,
      message: t('closeTitle', { n: left }), detail: t('closeDetail'),
    });
    if (choice === 1) e.preventDefault();
    else quitting = true;
  });
  win.on('closed', () => { win = null; });
  win.loadURL('app://local/index.html');
}

// 清掉之前異常結束留下的暫存（資料夾名稱帶有程序編號，仍在執行的不動）
function cleanStale() {
  for (const name of fs.readdirSync(os.tmpdir())) {
    const m = new RegExp(`^${TMP_PREFIX}(\\d+)-`).exec(name);
    if (!m) continue;
    try { process.kill(+m[1], 0); } catch (err) {
      if (err.code === 'ESRCH') fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true });
    }
  }
}

app.whenReady().then(() => {
  cleanStale();
  loadLanguage();
  session = fs.mkdtempSync(path.join(os.tmpdir(), `${TMP_PREFIX}${process.pid}-`));
  protocol.handle('app', handleRequest);
  buildMenu();
  createWindow();
});

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  for (const p of jobs) p.kill('SIGKILL');
  if (session) {
    try { fs.rmSync(session, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* 下次開啟時會再清 */ }
  }
});
