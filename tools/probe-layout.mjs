// Debug probe: report the numbers fitScreen() sees, plus cartridge state.
//   node tools/probe-layout.mjs [--url http://127.0.0.1:8099/]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = flag('url', 'http://127.0.0.1:8099/');

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const profile = path.join(process.env.TEMP || '.', `probe-${Date.now()}`);
const out = fs.openSync(path.resolve('build/probe-chrome.log'), 'w');
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=9444', '--no-first-run',
  '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion', `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: ['ignore', out, out] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9444/json/list')).json();
const page = list.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const errs = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') {
    errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  }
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
    const host = document.getElementById('screen-host');
    const bezel = host.closest('.screen-bezel');
    const dev = document.getElementById('device');
    const bs = bezel ? getComputedStyle(bezel) : null;
    const touch = document.getElementById('touch-controls');
    const cart = document.getElementById('cartridge');
    return {
      innerH: window.innerHeight,
      innerW: window.innerWidth,
      hostRect: host ? [Math.round(host.getBoundingClientRect().width), Math.round(host.getBoundingClientRect().height)] : null,
      hostStyle: host ? host.style.width + ' / ' + host.style.height : null,
      bezelClientW: bezel ? bezel.clientWidth : null,
      bezelPad: bs ? [bs.paddingLeft, bs.paddingRight, bs.paddingTop, bs.paddingBottom] : null,
      bezelTop: bezel ? Math.round(bezel.getBoundingClientRect().top) : null,
      devRect: dev ? [Math.round(dev.getBoundingClientRect().width), Math.round(dev.getBoundingClientRect().height)] : null,
      touchDisplay: touch ? getComputedStyle(touch).display : null,
      touchH: touch ? Math.round(touch.getBoundingClientRect().height) : null,
      cartState: cart ? cart.dataset.state : null,
      cartRect: cart ? [Math.round(cart.getBoundingClientRect().width), Math.round(cart.getBoundingClientRect().height)] : null,
      scaleSetting: (window.__gbSettings && window.__gbSettings.scale) || 'n/a',
      fpsText: (document.getElementById('hud-fps') || {}).textContent,
    };
  })()`,
  returnByValue: true,
});
console.log(JSON.stringify(r.result?.result?.value, null, 2));
if (errs.length) console.log('errors:', errs);
ws.close(); child.kill();
process.exit(0);
