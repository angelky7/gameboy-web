#!/usr/bin/env node
// Downloads public Game Boy test ROMs into ./test-roms (git-ignored).
// These are freely distributed hardware test programs, not commercial games.
//
//   node tools/fetch-test-roms.mjs
//
// Two sources are used, both through the GitHub API:
//   - `contents`: files committed in a repository (blargg suite, acid2 references)
//   - `asset`:    release assets (the acid2 ROMs)

import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve('test-roms');
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const headers = {
  'User-Agent': 'gbweb-dev',
  Accept: 'application/vnd.github+json',
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
};

const TARGETS = [
  { kind: 'contents', repo: 'retrio/gb-test-roms', file: 'cpu_instrs/cpu_instrs.gb', out: 'cpu_instrs.gb' },
  { kind: 'contents', repo: 'retrio/gb-test-roms', file: 'instr_timing/instr_timing.gb', out: 'instr_timing.gb' },
  { kind: 'contents', repo: 'retrio/gb-test-roms', file: 'mem_timing/mem_timing.gb', out: 'mem_timing.gb' },
  { kind: 'contents', repo: 'retrio/gb-test-roms', file: 'mem_timing-2/mem_timing.gb', out: 'mem_timing-2.gb' },
  { kind: 'contents', repo: 'retrio/gb-test-roms', file: 'halt_bug.gb', out: 'halt_bug.gb' },

  { kind: 'asset', repo: 'mattcurrie/dmg-acid2', asset: 'dmg-acid2.gb', out: 'dmg-acid2.gb' },
  { kind: 'asset', repo: 'mattcurrie/cgb-acid2', asset: 'cgb-acid2.gbc', out: 'cgb-acid2.gb' },
  { kind: 'contents', repo: 'mattcurrie/dmg-acid2', file: 'img/reference-dmg.png', out: 'reference-dmg.png' },
  { kind: 'contents', repo: 'mattcurrie/cgb-acid2', file: 'img/reference.png', out: 'reference-cgb.png' },
];

async function downloadContents(target) {
  const url = `https://api.github.com/repos/${target.repo}/contents/${target.file}`;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (!json.content) throw new Error('no content field');
  return Buffer.from(json.content, 'base64');
}

async function downloadAsset(target) {
  const relUrl = `https://api.github.com/repos/${target.repo}/releases/latest`;
  const relRes = await fetch(relUrl, { headers });
  if (!relRes.ok) throw new Error(`release HTTP ${relRes.status}`);
  const release = await relRes.json();
  const asset = (release.assets || []).find((a) => a.name === target.asset);
  if (!asset) throw new Error(`asset ${target.asset} not found in ${release.tag_name}`);
  const res = await fetch(asset.url, {
    headers: { ...headers, Accept: 'application/octet-stream' },
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`asset HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

fs.mkdirSync(OUT_DIR, { recursive: true });
let okCount = 0;

for (const target of TARGETS) {
  try {
    const bytes = target.kind === 'asset' ? await downloadAsset(target) : await downloadContents(target);
    fs.writeFileSync(path.join(OUT_DIR, target.out), bytes);
    console.log(`ok    ${target.out} (${bytes.length} bytes)`);
    okCount++;
  } catch (err) {
    console.warn(`fail  ${target.out}: ${err.message}`);
  }
}

if (okCount === 0) {
  console.error('no test file could be downloaded (network or API rate limit?)');
  process.exitCode = 1;
} else {
  console.log(`\n${okCount}/${TARGETS.length} files in ${OUT_DIR} (git-ignored)`);
  if (okCount !== TARGETS.length) process.exitCode = 1;
}