// Cartridge sniffing: decide what a dropped file actually is before handing it
// to the GB core, so the user gets a useful message instead of "damaged ROM".

const GBA_LOGO_OFFSET = 0x04;
const GBA_LOGO_LENGTH = 0x9c;
const GBA_HEADER_END = 0xc0;

// First bytes of the Nintendo logo stored in every GBA cartridge header.
const GBA_LOGO_PREFIX = [0x24, 0xff, 0xae, 0x51, 0x69, 0x9a, 0xa2, 0x21];

export function looksLikeGba(bytes) {
  if (!bytes || bytes.length < GBA_HEADER_END) return false;
  // Real cartridges carry the logo; homebrew often leaves it blank, so also
  // accept the 0x96/0x00 fixed entry-point instruction plus a sane ROM size.
  const logoMatches = GBA_LOGO_PREFIX.every((value, i) => bytes[GBA_LOGO_OFFSET + i] === value);
  if (logoMatches) return true;

  // 0x96 = "b 0xC0" (ARM branch to the entry point), the canonical first word.
  const entry = bytes[0] === 0x96 || bytes[1] === 0x96 || bytes[0] === 0x2e;
  const sizeOk = bytes.length % 1024 === 0 && bytes.length >= 0x8000;
  const notGb = bytes[0x104] === undefined || !hasGbHeader(bytes);
  return entry && sizeOk && notGb;
}

export function hasGbHeader(bytes) {
  // A GB cartridge starts with NOP/JP and carries a plausible header checksum.
  if (!bytes || bytes.length < 0x150) return false;
  let x = 0;
  for (let i = 0x134; i <= 0x14c; i++) x = (x - bytes[i] - 1) & 0xff;
  return x === bytes[0x14d];
}

export function gbaTitle(bytes) {
  if (!bytes || bytes.length < 0xac) return '';
  let out = '';
  for (let i = 0xa0; i < 0xac; i++) {
    const ch = bytes[i];
    if (ch === 0) break;
    if (ch >= 0x20 && ch < 0x7f) out += String.fromCharCode(ch);
  }
  return out.trim();
}

// Returns { kind: 'gb' | 'gba' | 'unknown', reason, title }.
export function sniffRom(bytes, fileName = '') {
  if (!bytes || bytes.length < 0x150) {
    if (looksLikeGba(bytes)) {
      return { kind: 'gba', title: gbaTitle(bytes), reason: 'size' };
    }
    return { kind: 'unknown', title: '', reason: 'too-small' };
  }

  if (looksLikeGba(bytes) && !hasGbHeader(bytes)) {
    return { kind: 'gba', title: gbaTitle(bytes), reason: 'gba-header' };
  }

  const ext = String(fileName).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
  if (ext === 'gba' && !hasGbHeader(bytes)) {
    return { kind: 'gba', title: gbaTitle(bytes), reason: 'extension' };
  }

  return { kind: 'gb', title: '', reason: '' };
}