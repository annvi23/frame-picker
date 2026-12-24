// 用法：electron test/loop.js <測試影片資料夾>　驗證出入點與重複播放
const { app, dialog, BrowserWindow } = require('electron');
const dir = require('path').resolve(process.argv.at(-1));
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
dialog.showMessageBoxSync = () => 0;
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
  await js(`video.pause(); clearRange(); seekTo(30); settled()`); await js(`setPoint('out'); seekTo(80); settled()`); await js(`setPoint('in')`);
  ok(await js(`current.in===80 && current.out===null`), '入點晚於出點時以新的為準');
  await js(`clearRange(); setLoop('one'); seekTo(lastFrame()-30); settled()`); await js('video.play()'); r = await watch(1800);
  ok(!r.paused && r.min < 20 && r.name === 'h264_25.mov', `重複單支 ${JSON.stringify(r)}`);
  await js(`setLoop('folder'); seekTo(lastFrame()-10); settled()`); await js(`video.play()`);
  const names = [];
  for (let t = 0; t < 160 && names.length < 6; t++) { const n = await js('current && !video.paused ? current.name : null'); if (n && n !== names.at(-1)) names.push(n); await wait(100); }
  ok(names.join() === ['h264_25.mov', 'h264_2997.mp4', 'hevc_60.mp4', 'prores_23976.mov', 'h264_25.mov', 'h264_2997.mp4'].join(), `資料夾循環 ${names.join(' → ')}`);
  await js(`setLoop('off'); seekTo(lastFrame()-10); settled()`); await js('video.play()'); await wait(1200);
  ok(await js('video.paused'), '播完停止');
  for (const w of [1440, 1100, 980]) { win.setSize(w, 700); await wait(300);
    ok(await js(`$('controls').scrollWidth <= $('controls').clientWidth && $('shoot').getBoundingClientRect().right <= $('controls').getBoundingClientRect().right`), `視窗寬 ${w} 控制列沒有超出`); }
  console.log('失敗數', fails); win.close();
});
setTimeout(() => { console.log('逾時'); app.exit(1); }, 55000);
