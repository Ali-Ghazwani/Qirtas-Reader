/**
 * spelling-words-store.test.js — the personal dictionary in <userData>/spelling-words.json.
 * Runs against a real temporary folder.
 */
import { afterEach, beforeEach, describe, test, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MAX_WORDS, WORDS_VERSION, createSpellingWordsStore, sanitizeWords } from '../../src/main/spelling-words-store.js';

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qirtas-words-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const store = (fsImpl = fs) => createSpellingWordsStore({ fs: fsImpl, path, userDataDir: dir, now: () => new Date(Date.UTC(2026, 9, 27)) });
const fileOf = () => path.join(dir, 'spelling-words.json');
const onDisk = () => JSON.parse(fs.readFileSync(fileOf(), 'utf8'));

describe('spelling words store', () => {
  test('a fresh profile has no words and writes nothing', () => {
    expect(store().list()).toEqual([]);
    expect(fs.existsSync(fileOf())).toBe(false);
  });

  test('add and remove persist, sorted and unique', () => {
    const words = store();
    expect(words.add('Qirtas')).toEqual({ ok: true, words: ['Qirtas'] });
    expect(words.add('قرطاس')).toEqual({ ok: true, words: ['Qirtas', 'قرطاس'] });
    expect(words.add('Qirtas')).toEqual({ ok: true, words: ['Qirtas', 'قرطاس'] });
    expect(onDisk()).toEqual({ version: WORDS_VERSION, words: ['Qirtas', 'قرطاس'] });
    expect(words.remove('Qirtas')).toEqual({ ok: true, words: ['قرطاس'] });
    expect(words.remove('missing')).toEqual({ ok: true, words: ['قرطاس'] });
    expect(store().list()).toEqual(['قرطاس']);
  });

  test('refuses what is not a word', () => {
    const words = store();
    for (const bad of ['', 'two words', 'a1', null, 7, 'x'.repeat(65)]) {
      expect(words.add(bad)).toEqual({ error: 'invalid-word' });
      expect(words.remove(bad)).toEqual({ error: 'invalid-word' });
    }
    expect(fs.existsSync(fileOf())).toBe(false);
  });

  test('a full dictionary refuses a new word but still takes a known one', () => {
    const many = Array.from({ length: MAX_WORDS }, (_, i) => `w${'abcdefghij'[i % 10]}${'abcdefghij'[Math.floor(i / 10) % 10]}${'abcdefghij'[Math.floor(i / 100) % 10]}${'abcdefghij'[Math.floor(i / 1000)]}`);
    fs.writeFileSync(fileOf(), JSON.stringify({ version: 1, words: many }));
    const words = store();
    expect(words.list()).toHaveLength(MAX_WORDS);
    expect(words.add('another')).toEqual({ error: 'dictionary-full' });
    expect(words.add(many[0]).ok).toBe(true);
  });

  test('foreign entries in the file are dropped on read', () => {
    fs.writeFileSync(fileOf(), JSON.stringify({ version: 1, words: ['ok', 'not ok', 3, null, 'ok'] }));
    expect(store().list()).toEqual(['ok']);
    expect(sanitizeWords('nope').size).toBe(0);
  });

  test('a damaged file is set aside before anything replaces it', () => {
    fs.writeFileSync(fileOf(), '{ not json');
    const words = store();
    expect(words.list()).toEqual([]);
    expect(words.add('word')).toEqual({ ok: true, words: ['word'] });
    const aside = fs.readdirSync(dir).filter((name) => name.startsWith('spelling-words.json.corrupt-'));
    expect(aside).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, aside[0]), 'utf8')).toBe('{ not json');
  });

  test('a file of another version counts as damaged', () => {
    fs.writeFileSync(fileOf(), JSON.stringify({ version: 2, words: ['x'] }));
    expect(store().list()).toEqual([]);
  });

  test('an unreadable file is never overwritten', () => {
    const locked = { ...fs, readFileSync: () => { const e = new Error('busy'); e.code = 'EBUSY'; throw e; } };
    const words = store(locked);
    expect(words.list()).toEqual([]);
    expect(words.add('word')).toEqual({ error: 'store-unreadable' });
    expect(fs.existsSync(fileOf())).toBe(false);
  });

  test('a failed write keeps memory and disk in step', () => {
    const words = store();
    words.add('kept');
    const failing = { ...fs, writeFileSync: () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); } };
    const broken = store(failing);
    expect(broken.add('lost').error).toBeTruthy();
    expect(broken.list()).toEqual(['kept']);
    expect(broken.remove('kept').error).toBeTruthy();
    expect(broken.list()).toEqual(['kept']);
    expect(onDisk().words).toEqual(['kept']);
  });
});
