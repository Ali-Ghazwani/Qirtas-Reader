/**
 * spelling-words-store.js — the personal dictionary (words the user added with "Add to
 * dictionary"), owned by main.
 *
 * Storage: <userData>/spelling-words.json
 *   { version: 1, words: ["…", …] }   sorted, unique, at most MAX_WORDS
 *
 * Same shape as reading-stats-store.js: missing or foreign files read as empty, a damaged file
 * is moved aside before anything replaces it, and saving is refused while an unreadable one is
 * still in place. Local only: the file never leaves the user's profile.
 */

'use strict';

const { atomicWriteJson, readJsonFileChecked, setAsideCorruptFile } = require('./json-store');
const { isSpellWord } = require('./spell/spell-words');

const WORDS_VERSION = 1;
const MAX_WORDS = 5000;

function sanitizeWords(raw) {
  if (!Array.isArray(raw)) return new Set();
  return new Set(raw.filter(isSpellWord).slice(0, MAX_WORDS));
}

function createSpellingWordsStore({ fs, path, userDataDir, now = () => new Date() } = {}) {
  const file = path.join(userDataDir, 'spelling-words.json');
  let words = new Set();
  let loaded = false;
  let writable = true;

  function load() {
    if (loaded) return words;
    loaded = true;
    const read = readJsonFileChecked(fs, file, (value) => value && value.version === WORDS_VERSION);
    if (read.status === 'corrupt') writable = setAsideCorruptFile(fs, file, now()) !== null;
    if (read.status === 'unreadable') writable = false;
    if (read.status === 'ok') words = sanitizeWords(read.value.words);
    return words;
  }

  const sorted = () => [...words].sort();

  function persist() {
    return atomicWriteJson(fs, file, JSON.stringify({ version: WORDS_VERSION, words: sorted() }));
  }

  // One change, kept only when it reached the disk (memory and file never disagree).
  function change(word, apply, undo) {
    if (!isSpellWord(word)) return { error: 'invalid-word' };
    load();
    if (!writable) return { error: 'store-unreadable' };
    if (!apply()) return { ok: true, words: sorted() };
    const written = persist();
    if (written.error) {
      undo();
      return written;
    }
    return { ok: true, words: sorted() };
  }

  return {
    file,
    MAX_WORDS,
    list: () => { load(); return sorted(); },
    add: (word) => {
      if (isSpellWord(word) && !load().has(word) && words.size >= MAX_WORDS) return { error: 'dictionary-full' };
      return change(word, () => !words.has(word) && !!words.add(word), () => words.delete(word));
    },
    remove: (word) => change(word, () => words.delete(word), () => words.add(word)),
  };
}

module.exports = { WORDS_VERSION, MAX_WORDS, sanitizeWords, createSpellingWordsStore };
