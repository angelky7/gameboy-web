// Probe the boot ROM UI state (mode, status text, cartridge state, fps).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `bootrom-probe-${Date.now()}`);
const log = fs.openSync(path.resolve('build/bootrom-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9477', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion', `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9477/json/list')).json();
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
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });
await sleep(3000);

const probe = `JSON.stringify({
  bootromMode: (document.getElementById('bootrom-mode') || {}).value,
  bootromStatus: (document.getElementById('bootrom-status') || {}).textContent,
  cartState: (document.getElementById('cartridge') || { dataset: {} }).dataset.state,
  cartTitle: (document.getElementById('cart-title') || {}).textContent,
  cartSub: (document.getElementById('cart-sub') || {}).textContent,
  fps: (document.getElementById('hud-fps') || {}).textContent,
  hudTitle: (document.getElementById('hud-title') || {}).textContent,
  coverOpaque: (() => {
    const c = document.getElementById('cart-cover-canvas');
    if (!c) return null;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let nonZero = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) nonZero++;
    return Math.round((nonZero / (d.length / 4)) * 100);
  })(),
  deviceRunning: !!(document.getElementById('device') || { classList: { contains: () => false } }).classList.contains('running'),
  bootRomActive: window.__gb ? window.__gb.bootRomActive : null,
})`;

const r = await send('Runtime.evaluate', { expression: probe, returnByValue: true });
console.log(JSON.stringify(JSON.parse(r.result?.result?.value || '{}'), null, 2));

ws.close();
child.kill();
process.exit(0);