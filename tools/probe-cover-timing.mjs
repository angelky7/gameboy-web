// When does the cartridge cover appear, and does it wait past the boot logo?
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const romPath = flag('rom', 'build/test-rom.gb');

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `cov-${Date.now()}`);
const log = fs.openSync(path.resolve('build/cov-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9744', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling',
  `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9744/json/list')).json();
const page = list.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
await new Promise((r) => ws.addEventListener('open', r));
const send = (method, params = {}) => new Promise((res) => {
  const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params }));
});
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  return r.result?.result?.value;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });
await sleep(2500);

for (let i = 0; i < 120; i++) {
  const ready = await ev(`window.__gbReady === true`);
  if (ready) break;
  await sleep(150);
}
const b64 = fs.readFileSync(romPath).toString('base64');
const t0 = Date.now();
await ev(`(function(){
  var bin = atob(${JSON.stringify(b64)});
  var b = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  var dt = new DataTransfer();
  dt.items.add(new File([b], 'test-rom.gb', { type: 'application/octet-stream' }));
  var inp = document.getElementById('file-input');
  inp.files = dt.files;
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`);

const coverAlpha = `(() => {
  const c = document.getElementById('cart-cover-canvas');
  if (!c) return -1;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
  return Math.round(n / (d.length / 4) * 100);
})()`;

let firstCover = null;
let bootDone = null;
for (let i = 0; i < 60; i++) {
  await sleep(250);
  const st = JSON.parse(await ev(`JSON.stringify({
    boot: window.__gb ? window.__gb.bootRomActive : null,
    frames: window.__gb ? window.__gb.frameCount : 0,
    cover: ${coverAlpha}
  })`));
  const t = ((Date.now() - t0) / 1000).toFixed(1);
  if (bootDone === null && st.boot === false) {
    bootDone = t;
    console.log(`t=${t}s  boot hand-over done (frames=${st.frames})`);
  }
  if (firstCover === null && st.cover > 0) {
    firstCover = t;
    console.log(`t=${t}s  cover appears (coverage=${st.cover}%, frames=${st.frames})`);
    break;
  }
}

if (!firstCover) {
  const dbg = await ev('JSON.stringify(window.__coverDebug || null)');
  console.log('no cover captured; debug:', dbg);
}
if (firstCover && bootDone) {
  console.log(`\ncover captured ${(firstCover - bootDone).toFixed(1)}s after hand-over`);
  console.log('expected ~5s (300 emulated frames)');
}

const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('build/cover-late.png', Buffer.from(shot.result.data, 'base64'));
console.log('screenshot: build/cover-late.png');

ws.close();
child.kill();
process.exit(0);