import { parseFrontMatter, frontMatterDirection } from '../markdown/frontmatter.js';
import { resolveBlockDirection } from '../bidi.js';
import { markerDirection } from '../markdown/block-direction.js';
import { fenceAfter } from './outline.js';

const WORDS_PER_MINUTE = 220;
const STRONG_LETTER = /\p{L}/u;

// Large notes (large-file mode): splitting every line and voting on every block of a 100 MB note
// costs seconds and hundreds of MB, and the Inspector asks again on each pause in typing. Above
// SAMPLE_ABOVE characters the direction vote reads three slices of the text (start, middle, end).
// The word count is always exact (it was an estimate there, shown as exact), from one scan
// that builds no array (100 MB: about 0.25 s, against 1.2 s and 1.3 GB for a match array).
export const SAMPLE_ABOVE = 2_000_000;
const SAMPLE_PART = 200_000;
const NEWLINES = String.fromCharCode(10, 10); // a blank line between the slices
function sampleOf(text) {
  const mid = Math.floor(text.length / 2) - SAMPLE_PART / 2;
  const parts = [text.slice(0, SAMPLE_PART), text.slice(mid, mid + SAMPLE_PART), text.slice(text.length - SAMPLE_PART)];
  return parts.join(NEWLINES);
}

export function wordCount(text) {
  const { body } = parseFrontMatter(text == null ? '' : text);
  return bodyWordCount(body);
}

// The code units /\s/ matches (checked against it for all 65 536).
function isSpace(code) {
  return code === 32 || (code >= 9 && code <= 13) || code === 0xA0 || code === 0x1680
    || (code >= 0x2000 && code <= 0x200A) || code === 0x2028 || code === 0x2029 || code === 0x202F
    || code === 0x205F || code === 0x3000 || code === 0xFEFF;
}

/** Words (runs of non-space, as /\S+/g) in a note body whose front matter is already stripped. */
let lastCounted = { text: '', words: 0 }; // the status bar asks again on each pause in typing
export function bodyWordCount(body) {
  const text = String(body);
  if (text === lastCounted.text) return lastCounted.words;
  let words = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i++) {
    const space = isSpace(text.charCodeAt(i));
    if (!space && !inWord) words++;
    inWord = !space;
  }
  lastCounted = { text, words };
  return words;
}

export function readMinutes(words) {
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

function votingBlocks(body) {
  const blocks = [];
  let fence = null; // The outline's fence rule: a fence closes on its own kind and length
  let current = [];
  const flush = () => {
    if (current.length) blocks.push(current.join('\n'));
    current = [];
  };
  for (const line of body.split(/\r?\n/)) {
    const before = fence;
    fence = fenceAfter(line, fence);
    if (!before !== !fence) {
      flush(); // a fence opens or closes
    } else if (fence || markerDirection(line)) {
      continue; // code, and pin lines (markup, not prose)
    } else if (line.trim() === '') {
      flush();
    } else {
      current.push(line);
    }
  }
  flush();
  return blocks.filter((block) => STRONG_LETTER.test(block));
}

export function fileDirKind(text, forced = null) {
  if (forced === 'rtl' || forced === 'ltr') return forced;
  const whole = text == null ? '' : String(text);
  const { data, body } = parseFrontMatter(whole.length > SAMPLE_ABOVE ? sampleOf(whole) : whole);
  const declared = frontMatterDirection(data);
  if (declared) return declared;
  let rtl = 0;
  let ltr = 0;
  for (const block of votingBlocks(body)) {
    if (resolveBlockDirection(block) === 'rtl') rtl += 1;
    else ltr += 1;
  }
  if (rtl >= 2 && ltr >= 2) return 'mixed';
  return rtl > ltr ? 'rtl' : 'ltr';
}

export function outlineNumbers(levels) {
  if (!levels.length) return [];
  const base = Math.min(...levels);
  let counters = [];
  return levels.map((level) => {
    const depth = level - base;
    const next = counters.slice(0, depth + 1);
    while (next.length < depth + 1) next.push(0);
    next.push(next.pop() + 1);
    counters = next;
    return next.filter(Boolean).join('.');
  });
}

export function crumbSegments(rootName, filePath) {
  const parts = String(filePath || '').split(/[\\/]+/).filter(Boolean);
  return (rootName ? [rootName] : []).concat(parts);
}

export function fileMeta(file) {
  const content = file.content || '';
  const forced = file.forcedDir ?? null;
  const cached = file._meta;
  if (cached && cached.src === content && cached.forced === forced) return cached;
  const words = wordCount(content);
  const meta = { src: content, forced, words, minutes: readMinutes(words), dir: fileDirKind(content, forced) };
  file._meta = meta;
  return meta;
}

export function shelfRatio(entries, key) {
  const entry = Array.isArray(entries) ? entries.find((e) => e.key === key) : null;
  const ratio = entry ? Number(entry.ratio) : 0;
  return Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
}
