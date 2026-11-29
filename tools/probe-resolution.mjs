// Confirm the canvas keeps its native 160x144 buffer and is only scaled by CSS.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `res-${Date.now()}`);
const log = fs.openSync(path.resolve('build/res-chrome.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9455', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion', `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9455/json/list')).json();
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
await sleep(2500);

const r = await send('Runtime.evaluate', {
  expression: `(() => {
    const c = document.getElementById('screen');
    const box = c.getBoundingClientRect();
    const cs = getComputedStyle(c);
    return {
      buffer: [c.width, c.height],
      displayed: [Math.round(box.width), Math.round(box.height)],
      zoom: Math.round((box.width / c.width) * 100) / 100,
      imageRendering: cs.imageRendering,
      hostStyle: document.getElementById('screen-host').style.cssText,
    };
  })()`,
  returnByValue: true,
});
console.log(JSON.stringify(r.result?.result?.value, null, 2));
ws.close(); child.kill();
process.exit(0);
