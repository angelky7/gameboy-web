#!/usr/bin/env node
// Regenerate src/gb/bootix-data.js from bootix binaries.
//
// bootix is MIT licensed, so its bytes may live in this repository. Grab them
// from upstream (or from Abdess/retrobios) and run:
//
//   node tools/embed-bootix.mjs --dmg path/to/dmg_bootix.bin \
//                               --mgb path/to/mgb_bootix.bin

import fs from 'node:fs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const dmgPath = opt('dmg', 'build/bootroms/dmg_bootix.bin');
const mgbPath = opt('mgb', 'build/bootroms/mgb_bootix.bin');

for (const [label, p] of [['DMG', dmgPath], ['MGB', mgbPath]]) {
  if (!fs.existsSync(p)) {
    console.error(`missing ${label} bootix: ${p}`);
    process.exit(2);
  }
  const size = fs.statSync(p).size;
  if (size !== 0x100) {
    console.error(`${label} bootix must be 256 bytes, got ${size}`);
    process.exit(2);
  }
}

const dmg = fs.readFileSync(dmgPath);
const mgb = fs.readFileSync(mgbPath);

const fmt = (b) => {
  const rows = [];
  for (let i = 0; i < b.length; i += 16) {
    rows.push('  ' + [...b.slice(i, i + 16)].map((x) => `0x${x.toString(16).padStart(2, '0')}`).join(', '));
  }
  return rows.join(',\n');
};

const out = `// bootix — MIT licensed clean-room Game Boy boot ROM. Do not edit by hand.
// Regenerate with: node tools/embed-bootix.mjs
// Source: https://github.com/ISSOtm/bootix (mirrored by Abdess/retrobios)

export const BOOTIX_DMG = new Uint8Array([
${fmt(dmg)},
]);

export const BOOTIX_MGB = new Uint8Array([
${fmt(mgb)},
]);
`;

fs.writeFileSync('src/gb/bootix-data.js', out);
console.log(`wrote src/gb/bootix-data.js (${out.length} bytes)`);