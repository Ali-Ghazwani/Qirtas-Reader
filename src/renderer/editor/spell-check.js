/**
 * spell-check.js — the local spellchecker in the editor (Edit mode).
 *
 * A CodeMirror view plugin looks at the visible part of the note a moment after it changes,
 * takes its words (spell-tokenize.js) minus what is not prose (spell-exclusions.js), and asks
 * `check` (main's spellcheck process, through the bridge) about the words it has not seen yet.
 * Answers are cached by word, so scrolling back or typing on a line asks nothing again. Words
 * the dictionary does not know are underlined (.cm-misspelled).
 *
 * One controller serves every editor state (each open note has its own), so the cache, the
 * session's ignored words and the personal dictionary are shared.
 */

import { wordsIn } from './spell-tokenize.js';
import { frontMatterRange, isExcluded, textExclusions, treeExclusions } from './spell-exclusions.js';

// The editor previews skip a longer line too (MAX_PREVIEW_CHARS in limits.js).
const MAX_LINE_CHARS = 5000;
const BATCH = 500; // words per check call (main accepts 1000)

/**
 * @param {object} options
 * @param {(words: {ar: string[], en: string[]}) => Promise<{misspelled?: {ar: string[], en: string[]}, error?: string}>} options.check
 * @param {() => boolean} options.enabled   spellcheck on (setting)
 * @param {() => string[]} options.languages the languages to check ('ar', 'en')
 * @param {() => void} [options.onUnavailable] called once when main says the spellchecker cannot run
 */
export function createSpellChecker({ check, enabled, languages, onUnavailable = () => {}, debounceMs = 250, cacheSize = 20000, segmenter } = {}) {
  const cache = new Map();   // `${lang}:${key}` → true (known) | false (misspelled)
  const ignored = new Set(); // `${lang}:${key}` for this session ("Ignore")
  const asked = new Set();   // keys with a question in flight
  let unavailable = false;
  let stamp = 0;             // changes when every view must look again (setting, language, words)
  const views = new Set();

  const cacheKey = (token) => `${token.lang}:${token.key}`;
  function remember(key, known) {
    cache.delete(key);
    cache.set(key, known);
    if (cache.size > cacheSize) cache.delete(cache.keys().next().value);
  }
  const misspelled = (token) => cache.get(cacheKey(token)) === false && !ignored.has(cacheKey(token));

  /** The words of the visible lines of `view`, without the parts that are not prose. */
  function visibleWords(view, CM6) {
    if (!enabled() || unavailable) return [];
    const langs = new Set(languages());
    if (!langs.size) return [];
    const { state } = view;
    const tree = typeof CM6.syntaxTree === 'function' ? CM6.syntaxTree(state) : null;
    const front = state.doc.length && state.doc.line(1).text.startsWith('---')
      ? frontMatterRange(state.sliceDoc(0, Math.min(state.doc.length, 20000))) : null;
    const tokens = [];
    for (const { from, to } of view.visibleRanges) {
      const start = state.doc.lineAt(from).from;
      const end = state.doc.lineAt(to).to;
      // A line past the preview limit is not scanned: the patterns below are quadratic on one.
      const text = state.sliceDoc(start, end).split('\n')
        .map((line) => (line.length > MAX_LINE_CHARS ? ' '.repeat(line.length) : line)).join('\n');
      const skip = [...textExclusions(text, start), ...treeExclusions(tree, start, end), ...(front ? [front] : [])];
      for (const token of wordsIn(text, start, segmenter)) {
        if (langs.has(token.lang) && !isExcluded(skip, token.from, token.to)) tokens.push(token);
      }
    }
    return tokens;
  }

  /** Ask main about the words not seen yet; resolves when every answer is in the cache. */
  async function learn(tokens) {
    const fresh = { ar: new Set(), en: new Set() };
    for (const token of tokens) {
      const key = cacheKey(token);
      if (!cache.has(key) && !asked.has(key)) fresh[token.lang].add(token.key);
    }
    const lists = { ar: [...fresh.ar], en: [...fresh.en] };
    while (lists.ar.length || lists.en.length) {
      const ar = lists.ar.splice(0, BATCH);
      const en = lists.en.splice(0, BATCH - ar.length);
      const keys = [...ar.map((w) => `ar:${w}`), ...en.map((w) => `en:${w}`)];
      keys.forEach((key) => asked.add(key));
      let answer;
      try { answer = await check({ ar, en }); } catch (_) { answer = { error: 'spell-unavailable' }; }
      keys.forEach((key) => asked.delete(key));
      if (!answer || answer.error || !answer.misspelled) {
        if (answer && (answer.error === 'spell-unavailable' || answer.error === 'spell-timeout') && !unavailable) {
          unavailable = true;
          onUnavailable();
        }
        return;
      }
      const wrong = new Set([...(answer.misspelled.ar || []).map((w) => `ar:${w}`), ...(answer.misspelled.en || []).map((w) => `en:${w}`)]);
      for (const key of keys) remember(key, !wrong.has(key));
    }
  }

  function decorationsFor(tokens, Decoration) {
    const mark = Decoration.mark({ class: 'cm-misspelled' });
    return Decoration.set(tokens.filter(misspelled).map((token) => mark.range(token.from, token.to)), true);
  }

  /** The CodeMirror extension for one editor state. */
  function extension(CM6) {
    const { ViewPlugin, Decoration } = CM6;
    if (!ViewPlugin || !Decoration) return [];
    return ViewPlugin.fromClass(class {
      constructor(view) {
        this.view = view;
        this.decorations = Decoration.none;
        this.stamp = stamp;
        this.timer = null;
        this.alive = true;
        views.add(this);
        this.schedule();
      }
      update(update) {
        if (update.docChanged) this.decorations = this.decorations.map(update.changes);
        if (update.docChanged || update.viewportChanged || this.stamp !== stamp) {
          this.stamp = stamp;
          this.schedule();
        }
      }
      schedule() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => { void this.run(); }, debounceMs);
      }
      async run() {
        const tokens = visibleWords(this.view, CM6);
        this.decorations = decorationsFor(tokens, Decoration); // what is known already, at once
        await learn(tokens);
        if (!this.alive) return;
        this.decorations = decorationsFor(visibleWords(this.view, CM6), Decoration);
        this.view.dispatch({}); // draw (an empty transaction; update() sees no change)
      }
      destroy() {
        this.alive = false;
        clearTimeout(this.timer);
        views.delete(this);
      }
    }, { decorations: (plugin) => plugin.decorations });
  }

  /** Every editor looks again (spellcheck or a language turned on or off, a word learned). */
  function refresh() {
    stamp += 1;
    for (const plugin of views) plugin.schedule();
  }

  return {
    extension,
    refresh,
    /** The misspelled word at document position `pos` of `view`, or null. */
    misspellingAt(view, pos) {
      if (!view || pos == null || !enabled()) return null;
      const line = view.state.doc.lineAt(pos);
      const token = wordsIn(line.text, line.from, segmenter).find((t) => pos >= t.from && pos <= t.to);
      return token && misspelled(token) ? { from: token.from, to: token.to, word: token.word, key: token.key, lang: token.lang } : null;
    },
    /** "Ignore": this word is not underlined again in this session. */
    ignore(token) { ignored.add(cacheKey(token)); refresh(); },
    /** "Add to dictionary" succeeded: the word is known from now on. */
    known(token) { remember(cacheKey(token), true); refresh(); },
    /** The personal dictionary lost a word: ask about it again. */
    forget(token) { cache.delete(cacheKey(token)); refresh(); },
    /** Spellcheck was turned on again after main could not run it: try once more. */
    retry() { unavailable = false; refresh(); },
    _cache: cache,
  };
}
