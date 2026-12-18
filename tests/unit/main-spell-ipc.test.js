/**
 * main-spell-ipc.test.js — the spell:* channels. Main checks every word the page sends,
 * keeps the personal dictionary in <userData>, and stops the spellcheck process when the
 * setting turns it off. The utility process is a fake that knows a few words.
 */
import { describe, test, expect, beforeEach, vi } from 'vitest';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { bootstrap } from '../../src/main/index.js';
import { buildMockElectron, buildMockFs, buildMockProc } from '../helpers/main-harness.js';

const WORDS_FILE = path.join('/mock/userData/userData', 'spelling-words.json');
const getHandle = (electron, name) => electron.ipcMain.handle.mock.calls.find((c) => c[0] === name)?.[1];
const KNOWN = new Set(['the', 'كتاب']);

function fakeUtility() {
  const procs = [];
  const fork = vi.fn(() => {
    const proc = new EventEmitter();
    proc.sent = [];
    proc.postMessage = (message) => {
      proc.sent.push(message);
      const { op, payload } = message;
      let result = { ok: true };
      if (op === 'check') result = { misspelled: { ar: payload.ar.filter((w) => !KNOWN.has(w)), en: payload.en.filter((w) => !KNOWN.has(w)) } };
      if (op === 'suggest') result = { suggestions: ['the'] };
      queueMicrotask(() => proc.emit('message', { id: message.id, result }));
    };
    proc.kill = vi.fn(() => proc.emit('exit', 0));
    procs.push(proc);
    return proc;
  });
  return { fork, procs };
}

describe('spell IPC', () => {
  let electron, fs, utility, handle;
  beforeEach(async () => {
    electron = buildMockElectron();
    utility = fakeUtility();
    electron.utilityProcess = { fork: utility.fork };
    fs = buildMockFs();
    bootstrap({ electron, fs, proc: buildMockProc(['node', 'src/main/index.js']) });
    await new Promise((r) => setTimeout(r, 50));
    handle = (name, ...args) => getHandle(electron, name)({}, ...args);
  });

  test('every channel is registered', () => {
    for (const name of ['spell:check', 'spell:suggest', 'spell:listWords', 'spell:addWord', 'spell:removeWord']) {
      expect(typeof getHandle(electron, name), name).toBe('function');
    }
  });

  test('check: the misspelled words of each language', async () => {
    expect(await handle('spell:check', { ar: ['كتاب', 'كتابب'], en: ['the', 'thee'] }))
      .toEqual({ misspelled: { ar: ['كتابب'], en: ['thee'] } });
    expect(utility.fork).toHaveBeenCalledTimes(1);
  });

  test('check: an empty request starts no process', async () => {
    expect(await handle('spell:check', { ar: [], en: [] })).toEqual({ misspelled: { ar: [], en: [] } });
    expect(utility.fork).not.toHaveBeenCalled();
  });

  test('check: refuses anything but two lists of words, 1000 at most', async () => {
    const many = Array.from({ length: 1001 }, () => 'word');
    for (const bad of [null, 'the', {}, { ar: [] }, { ar: [], en: 'the' }, { ar: ['two words'], en: [] },
      { ar: [], en: [5] }, { ar: [], en: ['x'.repeat(65)] }, { ar: many, en: [] }, { ar: many.slice(500), en: many.slice(500) }]) {
      expect(await handle('spell:check', bad), JSON.stringify(bad)?.slice(0, 40)).toEqual({ error: 'invalid' });
    }
    expect(utility.fork).not.toHaveBeenCalled();
    expect((await handle('spell:check', { ar: [], en: many.slice(1) })).misspelled).toBeTruthy();
  });

  test('suggest: one word of a known language', async () => {
    expect(await handle('spell:suggest', 'thee')).toEqual({ suggestions: ['the'] });
    for (const bad of [null, '', 'two words', 'Привет', ['the'], 'x'.repeat(65)]) {
      expect(await handle('spell:suggest', bad)).toEqual({ error: 'invalid' });
    }
  });

  test('the personal dictionary is stored in userData and reaches the running process', async () => {
    expect(await handle('spell:listWords')).toEqual({ words: [] });
    await handle('spell:check', { ar: [], en: ['thee'] }); // the process is running now
    expect(await handle('spell:addWord', 'Qirtas')).toEqual({ ok: true });
    expect(await handle('spell:listWords')).toEqual({ words: ['Qirtas'] });
    const write = fs.writeFileSync.mock.calls.find((c) => String(c[0]).startsWith(WORDS_FILE));
    expect(write, 'the words file is written under userData').toBeTruthy();
    expect(JSON.parse(write[1])).toEqual({ version: 1, words: ['Qirtas'] });
    expect(utility.procs[0].sent.at(-1)).toMatchObject({ op: 'setWords', payload: { words: ['Qirtas'] } });
    expect(await handle('spell:removeWord', 'Qirtas')).toEqual({ ok: true });
    expect(utility.procs[0].sent.at(-1)).toMatchObject({ op: 'setWords', payload: { words: [] } });
  });

  test('a new process gets the personal dictionary before any word', async () => {
    await handle('spell:addWord', 'Qirtas');
    expect(utility.fork).not.toHaveBeenCalled(); // adding a word starts nothing
    await handle('spell:check', { ar: [], en: ['the'] });
    expect(utility.procs[0].sent[0]).toMatchObject({ op: 'setWords', payload: { words: ['Qirtas'] } });
  });

  test('add/remove refuse what is not a word', async () => {
    for (const channel of ['spell:addWord', 'spell:removeWord']) {
      for (const bad of [null, '', 'two words', 'Привет', 5, { word: 'x' }]) {
        expect(await handle(channel, bad)).toEqual({ error: 'invalid' });
      }
    }
    expect(fs.writeFileSync.mock.calls.some((c) => String(c[0]).startsWith(WORDS_FILE))).toBe(false);
  });

  test('spellcheck off: check and suggest answer spell-off, and the process ends', async () => {
    await handle('spell:check', { ar: [], en: ['thee'] });
    expect(await handle('settings:set', { spellcheck: false })).toMatchObject({ ok: true });
    expect(utility.procs[0].kill).toHaveBeenCalled();
    expect(await handle('spell:check', { ar: [], en: ['thee'] })).toEqual({ error: 'spell-off' });
    expect(await handle('spell:suggest', 'thee')).toEqual({ error: 'spell-off' });
    expect(utility.fork).toHaveBeenCalledTimes(1);
    await handle('settings:set', { spellcheck: true });
    expect((await handle('spell:check', { ar: [], en: ['thee'] })).misspelled.en).toEqual(['thee']);
    expect(utility.fork).toHaveBeenCalledTimes(2);
  });
});

describe('spellcheck process log', () => {
  test('a crash of the process is logged as a spell warning', async () => {
    const electron = buildMockElectron();
    const utility = fakeUtility();
    electron.utilityProcess = { fork: utility.fork };
    const fs = buildMockFs({ appendFileSync: vi.fn() });
    bootstrap({ electron, fs, proc: buildMockProc(['node', 'src/main/index.js']) });
    await new Promise((r) => setTimeout(r, 50));
    await getHandle(electron, 'spell:check')({}, { ar: [], en: ['the'] });
    utility.procs[0].emit('exit', 9);
    const lines = fs.appendFileSync.mock.calls.map((c) => JSON.parse(String(c[1])));
    expect(lines).toContainEqual(expect.objectContaining({ level: 'warn', source: 'spell', message: 'spellcheck process exited (9)' }));
  });
});
