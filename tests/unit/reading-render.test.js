/**
 * reading-render.test.js — a long render run in steps between paints. runInSlices runs
 * steps for about the budget, then gives the page a turn; flush finishes at once; cancel drops
 * the rest; a failing step goes to onError. nextFrameTask runs one slice per frame, and keeps
 * going on a timer when no frame comes (a hidden window).
 */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { nextFrameTask, runInSlices } from '../../src/renderer/components/reading-render.js';

// A manual clock and queue: each scheduled tick waits until the test runs it.
function harness() {
  let time = 0;
  const queue = [];
  return {
    now: () => time,
    advance: (ms) => { time += ms; },
    schedule: (fn) => queue.push(fn),
    queue,
    runNext() { const fn = queue.shift(); if (fn) fn(); return !!fn; },
  };
}

describe('runInSlices', () => {
  test('nothing runs before the first scheduled tick; then steps run until the budget is spent', () => {
    const h = harness();
    const done = [];
    let n = 0;
    const run = runInSlices(() => { n++; h.advance(5); return n < 10; }, { budgetMs: 12, schedule: h.schedule, now: h.now, onDone: () => done.push(n) });
    expect(n).toBe(0);
    expect(run.active).toBe(true);
    h.runNext();
    expect(n).toBe(3); // 5 + 5 + 5 ms ≥ 12 ms
    h.runNext();
    expect(n).toBe(6);
    while (h.runNext());
    expect(n).toBe(10);
    expect(done).toEqual([10]);
    expect(run.active).toBe(false);
  });

  test('flush finishes every step now and calls onDone once', () => {
    const h = harness();
    const onDone = vi.fn();
    let n = 0;
    const run = runInSlices(() => ++n < 50, { schedule: h.schedule, now: h.now, onDone });
    run.flush();
    expect(n).toBe(50);
    expect(onDone).toHaveBeenCalledTimes(1);
    while (h.runNext());
    expect(n).toBe(50);
    expect(onDone).toHaveBeenCalledTimes(1);
    run.flush(); // nothing left
    expect(n).toBe(50);
  });

  test('cancel drops the rest: no more steps, no onDone', () => {
    const h = harness();
    const onDone = vi.fn();
    let n = 0;
    const run = runInSlices(() => { n++; h.advance(20); return true; }, { schedule: h.schedule, now: h.now, onDone });
    h.runNext();
    run.cancel();
    expect(run.active).toBe(false);
    while (h.runNext());
    run.flush();
    expect(n).toBe(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  test('a step that throws ends the run and goes to onError (not onDone)', () => {
    const h = harness();
    const onDone = vi.fn();
    const onError = vi.fn();
    const boom = new Error('part failed');
    let n = 0;
    runInSlices(() => { if (++n === 2) throw boom; return true; }, { schedule: h.schedule, now: h.now, onDone, onError });
    while (h.runNext());
    expect(onError).toHaveBeenCalledWith(boom);
    expect(onDone).not.toHaveBeenCalled();
    expect(n).toBe(2);
  });
});

describe('nextFrameTask', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  test('runs after the next frame, once, even if the timer also fires', async () => {
    vi.useFakeTimers();
    let frame = null;
    vi.stubGlobal('requestAnimationFrame', (cb) => { frame = cb; return 1; });
    vi.stubGlobal('MessageChannel', undefined); // the task after the frame is a timer here
    const fn = vi.fn();
    nextFrameTask(fn);
    expect(fn).not.toHaveBeenCalled();
    frame();
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  test('without frames (a hidden window) the timer starts it', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', () => 1); // never calls back
    vi.stubGlobal('MessageChannel', undefined);
    const fn = vi.fn();
    nextFrameTask(fn);
    await vi.advanceTimersByTimeAsync(49);
    expect(fn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  test('without requestAnimationFrame it is a plain task', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', undefined);
    vi.stubGlobal('MessageChannel', undefined);
    const fn = vi.fn();
    nextFrameTask(fn);
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
