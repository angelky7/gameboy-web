// What happens if a DMG boot ROM is used with a CGB cartridge (and vice versa)?
//
//   node tools/mixed-boot-test.mjs
//
// Needs your own copies at build/bootroms/ (not part of the repo).

import fs from 'node:fs';
import { GameBoy } from '../src/gb/gb.js';

const dmgPath = 'build/bootroms/dmg_boot.bin';
const cgbPath = 'build/bootroms/cgb_boot.bin';
const haveDmg = fs.existsSync(dmgPath);
const haveCgb = fs.existsSync(cgbPath);
if (!haveDmg && !haveCgb) {
  console.error('no boot ROMs found in build/bootroms/');
  process.exit(2);
}
const dmg = haveDmg ? new Uint8Array(fs.readFileSync(dmgPath)) : null;
const cgb = haveCgb ? new Uint8Array(fs.readFileSync(cgbPath)) : null;

// A CGB cartridge (0x80 flag) with the Nintendo logo so a boot ROM accepts it.
const LOGO = [
  0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b, 0x03, 0x73, 0x00, 0x83,
  0x00, 0x0c, 0x00, 0x0d, 0x00, 0x08, 0x11, 0x1f, 0x88, 0x89, 0x00, 0x0e,
  0xdc, 0xcc, 0x6e, 0xe6, 0xdd, 0xdd, 0xd9, 0x99, 0xbb, 0xbb, 0x67, 0x63,
  0x6e, 0x0e, 0xec, 0xcc, 0xdd, 0xdc, 0x99, 0x9f, 0xbb, 0xb9, 0x33, 0x3e,
];

function makeRom(cgbFlag) {
  const rom = new Uint8Array(0x8000);
  for (let i = 0; i < LOGO.length; i++) rom[0x104 + i] = LOGO[i];
  const title = 'MIXBOOT';
  for (let i = 0; i < title.length; i++) rom[0x134 + i] = title.charCodeAt(i);
  rom[0x143] = cgbFlag;
  rom[0x147] = 0x00;
  let sum = 0;
  for (let i = 0x134; i <= 0x14c; i++) sum = (sum - rom[i] - 1) & 0xff;
  rom[0x14d] = sum;
  rom[0x100] = 0xc3; rom[0x101] = 0x50; rom[0x102] = 0x01; // jp 0x0150
  rom[0x150] = 0x18; rom[0x151] = 0xfe;                    // jr -2 (spin)
  return rom;
}

function runScenario(label, model, bootRom, cgbFlag) {
  const gb = new GameBoy(makeRom(cgbFlag), { model, bootRom: bootRom || undefined });
  const cgbMode = gb.bus.cgbMode;
  const bootActiveAtStart = gb.bootRomActive;

  let steps = 0;
  let stalled = false;
  while (gb.bootRomActive && steps < 20_000_000) {
    gb.cpu.step();
    steps++;
  }
  stalled = gb.bootRomActive;

  // Sample the CGB state right after hand-over.
  const pal = [];
  for (let i = 0; i < 4; i++) pal.push(`0x${(gb.bus.bgpPalette ? gb.bus.bgpPalette[i] : 0xff).toString(16)}`);

  return {
    label,
    cgbMode,
    bootRomActive: bootActiveAtStart,
    stalled,
    steps,
    pc: `0x${gb.cpu.pc.toString(16)}`,
    a: `0x${gb.cpu.a.toString(16)}`,
    running: !stalled,
    frames: (() => { for (let i = 0; i < 3; i++) gb.stepFrame(); return gb.frameCount; })(),
  };
}

const rows = [];
if (dmg) {
  rows.push(runScenario('DMG boot ROM + DMG 卡 (对照)', 'dmg', dmg, 0x00));
  rows.push(runScenario('DMG boot ROM + CGB 卡', 'cgb', dmg, 0x80));
}
if (cgb) {
  rows.push(runScenario('CGB boot ROM + CGB 卡 (对照)', 'cgb', cgb, 0x80));
  rows.push(runScenario('CGB boot ROM + DMG 卡', 'dmg', cgb, 0x00));
}
rows.push(runScenario('无 boot ROM + CGB 卡 (对照)', 'cgb', null, 0x80));

for (const r of rows) {
  console.log(
    `${r.label.padEnd(34)} cgbMode=${String(r.cgbMode).padEnd(5)} ` +
    `bootDone=${String(!r.stalled).padEnd(5)} steps=${String(r.steps).padEnd(9)} ` +
    `pc=${r.pc.padEnd(7)} a=${r.a}`,
  );
}