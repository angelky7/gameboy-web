// Quick smoke: load the page, dump console errors and key DOM presence.
//   node tools/smoke.mjs [--url http://127.0.0.1:PORT/]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const urlFlag = flag('url', '');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.md': 'text/markdown; charset=utf-8',
};

function serve(root, port) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const rel = decodeURIComponent(req.url.split('?')[0]);
      let file = path.join(root, rel === '/' ? 'index.html' : rel);
      if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
      if (!fs.existsSync(file)) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

const port = 8123;
const server = await serve(process.cwd(), port);
const url = urlFlag || `http://127.0.0.1:${port}/`;

const chrome = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
].find((p) => fs.existsSync(p));
if (!chrome) { console.error('chrome not found'); process.exit(1); }

const userDir = path.resolve('build/smoke-profile');
const logPath = path.resolve('build/smoke-chrome.log');
const out = fs.openSync(logPath, 'w');
const child = spawn(chrome, [
  '--headless=new', '--remote-debugging-port=9333', '--no-first-run',
  '--no-default-browser-check', '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion',
  `--user-data-dir=${userDir}`, 'about:blank',
], { stdio: ['ignore', out, out] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2500);

const list = await (await fetch('http://127.0.0.1:9333/json/list')).json();
const page = list.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const logs = [];

ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
  if (msg.method === 'Runtime.consoleAPICalled') {
    logs.push(`${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    logs.push(`EXCEPTION: ${d.text} ${d.exception?.description || ''}`);
  }
  if (msg.method === 'Log.entryAdded') {
    logs.push(`LOG ${msg.params.entry.level}: ${msg.params.entry.text}`);
  }
});
await new Promise((r) => ws.addEventListener('open', r));

const send = (method, params = {}) => new Promise((resolve) => {
  const msgId = ++id;
  pending.set(msgId, resolve);
  ws.send(JSON.stringify({ id: msgId, method, params }));
});

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await send('Page.navigate', { url });
await sleep(3000);

const state = await send('Runtime.evaluate', {
  expression: `JSON.stringify({
    hasApp: !!document.querySelector('script[src*="app.js"]'),
    hasFileInput: !!document.getElementById('file-input'),
    hasHudTitle: !!document.getElementById('hud-title'),
    hasScreen: !!document.getElementById('screen'),
    hasDpad: !!document.getElementById('dpad'),
    hasStick: !!document.getElementById('stick'),
    hasSide: !!document.getElementById('side'),
    deviceRect: (() => { const d = document.getElementById('device'); if (!d) return null; const r = d.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })(),
    screenSize: (() => { const s = document.getElementById('screen-host'); if (!s) return null; const r = s.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })(),
    mdui: typeof window.mdui,
  })`,
  returnByValue: true,
});

console.log('state:', state.result?.result?.value);
console.log('logs:');
for (const line of logs) console.log('  ', line);

ws.close();
child.kill();
server.close();
process.exit(0);
