#!/usr/bin/env node
// Real boot ROM conformance: run an actual DMG/CGB boot ROM and check that it
// hands over to the cartridge exactly the way hardware does.
//
// The boot ROM files are NOT part of this repository. Point the script at your
// own legally obtained copies:
//
//   node tools/bootrom-real.mjs --dmg build/bootroms/dmg_boot.bin \
//                               --cgb build/bootroms/cgb_boot.bin
//
// Checks (these are the documented hardware behaviours):
//   DMG: 256 bytes, A=0x01 F=0xB0 B=0x00 C=0x13 D=0x00 E=0xD8 H=0x01 L=0x4D
//   CGB: 2304 bytes, A=0x11, and 0xFF50 written to unmap the boot ROM
//   Both: PC=0x0100 SP=0xFFFE after hand-over, and the logo animation runs.

import fs from 'node:fs';
import { GameBoy } from '../src/gb/gb.js';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const dmgPath = opt('dmg', 'build/bootroms/dmg_boot.bin');
const cgbPath = opt('cgb', 'build/bootroms/cgb_boot.bin');

const checks = [];
const check = (name, ok, detail = '') => checks.push({ name, ok, detail });

// The DMG boot ROM verifies the Nintendo logo bytes at 0x0104-0x0133 before it
// hands over; without them it loops forever. These bytes are the fixed header
// field every cartridge carries (the same data the boot ROM itself draws), and
// they are required for the hand-over to happen at all.
const NINTENDO_LOGO = [
  0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b, 0x03, 0x73, 0x00, 0x83,
  0x00, 0x0c, 0x00, 0x0d, 0x00, 0x08, 0x11, 0x1f, 0x88, 0x89, 0x00, 0x0e,
  0xdc, 0xcc, 0x6e, 0xe6, 0xdd, 0xdd, 0xd9, 0x99, 0xbb, 0xbb, 0x67, 0x63,
  0x6e, 0x0e, 0xec, 0xcc, 0xdd, 0xdc, 0x99, 0x9f, 0xbb, 0xb9, 0x33, 0x3e,
];

function makeRom(cgbFlag = 0x00) {
  const rom = new Uint8Array(0x8000);
  for (let i = 0; i < NINTENDO_LOGO.length; i++) rom[0x104 + i] = NINTENDO_LOGO[i];
  const title = 'BOOTREAL';
  for (let i = 0; i < title.length; i++) rom[0x134 + i] = title.charCodeAt(i);
  rom[0x143] = cgbFlag;
  rom[0x147] = 0x00;
  let sum = 0;
  for (let i = 0x134; i <= 0x14c; i++) sum = (sum - rom[i] - 1) & 0xff;
  rom[0x14d] = sum;
  // Cartridge entry: jump past the header to a small stub that records A in
  // HRAM and then spins. 0x0104-0x0133 must remain the logo bytes.
  rom[0x100] = 0xc3; rom[0x101] = 0x50; rom[0x102] = 0x01; // jp 0x0150
  rom[0x150] = 0xea; rom[0x151] = 0x80; rom[0x152] = 0xff; // ld (0xFF80),a
  rom[0x153] = 0x18; rom[0x154] = 0xfe;                    // jr -2
  return rom;
}

// Run the cartridge stub far enough to store A, then report HRAM.
function runCartridgeEntry(gb, steps = 4) {
  for (let i = 0; i < steps; i++) gb.cpu.step();
  return gb.bus.io[0x80];
}

// Run until the boot ROM unmaps itself (or we give up). The boot ROM waits on
// real hardware events (LCD timing, sound), so this needs a generous budget:
// one 59.7 Hz frame is ~17556 M-cycles and the logo animation takes seconds.
function runBoot(gb, maxInstructions = 40_000_000) {
  let steps = 0;
  let sawLogo = false;
  while (gb.bootRomActive && steps < maxInstructions) {
    gb.cpu.step();
    steps++;
    if (!sawLogo && steps % 20000 === 0) {
      for (let i = 0x8010; i < 0x8100; i++) {
        if (gb.bus.vram[i - 0x8000] !== 0) { sawLogo = true; break; }
      }
    }
  }
  return { steps, sawLogo, active: gb.bootRomActive };
}

if (!fs.existsSync(dmgPath) && !fs.existsSync(cgbPath)) {
  console.error(`no boot ROMs found.\n  DMG: ${dmgPath}\n  CGB: ${cgbPath}`);
  console.error('Provide your own copies with --dmg and --cgb.');
  process.exit(2);
}

// ---------------- DMG ----------------
if (fs.existsSync(dmgPath)) {
  const boot = new Uint8Array(fs.readFileSync(dmgPath));
  check('DMG boot ROM 大小 = 256 字节', boot.length === 0x100, `${boot.length}`);

  const gb = new GameBoy(makeRom(0x00), { model: 'dmg' });
  gb.setBootRom(boot);
  check('DMG 上电 PC = 0x0000', gb.cpu.pc === 0x0000);
  check('DMG 上电 SP = 0x0000', gb.cpu.sp === 0x0000);

  const run = runBoot(gb);
  check('DMG boot ROM 自行卸载（写 0xFF50）', run.active === false, `${run.steps} 条指令`);
  check('DMG 绘制了 logo（VRAM 有数据）', run.sawLogo === true);
  check('DMG 交棒 PC = 0x0100', gb.cpu.pc === 0x0100, `pc=0x${gb.cpu.pc.toString(16)}`);
  check('DMG 交棒 SP = 0xFFFE', gb.cpu.sp === 0xfffe, `sp=0x${gb.cpu.sp.toString(16)}`);

  // Hardware leaves these registers for the cartridge to read.
  check('DMG 交棒 A = 0x01', gb.cpu.a === 0x01, `a=0x${gb.cpu.a.toString(16)}`);
  check('DMG 交棒 F = 0xB0', gb.cpu.f === 0xb0, `f=0x${gb.cpu.f.toString(16)}`);
  check('DMG 交棒 B = 0x00', gb.cpu.b === 0x00);
  check('DMG 交棒 C = 0x13', gb.cpu.c === 0x13, `c=0x${gb.cpu.c.toString(16)}`);
  check('DMG 交棒 D = 0x00', gb.cpu.d === 0x00);
  check('DMG 交棒 E = 0xD8', gb.cpu.e === 0xd8, `e=0x${gb.cpu.e.toString(16)}`);
  check('DMG 交棒 H = 0x01', gb.cpu.h === 0x01, `h=0x${gb.cpu.h.toString(16)}`);
  check('DMG 交棒 L = 0x4D', gb.cpu.l === 0x4d, `l=0x${gb.cpu.l.toString(16)}`);

  // The cartridge must now execute and see A=0x01.
  const stored = runCartridgeEntry(gb);
  check('卡带读到 A = 0x01', stored === 0x01, `0xFF80=0x${stored.toString(16)}`);
}

// ---------------- CGB ----------------
if (fs.existsSync(cgbPath)) {
  const boot = new Uint8Array(fs.readFileSync(cgbPath));
  check('CGB boot ROM 大小 = 2304 字节', boot.length === 0x900, `${boot.length}`);

  const gb = new GameBoy(makeRom(0x80), { model: 'cgb' });
  gb.setBootRom(boot);
  check('CGB 上电 PC = 0x0000', gb.cpu.pc === 0x0000);

  const run = runBoot(gb, 8_000_000);
  check('CGB boot ROM 自行卸载', run.active === false, `${run.steps} 条指令`);
  check('CGB 交棒 PC = 0x0100', gb.cpu.pc === 0x0100, `pc=0x${gb.cpu.pc.toString(16)}`);
  check('CGB 交棒 SP = 0xFFFE', gb.cpu.sp === 0xfffe, `sp=0x${gb.cpu.sp.toString(16)}`);
  check('CGB 交棒 A = 0x11', gb.cpu.a === 0x11, `a=0x${gb.cpu.a.toString(16)}`);

  const stored = runCartridgeEntry(gb);
  check('CGB 卡带读到 A = 0x11', stored === 0x11, `0xFF80=0x${stored.toString(16)}`);
}

let failed = 0;
for (const c of checks) {
  if (!c.ok) failed++;
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
}
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exitCode = failed === 0 ? 0 : 1;