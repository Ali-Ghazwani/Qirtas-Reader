/**
 * spell-words.js — what the spellchecker accepts as a word, and which dictionary a word
 * belongs to. Shared by main (IPC validation, the personal dictionary) and the spellcheck
 * utility process. Pure: no I/O.
 */

'use strict';

const MAX_WORD_CHARS = 64;
// Letters (with their marks) and the joiners a word may hold: apostrophes for English
// (don't, O'Brien) and the tatweel/ZWNJ that Arabic text carries.
const WORD = /^[\p{L}\p{M}][\p{L}\p{M}'\u2019\u0640\u200C-]*$/u;
const ARABIC = /\p{Script=Arabic}/u;
const LATIN = /\p{Script=Latin}/u;

/** A word the spellchecker takes: letters only, at most 64 characters. */
function isSpellWord(value) {
  if (typeof value !== 'string' || value === '') return false;
  if ([...value].length > MAX_WORD_CHARS) return false;
  return WORD.test(value);
}

/** 'ar' for an Arabic-script word, 'en' for a Latin one, null for anything else. */
function languageOf(word) {
  const text = String(word || '');
  if (ARABIC.test(text)) return LATIN.test(text) ? null : 'ar';
  return LATIN.test(text) ? 'en' : null;
}

/** The bundled dictionaries, by language (files in resources/spell). */
const DICTIONARIES = new Map([
  ['ar', { aff: 'ar.aff', dic: 'ar.dic' }],
  ['en', { aff: 'en_US.aff', dic: 'en_US.dic' }],
]);

module.exports = { MAX_WORD_CHARS, isSpellWord, languageOf, DICTIONARIES };
