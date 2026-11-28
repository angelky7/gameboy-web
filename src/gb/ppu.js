// PPU: LCD timing (mode 0/1/2/3), background, window, sprites.
// DMG mode uses BGP/OBP0/OBP1; CGB mode uses the 8x8 palette RAM and VRAM attributes.

const SCREEN_W = 160;
const SCREEN_H = 144;

// Classic Game Boy LCD green, darkest -> lightest is shades[3..0].
const DEFAULT_DMG_SHADES = [
  0xff0fbc9b, // shade 0 (lightest) #9BBC0F, stored as ABGR for Uint32 little-endian
  0xff0fac8b, // shade 1 #8BAC0F
  0xff306230, // shade 2 #306230
  0xff0f380f, // shade 3 (darkest) #0F380F
];

// Rebuild the shade table so Uint32 values are 0xAABBGGRR, which is what
// ImageData expects on little-endian machines.
function rgbToU32(r, g, b) {
  return (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
}

export class PPU {
  constructor(bus) {
    this.bus = bus;
    this.framebuffer = new Uint32Array(SCREEN_W * SCREEN_H);
    this.bgPal = new Uint8Array(64);   // 8 palettes x 4 colors x 2 bytes
    this.objPal = new Uint8Array(64);
    this.bgPalCache = new Uint32Array(32);
    this.objPalCache = new Uint32Array(32);
    this.palDirty = true;

    this.dmgShades = DEFAULT_DMG_SHADES.slice();
    this.dmgShadeU32 = DEFAULT_DMG_SHADES.slice();

    this.mode = 2;
    this.dot = 0;
    this.line = 0;
    this.windowLine = 0;
    this.mode3Length = 172;
    this.statSignal = false;
    this.frameReady = false;
    this.blankFrame = 0;
    this.bgColorIndices = new Uint8Array(SCREEN_W);
    this.bgPriority = new Uint8Array(SCREEN_W);
    this.spriteMask = new Uint8Array(SCREEN_W);
    this.cgbRendering = false;
  }

  reset() {
    this.mode = 2;
    this.dot = 0;
    this.line = 0;
    this.windowLine = 0;
    this.statSignal = false;
    this.frameReady = false;
    this.framebuffer.fill(0);
    this.palDirty = true;
  }

  setDmgPalette(rgbArray) {
    // Accept [[r,g,b], ...] or packed numbers; we normalise to 4 Uint32 values.
    const shades = [];
    for (let i = 0; i < 4; i++) {
      const color = rgbArray[i];
      if (Array.isArray(color)) shades.push(rgbToU32(color[0], color[1], color[2]));
      else shades.push(color >>> 0);
    }
    this.dmgShadeU32 = shades;
    this.dmgShades = shades;
  }

  // --- CGB palette RAM ---
  writeBgPalette(index, value) {
    this.bgPal[index & 0x3f] = value & 0xff;
    this.palDirty = true;
  }

  writeObjPalette(index, value) {
    this.objPal[index & 0x3f] = value & 0xff;
    this.palDirty = true;
  }

  readBgPalette(index) {
    return this.bgPal[index & 0x3f];
  }

  readObjPalette(index) {
    return this.objPal[index & 0x3f];
  }

  rebuildPaletteCache() {
    for (let pal = 0; pal < 8; pal++) {
      for (let color = 0; color < 4; color++) {
        const off = pal * 8 + color * 2;
        const lo = this.bgPal[off];
        const hi = this.bgPal[off + 1];
        this.bgPalCache[pal * 4 + color] = rgb555ToU32(lo, hi);
        const olo = this.objPal[off];
        const ohi = this.objPal[off + 1];
        this.objPalCache[pal * 4 + color] = rgb555ToU32(olo, ohi);
      }
    }
    this.palDirty = false;
  }

  // --- timing ---
  tickMC() {
    const io = this.bus.io;
    if (!(io[0x40] & 0x80)) {
      // LCD off: LY stays 0, no interrupts, no rendering.
      this.line = 0;
      this.dot = 0;
      this.mode = 0;
      this.statSignal = false;
      return;
    }
    this.dot += 4;

    if (this.line < 144) {
      if (this.dot >= 456) {
        this.dot -= 456;
        this.nextLine();
        return;
      }
      const prevMode = this.mode;
      const mode3End = 80 + this.mode3Length;
      const mode = this.dot < 80 ? 2 : (this.dot < mode3End ? 3 : 0);
      if (mode !== prevMode) {
        this.mode = mode;
        if (mode === 0) this.renderLine(this.line);
        this.updateStat();
      } else {
        this.updateStat();
      }
    } else {
      if (this.dot >= 456) {
        this.dot -= 456;
        this.nextLine();
      } else {
        this.updateStat();
      }
    }
  }

  nextLine() {
    this.line++;
    if (this.line === 144) {
      this.mode = 1;
      this.bus.requestInterrupt(0); // VBlank
    } else if (this.line > 153) {
      this.line = 0;
      this.mode = 2;
      this.windowLine = 0;
      this.frameReady = true;
      this.bus.frameCount++;
    } else if (this.line < 144) {
      this.mode = 2;
    }
    this.updateStat();
  }

  updateStat() {
    const io = this.bus.io;
    const stat = io[0x41];
    const lyc = io[0x45];
    let signal = false;
    if (this.line === lyc && (stat & 0x40)) signal = true;
    if (this.mode === 0 && (stat & 0x08)) signal = true;
    if (this.mode === 1 && (stat & 0x10)) signal = true;
    if (this.mode === 2 && (stat & 0x20)) signal = true;
    if (signal && !this.statSignal) this.bus.requestInterrupt(1);
    this.statSignal = signal;
  }

  readStat() {
    const io = this.bus.io;
    const lyc = io[0x45];
    return (io[0x41] & 0x78) | (this.line === lyc ? 0x04 : 0) | (this.bus.io[0x40] & 0x80 ? this.mode : 0);
  }

  // --- rendering ---
  renderLine(y) {
    const io = this.bus.io;
    const lcdc = io[0x40];
    const fb = this.framebuffer;
    const row = y * SCREEN_W;
    const cgb = this.cgbRendering;

    if (!(lcdc & 0x80)) return;

    const bb = true; // (kept for readability of the block below)
    const bgEnabled = cgb ? true : (lcdc & 0x01) !== 0;
    const scx = io[0x43];
    const scy = io[0x42];
    const wy = io[0x4a];
    const wx = io[0x4b];
    const winEnabled = bgEnabled && (lcdc & 0x20) !== 0 && y >= wy && wx <= 166;
    const winStartX = Math.max(0, wx - 7);

    let bgp = io[0x47] & 0xff;
    const bgShade = [bgp & 3, (bgp >> 2) & 3, (bgp >> 4) & 3, (bgp >> 6) & 3];

    if (cgb && this.palDirty) this.rebuildPaletteCache();

    const vram = this.bus.vram;
    const vram1 = vram; // second bank offset 0x2000
    let usedWindow = false;

    for (let x = 0; x < SCREEN_W; x++) {
      let colorIndex = 0;
      if (bgEnabled) {
        const useWindow = winEnabled && x >= winStartX;
        let mapBase;
        let mx, my;
        if (useWindow) {
          usedWindow = true;
          mapBase = (lcdc & 0x40) ? 0x1c00 : 0x1800;
          mx = x - winStartX;
          my = this.windowLine;
        } else {
          mapBase = (lcdc & 0x08) ? 0x1c00 : 0x1800;
          mx = (x + scx) & 0xff;
          my = (y + scy) & 0xff;
        }
        const mapAddr = mapBase + (my >> 3) * 32 + (mx >> 3);
        const tileIdx = vram[mapAddr];
        let pal = 0;
        let bank = 0;
        let xflip = 0;
        let yflip = 0;
        if (cgb) {
          const attr = vram[0x2000 + mapAddr];
          pal = attr & 0x07;
          bank = (attr >> 3) & 1;
          xflip = (attr >> 5) & 1;
          yflip = (attr >> 6) & 1;
        }
        const rowInTile = ((my & 7) ^ (yflip ? 7 : 0));
        const colInTile = ((mx & 7) ^ (xflip ? 7 : 0));
        // LCDC bit 4 selects unsigned tile indices based at 0x8000 (VRAM offset 0)
        // or signed indices based at 0x9000 (VRAM offset 0x1000).
        const unsignedTiles = (lcdc & 0x10) !== 0;
        const tileAddr = unsignedTiles
          ? tileIdx * 16
          : 0x1000 + ((tileIdx << 24) >> 24) * 16;
        const lo = vram[bank * 0x2000 + tileAddr + rowInTile * 2];
        const hi = vram[bank * 0x2000 + tileAddr + rowInTile * 2 + 1];
        const bit = 7 - colInTile;
        colorIndex = (((hi >> bit) & 1) << 1) | ((lo >> bit) & 1);
        if (cgb) {
          fb[row + x] = this.bgPalCache[pal * 4 + colorIndex];
        } else {
          fb[row + x] = this.dmgShadeU32[bgShade[colorIndex]];
        }
        this.bgColorIndices[x] = colorIndex;
        if (cgb) this.bgPriority[x] = (vram[0x2000 + mapAddr] >> 7) & 1;
      } else {
        fb[row + x] = cgb ? this.bgPalCache[0] : this.dmgShadeU32[0];
        this.bgColorIndices[x] = 0;
      }
    }

    if (usedWindow) this.windowLine++;

    // --- sprites ---
    if (lcdc & 0x02) {
      this.renderSprites(y, lcdc, cgb);
    }
  }

  renderSprites(y, lcdc, cgb) {
    const io = this.bus.io;
    const oam = this.bus.oam;
    const fb = this.framebuffer;
    const row = y * SCREEN_W;
    const tall = (lcdc & 0x04) !== 0;
    const height = tall ? 16 : 8;
    // On CGB, LCDC bit 0 is the BG/WIN master priority: when clear, objects are
    // always drawn on top regardless of the OBJ/BG priority bits.
    const masterPriority = cgb ? (lcdc & 0x01) !== 0 : true;
    const objPriorityDmg = cgb ? (this.bus.io[0x6c] & 1) === 1 : true;
    const obp0 = io[0x48] & 0xff;
    const obp1 = io[0x49] & 0xff;
    const shades0 = [obp0 & 3, (obp0 >> 2) & 3, (obp0 >> 4) & 3, (obp0 >> 6) & 3];
    const shades1 = [obp1 & 3, (obp1 >> 2) & 3, (obp1 >> 4) & 3, (obp1 >> 6) & 3];

    this.spriteMask.fill(0);

    // Collect up to 10 sprites on this line.
    const selected = [];
    for (let i = 0; i < 40 && selected.length < 10; i++) {
      const sy = oam[i * 4] - 16;
      if (y < sy || y >= sy + height) continue;
      selected.push(i);
    }
    if (selected.length === 0) return;

    // Priority: DMG uses (x, OAM index); CGB uses OAM index unless OPRI selects the
    // DMG-style ordering.
    if (objPriorityDmg) selected.sort((a, b) => (oam[a * 4 + 1] - oam[b * 4 + 1]) || (a - b));

    for (const i of selected) {
      const sy = oam[i * 4] - 16;
      const sx = oam[i * 4 + 1] - 8;
      const tile = oam[i * 4 + 2];
      const flags = oam[i * 4 + 3];
      const xflip = flags & 0x20;
      const yflip = flags & 0x40;
      const behind = flags & 0x80;
      let pal = cgb ? (flags & 0x07) : ((flags & 0x10) ? 1 : 0);

      let rowInTile = y - sy;
      if (yflip) rowInTile = height - 1 - rowInTile;
      let tileIndex = tile;
      if (tall) tileIndex &= 0xfe;
      if (rowInTile >= 8) tileIndex |= 0x01;
      const tileRow = rowInTile & 7;

      const vram = this.bus.vram;
      // On CGB, OAM attribute bit 3 selects the VRAM bank holding the OBJ tile.
      const bank = cgb ? (((flags >> 3) & 1) * 0x2000) : 0;
      const tileAddr = bank + tileIndex * 16 + tileRow * 2;
      const lo = vram[tileAddr];
      const hi = vram[tileAddr + 1];

      for (let col = 0; col < 8; col++) {
        const x = sx + col;
        if (x < 0 || x >= SCREEN_W) continue;
        if (this.spriteMask[x]) continue; // a higher priority sprite already drew here
        const bit = xflip ? col : 7 - col;
        const colorIndex = (((hi >> bit) & 1) << 1) | ((lo >> bit) & 1);
        if (colorIndex === 0) continue;
        const bgIdx = this.bgColorIndices[x];
        const bgPriorityAttr = cgb && this.bgPriority ? this.bgPriority[x] : 0;
        if (bgIdx !== 0) {
          if (!cgb) {
            if (behind) continue;
          } else if (masterPriority && (behind || bgPriorityAttr)) {
            continue;
          }
        }
        if (cgb) {
          fb[row + x] = this.objPalCache[pal * 4 + colorIndex];
        } else {
          const shade = (pal === 1 ? shades1 : shades0)[colorIndex];
          fb[row + x] = this.dmgShadeU32[shade];
        }
        this.spriteMask[x] = 1;
      }
    }
  }

  saveState() {
    return {
      line: this.line,
      dot: this.dot,
      mode: this.mode,
      windowLine: this.windowLine,
      bgPal: Array.from(this.bgPal),
      objPal: Array.from(this.objPal),
      framebuffer: Array.from(this.framebuffer),
    };
  }

  loadState(s) {
    if (!s) return;
    this.line = s.line ?? 0;
    this.dot = s.dot ?? 0;
    this.mode = s.mode ?? 0;
    this.windowLine = s.windowLine ?? 0;
    if (s.bgPal) this.bgPal.set(s.bgPal);
    if (s.objPal) this.objPal.set(s.objPal);
    if (s.framebuffer) this.framebuffer.set(s.framebuffer);
    this.palDirty = true;
  }
}

function rgb555ToU32(lo, hi) {
  const c = ((hi & 0x7f) << 8) | lo;
  const r = (c & 0x1f) << 3;
  const g = ((c >> 5) & 0x1f) << 3;
  const b = ((c >> 10) & 0x1f) << 3;
  return rgbToU32((r | (r >> 5)) & 0xff, (g | (g >> 5)) & 0xff, (b | (b >> 5)) & 0xff);
}

export { SCREEN_W, SCREEN_H, rgbToU32 };