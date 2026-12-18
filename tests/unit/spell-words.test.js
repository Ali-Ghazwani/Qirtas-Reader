/**
 * spell-words.test.js — what main and the spellcheck process accept as a word.
 */
import { describe, test, expect } from 'vitest';
import { DICTIONARIES, MAX_WORD_CHARS, isSpellWord, languageOf } from '../../src/main/spell/spell-words.js';

describe('isSpellWord', () => {
  test('letters with their marks and inner joiners', () => {
    for (const word of ['hello', "don't", 'O’Brien', 'well-known', 'كتاب', 'كَتَبَ', 'كـتـب', 'می‌خواهم', 'Éclair']) {
      expect(isSpellWord(word), word).toBe(true);
    }
  });

  test('refuses anything else', () => {
    for (const bad of ['', ' ', 'two words', 'abc1', '-dash', "'quote", 'a/b', 'a.b', '<b>', 'a​', null, undefined, 5, {}, ['a']]) {
      expect(isSpellWord(bad), String(bad)).toBe(false);
    }
  });

  test('at most 64 characters (code points)', () => {
    expect(MAX_WORD_CHARS).toBe(64);
    expect(isSpellWord('a'.repeat(64))).toBe(true);
    expect(isSpellWord('a'.repeat(65))).toBe(false);
    expect(isSpellWord('𝒜'.repeat(64))).toBe(true); // astral letters count once each
  });
});

describe('languageOf', () => {
  test('Arabic script, Latin script, or neither', () => {
    expect(languageOf('كتاب')).toBe('ar');
    expect(languageOf('hello')).toBe('en');
    expect(languageOf('café')).toBe('en');
    expect(languageOf('helloكتاب')).toBeNull();
    expect(languageOf('Привет')).toBeNull();
    expect(languageOf('')).toBeNull();
    expect(languageOf(null)).toBeNull();
  });
});

describe('DICTIONARIES', () => {
  test('one bundled dictionary per language', () => {
    expect([...DICTIONARIES.keys()]).toEqual(['ar', 'en']);
    expect(DICTIONARIES.get('ar')).toEqual({ aff: 'ar.aff', dic: 'ar.dic' });
    expect(DICTIONARIES.get('en')).toEqual({ aff: 'en_US.aff', dic: 'en_US.dic' });
  });
});
