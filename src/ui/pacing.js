// Frame pacing.
//
// A Game Boy LCD refreshes at 59.7275 Hz regardless of the display's refresh
// rate. Scheduling "one frame per requestAnimationFrame" breaks on 30 Hz
// screens (half speed) and on 120/144 Hz screens (double speed). Instead we
// accumulate elapsed time into fractional frames and run however many are due.

export const GB_FPS = 59.7275;

export function advanceFrames(dtMs, speed = 1, acc = 0, maxCatchUp = 4) {
  const rate = GB_FPS * Math.max(0.25, Math.min(Number(speed) || 1, 4));
  const elapsed = Math.max(0, Math.min(Number(dtMs) || 0, 250));
  let nextAcc = acc + (elapsed / 1000) * rate;
  let frames = Math.floor(nextAcc);
  if (frames > maxCatchUp) {
    // A very long stall: don't try to replay everything, just resync.
    frames = maxCatchUp;
    nextAcc = 0;
  } else {
    nextAcc -= frames;
  }
  return { frames, acc: nextAcc };
}