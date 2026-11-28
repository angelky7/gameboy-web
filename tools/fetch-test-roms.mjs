#!/usr/bin/env node
// Downloads public Game Boy test ROMs into ./test-roms (git-ignored).
// These are freely distributed hardware test programs, not commercial games.
//
//   node tools/fetch-test-roms.mjs [--all]
//
// A few files are fetched from the public retrio/gb-test-roms repository via
// the GitHub contents API, so no ROM data lives inside this project.

import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve('test-roms');

const TARGETS = [
  { repo: 'retrio/gb-test-roms', file: 'cpu_instrs/cpu_instrs.gb', out: 'cpu_instrs.gb' },
  { repo: 'retrio/gb-test-roms', file: 'instr_timing/instr_timing.gb', out: 'instr_timing.gb' },
  { repo: 'retrio/gb-test-roms', file: 'mem_timing/mem_timing.gb', out: 'mem_timing.gb' },
  { repo: 'retrio/gb-test-roms', file: 'mem_timing-2/mem_timing.gb', out: 'mem_timing-2.gb' },
  { repo: 'retrio/gb-test-roms', file: 'halt_bug.gb', out: 'halt_bug.gb' },
];

async function downloadOne(target) {
  const url = `https://api.github.com/repos/${target.repo}/contents/${target.file}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'gameboy-emulator-dev' } });
  if (!res.ok) {
    console.warn(`skip  ${target.out}: HTTP ${res.status}`);
    return false;
  }
  const json = await res.json();
  if (!json.content) {
    console.warn(`skip  ${target.out}: no content field`);
    return false;
  }
  const bytes = Buffer.from(json.content, 'base64');
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, target.out), bytes);
  console.log(`ok    ${target.out} (${bytes.length} bytes)`);
  return true;
}

let any = false;
for (const t of TARGETS) {
  try {
    any = (await downloadOne(t)) || any;
  } catch (err) {
    console.warn(`fail  ${t.out}: ${err.message}`);
  }
}

if (!any) {
  console.error('no test ROM could be downloaded (network or API rate limit?)');
  process.exitCode = 1;
} else {
  console.log(`\ntest ROMs are in ${OUT_DIR} (git-ignored)`);
}