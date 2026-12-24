// 用法：electron test/lang.js <測試影片資料夾> <輸出資料夾>　驗證三種介面語言
const { app, dialog, BrowserWindow, Menu } = require('electron');
const fs = require('fs');
const path = require('path');
const [dir, outDir] = process.argv.slice(-2).map((p) => path.resolve(p));
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.setPath('userData', fs.mkdtempSync(path.join(require('os').tmpdir(), 'fp-test-')));
let closing;
dialog.showMessageBoxSync = (_w, o) => { closing = o; return 0; };
require('../src/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', m); };
app.whenReady().then(async () => {
  await wait(1500);
  const win = BrowserWindow.getAllWindows()[0];
  const js = (s) => win.webContents.executeJavaScript(s);
  win.webContents.on('console-message', (e) => console.log('console:', e.message));
  ok(await js(`language === 'zh' && $('openFolder').textContent === '開啟資料夾'`), '預設是中文');
  await js(`browse(${JSON.stringify(dir)})`);
  for (const n of [30, 77, 150]) await js(`seekTo(${n}); shoot()`);
  await js(`seekTo(40); settled()`); await js(`setPoint('in')`);
  for (const lang of ['ja', 'en', 'zh']) {
    await js(`$('language').value='${lang}'; $('language').dispatchEvent(new Event('change'))`);
    await wait(150);
    for (const mode of ['time', 'frame']) {
      await js(`document.querySelector('[data-mode=${mode}]').click()`);
      for (const w of [1440, 1100, 980]) {
        win.setSize(w, 760); await wait(250);
        // 每個看得到的按鈕：文字沒被切掉、沒超出所在區塊、彼此沒有重疊
        const bad = await js(`(() => {
          const out = [];
          for (const box of ['header', '#controls .row', 'aside .head', 'footer', '#empty']) {
            const el = document.querySelector(box), b = el.getBoundingClientRect();
            if (!b.width) continue;
            const items = [...el.querySelectorAll('button,select,input,span,strong')].filter((x) => x.offsetWidth && !x.closest('.segment') && !['loopBadge', 'folder', 'title', 'speed'].includes(x.id));
            const rects = items.map((x) => [x.id || x.textContent, x.getBoundingClientRect(), x]);
            for (const [n, r, x] of rects) {
              if (r.left < b.left - (n === 'position' ? 6.5 : 1) || r.right > b.right + 1) out.push(n + ' 超出');
              if (x.scrollWidth > x.clientWidth + 1 && x.tagName !== 'SPAN') out.push(n + ' 被切掉');
            }
            for (let i = 0; i < rects.length; i++) for (let k = i + 1; k < rects.length; k++) {
              const p = rects[i][1], q = rects[k][1];
              if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) out.push(rects[i][0] + '×' + rects[k][0] + ' 重疊');
            }
          }
          return out;
        })()`);
        ok(!bad.length, `${lang} ${mode} 寬 ${w} 版面 ${bad.join('、')}`);
      }
    }
    if (lang === 'en') {
      const left = await js(`[...document.querySelectorAll('button,strong,p,span,b,input')].flatMap((e) => [e.title, e.getAttribute('aria-label'), e.children.length ? '' : e.textContent]).filter((x) => /[\\u3040-\\u30ff\\u4e00-\\u9fff]/.test(x || ''))`);
      ok(!left.length, `英文介面沒有殘留中日文 ${left}`);
    }
    await js(`$('position').focus(); $('position').value='55 f'; endEdit(true); settled()`);
    ok(await js('shownFrame') === 55, `${lang} 輸入影格`);
    ok(Menu.getApplicationMenu().items.some((i) => i.label === { zh: '檔案', ja: 'ファイル', en: 'File' }[lang]), `${lang} 選單`);
    win.setSize(1440, 840); await js(`document.querySelector('[data-mode=time]').click()`); await wait(400);
    fs.writeFileSync(path.join(outDir, `ui-${lang}.png`), (await win.webContents.capturePage()).toPNG());
  }
  ok(await js('shots.length') === 3 && await js('current.in') === 40, '切換語言後截圖與入點都還在');
  await js(`$('language').value='ja'; $('language').dispatchEvent(new Event('change'))`); await wait(200);
  const again = new Promise((r) => win.webContents.once('did-finish-load', r));
  const saved = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8'));
  ok(saved.language === 'ja', '選擇已存檔');
  win.webContents.reload(); await again; await wait(600);
  ok(await js(`document.documentElement.lang === 'ja' && $('openFolder').textContent === 'フォルダを開く'`), '重新載入後仍是日文');
  app.on('quit', () => { ok(/書き出していない/.test(closing?.message), '關閉提醒使用所選語言'); console.log('失敗數', fails); });
  win.close();
});
setTimeout(() => { console.log('逾時'); app.exit(1); }, 90000);
