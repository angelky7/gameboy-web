// Load a ROM through the real file input and verify bootix + cover art.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const romPath = flag('rom', 'build/test-rom.gb');

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `load-probe-${Date.now()}`);
const log = fs.openSync(path.resolve('build/load-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9488', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion', `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9488/json/list')).json();
const page = list.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const exceptions = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') {
    exceptions.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  }
});
await new Promise((r) => ws.addEventListener('open', r));
const send = (method, params = {}) => new Promise((res) => {
  const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params }));
});
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300));
  return r.result?.result?.value;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });
await sleep(2500);

const b64 = fs.readFileSync(romPath).toString('base64');
const injected = await evaluate(`(() => {
  const bin = atob(${JSON.stringify(b64)});
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const file = new File([bytes], ${JSON.stringify(path.basename(romPath))}, { type: 'application/octet-stream' });
  const dt = new DataTransfer();
  dt.items.add(file);
  const input = document.getElementById('file-input');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return input.files.length;
})()`);

// bootix takes ~700k instructions before the game starts; wait for the title.
let ready = false;
for (let i = 0; i < 60; i++) {
  await sleep(250);
  const title = await evaluate(`(document.getElementById('hud-title')||{}).textContent || ''`);
  if (title && title !== '未载�?ROM') { ready = true; break; }
}
await sleep(2500); // let the cover capture land

const state = JSON.parse(await evaluate(`JSON.stringify({
  injected: ${injected},
  hudTitle: (document.getElementById('hud-title')||{}).textContent,
  fps: (document.getElementById('hud-fps')||{}).textContent,
  cartState: (document.getElementById('cartridge')||{dataset:{}}).dataset.state,
  cartTitle: (document.getElementById('cart-title')||{}).textContent,
  cartSub: (document.getElementById('cart-sub')||{}).textContent,
  deviceRunning: !!(document.getElementById('device')||{classList:{contains:()=>false}}).classList.contains('running'),
  coverCoverage: (() => {
    const c = document.getElementById('cart-cover-canvas');
    if (!c) return null;
    const d = c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
    return Math.round(n / (d.length/4) * 100);
  })(),
  canvasBuffer: (() => { const c = document.getElementById('screen'); return [c.width, c.height]; })(),
  canvasDisplay: (() => { const b = document.getElementById('screen').getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; })(),
})`));

console.log('ready:', ready);
console.log(JSON.stringify(state, null, 2));
if (exceptions.length) console.log('exceptions:', exceptions);

const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('build/bootix-loaded.png', Buffer.from(shot.result.data, 'base64'));
console.log('screenshot: build/bootix-loaded.png');

ws.close();
child.kill();
process.exit(0);