/**
 * outline.js — document outline. Pure: finds the ATX/Setext headings of the
 * editor source and computes the scroll-synced active heading. (Heading ids come from
 * bidi.headingSlugs.)
 */
import { parseFrontMatter } from '../markdown/frontmatter.js';

const ATX_OPEN = /^ {0,3}(#{1,6})(?=[ \t\r]|$)/; // \r: a CRLF line ending is not heading text

/**
 * Parse one line as a CommonMark ATX heading (spec 0.31.2 §4.2): 1–6 `#`, then a space/tab or the
 * end of the line, up to three spaces of indentation. The optional closing `#` run is dropped only
 * when a space/tab (or the content start) precedes it. A single left-to-right scan: the
 * regex `(.+?)[ \t]*#*[ \t]*$` backtracks cubically on trailing whitespace (`# Title` +
 * 2500 spaces freezes the renderer for 13.6 s).
 * @param {string} line
 * @returns {{level:number, text:string}|null}
 */
export function parseAtxHeading(line) {
  if (typeof line !== 'string') return null;
  const open = ATX_OPEN.exec(line);
  if (!open) return null;
  let text = line.slice(open[0].length).trim(); // String.prototype.trim is linear; also drops a CR
  let close = text.length;
  while (text[close - 1] === '#') close--; // index -1 reads undefined and stops the scan
  // a closing run counts only when it is the whole content or follows a space/tab
  if (close === 0 || text[close - 1] === ' ' || text[close - 1] === '\t') text = text.slice(0, close).trim();
  return { level: open[1].length, text };
}


// The CommonMark fence rule (as bidi.js proseText): a fence closes only on a line of the
// same character, at least as long, with nothing after it; a backtick opener's info string has no
// backtick. A toggle on any fence line let ```` be closed by ``` and ``` by ~~~.
const FENCE_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^[ \t]{0,3}(`{3,}|~{3,})\s*$/;
/**
 * The fenced-code state after `line`, given the state before it: null outside code, else the
 * open fence ({ch, len}). A line is code (or a fence line) when the state before or after it is set.
 */
export function fenceAfter(line, fence) {
  if (fence) {
    const close = FENCE_CLOSE.exec(line);
    return close && close[1][0] === fence.ch && close[1].length >= fence.len ? null : fence;
  }
  const open = FENCE_OPEN.exec(line);
  if (!open || (open[1][0] === '`' && open[2].includes('`'))) return null;
  return { ch: open[1][0], len: open[1].length };
}

/**
 * Exact source records for ATX and Setext headings, excluding front matter (which Reading does
 * not render) and fenced code. `pos` is an offset in the whole note.
 */
export function sourceHeadingPositions(md) {
  const whole = String(md || '');
  const { body } = parseFrontMatter(whole);
  const lines = body.split('\n');
  const starts = [];
  let off = whole.length - body.length;
  for (const line of lines) { starts.push(off); off += line.length + 1; }
  const out = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const before = fence;
    fence = fenceAfter(line, fence);
    if (before || fence) continue;
    const atx = parseAtxHeading(line);
    if (atx) {
      out.push({ pos: starts[i], level: atx.level, text: atx.text });
      continue;
    }
    const setext = i + 1 < lines.length && /^[ \t]{0,3}(=+|-+)[ \t]*$/.exec(lines[i + 1]);
    if (line.trim() && setext) {
      out.push({ pos: starts[i], level: setext[1][0] === '=' ? 1 : 2, text: line.trim() });
      i++;
    }
  }
  return out;
}

/**
 * Index of the active heading for a given scroll position (scroll-sync).
 * @param {number} scrollTop
 * @param {number[]} offsets  heading offsetTops, ascending
 * @returns {number} index of the last heading at/above scrollTop (>=0)
 */
export function activeHeading(scrollTop, offsets) {
  if (!Array.isArray(offsets) || offsets.length === 0) return -1;
  let idx = 0;
  for (let i = 0; i < offsets.length; i++) {
    if (offsets[i] <= scrollTop + 1) idx = i; else break;
  }
  return idx;
}

/**
 * The last index i in [0, count) with at(i) <= limit, by binary search, or -1. `at` must not
 * decrease with i (positions in document order). The scroll handlers measured every
 * heading and code block on each scroll event; with the parts of a large note left unlaid
 * (content-visibility) that laid the whole note out. This measures about log2(count) of them.
 */
export function lastAtOrBefore(count, at, limit) {
  let lo = 0;
  let hi = count - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (at(mid) <= limit) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

/** activeHeading, measuring only the headings the search looks at: offsetAt(i) is heading i's offset. */
export function activeHeadingAt(scrollTop, count, offsetAt) {
  if (!(count > 0)) return -1;
  return Math.max(0, lastAtOrBefore(count, offsetAt, scrollTop + 1));
}

/**
 * The source position of each rendered heading: the source heading at the same index when the
 * texts match, else the first unused one with that text, else the one at the index. `norm`
 * normalizes both texts. One pass over each list.
 */
export function alignHeadings(srcHeads, texts, norm) {
  const used = new Set();
  const byText = new Map(); // normalized text → { list of indexes, next to try }
  srcHeads.forEach((head, k) => {
    const key = norm(head.text);
    if (!byText.has(key)) byText.set(key, { list: [], next: 0 });
    byText.get(key).list.push(k);
  });
  const take = (k) => { used.add(k); return srcHeads[k].pos; };
  return texts.map((text, i) => {
    const key = norm(text);
    const free = srcHeads[i] && !used.has(i);
    if (free && norm(srcHeads[i].text) === key) return take(i);
    const same = byText.get(key);
    if (same) {
      while (same.next < same.list.length && used.has(same.list[same.next])) same.next += 1;
      if (same.next < same.list.length) return take(same.list[same.next]);
    }
    return free ? take(i) : null;
  });
}
