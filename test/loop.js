// 用法：electron test/loop.js <測試影片資料夾>　驗證出入點與重複播放
const { app, dialog, BrowserWindow } = require('electron');
const dir = require('path').resolve(process.argv.at(-1));
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
dialog.showMessageBoxSync = () => 0;
// 測試用自己的設定資料夾，不動到平常使用的設定
app.setPath('userData', require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'fp-test-')));
require('../src/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', m); };
app.whenReady().then(async () => {
  await wait(1200);
  const win = BrowserWindow.getAllWindows()[0];
  const js = (s) => win.webContents.executeJavaScript(s);
  win.webContents.on('console-message', (e) => console.log('console:', e.message));
  await js(`browse(${JSON.stringify(dir)})`);
  await js(`window.seen=[]; window.log=setInterval(()=>{ if(current&&!video.paused&&!video.seeking&&targetFrame===null) seen.push(shownFrame) },5); 0`);
  const watch = async (ms) => { await js('seen.length=0'); await wait(ms); return js('({min:Math.min(...seen),max:Math.max(...seen),wraps:seen.filter((f,i)=>i&&f<seen[i-1]).length,paused:video.paused,name:current?.name,frame:shownFrame})'); };
  await js(`seekTo(50); settled()`); await js(`setPoint('in'); seekTo(65); settled()`); await js(`setPoint('out'); seekTo(150); settled()`);
  await js('video.play()'); await wait(300);
  let r = await watch(3000);
  ok(r.min >= 50 && r.max <= 66 && r.wraps >= 3, `範圍循環 ${JSON.stringify(r)}`);
  await js('setSpeed(3)'); r = await watch(2000);
  ok(r.min >= 50 && r.max <= 69 && r.wraps >= 5, `3× 範圍循環 ${JSON.stringify(r)}`);
  await js(`clearRange(); seekTo(lastFrame()-20); settled()`); await js(`setPoint('in'); video.play()`); r = await watch(2000);
  ok(r.min >= 170 && r.wraps >= 2, `只設入點，循環到片尾 ${JSON.stringify(r)}`);
  // 出入點永遠成對，用真正的按鈕測
  const press = async (frame, id) => { await js(`video.pause(); seekTo(${frame}); settled()`); await js(`$('${id}').click()`); return js(`[current.in, current.out].join()`); };
  await js('video.pause(); clearRange()');
  ok(await press(80, 'setOut') === '0,80', '只按出點 → 入點自動在片頭');
  await js('clearRange()');
  ok(await press(40, 'setIn') === '40,199', '只按入點 → 出點自動在片尾');
  ok(await press(40, 'setOut') === '40,199', '同一格按出點 → 入點保留');
  ok(await press(90, 'setOut') === '40,90', '再按出點 → 入點保留');
  ok(await press(120, 'setOut') === '40,120', '出點往後移 → 入點保留');
  ok(await press(60, 'setIn') === '60,120', '入點往後移 → 出點保留');
  ok(await press(20, 'setOut') === '0,20', '出點設在入點之前 → 兩點仍在');
  ok(await press(150, 'setIn') === '150,199', '入點設在出點之後 → 兩點仍在');
  ok(await js(`$('setIn').classList.contains('set') && $('setOut').classList.contains('set') && !$('range').hidden`), '兩個按鈕與範圍都有標示');
  // 用滑鼠拖移入點與出點
  await press(40, 'setIn'); await press(120, 'setOut');
  // 小視窗、而且提示訊息還在畫面上時也要拖得動
  win.setSize(1000, 720); await wait(400);
  await js(`toast(t('samePoint'))`); await wait(250);
  const drag = async (side, frame) => {
    const p = await js(`(() => { const h = document.querySelector('#range b[data-side=${side}]').getBoundingClientRect(), b = $('band').getBoundingClientRect(); return { x: Math.round(h.x + 7), y: Math.round(h.y + 4), to: Math.round(b.x + b.width * ${frame} / lastFrame()) }; })()`);
    win.webContents.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
    win.webContents.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 6; i++) { win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(p.x + (p.to - p.x) * i / 6), y: p.y, button: 'left', modifiers: ['leftButtonDown'] }); await wait(40); }
    win.webContents.sendInputEvent({ type: 'mouseUp', x: p.to, y: p.y, button: 'left', clickCount: 1 });
    await wait(200); await js('settled()');
    return js('({ in: current.in, out: current.out, frame: shownFrame, paused: video.paused })');
  };
  r = await drag('in', 70); ok(Math.abs(r.in - 70) <= 1 && r.out === 120 && r.frame === r.in, `拖移入點 ${JSON.stringify(r)}`);
  r = await drag('out', 160); ok(Math.abs(r.out - 160) <= 1 && r.frame === r.out, `拖移出點 ${JSON.stringify(r)}`);
  r = await drag('in', 190); ok(r.in === r.out - 1, `入點不會拖過出點 ${JSON.stringify(r)}`);
  await js(`current.in = 40; renderRange(); void video.play()`); await wait(300);
  r = await drag('out', 60); ok(!r.paused && Math.abs(r.out - 60) <= 1, '播放中拖移，放開後繼續播放');
  r = await watch(1500); ok(r.min >= 40 && r.max <= 62 && r.wraps >= 1, `拖移後照新範圍循環 ${JSON.stringify(r)}`);
  await js('video.pause()');
  win.setSize(1440, 840); await wait(300);
  await js(`clearRange(); setLoop('one'); seekTo(lastFrame()-30); settled()`); await js('video.play()'); r = await watch(1800);
  ok(!r.paused && r.min < 20 && r.name === 'h264_25.mov', `重複單支 ${JSON.stringify(r)}`);
  await js(`setLoop('folder'); seekTo(lastFrame()-10); settled()`); await js(`video.play()`);
  const names = [];
  for (let t = 0; t < 600 && names.length < 6; t++) { const n = await js('current && !video.paused ? current.name : null'); if (n && n !== names.at(-1)) names.push(n); await wait(100); }
  if (names.length < 6) console.log('狀態', await js(`JSON.stringify({ current: current?.name, active: active?.name, paused: video.paused, ended: video.ended, t: video.currentTime, d: video.duration, rate: video.playbackRate, ready: video.readyState, busy: $('busy').hidden ? null : $('busyBar').value, toast: $('toast').textContent })`));
  ok(names.join() === ['h264_25.mov', 'h264_2997.mp4', 'hevc_60.mp4', 'prores_23976.mov', 'h264_25.mov', 'h264_2997.mp4'].join(), `資料夾循環 ${names.join(' → ')}`);
  await js(`setLoop('off'); seekTo(lastFrame()-10); settled()`); await js('video.play()'); await wait(1200);
  ok(await js('video.paused'), '播完停止');
  // 手動輸入位置（用真正的滑鼠與鍵盤事件）
  const type = async (text, key = 'Enter') => {
    const p = await js(`(() => { const r = $('position').getBoundingClientRect(); return { x: Math.round(r.x + 20), y: Math.round(r.y + 10) }; })()`);
    for (const t of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type: t, ...p, button: 'left', clickCount: 1 });
    await wait(100);
    for (const c of text) win.webContents.sendInputEvent({ type: 'char', keyCode: c });
    await wait(100);
    for (const t of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type: t, keyCode: key });
    await js('settled()'); await wait(200);
    return js(`({ frame: shownFrame, text: $('position').value, editing, shots: shots.length })`);
  };
  win.focus();
  win.webContents.focus();
  await js(`openVideo(${JSON.stringify(require('path').join(dir, 'h264_2997.mp4'))})`);
  await js(`document.querySelector('[data-mode=time]').click()`);
  for (const [text, shown] of [['5.3', '00:00:05.3'], ['0:02.7', '00:00:02.7'], ['00:00:04', '00:00:04.0']]) {
    r = await type(text);
    ok(r.text === shown && !r.editing, `輸入 ${text} → ${r.text}（${r.frame} 格）`);
  }
  const at = r.frame;
  r = await type('abc'); ok(r.frame === at && r.text === '00:00:04.0', '亂打不會跳走');
  r = await type('1.0', 'Escape'); ok(r.frame === at, 'Esc 取消');
  r = await type('99:00'); ok(r.frame === await js('lastFrame()'), '超過片長就到最後一格');
  await js(`document.querySelector('[data-mode=frame]').click()`);
  r = await type('123'); ok(r.frame === 123 && r.text === '123 格' && r.shots === 0, `影格輸入 123 → ${r.text}`);
  for (const w of [1440, 1100, 980]) { win.setSize(w, 700); await wait(300);
    ok(await js(`$('controls').scrollWidth <= $('controls').clientWidth && $('shoot').getBoundingClientRect().right <= $('controls').getBoundingClientRect().right`), `視窗寬 ${w} 控制列沒有超出`); }
  console.log('失敗數', fails); win.close();
});
setTimeout(() => { console.log('逾時'); app.exit(1); }, 150000);
