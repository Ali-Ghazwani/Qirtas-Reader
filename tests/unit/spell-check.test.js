/**
 * spell-check.test.js — the editor's spellcheck plugin. CM6 and the view are fakes; the
 * dictionary is a stub `check` that knows a fixed list of words.
 */
import { afterEach, describe, test, expect, vi } from 'vitest';
import { createSpellChecker } from '../../src/renderer/editor/spell-check.js';

afterEach(() => vi.useRealTimers());

function fakeCM6({ tree = null } = {}) {
  const Decoration = {
    none: { ranges: [], map() { return this; } },
    mark: (spec) => ({ range: (from, to) => ({ from, to, spec }) }),
    set: (ranges) => ({ ranges, map: () => ({ ranges, mapped: true }) }),
  };
  const ViewPlugin = { fromClass: (cls, opts) => ({ cls, opts }) };
  return { Decoration, ViewPlugin, syntaxTree: tree ? () => tree : undefined };
}

function fakeView(text, visibleRanges = null) {
  const lines = [];
  let off = 0;
  for (const line of text.split('\n')) {
    lines.push({ from: off, to: off + line.length, text: line });
    off += line.length + 1;
  }
  const lineAt = (pos) => lines.find((l) => pos >= l.from && pos <= l.to) || lines.at(-1);
  return {
    visibleRanges: visibleRanges || [{ from: 0, to: text.length }],
    state: { doc: { length: text.length, lineAt, line: (n) => lines[n - 1] }, sliceDoc: (a, b) => text.slice(a, b) },
    dispatch: vi.fn(),
  };
}

const KNOWN = new Set(['the', 'cat', 'sat', 'Hello', 'كتاب', 'جميل', 'والكتاب']);
function stubCheck() {
  return vi.fn(async ({ ar, en }) => ({
    misspelled: { ar: ar.filter((w) => !KNOWN.has(w)), en: en.filter((w) => !KNOWN.has(w)) },
  }));
}

function setup({ text, check = stubCheck(), enabled = () => true, languages = () => ['ar', 'en'], ...rest } = {}) {
  const CM6 = fakeCM6(rest);
  const onUnavailable = vi.fn();
  const checker = createSpellChecker({ check, enabled, languages, onUnavailable, debounceMs: 10, ...rest });
  const plugin = checker.extension(CM6);
  const view = fakeView(text);
  const instance = new plugin.cls(view);
  return { checker, plugin, view, instance, check, onUnavailable };
}

const marked = (instance, text) => instance.decorations.ranges.map((r) => text.slice(r.from, r.to));

describe('spell-check plugin', () => {
  test('underlines the words the dictionary does not know, after the debounce', async () => {
    vi.useFakeTimers();
    const text = 'the catt sat\nكتاب جمييل';
    const { instance, check, view, plugin } = setup({ text });
    expect(plugin.opts.decorations(instance)).toBe(instance.decorations);
    expect(check).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10);
    expect(check).toHaveBeenCalledTimes(1);
    expect(check.mock.calls[0][0]).toEqual({ ar: ['كتاب', 'جمييل'], en: ['the', 'catt', 'sat'] });
    expect(marked(instance, text)).toEqual(['catt', 'جمييل']);
    expect(instance.decorations.ranges[0].spec).toEqual({ class: 'cm-misspelled' });
    expect(view.dispatch).toHaveBeenCalledWith({});
  });

  test('asks about each word once: answers are cached', async () => {
    vi.useFakeTimers();
    const { instance, check } = setup({ text: 'the catt the catt' });
    await vi.advanceTimersByTimeAsync(10);
    expect(check.mock.calls[0][0].en).toEqual(['the', 'catt']);
    instance.update({ docChanged: false, viewportChanged: true });
    await vi.advanceTimersByTimeAsync(10);
    expect(check).toHaveBeenCalledTimes(1);
  });

  test('Arabic is looked up without tashkeel', async () => {
    vi.useFakeTimers();
    const text = 'كِتَاب';
    const { instance, check } = setup({ text });
    await vi.advanceTimersByTimeAsync(10);
    expect(check.mock.calls[0][0].ar).toEqual(['كتاب']);
    expect(marked(instance, text)).toEqual([]);
  });

  test('code, URLs, math, tags and front matter are never checked', async () => {
    vi.useFakeTimers();
    const text = '---\ntitel: x\n---\nthe `codde` https://exmple.com $mathh$ #tagg catt';
    const { instance, check } = setup({ text });
    await vi.advanceTimersByTimeAsync(10);
    expect(check.mock.calls[0][0].en).toEqual(['the', 'catt']);
    expect(marked(instance, text)).toEqual(['catt']);
  });

  test('syntax-tree code blocks are skipped', async () => {
    vi.useFakeTimers();
    const text = 'the catt\nfencd blokk';
    const tree = { iterate: ({ enter }) => { enter({ name: 'FencedCode', from: 9, to: text.length }); } };
    const { check } = setup({ text, tree });
    await vi.advanceTimersByTimeAsync(10);
    expect(check.mock.calls[0][0].en).toEqual(['the', 'catt']);
  });

  test('only the visible lines are checked', async () => {
    vi.useFakeTimers();
    const text = 'the catt\nfarr awayy';
    const CM6 = fakeCM6();
    const check = stubCheck();
    const checker = createSpellChecker({ check, enabled: () => true, languages: () => ['en'], debounceMs: 10 });
    const view = fakeView(text, [{ from: 0, to: 3 }]);
    new (checker.extension(CM6).cls)(view);
    await vi.advanceTimersByTimeAsync(10);
    expect(check.mock.calls[0][0]).toEqual({ ar: [], en: ['the', 'catt'] });
  });

  test('a language turned off is not checked; spellcheck off checks nothing', async () => {
    vi.useFakeTimers();
    const text = 'catt كتابب';
    const { check } = setup({ text, languages: () => ['ar'] });
    await vi.advanceTimersByTimeAsync(10);
    expect(check.mock.calls[0][0]).toEqual({ ar: ['كتابب'], en: [] });

    const off = setup({ text, enabled: () => false });
    await vi.advanceTimersByTimeAsync(10);
    expect(off.check).not.toHaveBeenCalled();
    expect(off.instance.decorations.ranges).toEqual([]);

    const none = setup({ text, languages: () => [] });
    await vi.advanceTimersByTimeAsync(10);
    expect(none.check).not.toHaveBeenCalled();
  });

  test('batches of at most 500 words per call', async () => {
    vi.useFakeTimers();
    const many = Array.from({ length: 700 }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`);
    const { check } = setup({ text: many.join(' '), languages: () => ['en'] });
    await vi.advanceTimersByTimeAsync(10);
    expect(check).toHaveBeenCalledTimes(2);
    expect(check.mock.calls[0][0].en).toHaveLength(500);
    expect(check.mock.calls[1][0].en).toHaveLength(200);
  });

  test('typing maps the underlines and checks again', async () => {
    vi.useFakeTimers();
    const { instance, check } = setup({ text: 'catt' });
    await vi.advanceTimersByTimeAsync(10);
    instance.update({ docChanged: true, changes: {} });
    expect(instance.decorations.mapped).toBe(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(check).toHaveBeenCalledTimes(1); // nothing new to ask
  });

  test('a main that cannot spellcheck: one notice, then no more questions until retry', async () => {
    vi.useFakeTimers();
    const check = vi.fn(async () => ({ error: 'spell-unavailable' }));
    const { checker, instance, onUnavailable } = setup({ text: 'catt dogg', check });
    await vi.advanceTimersByTimeAsync(10);
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    instance.update({ docChanged: false, viewportChanged: true });
    await vi.advanceTimersByTimeAsync(10);
    expect(check).toHaveBeenCalledTimes(1);
    checker.retry();
    await vi.advanceTimersByTimeAsync(10);
    expect(check).toHaveBeenCalledTimes(2);
    expect(onUnavailable).toHaveBeenCalledTimes(2);
  });

  test('a timeout counts as unavailable; a thrown bridge error too; other errors ask again later', async () => {
    vi.useFakeTimers();
    const timeout = setup({ text: 'catt', check: vi.fn(async () => ({ error: 'spell-timeout' })) });
    await vi.advanceTimersByTimeAsync(10);
    expect(timeout.onUnavailable).toHaveBeenCalledTimes(1);

    const thrown = setup({ text: 'catt', check: vi.fn(async () => { throw new Error('gone'); }) });
    await vi.advanceTimersByTimeAsync(10);
    expect(thrown.onUnavailable).toHaveBeenCalledTimes(1);

    const failed = setup({ text: 'catt', check: vi.fn(async () => ({ error: 'spell-failed' })) });
    await vi.advanceTimersByTimeAsync(10);
    expect(failed.onUnavailable).not.toHaveBeenCalled();
    failed.instance.update({ docChanged: false, viewportChanged: true });
    await vi.advanceTimersByTimeAsync(10);
    expect(failed.check).toHaveBeenCalledTimes(2);
  });

  test('a destroyed view draws nothing when the answer comes back', async () => {
    vi.useFakeTimers();
    let release;
    const check = vi.fn(() => new Promise((resolve) => { release = resolve; }));
    const { instance, view } = setup({ text: 'catt', check });
    await vi.advanceTimersByTimeAsync(10);
    instance.destroy();
    release({ misspelled: { ar: [], en: ['catt'] } });
    await vi.advanceTimersByTimeAsync(0);
    expect(view.dispatch).not.toHaveBeenCalled();
  });

  test('the LRU cache keeps at most cacheSize answers', async () => {
    vi.useFakeTimers();
    const { checker } = setup({ text: 'the cat sat catt', cacheSize: 2 });
    await vi.advanceTimersByTimeAsync(10);
    expect([...checker._cache.keys()]).toEqual(['en:sat', 'en:catt']);
  });
});

describe('spell-check context menu helpers', () => {
  test('misspellingAt finds the underlined word under the pointer', async () => {
    vi.useFakeTimers();
    const text = 'the catt';
    const { checker, view } = setup({ text });
    await vi.advanceTimersByTimeAsync(10);
    expect(checker.misspellingAt(view, 6)).toEqual({ from: 4, to: 8, word: 'catt', key: 'catt', lang: 'en' });
    expect(checker.misspellingAt(view, 1)).toBeNull();
    expect(checker.misspellingAt(null, 1)).toBeNull();
    expect(checker.misspellingAt(view, null)).toBeNull();
  });

  test('misspellingAt answers nothing while spellcheck is off', async () => {
    vi.useFakeTimers();
    let on = true;
    const { checker, view } = setup({ text: 'catt', enabled: () => on });
    await vi.advanceTimersByTimeAsync(10);
    on = false;
    expect(checker.misspellingAt(view, 1)).toBeNull();
  });

  test('ignore hides the word for the session and redraws every view', async () => {
    vi.useFakeTimers();
    const text = 'catt';
    const { checker, instance, view } = setup({ text });
    await vi.advanceTimersByTimeAsync(10);
    const token = checker.misspellingAt(view, 1);
    checker.ignore(token);
    await vi.advanceTimersByTimeAsync(10);
    expect(marked(instance, text)).toEqual([]);
    expect(checker.misspellingAt(view, 1)).toBeNull();
  });

  test('known marks an added word as correct; forget asks about it again', async () => {
    vi.useFakeTimers();
    const text = 'catt';
    const { checker, instance, view, check } = setup({ text });
    await vi.advanceTimersByTimeAsync(10);
    const token = checker.misspellingAt(view, 1);
    checker.known(token);
    await vi.advanceTimersByTimeAsync(10);
    expect(marked(instance, text)).toEqual([]);
    checker.forget(token);
    await vi.advanceTimersByTimeAsync(10);
    expect(check).toHaveBeenCalledTimes(2);
    expect(marked(instance, text)).toEqual(['catt']);
  });

  test('without ViewPlugin or Decoration the extension is empty', () => {
    const checker = createSpellChecker({ check: vi.fn(), enabled: () => true, languages: () => ['en'] });
    expect(checker.extension({})).toEqual([]);
  });
});

describe('very long lines', () => {
  test('a line past the preview limit is not scanned; the lines around it are', async () => {
    vi.useFakeTimers();
    const check = stubCheck();
    const checker = createSpellChecker({ check, enabled: () => true, languages: () => ['en'], debounceMs: 10 });
    const view = fakeView(`the catt\n${'zzzq '.repeat(1200)}\nfarr`);
    new (checker.extension(fakeCM6()).cls)(view);
    await vi.advanceTimersByTimeAsync(10);
    expect(check.mock.calls[0][0].en).toEqual(['the', 'catt', 'farr']);
  });
});
