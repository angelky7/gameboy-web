#!/usr/bin/env node
// Hardware model tests: boot register/IO state per model, CGB gating, and
// auto-resolution against cartridge headers.
//
//   node tools/model-test.mjs

import { GameBoy } from '../src/gb/gb.js';
import { MODEL_ORDER, MODEL_INFO, modelLabel, modelShort, resolveModel, bootRomSizeFor } from '../src/gb/models.js';

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
}

// 32 KB cartridge with a chosen CGB flag (0x00 mono, 0x80 compatible, 0xC0 only).
function makeRom(cgbFlag = 0x00) {
  const rom = new Uint8Array(0x8000);
  const title = 'MODELTEST';
  for (let i = 0; i < 16; i++) rom[0x134 + i] = i < title.length ? title.charCodeAt(i) : 0;
  rom[0x143] = cgbFlag;
  rom[0x147] = 0x00;
  rom[0x148] = 0x00;
  rom[0x149] = 0x00;
  let sum = 0;
  for (let i = 0x134; i <= 0x14c; i++) sum = (sum - rom[i] - 1) & 0xff;
  rom[0x14d] = sum;
  return rom;
}

function build(model, cgbFlag = 0x00) {
  return new GameBoy(makeRom(cgbFlag), { model });
}

// ---- boot state per model (Pan Docs, PC = 0x0100) ----
const EXPECTED = {
  dmg: { a: 0x01, f: 0xb0, b: 0x00, c: 0x13, d: 0x00, e: 0xd8, h: 0x01, l: 0x4d },
  mgb: { a: 0xff, f: 0xb0, b: 0x00, c: 0x13, d: 0x00, e: 0xd8, h: 0x01, l: 0x4d },
  sgb: { a: 0x01, f: 0x00, b: 0x00, c: 0x14, d: 0x00, e: 0x00, h: 0xc0, l: 0x60 },
  cgb: { a: 0x11, f: 0x80, b: 0x00, c: 0x00, d: 0xff, e: 0x56, h: 0x00, l: 0x0d },
  agb: { a: 0x11, f: 0x00, b: 0x01, c: 0x00, d: 0xff, e: 0x56, h: 0x00, l: 0x0d },
};

for (const model of MODEL_ORDER.filter((m) => m !== 'auto')) {
  const gb = build(model);
  const want = EXPECTED[model];
  const regs = ['a', 'f', 'b', 'c', 'd', 'e', 'h', 'l'];
  const got = Object.fromEntries(regs.map((r) => [r, gb.cpu[r]]));
  const ok = regs.every((r) => got[r] === want[r]);
  check(`${model} 上电寄存器`, ok, ok ? '' : JSON.stringify(got));

  const colour = model === 'cgb' || model === 'agb';
  check(`${model} 彩色模式`, gb.bus.cgbMode === colour);
  check(`${model} SC/DMA/JOYP`,
    gb.bus.io[0x02] === (colour ? 0x7f : 0x7e)
    && gb.bus.io[0x46] === (colour ? 0x00 : 0xff)
    && gb.bus.io[0x00] === (colour || model === 'sgb' ? 0xc7 : 0xcf),
    `SC=${gb.bus.io[0x02].toString(16)} DMA=${gb.bus.io[0x46].toString(16)} JOYP=${gb.bus.io[0x00].toString(16)}`);
}

// ---- CGB rendering only for CGB-aware carts on colour hardware ----
check('CGB 兼容卡 + CGB 型号 → 彩色渲染', build('cgb', 0x80).bus.ppu.cgbRendering === true);
check('CGB 兼容卡 + DMG 型号 → 单色渲染', build('dmg', 0x80).bus.ppu.cgbRendering === false);
check('单色卡 + CGB 型号 → 单色渲染', build('cgb', 0x00).bus.ppu.cgbRendering === false);

// ---- cartridge headers ----
check('CGB 专用标记', build('cgb', 0xc0).cart.cgbOnly === true);
check('CGB 兼容标记', build('cgb', 0x80).cart.isCgb === true && build('cgb', 0x80).cart.cgbOnly === false);

// ---- auto resolution ----
const resolved = (flag) => resolveModel('auto', { isCgb: (flag & 0x80) !== 0, cgbOnly: (flag & 0xc0) === 0xc0 });
check('auto + 单色卡 → DMG', resolved(0x00).key === 'dmg');
check('auto + CGB 兼容卡 → CGB', resolved(0x80).key === 'cgb');
check('auto + CGB 专用卡 → CGB', resolved(0xc0).key === 'cgb');
check('非 auto 保持不变', resolveModel('mgb', { isCgb: true }).key === 'mgb');

// ---- labels ----
check('型号标签', modelLabel('sgb').includes('Super Game Boy') && modelShort('cgb') === 'CGB');
check('全部型号有标签', MODEL_ORDER.every((key) => MODEL_INFO[key] && MODEL_INFO[key].label));

// ---- expected boot ROM size per model ----
// A DMG/MGB console takes a 256-byte boot ROM; colour hardware (CGB/AGB) needs
// the 2304-byte one. Mixing them leaves the colour registers unset.
check('DMG 需要 256 字节 boot ROM', bootRomSizeFor('dmg') === 0x100);
check('MGB 需要 256 字节 boot ROM', bootRomSizeFor('mgb') === 0x100);
check('SGB 需要 256 字节 boot ROM', bootRomSizeFor('sgb') === 0x100);
check('CGB 需要 2304 字节 boot ROM', bootRomSizeFor('cgb') === 0x900);
check('AGB 需要 2304 字节 boot ROM', bootRomSizeFor('agb') === 0x900);

let failed = 0;
for (const c of checks) {
  if (!c.ok) failed++;
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
}
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exitCode = failed === 0 ? 0 : 1;