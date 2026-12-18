// Wall-clock checks that survive a busy machine without loosening their bounds.
//
// A unit run shares the CPU with the other Vitest workers, so one garbage-collection pause or
// scheduler stall can push a few-millisecond measurement past its bound. A real regression is
// not like that: a quadratic scan is 16x slower every time it is measured. So each check is
// measured again (up to `attempts` times) and fails only when every measurement is over the
// bound. The bounds themselves are the ones the tests always had.
import { expect } from 'vitest';

/**
 * The fastest of `runs` calls of `fn`, in milliseconds. Garbage left by earlier calls is
 * collected before each call (vitest.config.js runs the workers with --expose-gc): otherwise a
 * large input's garbage is collected inside a later measurement, and on a loaded machine a
 * linear scan measured 10 to 12 times slower for 4 times the input.
 */
export function bestOf(fn, runs = 3) {
  let min = Infinity;
  for (let i = 0; i < runs; i++) {
    if (typeof globalThis.gc === 'function') globalThis.gc();
    const t0 = performance.now();
    fn();
    min = Math.min(min, performance.now() - t0);
  }
  return min;
}

/**
 * `fn` (best of `runs`) finishes under `ceilingMs` in at least one of `attempts` measurements.
 * The first measurement is the first call, so a cold call is timed as before.
 */
export function expectFast(fn, ceilingMs, { runs = 1, attempts = 3 } = {}) {
  let ms = Infinity;
  let a = 0;
  for (; a < attempts && !(ms < ceilingMs); a++) ms = bestOf(fn, runs);
  expect(ms, `best ${ms.toFixed(1)} ms after ${a} attempt(s)`).toBeLessThan(ceilingMs);
}

/**
 * `large()` costs less than `bound` times `small()` (best of `runs` each; `small` is floored at
 * `floorMs` so a timer-resolution zero cannot divide), in at least one of `attempts`
 * measurements. `ceilingMs`, when given, bounds the large run as well. Each attempt measures
 * both sizes afresh and back to back, the way the tests always did: alternating the two sizes
 * run by run, or keeping the small time from an earlier attempt, made a loaded machine fail
 * more often, not less (measured under full CPU load).
 */
export function expectLinear(small, large, { bound = 9, floorMs = 1, runs = 3, attempts = 3, ceilingMs = Infinity } = {}) {
  let s = 0;
  let l = Infinity;
  let a = 0;
  for (; a < attempts && !(l / Math.max(s, floorMs) < bound && l < ceilingMs); a++) {
    s = bestOf(small, runs);
    l = bestOf(large, runs);
  }
  const ratio = l / Math.max(s, floorMs);
  const detail = `small ${s.toFixed(2)} ms, large ${l.toFixed(2)} ms, ${a} attempt(s)`;
  expect(l, detail).toBeLessThan(ceilingMs);
  expect(ratio, detail).toBeLessThan(bound);
}
