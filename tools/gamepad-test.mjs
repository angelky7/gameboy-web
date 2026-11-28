#!/usr/bin/env node
// Unit tests for the gamepad mapping layer (brand detection, face-button
// orientation, analogue stick hysteresis, multi-pad merging).
//
//   node tools/gamepad-test.mjs

import { detectKind, padLabel, readPad, mergePads, describePad } from '../src/ui/gamepad.js';

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
}

function makePad({ id = 'Xbox Wireless Controller (STANDARD GAMEPAD)', mapping = 'standard', pressed = [], axes = [0, 0], buttonCount = 17 } = {}) {
  const buttons = Array.from({ length: buttonCount }, () => ({ pressed: false }));
  for (const i of pressed) {
    if (i < buttons.length) buttons[i] = { pressed: true };
  }
  return { index: 0, id, mapping, buttons, axes };
}

// ---- brand detection ----
check('Xbox 识别', detectKind('Xbox Wireless Controller (STANDARD GAMEPAD)') === 'xbox');
check('PlayStation 识别', detectKind('DualSense Wireless Controller (STANDARD GAMEPAD)') === 'sony');
check('Switch Pro 识别', detectKind('Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)') === 'nintendo');
check('Joy-Con 识别', detectKind('Joy-Con (L/R)') === 'nintendo');
check('未知手柄回退 generic', detectKind('USB Gamepad') === 'generic');
check('展示名', padLabel('Pro Controller (STANDARD GAMEPAD)') === 'Nintendo / Switch 手柄',
  padLabel('Pro Controller (STANDARD GAMEPAD)'));

// ---- face buttons by brand ----
const xboxA = makePad({ pressed: [0] });
check('Xbox：0 号键 = A', readPad(xboxA).a === true && readPad(xboxA).b === false);
const xboxB = makePad({ pressed: [1] });
check('Xbox：1 号键 = B', readPad(xboxB).b === true && readPad(xboxB).a === false);

const ps = makePad({ id: 'DualSense Wireless Controller (STANDARD GAMEPAD)', pressed: [0] });
check('PS：✕ 位置 = A', readPad(ps).a === true, JSON.stringify(readPad(ps)));

const switchB = makePad({ id: 'Pro Controller (STANDARD GAMEPAD)', pressed: [0] });
check('Switch：0 号键（物理 B）= GB B', readPad(switchB).b === true && readPad(switchB).a === false);
const switchA = makePad({ id: 'Pro Controller (STANDARD GAMEPAD)', pressed: [1] });
check('Switch：1 号键（物理 A）= GB A', readPad(switchA).a === true && readPad(switchA).b === false);

// ---- manual A/B swap ----
const swapped = readPad(makePad({ id: 'Pro Controller', pressed: [0] }), { swap: true });
check('手动反转：Switch 0 号键 → A', swapped.a === true && swapped.b === false);

// ---- start/select/d-pad ----
const system = makePad({ pressed: [8, 9, 12, 13, 14, 15] });
const s = readPad(system);
check('Start/Select', s.start === true && s.select === true);
check('十字键 12-15', s.up && s.down && s.left && s.right);

// ---- analogue stick with hysteresis ----
const latch = {};
const leftPad = makePad({ axes: [-0.9, 0] });
check('左摇杆：−0.9 → 左', readPad(leftPad, {}, latch).left === true);
leftPad.axes = [-0.4, 0];
check('左摇杆：−0.4 仍保持左（迟滞）', readPad(leftPad, {}, latch).left === true);
leftPad.axes = [-0.2, 0];
check('左摇杆：−0.2 释放', readPad(leftPad, {}, latch).left === false);
leftPad.axes = [-0.45, 0];
check('左摇杆：−0.45 不重新触发（需 0.5）', readPad(leftPad, {}, latch).left === false);
leftPad.axes = [0, 0.8];
check('左摇杆：+0.8 → 下', readPad(leftPad, {}, latch).down === true);

// ---- merging two pads ----
const latches = new Map();
const { merged, pads } = mergePads([
  makePad({ pressed: [0] }),
  { ...makePad({ index: 1, pressed: [12] }), index: 1 },
], {}, latches);
check('多手柄合并', merged.a === true && merged.up === true && pads.length === 2);

// ---- non-standard pad still usable ----
const odd = makePad({ mapping: '', id: 'USB Gamepad', pressed: [0, 1], buttonCount: 10, axes: [0.9, 0] });
const oddState = readPad(odd);
check('非标准映射仍能读键与摇杆', oddState.a && oddState.b && oddState.right);

// ---- describe ----
const desc = describePad(makePad({ id: 'Xbox Wireless Controller', mapping: 'standard' }));
check('describePad', desc.kind === 'xbox' && desc.standard === true && desc.label.includes('Xbox'));

let failed = 0;
for (const c of checks) {
  if (!c.ok) failed++;
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
}
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exitCode = failed === 0 ? 0 : 1;