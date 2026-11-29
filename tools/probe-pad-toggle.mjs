// Check the screen-pad toggle on desktop and the resulting layout.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const size = flag('size', '1280x800');
const [w, h] = size.split('x').map(Number);

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `pad-${Date.now()}`);
const log = fs.openSync(path.resolve('build/pad-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9688', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling',
  `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9688/json/list')).json();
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

const state = async (label) => {
  const v = await ev(`JSON.stringify((() => {
    const touch = document.getElementById('touch-controls');
    const device = document.getElementById('device');
    const b = device.getBoundingClientRect();
    return {
      touchDisplay: getComputedStyle(touch).display,
      pointerEvents: getComputedStyle(touch).pointerEvents,
      deviceClass: device.className,
      deviceRect: [Math.round(b.width), Math.round(b.height)],
      btnPadIcon: (document.getElementById('btn-pad') || {}).getAttribute ? document.getElementById('btn-pad').getAttribute('icon') : null,
      padSwitch: (document.getElementById('pad-switch') || {}).checked,
    };
  })())`);
  console.log(label.padEnd(22), v);
};

await state('initial (desktop)');
await ev(`document.getElementById('btn-pad').click(); true`);
await sleep(600);
await state('after toggling on');
await ev(`document.getElementById('btn-pad').click(); true`);
await sleep(600);
await state('after toggling off');

const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('build/pad-keyboard-mode.png', Buffer.from(shot.result.data, 'base64'));
console.log('screenshot: build/pad-keyboard-mode.png');

ws.close();
child.kill();
process.exit(0);