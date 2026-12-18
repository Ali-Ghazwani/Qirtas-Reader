/**
 * spell-host.test.js — the spellcheck process's work, run here with the real bundled
 * Hunspell (WebAssembly) and the real Arabic and English dictionaries.
 */
import { beforeAll, describe, test, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createSpellHost } from '../../src/main/spell/spell-host.js';
import { createHunspellEngine, MAX_SUGGESTIONS } from '../../src/main/spell/hunspell-engine.js';

const require = createRequire(import.meta.url);
const DIR = path.resolve('resources/spell');
const loadModule = () => require(path.join(DIR, 'hunspell.js'))();

let host;
beforeAll(() => {
  host = createSpellHost({ fs, path, dir: DIR, loadModule });
});

describe('spell host with the real engine', () => {
  test('English: known words pass, misspellings come back', async () => {
    const result = await host.handle('check', { en: ['the', 'quick', 'brown', 'foxx', 'recieve', "don't"] });
    expect(result).toEqual({ misspelled: { ar: [], en: ['foxx', 'recieve'] } });
  });

  test('Arabic: known words pass, misspellings come back', async () => {
    const result = await host.handle('check', { ar: ['كتاب', 'والكتاب', 'مدرسة', 'كتابب', 'مدرصة'] });
    expect(result).toEqual({ misspelled: { ar: ['كتابب', 'مدرصة'], en: [] } });
  }, 20000);

  test('suggestions for a misspelled word, at most eight', async () => {
    const en = await host.handle('suggest', { word: 'recieve' });
    expect(en.suggestions).toContain('receive');
    expect(en.suggestions.length).toBeLessThanOrEqual(MAX_SUGGESTIONS);
    const ar = await host.handle('suggest', { word: 'مدرصة' });
    expect(ar.suggestions).toContain('مدرسة');
  }, 20000);

  test('suggest refuses what is not a word', async () => {
    expect(await host.handle('suggest', { word: 'two words' })).toEqual({ suggestions: [] });
    expect(await host.handle('suggest', { word: 'Привет' })).toEqual({ suggestions: [] });
    expect(await host.handle('suggest')).toEqual({ suggestions: [] });
  });

  test('the personal dictionary: added words pass, removed words fail again', async () => {
    expect((await host.handle('check', { en: ['Qirtas'] })).misspelled.en).toEqual(['Qirtas']);
    await host.handle('setWords', { words: ['Qirtas', 'قرطاسي', 'not a word'] });
    expect((await host.handle('check', { en: ['Qirtas'], ar: ['قرطاسي'] })).misspelled).toEqual({ ar: [], en: [] });
    await host.handle('setWords', { words: [] });
    expect((await host.handle('check', { en: ['Qirtas'], ar: ['قرطاسي'] })).misspelled).toEqual({ ar: ['قرطاسي'], en: ['Qirtas'] });
  }, 20000);

  test('words set before the engine starts are in its dictionaries', async () => {
    const fresh = createSpellHost({ fs, path, dir: DIR, loadModule });
    await fresh.handle('setWords', { words: ['Qirtas'] });
    expect((await fresh.handle('check', { en: ['Qirtas', 'Qirtass'] })).misspelled.en).toEqual(['Qirtass']);
  });

  test('an unknown op and a failing engine answer an error', async () => {
    expect(await host.handle('format-disk', {})).toEqual({ error: 'unknown-op' });
    const broken = createSpellHost({ fs, path, dir: path.join(DIR, 'missing'), loadModule });
    expect(await broken.handle('check', { en: ['word'] })).toEqual({ error: 'spell-failed' });
  });

  test('a dictionary is read only when a word of its language arrives', async () => {
    const reads = vi.fn(fs.readFileSync);
    const lazy = createSpellHost({ fs: { readFileSync: reads }, path, dir: DIR, loadModule });
    await lazy.handle('check', { en: ['word'] });
    expect(reads.mock.calls.map(([file]) => path.basename(file))).toEqual(['en_US.aff', 'en_US.dic']);
    await lazy.handle('check', { en: ['other'] });
    expect(reads).toHaveBeenCalledTimes(2);
  });
});

describe('hunspell engine', () => {
  test('a dictionary that fails to load throws, and nothing is left in memory files', async () => {
    const Module = await loadModule();
    const engine = createHunspellEngine(Module);
    expect(engine.has('en')).toBe(false);
    expect(() => engine.spell('en', 'word')).toThrow('dictionary not loaded: en');
    engine.load('en', fs.readFileSync(path.join(DIR, 'en_US.aff')), fs.readFileSync(path.join(DIR, 'en_US.dic')));
    engine.load('en', Buffer.from(''), Buffer.from('')); // already loaded: ignored
    expect(engine.spell('en', 'word')).toBe(true);
    expect(Module.FS.readdir('/').filter((name) => /\.(aff|dic)$/.test(name))).toEqual([]);
    expect(engine.suggest('en', 'xqzkwv')).toEqual([]);
  });
});
