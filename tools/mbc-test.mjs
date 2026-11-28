#!/usr/bin/env node
// Unit tests for the cartridge mappers (MBC1 / MBC2 / MBC3 / MBC5 + RTC).
// These build synthetic cartridges in memory; no ROM data is involved.
//
//   node tools/mbc-test.mjs

import { Cart } from '../src/gb/cart.js';

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
}

const BANK = 0x4000;

// Build a synthetic cartridge whose ROM banks each carry a marker byte.
function makeRom({ banks, type, ramSizeCode = 0x00, title = 'MBCTEST' }) {
  const rom = new Uint8Array(banks * BANK);
  for (let b = 0; b < banks; b++) {
    rom[b * BANK] = b & 0xff;
    rom[b * BANK + 0x3fff] = (b >> 8) & 0xff;
  }
  for (let i = 0; i < 16; i++) rom[0x134 + i] = i < title.length ? title.charCodeAt(i) : 0;
  rom[0x143] = 0x00;
  rom[0x147] = type;
  rom[0x148] = Math.max(0, Math.log2(banks) - 1); // 2 banks -> 0, 4 -> 1, ...
  rom[0x149] = ramSizeCode;
  let sum = 0;
  for (let i = 0x134; i <= 0x14c; i++) sum = (sum - rom[i] - 1) & 0xff;
  rom[0x14d] = sum;
  return rom;
}

// ---- MBC1 ----
{
  const cart = new Cart(makeRom({ banks: 64, type: 0x03, ramSizeCode: 0x03 }));
  check('MBC1 识别', cart.mbc === 'mbc1' && cart.hasBattery);
  check('MBC1 bank 0 固定在 0x0000', cart.read(0x0000) === 0);
  cart.write(0x2000, 5);
  check('MBC1 切换低 bank', cart.read(0x4000) === 5, `got ${cart.read(0x4000)}`);
  cart.write(0x2000, 0);
  check('MBC1 bank 0 被修正为 1', cart.read(0x4000) === 1, `got ${cart.read(0x4000)}`);
  cart.write(0x2000, 0x00);
  cart.write(0x4000, 0x01);        // upper bits = 1
  cart.write(0x6000, 1);           // advanced banking mode
  check('MBC1 mode 1：0x0000 区切到高 bank', cart.read(0x0000) === 0x20, `got ${cart.read(0x0000)}`);
  check('MBC1 mode 1：0x4000 区只用低 5 位', cart.read(0x4000) === 1, `got ${cart.read(0x4000)}`);
  cart.write(0x6000, 0);
  check('MBC1 mode 0：0x0000 固定 bank 0', cart.read(0x0000) === 0, `got ${cart.read(0x0000)}`);
  // RAM banking
  cart.write(0x0000, 0x0a);
  cart.write(0x6000, 1);
  cart.write(0x4000, 0);
  cart.write(0xa000, 0x11);
  cart.write(0x4000, 1);
  cart.write(0xa000, 0x22);
  cart.write(0x4000, 0);
  check('MBC1 RAM 分 bank', cart.read(0xa000) === 0x11, `got 0x${cart.read(0xa000).toString(16)}`);
  cart.write(0x4000, 1);
  check('MBC1 RAM bank 1 独立', cart.read(0xa000) === 0x22, `got 0x${cart.read(0xa000).toString(16)}`);
  cart.write(0x0000, 0x00);
  check('MBC1 RAM 关闭时读到 0xFF', cart.read(0xa000) === 0xff);
}

// ---- MBC2 ----
{
  const cart = new Cart(makeRom({ banks: 8, type: 0x06 }));
  check('MBC2 识别', cart.mbc === 'mbc2' && cart.ramSize === 512);
  cart.write(0x0000, 0x0a);        // bit 8 clear -> RAM enable
  cart.write(0xa000, 0x0f);
  check('MBC2 4 位 RAM 读回高半字节为 0xF0', cart.read(0xa000) === 0xff, `got 0x${cart.read(0xa000).toString(16)}`);
  cart.write(0xa000, 0x03);
  check('MBC2 4 位 RAM 屏蔽高 4 位', cart.read(0xa000) === 0xf3, `got 0x${cart.read(0xa000).toString(16)}`);
  cart.write(0x2100, 3);           // bit 8 set -> ROM bank
  check('MBC2 切换 ROM bank', cart.read(0x4000) === 3, `got ${cart.read(0x4000)}`);
}

// ---- MBC3 + RTC ----
{
  const cart = new Cart(makeRom({ banks: 16, type: 0x10, ramSizeCode: 0x02 }));
  cart.write(0x0000, 0x0a);
  cart.write(0x2000, 7);
  check('MBC3 切换 ROM bank', cart.read(0x4000) === 7, `got ${cart.read(0x4000)}`);
  cart.write(0x4000, 0x08);        // RTC seconds register
  cart.write(0xa000, 42);
  cart.write(0x6000, 0x00);        // latch
  cart.write(0x6000, 0x01);
  check('MBC3 RTC 秒可写可锁存', cart.read(0xa000) === 42, `got ${cart.read(0xa000)}`);
  cart.write(0x4000, 0x0c);        // day high / halt / carry
  cart.write(0xa000, 0x41);        // halt=1, day high bit=1
  cart.write(0x6000, 0x00);
  cart.write(0x6000, 0x01);
  const dayHigh = cart.read(0xa000);
  check('MBC3 RTC 第 9 位与 halt 标志', (dayHigh & 0x01) === 1 && (dayHigh & 0x40) === 0x40, `got 0x${dayHigh.toString(16)}`);
  cart.write(0x4000, 0x01);        // back to RAM bank 1
  cart.write(0xa000, 0x55);
  check('MBC3 RAM bank 切换', cart.read(0xa000) === 0x55);
}

// ---- MBC5 ----
{
  const cart = new Cart(makeRom({ banks: 64, type: 0x1b, ramSizeCode: 0x02 }));
  check('MBC5 识别', cart.mbc === 'mbc5');
  cart.write(0x0000, 0x0a);
  cart.write(0x2000, 0x23);
  cart.write(0x3000, 1);           // 9th bit
  check('MBC5 9 位 ROM bank', cart.read(0x4000) === 0x23, `got ${cart.read(0x4000)}`);
  cart.write(0x2000, 0x00);
  cart.write(0x3000, 0x00);
  check('MBC5 允许 0x4000 区映射 bank 0', cart.read(0x4000) === 0, `got ${cart.read(0x4000)}`);
  cart.write(0x2000, 0x3f);
  check('MBC5 bank 63', cart.read(0x4000) === 63, `got ${cart.read(0x4000)}`);
  cart.write(0x2000, 100);         // out of range for 64 banks: wraps
  check('MBC5 bank 取模不越界', cart.read(0x4000) === (100 % 64), `got ${cart.read(0x4000)}`);
  cart.write(0x4000, 1);
  cart.write(0xa000, 0xab);
  check('MBC5 RAM bank 1', cart.read(0xa000) === 0xab);
}

// ---- ROM only ----
{
  const cart = new Cart(makeRom({ banks: 2, type: 0x00 }));
  check('ROM only 读取 bank 0', cart.read(0x0000) === 0);
  check('ROM only 0x4000 映射 bank 1', cart.read(0x4000) === 1, `got ${cart.read(0x4000)}`);
  check('ROM only 无 RAM', cart.read(0xa000) === 0xff);
}

let failed = 0;
for (const c of checks) {
  if (!c.ok) failed++;
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
}
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exitCode = failed === 0 ? 0 : 1;