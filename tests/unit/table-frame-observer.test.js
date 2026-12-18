/**
 * @vitest-environment jsdom
 *
 * table-frame-observer.test.js — with a ResizeObserver, a new frame is measured by the
 * observer's first notice (with the rest of the page's layout), and a notice measures only the
 * frames it names. Measuring every frame on each notice laid out the parts of a large note that
 * are kept off screen unlaid (content-visibility).
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

let observers;
class FakeResizeObserver {
  constructor(callback) { this.callback = callback; this.targets = new Set(); observers.push(this); }
  observe(target) { this.targets.add(target); }
  unobserve(target) { this.targets.delete(target); }
  notify(targets) { this.callback(targets.map((target) => ({ target }))); }
}

function frameWidths(frame, clientWidth, scrollWidth) {
  const reads = { count: 0 };
  Object.defineProperty(frame, 'clientWidth', { configurable: true, get: () => { reads.count++; return clientWidth; } });
  Object.defineProperty(frame, 'scrollWidth', { configurable: true, get: () => { reads.count++; return scrollWidth; } });
  return reads;
}

let wrapTablesInFrames;
beforeEach(async () => {
  observers = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.resetModules();
  ({ wrapTablesInFrames } = await import('../../src/renderer/components/table-frame.js'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function tables(n) {
  const root = document.createElement('div');
  root.innerHTML = Array.from({ length: n }, (_, i) => `<table><tr><td>${i}</td></tr></table>`).join('');
  document.body.appendChild(root);
  return root;
}

describe('table frames with a ResizeObserver', () => {
  test('a new frame is not measured when it is wrapped: the observer is told to watch it', () => {
    const root = tables(1);
    const spy = vi.spyOn(Element.prototype, 'querySelector');
    wrapTablesInFrames(root);
    spy.mockRestore();
    const frame = root.querySelector('.table-frame');
    expect(observers).toHaveLength(1);
    expect(observers[0].targets.has(frame)).toBe(true);
    expect(observers[0].targets.has(frame.querySelector('table'))).toBe(true);
    const reads = frameWidths(frame, 100, 300);
    expect(reads.count).toBe(0);
    expect(frame.hasAttribute('tabindex')).toBe(false); // not yet measured
  });

  test('a notice measures only the frames it names (a frame, or the table in one)', () => {
    const root = tables(3);
    wrapTablesInFrames(root);
    const frames = [...root.querySelectorAll('.table-frame')];
    const reads = frames.map((frame) => frameWidths(frame, 100, 300));
    observers[0].notify([frames[0], frames[2].querySelector('table')]);
    expect(reads.map((r) => r.count > 0)).toEqual([true, false, true]);
    expect(frames.map((f) => f.getAttribute('tabindex'))).toEqual(['0', null, '0']);
  });

  test('a frame wrapped again (already watched) is measured at once', () => {
    const root = tables(1);
    wrapTablesInFrames(root);
    const frame = root.querySelector('.table-frame');
    frameWidths(frame, 100, 300);
    wrapTablesInFrames(root);
    expect(frame.getAttribute('tabindex')).toBe('0');
  });

  test('the window resize listener is not wired when an observer exists', () => {
    const add = vi.spyOn(window, 'addEventListener');
    wrapTablesInFrames(tables(1));
    expect(add.mock.calls.some(([type]) => type === 'resize')).toBe(false);
    add.mockRestore();
  });

  test('a detached frame is dropped from the observer on the next notice', () => {
    const root = tables(2);
    wrapTablesInFrames(root);
    const [first, second] = root.querySelectorAll('.table-frame');
    first.remove();
    observers[0].notify([second]);
    expect(observers[0].targets.has(first)).toBe(false);
    expect(observers[0].targets.has(second)).toBe(true);
  });
});
