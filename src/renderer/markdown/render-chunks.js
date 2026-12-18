/**
 * render-chunks.js — where a parsed note may be cut into parts that render one at a time.
 *
 * A large note is lexed once (marked), then its top-level tokens are rendered, sanitized and
 * drawn in parts, the first part first. A part may only end where the page built from the
 * parts is the page built from the whole note: just before a block's source-line token
 * (block-direction.js), and never between a `<!-- dir: … -->` pin and the block it pins,
 * because the pin is applied to the next element of the same part, or just after a heading.
 *
 * Pure: no DOM, no marked. Unit-tested in tests/unit/render-chunks.test.js.
 */

// Top-level tokens that render nothing of their own (block-direction.js SILENT, less dirMarker,
// which pins the block after it).
const PASS_OVER = new Set(['space', 'def', 'footnoteDef']);
// Each part is drawn in its own box (app.js), so a part does not end after a token whose next
// block is styled as its sibling: a pin (applied to the next element) and a heading
// (`h1 + p` is the lede).
const KEEP_WITH_NEXT = new Set(['dirMarker', 'srcLine', 'heading']);

/** True when a part may start at tokens[i]. */
export function canSplitBefore(tokens, i) {
  if (i <= 0 || i >= tokens.length || tokens.at(i)?.type !== 'srcLine') return false;
  for (let j = i - 1; j >= 0; j--) {
    const type = tokens.at(j)?.type;
    if (PASS_OVER.has(type)) continue;
    return !KEEP_WITH_NEXT.has(type);
  }
  return false;
}

/**
 * Cut `tokens` into [from, to) ranges: the first about `firstChars` characters of source, the
 * rest about `chunkChars` each. A part grows past its size until a place it may end.
 * @returns {Array<[number, number]>} ranges that cover every token once, in order
 */
export function chunkRanges(tokens, { firstChars, chunkChars }) {
  const list = Array.isArray(tokens) ? tokens : [];
  const ranges = [];
  let start = 0;
  let size = 0;
  let limit = Math.max(1, firstChars);
  for (let i = 0; i < list.length; i++) {
    if (size >= limit && canSplitBefore(list, i)) {
      ranges.push([start, i]);
      start = i;
      size = 0;
      limit = Math.max(1, chunkChars);
    }
    size += String(list.at(i)?.raw || '').length;
  }
  if (start < list.length) ranges.push([start, list.length]);
  return ranges;
}
