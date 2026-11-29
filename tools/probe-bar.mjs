// Measure app-bar item rects to find alignment problems.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const size = flag('size', '1258x826');
const [w, h] = size.split('x').map(Number);

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `bar-${Date.now()}`);
const log = fs.openSync(path.resolve('build/bar-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9566', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling',
  `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9566/json/list')).json();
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
await sleep(2400);

const out = await ev(`JSON.stringify((() => {
  const r = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const b = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height),
      midY: Math.round(b.top + b.height / 2),
      ml: cs.marginLeft, mr: cs.marginRight, font: cs.fontSize, display: cs.display,
    };
  };
  return {
    bar: r('mdui-top-app-bar'),
    menu: r('#btn-menu'),
    icon: r('.app-bar-icon'),
    title: r('mdui-top-app-bar-title'),
    menuIconName: (document.getElementById('btn-menu') || {}).getAttribute ? document.getElementById('btn-menu').getAttribute('icon') : null,
  };
})())`);
console.log(JSON.stringify(JSON.parse(out), null, 2));

ws.close();
child.kill();
process.exit(0);