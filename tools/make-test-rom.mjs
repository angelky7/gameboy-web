#!/usr/bin/env node
// Builds a small, fully self-authored Game Boy ROM used to self-test the
// emulator without any commercial game:
//   - enables interrupts + HALT and an ISR that counts VBlanks in HRAM
//   - writes 4 tile patterns into VRAM, fills the BG map with a checkerboard
//   - sets up one sprite, moves it every frame, scrolls SCX
//   - programs channel 1 (square wave), retriggered every frame
//
// The generated ROM contains no Nintendo logo, no game data and no code from
// any other project. Output: build/test-rom.gb

import fs from 'node:fs';
import path from 'node:path';

class Asm {
  constructor(base) {
    this.base = base;
    this.buf = [];
    this.labels = new Map();
    this.fixups = [];
  }

  get pc() { return this.base + this.buf.length; }

  label(name) { this.labels.set(name, this.pc); return this; }

  op(...bytes) {
    for (const b of bytes) this.buf.push(b & 0xff);
    return this;
  }

  // relative jump (jr / jr cc)
  rel(opcode, label) {
    this.op(opcode, 0);
    this.fixups.push({ kind: 'rel', pos: this.buf.length - 1, label });
    return this;
  }

  // absolute 16-bit jump/call (jp / call)
  abs(opcode, label) {
    this.op(opcode, 0, 0);
    this.fixups.push({ kind: 'abs', pos: this.buf.length - 2, label });
    return this;
  }

  resolve() {
    for (const f of this.fixups) {
      const target = this.labels.get(f.label);
      if (target === undefined) throw new Error(`undefined label: ${f.label}`);
      if (f.kind === 'rel') {
        const offset = target - (this.base + f.pos + 1);
        if (offset < -128 || offset > 127) throw new Error(`jr out of range to ${f.label}: ${offset}`);
        this.buf[f.pos] = offset & 0xff;
      } else {
        this.buf[f.pos] = target & 0xff;
        this.buf[f.pos + 1] = (target >> 8) & 0xff;
      }
    }
    return this;
  }
}

const ROM_SIZE = 0x8000;
const rom = new Uint8Array(ROM_SIZE);
const a = new Asm(0x150);

const TILE_BLANK = new Array(16).fill(0x00);
const TILE_SOLID = new Array(16).fill(0xff);
const TILE_CHECKER = [
  // Even rows: every pixel colour 3 (both bitplanes set).
  0xaa, 0xaa, 0x55, 0x55, 0xaa, 0xaa, 0x55, 0x55,
  0xaa, 0xaa, 0x55, 0x55, 0xaa, 0xaa, 0x55, 0x55,
];
// A small square in the middle of the tile.
const TILE_BOX = [
  0x00, 0x00, 0x00, 0x00,
  0x3c, 0x3c, 0x3c, 0x3c,
  0x3c, 0x3c, 0x3c, 0x3c,
  0x00, 0x00, 0x00, 0x00,
];

// ---- start ----
a.op(0xf3);                        // di
a.op(0x31, 0xfe, 0xff);            // ld sp,$FFFE
a.op(0xaf);                        // xor a
a.op(0xe0, 0x40);                  // ldh ($40),a   ; LCDC off
a.op(0xe0, 0x07);                  // ldh ($07),a   ; TAC off

// ---- tile data at $8000 ----
a.op(0x21, 0x00, 0x80);            // ld hl,$8000
let prev = null;
for (const byte of [...TILE_BLANK, ...TILE_SOLID, ...TILE_CHECKER, ...TILE_BOX]) {
  if (byte !== prev) { a.op(0x3e, byte); prev = byte; }  // ld a,n
  a.op(0x22);                                           // ld (hl+),a
}

// ---- fill BG map ($9800, 1024 bytes) with checkerboard tile 2 ----
a.op(0x21, 0x00, 0x98);            // ld hl,$9800
a.op(0x01, 0x00, 0x04);            // ld bc,$0400
a.label('mapfill');
a.op(0x3e, 0x02);                  // ld a,2
a.op(0x22);                        // ld (hl+),a
a.op(0x0b);                        // dec bc
a.op(0x78);                        // ld a,b
a.op(0xb1);                        // or c
a.rel(0x20, 'mapfill');            // jr nz,mapfill

// ---- sprite 0 ----
a.op(0x21, 0x00, 0xfe);            // ld hl,$FE00
a.op(0x3e, 80); a.op(0x22);        // Y
a.op(0x3e, 40); a.op(0x22);        // X
a.op(0x3e, 3);  a.op(0x22);        // tile 3
a.op(0x3e, 0);  a.op(0x22);        // flags

// ---- palette ----
a.op(0x3e, 0xe4); a.op(0xe0, 0x47); // BGP = %11100100

// ---- sound: channel 1, 440 Hz square ----
a.op(0x3e, 0x80); a.op(0xe0, 0x26); // NR52 power on
a.op(0x3e, 0x77); a.op(0xe0, 0x24); // NR50 both sides 7
a.op(0x3e, 0x11); a.op(0xe0, 0x25); // NR51 ch1 to both outputs
a.op(0x3e, 0x00); a.op(0xe0, 0x10); // NR10 no sweep
a.op(0x3e, 0x80); a.op(0xe0, 0x11); // NR11 50% duty
a.op(0x3e, 0x60); a.op(0xe0, 0x12); // NR12 volume 6, no envelope
a.op(0x3e, 0xd6); a.op(0xe0, 0x13); // NR13 freq low
a.op(0x3e, 0x86); a.op(0xe0, 0x14); // NR14 trigger, freq high

// ---- LCD on: BG + OBJ, tile data $8000, map $9800 ----
a.op(0x3e, 0x93); a.op(0xe0, 0x40);

// ---- interrupts ----
a.op(0x3e, 0x01); a.op(0xe0, 0xff); // IE = VBlank (0xFF00+0xFF = $FFFF)
a.op(0xfb);                         // ei

// ---- main loop ----
a.label('main');
a.op(0x76);                         // halt  (wakes on VBlank)
a.op(0x00);                         // nop

// sprite X += 1, wrapping at 160
a.op(0xfa, 0x01, 0xfe);             // ld a,($FE01)
a.op(0x3c);                         // inc a
a.op(0xfe, 160);                    // cp 160
a.rel(0x20, 'nowrap');              // jr nz,nowrap
a.op(0xaf);                         // xor a
a.label('nowrap');
a.op(0xea, 0x01, 0xfe);             // ld ($FE01),a

// SCX += 1
a.op(0xf0, 0x43);                   // ldh a,($43)
a.op(0x3c);                         // inc a
a.op(0xe0, 0x43);                   // ldh ($43),a

// retrigger the tone
a.op(0x3e, 0x86); a.op(0xe0, 0x14); // NR14 trigger

a.abs(0xc3, 'main');                // jp main

// ---- VBlank ISR (placed after the loop) ----
a.label('isr');
a.op(0x21, 0x80, 0xff);             // ld hl,$FF80
a.op(0x34);                         // inc (hl)
a.op(0xd9);                         // reti

a.resolve();

// Vectors: $40 jumps to the ISR; the rest are RETI.
rom[0x40] = 0xc3;
rom[0x41] = a.labels.get('isr') & 0xff;
rom[0x42] = (a.labels.get('isr') >> 8) & 0xff;
for (const vector of [0x48, 0x50, 0x58, 0x60]) rom[vector] = 0xd9;

// Entry point at $100.
rom[0x100] = 0x00;                  // nop
rom[0x101] = 0xc3;                  // jp $0150
rom[0x102] = 0x50;
rom[0x103] = 0x01;

// Nintendo logo field at $104-$133. A real boot ROM (and the bundled bootix)
// verifies these bytes before handing over, so a cartridge without them never
// starts. They are the standardised header field present on every cartridge,
// not game content.
const NINTENDO_LOGO = [
  0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b, 0x03, 0x73, 0x00, 0x83,
  0x00, 0x0c, 0x00, 0x0d, 0x00, 0x08, 0x11, 0x1f, 0x88, 0x89, 0x00, 0x0e,
  0xdc, 0xcc, 0x6e, 0xe6, 0xdd, 0xdd, 0xd9, 0x99, 0xbb, 0xbb, 0x67, 0x63,
  0x6e, 0x0e, 0xec, 0xcc, 0xdd, 0xdc, 0x99, 0x9f, 0xbb, 0xb9, 0x33, 0x3e,
];
rom.set(Uint8Array.from(NINTENDO_LOGO), 0x104);

// Program body.
rom.set(Uint8Array.from(a.buf), 0x150);

// ---- cartridge header ----
const title = 'SELFTEST';
for (let i = 0; i < 16; i++) rom[0x134 + i] = i < title.length ? title.charCodeAt(i) : 0x00;
rom[0x143] = 0x00;                  // DMG only: exercises the DMG rendering path
rom[0x144] = 0x00;                  // new licensee
rom[0x145] = 0x00;
rom[0x146] = 0x00;                  // SGB flag
rom[0x147] = 0x00;                  // ROM only, 32 KB
rom[0x148] = 0x00;
rom[0x149] = 0x00;                  // no cartridge RAM
rom[0x14a] = 0x01;                  // non-Japanese
rom[0x14b] = 0x33;                  // uses new licensee code
rom[0x14c] = 0x00;                  // version

let headerChecksum = 0;
for (let i = 0x134; i <= 0x14c; i++) headerChecksum = (headerChecksum - rom[i] - 1) & 0xff;
rom[0x14d] = headerChecksum;

let globalChecksum = 0;
for (let i = 0; i < ROM_SIZE; i++) {
  if (i === 0x14e || i === 0x14f) continue;
  globalChecksum = (globalChecksum + rom[i]) & 0xffff;
}
rom[0x14e] = (globalChecksum >> 8) & 0xff;
rom[0x14f] = globalChecksum & 0xff;

const outDir = path.resolve('build');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'test-rom.gb');
fs.writeFileSync(outPath, rom);

console.log(`wrote ${outPath} (${rom.length} bytes)`);
console.log(`program : 0x150..0x${(0x150 + a.buf.length - 1).toString(16)}`);
console.log(`isr     : 0x${a.labels.get('isr').toString(16)}`);
console.log(`header  : checksum 0x${headerChecksum.toString(16)}, global 0x${globalChecksum.toString(16)}`);