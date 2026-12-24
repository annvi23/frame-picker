// 用法：node test/smoke.mjs <打包後的執行檔> <測試影片資料夾>　確認安裝好的 app 能開影片並截圖
import { spawn } from 'node:child_process';
import path from 'node:path';
const [exe, dir] = process.argv.slice(2);
// 上次的 app 還開著的話會連錯對象
if (await fetch('http://127.0.0.1:9377/json').then(() => true, () => false)) { console.log('FAIL 連接埠 9377 已被佔用'); process.exit(1); }
const app = spawn(exe, ['--remote-debugging-port=9377'], { stdio: 'ignore' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log('FAIL 逾時'); app.kill('SIGKILL'); process.exit(1); }, 90000);
let page;
while (!page) {
  await wait(500);
  try { page = (await (await fetch('http://127.0.0.1:9377/json')).json()).find((x) => x.type === 'page' && x.url.startsWith('app:')); } catch { /* 還沒啟動完 */ }
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let id = 0;
const waiting = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d.result); };
const js = (expression) => new Promise((resolve) => {
  waiting.set(++id, (r) => resolve(r.exceptionDetails ? `錯誤 ${r.exceptionDetails.exception?.description}` : r.result.value));
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
});
let fails = 0;
await wait(1500);
for (const f of ['h264_25.mov', 'h264_2997.mp4', 'hevc_60.mp4', 'prores_23976.mov']) {
  await js(`openPaths([${JSON.stringify(path.resolve(dir, f))}])`);
  await js('seekTo(77); shoot()');
  const r = await js('JSON.stringify({ name: current?.name, proxied: !!current?.proxied, frame: shots.at(-1)?.frame, saved: !!shots.at(-1)?.id })');
  const ok = r.includes(f) && r.includes('"frame":77') && r.includes('"saved":true');
  if (!ok) fails++;
  console.log(ok ? 'ok  ' : 'FAIL', r);
}
// 先清掉截圖，關閉時才不會跳出確認視窗而卡住
await js(`shots.forEach((s) => { s.selected = true; }); removeSelected()`);
const closed = new Promise((r) => app.once('exit', r));
app.kill();
await Promise.race([closed, wait(5000).then(() => app.kill('SIGKILL'))]);
process.exit(fails ? 1 : 0);
