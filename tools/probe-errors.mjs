// Capture console errors while a ROM boots with bootix.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const romPath = flag('rom', 'build/test-rom.gb');

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `err-${Date.now()}`);
const log = fs.openSync(path.resolve('build/err-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9499', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion', `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9499/json/list')).json();
const page = list.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const logs = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails;
    logs.push(`EXC: ${d.exception?.description || d.text}`);
  }
  if (m.method === 'Runtime.consoleAPICalled') {
    logs.push(`${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
  }
});
await new Promise((r) => ws.addEventListener('open', r));
const send = (method, params = {}) => new Promise((res) => {
  const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params }));
});
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  return r.result?.result?.value;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });
await sleep(2500);

const b64 = fs.readFileSync(romPath).toString('base64');
await evaluate(`(() => {
  const bin = atob(${JSON.stringify(b64)});
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], 'test-rom.gb', { type: 'application/octet-stream' }));
  const input = document.getElementById('file-input');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`);

for (let i = 0; i < 12; i++) {
  await sleep(1000);
  const s = JSON.parse(await evaluate(`JSON.stringify({
    fps: (document.getElementById('hud-fps')||{}).textContent,
    running: !!(window.__gbStarted !== false),
    boot: window.__gb ? window.__gb.bootRomActive : 'n/a',
    pc: window.__gb ? '0x' + window.__gb.cpu.pc.toString(16) : 'n/a',
    frames: window.__gb ? window.__gb.frameCount : 'n/a',
  })`));
  console.log(`t=${i + 1}s`, JSON.stringify(s));
}

console.log('--- logs ---');
for (const l of logs.slice(0, 20)) console.log(' ', l);

ws.close();
child.kill();
process.exit(0);