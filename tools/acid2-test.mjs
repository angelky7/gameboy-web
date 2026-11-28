#!/usr/bin/env node
// Rendering conformance: runs dmg-acid2 and cgb-acid2 and requires a pixel-exact
// match against the published reference images.
//
//   node tools/acid2-test.mjs [--frames 120]
//
// The ROMs and reference images are fetched by tools/fetch-test-roms.mjs; they
// are hardware test programs, not commercial games, and are git-ignored.

import fs from 'node:fs';
import path from 'node:path';
import { GameBoy } from '../src/gb/gb.js';
import { encodePng, framebufferToRgba } from './png.mjs';
import { comparePngs } from './compare-png.mjs';

const args = process.argv.slice(2);
const framesIdx = args.indexOf('--frames');
const frames = framesIdx >= 0 ? Number(args[framesIdx + 1]) : 120;

const CASES = [
  { name: 'dmg-acid2', rom: 'test-roms/dmg-acid2.gb', ref: 'test-roms/reference-dmg.png', out: 'build/acid2-dmg.png' },
  { name: 'cgb-acid2', rom: 'test-roms/cgb-acid2.gb', ref: 'test-roms/reference-cgb.png', out: 'build/acid2-cgb.png' },
];

const missing = CASES.filter((c) => !fs.existsSync(c.rom) || !fs.existsSync(c.ref));
if (missing.length > 0) {
  console.error('missing test files: ' + missing.map((c) => c.rom).join(', '));
  console.error('run: node tools/fetch-test-roms.mjs');
  process.exit(2);
}

fs.mkdirSync('build', { recursive: true });
let failed = 0;

for (const testCase of CASES) {
  const rom = new Uint8Array(fs.readFileSync(testCase.rom));
  let gb;
  try {
    gb = new GameBoy(rom);
  } catch (err) {
    console.log(`FAIL  ${testCase.name}: ${err.message}`);
    failed++;
    continue;
  }
  gb.runFrames(frames);

  if (!gb.bus.ppu.cgbRendering && testCase.name.startsWith('cgb')) {
    console.log(`FAIL  ${testCase.name}: ROM did not run in CGB colour mode`);
    failed++;
    continue;
  }

  const png = encodePng(gb.width, gb.height, framebufferToRgba(gb.framebuffer));
  fs.writeFileSync(testCase.out, png);

  const result = comparePngs(testCase.ref, testCase.out, testCase.out.replace('.png', '-diff.png'));
  const pct = ((result.diff.length / result.total) * 100).toFixed(2);
  if (result.diff.length === 0) {
    console.log(`PASS  ${testCase.name}: ${result.total} px identical`);
  } else {
    failed++;
    console.log(`FAIL  ${testCase.name}: ${result.diff.length} / ${result.total} px differ (${pct}%)`);
    if (result.diff.length <= 40) {
      console.log('      px: ' + result.diff.map((i) => `(${i % result.w},${Math.floor(i / result.w)})`).join(' '));
    }
  }
}

console.log(`\n${CASES.length - failed}/${CASES.length} rendering tests passed`);
process.exitCode = failed === 0 ? 0 : 1;