/**
 * reading-render.js — runs a long render in steps between paints.
 *
 * `step()` does one unit of work and returns false when nothing is left. Steps run back to
 * back for about `budgetMs`, then the page gets a turn (input, layout, paint) before the next
 * slice. `flush()` finishes the rest at once (a caller that needs the whole page now: find,
 * the outline, a highlight); `cancel()` drops it (another note is drawn). A step that throws
 * ends the run and goes to `onError`.
 */

// A macrotask without setTimeout's 4 ms clamp on nested timers.
function postTask(fn) {
  if (typeof globalThis.MessageChannel === 'function') {
    const channel = new globalThis.MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); fn(); };
    channel.port2.postMessage(null);
    return;
  }
  setTimeout(fn, 0);
}

// One slice per frame: the next slice runs just after the next paint. Back-to-back tasks let
// a dozen parts pile up before the browser drew a frame, and that frame then laid them all
// out at once (200+ ms). A hidden window gets no frames: the timer keeps the work going.
const FRAME_WAIT_MS = 50;
export function nextFrameTask(fn) {
  if (typeof globalThis.requestAnimationFrame !== 'function') { postTask(fn); return; }
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    clearTimeout(timer);
    postTask(fn);
  };
  const timer = setTimeout(start, FRAME_WAIT_MS);
  globalThis.requestAnimationFrame(start);
}
const defaultSchedule = nextFrameTask;

const defaultNow = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

export function runInSlices(step, { budgetMs = 12, schedule = defaultSchedule, now = defaultNow, onDone = () => {}, onError = null } = {}) {
  let state = 'running'; // 'running' | 'done' | 'cancelled'
  const end = (error) => {
    state = 'done';
    if (error === undefined) onDone();
    else if (onError) onError(error);
    else throw error;
  };
  const runUntil = (deadline) => {
    try {
      for (;;) {
        if (state !== 'running') return;
        if (!step()) { end(); return; }
        if (now() >= deadline) break;
      }
    } catch (error) {
      end(error);
      return;
    }
    schedule(tick);
  };
  function tick() {
    if (state === 'running') runUntil(now() + budgetMs);
  }
  schedule(tick);
  return {
    get active() { return state === 'running'; },
    flush() { if (state === 'running') runUntil(Infinity); },
    cancel() { if (state === 'running') state = 'cancelled'; },
  };
}
