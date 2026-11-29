// Measure the screen scale in a given viewport size.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const size = flag('size', '844x390');
const [w, h] = size.split('x').map(Number);

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `scale-${Date.now()}`);
const log = fs.openSync(path.resolve('build/scale-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9533', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding', `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9533/json/list')).json();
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
await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url });
await sleep(2600);
await ev('window.dispatchEvent(new Event("resize")); true');
await sleep(900);

console.log(JSON.stringify(JSON.parse(await ev(`JSON.stringify({
  viewport: [window.innerWidth, window.innerHeight],
  buffer: (() => { const c = document.getElementById('screen'); return [c.width, c.height]; })(),
  displayed: (() => { const b = document.getElementById('screen').getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; })(),
  bezel: (() => { const b = document.querySelector('.screen-bezel').getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; })(),
  device: (() => { const b = document.getElementById('device').getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; })(),
  scale: getComputedStyle(document.getElementById('screen-host')).getPropertyValue('--gb-pixel-scale').trim(),
})`)), null, 2));

ws.close();
child.kill();
process.exit(0);