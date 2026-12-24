const $ = (id) => document.getElementById(id);
const video = $('video');
const videos = []; // { id, name, fps, duration, proxied, position }
let shots = []; // { id, videoId, frame, time, selected, el }
let language = 'zh';
const t = (key, values) => translate(language, key, values);
let current = null;
let active = null; // 已點選的影片（可能還在載入）
let browsing = null; // 左側正在看的資料夾
const loose = []; // 個別開啟的影片檔
let mode = 'time';
let folder = null;
let shownFrame = 0; // 螢幕上實際顯示的影格
let targetFrame = null; // 正在跳往的影格
let wasPlaying = false;
let loadToken = 0;

document.body.classList.toggle('mac', api.isMac);

// ---------- 顯示 ----------
const pad = (n, l = 2) => String(n).padStart(l, '0');
// 顯示到小數一位；無條件捨去，才不會顯示出還沒到的時間
function clock(sec) {
  const t = Math.floor(sec * 10 + 1e-6);
  return `${pad(Math.floor(t / 36000))}:${pad(Math.floor(t / 600) % 60)}:${pad(Math.floor(t / 10) % 60)}.${t % 10}`;
}
const label = (frame, fps) => (mode === 'time' ? clock(frame / fps) : t('frameValue', { n: frame }));
const lastFrame = () => Number($('seek').max);

function toast(text, action) {
  const box = $('toast');
  box.textContent = text;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = action.run;
    box.append(b);
  }
  box.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.classList.remove('show'), action ? 6000 : 3500);
}

function fillTrack(el) {
  const r = (el.value - el.min) / Math.max(0.001, el.max - el.min);
  el.style.setProperty('--p', `calc(${r * 100}% + ${7 - r * 14}px)`);
}

function renderPosition() {
  if (!current) return;
  const f = targetFrame ?? shownFrame;
  if (!editing) $('position').value = label(f, current.fps);
  $('total').textContent = `/ ${label(lastFrame(), current.fps)}`;
  $('seek').value = f;
  fillTrack($('seek'));
}

// ---------- 手動輸入時間或影格 ----------
let editing = false;

// 時間可以寫成 83.5、1:23.5 或 0:01:23.5；影格寫數字就好。看不懂就回傳 null
function parsePosition(text, fps) {
  const typed = text.normalize('NFKC').replace(/[\s格f]/gi, '');
  if (mode === 'frame') return /^\d+$/.test(typed) ? Number(typed) : null;
  if (!/^(\d+:){0,2}(\d+\.?\d*|\.\d+)$/.test(typed)) return null;
  const sec = typed.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  return Math.ceil(sec * fps - 1e-6);
}

function startEdit() {
  if (!current || editing) return;
  video.pause();
  editing = true;
  const el = $('position');
  if (mode === 'frame') el.value = String(targetFrame ?? shownFrame);
  el.dataset.before = el.value;
  el.select();
}

function endEdit(apply) {
  if (!editing) return;
  editing = false;
  const el = $('position');
  const changed = el.value !== el.dataset.before;
  const frame = apply && changed && current ? parsePosition(el.value, current.fps) : null;
  if (apply && changed && frame === null) toast(mode === 'time' ? t('badTime') : t('badFrame'));
  el.blur();
  if (frame !== null) seekTo(frame);
  else renderPosition();
}

function renderShots() {
  const sel = shots.filter((s) => s.selected).length;
  $('count').textContent = shots.length ? t('selected', { n: sel, total: shots.length }) : '';
  $('hint').hidden = shots.length > 0;
  $('all').hidden = !shots.length;
  $('all').textContent = sel === shots.length ? t('selectNone') : t('selectAll');
  $('export').disabled = $('remove').disabled = !sel;
  $('export').textContent = sel ? t('exportN', { n: sel }) : t('export');
  for (const s of shots) {
    s.el.classList.toggle('sel', s.selected);
    s.el.setAttribute('aria-pressed', s.selected);
    s.el.querySelector('.cap').textContent = label(s.frame, s.fps);
  }
  $('marks').replaceChildren(...shots.filter((s) => s.videoId === current?.id).map((s) => {
    const i = document.createElement('i');
    i.style.left = `${(s.frame / Math.max(1, lastFrame())) * 100}%`;
    return i;
  }));
}

// ---------- 影片 ----------
function frameShown(time) {
  shownFrame = Math.max(0, Math.min(lastFrame(), Math.round(time * current.fps)));
  if (!video.seeking && !seekQueued) {
    // 聲音比畫面長時，估計的總格數會偏多；跳到結尾就能得知真正的最後一格
    if (targetFrame === lastFrame() && shownFrame < targetFrame) {
      $('seek').max = shownFrame;
      renderShots();
      renderRange();
    }
    targetFrame = null;
  }
  renderPosition();
  loopRange();
}

// ---------- 出入點與重複播放 ----------
// 出入點記在影片上，切換影片再回來還在
const hasRange = () => current && (current.in != null || current.out != null);
const rangeIn = () => current.in ?? 0;
const rangeOut = () => Math.min(current.out ?? lastFrame(), lastFrame());

function loopRange() {
  if (hasRange() && !video.paused && targetFrame === null && shownFrame >= rangeOut()) seekTo(rangeIn());
}

function renderRange() {
  const on = !!hasRange();
  $('range').hidden = $('clearRange').hidden = !on;
  $('setIn').classList.toggle('set', on && current.in != null);
  $('setOut').classList.toggle('set', on && current.out != null);
  renderGif();
  if (!on) return;
  const max = Math.max(1, lastFrame());
  $('range').style.left = `${(rangeIn() / max) * 100}%`;
  $('range').style.right = `${100 - (rangeOut() / max) * 100}%`;
}

// 入點和出點永遠成對：設了一邊，另一邊沒設過或順序顛倒時，就補到影片的頭或尾
function setPoint(side) {
  if (!current) return;
  const f = targetFrame ?? shownFrame;
  let from = side === 'in' ? f : rangeIn();
  let to = side === 'out' ? f : rangeOut();
  if (side === 'in' && f > to) to = lastFrame();
  if (side === 'out' && f < from) from = 0;
  if (from >= to) {
    toast(t('samePoint'));
    return;
  }
  current.in = from;
  current.out = to;
  renderRange();
}

// 在時間軸上拖移入點或出點，畫面會跟著顯示那一格
for (const handle of document.querySelectorAll('#range b')) {
  const side = handle.dataset.side;
  let resume = false;
  handle.addEventListener('pointerdown', (e) => {
    if (!current || e.button !== 0) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    handle.classList.add('drag');
    resume = !video.paused;
    video.pause();
  });
  handle.addEventListener('pointermove', (e) => {
    if (!current || !handle.hasPointerCapture(e.pointerId)) return;
    const box = $('band').getBoundingClientRect();
    const f = Math.round(((e.clientX - box.left) / box.width) * lastFrame());
    if (side === 'in') current.in = Math.max(0, Math.min(rangeOut() - 1, f));
    else current.out = Math.min(lastFrame(), Math.max(rangeIn() + 1, f));
    renderRange();
    seekTo(current[side]);
  });
  handle.addEventListener('lostpointercapture', () => {
    handle.classList.remove('drag');
    if (resume) video.play().catch(() => {});
    resume = false;
  });
}

function clearRange() {
  if (!current) return;
  current.in = current.out = null;
  renderRange();
}

// ---------- 把出入點範圍輸出成 GIF ----------
let gifOpen = false;
let gifRunning = false;

function renderGif() {
  // 輸出中即使換了影片，也要看得到進度、能取消
  const usable = gifRunning || hasRange();
  if (!usable) gifOpen = false;
  $('gif').hidden = !usable;
  $('gif').classList.toggle('set', gifOpen || gifRunning);
  $('gifBox').hidden = !gifOpen;
  $('gifOptions').hidden = gifRunning;
  $('gifRunning').hidden = !gifRunning;
  if (gifRunning) $('gifInfo').textContent = t('exporting');
  else if (gifOpen) {
    const seconds = (rangeOut() - rangeIn() + 1) / current.fps;
    $('gifInfo').textContent = t('gifLength', { s: seconds.toFixed(1) });
  }
}

function toggleGif() {
  if (!gifRunning && !hasRange()) { toast(t('gifNeedRange')); return; }
  gifOpen = !gifOpen;
  if (gifOpen) $('toast').classList.remove('show');
  renderGif();
}

async function makeGif() {
  if (gifRunning || !hasRange()) return;
  const job = { videoId: current.id, from: rangeIn(), to: rangeOut(), size: Number($('gifSize').value), fps: Number($('gifFps').value) };
  if (!folder && !(await pickFolder())) return;
  if (gifRunning) return;
  gifRunning = true;
  $('gifBar').removeAttribute('value');
  renderGif();
  const target = folder;
  const r = await api.exportGif({ ...job, folder: target }).catch((e) => ({ error: e.message }));
  gifRunning = false;
  // 成功就收起來；失敗或取消時留著，方便重試
  if (r.file) gifOpen = false;
  renderGif();
  if (r.file) toast(t('gifDone', { size: `${Math.max(0.1, r.bytes / 1e6).toFixed(1)} MB` }), { label: t('showFolder'), run: () => api.openFolder(target) });
  else if (r.error) toast(t('gifFailed', { error: r.error }));
}
api.onGifProgress((p) => { if (gifRunning) $('gifBar').value = p; });

const LOOPS = { off: ['', 'loopOff'], one: ['1', 'loopOne'], folder: ['≡', 'loopFolder'] };
let loopMode = 'off';
function setLoop(next, quiet) {
  loopMode = next;
  $('loop').dataset.loop = next;
  $('loopBadge').textContent = LOOPS[next][0];
  $('loop').title = t('loopTip', { mode: t(LOOPS[next][1]) });
  $('loop').setAttribute('aria-label', t(LOOPS[next][1]));
  if (!quiet) toast(t(LOOPS[next][1]));
}
const nextLoop = () => setLoop({ off: 'one', one: 'folder', folder: 'off' }[loopMode]);

function replayFrom(frame) {
  seekTo(frame);
  video.play().catch(() => {});
}

video.addEventListener('ended', () => {
  if (!current) return;
  if (hasRange()) replayFrom(rangeIn());
  else if (loopMode === 'one') replayFrom(0);
  else if (loopMode === 'folder') playNextInList();
});

async function playNextInList() {
  const files = [...$('list').querySelectorAll('[data-path]')].map((el) => el.dataset.path);
  const start = files.indexOf(active?.path);
  const token = openToken;
  // 讀不到的檔案就跳過，最多繞一圈
  for (let i = 1; i <= files.length; i++) {
    const file = files[(start + i) % files.length];
    if (file === active?.path) break;
    const before = openToken;
    if (i === 1 && before !== token) return;
    const ok = await openVideo(file, true);
    if (openToken !== before + 1) return; // 使用者自己點了別支
    if (ok) { replayFrom(hasRange() ? rangeIn() : 0); return; }
  }
  if (current) replayFrom(0);
}

function currentImage() {
  const image = new VideoFrame(video);
  return { image, time: image.timestamp / 1e6 };
}

// 每當新畫面真正顯示時記下它的影格編號，截圖標示才會和畫面一致
function watchFrames() {
  video.requestVideoFrameCallback((_now, meta) => {
    if (current) {
      frameShown(meta.mediaTime);
    }
    watchFrames();
  });
}
watchFrames();

let seekQueued = false;
let settleTimer;
function seekTo(frame) {
  if (!current) return;
  targetFrame = Math.max(0, Math.min(lastFrame(), frame));
  renderPosition();
  if (video.seeking) { seekQueued = true; return; }
  // 對準影格中間，避免落在兩格交界
  video.currentTime = (targetFrame + 0.5) / current.fps;
}
video.addEventListener('seeked', () => {
  if (seekQueued) {
    seekQueued = false;
    if (targetFrame !== null) seekTo(targetFrame);
    return;
  }
  // 跳到同一格時不會有新畫面通知，稍等後直接核對目前畫面
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    if (!current || targetFrame === null || video.seeking) return;
    const { image, time } = currentImage();
    image.close();
    frameShown(time);
  }, 120);
});

function step(n) {
  video.pause();
  seekTo((targetFrame ?? shownFrame) + n);
}

function togglePlay() {
  if (!current) return;
  if (video.paused) video.play().catch(() => {}); else video.pause();
}
video.addEventListener('play', () => {
  if (!video.seeking) targetFrame = null;
  const at = targetFrame ?? shownFrame;
  if (hasRange() && (at < rangeIn() || at >= rangeOut())) seekTo(rangeIn());
  document.body.classList.add('playing');
});
video.addEventListener('pause', () => document.body.classList.remove('playing'));

function setSpeed(v) {
  const s = Math.max(0.1, Math.min(3, Math.round(v * 10) / 10));
  video.defaultPlaybackRate = video.playbackRate = s;
  $('speed').value = s;
  fillTrack($('speed'));
  $('speedText').textContent = `${s.toFixed(1)}×`;
}

function tryLoad(url) {
  return new Promise((resolve) => {
    const finish = (ok) => {
      video.removeEventListener('loadeddata', good);
      video.removeEventListener('error', bad);
      resolve(ok);
    };
    const good = () => finish(video.videoWidth > 0);
    const bad = () => finish(false);
    video.addEventListener('loadeddata', good);
    video.addEventListener('error', bad);
    video.src = url;
  });
}

function setBusy(text, value) {
  $('busy').hidden = !text;
  $('busyText').textContent = text || '';
  $('busyBar').value = value || 0;
}

async function showVideo(v) {
  if (current) current.position = targetFrame ?? shownFrame;
  const token = ++loadToken;
  current = null;
  targetFrame = null;
  seekQueued = false;
  video.pause();
  $('empty').hidden = true;
  $('controls').classList.add('off');
  active = v;
  $('title').textContent = v.name;
  markActive();
  api.cancelProxy(v.id);
  setBusy(null);

  let ok = !v.proxied && await tryLoad(`app://local/video/${v.id}`);
  if (token !== loadToken) return;
  if (!ok) {
    v.proxied = true;
    video.removeAttribute('src');
    video.load();
    setBusy(t('preparing'), v.progress);
    ok = await api.makeProxy(v.id);
    if (token !== loadToken) return;
    ok = ok && await tryLoad(`app://local/proxy/${v.id}`);
    if (token !== loadToken) return;
    setBusy(null);
    if (!ok) { v.proxied = false; toast(t('cannotPlay', { name: v.name })); return; }
  }
  const duration = Number.isFinite(video.duration) ? video.duration : v.duration;
  $('seek').max = Math.max(0, Math.round(duration * v.fps) - 1);
  current = v;
  shownFrame = 0;
  setSpeed(Number($('speed').value));
  $('controls').classList.remove('off');
  seekTo(v.position || 0);
  renderShots();
  renderRange();
  return true;
}
api.onProxyProgress((id, p) => {
  const v = videos.find((x) => x.id === id);
  if (v) v.progress = p;
  if (!$('busy').hidden && active?.id === id) $('busyBar').value = p;
});

let openToken = 0;
async function openVideo(file, fromStart) {
  const token = ++openToken;
  const v = await api.addVideo(file);
  if (token !== openToken) return;
  if (v.error) { toast(v.error); return; }
  let known = videos.find((x) => x.id === v.id);
  if (!known) videos.push(known = v);
  if (fromStart) known.position = 0;
  return known === active ? !!current : showVideo(known);
}

// ---------- 左側列表 ----------
const baseName = (p) => p.split(/[\\/]/).pop();
const shortClock = (sec) => {
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${pad(m % 60)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
};

// 捲到看得見的影片才做縮圖
const thumbs = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    thumbs.unobserve(e.target);
    fillThumb(e.target);
  }
}, { root: $('list'), rootMargin: '150px' });

async function fillThumb(el) {
  const r = await api.thumb(el.dataset.path);
  const note = el.querySelector('small');
  if (r.cloud) note.textContent = t('inCloud');
  else if (r.error) note.textContent = t('unreadable');
  else {
    note.textContent = r.duration ? shortClock(r.duration) : '';
    if (r.url) {
      const img = new Image();
      img.src = r.url;
      img.alt = '';
      el.querySelector('.thumb').replaceChildren(img);
    }
  }
}

function makeItem(entry, isFolder) {
  const el = document.createElement('button');
  el.className = 'item';
  el.title = entry.name;
  el.innerHTML = isFolder
    ? '<svg class="dir" viewBox="0 0 20 20" fill="currentColor"><path d="M2 5.5A1.5 1.5 0 0 1 3.5 4h4l2 2h7A1.5 1.5 0 0 1 18 7.5v7a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 2 14.5z"/></svg><span class="text"><span class="name"></span></span>'
    : '<span class="thumb"></span><span class="text"><span class="name"></span><small></small></span>';
  el.querySelector('.name').textContent = entry.name;
  if (isFolder) el.onclick = () => browse(entry.path);
  else {
    el.dataset.path = entry.path;
    el.onclick = () => openVideo(entry.path);
    thumbs.observe(el);
  }
  return el;
}

function markActive() {
  for (const el of $('list').querySelectorAll('[data-path]')) {
    const on = el.dataset.path === active?.path;
    el.classList.toggle('on', on);
    if (on) el.scrollIntoView({ block: 'nearest' });
  }
}

function renderList(title, folders, files) {
  thumbs.disconnect();
  $('browser').hidden = $('toggle').hidden = false;
  $('up').hidden = !browsing?.parent;
  $('where').textContent = $('where').title = title ?? t('openedVideos');
  $('list').replaceChildren(...folders.map((f) => makeItem(f, true)), ...files.map((f) => makeItem(f, false)));
  if (!folders.length && !files.length) {
    const p = document.createElement('p');
    p.className = 'none';
    p.textContent = t('noVideos');
    $('list').append(p);
  }
  $('list').scrollTop = 0;
  markActive();
}

let browseToken = 0;
async function browse(folder) {
  const token = ++browseToken;
  const r = await api.listFolder(folder);
  if (token !== browseToken) return;
  if (r.error) { toast(r.error); return; }
  browsing = r;
  renderList(r.name, r.folders, r.files);
  // 還沒開任何影片時，直接載入第一支
  if (!active && r.files.length) await openVideo(r.files[0].path);
}

async function openPaths(paths) {
  if (!paths.length) return;
  const { folders, files } = await api.splitPaths(paths);
  if (folders.length) { await browse(folders[0]); return; }
  if (!files.length) return;
  for (const f of files) if (!loose.some((x) => x.path === f)) loose.push({ path: f, name: baseName(f) });
  browseToken++;
  browsing = null;
  renderList(null, [], loose);
  await openVideo(files[0]);
}

function neighbour(n) {
  const items = [...$('list').querySelectorAll('[data-path]')];
  const i = items.findIndex((el) => el.dataset.path === active?.path);
  items[i < 0 ? 0 : i + n]?.click();
}

// ---------- 截圖 ----------
const settled = () => new Promise((resolve) => {
  if (!video.seeking && !seekQueued && targetFrame === null) return resolve();
  const limit = Date.now() + 3000;
  const check = () => ((!video.seeking && !seekQueued && targetFrame === null) || Date.now() > limit ? resolve() : setTimeout(check, 8));
  check();
});

function snapshot(image, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').drawImage(image, 0, 0, w, h);
  return c;
}

async function shoot() {
  if (!current) return;
  if (video.paused) await settled();
  const v = current;
  if (!v) return;
  // VideoFrame 同時帶有畫面與時間戳，播放中截圖時編號才不會和畫面錯開
  const { image, time } = currentImage();
  const frame = Math.max(0, Math.min(lastFrame(), Math.round(time * v.fps)));
  const w = video.videoWidth;
  const h = video.videoHeight;
  const full = v.proxied ? null : snapshot(image, w, h);
  const scale = Math.min(1, 320 / w);
  const thumb = snapshot(image, Math.round(w * scale), Math.round(h * scale));
  image.close();
  $('flash').animate([{ opacity: 0.55 }, { opacity: 0 }], 160);

  const el = document.createElement('button');
  el.className = 'shot saving';
  el.title = `${v.name}\n${t('shotTip')}`;
  el.innerHTML = '<span class="pic"><span class="tick">✓</span></span><span class="cap"></span>';
  el.querySelector('.pic').prepend(thumb);
  const shot = { id: null, videoId: v.id, frame, fps: v.fps, selected: true, el };
  el.onclick = () => { shot.selected = !shot.selected; renderShots(); };
  el.ondblclick = async () => {
    const target = videos.find((x) => x.id === shot.videoId);
    if (target !== current) { target.position = shot.frame; await showVideo(target); }
    video.pause();
    seekTo(shot.frame);
  };
  shots.push(shot);
  $('grid').append(el);
  renderShots();
  el.scrollIntoView({ block: 'nearest' });

  shot.saved = (async () => {
    try {
      const blob = full && await new Promise((r) => full.toBlob(r, 'image/png'));
      if (full && !blob) throw new Error('empty');
      shot.id = await api.saveShot({ videoId: v.id, frame, time: frame / v.fps, data: blob && await blob.arrayBuffer() });
    } catch { shot.id = null; }
    el.classList.remove('saving');
    if (!shot.id) {
      shots = shots.filter((s) => s !== shot);
      el.remove();
      renderShots();
      toast(t('captureFailed'));
    }
  })();
  await shot.saved;
}

function toggleAll() {
  const on = !shots.every((s) => s.selected);
  shots.forEach((s) => { s.selected = on; });
  renderShots();
}

async function removeSelected() {
  const gone = shots.filter((s) => s.selected);
  if (!gone.length) return;
  shots = shots.filter((s) => !s.selected);
  gone.forEach((s) => s.el.remove());
  renderShots();
  await Promise.all(gone.map((s) => s.saved));
  await api.deleteShots(gone.map((s) => s.id).filter(Boolean));
}

function renderFolder() {
  $('folder').textContent = folder ? t('exportTo', { name: folder.split(/[\\/]/).pop() || folder }) : t('chooseFolder');
  $('folder').title = folder || t('chooseFolderTip');
}

async function pickFolder() {
  const f = await api.chooseFolder(folder);
  if (f) {
    folder = f;
    renderFolder();
  }
  return !!f;
}

let exporting = false;
async function exportSelected() {
  const picked = shots.filter((s) => s.selected);
  if (!picked.length || exporting) return;
  exporting = true;
  try {
    if (!folder && !(await pickFolder())) return;
    $('export').disabled = true;
    $('export').textContent = t('exporting');
    await Promise.all(picked.map((s) => s.saved));
    const target = folder;
    const r = await api.exportShots({ ids: picked.map((s) => s.id).filter(Boolean), folder: target, format: $('format').value });
    if (r.error) toast(t('exportFailed', { n: r.done, error: r.error }));
    else toast(t('exported', { n: r.done }), { label: t('showFolder'), run: () => api.openFolder(target) });
  } finally {
    exporting = false;
    renderShots();
  }
}

// ---------- 操作 ----------
$('open').onclick = $('emptyFile').onclick = async () => openPaths(await api.chooseVideos());
$('openFolder').onclick = $('emptyFolder').onclick = async () => openPaths(await api.chooseBrowse());
$('up').onclick = () => browse(browsing.parent);
$('toggle').onclick = () => { $('browser').hidden = !$('browser').hidden; };
$('play').onclick = togglePlay;
video.onclick = togglePlay;
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
$('position').addEventListener('focus', startEdit);
// 第一次點下去時全選，直接打字就會取代；再點一次才是移動游標
let freshClick = false;
$('position').addEventListener('mousedown', () => { freshClick = !editing; });
$('position').addEventListener('click', () => { if (freshClick && editing) $('position').select(); });
$('position').addEventListener('blur', () => endEdit(true));
$('position').addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  if (e.key === 'Enter') endEdit(true);
  if (e.key === 'Escape') endEdit(false);
});
$('setIn').onclick = () => setPoint('in');
$('setOut').onclick = () => setPoint('out');
$('clearRange').onclick = clearRange;
$('gif').onclick = toggleGif;
$('gifMake').onclick = makeGif;
$('gifCancel').onclick = () => api.cancelGif();
$('gifSize').onchange = $('gifFps').onchange = (e) => e.target.blur();
$('loop').onclick = nextLoop;
$('shoot').onclick = shoot;
$('speed').oninput = (e) => setSpeed(Number(e.target.value));
$('speedText').onclick = () => setSpeed(1);
$('all').onclick = toggleAll;
$('remove').onclick = removeSelected;
$('export').onclick = exportSelected;
$('folder').onclick = pickFolder;

$('seek').addEventListener('pointerdown', () => { wasPlaying = !video.paused; video.pause(); });
$('seek').addEventListener('input', (e) => seekTo(Number(e.target.value)));
$('seek').addEventListener('change', () => { if (wasPlaying) video.play().catch(() => {}); wasPlaying = false; });

document.querySelectorAll('[data-mode]').forEach((b) => {
  b.onclick = () => {
    mode = b.dataset.mode;
    document.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x === b));
    renderPosition();
    renderShots();
  };
});

window.addEventListener('keydown', (e) => {
  if (editing || e.metaKey || e.ctrlKey || e.altKey || e.target.tagName === 'SELECT') return;
  const actions = {
    Space: togglePlay,
    ArrowLeft: () => step(e.shiftKey ? -Math.round(current.fps) : -1),
    ArrowRight: () => step(e.shiftKey ? Math.round(current.fps) : 1),
    ArrowUp: () => neighbour(-1),
    ArrowDown: () => neighbour(1),
    KeyS: () => { if (!e.repeat) shoot(); },
    KeyI: () => setPoint('in'),
    KeyO: () => setPoint('out'),
    KeyX: clearRange,
    KeyL: nextLoop,
    KeyG: toggleGif,
    BracketLeft: () => setSpeed(video.playbackRate - 0.1),
    BracketRight: () => setSpeed(video.playbackRate + 0.1),
  };
  if (gifOpen) actions.Escape = toggleGif;
  const run = actions[e.code];
  if (!run || !(current || (active && e.code.startsWith('Arrow') && /Up|Down/.test(e.code)))) return;
  e.preventDefault();
  run();
}, true);
// 空白鍵固定用來播放，不觸發目前聚焦的按鈕
window.addEventListener('keyup', (e) => { if (e.code === 'Space' && current && !editing && e.target.tagName !== 'SELECT') e.preventDefault(); }, true);

window.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drag'); });
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
window.addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('drag');
  openPaths([...e.dataTransfer.files].map(api.pathOf).filter(Boolean));
});
api.onOpenFiles(openPaths);
api.onCommand((c) => {
  // 正在輸入時，全選指的是輸入框裡的文字，也不能誤刪截圖
  if (editing) { if (c === 'select-all') $('position').select(); return; }
  ({ export: exportSelected, gif: () => { if (current) toggleGif(); }, 'select-all': toggleAll, delete: removeSelected })[c]?.();
});

// ---------- 語言 ----------
function applyLanguage(next) {
  if (editing) endEdit(false);
  language = next;
  document.documentElement.lang = HTML_LANG[next];
  $('language').value = next;
  for (const el of document.querySelectorAll('[data-text]')) el.textContent = t(el.dataset.text);
  for (const el of document.querySelectorAll('[data-title]')) el.title = t(el.dataset.title);
  for (const el of document.querySelectorAll('[data-aria]')) el.setAttribute('aria-label', t(el.dataset.aria));
  for (const s of shots) s.el.title = `${videos.find((v) => v.id === s.videoId).name}\n${t('shotTip')}`;
  $('toast').classList.remove('show');
  if (!$('busy').hidden) $('busyText').textContent = t('preparing');
  setLoop(loopMode, true);
  renderGif();
  renderFolder();
  renderPosition();
  renderShots();
  // 重畫列表，讓標題與提示也換成新語言；捲動位置維持不變
  if (!$('browser').hidden || !$('toggle').hidden) {
    const { hidden } = $('browser');
    const top = $('list').scrollTop;
    if (browsing) renderList(browsing.name, browsing.folders, browsing.files);
    else renderList(null, [], loose);
    $('browser').hidden = hidden;
    $('list').scrollTop = top;
  }
}
$('language').append(...Object.entries(LANGUAGES).map(([code, name]) => new Option(name, code)));
$('language').onchange = (e) => {
  applyLanguage(e.target.value);
  api.setLanguage(e.target.value);
  e.target.blur();
};

setSpeed(1);
applyLanguage('zh');
api.getLanguage().then((saved) => { if (saved !== language) applyLanguage(saved); });
