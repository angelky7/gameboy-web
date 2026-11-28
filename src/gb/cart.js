// Cartridge + MBC (memory bank controller) emulation.
// Supports: ROM only, MBC1, MBC2, MBC3 (+RTC), MBC5.
// No ROM data is shipped with this project; the user always supplies it.

export const CART_TYPE = {
  ROM_ONLY: 0x00,
  MBC1: 0x01,
  MBC1_RAM: 0x02,
  MBC1_RAM_BATTERY: 0x03,
  MBC2: 0x05,
  MBC2_BATTERY: 0x06,
  ROM_RAM: 0x08,
  ROM_RAM_BATTERY: 0x09,
  MBC3_TIMER_BATTERY: 0x0f,
  MBC3_TIMER_RAM_BATTERY: 0x10,
  MBC3: 0x11,
  MBC3_RAM: 0x12,
  MBC3_RAM_BATTERY: 0x13,
  MBC5: 0x19,
  MBC5_RAM: 0x1a,
  MBC5_RAM_BATTERY: 0x1b,
  MBC5_RUMBLE: 0x1c,
  MBC5_RUMBLE_RAM: 0x1d,
  MBC5_RUMBLE_RAM_BATTERY: 0x1e,
};

const ROM_BANKS = {
  0x00: 2, 0x01: 4, 0x02: 8, 0x03: 16, 0x04: 32, 0x05: 64,
  0x06: 128, 0x07: 256, 0x08: 512,
  0x52: 72, 0x53: 80, 0x54: 96,
};

const RAM_SIZES = {
  0x00: 0, 0x01: 2048, 0x02: 8192, 0x03: 32768, 0x04: 131072, 0x05: 65536,
};

function mbcKind(type) {
  if (type === 0x00 || type === 0x08 || type === 0x09) return 'none';
  if (type >= 0x01 && type <= 0x03) return 'mbc1';
  if (type === 0x05 || type === 0x06) return 'mbc2';
  if (type >= 0x0f && type <= 0x13) return 'mbc3';
  if (type >= 0x19 && type <= 0x1e) return 'mbc5';
  // MBC6/MBC7/HuC3/TAMA5/camera: not implemented, fall back to MBC5-like banking
  return 'mbc5';
}

export class Cart {
  constructor(romBytes, options = {}) {
    this.rom = romBytes instanceof Uint8Array ? romBytes : new Uint8Array(romBytes);
    if (this.rom.length < 0x150) throw new Error('ROM is too small to contain a Game Boy header');

    this.type = this.rom[0x147];
    this.mbc = mbcKind(this.type);
    this.hasBattery =
      [0x03, 0x06, 0x09, 0x0f, 0x10, 0x13, 0x1b, 0x1e].includes(this.type);
    this.hasRtc = [0x0f, 0x10].includes(this.type);

    const romBanksFromHeader = ROM_BANKS[this.rom[0x148]] ?? 0;
    const banksFromSize = Math.floor(this.rom.length / 0x4000);
    // Trust the actual file size when the header lies (homebrew often does).
    this.romBankCount = Math.max(1, banksFromSize || romBanksFromHeader || 2);

    let ramSize = RAM_SIZES[this.rom[0x149]] ?? 0;
    if (this.mbc === 'mbc2') ramSize = 512; // MBC2 has 512 x 4bit built-in RAM
    if (ramSize === 0 && (this.type === 0x02 || this.type === 0x03 || this.type === 0x1a)) {
      ramSize = 8192;
    }
    this.ram = new Uint8Array(Math.max(ramSize, 1));
    this.ramSize = ramSize;
    this.ramEnabled = false;

    this.title = this.decodeTitle();
    this.cgbFlag = this.rom[0x143];
    this.isCgb = (this.cgbFlag & 0x80) !== 0;
    this.cgbOnly = (this.cgbFlag & 0xc0) === 0xc0;

    // banking state
    this.romBankLow = 1;
    this.ramBank = 0;
    this.bankMode = 0;

    // MBC3 real time clock (approximate: advanced from host time deltas)
    this.rtc = {
      seconds: 0, minutes: 0, hours: 0, days: 0, halt: 0, carry: 0,
      latched: { seconds: 0, minutes: 0, hours: 0, days: 0, halt: 0, carry: 0 },
      latchPrev: 0, base: Date.now(),
    };
    this.rtcDirty = false;
    this.ramDirty = false;

    // Serialised header health, surfaced by the UI.
    this.header = {
      title: this.title,
      type: this.type,
      expectedHeaderChecksum: this.rom[0x14d],
      actualHeaderChecksum: computeHeaderChecksum(this.rom),
      expectedGlobalChecksum: (this.rom[0x14e] << 8) | this.rom[0x14f],
      hasBattery: this.hasBattery,
    };
  }

  decodeTitle() {
    let s = '';
    for (let i = 0x134; i <= 0x143; i++) {
      const ch = this.rom[i];
      if (ch === 0) break;
      if (ch >= 0x20 && ch < 0x7f) s += String.fromCharCode(ch);
    }
    return s.trim();
  }

  read(addr) {
    if (addr < 0x4000) {
      if (this.mbc === 'mbc1' && this.bankMode === 1) {
        const bank = (this.ramBank << 5) % this.romBankCount;
        return this.rom[bank * 0x4000 + addr];
      }
      return this.rom[addr];
    }
    if (addr < 0x8000) {
      return this.rom[(this.currentRomBank() % this.romBankCount) * 0x4000 + (addr - 0x4000)];
    }
    if (addr >= 0xa000 && addr < 0xc000) {
      if (!this.ramEnabled) return 0xff;
      // MBC3 exposes its RTC registers through the same window, even on
      // cartridges that have no RAM at all.
      if (this.mbc === 'mbc3' && this.ramBank >= 0x08) return this.readRtc(this.ramBank);
      if (this.ramSize === 0) return 0xff;
      if (this.mbc === 'mbc2') {
        const idx = (addr - 0xa000) & 0x1ff;
        return 0xf0 | (this.ram[idx] & 0x0f);
      }
      const idx = (this.ramBank * 0x2000 + (addr - 0xa000)) % (this.ramSize || 1);
      return this.ram[idx];
    }
    return 0xff;
  }

  write(addr, value) {
    const v = value & 0xff;
    if (addr < 0x4000) {
      if (this.mbc === 'mbc2') {
        // MBC2 decodes address bit 8: clear selects RAM enable, set selects ROM bank.
        if ((addr & 0x100) !== 0) this.setRomBank(v & 0x0f, 0x0f);
        else this.ramEnabled = (v & 0x0f) === 0x0a;
        return;
      }
      if (addr < 0x2000) {
        this.ramEnabled = (v & 0x0f) === 0x0a;
        return;
      }
      switch (this.mbc) {
        case 'mbc1':
          this.setRomBank((v & 0x1f) || 1, 0x1f);
          break;
        case 'mbc3':
          this.setRomBank((v & 0x7f) || 1, 0x7f);
          break;
        case 'mbc5':
          // 0x2000-0x2FFF is the low 8 bits, 0x3000-0x3FFF the 9th bit.
          if (addr >= 0x3000) this.romBankHigh = v & 1;
          else this.romBankLow = v;
          break;
        default:
          break;
      }
      return;
    }
    if (addr < 0x6000) {
      switch (this.mbc) {
        case 'mbc1':
          this.ramBank = v & 0x03;
          if (this.bankMode === 1) this.ramBank &= 0x03;
          break;
        case 'mbc3':
          this.ramBank = v & 0x0f;
          break;
        case 'mbc5':
          this.ramBank = v & 0x0f;
          // On MBC5 variants with rumble, bit 3 is the motor and bits 0-2 select RAM.
          if (this.type === 0x1c || this.type === 0x1d || this.type === 0x1e) {
            this.ramBank = v & 0x07;
          }
          break;
        case 'mbc2':
          // MBC2 has no RAM bank register; bit 8 handled above.
          break;
        default:
          break;
      }
      return;
    }
    if (addr < 0x8000) {
      if (this.mbc === 'mbc1') this.bankMode = v & 1;
      else if (this.mbc === 'mbc3') {
        // Latch clock data on a 0 -> 1 transition.
        if (this.rtc.latchPrev === 0 && v === 1) this.latchRtc();
        this.rtc.latchPrev = v;
      }
      return;
    }
    if (addr >= 0xa000 && addr < 0xc000) {
      if (!this.ramEnabled) return;
      if (this.mbc === 'mbc3' && this.ramBank >= 0x08) {
        this.writeRtc(this.ramBank, v);
        return;
      }
      if (this.ramSize === 0) return;
      if (this.mbc === 'mbc2') {
        this.ram[(addr - 0xa000) & 0x1ff] = v & 0x0f;
      } else {
        const idx = (this.ramBank * 0x2000 + (addr - 0xa000)) % (this.ramSize || 1);
        if (this.ram[idx] !== v) this.ramDirty = true;
        this.ram[idx] = v;
      }
    }
  }

  // Low bits of the ROM bank number; `mask` limits the register width.
  setRomBank(value, mask, allowZero = false) {
    if (this.mbc === 'mbc5' && allowZero === 'high') {
      this.romBankHigh = value & 1;
      return;
    }
    if (this.mbc === 'mbc5') {
      this.romBankLow = value;
      return;
    }
    let v = value & mask;
    if (v === 0 && !allowZero) v = 1;
    this.romBankLow = v;
  }

  currentRomBank() {
    if (this.mbc === 'mbc5') {
      return ((this.romBankHigh & 1) << 8) | this.romBankLow;
    }
    if (this.mbc === 'mbc1') {
      const low = this.romBankLow & 0x1f;
      const high = this.bankMode === 0 ? (this.ramBank & 0x03) : 0;
      // Large MBC1 carts (>=1MB) use the high bits differently; keep it simple.
      return ((high << 5) | low) % this.romBankCount || 1;
    }
    return this.romBankLow % this.romBankCount || 1;
  }

  // ---- Real time clock (MBC3) ----
  advanceRtc() {
    if (!this.hasRtc) return;
    const now = Date.now();
    const elapsed = Math.floor((now - this.rtc.base) / 1000);
    if (elapsed <= 0) return;
    this.rtc.base += elapsed * 1000;
    this.addRtcSeconds(elapsed);
    this.rtcDirty = true;
  }

  addRtcSeconds(seconds) {
    if (this.rtc.halt) return;
    const r = this.rtc;
    let s = r.seconds + seconds;
    r.seconds = s % 60;
    let m = r.minutes + Math.floor(s / 60);
    r.minutes = m % 60;
    let h = r.hours + Math.floor(m / 60);
    r.hours = h % 24;
    let d = r.days + Math.floor(h / 24);
    if (d > 0x1ff) r.carry = 1;
    r.days = d & 0x1ff;
  }

  latchRtc() {
    this.advanceRtc();
    const r = this.rtc;
    r.latched = {
      seconds: r.seconds, minutes: r.minutes, hours: r.hours,
      days: r.days, halt: r.halt, carry: r.carry,
    };
  }

  readRtc(reg) {
    this.advanceRtc();
    const l = this.rtc.latched;
    switch (reg) {
      case 0x08: return l.seconds;
      case 0x09: return l.minutes;
      case 0x0a: return l.hours;
      case 0x0b: return l.days & 0xff;
      case 0x0c:
        return ((l.days >> 8) & 1) | (l.halt << 6) | (l.carry << 7);
      default: return 0xff;
    }
  }

  writeRtc(reg, v) {
    this.advanceRtc();
    const r = this.rtc;
    switch (reg) {
      case 0x08: r.seconds = v % 60; break;
      case 0x09: r.minutes = v % 60; break;
      case 0x0a: r.hours = v % 24; break;
      case 0x0b: r.days = (r.days & 0x100) | v; break;
      case 0x0c:
        r.days = (r.days & 0xff) | ((v & 1) << 8);
        r.halt = (v >> 6) & 1;
        r.carry = (v >> 7) & 1;
        break;
      default: return;
    }
    this.rtc.base = Date.now();
    this.rtcDirty = true;
  }

  saveState() {
    return {
      ram: Array.from(this.ram),
      ramBank: this.ramBank,
      romBankLow: this.romBankLow,
      romBankHigh: this.romBankHigh | 0,
      bankMode: this.bankMode,
      ramEnabled: this.ramEnabled,
      rtc: { ...this.rtc, latched: { ...this.rtc.latched } },
    };
  }

  loadState(s) {
    if (!s) return;
    if (s.ram) this.ram.set(s.ram);
    this.ramBank = s.ramBank ?? 0;
    this.romBankLow = s.romBankLow ?? 1;
    this.romBankHigh = s.romBankHigh ?? 0;
    this.bankMode = s.bankMode ?? 0;
    this.ramEnabled = s.ramEnabled ?? false;
    if (s.rtc) this.rtc = { ...s.rtc, latched: { ...(s.rtc.latched || {}) } };
  }
}

export function computeHeaderChecksum(rom) {
  let x = 0;
  for (let i = 0x134; i <= 0x14c; i++) x = (x - rom[i] - 1) & 0xff;
  return x;
}

export function computeGlobalChecksum(rom) {
  let sum = 0;
  for (let i = 0; i < rom.length; i++) {
    if (i === 0x14e || i === 0x14f) continue;
    sum = (sum + rom[i]) & 0xffff;
  }
  return sum;
}