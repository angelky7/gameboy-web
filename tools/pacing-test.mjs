#!/usr/bin/env node
// Frame pacing tests: the emulator must deliver ~59.73 emulated frames per
// second no matter whether the display runs at 30, 60, 90, 120 or 144 Hz.
//
//   node tools/pacing-test.mjs

import { advanceFrames, GB_FPS } from '../src/ui/pacing.js';

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
}

function simulate(hz, seconds, speed = 1) {
  const dt = 1000 / hz;
  const ticks = Math.round(hz * seconds);
  let acc = 0;
  let frames = 0;
  for (let i = 0; i < ticks; i++) {
    const step = advanceFrames(dt, speed, acc);
    acc = step.acc;
    frames += step.frames;
  }
  return { frames, expected: GB_FPS * speed * seconds, acc };
}

for (const hz of [30, 50, 60, 90, 120, 144, 165]) {
  const { frames, expected } = simulate(hz, 10);
  const ratio = frames / expected;
  check(`${hz}Hz 刷新率下仍约 59.73 fps`, Math.abs(ratio - 1) < 0.01 || Math.abs(ratio - 1) < 2 / expected,
    `${frames} 帧 / 期望 ${expected.toFixed(1)}（比例 ${ratio.toFixed(4)}）`);
}

const turbo = simulate(60, 10, 2);
check('2x 加速时约 119.46 fps', Math.abs(turbo.frames / (GB_FPS * 2 * 10) - 1) < 0.01,
  `${turbo.frames} 帧`);

const slow = simulate(10, 5);
check('10Hz 卡顿时每 tick 追帧不超过上限', slow.frames <= 4 * 50, `${slow.frames} 帧`);

// Long stall: one 5s gap must not replay 5 seconds of frames.
const stall = advanceFrames(5000, 1, 0);
check('长时间停滞后不过度追帧', stall.frames === 4 && stall.acc === 0, JSON.stringify(stall));

// Normal 60 Hz: over a second it must be 59–60 frames, never more than 1/tick.
let acc = 0; let frames60 = 0; let maxTick = 0;
for (let i = 0; i < 60; i++) {
  const s = advanceFrames(1000 / 60, 1, acc);
  acc = s.acc;
  frames60 += s.frames;
  maxTick = Math.max(maxTick, s.frames);
}
check('60Hz 每秒 59–60 帧且每 tick ≤1', frames60 >= 59 && frames60 <= 60 && maxTick <= 1,
  `${frames60} 帧，单 tick 最大 ${maxTick}`);

// 120 Hz alternates 1,0,1,0 on average.
acc = 0; let sum = 0;
for (let i = 0; i < 120; i++) { const s = advanceFrames(1000 / 120, 1, acc); acc = s.acc; sum += s.frames; }
check('120Hz 一秒约 59–60 帧', sum === 59 || sum === 60, `${sum}`);

check('非数字 dt 安全', advanceFrames(undefined, 1, 0).frames === 0);

let failed = 0;
for (const c of checks) {
  if (!c.ok) failed++;
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
}
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exitCode = failed === 0 ? 0 : 1;