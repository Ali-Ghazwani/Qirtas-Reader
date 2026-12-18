/**
 * table-frame.js — local, accessible horizontal containment for rendered Markdown tables.
 *
 * Tables are wrapped after bidi processing so their established `dir` attribute remains
 * untouched. The frame owns horizontal scrolling without allowing a wide table to widen
 * the reading/source pane.
 */

const FRAME_CLASS = 'table-frame';
const labels = {
  ar: 'جدول قابل للتمرير أفقيًا',
  en: 'Scrollable table',
};

// One observer tracks the live frames. Disconnected frames are removed on the following
// microtask (after CM6 can mount a freshly rendered widget) and on every resize callback.
const trackedFrames = new Map();
let overflowObserver = null;
let windowResizeWired = false;
let cleanupScheduled = false;

export function tableFrameLabel(locale = 'en') {
  return locale === 'ar' ? labels.ar : labels.en;
}

// Reading (layout) and writing (attribute) are separate steps so that a caller with many
// frames can do all the reads before the first write.
function frameOverflows(frame) {
  return frame.scrollWidth > frame.clientWidth + 1;
}

function setFrameFocusable(frame, overflows) {
  if (overflows) frame.setAttribute('tabindex', '0');
  else frame.removeAttribute('tabindex');
}

function untrackFrame(frame) {
  const table = trackedFrames.get(frame);
  if (overflowObserver) {
    overflowObserver.unobserve(frame);
    if (table) overflowObserver.unobserve(table);
  }
  trackedFrames.delete(frame);
}

function cleanupDisconnectedFrames() {
  trackedFrames.forEach((_, frame) => {
    if (!frame.isConnected) untrackFrame(frame);
  });
}

function scheduleDisconnectedFrameCleanup() {
  if (cleanupScheduled) return;
  cleanupScheduled = true;
  const run = () => {
    cleanupScheduled = false;
    cleanupDisconnectedFrames();
  };
  if (typeof globalThis.queueMicrotask === 'function') globalThis.queueMicrotask(run);
  else Promise.resolve().then(run);
}

function measureFrames(frames) {
  const overflows = frames.map(frameOverflows);
  frames.forEach((frame, i) => setFrameFocusable(frame, overflows.at(i)));
}

function refreshTrackedFrameOverflow() {
  cleanupDisconnectedFrames();
  measureFrames([...trackedFrames.keys()]);
}

// Only the frames the notice names (a frame, or the table in one) are measured. Measuring
// every frame on each notice laid out the parts of a large note that are kept off screen
// unlaid (content-visibility): 3.6 s for 4,000 tables when Reading mode came back.
function refreshObservedFrameOverflow(entries) {
  cleanupDisconnectedFrames();
  const frames = new Set();
  for (const { target } of entries || []) {
    const frame = trackedFrames.has(target) ? target : target && target.parentElement;
    if (frame && trackedFrames.has(frame)) frames.add(frame);
  }
  measureFrames([...frames]);
}

// The fallback when ResizeObserver is unavailable; with one, every size change is noticed.
function ensureWindowResizeListener() {
  if (windowResizeWired || overflowObserver || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  windowResizeWired = true;
  window.addEventListener('resize', refreshTrackedFrameOverflow, { passive: true });
}

function ensureOverflowObserver() {
  if (overflowObserver || typeof globalThis.ResizeObserver !== 'function') return overflowObserver;
  overflowObserver = new globalThis.ResizeObserver(refreshObservedFrameOverflow);
  return overflowObserver;
}

function observeOverflow(frame) {
  const table = frame.querySelector('table');
  const previousTable = trackedFrames.get(frame);
  if (previousTable === table) return;

  const observer = ensureOverflowObserver();
  if (observer && previousTable) observer.unobserve(previousTable);
  if (observer && !previousTable) observer.observe(frame);
  trackedFrames.set(frame, table);
  if (observer && table) observer.observe(table);
  ensureWindowResizeListener();
  scheduleDisconnectedFrameCleanup();
}

/**
 * Idempotently add an accessible local-scroll wrapper around every table below root.
 * The table itself is never re-created or assigned direction attributes here.
 */
export function wrapTablesInFrames(root, { locale = 'en' } = {}) {
  if (!root || typeof root.querySelectorAll !== 'function') return root;
  scheduleDisconnectedFrameCleanup();

  // Wrap every table first, then measure them all, then write. Measuring inside the
  // wrapping loop made the browser lay the whole note out again for each table: 1,400 tables
  // in a 2.5 MB note took 80 seconds.
  const frames = [];
  root.querySelectorAll('table').forEach((table) => {
    let frame = table.parentElement;
    if (!frame || !frame.classList.contains(FRAME_CLASS)) {
      const parent = table.parentNode;
      if (!parent) return;
      frame = table.ownerDocument.createElement('div');
      frame.className = FRAME_CLASS;
      parent.insertBefore(frame, table);
      frame.appendChild(table);
    }

    frame.setAttribute('role', 'region');
    frame.setAttribute('aria-label', tableFrameLabel(locale));
    frames.push(frame);
  });
  // A frame the ResizeObserver starts watching here is measured by its first notice,
  // before the next paint, together with the rest of the page's layout. Measuring it now made
  // the browser lay out the whole note an extra time (1.1 s for 2.5 MB). Frames it already
  // watches, or every frame without an observer, are measured now.
  const observer = ensureOverflowObserver();
  const measureNow = frames.filter((frame) => !observer || trackedFrames.get(frame) === frame.querySelector('table'));
  const overflows = measureNow.map(frameOverflows);
  measureNow.forEach((frame, i) => setFrameFocusable(frame, overflows.at(i)));
  frames.forEach(observeOverflow);

  return root;
}
