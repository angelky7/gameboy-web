#!/usr/bin/env node
// Headless ROM runner. Used to validate the emulator against public test ROMs
// (blargg's test suite prints its results over the serial port).
//
//   node tools/run-rom.mjs path/to/rom.gb --frames 600 --png out.png
//
// No ROM is bundled with this repository: the path is always supplied by you.

import fs from 'node:fs';
import path from 'node:path';
import { GameBoy } from '../src/gb/gb.js';
import { encodePng, framebufferToRgba } from './png.mjs';

const args = process.argv.slice(2);
if (args.length === 0 || args[0].startsWith('--')) {
  console.error('usage: node tools/run-rom.mjs <rom.gb> [--frames N] [--png out.png] [--serial] [--quiet]');
  process.exit(2);
}

const romPath = args[0];
let frames = 600;
let pngOut = null;
let showSerial = false;
let quiet = false;

for (let i = 1; i < args.length; i++) {
  const a = args[i];
  if (a === '--frames') frames = Number(args[++i]);
  else if (a === '--png') pngOut = args[++i];
  else if (a === '--serial') showSerial = true;
  else if (a === '--quiet') quiet = true;
}

const rom = new Uint8Array(fs.readFileSync(romPath));
let gb;
try {
  gb = new GameBoy(rom);
} catch (err) {
  console.error(String(err.message || err));
  process.exit(1);
}

let serial = '';
gb.bus.onSerial = (byte) => {
  const ch = String.fromCharCode(byte);
  serial += ch;
  if (showSerial) process.stdout.write(ch);
};

const t0 = Date.now();
gb.runFrames(frames);
const elapsed = Date.now() - t0;

if (pngOut) {
  const rgba = framebufferToRgba(gb.framebuffer);
  const png = encodePng(gb.width, gb.height, rgba);
  fs.mkdirSync(path.dirname(pngOut), { recursive: true });
  fs.writeFileSync(pngOut, png);
}

const stdoutText = serial.replace(/\r/g, '');
if (!quiet) {
  console.log(`\n--- run summary ---`);
  console.log(`rom      : ${path.basename(romPath)} (${rom.length} bytes, ${gb.cart.mbc}, ${gb.bus.cgbMode ? 'CGB' : 'DMG'})`);
  console.log(`title    : ${gb.cart.title}`);
  console.log(`frames   : ${frames} (${elapsed} ms, ${(frames / (elapsed / 1000)).toFixed(1)} fps)`);
  if (stdoutText.trim()) {
    console.log(`serial   :\n${stdoutText}`);
  } else {
    console.log('serial   : (no output)');
  }
  if (pngOut) console.log(`png      : ${pngOut}`);
}

const passed = /Passed/i.test(stdoutText) || /passed/i.test(stdoutText);
if (serial.length > 0) process.exitCode = passed ? 0 : 1;