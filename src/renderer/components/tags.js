/**
 * tags.js — pure #tag extraction for the tags pane.
 *
 * A tag is a `#` preceded by start-of-string or whitespace, followed by one or
 * more Unicode letters/numbers/underscore/hyphen; after the first, also marks (harakat) and
 * ZWNJ/ZWJ. This is the single source of
 * truth for tag parsing (tagWords); app.js uses extractTagsFromFiles.
 *
 * Code (fenced blocks, inline code spans, math) is not prose and holds no tags, and
 * neither are numbers (`#123`) or colours (`#fff`, `#1F1B16`).
 */
import { proseText } from '../bidi.js';

const NUMBER = /^\p{N}+$/u;
const HEX = /^(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

// A hex-looking word is a colour when it has a digit or is one repeated letter (#fff);
// words such as #add, #decade or #facade stay tags.
function isTag(word) {
  if (NUMBER.test(word)) return false;
  if (HEX.test(word) && (/\d/.test(word) || new Set(word.toLowerCase()).size === 1)) return false;
  return true;
}

function* tagWords(content) {
  const text = proseText(content || '');
  // After its first character a tag may hold marks (Arabic harakat) and the joiners ZWNJ
  // (the Persian half-space) and ZWJ; bidi-dom.js RUN uses the same characters.
  const re = /(?:^|\s)#([\p{L}\p{N}_-][\p{L}\p{N}\p{M}_\u200C\u200D-]*)/gu; // per call: a shared global regex keeps lastIndex
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const word = m[1].replace(/[\u200C\u200D]+$/u, ''); // a joiner at the end joins nothing
    if (isTag(word)) yield word;
  }
}

// renderTree triggers this on every expand/collapse — a full-content regex
// rescan per click. Cache each file's UNIQUE tag list keyed by its content (WeakMap, dies
// with the file object), and dedupe file indices with a last-element check (indices arrive
// in encounter order) instead of Array.includes.
const perFileTags = new WeakMap();

function tagsOf(file) {
  const content = file && typeof file.content === 'string' ? file.content : '';
  const cached = perFileTags.get(file);
  if (cached && cached.content === content) return cached.tags;
  const unique = [];
  const seen = new Set();
  for (const tag of tagWords(content)) {
    if (!seen.has(tag)) { seen.add(tag); unique.push(tag); }
  }
  perFileTags.set(file, { content, tags: unique });
  return unique;
}

/**
 * Map each tag to the indices of the files that contain it (cached per file content).
 * @param {Array<{content?: string}>} files
 * @returns {Object<string, number[]>} tag → unique file indices (in encounter order)
 */
export function extractTagsFromFiles(files) {
  const tagMap = new Map();
  (files || []).forEach((f, i) => {
    for (const tag of tagsOf(f)) {
      if (!tagMap.has(tag)) tagMap.set(tag, []);
      const idxs = tagMap.get(tag);
      if (idxs[idxs.length - 1] !== i) idxs.push(i); // O(1) dedup
    }
  });
  return Object.fromEntries(tagMap);
}
