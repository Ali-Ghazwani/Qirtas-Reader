/**
 * spell-tokenize.js — the words of a piece of note text the spellchecker looks at.
 *
 * Words come from Intl.Segmenter (it keeps Arabic clitics with their word: والكتاب is one
 * word). A word is checked only when it is all Arabic or all Latin letters; numbers, mixed
 * scripts, Persian/Urdu letters (no dictionary for them), code-like words (camelCase, snake_case)
 * and acronyms are left alone. An Arabic word is looked up without its tashkeel and tatweel,
 * so كَتَبَ and كـتـب are the same word as كتب.
 */

// Tashkeel, the superscript alef and the Quranic marks; tatweel.
const ARABIC_MARKS = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const ARABIC_WORD = /^[\u0621-\u063A\u0641-\u064A\u0671\u064B-\u065F\u0670\u06D6-\u06ED\u0640]+$/;
// Letters of Persian, Urdu and other languages written in Arabic script: no dictionary here.
const OTHER_ARABIC_SCRIPT = /[\u0679\u067E\u0686\u0688\u0691\u0698\u06A9\u06AF\u06BA\u06BE\u06C0-\u06C3\u06CC\u06D2\u06D3]/;
// Latin letters with single inner apostrophes (don't, O'Brien): checked in two steps.
const LATIN_WORD = /^[A-Za-z\u00C0-\u024F]['\u2019A-Za-z\u00C0-\u024F]*$/;
const BAD_APOSTROPHES = /['\u2019]{2}|['\u2019]$/;
const CODE_JOINERS = new Set(['_', '/', '\\', '@', '=', '<', '>']);
const MIN_CHARS = 2;
const MAX_CHARS = 48;

let defaultSegmenter = null;
function segmenterFor() {
  if (!defaultSegmenter && typeof Intl !== 'undefined' && Intl.Segmenter) {
    defaultSegmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
  }
  return defaultSegmenter;
}

/** The lookup form of a word: Arabic without tashkeel and tatweel; Latin as written. */
export function spellKey(word) {
  return String(word || '').normalize('NFC').replace(ARABIC_MARKS, '');
}

/** 'ar' / 'en' when the spellchecker should look at `word`, otherwise null. */
export function spellLanguage(word) {
  const text = String(word || '');
  if (ARABIC_WORD.test(text)) {
    if (OTHER_ARABIC_SCRIPT.test(text)) return null;
    const length = spellKey(text).length;
    return length >= MIN_CHARS && length <= MAX_CHARS ? 'ar' : null;
  }
  if (LATIN_WORD.test(text) && !BAD_APOSTROPHES.test(text)) {
    if (text.length < MIN_CHARS || text.length > MAX_CHARS) return null;
    if (/[a-z][A-Z]/.test(text)) return null;                  // camelCase: code
    if (text.length > 1 && text === text.toUpperCase()) return null; // ACRONYM
    return 'en';
  }
  return null;
}

/**
 * The checkable words of `text`, with document offsets (`base` is where `text` starts).
 * @returns {Array<{from:number, to:number, word:string, key:string, lang:'ar'|'en'}>}
 */
export function wordsIn(text, base = 0, segmenter = segmenterFor()) {
  const out = [];
  const source = String(text || '');
  const push = (word, index) => {
    const lang = spellLanguage(word);
    if (lang) out.push({ from: base + index, to: base + index + word.length, word, key: spellKey(word), lang });
  };
  if (segmenter) {
    const letterAt = (i) => i >= 0 && /[\p{L}\p{N}]/u.test(source.charAt(i));
    for (const part of segmenter.segment(source)) {
      if (!part.isWordLike) continue;
      // snake_case, paths, e-mail names and dotted names (file.md, a.b.c) are not prose; the
      // segmenter splits them into words, so look at what joins a word to its neighbours.
      const end = part.index + part.segment.length;
      const before = source.charAt(part.index - 1);
      const after = source.charAt(end);
      if (CODE_JOINERS.has(before) || CODE_JOINERS.has(after)) continue;
      if ((before === '.' && letterAt(part.index - 2)) || (after === '.' && letterAt(end + 1))) continue;
      push(part.segment, part.index);
    }
    return out;
  }
  // No Intl.Segmenter: letters runs (enough for both scripts here).
  const re = /[\p{L}\p{M}'\u2019\u0640]+/gu;
  let match;
  while ((match = re.exec(source)) !== null) push(match[0], match.index);
  return out;
}
