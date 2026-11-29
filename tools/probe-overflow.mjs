// Report overflow sources in both axes.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const size = flag('size', '390x844');
const [w, h] = size.split('x').map(Number);

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `ov-${Date.now()}`);
const log = fs.openSync(path.resolve('build/ov-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9577', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling',
  `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9577/json/list')).json();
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
  const de = document.documentElement;
  const b = document.body;
  const r = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const box = el.getBoundingClientRect();
    return { top: Math.round(box.top), bottom: Math.round(box.bottom), left: Math.round(box.left), right: Math.round(box.right), w: Math.round(box.width), h: Math.round(box.height) };
  };
  // Anything sticking out past the viewport, in either axis.
  const out = [];
  for (const el of document.querySelectorAll('*')) {
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) continue;
    if (box.right > window.innerWidth - 1 || box.bottom > window.innerHeight - 1) {
      out.push((el.id ? '#' + el.id : el.tagName.toLowerCase()) + '.' + (el.className && typeof el.className === 'string' ? el.className.split(' ')[0] : '') + ' ' +
        'r=' + Math.round(box.right) + ' b=' + Math.round(box.bottom) + ' l=' + Math.round(box.left));
      if (out.length >= 14) break;
    }
  }
  return {
    viewport: [window.innerWidth, window.innerHeight],
    docScroll: [de.scrollWidth, de.scrollHeight],
    bodyScroll: [b.scrollWidth, b.scrollHeight],
    htmlOverflow: getComputedStyle(de).overflow,
    bodyOverflow: getComputedStyle(b).overflow,
    bodyMargin: getComputedStyle(b).margin,
    bodyPadding: getComputedStyle(b).padding,
    page: r('.page'),
    stage: r('.stage'),
    device: r('.device'),
    cartridge: r('.cartridge'),
    protruding: out,
  };
})())`)), null, 2));

ws.close();
child.kill();
process.exit(0);