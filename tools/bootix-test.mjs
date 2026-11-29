// Verify the bundled bootix runs by default and hands over correctly.
import { GameBoy } from '../src/gb/gb.js';
import { bootixFor, BOOTIX_DMG, BOOTIX_MGB, isBootix } from '../src/gb/bootix.js';

const checks = [];
const check = (n, ok, d = '') => checks.push({ n, ok, d });

// A cartridge with the Nintendo logo (bootix verifies it) and a marker stub.
const LOGO = [
  0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b, 0x03, 0x73, 0x00, 0x83,
  0x00, 0x0c, 0x00, 0x0d, 0x00, 0x08, 0x11, 0x1f, 0x88, 0x89, 0x00, 0x0e,
  0xdc, 0xcc, 0x6e, 0xe6, 0xdd, 0xdd, 0xd9, 0x99, 0xbb, 0xbb, 0x67, 0x63,
  0x6e, 0x0e, 0xec, 0xcc, 0xdd, 0xdc, 0x99, 0x9f, 0xbb, 0xb9, 0x33, 0x3e,
];

function makeRom() {
  const rom = new Uint8Array(0x8000);
  for (let i = 0; i < LOGO.length; i++) rom[0x104 + i] = LOGO[i];
  const title = 'BOOTIX';
  for (let i = 0; i < title.length; i++) rom[0x134 + i] = title.charCodeAt(i);
  rom[0x147] = 0x00;
  let sum = 0;
  for (let i = 0x134; i <= 0x14c; i++) sum = (sum - rom[i] - 1) & 0xff;
  rom[0x14d] = sum;
  rom[0x100] = 0xc3; rom[0x101] = 0x50; rom[0x102] = 0x01; // jp 0x0150
  rom[0x150] = 0xea; rom[0x151] = 0x80; rom[0x152] = 0xff; // ld (0xFF80),a
  rom[0x153] = 0x18; rom[0x154] = 0xfe;                    // jr -2
  return rom;
}

// ---- embedded data ----
check('bootix DMG 是 256 字节', BOOTIX_DMG.length === 0x100);
check('bootix MGB 是 256 字节', BOOTIX_MGB.length === 0x100);
check('isBootix 能识别自身', isBootix(BOOTIX_DMG) === true);
check('DMG/MGB 变体不同（A 值差异）', BOOTIX_DMG.some((v, i) => v !== BOOTIX_MGB[i]));
check('bootixFor(dmg) 有值', !!bootixFor('dmg'));
check('bootixFor(mgb) 有值', !!bootixFor('mgb'));
check('bootixFor(cgb) 为 null（CGB 需要自己的 boot ROM）', bootixFor('cgb') === null);

// ---- DMG: bootix runs and hands over with A=0x01 ----
{
  const gb = new GameBoy(makeRom(), { model: 'dmg', bootRom: BOOTIX_DMG });
  check('DMG bootix 已激活', gb.bootRomActive === true);
  check('DMG 从 0x0000 开始', gb.cpu.pc === 0x0000);

  let steps = 0;
  while (gb.bootRomActive && steps < 20_000_000) { gb.cpu.step(); steps++; }
  check('DMG bootix 自行卸载', gb.bootRomActive === false, `${steps} 步`);
  check('DMG 交棒到 0x0100', gb.cpu.pc === 0x0100, `pc=0x${gb.cpu.pc.toString(16)}`);
  check('DMG 交棒 A = 0x01', gb.cpu.a === 0x01, `a=0x${gb.cpu.a.toString(16)}`);
  check('DMG 交棒 F = 0xB0', gb.cpu.f === 0xb0, `f=0x${gb.cpu.f.toString(16)}`);
  check('DMG 交棒 SP = 0xFFFE', gb.cpu.sp === 0xfffe);

  for (let i = 0; i < 4; i++) gb.cpu.step();
  check('卡带读到 A = 0x01', gb.bus.io[0x80] === 0x01, `0xFF80=0x${gb.bus.io[0x80].toString(16)}`);
}

// ---- MGB: same boot ROM family, A=0xFF ----
{
  const gb = new GameBoy(makeRom(), { model: 'mgb', bootRom: BOOTIX_MGB });
  let steps = 0;
  while (gb.bootRomActive && steps < 20_000_000) { gb.cpu.step(); steps++; }
  check('MGB bootix 自行卸载', gb.bootRomActive === false, `${steps} 步`);
  check('MGB 交棒到 0x0100', gb.cpu.pc === 0x0100, `pc=0x${gb.cpu.pc.toString(16)}`);
  check('MGB 交棒 A = 0xFF', gb.cpu.a === 0xff, `a=0x${gb.cpu.a.toString(16)}`);
  for (let i = 0; i < 4; i++) gb.cpu.step();
  check('MGB 卡带读到 A = 0xFF', gb.bus.io[0x80] === 0xff, `0xFF80=0x${gb.bus.io[0x80].toString(16)}`);
}

// ---- no boot ROM: instant start, untouched registers ----
{
  const gb = new GameBoy(makeRom(), { model: 'dmg' });
  check('未指定 boot ROM 时不激活', gb.bootRomActive === false);
  check('未指定 boot ROM 时 PC = 0x0100', gb.cpu.pc === 0x0100);
  check('未指定 boot ROM 时用 DMG 上电值', gb.cpu.a === 0x01 && gb.cpu.f === 0xb0);
}

let failed = 0;
for (const c of checks) {
  if (!c.ok) failed++;
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.n}${c.d ? `  (${c.d})` : ''}`);
}
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exitCode = failed === 0 ? 0 : 1;