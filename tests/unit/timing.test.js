// The re-measuring timing checks (timing.js) must still fail on a real regression and
// must not fail on a single stall. Stalls are simulated with a busy wait, which lasts at least
// as long as asked; the margins against the bounds are wide so a loaded machine cannot flip them.
import { describe, test, expect } from 'vitest';
import { bestOf, expectFast, expectLinear } from '../helpers/timing.js';

const spin = (ms) => { const end = performance.now() + ms; while (performance.now() < end) { /* busy */ } };
let _sink = 0;
const quadratic = (n) => () => { for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) _sink += i ^ j; };
const linear = (n) => () => { for (let i = 0; i < n * 64; i++) _sink += i; };

describe('timing helpers', { timeout: 60000 }, () => {
  test('the unit workers can collect garbage between timed runs (vitest.config.js execArgv)', () => {
    expect(typeof globalThis.gc).toBe('function');
  });

  test('bestOf returns the fastest run', () => {
    let call = 0;
    const ms = bestOf(() => { call += 1; if (call === 1) spin(300); }, 3);
    expect(call).toBe(3);
    expect(ms).toBeLessThan(300);
  });

  test('expectFast fails when every measurement is over the ceiling', () => {
    expect(() => expectFast(() => spin(20), 5)).toThrow();
  });

  test('expectFast passes when only the first measurement stalls', () => {
    let call = 0;
    expect(() => expectFast(() => { call += 1; if (call === 1) spin(300); }, 200)).not.toThrow();
    expect(call).toBeGreaterThanOrEqual(2);
  });

  test('expectLinear fails on quadratic work (64x for 8x the input)', () => {
    expect(() => expectLinear(quadratic(1000), quadratic(8000), { bound: 9 })).toThrow();
  });

  test('expectLinear passes on linear work', () => {
    expect(() => expectLinear(linear(400000), linear(1600000), { bound: 9 })).not.toThrow();
  });

  test('expectLinear passes when only the first measurement stalls', () => {
    let call = 0;
    const large = () => { call += 1; spin(call === 1 ? 1000 : 20); };
    expect(() => expectLinear(() => spin(20), large, { bound: 9, runs: 1 })).not.toThrow();
  });

  test('expectLinear also enforces the absolute ceiling', () => {
    expect(() => expectLinear(() => spin(10), () => spin(20), { bound: 9, ceilingMs: 5 })).toThrow();
  });
});
