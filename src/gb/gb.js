// Top-level system assembly: a headless-capable Game Boy.

import { CPU } from './cpu.js';
import { Bus } from './bus.js';
import { SCREEN_W, SCREEN_H } from './ppu.js';

const FRAME_M_CYCLES = 70224 / 4;

export class GameBoy {
  constructor(romBytes, options = {}) {
    if (!romBytes || romBytes.length < 0x150) {
      throw new Error('这不是一个有效的 Game Boy ROM（文件小于 0x150 字节或缺少卡带头）');
    }
    this.bus = new Bus(romBytes, options);
    this.cpu = new CPU(this.bus);
    this.bus.cpu = this.cpu;

    if (options.bootRom) {
      this.bus.bootRom = options.bootRom;
      this.bus.bootRomEnabled = true;
    }

    this.reset();
    this.frameCount = 0;
  }

  reset() {
    this.bus.reset();
    this.cpu.reset();
    // A real boot ROM starts at 0x0000 with cleared registers; without one we
    // jump straight to the post-boot state the boot ROM would have left behind.
    if (this.bus.bootRomEnabled && this.bus.bootRom) {
      this.cpu.resetForBootRom();
    } else {
      this.cpu.applyBootState(this.bus.model.boot);
    }
    this.frameCount = 0;
    this.bus.ppu.frameReady = false;
  }

  get bootRomActive() {
    return !!(this.bus.bootRomEnabled && this.bus.bootRom);
  }

  setBootRom(bytes) {
    this.bus.bootRom = bytes && bytes.length ? bytes : null;
    this.bus.bootRomEnabled = !!(bytes && bytes.length);
    this.reset();
  }

  get cart() { return this.bus.cart; }
  get model() { return this.bus.model; }
  get framebuffer() { return this.bus.ppu.framebuffer; }
  get width() { return SCREEN_W; }
  get height() { return SCREEN_H; }

  setButton(name, pressed) {
    this.bus.joypad.setButton(name, pressed);
  }

  setSampleRate(rate) {
    this.bus.apu.setSampleRate(rate);
  }

  setDmgPalette(colors) {
    this.bus.ppu.setDmgPalette(colors);
  }

  // Run exactly one instruction; returns consumed CPU M-cycles.
  stepInstruction() {
    return this.cpu.step();
  }

  // Run one whole video frame (70224 T-cycles when the LCD is running).
  stepFrame() {
    const ppu = this.bus.ppu;
    ppu.frameReady = false;

    if (!(this.bus.io[0x40] & 0x80)) {
      // LCD off: hardware still runs, but no frame boundary exists.
      let cycled = 0;
      let guard = 0;
      while (cycled < FRAME_M_CYCLES && guard < 400000) {
        cycled += this.cpu.step();
        guard++;
      }
      this.frameCount++;
      return;
    }

    let guard = 0;
    while (!ppu.frameReady && guard < 400000) {
      this.cpu.step();
      guard++;
    }
    ppu.frameReady = false;
    this.frameCount++;
  }

  runFrames(count) {
    for (let i = 0; i < count; i++) this.stepFrame();
  }

  // Serialise everything needed to restore the console later.
  saveState() {
    return {
      version: 1,
      title: this.cart.title,
      cpu: this.cpu.saveState(),
      bus: this.bus.saveState(),
      frameCount: this.frameCount,
    };
  }

  loadState(state) {
    if (!state || state.version !== 1) return false;
    this.cpu.loadState(state.cpu);
    this.bus.loadState(state.bus);
    this.frameCount = state.frameCount ?? 0;
    return true;
  }

  // Battery-backed cartridge RAM, for .sav files.
  exportBatteryRam() {
    const cart = this.cart;
    if (!cart.hasBattery || cart.ramSize === 0) return null;
    if (cart.mbc === 'mbc2') {
      const out = new Uint8Array(512);
      for (let i = 0; i < 512; i++) out[i] = cart.ram[i] & 0x0f;
      return out;
    }
    return cart.ram.slice();
  }

  importBatteryRam(bytes) {
    const cart = this.cart;
    if (!bytes || bytes.length === 0) return;
    if (cart.mbc === 'mbc2') {
      for (let i = 0; i < Math.min(512, bytes.length); i++) cart.ram[i] = bytes[i] & 0x0f;
    } else {
      cart.ram.set(bytes.subarray(0, Math.min(bytes.length, cart.ram.length)));
    }
    cart.ramDirty = false;
  }
}

export { FRAME_M_CYCLES, SCREEN_W, SCREEN_H };