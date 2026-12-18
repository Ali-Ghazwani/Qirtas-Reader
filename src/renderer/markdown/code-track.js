/**
 * code-track.js — which fenced code block is "current" for a scroll position.
 *
 * The reading view keeps ONE floating copy button that follows whichever code
 * block is in view while the reader scrolls up or down. This module holds the
 * pure decision (mirrors outline.js `activeHeading`: the last block whose top
 * has reached the viewport midline) so the rule is unit-testable without DOM.
 */

import { lastAtOrBefore } from '../components/outline.js';

/**
 * Index of the current code block, or -1 when none applies (scrolled above the
 * first block, or an empty list).
 * @param {Array<{top: number}>} blocks ascending content-coordinate tops
 * @param {number} scrollTop  scroller's content coordinate at the viewport top
 * @param {number} viewportH  visible height of the scroller
 * @param {number} [scrollHeight]  full content height; at the end of the note the midline
 *   can never reach a block in the lower half, so there the bottom edge counts.
 * @returns {number}
 */
export function activeCodeBlock(blocks, scrollTop, viewportH, scrollHeight = Infinity) {
  if (!Array.isArray(blocks) || blocks.length === 0) return -1;
  if (!Number.isFinite(scrollTop) || !Number.isFinite(viewportH) || viewportH <= 0) return -1;
  const atEnd = scrollTop + viewportH >= scrollHeight - 1;
  const mid = scrollTop + (atEnd ? viewportH : viewportH / 2);
  let idx = -1;
  for (let i = 0; i < blocks.length; i++) {
    const top = blocks[i] && typeof blocks[i].top === 'number' ? blocks[i].top : NaN;
    if (!Number.isFinite(top)) continue;
    if (top <= mid) idx = i;
    else break;
  }
  return idx;
}

/** activeCodeBlock, measuring only the blocks a binary search looks at: topAt(i) is block i's top. */
export function activeCodeBlockAt(count, topAt, scrollTop, viewportH, scrollHeight = Infinity) {
  if (!(count > 0)) return -1;
  if (!Number.isFinite(scrollTop) || !Number.isFinite(viewportH) || viewportH <= 0) return -1;
  const atEnd = scrollTop + viewportH >= scrollHeight - 1;
  return lastAtOrBefore(count, topAt, scrollTop + (atEnd ? viewportH : viewportH / 2));
}
