// Verify the mismatch guard: DMG boot ROM + CGB cartridge must warn and skip.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');
const bootPath = flag('boot', 'build/bootroms/dmg_boot.bin');
const romPath = flag('rom', 'test-roms/cgb-acid2.gb');

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `mix-${Date.now()}`);
const log = fs.openSync(path.resolve('build/mix-probe.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9644', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling',
  `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', log, log] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9644/json/list')).json();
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
await send('Page.navigate', { url });
await sleep(2500);

// 1) Load the DMG boot ROM through the real settings input.
const bootB64 = fs.readFileSync(bootPath).toString('base64');
await ev(`(function(){
  var bin = atob(${JSON.stringify(bootB64)});
  var b = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  var dt = new DataTransfer();
  dt.items.add(new File([b], 'dmg_boot.bin', { type: 'application/octet-stream' }));
  var inp = document.getElementById('bootrom-input');
  inp.files = dt.files;
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`);
await sleep(1200);
console.log('after loading DMG boot ROM:', await ev(`JSON.stringify({
  mode: (document.getElementById('bootrom-mode')||{}).value,
  status: (document.getElementById('bootrom-status')||{}).textContent,
})`));

// 2) Load a CGB cartridge; it should warn and skip the mismatched boot ROM.
const romB64 = fs.readFileSync(romPath).toString('base64');
await ev(`(function(){
  var bin = atob(${JSON.stringify(romB64)});
  var b = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  var dt = new DataTransfer();
  dt.items.add(new File([b], 'cgb-acid2.gb', { type: 'application/octet-stream' }));
  var inp = document.getElementById('file-input');
  inp.files = dt.files;
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`);
await sleep(3000);

console.log('after loading CGB cart     :', await ev(`JSON.stringify({
  toast: window.__gbLastToast || '',
  bootActive: window.__gb ? window.__gb.bootRomActive : null,
  model: window.__gb ? window.__gb.bus.model.key : null,
  cgbMode: window.__gb ? window.__gb.bus.cgbMode : null,
  hud: (document.getElementById('hud-mode')||{}).textContent,
  status: (document.getElementById('bootrom-status')||{}).textContent,
})`));

ws.close();
child.kill();
process.exit(0);