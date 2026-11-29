// Sharp SM83 (LR35902) CPU.
// Timing model: every memory access costs one M-cycle (4 T-cycles); instructions
// add explicit internal cycles where the hardware does. Components (timer, PPU,
// APU, DMA) are advanced inside those cycles, so mid-instruction hardware state
// changes are observed by the executing instruction.

export class CPU {
  constructor(bus) {
    this.bus = bus;
    this.mCycles = 0;
    this.reset();
  }

  reset() {
    // Register values the DMG boot ROM leaves behind when it jumps to 0x0100.
    this.a = 0x01;
    this.f = 0xb0;
    this.b = 0x00;
    this.c = 0x13;
    this.d = 0x00;
    this.e = 0xd8;
    this.h = 0x01;
    this.l = 0x4d;
    this.sp = 0xfffe;
    this.pc = 0x0100;
    this.ime = false;
    this.suppressInterrupt = false;
    this.halted = false;
    this.stopped = false;
    this.haltBug = false;
    this.mCycles = 0;
  }

  applyBootState(boot) {
    if (!boot) return;
    this.a = boot.a;
    this.f = boot.f;
    this.b = boot.b;
    this.c = boot.c;
    this.d = boot.d;
    this.e = boot.e;
    this.h = boot.h;
    this.l = boot.l;
    this.sp = 0xfffe;
    this.pc = 0x0100;
  }

  // Power-on state when a real boot ROM will run: everything zeroed, PC at 0.
  resetForBootRom() {
    this.a = 0x00;
    this.f = 0x00;
    this.b = 0x00;
    this.c = 0x00;
    this.d = 0x00;
    this.e = 0x00;
    this.h = 0x00;
    this.l = 0x00;
    this.sp = 0x0000;
    this.pc = 0x0000;
    this.ime = false;
    this.suppressInterrupt = false;
    this.halted = false;
    this.stopped = false;
    this.haltBug = false;
    this.mCycles = 0;
  }

  // --- flags ---
  get zf() { return (this.f & 0x80) !== 0; }
  set zf(v) { this.f = v ? (this.f | 0x80) : (this.f & 0x7f); }
  get nf() { return (this.f & 0x40) !== 0; }
  set nf(v) { this.f = v ? (this.f | 0x40) : (this.f & 0xbf); }
  get hf() { return (this.f & 0x20) !== 0; }
  set hf(v) { this.f = v ? (this.f | 0x20) : (this.f & 0xdf); }
  get cf() { return (this.f & 0x10) !== 0; }
  set cf(v) { this.f = v ? (this.f | 0x10) : (this.f & 0xef); }

  get bc() { return (this.b << 8) | this.c; }
  set bc(v) { this.b = (v >> 8) & 0xff; this.c = v & 0xff; }
  get de() { return (this.d << 8) | this.e; }
  set de(v) { this.d = (v >> 8) & 0xff; this.e = v & 0xff; }
  get hl() { return (this.h << 8) | this.l; }
  set hl(v) { this.h = (v >> 8) & 0xff; this.l = v & 0xff; }

  // --- bus helpers ---
  tick(n) {
    this.bus.step(n);
    this.mCycles += n;
  }

  fetch() {
    const v = this.bus.read(this.pc);
    if (this.haltBug) this.haltBug = false;
    else this.pc = (this.pc + 1) & 0xffff;
    this.tick(1);
    return v;
  }

  fetch16() {
    const lo = this.fetch();
    const hi = this.fetch();
    return lo | (hi << 8);
  }

  rd(addr) {
    const v = this.bus.read(addr & 0xffff);
    this.tick(1);
    return v;
  }

  wr(addr, value) {
    this.bus.write(addr & 0xffff, value & 0xff);
    this.tick(1);
  }

  push16(v) {
    this.bus.write((this.sp - 1) & 0xffff, (v >> 8) & 0xff);
    this.tick(1);
    this.bus.write((this.sp - 2) & 0xffff, v & 0xff);
    this.tick(1);
    this.sp = (this.sp - 2) & 0xffff;
  }

  pop16() {
    const lo = this.bus.read(this.sp);
    this.tick(1);
    const hi = this.bus.read((this.sp + 1) & 0xffff);
    this.tick(1);
    this.sp = (this.sp + 2) & 0xffff;
    return lo | (hi << 8);
  }

  // --- interrupt dispatch ---
  serviceInterrupt(iflag) {
    // Lowest set bit wins.
    let index = 0;
    while ((iflag & (1 << index)) === 0) index++;
    this.ime = false;
    this.bus.io[0x0f] &= ~(1 << index);
    this.tick(2);
    this.push16(this.pc);
    this.pc = 0x0040 + index * 0x08;
    this.tick(1);
  }

  step() {
    const start = this.mCycles;

    if (this.stopped) {
      this.tick(1);
      const joy = this.bus.io[0x0f] & 0x10;
      if (joy || this.bus.joypad.anyPressed()) this.stopped = false;
      return this.mCycles - start;
    }

    if (this.halted) {
      this.tick(1);
      if ((this.bus.ie & this.bus.io[0x0f] & 0x1f) !== 0) this.halted = false;
      return this.mCycles - start;
    }

    if (this.suppressInterrupt) {
      this.suppressInterrupt = false;
    } else if (this.ime) {
      const iflag = this.bus.ie & this.bus.io[0x0f] & 0x1f;
      if (iflag !== 0) {
        this.serviceInterrupt(iflag);
        return this.mCycles - start;
      }
    }

    const op = this.fetch();
    this.execute(op);
    return this.mCycles - start;
  }

  // --- 8-bit ALU ---
  add8(v, carry = 0) {
    const a = this.a;
    const res = a + v + carry;
    this.zf = (res & 0xff) === 0;
    this.nf = false;
    this.hf = ((a & 0x0f) + (v & 0x0f) + carry) > 0x0f;
    this.cf = res > 0xff;
    this.a = res & 0xff;
  }

  sub8(v, carry = 0, store = true) {
    const a = this.a;
    const res = a - v - carry;
    this.zf = (res & 0xff) === 0;
    this.nf = true;
    this.hf = ((a & 0x0f) - (v & 0x0f) - carry) < 0;
    this.cf = res < 0;
    if (store) this.a = res & 0xff;
  }

  and8(v) {
    this.a = this.a & v;
    this.f = 0x20 | (this.a === 0 ? 0x80 : 0);
  }

  xor8(v) {
    this.a = this.a ^ v;
    this.f = this.a === 0 ? 0x80 : 0;
  }

  or8(v) {
    this.a = this.a | v;
    this.f = this.a === 0 ? 0x80 : 0;
  }

  inc8(v) {
    const r = (v + 1) & 0xff;
    this.zf = r === 0;
    this.nf = false;
    this.hf = (v & 0x0f) === 0x0f;
    return r;
  }

  dec8(v) {
    const r = (v - 1) & 0xff;
    this.zf = r === 0;
    this.nf = true;
    this.hf = (v & 0x0f) === 0;
    return r;
  }

  addHL(v) {
    const hl = this.hl;
    const res = hl + v;
    this.nf = false;
    this.hf = ((hl & 0x0fff) + (v & 0x0fff)) > 0x0fff;
    this.cf = res > 0xffff;
    this.hl = res & 0xffff;
  }

  addSP(e) {
    const sp = this.sp;
    const u = e & 0xff;
    const res = (sp + ((e << 24) >> 24)) & 0xffff;
    this.zf = false;
    this.nf = false;
    this.hf = ((sp & 0x0f) + (u & 0x0f)) > 0x0f;
    this.cf = ((sp & 0xff) + u) > 0xff;
    return res;
  }

  daa() {
    let correction = 0;
    let carry = this.cf;
    if (!this.nf) {
      if (this.hf || (this.a & 0x0f) > 0x09) correction |= 0x06;
      if (carry || this.a > 0x99) {
        correction |= 0x60;
        carry = true;
      }
      this.a = (this.a + correction) & 0xff;
    } else {
      if (this.hf) correction |= 0x06;
      if (carry) correction |= 0x60;
      this.a = (this.a - correction) & 0xff;
    }
    this.zf = this.a === 0;
    this.hf = false;
    this.cf = carry;
  }

  // --- register selection used by LD r,r' and the ALU block ---
  regGet(i) {
    switch (i) {
      case 0: return this.b;
      case 1: return this.c;
      case 2: return this.d;
      case 3: return this.e;
      case 4: return this.h;
      case 5: return this.l;
      case 6: return this.rd(this.hl);
      default: return this.a;
    }
  }

  regSet(i, v) {
    switch (i) {
      case 0: this.b = v & 0xff; break;
      case 1: this.c = v & 0xff; break;
      case 2: this.d = v & 0xff; break;
      case 3: this.e = v & 0xff; break;
      case 4: this.h = v & 0xff; break;
      case 5: this.l = v & 0xff; break;
      case 6: this.wr(this.hl, v); break;
      default: this.a = v & 0xff; break;
    }
  }

  cond(code) {
    switch (code) {
      case 0: return !this.zf;
      case 1: return this.zf;
      case 2: return !this.cf;
      case 3: return this.cf;
      default: return false;
    }
  }

  execute(op) {
    // Fast paths for the two large regular blocks.
    if (op >= 0x40 && op <= 0x7f) {
      if (op === 0x76) {
        // HALT
        if (!this.ime && (this.bus.ie & this.bus.io[0x0f] & 0x1f) !== 0) this.haltBug = true;
        else this.halted = true;
        return;
      }
      const dst = (op >> 3) & 0x07;
      const src = op & 0x07;
      this.regSet(dst, this.regGet(src));
      return;
    }
    if (op >= 0x80 && op <= 0xbf) {
      const group = (op >> 3) & 0x07;
      const v = this.regGet(op & 0x07);
      switch (group) {
        case 0: this.add8(v); break;
        case 1: this.add8(v, this.cf ? 1 : 0); break;
        case 2: this.sub8(v); break;
        case 3: this.sub8(v, this.cf ? 1 : 0); break;
        case 4: this.and8(v); break;
        case 5: this.xor8(v); break;
        case 6: this.or8(v); break;
        default: this.sub8(v, 0, false); break;
      }
      return;
    }

    switch (op) {
      case 0x00: break; // NOP

      case 0x01: this.bc = this.fetch16(); break;
      case 0x02: this.wr(this.bc, this.a); break;
      case 0x03: this.tick(1); this.bc = (this.bc + 1) & 0xffff; break;
      case 0x04: this.b = this.inc8(this.b); break;
      case 0x05: this.b = this.dec8(this.b); break;
      case 0x06: this.b = this.fetch(); break;
      case 0x07: {
        const c = (this.a >> 7) & 1;
        this.a = ((this.a << 1) | c) & 0xff;
        this.f = c ? 0x10 : 0;
        break;
      }
      case 0x08: {
        const addr = this.fetch16();
        this.wr(addr, this.sp & 0xff);
        this.wr((addr + 1) & 0xffff, (this.sp >> 8) & 0xff);
        break;
      }
      case 0x09: this.tick(1); this.addHL(this.bc); break;
      case 0x0a: this.a = this.rd(this.bc); break;
      case 0x0b: this.tick(1); this.bc = (this.bc - 1) & 0xffff; break;
      case 0x0c: this.c = this.inc8(this.c); break;
      case 0x0d: this.c = this.dec8(this.c); break;
      case 0x0e: this.c = this.fetch(); break;
      case 0x0f: {
        const c = this.a & 1;
        this.a = ((this.a >> 1) | (c << 7)) & 0xff;
        this.f = c ? 0x10 : 0;
        break;
      }

      case 0x10: {
        // STOP (also used for the CGB speed switch)
        this.fetch();
        if (this.bus.speedSwitchArmed) {
          this.bus.speedSwitchArmed = false;
          this.bus.switchSpeed();
        } else {
          this.stopped = true;
        }
        break;
      }
      case 0x11: this.de = this.fetch16(); break;
      case 0x12: this.wr(this.de, this.a); break;
      case 0x13: this.tick(1); this.de = (this.de + 1) & 0xffff; break;
      case 0x14: this.d = this.inc8(this.d); break;
      case 0x15: this.d = this.dec8(this.d); break;
      case 0x16: this.d = this.fetch(); break;
      case 0x17: {
        const c = (this.a >> 7) & 1;
        this.a = ((this.a << 1) | (this.cf ? 1 : 0)) & 0xff;
        this.f = c ? 0x10 : 0;
        break;
      }
      case 0x18: {
        const off = (this.fetch() << 24) >> 24;
        this.tick(1);
        this.pc = (this.pc + off) & 0xffff;
        break;
      }
      case 0x19: this.tick(1); this.addHL(this.de); break;
      case 0x1a: this.a = this.rd(this.de); break;
      case 0x1b: this.tick(1); this.de = (this.de - 1) & 0xffff; break;
      case 0x1c: this.e = this.inc8(this.e); break;
      case 0x1d: this.e = this.dec8(this.e); break;
      case 0x1e: this.e = this.fetch(); break;
      case 0x1f: {
        const c = this.a & 1;
        this.a = ((this.a >> 1) | (this.cf ? 0x80 : 0)) & 0xff;
        this.f = c ? 0x10 : 0;
        break;
      }

      case 0x20: case 0x28: case 0x30: case 0x38: {
        const cond = this.cond((op >> 3) & 3);
        const off = (this.fetch() << 24) >> 24;
        if (cond) {
          this.tick(1);
          this.pc = (this.pc + off) & 0xffff;
        }
        break;
      }
      case 0x21: this.hl = this.fetch16(); break;
      case 0x22: {
        this.wr(this.hl, this.a);
        this.hl = (this.hl + 1) & 0xffff;
        break;
      }
      case 0x23: this.tick(1); this.hl = (this.hl + 1) & 0xffff; break;
      case 0x24: this.h = this.inc8(this.h); break;
      case 0x25: this.h = this.dec8(this.h); break;
      case 0x26: this.h = this.fetch(); break;
      case 0x27: this.daa(); break;
      case 0x29: this.tick(1); this.addHL(this.hl); break;
      case 0x2a: {
        this.a = this.rd(this.hl);
        this.hl = (this.hl + 1) & 0xffff;
        break;
      }
      case 0x2b: this.tick(1); this.hl = (this.hl - 1) & 0xffff; break;
      case 0x2c: this.l = this.inc8(this.l); break;
      case 0x2d: this.l = this.dec8(this.l); break;
      case 0x2e: this.l = this.fetch(); break;
      case 0x2f: {
        this.a = (~this.a) & 0xff;
        this.nf = true;
        this.hf = true;
        break;
      }

      case 0x31: this.sp = this.fetch16(); break;
      case 0x32: {
        this.wr(this.hl, this.a);
        this.hl = (this.hl - 1) & 0xffff;
        break;
      }
      case 0x33: this.tick(1); this.sp = (this.sp + 1) & 0xffff; break;
      case 0x34: {
        const addr = this.hl;
        const v = this.rd(addr);
        this.wr(addr, this.inc8(v));
        break;
      }
      case 0x35: {
        const addr = this.hl;
        const v = this.rd(addr);
        this.wr(addr, this.dec8(v));
        break;
      }
      case 0x36: {
        const v = this.fetch();
        this.wr(this.hl, v);
        break;
      }
      case 0x37: {
        this.nf = false;
        this.hf = false;
        this.cf = true;
        break;
      }
      case 0x39: this.tick(1); this.addHL(this.sp); break;
      case 0x3a: {
        this.a = this.rd(this.hl);
        this.hl = (this.hl - 1) & 0xffff;
        break;
      }
      case 0x3b: this.tick(1); this.sp = (this.sp - 1) & 0xffff; break;
      case 0x3c: this.a = this.inc8(this.a); break;
      case 0x3d: this.a = this.dec8(this.a); break;
      case 0x3e: this.a = this.fetch(); break;
      case 0x3f: {
        this.nf = false;
        this.hf = false;
        this.cf = !this.cf;
        break;
      }

      case 0xc0: case 0xc8: case 0xd0: case 0xd8: {
        if (this.cond((op >> 3) & 3)) {
          this.tick(1);
          this.pc = this.pop16();
          this.tick(1);
        } else {
          // Not taken is still 8 T-cycles: opcode fetch plus one internal cycle.
          this.tick(1);
        }
        break;
      }
      case 0xc1: this.bc = this.pop16(); break;
      case 0xc2: case 0xca: case 0xd2: case 0xda: {
        const addr = this.fetch16();
        if (this.cond((op >> 3) & 3)) {
          this.tick(1);
          this.pc = addr;
        }
        break;
      }
      case 0xc3: {
        const addr = this.fetch16();
        this.tick(1);
        this.pc = addr;
        break;
      }
      case 0xc4: case 0xcc: case 0xd4: case 0xdc: {
        const addr = this.fetch16();
        if (this.cond((op >> 3) & 3)) {
          this.tick(1);
          this.push16(this.pc);
          this.pc = addr;
        }
        break;
      }
      case 0xc5: this.tick(1); this.push16(this.bc); break;
      case 0xc6: this.add8(this.fetch()); break;
      case 0xc7: case 0xcf: case 0xd7: case 0xdf:
      case 0xe7: case 0xef: case 0xf7: case 0xff: {
        const vec = op & 0x38;
        this.tick(1);
        this.push16(this.pc);
        this.pc = vec;
        break;
      }
      case 0xc9: this.pc = this.pop16(); this.tick(1); break;
      case 0xcb: this.executeCB(); break;
      case 0xcd: {
        const addr = this.fetch16();
        this.tick(1);
        this.push16(this.pc);
        this.pc = addr;
        break;
      }
      case 0xce: this.add8(this.fetch(), this.cf ? 1 : 0); break;

      case 0xd1: this.de = this.pop16(); break;
      case 0xd5: this.tick(1); this.push16(this.de); break;
      case 0xd6: this.sub8(this.fetch()); break;
      case 0xd9: {
        this.pc = this.pop16();
        this.tick(1);
        this.ime = true;
        this.suppressInterrupt = true;
        break;
      }
      case 0xde: this.sub8(this.fetch(), this.cf ? 1 : 0); break;

      case 0xe0: {
        const n = this.fetch();
        this.wr(0xff00 + n, this.a);
        break;
      }
      case 0xe1: this.hl = this.pop16(); break;
      case 0xe2: this.wr(0xff00 + this.c, this.a); break;
      case 0xe5: this.tick(1); this.push16(this.hl); break;
      case 0xe6: this.and8(this.fetch()); break;
      case 0xe8: {
        const e = this.fetch();
        this.tick(2);
        this.sp = this.addSP(e);
        break;
      }
      case 0xe9: this.pc = this.hl; break;
      case 0xea: {
        const addr = this.fetch16();
        this.wr(addr, this.a);
        break;
      }
      case 0xee: this.xor8(this.fetch()); break;

      case 0xf0: {
        const n = this.fetch();
        this.a = this.rd(0xff00 + n);
        break;
      }
      case 0xf1: {
        const v = this.pop16();
        this.a = (v >> 8) & 0xff;
        this.f = v & 0xf0;
        break;
      }
      case 0xf2: this.a = this.rd(0xff00 + this.c); break;
      case 0xf3: this.ime = false; break;
      case 0xf5: this.tick(1); this.push16((this.a << 8) | this.f); break;
      case 0xf6: this.or8(this.fetch()); break;
      case 0xf8: {
        const e = this.fetch();
        this.tick(1);
        const sp = this.sp;
        const u = e & 0xff;
        this.zf = false;
        this.nf = false;
        this.hf = ((sp & 0x0f) + (u & 0x0f)) > 0x0f;
        this.cf = ((sp & 0xff) + u) > 0xff;
        this.hl = (sp + ((e << 24) >> 24)) & 0xffff;
        break;
      }
      case 0xf9: this.tick(1); this.sp = this.hl; break;
      case 0xfa: {
        const addr = this.fetch16();
        this.a = this.rd(addr);
        break;
      }
      case 0xfb: this.ime = true; this.suppressInterrupt = true; break;
      case 0xfe: this.sub8(this.fetch(), 0, false); break;

      default:
        // Illegal opcodes lock up real hardware; treat them as a 1 M-cycle NOP.
        break;
    }
  }

  executeCB() {
    const cb = this.fetch();
    const reg = cb & 0x07;

    if (cb < 0x08) { // RLC
      const v = this.regGet(reg);
      const c = (v >> 7) & 1;
      const r = ((v << 1) | c) & 0xff;
      this.setRotateFlags(r, c);
      this.regSet(reg, r);
    } else if (cb < 0x10) { // RRC
      const v = this.regGet(reg);
      const c = v & 1;
      const r = ((v >> 1) | (c << 7)) & 0xff;
      this.setRotateFlags(r, c);
      this.regSet(reg, r);
    } else if (cb < 0x18) { // RL
      const v = this.regGet(reg);
      const c = (v >> 7) & 1;
      const r = ((v << 1) | (this.cf ? 1 : 0)) & 0xff;
      this.setRotateFlags(r, c);
      this.regSet(reg, r);
    } else if (cb < 0x20) { // RR
      const v = this.regGet(reg);
      const c = v & 1;
      const r = ((v >> 1) | (this.cf ? 0x80 : 0)) & 0xff;
      this.setRotateFlags(r, c);
      this.regSet(reg, r);
    } else if (cb < 0x28) { // SLA
      const v = this.regGet(reg);
      const c = (v >> 7) & 1;
      const r = (v << 1) & 0xff;
      this.setRotateFlags(r, c);
      this.regSet(reg, r);
    } else if (cb < 0x30) { // SRA
      const v = this.regGet(reg);
      const c = v & 1;
      const r = ((v >> 1) | (v & 0x80)) & 0xff;
      this.setRotateFlags(r, c);
      this.regSet(reg, r);
    } else if (cb < 0x38) { // SWAP
      const v = this.regGet(reg);
      const r = ((v & 0x0f) << 4) | (v >> 4);
      this.setRotateFlags(r, 0);
      this.regSet(reg, r);
    } else if (cb < 0x40) { // SRL
      const v = this.regGet(reg);
      const c = v & 1;
      const r = (v >> 1) & 0xff;
      this.setRotateFlags(r, c);
      this.regSet(reg, r);
    } else if (cb < 0x80) { // BIT
      const bit = (cb >> 3) & 0x07;
      const v = this.regGet(reg);
      this.zf = (v & (1 << bit)) === 0;
      this.nf = false;
      this.hf = true;
    } else if (cb < 0xc0) { // RES
      const bit = (cb >> 3) & 0x07;
      this.regSet(reg, this.regGet(reg) & ~(1 << bit));
    } else { // SET
      const bit = (cb >> 3) & 0x07;
      this.regSet(reg, this.regGet(reg) | (1 << bit));
    }
  }

  setRotateFlags(result, carry) {
    this.zf = result === 0;
    this.nf = false;
    this.hf = false;
    this.cf = carry !== 0;
  }

  saveState() {
    return {
      a: this.a, f: this.f, b: this.b, c: this.c, d: this.d, e: this.e,
      h: this.h, l: this.l, sp: this.sp, pc: this.pc,
      ime: this.ime, halted: this.halted, stopped: this.stopped,
      suppressInterrupt: this.suppressInterrupt, haltBug: this.haltBug,
    };
  }

  loadState(s) {
    if (!s) return;
    for (const k of ['a', 'f', 'b', 'c', 'd', 'e', 'h', 'l', 'sp', 'pc']) {
      if (typeof s[k] === 'number') this[k] = s[k];
    }
    this.ime = !!s.ime;
    this.halted = !!s.halted;
    this.stopped = !!s.stopped;
    this.suppressInterrupt = !!s.suppressInterrupt;
    this.haltBug = !!s.haltBug;
  }
}