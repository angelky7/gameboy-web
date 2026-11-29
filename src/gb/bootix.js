// Bundled open-source boot ROM.
//
// This is **bootix** (MIT licensed, by "ISSOtm" / gbdev community), a clean-room
// replacement for the proprietary Nintendo boot ROM. It performs the same
// hand-over (register state, logo scroll) without containing any copyrighted
// bytes, so it can ship with this repository.
//
// Source: https://github.com/ISSOtm/bootix  (via https://github.com/Abdess/retrobios)
// Licence: MIT — see vendor/bootix/LICENSE
//
// Two variants exist because the monochrome models differ in one register:
//   DMG (A = 0x01)  — the original handheld
//   MGB (A = 0xFF)  — Pocket, which the hardware reports differently
// The emulator picks the variant that matches the selected hardware model.

import { BOOTIX_DMG, BOOTIX_MGB } from './bootix-data.js';

export { BOOTIX_DMG, BOOTIX_MGB };

export const BOOTIX_INFO = {
  name: 'bootix',
  licence: 'MIT',
  source: 'https://github.com/ISSOtm/bootix',
};

// Returns the boot ROM bytes for a model key, or null if bootix has no variant
// for it (CGB/SGB need their own boot ROM).
export function bootixFor(modelKey) {
  if (modelKey === 'dmg') return BOOTIX_DMG;
  if (modelKey === 'mgb') return BOOTIX_MGB;
  return null;
}

export function isBootix(bytes) {
  if (!bytes || bytes.length !== 0x100) return false;
  const a = BOOTIX_DMG;
  for (let i = 0; i < a.length; i++) {
    if (bytes[i] !== a[i]) return false;
  }
  return true;
}