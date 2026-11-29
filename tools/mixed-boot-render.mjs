// Does a DMG boot ROM ruin CGB rendering? Run cgb-acid2 both ways and compare.
import fs from 'node:fs';
import { GameBoy } from '../src/gb/gb.js';

const dmgPath = 'build/bootroms/dmg_boot.bin';
const cgbPath = 'build/bootroms/cgb_boot.bin';
const romPath = 'test-roms/cgb-acid2.gb';
const refPath = 'test-roms/reference-cgb.png';

if (!fs.existsSync(romPath)) {
  console.error(`missing ${romPath} (run node tools/fetch-test-roms.mjs)`);
  process.exit(2);
}

const rom = new Uint8Array(fs.readFileSync(romPath));

function framesWith(bootRom, n = 120) {
  const gb = new GameBoy(rom, { model: 'cgb', bootRom });
  let steps = 0;
  while (gb.bootRomActive && steps < 20_000_000) { gb.cpu.step(); steps++; }
  gb.runFrames(n);
  return { gb, steps, rgb: capture(gb) };
}

function capture(gb) {
  const fb = gb.framebuffer;
  let hash = 0, colors = new Set();
  for (let i = 0; i < fb.length; i += 4) {
    const c = (fb[i] << 16) | (fb[i + 1] << 8) | fb[i + 2];
    colors.add(c);
    hash = (hash * 31 + c) | 0;
  }
  return { hash, colors: colors.size };
}

const withDmg = fs.existsSync(dmgPath) ? framesWith(new Uint8Array(fs.readFileSync(dmgPath))) : null;
const withCgb = fs.existsSync(cgbPath) ? framesWith(new Uint8Array(fs.readFileSync(cgbPath))) : null;
const plain = framesWith(undefined);

console.log('scenario                        steps      colours  hash');
const line = (label, r) => console.log(
  `${label.padEnd(30)} ${String(r.steps).padEnd(10)} ${String(r.rgb.colors).padEnd(8)} ${r.rgb.hash}`,
);
if (withDmg) line('DMG boot ROM (wrong for CGB)', withDmg);
if (withCgb) line('CGB boot ROM (correct)', withCgb);
line('no boot ROM', plain);

if (withDmg && withCgb) {
  console.log();
  console.log('DMG boot ROM 与 CGB boot ROM 渲染结果一致?', withDmg.rgb.hash === withCgb.rgb.hash);
  console.log('DMG boot ROM 与「无 boot ROM」一致?        ', withDmg.rgb.hash === plain.rgb.hash);
}