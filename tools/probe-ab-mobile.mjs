// Measure A/B vs d-pad alignment using the same emulation as the screenshots
// (mobile: true, DPR 2, ROM loaded).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const size = flag('size', '390x844');
const [w, h] = size.split('x').map(Number);
const romPath = flag('rom', 'build/test-rom.gb');

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `abm-${Date.now()}`);
const log = fs.openSync(path.resolve('build/abm-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9677', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling',
  `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9677/json/list')).json();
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
await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.navigate', { url });
await sleep(2600);

const b64 = fs.readFileSync(romPath).toString('base64');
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
await sleep(3500);

console.log(await ev(`JSON.stringify((() => {
  const box = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { top: Math.round(b.top), bottom: Math.round(b.bottom), cy: Math.round((b.top + b.height / 2) * 10) / 10, h: Math.round(b.height) };
  };
  const a = box('[data-button="a"]');
  const b = box('[data-button="b"]');
  const dpad = box('#dpad .dp-center') || box('#dpad');
  const padLeft = box('.pad-left');
  const padRight = box('.pad-right');
  return {
    a, b,
    midpointY: Math.round(((a.cy + b.cy) / 2) * 10) / 10,
    dpadCentreY: dpad.cy,
    delta: Math.round((((a.cy + b.cy) / 2) - dpad.cy) * 10) / 10,
    padLeft, padRight,
    touchAlign: getComputedStyle(document.getElementById('touch-controls')).alignItems,
  };
})())`, null, 2));

ws.close();
child.kill();
process.exit(0);