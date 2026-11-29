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
const noRom = args.includes('--no-rom');
const gridFlag = args.includes('--grid');
const tabFlag = flag('tab', '');
const dialogFlag = args.includes('--dialog');
const helpFlag = args.includes('--help');
const themeFlag = flag('theme', '');
const cropFlag = args.includes('--crop');
const mobileFlag = flag('mobile', '');
const namePrefix = flag('prefix', '');
const shotPath = (name) => path.join(outDir, `${namePrefix}${name}`);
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
  '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion',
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
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });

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

  if (mobileFlag) {
    const [mw, mh] = mobileFlag.split('x').map(Number);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: mw, height: mh, deviceScaleFactor: 2, mobile: true,
    });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await sleep(600);
    await cdp.evaluate(`window.dispatchEvent(new Event('resize')); true`);
  }

  let injected = 0;
  let started = false;
  if (!noRom) {
    const romBase64 = fs.readFileSync(romPath).toString('base64');
    // Wait for the module to boot before touching the DOM it creates.
    for (let i = 0; i < 60; i++) {
      const ready = await cdp.evaluate(`!!document.getElementById('file-input')`);
      if (ready) break;
      await sleep(100);
    }
    injected = await cdp.evaluate(`(() => {
      const b64 = ${JSON.stringify(romBase64)};
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const file = new File([bytes], ${JSON.stringify(path.basename(romPath))}, { type: 'application/octet-stream' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.getElementById('file-input');
      if (!input) return -1;
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return input.files.length;
    })()`);

    for (let i = 0; i < 80; i++) {
      await sleep(125);
      const title = await cdp.evaluate(
        `(document.getElementById('hud-title') || {}).textContent || ''`);
      if (title && title !== '未载�?ROM') { started = true; break; }
    }
  }

  if (themeFlag) {
    await cdp.evaluate(`window.mdui.setTheme(${JSON.stringify(themeFlag)}); true`);
    await sleep(700);
  }

  if (gridFlag) {
    await cdp.evaluate(`(() => {
      const s = document.getElementById('lcd-grid');
      s.checked = true;
      s.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(300);
  }

  if (tabFlag || dialogFlag) {
    await cdp.evaluate(`(async () => {
      document.getElementById('btn-settings').click();
      ${tabFlag ? `document.getElementById('settings-tabs').value = ${JSON.stringify(tabFlag)};` : ''}
      return true;
    })()`);
    await sleep(500);
  }

  if (helpFlag) {
    await cdp.evaluate(`document.getElementById('btn-help').click(); true`);
    await sleep(600);
  }

  await sleep(settleMs);

  const diagnostics = await cdp.evaluate(`({
    files: (document.getElementById('file-input') || { files: [] }).files.length,
    toast: window.__gbLastToast || '',
    started: !!window.__gbStarted,
    overlayText: (document.getElementById('drop-overlay') || { innerText: '' }).innerText.replace(/\\s+/g, ' ').trim().slice(0, 120),
  })`);
  diagnostics.injectedFiles = injected;
  diagnostics.startedViaTitle = started;
  diagnostics.badResources = badUrls;

  const hud = await cdp.evaluate(`({
    title: (document.getElementById('hud-title') || {}).textContent || '',
    mode: (document.getElementById('hud-mode') || {}).textContent || '',
    fps: (document.getElementById('hud-fps') || {}).textContent || '',
    info: (document.getElementById('rom-info') || { innerText: '' }).innerText.replace(/\\s+/g, ' ').trim().slice(0, 400),
    overlayHidden: (document.getElementById('drop-overlay') || { classList: { contains: () => false } }).classList.contains('hidden'),
    canvas: (() => { const c = document.getElementById('screen'); return c ? { w: c.width, h: c.height } : null; })(),
  })`);

  const layout = await cdp.evaluate(`(() => {
   try {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
    };
    const overlap = (a, b) => !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
    const screen = rect('#screen-host');
    const dpad = rect('.dpad');
    const ab = rect('.ab');
    const appBar = rect('mdui-top-app-bar');
    const touch = rect('#touch-controls');
    const side = document.getElementById('side');
    const offenders = [];
    for (const node of document.querySelectorAll('*')) {
      const b = node.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) continue;
      if (b.bottom > window.innerHeight + 1 || b.right > window.innerWidth + 1) {
        offenders.push((node.id ? '#' + node.id : node.tagName.toLowerCase())
          + ' +' + Math.round(b.right - window.innerWidth) + 'x +' + Math.round(b.bottom - window.innerHeight) + 'y');
        if (offenders.length >= 6) break;
      }
    }
    const screenHost = document.getElementById('screen-host');
    const scaleVar = getComputedStyle(screenHost).getPropertyValue('--gb-pixel-scale').trim();
    const touchEl = document.getElementById('touch-controls');
    const touchStyle = touchEl ? getComputedStyle(touchEl) : null;
    const menuEl = document.getElementById('btn-menu');
    const scrollables = [];
    (function collect(root) {
      for (const node of root.querySelectorAll('*')) {
        const cs = getComputedStyle(node);
        if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll')
          && node.scrollHeight > node.clientHeight + 1) {
          scrollables.push({
            tag: node.tagName.toLowerCase(),
            id: node.id || '',
            cls: typeof node.className === 'string' ? node.className : '',
            scrollH: node.scrollHeight,
            clientH: node.clientHeight,
          });
        }
        if (node.shadowRoot) collect(node.shadowRoot);
      }
    })(document);
    return {
      innerW: window.innerWidth,
      innerH: window.innerHeight,
      orientation: window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait',
      appBar,
      screen,
      grid: {
        classes: screenHost.className,
        pixelScaleVar: scaleVar,
        canvasWidth: Math.round((document.getElementById('screen').getBoundingClientRect().width) * 100) / 100,
        expectedScale: Math.round((document.getElementById('screen').getBoundingClientRect().width / 160) * 100) / 100,
        afterExists: screenHost.classList.contains('lcd-grid') && screenHost.classList.contains('running'),
      },
      touch,
      dpad,
      ab,
      scrollH: document.documentElement.scrollHeight,
      overflowY: document.documentElement.scrollHeight > window.innerHeight + 2,
      touchInsideViewport: touchEl && touchStyle && touchStyle.display !== 'none'
        ? touch.y >= 0 && touch.y + touch.h <= window.innerHeight + 1
        : null,
      screenInsideViewport: screen
        ? screen.x >= 0 && screen.y >= 0 && screen.x + screen.w <= window.innerWidth + 1 && screen.y + screen.h <= window.innerHeight + 1
        : null,
      padsOverlapScreen: screen && dpad && ab ? (overlap(dpad, screen) || overlap(ab, screen)) : null,
      touchDisplay: touchStyle ? touchStyle.display : null,
      media: {
        coarse: window.matchMedia('(pointer: coarse)').matches,
        anyCoarse: window.matchMedia('(any-pointer: coarse)').matches,
        hoverNone: window.matchMedia('(hover: none)').matches,
        maxTouchPoints: navigator.maxTouchPoints,
      },
      sideDisplay: side ? getComputedStyle(side).display : null,
      menuDisplay: menuEl ? getComputedStyle(menuEl).display : null,
      docScroll: {
        doc: document.documentElement.scrollHeight,
        body: document.body.scrollHeight,
        client: document.documentElement.clientHeight,
      },
      scrollables,
      settingsSizes: (() => {
        const tabs = document.getElementById('settings-tabs');
        if (!tabs) return null;
        const panels = [...document.querySelectorAll('mdui-tab-panel')].map((panel) => ({
          value: panel.getAttribute('value'),
          h: Math.round(panel.getBoundingClientRect().height),
        }));
        return { tabsH: Math.round(tabs.getBoundingClientRect().height), tabsW: Math.round(tabs.getBoundingClientRect().width), panels };
      })(),
      pageLock: {
        htmlClass: document.documentElement.className,
        htmlOverflowY: getComputedStyle(document.documentElement).overflowY,
        bodyOverflowY: getComputedStyle(document.body).overflowY,
        locked: document.documentElement.className.includes('mdui-lock-screen')
          || getComputedStyle(document.documentElement).overflowY === 'hidden',
      },
      offenders,
    };
   } catch (err) {
     return { error: String(err && (err.stack || err.message || err)) };
   }
  })()`);

  const mdui = await cdp.evaluate(`({
    present: !!window.mdui,
    button: !!customElements.get('mdui-button'),
    topAppBar: !!customElements.get('mdui-top-app-bar'),
    snackbar: !!customElements.get('mdui-snackbar'),
    dialog: !!customElements.get('mdui-dialog'),
    components: document.querySelectorAll('[class^="mdui-"], mdui-button, mdui-card, mdui-top-app-bar').length,
    iconFont: (() => {
      const iconEl = document.querySelector('mdui-icon, #btn-theme, .app-bar-icon');
      return iconEl ? getComputedStyle(iconEl).fontFamily : '';
    })(),
    theme: document.documentElement.className,
  })`);

  const canvasDataUrl = await cdp.evaluate(`document.getElementById('screen').toDataURL('image/png')`);
  fs.writeFileSync(shotPath('browser-screen.png'), decodePngDataUrl(canvasDataUrl));

  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(shotPath('browser-ui.png'), Buffer.from(shot.data, 'base64'));

  if (cropFlag) {
    const rect = await cdp.evaluate(`(() => {
      const b = document.getElementById('screen-host').getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height };
    })()`);
    const clip = {
      x: Math.floor(rect.x),
      y: Math.floor(rect.y),
      width: Math.min(320, Math.floor(rect.w)),
      height: Math.min(224, Math.floor(rect.h)),
      scale: 1,
    };
    const crop = await cdp.send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: false });
    fs.writeFileSync(shotPath('browser-crop.png'), Buffer.from(crop.data, 'base64'));
  }

  // ---- UI smoke: save state, load state, theme switch, pause, reset ----
  const ui = {};
  if (!noRom) {
  const toastText = () => cdp.evaluate(`window.__gbLastToast || ''`);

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
  fs.writeFileSync(shotPath('browser-screen-gray.png'), decodePngDataUrl(grayShot));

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
  await sleep(400);
  ui.helpDialog = await cdp.evaluate(`(() => {
    const d = document.getElementById('help-dialog');
    return d ? d.open === true : false;
  })()`);
  ui.helpText = await cdp.evaluate(`(() => {
    const d = document.getElementById('help-dialog');
    return d ? d.textContent.replace(/\\s+/g, ' ').trim().slice(0, 80) : '';
  })()`);
  await cdp.evaluate(`document.getElementById('help-close').click(); true`);
  await sleep(400);
  ui.helpClosed = await cdp.evaluate(`(() => {
    const d = document.getElementById('help-dialog');
    return d ? d.open === false : false;
  })()`);

  // ---- input wiring (keyboard + on-screen buttons) ----
  await cdp.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true })); true`);
  await sleep(120);
  ui.dpadPressed = await cdp.evaluate(`(window.__gb ? (window.__gb.bus.joypad.dpadPressed & 0x01) !== 0 : null)`);
  await cdp.evaluate(`window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowRight', bubbles: true })); true`);
  await sleep(120);
  ui.dpadReleased = await cdp.evaluate(`(window.__gb ? (window.__gb.bus.joypad.dpadPressed & 0x01) === 0 : null)`);

  ui.touchButtons = await cdp.evaluate(`document.querySelectorAll('#touch-controls [data-button]').length`);
  await cdp.evaluate(`(() => {
    const b = document.querySelector('#touch-controls [data-button="a"]');
    if (!b) return false;
    b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
    return true;
  })()`);
  await sleep(120);
  ui.touchA = await cdp.evaluate(`(window.__gb ? (window.__gb.bus.joypad.buttonPressed & 0x10) !== 0 : null)`);
  await cdp.evaluate(`(() => {
    const b = document.querySelector('#touch-controls [data-button="a"]');
    if (!b) return false;
    b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
    return true;
  })()`);

  ui.themeToggle = await cdp.evaluate(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const before = document.getElementById('btn-theme').getAttribute('icon');
    for (let i = 0; i < 3 && !document.documentElement.className.includes('mdui-theme-dark'); i++) {
      document.getElementById('btn-theme').click();
      await wait(220);
    }
    const after = document.documentElement.className;
    const icon = document.getElementById('btn-theme').getAttribute('icon');
    for (let i = 0; i < 3 && !document.documentElement.className.includes('mdui-theme-auto'); i++) {
      document.getElementById('btn-theme').click();
      await wait(220);
    }
    return { before, after, icon, darkApplied: after.includes('mdui-theme-dark') };
  })()`);

  // ---- key remapping ----
  ui.keybind = await cdp.evaluate(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    document.getElementById('btn-settings').click();
    await wait(300);
    const tabs = document.getElementById('settings-tabs');
    tabs.value = 'keys';
    await wait(250);
    const keysOf = (action) => [...document.querySelectorAll('.kb-row[data-action="' + action + '"] .kbd')].map((e) => e.textContent);
    const before = keysOf('a');

    // bind Q to A
    document.querySelector('.kb-row[data-action="a"] .kb-edit').click();
    await wait(120);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ', bubbles: true }));
    await wait(200);
    const afterAdd = keysOf('a');

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ', bubbles: true }));
    await wait(150);
    const qHitsA = !!(window.__gb && (window.__gb.bus.joypad.buttonPressed & 0x10));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyQ', bubbles: true }));

    // remove Z from A
    document.querySelector('.kb-row[data-action="a"] .kb-edit').click();
    await wait(120);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', bubbles: true }));
    await wait(200);
    const afterRemove = keysOf('a');

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', bubbles: true }));
    await wait(150);
    const zHitsA = !!(window.__gb && (window.__gb.bus.joypad.buttonPressed & 0x10));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyZ', bubbles: true }));

    document.getElementById('btn-reset-keys').click();
    await wait(200);
    const restored = keysOf('a');
    return { before, afterAdd, afterRemove, qHitsA, zHitsA, restored };
  })()`);

  ui.sideSheet = await cdp.evaluate(`(() => {
    const btn = document.getElementById('btn-menu');
    if (!btn) return { skipped: true };
    const side = document.getElementById('side');
    if (!side) return { skipped: true };
    const wasOpen = document.body.classList.contains('side-open');
    btn.click();
    const open = document.body.classList.contains('side-open');
    const shifted = getComputedStyle(side).transform;
    const backdrop = document.getElementById('side-backdrop');
    if (backdrop) backdrop.click();
    const closed = !document.body.classList.contains('side-open');
    return { wasOpen, open, closed, shifted, visibleWhenOpen: shifted !== 'none' };
  })()`);

  ui.gamepad = await cdp.evaluate(`({
    status: (document.getElementById('gamepad-status') || {}).textContent || '',
    hasSwap: !!document.getElementById('gp-swap'),
  })`);

  ui.fps = await cdp.evaluate(`(() => {
    const text = document.getElementById('hud-fps').textContent;
    return { text, value: parseFloat(text) };
  })()`);

  ui.model = await cdp.evaluate(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const before = document.getElementById('hud-mode').textContent;
    const select = document.getElementById('model-select');
    select.value = 'mgb';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(1600);
    const after = document.getElementById('hud-mode').textContent;
    const cgbWhileMgb = !!(window.__gb && window.__gb.bus.cgbMode);
    select.value = 'auto';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(1600);
    return { before, after, cgbWhileMgb, restored: document.getElementById('hud-mode').textContent };
  })()`);

  ui.gbaNotice = await cdp.evaluate(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const btn = document.getElementById('btn-eject');
    if (btn && !btn.hasAttribute('disabled')) { btn.click(); await wait(400); }
    const overlay = document.getElementById('drop-overlay');
    const before = overlay.innerText.replace(/\\s+/g, ' ').trim().slice(0, 40);
    return { overlayVisible: !overlay.classList.contains('hidden'), before };
  })()`);

  ui.scrollLock = await cdp.evaluate(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    document.getElementById('btn-settings').click();
    await wait(450);
    const locked = document.documentElement.classList.contains('mdui-lock-screen');
    document.getElementById('settings-close').click();
    await wait(450);
    const unlocked = !document.documentElement.classList.contains('mdui-lock-screen');
    return { locked, unlocked };
  })()`);
  }

  const audioMode = await cdp.evaluate(`(async () => {
    try { return window.__gbAudioMode || 'unknown'; } catch { return 'unknown'; }
  })()`);

  console.log(JSON.stringify({ diagnostics, hud, layout, mdui, ui, audioMode, consoleLogs: cdp.consoleLogs, exceptions: cdp.exceptions }, null, 2));

  await cdp.send('Page.close').catch(() => {});
  cdp.ws.close?.();
  return { hud, exceptions: cdp.exceptions };
}

main()
  .then(({ exceptions }) => {
    console.log(`\nfull page screenshot: ${shotPath('browser-ui.png')}`);
    console.log(`framebuffer        : ${shotPath('browser-screen.png')}`);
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