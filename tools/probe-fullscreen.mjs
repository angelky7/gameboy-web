// Enter fullscreen via a real click and report what is shown.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const size = flag('size', '390x844');
const [w, h] = size.split('x').map(Number);

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `fs-${Date.now()}`);
const log = fs.openSync(path.resolve('build/fs-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9722', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling',
  `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9722/json/list')).json();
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

// Real click so the browser grants user activation for fullscreen.
const rect = JSON.parse(await ev(`JSON.stringify((() => {
  const b = document.getElementById('btn-fullscreen').getBoundingClientRect();
  return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
})())`));

for (const type of ['mousePressed', 'mouseReleased']) {
  await send('Input.dispatchMouseEvent', {
    type, x: rect.x, y: rect.y, button: 'left', clickCount: 1,
  });
}
await sleep(1500);

const state = JSON.parse(await ev(`JSON.stringify((() => {
  const fsEl = document.fullscreenElement;
  const dev = document.getElementById('device');
  const b = dev.getBoundingClientRect();
  return {
    fullscreenId: fsEl ? fsEl.id : null,
    deviceRect: [Math.round(b.width), Math.round(b.height)],
    viewport: [innerWidth, innerHeight],
    touchDisplay: getComputedStyle(document.getElementById('touch-controls')).display,
    hudDisplay: getComputedStyle(document.querySelector('.hud') || dev).display,
    bezelLabel: getComputedStyle(document.querySelector('.bezel-label') || dev).display,
    screen: (() => { const s = document.getElementById('screen').getBoundingClientRect(); return [Math.round(s.width), Math.round(s.height)]; })(),
  };
})())`));
console.log(JSON.stringify(state, null, 2));

const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('build/fullscreen-device.png', Buffer.from(shot.result.data, 'base64'));
console.log('screenshot: build/fullscreen-device.png');

ws.close();
child.kill();
process.exit(0);