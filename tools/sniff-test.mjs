#!/usr/bin/env node
// Cartridge sniffing tests: real GBA headers must be recognised, GB cartridges
// must not be mistaken for GBA, and garbage stays "unknown".
//
//   node tools/sniff-test.mjs

import { sniffRom, looksLikeGba, hasGbHeader, gbaTitle } from '../src/gb/sniff.js';

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
}

const GBA_LOGO = [
  0x24, 0xff, 0xae, 0x51, 0x69, 0x9a, 0xa2, 0x21, 0x3d, 0x84, 0x82, 0x0a,
  0x84, 0xe4, 0x09, 0xad, 0x11, 0x24, 0x8b, 0x98, 0xc0, 0x81, 0x7f, 0x21,
];

function makeGba(size = 0x80000) {
  const rom = new Uint8Array(size);
  rom[0x00] = 0x2e; // branch
  rom[0x01] = 0x00;
  rom[0x02] = 0x00;
  rom[0x03] = 0xea;
  for (let i = 0; i < GBA_LOGO.length; i++) rom[0x04 + i] = GBA_LOGO[i];
  const title = 'GBA-SAMPLE';
  for (let i = 0; i < title.length; i++) rom[0xa0 + i] = title.charCodeAt(i);
  rom[0xb2] = 0x96; // fixed value
  return rom;
}

function makeGb(cgbFlag = 0x00) {
  const rom = new Uint8Array(0x8000);
  rom[0x100] = 0x00;
  rom[0x101] = 0xc3;
  rom[0x102] = 0x50;
  rom[0x103] = 0x01;
  const title = 'GB-SAMPLE';
  for (let i = 0; i < title.length; i++) rom[0x134 + i] = title.charCodeAt(i);
  rom[0x143] = cgbFlag;
  rom[0x147] = 0x00;
  let sum = 0;
  for (let i = 0x134; i <= 0x14c; i++) sum = (sum - rom[i] - 1) & 0xff;
  rom[0x14d] = sum;
  return rom;
}

// ---- GBA ----
const gba = makeGba();
check('GBA：识别出 logo', looksLikeGba(gba));
check('GBA：sniff 判定为 gba', sniffRom(gba, 'game.gba').kind === 'gba');
check('GBA：读出标题', gbaTitle(gba) === 'GBA-SAMPLE', gbaTitle(gba));
check('GBA：没有 GB 头', hasGbHeader(gba) === false);
check('GBA：扩展名不作为唯一依据', sniffRom(makeGba(), 'x.bin').kind === 'gba');

// homebrew: blank logo but correct branch + size
const homebrew = new Uint8Array(0x8000);
homebrew[0] = 0x2e;
check('GBA：无 logo 的自制 ROM 仍能识别', sniffRom(homebrew, 'demo.gba').kind === 'gba');

// ---- GB ----
const gb = makeGb();
check('GB：判定为 gb', sniffRom(gb, 'game.gb').kind === 'gb');
check('GB：不会被误判为 gba', looksLikeGba(gb) === false);
check('GB：头校验可读', hasGbHeader(gb) === true);
check('CGB 卡同样判定为 gb', sniffRom(makeGb(0x80), 'game.gbc').kind === 'gb');

// ---- 边界 ----
check('空数据：unknown', sniffRom(new Uint8Array(0), 'x.gb').kind === 'unknown');
check('小文件：unknown', sniffRom(new Uint8Array(64), 'x.gb').kind === 'unknown');
check('随机数据：gb 或 unknown（不误报 gba）',
  ['gb', 'unknown'].includes(sniffRom(new Uint8Array(0x8000).fill(0x5a), 'x.gb').kind));
check('.gba 扩展名 + 无 GB 头 → gba',
  sniffRom(new Uint8Array(0x8000).fill(0x5a), 'thing.gba').kind === 'gba');

let failed = 0;
for (const c of checks) {
  if (!c.ok) failed++;
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
}
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exitCode = failed === 0 ? 0 : 1;