#!/usr/bin/env node
// End-to-end browser check driven over the Chrome DevTools Protocol.
//
//   node tools/browser-test.mjs <rom.gb> [--url http://127.0.0.1:8099/] [--wait 5000]
//
// It launches headless Chrome, opens the emulator page, feeds the ROM through
// the real <input type=file>, then reports console errors, the HUD text and two
// screenshots (full page + raw 160x144 framebuffer).
//
// Node 24 provides a global WebSocket, so this needs no dependencies.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);

const args = process.argv.slice(2);
const romArg = args.find((a) => !a.startsWith('--'));
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

const romPath = romArg ? path.resolve(romArg) : null;
if (!romPath || !fs.existsSync(romPath)) {
  console.error('usage: node tools/browser-test.mjs <rom.gb> [--url URL] [--wait MS]');
  process.exit(2);
}

const startUrl = flag('url', process.env.GB_TEST_URL || 'http://127.0.0.1:8099/');
const settleMs = Number(flag('wait', 5000));
const port = Number(flag('port', 9223));
const outDir = path.resolve('build');
fs.mkdirSync(outDir, { recursive: true });

const chrome = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!chrome) {
  console.error('no Chrome/Edge executable found');
  process.exit(1);
}

const profileDir = path.join(os.tmpdir(), `gbweb-chrome-${Date.now()}`);
fs.mkdirSync(profileDir, { recursive: true });

const chromeLogPath = path.join(outDir, 'chrome.log');
const logFd = fs.openSync(chromeLogPath, 'w');

const child = spawn(chrome, [
  '--headless=new',
  '--no-sandbox',
  '--disable-dev-shm-usage',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profileDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-gpu',
  '--hide-scrollbars',
  '--autoplay-policy=no-user-gesture-required',
  '--window-size=1280,980',
  'about:blank',
], { stdio: ['ignore', logFd, logFd] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForDevtools() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((t) => t.type === 'page');
        if (page && page.webSocketDebuggerUrl) return page;
      }
    } catch { /* not up yet */ }
    await sleep(150);
  }
  throw new Error('devtools endpoint did not come up');
}

class Cdp {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.consoleLogs = [];
    this.exceptions = [];
  }

  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', (e) => reject(new Error(`ws error: ${e.message || 'unknown'}`)), { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.consoleAPICalled') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ');
        this.consoleLogs.push(`[${msg.params.type}] ${text}`);
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        this.exceptions.push(d.exception?.description || d.text || 'exception');
      }
      if (msg.method === 'Log.entryAdded') {
        this.consoleLogs.push(`[log:${msg.params.entry.level}] ${msg.params.entry.text}`);
      }
      const h = this.handlers.get(msg.method);
      if (h) h(msg.params);
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`timeout: ${method}`));
        }
      }, 30000);
    });
  }

  on(method, handler) {
    this.handlers.set(method, handler);
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result.value;
  }
}

function decodePngDataUrl(dataUrl) {
  const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
  return Buffer.from(base64, 'base64');
}

async function main() {
  const page = await waitForDevtools();
  const cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Network.enable');

  const badUrls = [];
  cdp.on('Network.responseReceived', (params) => {
    if (params.response && params.response.status >= 400) {
      badUrls.push(`${params.response.status} ${params.response.url}`);
    }
  });
  cdp.on('Network.loadingFailed', (params) => {
    if (params.errorText) badUrls.push(`failed ${params.type} ${params.errorText}`);
  });

  let loaded = false;
  cdp.on('Page.loadEventFired', () => { loaded = true; });

  await cdp.send('Page.navigate', { url: startUrl });
  for (let i = 0; i < 100 && !loaded; i++) await sleep(100);
  await sleep(1200);

  const romBase64 = fs.readFileSync(romPath).toString('base64');
  const injected = await cdp.evaluate(`(() => {
    const b64 = ${JSON.stringify(romBase64)};
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const file = new File([bytes], ${JSON.stringify(path.basename(romPath))}, { type: 'application/octet-stream' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.getElementById('file-input');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return input.files.length;
  })()`);

  // Wait for the emulator to start (HUD title changes once a ROM is loaded).
  let started = false;
  for (let i = 0; i < 80; i++) {
    await sleep(125);
    const title = await cdp.evaluate(`document.getElementById('hud-title').textContent`);
    if (title && title !== '未载入 ROM') { started = true; break; }
  }
  await sleep(settleMs);

  const diagnostics = await cdp.evaluate(`({
    files: document.getElementById('file-input').files.length,
    toast: document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent,
    started: !!window.__gbStarted,
  })`);
  diagnostics.injectedFiles = injected;
  diagnostics.startedViaTitle = started;
  diagnostics.badResources = badUrls;

  const hud = await cdp.evaluate(`({
    title: document.getElementById('hud-title').textContent,
    mode: document.getElementById('hud-mode').textContent,
    fps: document.getElementById('hud-fps').textContent,
    info: document.getElementById('rom-info').innerText.replace(/\\s+/g, ' ').trim().slice(0, 400),
    overlayHidden: document.getElementById('drop-overlay').classList.contains('hidden'),
    canvas: (() => { const c = document.getElementById('screen'); return { w: c.width, h: c.height }; })(),
  })`);

  const canvasDataUrl = await cdp.evaluate(`document.getElementById('screen').toDataURL('image/png')`);
  fs.writeFileSync(path.join(outDir, 'browser-screen.png'), decodePngDataUrl(canvasDataUrl));

  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(outDir, 'browser-ui.png'), Buffer.from(shot.data, 'base64'));

  // ---- UI smoke: save state, load state, theme switch, pause, reset ----
  const ui = {};
  const toastText = () => cdp.evaluate(`document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent`);

  await cdp.evaluate(`document.getElementById('btn-save-state').click(); true`);
  await sleep(700);
  ui.saveToast = await toastText();

  await cdp.evaluate(`document.getElementById('btn-load-state').click(); true`);
  await sleep(700);
  ui.loadToast = await toastText();

  ui.stateRows = await cdp.evaluate(`(async () => {
    try {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('gbweb', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const tx = db.transaction('saves', 'readonly');
      const all = await new Promise((res, rej) => { const q = tx.objectStore('saves').getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      return all.map((r) => ({ key: r.key, hasState: !!r.state, thumb: !!r.thumb }));
    } catch (e) { return String(e); }
  })()`);

  await cdp.evaluate(`(() => {
    const s = document.getElementById('theme-select');
    s.value = 'grayscale';
    s.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(600);
  const grayShot = await cdp.evaluate(`document.getElementById('screen').toDataURL('image/png')`);
  fs.writeFileSync(path.join(outDir, 'browser-screen-gray.png'), decodePngDataUrl(grayShot));

  await cdp.evaluate(`document.getElementById('btn-pause').click(); true`);
  await sleep(400);
  ui.pauseLabel = await cdp.evaluate(`document.getElementById('btn-pause').textContent`);
  const pausedFps = await cdp.evaluate(`document.getElementById('hud-fps').textContent`);
  await cdp.evaluate(`document.getElementById('btn-pause').click(); true`);
  await sleep(400);
  ui.resumeLabel = await cdp.evaluate(`document.getElementById('btn-pause').textContent`);

  await cdp.evaluate(`document.getElementById('btn-reset').click(); true`);
  await sleep(400);
  ui.resetToast = await toastText();

  await cdp.evaluate(`document.getElementById('btn-help').click(); true`);
  await sleep(300);
  ui.helpModal = await cdp.evaluate(`!!document.querySelector('.modal-backdrop')`);
  await cdp.evaluate(`document.getElementById('help-close').click(); true`);

  const audioMode = await cdp.evaluate(`(async () => {
    try { return window.__gbAudioMode || 'unknown'; } catch { return 'unknown'; }
  })()`);

  console.log(JSON.stringify({ diagnostics, hud, ui, audioMode, consoleLogs: cdp.consoleLogs, exceptions: cdp.exceptions }, null, 2));

  await cdp.send('Page.close').catch(() => {});
  cdp.ws.close?.();
  return { hud, exceptions: cdp.exceptions };
}

main()
  .then(({ exceptions }) => {
    console.log(`\nfull page screenshot: build/browser-ui.png`);
    console.log(`framebuffer        : build/browser-screen.png`);
    process.exitCode = exceptions.length > 0 ? 1 : 0;
  })
  .catch((err) => {
    console.error('browser test failed:', err.message);
    try {
      const tail = fs.readFileSync(chromeLogPath, 'utf8').trim().split('\n').slice(-14).join('\n');
      if (tail) console.error('chrome log tail:\n' + tail);
    } catch { /* no log */ }
    process.exitCode = 1;
  })
  .finally(async () => {
    try { child.kill(); } catch { /* ignore */ }
    await sleep(300);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
  });