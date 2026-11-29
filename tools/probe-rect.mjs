// Report the exact viewport-space rects of the device and screen.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const size = flag('size', '844x390');
const [w, h] = size.split('x').map(Number);

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `rect-${Date.now()}`);
const log = fs.openSync(path.resolve('build/rect-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9555', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling',
  `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9555/json/list')).json();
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
await sleep(2800);

console.log(JSON.stringify(JSON.parse(await ev(`JSON.stringify((() => {
  const pick = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), h: Math.round(b.height), w: Math.round(b.width) };
  };
  return {
    viewport: [window.innerWidth, window.innerHeight],
    appBar: pick('mdui-top-app-bar'),
    page: pick('.page'),
    device: pick('.device'),
    shell: pick('.screen-shell'),
    bezel: pick('.screen-bezel'),
    host: pick('#screen-host'),
    hud: pick('.hud'),
  };
})())`)), null, 2));

ws.close();
child.kill();
process.exit(0);