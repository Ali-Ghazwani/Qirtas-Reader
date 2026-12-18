/**
 * spell-tokenize.test.js — which words of a note the spellchecker looks at, and the
 * key each is looked up by.
 */
import { describe, test, expect } from 'vitest';
import fc from 'fast-check';
import { spellKey, spellLanguage, wordsIn } from '../../src/renderer/editor/spell-tokenize.js';

const words = (text, base, segmenter) => wordsIn(text, base, segmenter).map((t) => t.word);

describe('spellKey', () => {
  test('drops tashkeel, the superscript alef and tatweel from Arabic', () => {
    expect(spellKey('كَتَبَ')).toBe('كتب');
    expect(spellKey('كـتـب')).toBe('كتب');
    expect(spellKey('هٰذا')).toBe('هذا');
  });

  test('keeps Latin words as written (NFC)', () => {
    expect(spellKey('Hello')).toBe('Hello');
    expect(spellKey('café')).toBe('café');
  });

  test('takes anything', () => {
    expect(spellKey(null)).toBe('');
    expect(spellKey(undefined)).toBe('');
  });
});

describe('spellLanguage', () => {
  test('Arabic and English words', () => {
    expect(spellLanguage('والكتاب')).toBe('ar');
    expect(spellLanguage('كَتَبَ')).toBe('ar');
    expect(spellLanguage('hello')).toBe('en');
    expect(spellLanguage("don't")).toBe('en');
    expect(spellLanguage('O’Brien')).toBe('en');
    expect(spellLanguage('Éclair')).toBe('en');
  });

  test('leaves alone what no dictionary here covers', () => {
    expect(spellLanguage('پژوهش')).toBeNull();   // Persian letters
    expect(spellLanguage('گھر')).toBeNull();     // Urdu letters
    expect(spellLanguage('abc123')).toBeNull();
    expect(spellLanguage('helloعالم')).toBeNull(); // mixed scripts
    expect(spellLanguage('Привет')).toBeNull();
    expect(spellLanguage('')).toBeNull();
    expect(spellLanguage(null)).toBeNull();
  });

  test('code-like words and acronyms are not prose', () => {
    expect(spellLanguage('camelCase')).toBeNull();
    expect(spellLanguage('getElementById')).toBeNull();
    expect(spellLanguage('NASA')).toBeNull();
    expect(spellLanguage('Hello')).toBe('en');
  });

  test('apostrophes only inside a word, one at a time', () => {
    expect(spellLanguage("don''t")).toBeNull();
    expect(spellLanguage("dogs'")).toBeNull();
    expect(spellLanguage("'quote")).toBeNull();
  });

  test('two to 48 letters', () => {
    expect(spellLanguage('a')).toBeNull();
    expect(spellLanguage('ب')).toBeNull();
    expect(spellLanguage('ab')).toBe('en');
    expect(spellLanguage('a'.repeat(48))).toBe('en');
    expect(spellLanguage('a'.repeat(49))).toBeNull();
    expect(spellLanguage('ب'.repeat(49))).toBeNull();
    // tashkeel does not count toward the length
    expect(spellLanguage('بَ')).toBeNull();
  });

  test('a long run of apostrophes and letters answers fast (no backtracking)', () => {
    const start = performance.now();
    expect(spellLanguage(`${"a'".repeat(5000)}''`)).toBeNull();
    expect(performance.now() - start).toBeLessThan(200);
  });
});

describe('wordsIn', () => {
  test('words with document offsets, key and language', () => {
    expect(wordsIn('hello كَتَبَ', 10)).toEqual([
      { from: 10, to: 15, word: 'hello', key: 'hello', lang: 'en' },
      { from: 16, to: 22, word: 'كَتَبَ', key: 'كتب', lang: 'ar' },
    ]);
  });

  test('the segmenter keeps Arabic clitics with their word', () => {
    expect(words('ذهب والكتاب معه')).toEqual(['ذهب', 'والكتاب', 'معه']);
  });

  test('snake_case, paths, e-mail names and dotted names are skipped', () => {
    expect(words('some_name and src/main here')).toEqual(['and', 'here']);
    expect(words('mail user@example please')).toEqual(['mail', 'please']);
    expect(words('open readme.md now. Then stop.')).toEqual(['open', 'now', 'Then', 'stop']);
    expect(words('a=b <tag> x')).toEqual([]);
  });

  test('numbers and punctuation are not words', () => {
    expect(words('2026, 3.14 — !!')).toEqual([]);
  });

  test('without Intl.Segmenter: letter runs', () => {
    expect(wordsIn('hello world', 0, null).map((t) => [t.from, t.word])).toEqual([[0, 'hello'], [6, 'world']]);
    expect(words('كتاب جميل', 0, null)).toEqual(['كتاب', 'جميل']);
  });

  test('every word is a slice of the text at its offsets', () => {
    fc.assert(fc.property(fc.string({ maxLength: 80 }), fc.nat(1000), (text, base) => {
      for (const token of wordsIn(text, base)) {
        expect(text.slice(token.from - base, token.to - base)).toBe(token.word);
        expect(spellLanguage(token.word)).toBe(token.lang);
      }
    }));
  });
});
