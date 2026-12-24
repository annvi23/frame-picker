// 用法：electron test/e2e.js <測試影片資料夾> <輸出資料夾>
const { app, dialog, nativeImage, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const [inDir, outDir] = process.argv.slice(-2).map((p) => path.resolve(p));
fs.mkdirSync(outDir, { recursive: true });
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [outDir] });
dialog.showMessageBoxSync = () => 0;
// 測試用自己的設定資料夾，不動到平常使用的設定
app.setPath('userData', require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'fp-test-')));
require('../src/main.js');
// 測試視窗被蓋住時也要照常繪製
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', m); };
function decode(img) {
  const { width, height } = img.getSize();
  const b = img.toBitmap();
  let n = 0;
  for (let i = 0; i < 12; i++) {
    const o = (Math.floor(height / 30) * width + Math.floor((i + 0.5) * width / 12)) * 4;
    if (b[o + 1] > 128) n |= 1 << i;
  }
  const o = (Math.floor(height * 0.7) * width + Math.floor(width / 2)) * 4;
  return { n, rgb: [b[o + 2], b[o + 1], b[o]], width, height };
}
app.whenReady().then(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const win = BrowserWindow.getAllWindows()[0];
  const js = (s) => win.webContents.executeJavaScript(s);
  win.webContents.on('console-message', (e) => console.log('console:', e.message));
  const shotUI = async (n) => fs.writeFileSync(path.join(outDir, n), (await win.webContents.capturePage()).toPNG());
  await shotUI('ui-empty.png');
  const expected = [];
  const real = { 'h264_2997.mp4': 239, 'prores_23976.mov': 191 }; // 聲音比畫面長的檔案
  for (const f of fs.readdirSync(inDir).filter((x) => /\.(mp4|mov)$/.test(x))) {
    await js(`openPaths([${JSON.stringify(path.join(inDir, f))}])`);
    const st = await js(`({fps:current?.fps, max:lastFrame(), proxied:!!current?.proxied, w:video.videoWidth})`);
    console.log(f, JSON.stringify(st));
    await js(`seekTo(${st.max}); settled()`);
    st.max = await js('lastFrame()');
    ok(st.max + 1 === (real[f] || Math.round(8 * st.fps)), `${f} 總影格 ${st.max + 1}`);
    for (const n of [0, 1, 77, 100, st.max]) {
      await js(`seekTo(${n}); shoot()`);
      const got = await js('shots.at(-1).frame');
      ok(got === n, `${f} 跳到 ${n} → 標示 ${got}`);
      expected.push(n);
    }
    await js(`seekTo(50); step(1); step(1); step(1); step(-1); shoot()`);
    ok(await js('shots.at(-1).frame') === 52, `${f} 逐格前進後退 → 52`);
    expected.push(52);
    // 播放中連續截圖
    for (const speed of [0.1, 3]) {
      await js(`seekTo(10); settled()`);
      const r = await js(`(async()=>{setSpeed(${speed}); await video.play(); await new Promise(r=>setTimeout(r,${speed < 1 ? 1500 : 500})); const t0=performance.now(), a=video.currentTime; await new Promise(r=>setTimeout(r,${speed < 1 ? 4000 : 1500})); const rate=(video.currentTime-a)/((performance.now()-t0)/1000); for(let i=0;i<6;i++) await shoot(); video.pause(); setSpeed(1); return {rate, f:shots.slice(-6).map(s=>s.frame)}})()`);
      ok(Math.abs(r.rate / speed - 1) < 0.25, `${f} ${speed}× 實測 ${r.rate.toFixed(2)}×`);
      expected.push(...r.f);
    }
  }
  // 資料夾瀏覽
  await js(`browse(${JSON.stringify(inDir)})`);
  ok(await js(`$('list').querySelectorAll('[data-path]').length`) === 4, '資料夾列出 4 支影片');
  ok(await js(`$('list').querySelector('.on')?.dataset.path === current.path`), '標示目前影片');
  await js(`document.querySelector('[data-path$="hevc_60.mp4"]').click()`);
  await new Promise((r) => setTimeout(r, 1500));
  ok(await js(`current?.name`) === 'hevc_60.mp4', '單點直接開啟');
  ok(await js(`document.querySelectorAll('.item img').length`) === 4, '縮圖都有出現');
  await js(`browse(browsing.parent)`);
  ok(await js(`[...document.querySelectorAll('.item .name')].some((e) => e.textContent === ${JSON.stringify(path.basename(inDir))})`), '回到上一層看得到該資料夾');
  await js(`[...document.querySelectorAll('.item')].find((e) => e.title === ${JSON.stringify(path.basename(inDir))}).click()`);
  await new Promise((r) => setTimeout(r, 800));
  ok(await js(`browsing.path`) === inDir, '單點進入子資料夾');
  // 快速切換：中途改點別支，轉檔要停掉且最後開的是最後點的
  await js(`['prores_23976.mov','h264_25.mov','prores_23976.mov','h264_2997.mp4'].forEach((n) => document.querySelector('[data-path$="' + n + '"]').click())`);
  await new Promise((r) => setTimeout(r, 1500));
  ok(await js(`current?.name`) === 'h264_2997.mp4', '快速連點以最後一支為準');
  await new Promise((r) => setTimeout(r, 500));
  await shotUI('ui-time.png');
  await js(`document.querySelector('[data-mode=frame]').click()`);
  ok(/格/.test(await js(`$('position').value`)), '切換成影格顯示');
  await js(`shots[0].el.click(); shots[3].el.click()`);
  await shotUI('ui-frame.png');
  ok(await js(`shots.filter(s=>s.selected).length`) === expected.length - 2, '取消選取 2 張');
  await js('exportSelected()');
  const pngs = fs.readdirSync(outDir).filter((x) => /_F\d+/.test(x));
  ok(pngs.length === expected.length - 2, `匯出 ${pngs.length} 張`);
  let bad = 0;
  const colors = {};
  for (const p of pngs) {
    const d = decode(nativeImage.createFromPath(path.join(outDir, p)));
    const n = +/_F(\d+)/.exec(p)[1];
    colors[p.split('_00-')[0]] = `${d.rgb} ${d.width}x${d.height}`;
    if (d.n !== n) { bad++; console.log('  不符', p, d.n); }
  }
  ok(!bad, `圖片內容與影格編號一致（不符 ${bad}）`);
  console.log(colors);
  await js(`shots.forEach(s=>s.selected=false); shots[0].selected=true; $('format').value='jpg'; exportSelected()`);
  await js('exportSelected()');
  ok(fs.readdirSync(outDir).filter((x) => x.endsWith('.jpg')).length === 2, 'JPG 匯出，且同名不覆蓋');
  const before = await js('shots.length');
  await js('removeSelected()');
  ok(await js('shots.length') === before - 1, '刪除');
  const mine = () => fs.readdirSync(os.tmpdir()).filter((x) => x.startsWith(`frame-picker-${process.pid}-`));
  ok(mine().length === 1, '暫存存在');
  app.on('quit', () => { ok(mine().length === 0, '關閉後暫存已清除'); console.log('失敗數', fails); });
  win.close();
});
setTimeout(() => { console.log('逾時'); app.exit(1); }, 120000);
