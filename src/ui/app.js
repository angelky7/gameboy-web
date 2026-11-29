// Browser UI: ROM loading, canvas rendering, input, audio, saves.
// Widgets are MDUI web components; dialogs and toasts use MDUI's functions.
// No ROM data lives here; the user always supplies the file.

import { GameBoy } from '../gb/gb.js';
import { mergePads, padLabel } from './gamepad.js';
import { modelShort, modelLabel, bootRomSizeFor } from '../gb/models.js';
import { advanceFrames, GB_FPS } from './pacing.js';
import { sniffRom } from '../gb/sniff.js';
import { bootixFor, BOOTIX_INFO } from '../gb/bootix.js';

const md = window.mdui;
if (!md) {
  console.error('MDUI 未加载：请确认 vendor/mdui/mdui.global.js 可访问');
}

const THEMES = {
  dmg: [[0x9b, 0xbc, 0x0f], [0x8b, 0xac, 0x0f], [0x30, 0x62, 0x30], [0x0f, 0x38, 0x0f]],
  pocket: [[0xc4, 0xcf, 0xc2], [0x8b, 0x9c, 0x8f], [0x3a, 0x4a, 0x3f], [0x0f, 0x1a, 0x14]],
  light: [[0x00, 0x9c, 0xb2], [0x00, 0x84, 0x99], [0x00, 0x5a, 0x6b], [0x00, 0x2a, 0x33]],
  grayscale: [[0xdd, 0xdd, 0xdd], [0xa6, 0xa6, 0xa6], [0x59, 0x59, 0x59], [0x18, 0x18, 0x18]],
  cgb: [[0xe8, 0xf8, 0xe8], [0xa8, 0xc8, 0xa8], [0x50, 0x70, 0x50], [0x10, 0x20, 0x10]],
};

const MBC_NAMES = {
  0x00: 'ROM only', 0x01: 'MBC1', 0x02: 'MBC1+RAM', 0x03: 'MBC1+RAM+Battery',
  0x05: 'MBC2', 0x06: 'MBC2+Battery', 0x08: 'ROM+RAM', 0x09: 'ROM+RAM+Battery',
  0x0f: 'MBC3+Timer+Battery', 0x10: 'MBC3+Timer+RAM+Battery', 0x11: 'MBC3',
  0x12: 'MBC3+RAM', 0x13: 'MBC3+RAM+Battery', 0x19: 'MBC5', 0x1a: 'MBC5+RAM',
  0x1b: 'MBC5+RAM+Battery', 0x1c: 'MBC5+Rumble', 0x1d: 'MBC5+Rumble+RAM',
  0x1e: 'MBC5+Rumble+RAM+Battery', 0x20: 'MBC6（未支持）', 0x22: 'MBC7（未支持）',
  0xfc: 'Camera（未支持）', 0xfd: 'TAMA5（未支持）', 0xfe: 'HuC3（未支持）', 0xff: 'HuC1（未支持）',
};

// ---------------------------------------------------------------- key bindings
const ACTION_LABELS = {
  up: '上', down: '下', left: '左', right: '右',
  a: 'A', b: 'B', start: 'Start', select: 'Select', turbo: '加速',
};
const ACTION_ORDER = ['up', 'down', 'left', 'right', 'a', 'b', 'start', 'select', 'turbo'];
const DEFAULT_BINDINGS = {
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  a: ['KeyZ', 'KeyJ'],
  b: ['KeyX', 'KeyK'],
  start: ['Enter'],
  select: ['ShiftLeft', 'ShiftRight'],
  turbo: ['Tab'],
};
const CODE_LABELS = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  ShiftLeft: '⇧L', ShiftRight: '⇧R',
  ControlLeft: 'Ctrl L', ControlRight: 'Ctrl R',
  AltLeft: 'Alt L', AltRight: 'Alt R',
  Space: '空格', Enter: 'Enter', Tab: 'Tab',
  Backspace: '⌫', Escape: 'Esc',
};

let bindings = {};
let codeToAction = new Map();
let capturingAction = null;

function normalizeBindings(raw) {
  const out = {};
  for (const action of ACTION_ORDER) {
    const list = Array.isArray(raw && raw[action])
      ? raw[action].filter((code) => typeof code === 'string' && code.length > 0)
      : [];
    out[action] = list.length ? [...new Set(list)].slice(0, 4) : [...DEFAULT_BINDINGS[action]];
  }
  return out;
}

function rebuildCodeMap() {
  codeToAction = new Map();
  for (const [action, codes] of Object.entries(bindings)) {
    for (const code of codes) codeToAction.set(code, action);
  }
}

function formatCode(code) {
  if (CODE_LABELS[code]) return CODE_LABELS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num' + code.slice(6);
  return code;
}

function renderBindings() {
  if (!els.keybindList) return;
  els.keybindList.innerHTML = '';
  for (const action of ACTION_ORDER) {
    const row = document.createElement('div');
    row.className = 'kb-row' + (capturingAction === action ? ' capturing' : '');
    row.dataset.action = action;

    const label = document.createElement('span');
    label.className = 'kb-label';
    label.textContent = ACTION_LABELS[action];

    const keys = document.createElement('span');
    keys.className = 'kb-keys';
    for (const code of bindings[action]) {
      const kbd = document.createElement('span');
      kbd.className = 'kbd';
      kbd.textContent = formatCode(code);
      keys.appendChild(kbd);
    }

    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'kb-edit';
    edit.textContent = capturingAction === action ? '按键…' : '改';
    edit.setAttribute('aria-label', `修改${ACTION_LABELS[action]}的按键`);
    edit.addEventListener('click', () => startCapture(action));

    row.append(label, keys, edit);
    els.keybindList.appendChild(row);
  }
}

function startCapture(action) {
  capturingAction = action;
  renderBindings();
}

function cancelCapture() {
  if (!capturingAction) return;
  capturingAction = null;
  renderBindings();
}

function applyBinding(action, code) {
  if (code === 'Escape') { cancelCapture(); return; }
  const list = bindings[action];
  const index = list.indexOf(code);

  if (index >= 0) {
    if (list.length <= 1) {
      toast('每个动作至少保留一个按键');
      return;
    }
    list.splice(index, 1);
    toast(`已移除 ${formatCode(code)}（${ACTION_LABELS[action]}）`);
  } else {
    for (const [other, codes] of Object.entries(bindings)) {
      if (other === action) continue;
      const at = codes.indexOf(code);
      if (at >= 0) {
        if (codes.length <= 1) {
          toast(`${formatCode(code)} 已绑给「${ACTION_LABELS[other]}」，先改掉那一项`);
          return;
        }
        codes.splice(at, 1);
      }
    }
    list.push(code);
    toast(`已绑定 ${formatCode(code)} → ${ACTION_LABELS[action]}`);
  }

  clearAction(action);
  rebuildCodeMap();
  settings.bindings = bindings;
  saveSettings();
  cancelCapture();
}

function resetBindings() {
  bindings = normalizeBindings(null);
  settings.bindings = bindings;
  rebuildCodeMap();
  saveSettings();
  cancelCapture();
  toast('已恢复默认按键');
}

const el = (id) => document.getElementById(id);
const els = {
  screen: el('screen'),
  screenHost: el('screen-host'),
  dropOverlay: el('drop-overlay'),
  fileInput: el('file-input'),
  hudTitle: el('hud-title'),
  hudMode: el('hud-mode'),
  hudFps: el('hud-fps'),
  touch: el('touch-controls'),
  dpad: el('dpad'),
  padRight: document.querySelector('.pad-right'),
  stick: el('stick'),
  stickBase: el('stick-base'),
  stickKnob: el('stick-knob'),
  dpadStyle: el('dpad-style'),
  btnSideClose: el('btn-side-close'),
  cartridge: el('cartridge'),
  cartTitle: el('cart-title'),
  cartSub: el('cart-sub'),
  cartCoverCanvas: el('cart-cover-canvas'),
  bootromStatus: el('bootrom-status'),
  bootromMode: el('bootrom-mode'),
  btnBootrom: el('btn-bootrom'),
  btnBootromClear: el('btn-bootrom-clear'),
  bootromInput: el('bootrom-input'),
  btnLoad: el('btn-load'),
  btnEject: el('btn-eject'),
  btnPause: el('btn-pause'),
  btnReset: el('btn-reset'),
  btnSaveState: el('btn-save-state'),
  btnLoadState: el('btn-load-state'),
  btnExportSav: el('btn-export-sav'),
  btnImportSav: el('btn-import-sav'),
  btnScreenshot: el('btn-screenshot'),
  btnFullscreen: el('btn-fullscreen'),
  btnPad: el('btn-pad'),
  padSwitch: el('pad-switch'),
  btnHelp: el('btn-help'),
  btnSettings: el('btn-settings'),
  settingsDialog: el('settings-dialog'),
  settingsClose: el('settings-close'),
  btnTheme: el('btn-theme'),
  btnMenu: el('btn-menu'),
  side: el('side'),
  sideBackdrop: el('side-backdrop'),
  btnForget: el('btn-forget'),
  slotSelect: el('slot-select'),
  savInput: el('sav-input'),
  themeSelect: el('theme-select'),
  modelSelect: el('model-select'),
  scaleSelect: el('scale-select'),
  uiTheme: null,  // kept for settings shape; the toggle lives in the app bar
  volume: el('volume'),
  volumeValue: el('volume-value'),
  muteSwitch: el('mute-switch'),
  gpStatus: el('gamepad-status'),
  gpSwap: el('gp-swap'),
  turbo: el('turbo'),
  lcdGrid: el('lcd-grid'),
  keybindList: el('keybind-list'),
  btnResetKeys: el('btn-reset-keys'),
  settingsTabs: el('settings-tabs'),
  romInfo: el('rom-info'),
  recentWrap: el('recent-wrap'),
  recentList: el('recent-list'),
  helpDialog: el('help-dialog'),
  helpClose: el('help-close'),
};

// ---------------------------------------------------------------- settings
const SETTINGS_KEY = 'gbweb.settings.v1.v2';
// Must match the CSS media query that switches to the GBA-style layout.
const LANDSCAPE_QUERY = '(orientation: landscape)';
// Phones held sideways: the tighter spacing rules kick in below this height.
const LANDSCAPE_PHONE_QUERY = '(orientation: landscape) and (max-height: 460px)';
const settings = {
  model: 'auto',     // auto | dmg | mgb | sgb | cgb | agb
  uiTheme: 'auto',   // light | dark | auto
  palette: 'dmg',    // screen colour tone
  scale: 'auto',
  volume: 70,
  turbo: false,
  lcdGrid: false,
  bindings: null,    // filled by normalizeBindings()
  gamepadSwap: false,
  dpadStyle: 'dpad', // dpad | stick
  showPad: 'auto',   // auto | on | off
};

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) Object.assign(settings, JSON.parse(raw));
  } catch { /* ignore */ }
  if (!['light', 'dark', 'auto'].includes(settings.uiTheme)) settings.uiTheme = 'auto';
  if (!THEMES[settings.palette]) settings.palette = 'dmg';
  settings.volume = Math.max(0, Math.min(100, Number(settings.volume) || 0));
}

function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ }
}

function applyUiTheme() {
  if (!md) return;
  md.setTheme(settings.uiTheme);
  const icons = { light: 'light_mode', dark: 'dark_mode', auto: 'brightness_auto' };
  const labels = {
    light: '当前浅色，点击切换为深色',
    dark: '当前深色，点击跟随系统',
    auto: '当前跟随系统，点击切换为浅色',
  };
  if (els.btnTheme) {
    els.btnTheme.setAttribute('icon', icons[settings.uiTheme]);
    els.btnTheme.setAttribute('aria-label', labels[settings.uiTheme]);
  }
}

// ---------------------------------------------------------------- IndexedDB
const DB_NAME = 'gbweb';
const DB_VERSION = 2;
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('roms')) db.createObjectStore('roms', { keyPath: 'hash' });
      if (!db.objectStoreNames.contains('saves')) db.createObjectStore('saves', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('battery')) db.createObjectStore('battery', { keyPath: 'key' });
      // Cover art captured from the game's own framebuffer, plus an optional
      // user-supplied boot ROM. Both stay on this device only.
      if (!db.objectStoreNames.contains('covers')) db.createObjectStore('covers', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('bootrom')) db.createObjectStore('bootrom', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function idbPut(store, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGet(store, key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbDelete(store, key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbAll(store) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result ?? []);
    req.onerror = () => reject(req.error);
  });
}

// ---------------------------------------------------------------- audio
class AudioEngine {
  constructor() {
    this.ctx = null;
    this.node = null;
    this.gainNode = null;
    this.mode = 'none';
    this.muted = false;
    this.volume = 0.7;
    this.sentFrames = 0;
    this.scriptQueue = [];
    this.scriptOffset = 0;
    this.failed = false;
  }

  async init() {
    if (this.ctx || this.failed) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { this.failed = true; return; }
    this.ctx = new AC({ latencyHint: 'interactive' });
    this.gainNode = this.ctx.createGain();
    this.gainNode.gain.value = this.muted ? 0 : this.volume;
    this.gainNode.connect(this.ctx.destination);

    try {
      await this.ctx.audioWorklet.addModule(new URL('./audio-worklet.js', import.meta.url));
      this.node = new AudioWorkletNode(this.ctx, 'gb-audio', {
        numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
      });
      this.node.connect(this.gainNode);
      this.mode = 'worklet';
    } catch (err) {
      console.warn('AudioWorklet 不可用，回退到 ScriptProcessor：', err && (err.message || err));
      try {
        this.node = this.ctx.createScriptProcessor(1024, 0, 2);
        this.node.onaudioprocess = (event) => this.fillScriptProcessor(event);
        this.node.connect(this.gainNode);
        this.mode = 'script';
      } catch {
        this.failed = true;
      }
    }
  }

  get sampleRate() {
    return this.ctx ? this.ctx.sampleRate : 48000;
  }

  fillScriptProcessor(event) {
    const out = event.outputBuffer;
    const left = out.getChannelData(0);
    const right = out.getChannelData(1);
    for (let i = 0; i < left.length; i++) {
      let l = 0;
      let r = 0;
      for (;;) {
        if (this.scriptQueue.length === 0) break;
        const chunk = this.scriptQueue[0];
        if (this.scriptOffset + 1 < chunk.length) {
          l = chunk[this.scriptOffset];
          r = chunk[this.scriptOffset + 1];
          this.scriptOffset += 2;
          if (this.scriptOffset >= chunk.length) { this.scriptQueue.shift(); this.scriptOffset = 0; }
          break;
        }
        this.scriptQueue.shift();
        this.scriptOffset = 0;
      }
      left[i] = l;
      right[i] = r;
    }
    while (this.scriptQueue.length > 30) this.scriptQueue.shift();
  }

  send(samples) {
    if (!this.ctx || this.failed || this.mode === 'none') return;
    if (this.mode === 'script') {
      this.scriptQueue.push(samples);
      if (this.scriptQueue.length > 30) { this.scriptQueue.shift(); this.scriptOffset = 0; }
      return;
    }
    const frames = samples.length / 2;
    const played = this.ctx.currentTime * this.sampleRate;
    const queued = this.sentFrames - played;
    if (queued > this.sampleRate * 0.35) {
      this.node.port.postMessage({ type: 'flush' });
      this.sentFrames = played;
      return;
    }
    if (queued > this.sampleRate * 0.12) return;
    this.sentFrames += frames;
    this.node.port.postMessage({ type: 'samples', samples }, [samples.buffer]);
  }

  setVolume(v) {
    this.volume = v;
    if (this.gainNode) this.gainNode.gain.value = this.muted ? 0 : v;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.gainNode) this.gainNode.gain.value = muted ? 0 : this.volume;
  }

  async resume() {
    if (this.ctx && this.ctx.state === 'suspended') {
      try { await this.ctx.resume(); } catch { /* ignore */ }
    }
  }

  async suspend() {
    if (this.ctx && this.ctx.state === 'running') {
      try { await this.ctx.suspend(); } catch { /* ignore */ }
    }
  }

  flush() {
    this.sentFrames = this.ctx ? this.ctx.currentTime * this.sampleRate : 0;
    this.scriptQueue.length = 0;
    this.scriptOffset = 0;
    if (this.mode === 'worklet' && this.node) this.node.port.postMessage({ type: 'flush' });
  }
}

const audio = new AudioEngine();

// ---------------------------------------------------------------- state
let gb = null;
let romHash = '';
let romName = '';
let lastRom = null;
// Boot ROM selection: 'auto' uses the bundled open-source bootix (monochrome
// models only), 'none' skips the animation, 'custom' uses the user's own file.
let bootRomBytes = null;
let bootRomName = '';
let bootRomMode = 'auto'; // auto | none | custom

// Pick the boot ROM to hand to a new GameBoy for the given hardware model.
// A boot ROM written for the other hardware family does not just look wrong:
// the DMG one leaves A=0x01, so colour cartridges take the monochrome path
// (and CGB-only carts refuse to start). Skip it rather than run it.
let warnedMismatchFor = '';
function resolveBootRom(modelKey) {
  if (bootRomMode === 'custom' && bootRomBytes) {
    const need = bootRomSizeFor(modelKey);
    if (bootRomBytes.length !== need) {
      if (warnedMismatchFor !== modelKey) {
        warnedMismatchFor = modelKey;
        const needLabel = need === 0x900 ? 'CGB/AGB 需要 2304 字节' : 'DMG/MGB 需要 256 字节';
        toast(`这个 boot ROM 与当前型号不匹配（${needLabel}），本次跳过`, 5200);
      }
      return undefined;
    }
    warnedMismatchFor = '';
    return bootRomBytes;
  }
  if (bootRomMode === 'none') return undefined;
  return bootixFor(modelKey) || undefined;
}
let running = false;
let paused = false;
let imageData = null;
let ctx2d = null;
let audioBuf = new Float32Array(8192);
let audioBufLen = 0;
let framesSinceFps = 0;
let fpsStamp = 0;
let frameAcc = 0;
let currentSpeed = 1;
let turboHeld = false;

// ---------------------------------------------------------------- helpers
function toast(message, ms = 2600) {
  const text = String(message);
  window.__gbLastToast = text;
  if (!md) return;
  try {
    md.snackbar({ message: text, autoCloseDelay: ms });
  } catch (err) {
    console.warn('snackbar 失败：', err && (err.message || err));
  }
}

function hex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha1Hex(arrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-1', arrayBuffer);
  return hex(new Uint8Array(digest));
}

function setDisabled(node, disabled) {
  if (!node) return;
  node.toggleAttribute('disabled', !!disabled);
}

function setControlsEnabled(on) {
  for (const key of ['btnEject', 'btnPause', 'btnReset', 'btnSaveState', 'btnLoadState',
    'btnExportSav', 'btnImportSav', 'btnScreenshot']) {
    setDisabled(els[key], !on);
  }
  setDisabled(els.slotSelect, !on);
  setDisabled(els.muteSwitch, !on);
  if (on) {
    setDisabled(els.btnExportSav, !(gb && gb.cart.hasBattery && gb.cart.ramSize > 0));
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// ---------------------------------------------------------------- loading
async function loadRom(arrayBuffer, name, options = {}) {
  stopLoop();
  audio.flush();

  // Identify the cartridge before the GB core can reject it, so a GBA ROM gets
  // a clear explanation instead of "damaged ROM".
  const bytesForSniff = new Uint8Array(arrayBuffer);
  const sniffed = sniffRom(bytesForSniff, name);
  if (sniffed.kind === 'gba') {
    const title = sniffed.title ? `「${sniffed.title}」` : '';
    toast(`这是 GBA ROM${title}，本模拟器只支持 GB / GBC，暂未实现 GBA 核心`, 6000);
    showGbaNotice(name, sniffed.title);
    return false;
  }
  if (sniffed.kind === 'unknown') {
    toast('无法识别的文件：请确认是 Game Boy 的 .gb / .gbc ROM', 5000);
    return false;
  }

  let next;
  try {
    // Resolve the model first so the boot ROM matches it (DMG vs MGB differ).
    const probe = new GameBoy(new Uint8Array(arrayBuffer), { model: settings.model });
    const modelKey = probe.cart.cgbOnly && probe.bus.model.kind !== 'cgb' ? 'cgb' : probe.bus.model.key;
    if (probe.cart.cgbOnly && probe.bus.model.kind !== 'cgb') {
      toast(`「${probe.cart.title || name}」仅支持 CGB，已切到 CGB 模式`, 4200);
    }
    next = new GameBoy(new Uint8Array(arrayBuffer), {
      model: modelKey,
      bootRom: resolveBootRom(modelKey),
    });
  } catch (err) {
    toast(String(err.message || err), 4200);
    showOverlay(true);
    return false;
  }

  gb = next;
  romName = name || 'rom.gb';
  window.__gb = gb; // dev/test hook

  imageData = new ImageData(new Uint8ClampedArray(gb.framebuffer.buffer), 160, 144);
  ctx2d = els.screen.getContext('2d');

  gb.setDmgPalette(THEMES[settings.palette] || THEMES.dmg);
  try {
    await audio.init();
    audio.setVolume(settings.volume / 100);
  } catch (err) {
    console.warn('音频不可用，继续静音运行：', err && (err.message || err));
  }
  gb.setSampleRate(audio.sampleRate);
  window.__gbAudioMode = audio.mode;
  wireAudio();

  // Restore the battery save for this cartridge, if we kept one.
  try {
    romHash = options.hash || await sha1Hex(arrayBuffer);
    const battery = await idbGet('battery', `${romHash}:battery`);
    if (battery && battery.bytes) {
      gb.importBatteryRam(new Uint8Array(battery.bytes));
      if (battery.rtc) gb.bus.cart.loadState({ rtc: battery.rtc });
    }
  } catch { /* storage may be unavailable */ }

  lastRom = { buffer: arrayBuffer.slice(0), name: romName, hash: romHash };

  showOverlay(false);
  setSideOpen(false);
  els.screenHost.classList.add('running');
  const deviceEl = document.getElementById('device');
  if (deviceEl) deviceEl.classList.add('running');
  els.muteSwitch.checked = audio.muted;
  renderRomInfo(arrayBuffer.byteLength);
  setControlsEnabled(true);
  els.btnPause.textContent = '暂停';
  els.btnPause.setAttribute('icon', 'pause');
  paused = false;

  els.hudTitle.textContent = gb.cart.title || romName;
  els.hudMode.textContent = `${modelShort(gb.bus.model.key)} · ${gb.cart.mbc.toUpperCase()}`;
  // The boot ROM status depends on the model, which the cartridge may change.
  updateBootRomStatus();

  // Slide the cartridge into its slot, then grab a cover from the game itself.
  updateCartridge({ title: gb.cart.title || romName, sub: `${(arrayBuffer.byteLength / 1024).toFixed(0)} KB · ${modelShort(gb.bus.model.key)}`, animate: true });

  fitScreen();
  // Start the loop before touching audio: `audio.resume()` waits on a user
  // gesture in some browsers (and never settles in headless), which would leave
  // the emulator frozen behind an unresolved await.
  startLoop();

  if (!options.fromRecent) {
    persistRom(arrayBuffer, name);
  }

  audio.resume().catch(() => {});

  // Cover art must be captured while the loop is running, otherwise the
  // framebuffer never advances. A stored cover shows immediately; a live
  // capture replaces it once the game has drawn something.
  // A stored cover shows immediately; a live capture replaces it later, once the
  // game has been running long enough to show something recognisable.
  coverFrameBase = null;
  restoreCover().then((hadCover) => { if (!hadCover) captureCoverArt(); });
  return true;
}

async function reloadForModel() {
  if (!lastRom) return;
  await loadRom(lastRom.buffer.slice(0), lastRom.name, { hash: lastRom.hash, fromRecent: true });
}

async function persistRom(arrayBuffer, name) {
  try {
    const bytes = new Uint8Array(arrayBuffer);
    await idbPut('roms', {
      hash: romHash,
      name,
      title: gb ? gb.cart.title : '',
      size: bytes.length,
      savedAt: Date.now(),
      bytes,
    });
    await refreshRecent();
  } catch { /* quota or private mode */ }
}

function wireAudio() {
  audioBufLen = 0;
  gb.bus.apu.onSample = (l, r) => {
    if (audioBufLen + 2 > audioBuf.length) return; // frame overrun, drop
    audioBuf[audioBufLen++] = l;
    audioBuf[audioBufLen++] = r;
  };
}

async function ejectRom() {
  stopLoop();
  await audio.suspend();
  audio.flush();
  gb = null;
  romHash = '';
  romName = '';
  els.screenHost.classList.remove('running');
  const deviceEl = document.getElementById('device');
  if (deviceEl) deviceEl.classList.remove('running');
  els.hudTitle.textContent = '未载入 ROM';
  els.hudMode.textContent = '—';
  els.hudFps.textContent = '0 fps';
  els.romInfo.innerHTML = '<p class="muted">尚未载入。支持拖拽文件到画面区域。</p>';
  setControlsEnabled(false);
  updateCartridge({});
  showOverlay(true);
}

function showOverlay(show) {
  els.dropOverlay.classList.toggle('hidden', !show);
}

// ---------------------------------------------------------------- cartridge UI
// The cover art is captured from the game's own framebuffer — nothing is
// bundled, and no external image is fetched.
let coverShot = false;

function updateCartridge({ title, sub, animate = false } = {}) {
  if (!els.cartridge) return;
  const loaded = !!title;
  els.cartridge.dataset.state = loaded ? 'loaded' : 'empty';
  els.cartridge.classList.toggle('expanded', false);
  if (els.cartTitle) els.cartTitle.textContent = loaded ? title : '未插入卡带';
  if (els.cartSub) els.cartSub.textContent = loaded ? (sub || '点击更换') : '点击或拖入 ROM';
  if (!loaded) {
    coverShot = false;
    coverFrameBase = null;
    const canvas = els.cartCoverCanvas;
    if (canvas) canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  }
  if (animate && loaded) {
    els.cartridge.classList.remove('inserting');
    // Force a reflow so the animation restarts every time.
    void els.cartridge.offsetWidth;
    els.cartridge.classList.add('inserting');
    setTimeout(() => els.cartridge.classList.remove('inserting'), 420);
  }
}

// Wait until the game has drawn something interesting, then copy the screen.
// A real boot ROM (or bootix) spends ~100 frames on the logo before the
// cartridge starts, so the budget has to cover that.
// Cover art is taken a few seconds into the game, not on the first frame: the
// first thing on screen is the boot ROM's logo (or a blank title), which makes
// every cartridge look the same.
const COVER_DELAY_FRAMES = 300;   // ~5 s of emulated time after hand-over
const COVER_MAX_ATTEMPTS = 2400;  // ~40 s of wall clock as a safety net
const COVER_CACHE_VERSION = 2;    // bump to invalidate covers captured earlier
let coverFrameBase = null;

function coverKey() {
  return `${romHash}:v${COVER_CACHE_VERSION}`;
}

function captureCoverArt(attempt = 0) {
  if (!gb || !els.cartCoverCanvas) return;
  const canvas = els.cartCoverCanvas;
  const ctx2d = canvas.getContext('2d');
  const fb = gb.framebuffer;
  window.__coverDebug = {
    attempt,
    booting: gb.bootRomActive === true,
    base: coverFrameBase,
    frames: gb.frameCount,
    behind: coverFrameBase === null ? null : gb.frameCount - coverFrameBase,
  };

  const retry = () => {
    if (attempt < COVER_MAX_ATTEMPTS) {
      requestAnimationFrame(() => captureCoverArt(attempt + 1));
    } else {
      grabFrame();
    }
  };

  // 1) Wait until the boot ROM has handed over to the cartridge.
  if (gb.bootRomActive === true) { retry(); return; }

  // 2) Start the clock at hand-over, then let the game reach its title screen.
  if (coverFrameBase === null) coverFrameBase = gb.frameCount;
  if (gb.frameCount - coverFrameBase < COVER_DELAY_FRAMES) { retry(); return; }

  // 3) Skip a frame that is still a single flat colour (a black or white flash).
  const seen = new Set();
  for (let i = 0; i < fb.length; i += 4 * 7) {
    seen.add((fb[i] << 16) | (fb[i + 1] << 8) | fb[i + 2]);
    if (seen.size > 2) break;
  }
  // Two colours is legitimate Game Boy art (a plain checkerboard is 2 colours),
  // so only a completely uniform frame counts as blank.
  if (seen.size <= 1) { retry(); return; }

  grabFrame();

  function grabFrame() {
    ctx2d.imageSmoothingEnabled = false;
    ctx2d.drawImage(els.screen, 0, 0, canvas.width, canvas.height);
    coverShot = true;
    persistCover();
  }
}

async function persistCover() {
  if (!romHash || !els.cartCoverCanvas) return;
  try {
    const dataUrl = els.cartCoverCanvas.toDataURL('image/png');
    await idbPut('covers', { key: coverKey(), dataUrl, savedAt: Date.now() });
  } catch { /* storage may be unavailable */ }
}

async function restoreCover() {
  if (!romHash || !els.cartCoverCanvas) return false;
  try {
    const row = await idbGet('covers', coverKey());
    if (!row || !row.dataUrl) return false;
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = row.dataUrl;
    });
    const ctx2d = els.cartCoverCanvas.getContext('2d');
    ctx2d.imageSmoothingEnabled = false;
    ctx2d.drawImage(img, 0, 0, els.cartCoverCanvas.width, els.cartCoverCanvas.height);
    coverShot = true;
    return true;
  } catch { return false; }
}

// Explain the GBA limitation in the drop area itself, not only in a toast.
function showGbaNotice(fileName, title) {
  showOverlay(true);
  const inner = els.dropOverlay.querySelector('.drop-inner');
  if (!inner) return;
  const label = title ? `「${title}」` : (fileName || '这个文件');
  inner.innerHTML = `
    <mdui-icon name="videogame_asset_off" class="drop-icon"></mdui-icon>
    <p class="drop-title">这是 GBA ROM</p>
    <p class="drop-hint">${escapeHtml(label)} 是 Game Boy Advance 游戏，本模拟器只支持 GB / GBC。<br>
      两者的 CPU、显卡与卡带完全不同，需要独立的 GBA 核心。</p>
    <mdui-button variant="filled" icon="folder_open" id="btn-pick-gba">换一个 GB / GBC ROM</mdui-button>
    <input id="file-input-gba" type="file" accept=".gb,.gbc" hidden>`;
  const pick = inner.querySelector('#btn-pick-gba');
  const input = inner.querySelector('#file-input-gba');
  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    await loadRom(buffer, file.name);
  });
}

// ---------------------------------------------------------------- info panel
function renderRomInfo(byteLength) {
  const cart = gb.cart;
  const typeName = MBC_NAMES[cart.type] || `0x${cart.type.toString(16)}（未知）`;
  const checksumOk = cart.header.expectedHeaderChecksum === cart.header.actualHeaderChecksum;
  const ramText = cart.ramSize >= 1024 ? `${(cart.ramSize / 1024).toFixed(0)} KB` : `${cart.ramSize} B`;
  const cartMode = cart.isCgb ? (cart.cgbOnly ? 'CGB 专用' : 'CGB 兼容') : 'DMG 单色';
  const title = cart.title || romName;

  const chips = [
    modelShort(gb.bus.model.key),
    typeName,
    checksumOk ? '头校验 OK' : '头校验不匹配',
  ].map((text) => `<mdui-chip>${escapeHtml(text)}</mdui-chip>`).join('');

  let html = `<div class="chips">${chips}</div>
    <div class="info-grid">
      <span class="info-label">标题</span><span class="info-value">${escapeHtml(title)}</span>
      <span class="info-label">ROM</span><span class="info-value">${(byteLength / 1024).toFixed(0)} KB · ${cart.romBankCount} bank</span>
      <span class="info-label">保存 RAM</span><span class="info-value">${ramText}${cart.hasBattery ? '（电池）' : '（无电池）'}${cart.hasRtc ? ' · RTC' : ''}</span>
      <span class="info-label">硬件</span><span class="info-value">${escapeHtml(modelLabel(gb.bus.model.key))}</span>
      <span class="info-label">卡带</span><span class="info-value">${cartMode}</span>
    </div>`;

  if (cart.type === 0x20 || cart.type === 0x22 || cart.type >= 0xfc) {
    html += '<p class="warn">该卡带类型本模拟器未实现，游戏可能无法正常运行。</p>';
  }
  els.romInfo.innerHTML = html;
}

// ---------------------------------------------------------------- loop
let rafId = 0;
let lastTs = 0;

function startLoop() {
  if (running) return;
  running = true;
  lastTs = performance.now();
  fpsStamp = lastTs;
  framesSinceFps = 0;
  frameAcc = 0;
  rafId = requestAnimationFrame(frame);
}

function stopLoop() {
  running = false;
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
}

function frame(ts) {
  if (!running) return;
  rafId = requestAnimationFrame(frame);
  window.__gbLoopTicks = (window.__gbLoopTicks || 0) + 1;
  if (!gb || paused) return;

  const dt = Math.min(ts - lastTs, 120);
  lastTs = ts;

  const speed = turboHeld || settings.turbo === true ? 2 : 1;
  currentSpeed = speed;
  const pace = advanceFrames(dt, speed, frameAcc);
  frameAcc = pace.acc;
  const framesToRun = pace.frames;

  pollGamepad();

  for (let i = 0; i < framesToRun; i++) {
    gb.stepFrame();
    window.__gbFrames = gb.frameCount;
    if (audioBufLen > 0) {
      const chunk = new Float32Array(audioBufLen);
      chunk.set(audioBuf.subarray(0, audioBufLen));
      audio.send(chunk);
      audioBufLen = 0;
    }
  }

  ctx2d.putImageData(imageData, 0, 0);

  framesSinceFps += framesToRun;
  if (ts - fpsStamp >= 1000) {
    // Game Boy hardware runs at 59.7275 Hz. Show that as a plain integer (60),
    // and only fall back to the measured value if we genuinely drift off it.
    const measured = (framesSinceFps * 1000) / (ts - fpsStamp);
    const target = GB_FPS * currentSpeed;
    const shown = Math.abs(measured - target) > 2 ? measured : target;
    els.hudFps.textContent = `${Math.round(shown)} fps`;
    els.hudFps.title = `硬件 ${GB_FPS.toFixed(4)} Hz（显示取整）· 最近实测 ${measured.toFixed(2)} fps`;
    framesSinceFps = 0;
    fpsStamp = ts;
  }

  maybeAutoSaveBattery();
}

let lastBatterySave = 0;
function maybeAutoSaveBattery() {
  if (!gb || !gb.cart.hasBattery) return;
  const now = performance.now();
  if (now - lastBatterySave < 3000) return;
  lastBatterySave = now;
  const bytes = gb.exportBatteryRam();
  if (!bytes) return;
  idbPut('battery', {
    key: `${romHash}:battery`,
    bytes: new Uint8Array(bytes),
    rtc: gb.bus.cart.rtc,
    savedAt: Date.now(),
  }).catch(() => {});
}

// ---------------------------------------------------------------- input
function setButton(name, pressed) {
  if (!gb) return;
  gb.setButton(name, pressed);
}

// A button can be held by the keyboard, a controller and an on-screen pad at
// once; track each source so releasing one does not lift the others.
const inputSources = { key: new Set(), pad: new Set(), touch: new Set() };

function refreshAction(action) {
  if (!gb || !action) return;
  const on = inputSources.key.has(action) || inputSources.pad.has(action) || inputSources.touch.has(action);
  gb.setButton(action, on);
}

function setInput(source, action, pressed) {
  if (!action) return;
  const bucket = inputSources[source];
  if (pressed) bucket.add(action);
  else bucket.delete(action);
  refreshAction(action);
}

function clearAction(action) {
  for (const bucket of Object.values(inputSources)) bucket.delete(action);
  setButton(action, false);
}

function clearAllInput() {
  for (const bucket of Object.values(inputSources)) bucket.clear();
  for (const action of ACTION_ORDER) {
    if (action !== 'turbo') setButton(action, false);
  }
}

function handleKeyboard(event, pressed) {
  if (event.repeat && pressed) return;
  const target = event.target;
  const tag = target && target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (target && target.closest && target.closest('mdui-select, mdui-text-field')) return;

  if (capturingAction) {
    if (!pressed) return;
    event.preventDefault();
    if (event.code === 'Escape') cancelCapture();
    else applyBinding(capturingAction, event.code);
    return;
  }

  const action = codeToAction.get(event.code);
  if (!action) return;
  // Enter on a focused MDUI button would re-trigger it; keep the game mapping instead.
  event.preventDefault();
  if (action === 'turbo') {
    turboHeld = pressed;
    return;
  }
  setInput('key', action, pressed);
}

window.addEventListener('keydown', (e) => handleKeyboard(e, true));
window.addEventListener('keyup', (e) => handleKeyboard(e, false));
window.addEventListener('blur', () => {
  clearAllInput();
  turboHeld = false;
  cancelCapture();
});

// Touch controls (works for mdui-button, mdui-button-icon and mdui-fab)
for (const button of document.querySelectorAll('#touch-controls [data-button]')) {
  const name = button.dataset.button;
  const press = (e) => { e.preventDefault(); setInput('touch', name, true); };
  const release = (e) => { e.preventDefault(); setInput('touch', name, false); };
  button.addEventListener('pointerdown', press);
  button.addEventListener('pointerup', release);
  button.addEventListener('pointercancel', release);
  button.addEventListener('pointerleave', release);
  button.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ---------------------------------------------------------------- analog stick
// The d-pad can be swapped for a stick. The stick reports 8-way directions with
// a dead zone and a little hysteresis, so a resting thumb cannot chatter.
const STICK_ON = 0.42;
const STICK_OFF = 0.28;
const stickState = { up: false, down: false, left: false, right: false };
let stickPointer = null;

function setStickDirection(dir, on) {
  if (stickState[dir] === on) return;
  stickState[dir] = on;
  setInput('touch', dir, on);
}

function updateStick(dx, dy, radius) {
  const dist = Math.hypot(dx, dy) || 1;
  const clamped = Math.min(dist, radius);
  const nx = (dx / dist) * (clamped / radius);
  const ny = (dy / dist) * (clamped / radius);

  if (els.stickKnob) {
    els.stickKnob.style.transform = `translate(${(nx * radius * 0.5).toFixed(1)}px, ${(ny * radius * 0.5).toFixed(1)}px)`;
  }

  const threshold = (dir) => (stickState[dir] ? STICK_OFF : STICK_ON);
  setStickDirection('left', nx < -threshold('left'));
  setStickDirection('right', nx > threshold('right'));
  setStickDirection('up', ny < -threshold('up'));
  setStickDirection('down', ny > threshold('down'));
}

function releaseStick() {
  stickPointer = null;
  for (const dir of ['up', 'down', 'left', 'right']) setStickDirection(dir, false);
  if (els.stickKnob) els.stickKnob.style.transform = 'translate(0px, 0px)';
}

if (els.stickBase) {
  els.stickBase.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    stickPointer = event.pointerId;
    els.stickBase.setPointerCapture(event.pointerId);
    const rect = els.stickBase.getBoundingClientRect();
    updateStick(
      event.clientX - (rect.left + rect.width / 2),
      event.clientY - (rect.top + rect.height / 2),
      rect.width / 2,
    );
  });

  els.stickBase.addEventListener('pointermove', (event) => {
    if (stickPointer !== event.pointerId) return;
    event.preventDefault();
    const rect = els.stickBase.getBoundingClientRect();
    updateStick(
      event.clientX - (rect.left + rect.width / 2),
      event.clientY - (rect.top + rect.height / 2),
      rect.width / 2,
    );
  });

  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
    els.stickBase.addEventListener(type, (event) => {
      if (stickPointer !== null && event.pointerId !== stickPointer) return;
      releaseStick();
    });
  }
}

// Switch between the d-pad and the stick. Only one is shown at a time.
function applyDpadStyle() {
  const useStick = settings.dpadStyle === 'stick';
  if (els.dpad) els.dpad.hidden = useStick;
  if (els.stick) els.stick.hidden = !useStick;
  if (els.dpadStyle) els.dpadStyle.value = useStick ? 'stick' : 'dpad';
  if (!useStick) releaseStick();
  fitScreen();
}

// Gamepad: brand-aware mapping (Xbox / PlayStation / Switch), left stick too.
const padLatches = new Map();
const padPrev = {};
let gamepadStatusText = '';

function pollGamepad() {
  if (!navigator.getGamepads) return;
  const { merged, pads } = mergePads(navigator.getGamepads(), { swap: !!settings.gamepadSwap }, padLatches);

  const label = pads.length
    ? `已连接：${[...new Set(pads.map((pad) => padLabel(pad.id)))].join('、')}`
    : '未检测到手柄 · 按一下手柄上的任意键即可连接';
  if (label !== gamepadStatusText) {
    gamepadStatusText = label;
    if (els.gpStatus) els.gpStatus.textContent = label;
  }

  for (const action of ACTION_ORDER) {
    if (action === 'turbo') continue;
    const now = !!merged[action];
    if (padPrev[action] === now) continue;
    padPrev[action] = now;
    setInput('pad', action, now);
  }
}

window.addEventListener('gamepadconnected', (event) => {
  const pad = event.gamepad;
  toast(`已连接：${padLabel(pad && pad.id)}`, 2600);
  pollGamepad();
});

window.addEventListener('gamepaddisconnected', () => {
  for (const action of Object.keys(padPrev)) delete padPrev[action];
  pollGamepad();
});

// ---------------------------------------------------------------- UI wiring
els.fileInput.addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) { console.warn('change 事件里没有文件'); return; }
  try {
    const buffer = await file.arrayBuffer();
    const ok = await loadRom(buffer, file.name);
    if (!ok) console.warn('loadRom 拒绝了该文件');
  } catch (err) {
    console.error('载入失败：', err);
    toast(`载入失败：${err && (err.message || err)}`, 5000);
  } finally {
    els.fileInput.value = '';
  }
});

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason;
  console.error('unhandled rejection:', reason && (reason.stack || reason.message || reason));
});

els.btnLoad.addEventListener('click', () => els.fileInput.click());

els.dropOverlay.addEventListener('click', () => {
  if (!gb) els.fileInput.click();
});

async function handleDrop(event) {
  event.preventDefault();
  els.dropOverlay.classList.remove('dragging');
  const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
  if (!file) return;
  if (!/\.(gb|gbc|bin|gba|agb)$/i.test(file.name)) {
    toast('请拖入 .gb 或 .gbc 文件', 3600);
    return;
  }
  try {
    const buffer = await file.arrayBuffer();
    await loadRom(buffer, file.name);
  } catch (err) {
    toast(`载入失败：${err && (err.message || err)}`, 5000);
  }
}

document.addEventListener('dragover', (e) => {
  if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
    e.preventDefault();
    els.dropOverlay.classList.add('dragging');
  }
});
document.addEventListener('dragleave', (e) => {
  if (e.target === els.dropOverlay || e.relatedTarget === null) {
    els.dropOverlay.classList.remove('dragging');
  }
});
document.addEventListener('drop', handleDrop);

els.btnEject.addEventListener('click', () => ejectRom());

// The cartridge itself is the load / change button.
if (els.cartridge) {
  const openPicker = () => {
    const input = document.getElementById('file-input');
    if (input) input.click();
  };
  els.cartridge.addEventListener('click', openPicker);
  els.cartridge.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openPicker();
    }
  });
  // Dropping onto the cartridge works too.
  els.cartridge.addEventListener('dragover', (event) => {
    event.preventDefault();
    els.cartridge.classList.add('drag-over');
  });
  els.cartridge.addEventListener('dragleave', () => els.cartridge.classList.remove('drag-over'));
  els.cartridge.addEventListener('drop', (event) => {
    els.cartridge.classList.remove('drag-over');
    handleDrop(event);
  });
}

els.btnPause.addEventListener('click', async () => {
  if (!gb) return;
  paused = !paused;
  els.btnPause.textContent = paused ? '继续' : '暂停';
  els.btnPause.setAttribute('icon', paused ? 'play_arrow' : 'pause');
  if (paused) {
    await audio.suspend();
  } else {
    // Do not replay the paused interval as a burst of frames.
    lastTs = performance.now();
    frameAcc = 0;
    await audio.resume();
  }
});

els.btnReset.addEventListener('click', () => {
  if (!gb) return;
  gb.reset();
  imageData = new ImageData(new Uint8ClampedArray(gb.framebuffer.buffer), 160, 144);
  ctx2d.putImageData(imageData, 0, 0);
  gb.setDmgPalette(THEMES[settings.palette] || THEMES.dmg);
  audio.flush();
  toast('已重置');
});

els.btnSaveState.addEventListener('click', async () => {
  if (!gb) return;
  const slot = els.slotSelect.value;
  try {
    await idbPut('saves', {
      key: `${romHash}:s${slot}`,
      state: gb.saveState(),
      title: gb.cart.title,
      savedAt: Date.now(),
      thumb: thumbDataUrl(),
    });
    toast(`已存档到存档位 ${slot}`);
  } catch (err) {
    toast(`存档失败：${err && (err.message || err)}`, 4000);
  }
});

els.btnLoadState.addEventListener('click', async () => {
  if (!gb) return;
  const slot = els.slotSelect.value;
  const row = await idbGet('saves', `${romHash}:s${slot}`);
  if (!row || !row.state) {
    toast(`存档位 ${slot} 是空的`);
    return;
  }
  if (gb.loadState(row.state)) {
    imageData = new ImageData(new Uint8ClampedArray(gb.framebuffer.buffer), 160, 144);
    ctx2d.putImageData(imageData, 0, 0);
    audio.flush();
    toast(`已读取存档位 ${slot}`);
  } else {
    toast('存档版本不兼容');
  }
});

els.btnExportSav.addEventListener('click', () => {
  if (!gb) return;
  const bytes = gb.exportBatteryRam();
  if (!bytes) { toast('该卡带没有电池存档'); return; }
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const name = `${(gb.cart.title || romName).replace(/[^\w\-. ]+/g, '_')}.sav`;
  downloadBlob(blob, name);
});

els.btnImportSav.addEventListener('click', () => els.savInput.click());

els.savInput.addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file || !gb) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  gb.importBatteryRam(bytes);
  toast(`已导入 ${file.name}（${bytes.length} 字节）`);
  els.savInput.value = '';
});

els.btnScreenshot.addEventListener('click', () => {
  if (!gb) return;
  const scale = 4;
  const off = document.createElement('canvas');
  off.width = 160 * scale;
  off.height = 144 * scale;
  const octx = off.getContext('2d');
  octx.imageSmoothingEnabled = false;
  octx.drawImage(els.screen, 0, 0, off.width, off.height);
  off.toBlob((blob) => {
    if (blob) downloadBlob(blob, `${(gb.cart.title || 'gameboy').replace(/[^\w\-. ]+/g, '_')}-shot.png`);
  }, 'image/png');
});

els.muteSwitch.addEventListener('change', () => {
  audio.setMuted(!!els.muteSwitch.checked);
});

els.btnFullscreen.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) { await document.exitFullscreen(); return; }
    // Fullscreen the whole console, not just the LCD: the user wants the device.
    const target = document.getElementById('device') || els.screenHost;
    await target.requestFullscreen();
  } catch { toast('该浏览器不允许全屏'); }
});

// On-screen pad behaviour:
//   'on'   -> buttons work with mouse/finger
//   'off'  -> keyboard only; buttons stay visible (they are part of the console)
//             but ignore pointer input
//   'auto' -> keyboard-only on a desktop (fine pointer, wide window), interactive
//             everywhere else
// The buttons are never removed: a Game Boy without them looks broken.
function resolveKeyboardMode() {
  if (settings.showPad === 'on') return false;
  if (settings.showPad === 'off') return true;
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const narrow = window.innerWidth < 820;
  const landscapePhone = window.matchMedia(LANDSCAPE_PHONE_QUERY).matches;
  return !(coarse || narrow || landscapePhone);
}

function applyShowPad() {
  const keyboardMode = resolveKeyboardMode();
  const device = document.getElementById('device');
  if (device) device.classList.toggle('keyboard', keyboardMode);
  els.touch.classList.add('enabled');
  if (els.padSwitch) els.padSwitch.checked = !keyboardMode;
  if (els.btnPad) {
    els.btnPad.setAttribute('icon', keyboardMode ? 'keyboard' : 'gamepad');
    els.btnPad.setAttribute('aria-label', keyboardMode ? '启用屏幕按键' : '只用键盘（按键仍显示）');
  }
}

function toggleShowPad() {
  settings.showPad = resolveKeyboardMode() ? 'on' : 'off';
  saveSettings();
  applyShowPad();
  fitScreen();
}

if (els.btnPad) els.btnPad.addEventListener('click', toggleShowPad);
if (els.padSwitch) {
  els.padSwitch.addEventListener('change', () => {
    settings.showPad = els.padSwitch.checked ? 'on' : 'off';
    saveSettings();
    applyShowPad();
    fitScreen();
  });
}

els.btnTheme.addEventListener('click', () => {
  const order = ['light', 'dark', 'auto'];
  settings.uiTheme = order[(order.indexOf(settings.uiTheme) + 1) % order.length];
  applyUiTheme();
  saveSettings();
});

els.btnResetKeys.addEventListener('click', () => resetBindings());

els.btnBootrom.addEventListener('click', () => els.bootromInput.click());

els.bootromInput.addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  // DMG boot ROMs are 256 bytes, CGB ones 2304 (0x900). Reject obvious mistakes.
  if (bytes.length !== 0x100 && bytes.length !== 0x900) {
    toast(`boot ROM 大小异常：${bytes.length} 字节（DMG 应为 256，CGB 应为 2304）`, 5000);
    els.bootromInput.value = '';
    return;
  }
  await idbPut('bootrom', { key: 'current', bytes, name: file.name, size: bytes.length, savedAt: Date.now() })
    .catch(() => {});
  applyBootRom(bytes, file.name);
  toast(`已载入 boot ROM：${file.name}（${bytes.length} 字节）`, 4000);
  els.bootromInput.value = '';
  if (lastRom) await reloadForModel();
});

els.btnBootromClear.addEventListener('click', async () => {
  await idbDelete('bootrom', 'current').catch(() => {});
  bootRomBytes = null;
  bootRomName = '';
  bootRomMode = 'auto';
  if (els.bootromMode) els.bootromMode.value = 'auto';
  updateBootRomStatus();
  if (els.btnBootromClear) setDisabled(els.btnBootromClear, true);
  toast('已移除自定义 boot ROM，改回内置 bootix');
  if (gb) gb.setBootRom(resolveBootRom(gb.bus.model.key));
  if (lastRom) await reloadForModel();
});

// Keep the boot ROM choice in a module-level slot so every new GameBoy gets it.
function applyBootRom(bytes, name) {
  bootRomBytes = bytes && bytes.length ? bytes : null;
  bootRomName = name || '';
  if (bootRomBytes && bootRomMode !== 'custom') {
    bootRomMode = 'custom';
  }
  if (els.bootromMode) els.bootromMode.value = bootRomMode;
  updateBootRomStatus();
  if (els.btnBootromClear) setDisabled(els.btnBootromClear, !bootRomBytes);
  if (gb) gb.setBootRom(resolveBootRom(gb.bus.model.key));
}

function updateBootRomStatus() {
  if (!els.bootromStatus) return;
  if (bootRomMode === 'custom' && bootRomBytes) {
    const need = bootRomSizeFor(gb ? gb.bus.model.key : settings.model);
    const mismatch = bootRomBytes.length !== need;
    const sizeText = `${bootRomName || 'boot ROM'} · ${bootRomBytes.length} 字节`;
    els.bootromStatus.textContent = mismatch
      ? `${sizeText} · 与当前型号不符（需 ${need} 字节），会被跳过`
      : `${sizeText}（自定义）`;
    els.bootromStatus.classList.toggle('warn', mismatch);
  } else if (bootRomMode === 'none') {
    els.bootromStatus.textContent = '不使用 boot ROM · 直接跳到卡带入口';
    els.bootromStatus.classList.remove('warn');
  } else {
    els.bootromStatus.textContent = `内置 ${BOOTIX_INFO.name}（${BOOTIX_INFO.licence}）· DMG / Pocket 可用`;
    els.bootromStatus.classList.remove('warn');
  }
}

if (els.bootromMode) {
  els.bootromMode.addEventListener('change', async () => {
    bootRomMode = els.bootromMode.value;
    if (bootRomMode === 'custom' && !bootRomBytes) {
      // Ask for the file straight away instead of silently doing nothing.
      els.bootromInput.click();
      return;
    }
    updateBootRomStatus();
    if (gb) gb.setBootRom(resolveBootRom(gb.bus.model.key));
    if (lastRom) await reloadForModel();
  });
}

els.gpSwap.addEventListener('change', () => {
  settings.gamepadSwap = !!els.gpSwap.checked;
  saveSettings();
});

els.volume.addEventListener('input', () => {
  settings.volume = Number(els.volume.value) || 0;
  els.volumeValue.textContent = String(settings.volume);
  audio.setVolume(settings.volume / 100);
  saveSettings();
});

els.modelSelect.addEventListener('change', async () => {
  settings.model = els.modelSelect.value;
  saveSettings();
  if (gb) await reloadForModel();
});

els.themeSelect.addEventListener('change', () => {
  settings.palette = els.themeSelect.value;
  if (gb) gb.setDmgPalette(THEMES[settings.palette] || THEMES.dmg);
  saveSettings();
});

els.scaleSelect.addEventListener('change', () => {
  settings.scale = els.scaleSelect.value;
  fitScreen();
  saveSettings();
});

els.turbo.addEventListener('change', () => {
  settings.turbo = !!els.turbo.checked;
  saveSettings();
});

els.lcdGrid.addEventListener('change', () => {
  settings.lcdGrid = !!els.lcdGrid.checked;
  els.screenHost.classList.toggle('lcd-grid', settings.lcdGrid);
  saveSettings();
});

els.btnForget.addEventListener('click', async () => {
  if (!md) return;
  try {
    await md.confirm({
      headline: '清除本机 ROM 副本？',
      description: '只会删除浏览器 IndexedDB 里缓存的 ROM 文件，电池存档与存档位不受影响。',
      confirmText: '清除',
      cancelText: '取消',
    });
  } catch { return; }
  try {
    const roms = await idbAll('roms');
    for (const rom of roms) await idbDelete('roms', rom.hash);
    await refreshRecent();
    toast('已清除本机保存的 ROM 副本');
  } catch { toast('清除失败'); }
});

els.btnHelp.addEventListener('click', () => {
  if (els.helpDialog) {
    els.helpDialog.open = true;
    syncDialogScrollLock();
  }
});

els.btnSettings.addEventListener('click', () => {
  if (els.settingsDialog) {
    els.settingsDialog.open = true;
    syncDialogScrollLock();
  }
});

if (els.settingsClose) {
  els.settingsClose.addEventListener('click', () => {
    if (els.settingsDialog) {
      els.settingsDialog.open = false;
      syncDialogScrollLock();
    }
  });
}

// A dialog that is taller than the viewport scrolls internally. Without locking
// the page behind it, the user sees two scrollbars (dialog + page) and the
// wheel chains between them. MDUI exposes `mdui-lock-screen` for exactly this.
function syncDialogScrollLock() {
  const open = [...document.querySelectorAll('mdui-dialog')].some((dialog) => dialog.open === true);
  document.documentElement.classList.toggle('mdui-lock-screen', open);
}

setInterval(syncDialogScrollLock, 250);

els.btnMenu.addEventListener('click', () => {
  setSideOpen(!document.body.classList.contains('side-open'));
});

if (els.btnSideClose) {
  els.btnSideClose.addEventListener('click', () => setSideOpen(false));
}

if (els.sideBackdrop) {
  els.sideBackdrop.addEventListener('click', () => setSideOpen(false));
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && document.body.classList.contains('side-open')) setSideOpen(false);
});

if (els.dpadStyle) {
  els.dpadStyle.addEventListener('change', () => {
    settings.dpadStyle = els.dpadStyle.value === 'stick' ? 'stick' : 'dpad';
    saveSettings();
    applyDpadStyle();
  });
}

els.helpClose.addEventListener('click', () => {
  if (els.helpDialog) els.helpDialog.open = false;
});

function thumbDataUrl() {
  try {
    const off = document.createElement('canvas');
    off.width = 160;
    off.height = 144;
    const octx = off.getContext('2d');
    octx.imageSmoothingEnabled = false;
    octx.drawImage(els.screen, 0, 0);
    return off.toDataURL('image/png');
  } catch { return ''; }
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// ---------------------------------------------------------------- recent list
async function refreshRecent() {
  let roms = [];
  try { roms = await idbAll('roms'); } catch { /* ignore */ }
  roms.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  const top = roms.slice(0, 5);
  els.recentWrap.hidden = top.length === 0;
  els.recentList.innerHTML = '';

  for (const rom of top) {
    const item = document.createElement('mdui-list-item');
    item.setAttribute('icon', 'sports_esports');
    item.setAttribute('headline', rom.title || rom.name);
    item.setAttribute('description', `${(rom.size / 1024).toFixed(0)} KB · 点击载入`);

    const del = document.createElement('mdui-button-icon');
    del.setAttribute('slot', 'end-icon');
    del.setAttribute('icon', 'delete');
    del.setAttribute('aria-label', '移除');
    del.addEventListener('click', async (event) => {
      event.stopPropagation();
      try {
        await idbDelete('roms', rom.hash);
        await refreshRecent();
      } catch { /* ignore */ }
    });
    item.appendChild(del);

    item.addEventListener('click', async () => {
      const row = await idbGet('roms', rom.hash);
      if (!row || !row.bytes) return;
      const buffer = row.bytes.buffer.slice(row.bytes.byteOffset, row.bytes.byteOffset + row.bytes.byteLength);
      await loadRom(buffer, row.name, { hash: row.hash, fromRecent: true });
    });

    els.recentList.appendChild(item);
  }
}

// ---------------------------------------------------------------- scale
function fitScreen() {
  const landscape = window.matchMedia(LANDSCAPE_QUERY).matches;
  // In fullscreen there is no app bar and the device *is* the viewport, so the
  // usual reserves do not apply.
  const fullscreen = !!document.fullscreenElement;
  let scale;

  if (settings.scale === 'auto') {
    // Measure against the device body: the bezel wraps the screen, so using its
    // own width would be circular (it only grows once the screen does).
    const device = els.screenHost.closest('.device');
    const bezel = els.screenHost.closest('.screen-bezel');
    const bezelStyle = bezel ? getComputedStyle(bezel) : null;
    const deviceStyle = device ? getComputedStyle(device) : null;
    const padX = bezelStyle ? parseFloat(bezelStyle.paddingLeft) + parseFloat(bezelStyle.paddingRight) : 0;
    const padY = bezelStyle ? parseFloat(bezelStyle.paddingTop) + parseFloat(bezelStyle.paddingBottom) : 0;
    const devicePadX = deviceStyle ? parseFloat(deviceStyle.paddingLeft) + parseFloat(deviceStyle.paddingRight) : 0;
    const deviceW = device ? device.clientWidth : window.innerWidth;
    const stage = document.querySelector('.stage');
    const stageW = stage ? stage.clientWidth : window.innerWidth;
    const padShown = els.touch.classList.contains('enabled');
    // With the pad hidden the body hugs the screen, so its own width is a
    // circular measure; budget against the stage instead.
    const NPAD_GUTTER = 40;
    const availW = Math.max(160,
      !padShown
        ? stageW - NPAD_GUTTER
        : landscape
          ? stageW - NPAD_GUTTER
          : deviceW - devicePadX - padX - 1);

    if (landscape) {
      // GBA-style: controls sit either side, so reserve their width and let the
      // screen take as much height as the body allows (it is the limiting edge).
      const controlsW = els.touch.classList.contains('enabled')
        ? Math.max(150, (els.dpad ? els.dpad.getBoundingClientRect().width : 150))
          + Math.max(130, (els.padRight ? els.padRight.getBoundingClientRect().width : 130))
        : 0;
      // Fullscreen has no app bar and the bezel hugs the screen, so only a
      // hairline of margin is reserved.
      const chromeH = fullscreen ? 10 : 64 + 16;
      const availHDim = Math.max(144, window.innerHeight - chromeH);
      const availWDim = Math.max(160, stageW - controlsW - (fullscreen ? 10 : 52));
      const rawScale = Math.min(availWDim / 160, availHDim / 144);
      // Fullscreen may use a fractional zoom so the LCD actually touches an edge;
      // windowed mode stays on integers to keep every pixel identical.
      scale = fullscreen ? rawScale : Math.floor(rawScale);
    } else {
      const controlsH = els.touch.classList.contains('enabled')
        ? els.touch.getBoundingClientRect().height + 20
        : 0;
      const deviceRect = device ? device.getBoundingClientRect() : null;
      const deviceTop = fullscreen ? 0 : (deviceRect ? deviceRect.top : 84);
      // Reserve: device padding, brand strip, bezel label, HUD line, cartridge.
      const chromeH = padY + (fullscreen ? 10 : 58);
      const availH = Math.max(144, window.innerHeight - deviceTop - controlsH - chromeH);
      const rawScale = Math.min(availW / 160, availH / 144);
      scale = fullscreen ? rawScale : Math.floor(rawScale);
    }
  } else {
    scale = Number(settings.scale) || 1;
  }

  scale = Math.max(1, Math.min(scale, 8));
  els.screenHost.style.width = `${160 * scale}px`;
  els.screenHost.style.height = `${144 * scale}px`;
  updatePixelScale();
  // Reveal the canvas only now that the size is final.
  els.screenHost.classList.add('sized');

  // Safety net for both orientations: if the body still overflows the viewport,
  // step the scale down. Skipped in fullscreen, where the body deliberately
  // fills the viewport and would otherwise be seen as overflowing.
  const device = fullscreen ? null : els.screenHost.closest('.device');
  if (device && window.innerHeight > 0) {
    let guard = 0;
    while (device.getBoundingClientRect().bottom > window.innerHeight - 2 && scale > 1 && guard < 8) {
      scale -= 1;
      els.screenHost.style.width = `${160 * scale}px`;
      els.screenHost.style.height = `${144 * scale}px`;
      guard++;
    }
    if (guard > 0) updatePixelScale();
  }
}

// The LCD mask needs the real rendered size of one emulated pixel: an integer
// zoom makes it exact, and fullscreen (arbitrary stretch) still lines up.
function updatePixelScale() {
  const rect = els.screen.getBoundingClientRect();
  if (rect.width > 0) {
    els.screenHost.style.setProperty('--gb-pixel-scale', `${(rect.width / 160).toFixed(4)}px`);
  }
}

document.addEventListener('fullscreenchange', () => {
  // Entering/leaving fullscreen changes the usable area and may flip the
  // orientation rules, so re-run the layout after the change settles.
  requestAnimationFrame(() => {
    updateTouchVisibility();
    updatePixelScale();
  });
  setTimeout(() => {
    updateTouchVisibility();
    updatePixelScale();
  }, 220);
});

function setSideOpen(open) {
  document.body.classList.toggle('side-open', !!open);
}

function updateTouchVisibility() {
  // The pad follows the pointer/layout unless the user pinned it on or off.
  els.hudFps.title = `硬件 ${GB_FPS.toFixed(4)} Hz（显示取整）`;
  applyShowPad();
  if (window.matchMedia(LANDSCAPE_PHONE_QUERY).matches) setSideOpen(false);
  fitScreen();
}

window.addEventListener('resize', updateTouchVisibility);
window.addEventListener('orientationchange', () => setTimeout(updateTouchVisibility, 150));
if (window.screen && window.screen.orientation && window.screen.orientation.addEventListener) {
  window.screen.orientation.addEventListener('change', () => setTimeout(updateTouchVisibility, 150));
}

// ---------------------------------------------------------------- boot
async function boot() {
  loadSettings();
  applyUiTheme();

  // Restore a previously stored custom boot ROM before any cartridge is mounted.
  try {
    const stored = await idbGet('bootrom', 'current');
    if (stored && stored.bytes) {
      applyBootRom(new Uint8Array(stored.bytes), stored.name || 'boot ROM');
    } else {
      updateBootRomStatus();
    }
  } catch {
    updateBootRomStatus();
  }

  if (md) {
    try { md.setColorScheme('#9bbc0f'); } catch (err) { console.warn('配色方案不可用：', err); }
  }

  els.themeSelect.value = settings.palette;
  els.modelSelect.value = settings.model;
  els.scaleSelect.value = settings.scale;
  els.volume.value = settings.volume;
  els.volumeValue.textContent = String(settings.volume);
  els.muteSwitch.checked = audio.muted;
  els.gpSwap.checked = settings.gamepadSwap;
  els.turbo.checked = settings.turbo;
  els.lcdGrid.checked = settings.lcdGrid;
  els.screenHost.classList.toggle('lcd-grid', settings.lcdGrid);
  if (els.dpadStyle) els.dpadStyle.value = settings.dpadStyle === 'stick' ? 'stick' : 'dpad';
  applyDpadStyle();

  bindings = normalizeBindings(settings.bindings);
  settings.bindings = bindings;
  rebuildCodeMap();
  renderBindings();
  pollGamepad();

  updateTouchVisibility();
  setControlsEnabled(false);
  showOverlay(true);
  await refreshRecent();

  // If a ROM was loaded before, offer it straight away.
  try {
    const roms = await idbAll('roms');
    roms.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    if (roms.length > 0 && roms[0].bytes) {
      const row = roms[0];
      const buffer = row.bytes.buffer.slice(row.bytes.byteOffset, row.bytes.byteOffset + row.bytes.byteLength);
      await loadRom(buffer, row.name, { hash: row.hash, fromRecent: true });
      toast('已自动载入上次的 ROM（仅存在于本机）');
    }
  } catch { /* ignore */ }

  window.addEventListener('pagehide', () => {
    if (gb && gb.cart.hasBattery) {
      const bytes = gb.exportBatteryRam();
      if (bytes) {
        idbPut('battery', {
          key: `${romHash}:battery`,
          bytes: new Uint8Array(bytes),
          rtc: gb.bus.cart.rtc,
          savedAt: Date.now(),
        }).catch(() => {});
      }
    }
  });

  // Test hook: by now every control is wired, so probes can inject a ROM safely.
  window.__gbReady = true;
}

// Lay out before the first paint: boot() awaits storage, and waiting that long
// would show the screen at its default size for a frame.
updateTouchVisibility();
boot();