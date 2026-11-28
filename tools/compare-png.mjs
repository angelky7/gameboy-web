#!/usr/bin/env node
// Compare two PNGs of the same size and report shade-level differences.
// Used to check rendering conformance against acid2 reference images.
//
//   node tools/compare-png.mjs reference.png rendered.png [--out diff.png]
//
// Both images are normalised to 4 luminance ranks (0 = brightest), matching the
// Game Boy's four shades, so colour choice (green vs grey) does not matter.

import fs from 'node:fs';
import zlib from 'node:zlib';
import { encodePng } from './png.mjs';

function readPng(file) {
  const buf = fs.readFileSync(file);
  if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not a PNG');

  let off = 8;
  let ihdr = null;
  let plte = null;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      ihdr = {
        w: data.readUInt32BE(0), h: data.readUInt32BE(4),
        depth: data[8], colorType: data[9], interlace: data[12],
      };
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'PLTE') plte = data;
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (!ihdr) throw new Error('no IHDR');
  if (ihdr.interlace !== 0) throw new Error('interlaced PNGs are not supported');

  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ihdr.colorType];
  const { w, h, depth } = ihdr;
  const bitsPerPixel = channels * depth;
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  const stride = Math.ceil((w * bitsPerPixel) / 8);

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const rows = Buffer.alloc(stride * h);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const cur = Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = src[x];
      switch (filter) {
        case 0: break;
        case 1: v = (v + a) & 0xff; break;
        case 2: v = (v + b) & 0xff; break;
        case 3: v = (v + ((a + b) >> 1)) & 0xff; break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
          break;
        }
        default: throw new Error(`bad filter ${filter}`);
      }
      cur[x] = v;
    }
    cur.copy(rows, y * stride);
    prev = cur;
  }

  const pixels = new Float32Array(w * h); // luminance 0..255
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0; let g = 0; let b = 0;
      if (ihdr.colorType === 0 || ihdr.colorType === 4) {
        if (depth === 8) {
          r = g = b = rows[y * stride + x];
        } else if (depth === 2 || depth === 4) {
          const perByte = 8 / depth;
          const byte = rows[y * stride + Math.floor(x / perByte)];
          const shift = 8 - depth * ((x % perByte) + 1);
          const v = (byte >> shift) & ((1 << depth) - 1);
          r = g = b = v * (255 / ((1 << depth) - 1));
        } else {
          throw new Error(`unsupported grayscale depth ${depth}`);
        }
      } else if (ihdr.colorType === 2 || ihdr.colorType === 6) {
        const o = y * stride + x * (ihdr.colorType === 6 ? 4 : 3);
        r = rows[o]; g = rows[o + 1]; b = rows[o + 2];
      } else if (ihdr.colorType === 3) {
        // Palette images may pack several indices per byte (depth 1/2/4/8).
        let idx;
        if (depth === 8) {
          idx = rows[y * stride + x];
        } else {
          const perByte = 8 / depth;
          const byte = rows[y * stride + Math.floor(x / perByte)];
          const shift = 8 - depth * ((x % perByte) + 1);
          idx = (byte >> shift) & ((1 << depth) - 1);
        }
        r = plte[idx * 3]; g = plte[idx * 3 + 1]; b = plte[idx * 3 + 2];
      } else {
        throw new Error(`unsupported colour type ${ihdr.colorType}`);
      }
      pixels[y * w + x] = 0.299 * r + 0.587 * g + 0.114 * b;
    }
  }
  return { w, h, pixels };
}

function rank(pixels) {
  const levels = [...new Set(Array.from(pixels).map((v) => Math.round(v)))].sort((a, b) => b - a);
  const rankOf = new Map(levels.map((v, i) => [v, Math.min(i, 3)]));
  return Int8Array.from(pixels, (v) => rankOf.get(Math.round(v)) ?? 0);
}

export function comparePngs(refPath, gotPath, outPath = null) {
  const a = readPng(refPath);
  const b = readPng(gotPath);
  if (a.w !== b.w || a.h !== b.h) {
    throw new Error(`size mismatch: ${a.w}x${a.h} vs ${b.w}x${b.h}`);
  }

  const ra = rank(a.pixels);
  const rb = rank(b.pixels);
  const diff = [];
  for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) diff.push(i);

  if (outPath) {
    const out = new Uint8Array(a.w * a.h * 4);
    for (let i = 0; i < ra.length; i++) {
      const same = ra[i] === rb[i];
      const base = same ? (rb[i] === 0 ? 40 : 40 + rb[i] * 40) : 0;
      out[i * 4 + 0] = same ? base : 255;
      out[i * 4 + 1] = same ? base : 0;
      out[i * 4 + 2] = same ? base : 0;
      out[i * 4 + 3] = 255;
    }
    fs.writeFileSync(outPath, encodePng(a.w, a.h, out));
  }

  return { w: a.w, h: a.h, total: ra.length, diff };
}

// ---- CLI ----
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('tools/compare-png.mjs')) {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('--out');
  const outPath = outIdx >= 0 ? args[outIdx + 1] : null;
  const positional = args.filter((_, i) => (outIdx >= 0 ? i !== outIdx && i !== outIdx + 1 : true));
  const [refPath, gotPath] = positional;
  if (!refPath || !gotPath) {
    console.error('usage: node tools/compare-png.mjs <reference.png> <rendered.png> [--out diff.png]');
    process.exit(2);
  }

  try {
    const r = comparePngs(refPath, gotPath, outPath);
    console.log(`image      : ${r.w}x${r.h}`);
    console.log(`different  : ${r.diff.length} / ${r.total} px (${((r.diff.length / r.total) * 100).toFixed(2)}%)`);
    if (r.diff.length > 0) {
      const tiles = new Map();
      for (const i of r.diff) {
        const x = i % r.w;
        const y = Math.floor(i / r.w);
        const key = `${Math.floor(x / 8) * 8},${Math.floor(y / 8) * 8}`;
        tiles.set(key, (tiles.get(key) || 0) + 1);
      }
      const worst = [...tiles.entries()].sort((p, q) => q[1] - p[1]).slice(0, 8);
      console.log('by 8x8 tile: ' + worst.map(([k, n]) => `${k}:${n}`).join(' '));
      console.log('first px   : ' + r.diff.slice(0, 6).map((i) => `(${i % r.w},${Math.floor(i / r.w)})`).join(' '));
    }
    if (outPath) console.log(`diff image : ${outPath}`);
    process.exitCode = r.diff.length === 0 ? 0 : 1;
  } catch (err) {
    console.error(String(err.message || err));
    process.exitCode = 1;
  }
}