// Check the very first painted frame: the screen must already be at its final
// size (no flash of an oversized / unsized canvas).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const size = flag('size', '390x844');
const [w, h] = size.split('x').map(Number);

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `fp-${Date.now()}`);
const log = fs.openSync(path.resolve('build/fp-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9733', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling',
  `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9733/json/list')).json();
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

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });

// Sample the screen size as early as possible during load.
await send('Page.navigate', { url });
const samples = [];
for (let i = 0; i < 40; i++) {
  const r = await send('Runtime.evaluate', {
    expression: `(() => {
      const el = document.getElementById('screen-host');
      if (!el) return 'no-dom';
      const b = el.getBoundingClientRect();
      return Math.round(b.width) + 'x' + Math.round(b.height) + (el.classList.contains('sized') ? ' sized' : ' unsized');
    })()`,
    returnByValue: true,
  });
  const v = r.result?.result?.value;
  if (v && v !== 'no-dom') samples.push(v);
  if (samples.length > 6) break;
  await sleep(40);
}

console.log('first samples:', samples.slice(0, 8).join(' -> '));
await sleep(2000);
const final = await send('Runtime.evaluate', {
  expression: `(() => {
    const b = document.getElementById('screen-host').getBoundingClientRect();
    return Math.round(b.width) + 'x' + Math.round(b.height);
  })()`,
  returnByValue: true,
});
console.log('settled size :', final.result?.result?.value);

ws.close();
child.kill();
process.exit(0);