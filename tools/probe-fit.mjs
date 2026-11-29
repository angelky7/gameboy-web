// Dump the numbers fitScreen() uses, to explain a small scale.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const size = flag('size', '844x390');
const [w, h] = size.split('x').map(Number);

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `fit-${Date.now()}`);
const log = fs.openSync(path.resolve('build/fit-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9544', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling',
  `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9544/json/list')).json();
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

console.log(JSON.stringify(JSON.parse(await ev(`JSON.stringify((() => {
  const dpad = document.getElementById('dpad');
  const padRight = document.querySelector('.pad-right');
  const device = document.getElementById('device');
  const touch = document.getElementById('touch-controls');
  return {
    innerW: window.innerWidth,
    innerH: window.innerHeight,
    touchEnabled: touch.classList.contains('enabled'),
    touchDisplay: getComputedStyle(touch).display,
    dpadW: Math.round(dpad.getBoundingClientRect().width),
    padRightW: Math.round(padRight.getBoundingClientRect().width),
    deviceTop: Math.round(device.getBoundingClientRect().top),
    deviceH: Math.round(device.getBoundingClientRect().height),
    controlsH: Math.round(touch.getBoundingClientRect().height),
    landscapeMQ: matchMedia('(orientation: landscape)').matches,
  };
})())`)), null, 2));

ws.close();
child.kill();
process.exit(0);