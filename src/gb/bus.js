// Memory bus: the whole Game Boy address space plus I/O dispatch.

import { Cart } from './cart.js';
import { PPU } from './ppu.js';
import { APU } from './apu.js';
import { Timer } from './timer.js';
import { Joypad } from './joypad.js';
import { resolveModel, isColourModel } from './models.js';

export class Bus {
  constructor(romBytes, options = {}) {
    this.cart = new Cart(romBytes, options);
    this.model = resolveModel(options.model, this.cart);
    this.cgbMode = isColourModel(this.model);
    this.doubleSpeed = false;
    this.speedSwitchArmed = false;
    this.speedAcc = 0;

    this.vram = new Uint8Array(0x4000);
    this.wram = new Uint8Array(0x8000);
    this.oam = new Uint8Array(0xa0);
    this.io = new Uint8Array(0x100); // 0xFF00-0xFFFF, HRAM at 0x80..0xFE
    this.vbk = 0;
    this.svbk = 1;

    this.ppu = new PPU(this);
    this.apu = new APU(this);
    this.timer = new Timer(this);
    this.joypad = new Joypad(this);

    // Colour rendering only applies to CGB cartridges running in CGB mode; a
    // monochrome game on a CGB still uses the DMG palette path.
    this.ppu.cgbRendering = this.cgbMode && this.cart.isCgb;

    this.dma = null;
    this.hdma = null;
    this.frameCount = 0;
    this.serialBuffer = [];
    this.onSerial = null;
    this.bootRom = null;
    this.bootRomEnabled = false;
    this.framebuffer = this.ppu.framebuffer;
  }

  reset() {
    this.vram.fill(0);
    this.wram.fill(0);
    this.oam.fill(0);
    this.io.fill(0);
    this.vbk = 0;
    this.svbk = 1;
    this.doubleSpeed = false;
    this.speedSwitchArmed = false;
    this.speedAcc = 0;
    this.dma = null;
    this.hdma = null;
    this.frameCount = 0;
    this.ppu.reset();
    this.apu.reset();
    this.timer.reset();
    this.joypad.reset();
    this.initPostBootIO();
    this.ppu.cgbRendering = this.cgbMode && this.cart.isCgb;
    // When a real boot ROM is going to run, hardware powers up with the LCD off
    // and the I/O registers blank; the boot ROM sets everything itself. The
    // "post-boot" values above would otherwise make the boot ROM skip its own
    // initialisation and wait forever on a display it thinks is already on.
    if (this.bootRomEnabled && this.bootRom) {
      this.io[0x40] = 0x00; // LCDC: LCD off
      this.io[0x41] = 0x00; // STAT
      this.io[0x44] = 0x00; // LY
      this.io[0x47] = 0x00; // BGP
      this.io[0x48] = 0x00; // OBP0
      this.io[0x49] = 0x00; // OBP1
      this.io[0x42] = 0x00; // SCY
      this.io[0x43] = 0x00; // SCX
      this.io[0x4a] = 0x00; // WY
      this.io[0x4b] = 0x00; // WX
      this.ppu.line = 0;
      this.ppu.dot = 0;
      this.ppu.mode = 0;
    }
  }

  initPostBootIO() {
    const io = this.io;
    const cgb = this.cgbMode;
    const sgb = this.model.key === 'sgb';
    io[0x00] = cgb || sgb ? 0xc7 : 0xcf;
    io[0x01] = 0x00;
    io[0x02] = cgb ? 0x7f : 0x7e;
    io[0x04] = 0xab;
    io[0x05] = 0x00;
    io[0x06] = 0x00;
    io[0x07] = 0xf8;
    io[0x0f] = 0xe1;
    // Sound registers as left behind by the DMG boot ROM.
    const sfx = [
      0x80, 0xbf, 0xf3, 0xff, 0xbf, 0x3f, 0x00, 0xff, 0xbf,
      0x7f, 0xff, 0x9f, 0xff, 0xbf, 0xff, 0x00, 0x00, 0xbf,
      0x77, 0xf3, 0xf1,
    ];
    for (let i = 0; i < sfx.length; i++) io[0x10 + i] = sfx[i];
    // skip 0x1f wave ram default is zero
    io[0x40] = 0x91;
    io[0x41] = 0x85;
    io[0x42] = 0x00;
    io[0x43] = 0x00;
    io[0x44] = 0x00;
    io[0x45] = 0x00;
    io[0x46] = cgb ? 0x00 : 0xff;
    io[0x47] = 0xfc;
    io[0x48] = 0xff;
    io[0x49] = 0xff;
    io[0x4a] = 0x00;
    io[0x4b] = 0x00;
    io[0x4c] = cgb ? 0x00 : 0x00;
    io[0x4d] = cgb ? 0x7e : 0xff;
    io[0x4f] = 0xfe;
    io[0x51] = 0xff;
    io[0x52] = 0xff;
    io[0x53] = 0xff;
    io[0x54] = 0xff;
    io[0x55] = 0xff;
    io[0x56] = 0x3e;
    io[0x68] = 0xc0;
    io[0x6a] = 0xc0;
    io[0x6c] = 0xfe;
    io[0x70] = 0xf8;
    io[0xff] = 0x00;
    if (cgb) {
      // Default CGB palette to a plausible greyscale ramp.
      for (let i = 0; i < 4; i++) {
        const grey = [0x7fff, 0x5294, 0x294a, 0x0000][i];
        this.ppu.bgPal[i * 2] = grey & 0xff;
        this.ppu.bgPal[i * 2 + 1] = (grey >> 8) & 0x7f;
        this.ppu.objPal[i * 2] = grey & 0xff;
        this.ppu.objPal[i * 2 + 1] = (grey >> 8) & 0x7f;
      }
    }
    this.ppu.palDirty = true;
  }

  get ie() { return this.io[0xff]; }
  set ie(v) { this.io[0xff] = v; }

  requestInterrupt(bit) {
    this.io[0x0f] |= 1 << bit;
  }

  // Advance hardware by `mCycles` CPU M-cycles (2 hardware M-cycles in double speed).
  step(mCycles) {
    if (!this.doubleSpeed) {
      for (let i = 0; i < mCycles; i++) this.tickHardwareM();
      return;
    }
    this.speedAcc += mCycles;
    while (this.speedAcc >= 2) {
      this.speedAcc -= 2;
      this.tickHardwareM();
    }
  }

  tickHardwareM() {
    this.timer.tick();
    this.ppu.tickMC();
    this.apu.tickMC();
    if (this.dma) this.stepDma();
    if (this.hdma && this.hdma.active && !this.hdma.hblank) this.stepHdma();
  }

  switchSpeed() {
    this.doubleSpeed = !this.doubleSpeed;
    this.io[0x4d] = (this.io[0x4d] & 0x7e) | (this.doubleSpeed ? 0x80 : 0);
  }

  // OAM DMA (0xFF46): 160 bytes, one per M-cycle, 640 T-cycles total.
  startDma(source) {
    this.dma = { source: (source & 0xff) << 8, index: 0 };
  }

  stepDma() {
    const d = this.dma;
    if (d.index < 0xa0) {
      const src = (d.source + d.index) & 0xffff;
      this.oam[d.index] = this.readForDma(src);
      d.index++;
    }
    if (d.index >= 0xa0) this.dma = null;
  }

  readForDma(addr) {
    // DMA reads bypass the normal I/O restrictions.
    if (addr < 0x8000) return this.cart.read(addr);
    if (addr >= 0xa000 && addr < 0xc000) return this.cart.read(addr);
    if (addr >= 0xc000 && addr < 0xe000) return this.readWram(addr);
    return 0xff;
  }

  // ---- CGB HDMA ----
  writeHdma(addr, value) {
    const h = addr & 0xff;
    if (h === 0x51) this.io[0x51] = value;
    else if (h === 0x52) this.io[0x52] = value;
    else if (h === 0x53) this.io[0x53] = value & 0x1f;
    else if (h === 0x54) this.io[0x54] = value & 0xf0;
    else if (h === 0x55) {
      const length = (value & 0x7f) + 1;
      const src = ((this.io[0x51] & 0x1f) << 8) | this.io[0x52];
      const dst = 0x8000 + (((this.io[0x53] & 0x1f) << 8) | (this.io[0x54] & 0xf0));
      this.hdma = {
        src: src & 0xfff0, dst: dst & 0xfff0, length,
        remaining: length * 0x10, index: 0, active: true,
        hblank: (value & 0x80) !== 0,
      };
      this.io[0x55] = value & 0x7f;
      if (!this.hdma.hblank) this.runGdma();
    }
  }

  runGdma() {
    const h = this.hdma;
    while (h && h.index < h.remaining) {
      const s = (h.src + h.index) & 0xffff;
      const d = (h.dst + h.index) & 0x1fff;
      this.vram[d] = this.readForDma(s);
      h.index++;
    }
    if (h) {
      h.active = false;
      this.io[0x55] = 0xff;
      this.hdma = null;
    }
  }

  stepHdma() {
    const h = this.hdma;
    if (!h || !h.active) return;
    const chunk = Math.min(0x10, h.remaining - h.index);
    for (let i = 0; i < chunk; i++) {
      const s = (h.src + h.index) & 0xffff;
      const d = (h.dst + h.index) & 0x1fff;
      this.vram[d] = this.readForDma(s);
      h.index++;
    }
    if (h.index >= h.remaining) {
      h.active = false;
      this.io[0x55] = 0xff;
      this.hdma = null;
    } else {
      this.io[0x55] = ((h.remaining - h.index) / 0x10 - 1) & 0x7f;
    }
  }

  // ---- reads ----
  read(addr) {
    addr &= 0xffff;
    // A supplied boot ROM overlays the cartridge while enabled. CGB boot ROMs
    // are 2304 bytes: the second half maps at 0x0200-0x08FF.
    if (this.bootRomEnabled && this.bootRom) {
      if (addr < 0x100) return this.bootRom[addr] ?? 0xff;
      if (this.bootRom.length > 0x100 && addr >= 0x200 && addr < 0x900) {
        return this.bootRom[addr] ?? 0xff;
      }
    }
    if (addr < 0x8000) return this.cart.read(addr);
    if (addr < 0xa000) {
      return this.vram[(this.vbk ? 0x2000 : 0) + (addr - 0x8000)];
    }
    if (addr < 0xc000) return this.cart.read(addr);
    if (addr < 0xd000) return this.wram[addr - 0xc000];
    if (addr < 0xe000) return this.readWram(addr);
    if (addr < 0xfe00) return this.wram[addr - 0xe000];
    if (addr < 0xfea0) return this.oam[addr - 0xfe00];
    if (addr < 0xff00) return 0x00;
    if (addr < 0xff80) return this.readIO(addr);
    return this.io[addr & 0xff];
  }

  readWram(addr) {
    if (!this.cgbMode) return this.wram[addr - 0xc000];
    const bank = addr < 0xd000 ? 0 : (this.svbk & 0x07 || 1);
    return this.wram[bank * 0x1000 + (addr - 0xc000)];
  }

  readIO(addr) {
    const h = addr & 0xff;
    switch (h) {
      case 0x00:
        return this.joypad.read();
      case 0x04:
        return this.timer.divByte;
      case 0x05:
        return this.timer.tima;
      case 0x06:
        return this.timer.tma;
      case 0x07:
        return this.timer.tac | 0xf8;
      case 0x0f:
        return this.io[0x0f] | 0xe0;
      case 0x40:
      case 0x41:
        return h === 0x41 ? (this.ppu.readStat() | 0x80) : this.io[0x40];
      case 0x42:
      case 0x43:
      case 0x45:
      case 0x46:
      case 0x47:
      case 0x48:
      case 0x49:
      case 0x4a:
      case 0x4b:
        return this.io[h];
      case 0x44:
        return this.ppu.line;
      case 0x4d:
        if (!this.cgbMode) return 0xff;
        return (this.io[0x4d] & 0x80) | 0x7e | (this.speedSwitchArmed ? 1 : 0);
      case 0x4f:
        return this.cgbMode ? (this.vbk | 0xfe) : 0xff;
      case 0x55:
        return this.hdma ? this.io[0x55] : 0xff;
      case 0x68:
      case 0x69:
        return this.cgbMode ? this.readCgbPalette(h) : 0xff;
      case 0x6a:
      case 0x6b:
        return this.cgbMode ? this.readCgbPalette(h) : 0xff;
      case 0x6c:
        return this.cgbMode ? (this.io[0x6c] | 0xfe) : 0xff;
      case 0x70:
        return this.cgbMode ? (this.svbk | 0xf8) : 0xff;
      default:
        break;
    }
    if (h >= 0x10 && h <= 0x3f) return this.apu.read(addr);
    return this.io[h];
  }

  readCgbPalette(h) {
    const ppu = this.ppu;
    if (h === 0x68 || h === 0x69) {
      const idx = this.io[0x68] & 0x3f;
      if (h === 0x68) return this.io[0x68] | 0x40;
      return ppu.readBgPalette(idx);
    }
    const idx = this.io[0x6a] & 0x3f;
    if (h === 0x6a) return this.io[0x6a] | 0x40;
    return ppu.readObjPalette(idx);
  }

  // ---- writes ----
  write(addr, value) {
    addr &= 0xffff;
    const v = value & 0xff;
    if (addr < 0x8000) {
      this.cart.write(addr, v);
      return;
    }
    if (addr < 0xa000) {
      this.vram[(this.vbk ? 0x2000 : 0) + (addr - 0x8000)] = v;
      return;
    }
    if (addr < 0xc000) {
      this.cart.write(addr, v);
      return;
    }
    if (addr < 0xd000) {
      this.wram[addr - 0xc000] = v;
      return;
    }
    if (addr < 0xe000) {
      this.writeWram(addr, v);
      return;
    }
    if (addr < 0xfe00) {
      this.wram[addr - 0xe000] = v;
      return;
    }
    if (addr < 0xfea0) {
      this.oam[addr - 0xfe00] = v;
      return;
    }
    if (addr < 0xff00) return;
    if (addr < 0xff80) {
      this.writeIO(addr, v);
      return;
    }
    this.io[addr & 0xff] = v;
  }

  writeWram(addr, v) {
    if (!this.cgbMode) {
      this.wram[addr - 0xc000] = v;
      return;
    }
    const bank = addr < 0xd000 ? 0 : (this.svbk & 0x07 || 1);
    this.wram[bank * 0x1000 + (addr - 0xc000)] = v;
  }

  writeIO(addr, v) {
    const h = addr & 0xff;
    switch (h) {
      case 0x00:
        this.joypad.write(v);
        return;
      case 0x01:
        this.io[0x01] = v;
        return;
      case 0x02:
        this.io[0x02] = v;
        if (v & 0x80) {
          // Serial transfer with internal clock completes quickly.
          this.serialOut(this.io[0x01]);
          this.io[0x02] = 0xff;
          this.requestInterrupt(3);
        }
        return;
      case 0x04:
        this.timer.writeDiv();
        return;
      case 0x05:
        this.timer.tima = v;
        return;
      case 0x06:
        this.timer.tma = v;
        if (this.timer.overflowDelay > 0) this.timer.reloadValue = v;
        return;
      case 0x07:
        this.timer.writeTac(v);
        return;
      case 0x0f:
        this.io[0x0f] = v & 0x1f;
        return;
      case 0x40: {
        const wasOn = (this.io[0x40] & 0x80) !== 0;
        this.io[0x40] = v;
        const nowOn = (v & 0x80) !== 0;
        if (!wasOn && nowOn) {
          this.ppu.line = 0;
          this.ppu.dot = 0;
          this.ppu.mode = 2;
          this.ppu.windowLine = 0;
        }
        return;
      }
      case 0x41:
        this.io[0x41] = v & 0x78;
        return;
      case 0x42:
      case 0x43:
      case 0x45:
      case 0x4a:
      case 0x4b:
        this.io[h] = v;
        return;
      case 0x44:
        return; // LY is read-only
      case 0x46:
        this.io[0x46] = v;
        this.startDma(v);
        return;
      case 0x47:
      case 0x48:
      case 0x49:
        this.io[h] = v;
        return;
      case 0x4d:
        if (!this.cgbMode) return;
        this.io[0x4d] = (this.io[0x4d] & 0x80) | (v & 1);
        this.speedSwitchArmed = (v & 1) !== 0;
        return;
      case 0x4f:
        if (!this.cgbMode) return;
        this.vbk = v & 1;
        return;
      case 0x50:
        // Boot ROM disable. Writes must be 0x01-ish; ignore otherwise.
        if (v !== 0) {
          this.bootRomEnabled = false;
          this.io[0x50] = v;
        }
        return;
      case 0x51:
      case 0x52:
      case 0x53:
      case 0x54:
      case 0x55:
        if (this.cgbMode) this.writeHdma(addr, v);
        return;
      case 0x68:
        this.io[0x68] = v & 0xbf;
        return;
      case 0x69:
        this.ppu.writeBgPalette(this.io[0x68] & 0x3f, v);
        if (this.io[0x68] & 0x80) this.io[0x68] = (this.io[0x68] & 0x80) | ((this.io[0x68] + 1) & 0x3f);
        return;
      case 0x6a:
        this.io[0x6a] = v & 0xbf;
        return;
      case 0x6b:
        this.ppu.writeObjPalette(this.io[0x6a] & 0x3f, v);
        if (this.io[0x6a] & 0x80) this.io[0x6a] = (this.io[0x6a] & 0x80) | ((this.io[0x6a] + 1) & 0x3f);
        return;
      case 0x70:
        if (!this.cgbMode) return;
        this.svbk = v & 0x07;
        if (this.svbk === 0) this.svbk = 1;
        this.io[0x70] = 0xf8 | this.svbk;
        return;
      case 0x6c:
        // OPRI: 0 = CGB object priority (OAM index), 1 = DMG priority (X, then index)
        if (!this.cgbMode) return;
        this.io[0x6c] = 0xfe | (v & 1);
        return;
      default:
        break;
    }
    if (h >= 0x10 && h <= 0x3f) {
      this.apu.write(addr, v);
      return;
    }
    this.io[h] = v;
  }

  serialOut(byte) {
    this.serialBuffer.push(byte);
    this.onSerial?.(byte);
  }

  saveState() {
    return {
      vram: Array.from(this.vram),
      wram: Array.from(this.wram),
      oam: Array.from(this.oam),
      io: Array.from(this.io),
      vbk: this.vbk,
      svbk: this.svbk,
      doubleSpeed: this.doubleSpeed,
      timer: this.timer.saveState(),
      ppu: this.ppu.saveState(),
      apu: this.apu.saveState(),
      joypad: this.joypad.saveState(),
      cart: this.cart.saveState(),
    };
  }

  loadState(s) {
    if (!s) return;
    if (s.vram) this.vram.set(s.vram);
    if (s.wram) this.wram.set(s.wram);
    if (s.oam) this.oam.set(s.oam);
    if (s.io) this.io.set(s.io);
    this.vbk = s.vbk ?? 0;
    this.svbk = s.svbk ?? 1;
    this.doubleSpeed = !!s.doubleSpeed;
    this.timer.loadState(s.timer);
    this.ppu.loadState(s.ppu);
    this.apu.loadState(s.apu);
    this.joypad.loadState(s.joypad);
    this.cart.loadState(s.cart);
    this.ppu.palDirty = true;
  }
}