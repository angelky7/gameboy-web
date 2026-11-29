#!/usr/bin/env node
// Boot ROM tests: a supplied boot ROM must actually execute from 0x0000, hand
// over to the cartridge at 0x0100, and stay inert when absent.
//
//   node tools/bootrom-test.mjs

import { GameBoy } from '../src/gb/gb.js';

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
}

// 32 KB cartridge whose entry point records A in HRAM and then spins.
function makeRom() {
  const rom = new Uint8Array(0x8000);
  const title = 'BOOTTEST';
  for (let i = 0; i < title.length; i++) rom[0x134 + i] = title.charCodeAt(i);
  rom[0x147] = 0x00;
  let sum = 0;
  for (let i = 0x134; i <= 0x14c; i++) sum = (sum - rom[i] - 1) & 0xff;
  rom[0x14d] = sum;

  // 0x0100: LD (0xFF80),A  then JR -2 (spin)
  rom[0x100] = 0xea; // ld (a16),a
  rom[0x101] = 0x80;
  rom[0x102] = 0xff;
  rom[0x103] = 0x18; // jr
  rom[0x104] = 0xfe; // -2
  return rom;
}

// Minimal boot ROM: store a marker into HRAM, then — as the real boot ROM does
// at the very end — unmap itself by writing 0xFF50, so PC lands on 0x0100.
function makeBootRom() {
  const boot = new Uint8Array(256);
  // 0x0000: ld a,0x42 ; ld (0xFF80),a
  boot[0] = 0x3e; boot[1] = 0x42;
  boot[2] = 0xea; boot[3] = 0x80; boot[4] = 0xff;
  // 0x00FC: ld a,1 ; ldh (0x50),a   -> 4 bytes, ends exactly at 0x0100
  boot[0xfc] = 0x3e; boot[0xfd] = 0x01;
  boot[0xfe] = 0xe0; boot[0xff] = 0x50;
  return boot;
}

// ---- with a boot ROM ----
{
  const gb = new GameBoy(makeRom(), { model: 'dmg' });
  gb.setBootRom(makeBootRom());
  check('boot ROM 装载后处于激活状态', gb.bootRomActive === true);
  check('CPU 从 0x0000 开始', gb.cpu.pc === 0x0000, `pc=0x${gb.cpu.pc.toString(16)}`);
  check('寄存器已清零（等待 boot ROM 自己设置）',
    gb.cpu.a === 0 && gb.cpu.f === 0 && gb.cpu.sp === 0x0000);

  // Run through the boot ROM: it should write HRAM then unmap itself.
  for (let i = 0; i < 4; i++) gb.cpu.step();
  check('boot ROM 写入 HRAM', gb.bus.io[0x80] === 0x42,
    `0xFF80=0x${gb.bus.io[0x80].toString(16)}`);

  let guard = 0;
  while (gb.bootRomActive && guard < 10000) { gb.cpu.step(); guard++; }
  check('boot ROM 写 0xFF50 后自我禁用', gb.bootRomActive === false);
  check('落点正好是 0x0100', gb.cpu.pc === 0x0100, `pc=0x${gb.cpu.pc.toString(16)}`);

  // Cartridge entry now runs and stores A into HRAM.
  gb.cpu.step();
  check('卡带入口被执行，A 传入 HRAM', gb.bus.io[0x80] === 0x01,
    `0xFF80=0x${gb.bus.io[0x80].toString(16)}`);
}

// ---- without a boot ROM ----
{
  const gb = new GameBoy(makeRom(), { model: 'dmg' });
  check('无 boot ROM 时未激活', gb.bootRomActive === false);
  check('无 boot ROM 时直接停在 0x0100', gb.cpu.pc === 0x0100);
  check('无 boot ROM 时使用 DMG 上电寄存器',
    gb.cpu.a === 0x01 && gb.cpu.f === 0xb0 && gb.cpu.sp === 0xfffe);
}

// ---- boot ROM overlays 0x0000-0x00FF only ----
{
  const gb = new GameBoy(makeRom(), { model: 'dmg' });
  gb.setBootRom(makeBootRom());
  check('0x0000 读自 boot ROM', gb.bus.read(0x0000) === 0x3e, `0x${gb.bus.read(0x0000).toString(16)}`);
  check('0x0100 读自卡带', gb.bus.read(0x0100) === 0xea, `0x${gb.bus.read(0x0100).toString(16)}`);
}

// ---- CGB 2304-byte boot ROM second half ----
{
  const cgbRom = new Uint8Array(0x8000);
  cgbRom[0x143] = 0x80;
  cgbRom[0x147] = 0x00;
  let sum = 0;
  for (let i = 0x134; i <= 0x14c; i++) sum = (sum - cgbRom[i] - 1) & 0xff;
  cgbRom[0x14d] = sum;
  cgbRom[0x100] = 0x18;
  cgbRom[0x101] = 0xfe;

  const boot = new Uint8Array(0x900);
  boot[0x000] = 0x11;
  boot[0x200] = 0x22;
  boot[0x8ff] = 0x33;

  const gb = new GameBoy(cgbRom, { model: 'cgb' });
  gb.setBootRom(boot);
  check('CGB boot ROM 第一段（0x0000）', gb.bus.read(0x0000) === 0x11);
  check('CGB boot ROM 第二段（0x0200）', gb.bus.read(0x0200) === 0x22);
  check('CGB boot ROM 末尾（0x08FF）', gb.bus.read(0x08ff) === 0x33);
  check('CGB boot ROM 不覆盖 0x0900 以后', gb.bus.read(0x900) === 0x00);
}

// ---- clearing the boot ROM ----
{
  const gb = new GameBoy(makeRom(), { model: 'dmg' });
  gb.setBootRom(makeBootRom());
  gb.setBootRom(null);
  check('清除 boot ROM 后回到默认上电状态',
    gb.bootRomActive === false && gb.cpu.pc === 0x0100 && gb.cpu.a === 0x01);
}

let failed = 0;
for (const c of checks) {
  if (!c.ok) failed++;
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
}
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exitCode = failed === 0 ? 0 : 1;