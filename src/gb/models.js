// Hardware models: DMG, MGB (Pocket), SGB, CGB, AGB (GBA running in GB mode).
//
// The games themselves are usually model-agnostic, but the CPU/IO state left by
// each boot ROM differs, and CGB-only cartridges must not run on monochrome
// hardware. This module centralises those per-model facts.
//
// Values follow Pan Docs "Power-Up Sequence"; the four monochrome models share
// the same CPU/PPU, only the boot hand-off state differs.

export const MODEL_ORDER = ['auto', 'dmg', 'mgb', 'sgb', 'cgb', 'agb'];

export const MODEL_INFO = {
  auto: { label: '自动（按卡带）', kind: null, short: 'AUTO' },
  dmg: { label: 'DMG（初代）', kind: 'dmg', short: 'DMG' },
  mgb: { label: 'MGB（Pocket）', kind: 'dmg', short: 'MGB' },
  sgb: { label: 'SGB（Super Game Boy）', kind: 'dmg', short: 'SGB' },
  cgb: { label: 'CGB（Color）', kind: 'cgb', short: 'CGB' },
  agb: { label: 'AGB（GBA 的 GB 模式）', kind: 'cgb', short: 'AGB' },
};

// Register state at PC=0x0100 (after the boot ROM hands off).
const BOOT = {
  dmg: { a: 0x01, f: 0xb0, b: 0x00, c: 0x13, d: 0x00, e: 0xd8, h: 0x01, l: 0x4d },
  mgb: { a: 0xff, f: 0xb0, b: 0x00, c: 0x13, d: 0x00, e: 0xd8, h: 0x01, l: 0x4d },
  sgb: { a: 0x01, f: 0x00, b: 0x00, c: 0x14, d: 0x00, e: 0x00, h: 0xc0, l: 0x60 },
  cgb: { a: 0x11, f: 0x80, b: 0x00, c: 0x00, d: 0xff, e: 0x56, h: 0x00, l: 0x0d },
  agb: { a: 0x11, f: 0x00, b: 0x01, c: 0x00, d: 0xff, e: 0x56, h: 0x00, l: 0x0d },
};

export function modelLabel(key) {
  return MODEL_INFO[key] ? MODEL_INFO[key].label : String(key);
}

export function modelShort(key) {
  return MODEL_INFO[key] ? MODEL_INFO[key].short : String(key).toUpperCase();
}

export function bootStateFor(key) {
  return BOOT[key] || BOOT.dmg;
}

// Resolve the requested model against the cartridge:
//   auto  -> CGB for CGB-aware carts, DMG otherwise
//   CGB-only cart on monochrome hardware is reported so the caller can switch.
export function resolveModel(requested, cart) {
  const key = requested && MODEL_INFO[requested] && requested !== 'auto' ? requested : null;
  if (key) {
    return { key, ...MODEL_INFO[key], boot: BOOT[key] };
  }
  const autoKey = cart && cart.isCgb ? 'cgb' : 'dmg';
  return { key: autoKey, ...MODEL_INFO[autoKey], boot: BOOT[autoKey] };
}

export function isColourModel(model) {
  return !!model && model.kind === 'cgb';
}

// The boot ROM a model expects: monochrome consoles use a 256-byte one, colour
// hardware (CGB/AGB) uses the 2304-byte one with a second half at 0x0200-0x08FF.
export function bootRomSizeFor(modelKey) {
  return modelKey === 'cgb' || modelKey === 'agb' ? 0x900 : 0x100;
}