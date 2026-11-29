// Dump loop diagnostics after loading a ROM (ticks, frames, paused, boot state).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const romPath = flag('rom', 'build/test-rom.gb');

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `loop-${Date.now()}`);
const log = fs.openSync(path.resolve('build/loop-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9522', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion', `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9522/json/list')).json();
const page = list.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const exceptions = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') {
    exceptions.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  }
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
await send('Page.navigate', { url });
await sleep(2500);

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

for (let i = 0; i < 10; i++) {
  await sleep(1000);
  const s = await ev(`JSON.stringify({
    ticks: window.__gbLoopTicks || 0,
    frames: window.__gbFrames || 0,
    boot: window.__gb ? window.__gb.bootRomActive : 'n/a',
    pc: window.__gb ? '0x' + window.__gb.cpu.pc.toString(16) : 'n/a',
    fps: (document.getElementById('hud-fps') || {}).textContent,
  })`);
  console.log(`t=${i + 1}s`, s);
}

console.log('exceptions:', exceptions.length ? exceptions.slice(0, 5) : 'none');
ws.close();
child.kill();
process.exit(0);