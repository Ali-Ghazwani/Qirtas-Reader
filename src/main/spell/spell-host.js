/**
 * spell-host.js — the spellcheck utility process. Main starts it on first use
 * (spell-service.js) and talks to it over process.parentPort: { id, op, payload } in,
 * { id, result } out. It loads Hunspell (WebAssembly) and a dictionary the first time a word of
 * that language arrives, and reads nothing but the bundled files in resources/spell. It has no
 * network code and opens no window.
 */

'use strict';

const { createHunspellEngine } = require('./hunspell-engine');
const { DICTIONARIES, isSpellWord, languageOf } = require('./spell-words');

function createSpellHost({ fs, path, dir, loadModule }) {
  let engine = null;
  let personal = new Set();

  async function ready() {
    if (!engine) engine = loadModule().then(createHunspellEngine);
    return engine;
  }

  // The dictionary of `lang`, loaded on first use with the personal words in it.
  function ensure(hunspell, lang) {
    if (hunspell.has(lang)) return;
    const files = DICTIONARIES.get(lang);
    hunspell.load(lang, fs.readFileSync(path.join(dir, files.aff)), fs.readFileSync(path.join(dir, files.dic)));
    for (const word of personal) if (languageOf(word) === lang) hunspell.add(lang, word);
  }

  const ops = new Map([
    // { ar: [...], en: [...] } → the words of each list Hunspell does not know.
    ['check', async ({ ar = [], en = [] } = {}) => {
      const hunspell = await ready();
      const unknown = (lang, words) => {
        if (!words.length) return [];
        ensure(hunspell, lang);
        return words.filter((word) => !hunspell.spell(lang, word));
      };
      return { misspelled: { ar: unknown('ar', ar), en: unknown('en', en) } };
    }],
    ['suggest', async ({ word } = {}) => {
      const lang = languageOf(word);
      if (!lang || !isSpellWord(word)) return { suggestions: [] };
      const hunspell = await ready();
      ensure(hunspell, lang);
      return { suggestions: hunspell.suggest(lang, word) };
    }],
    // The personal dictionary, whole: words that left it are removed from the loaded dictionaries.
    ['setWords', async ({ words = [] } = {}) => {
      const next = new Set(words.filter(isSpellWord));
      if (engine) {
        const hunspell = await engine;
        for (const word of personal) {
          const lang = languageOf(word);
          if (!next.has(word) && lang && hunspell.has(lang)) hunspell.remove(lang, word);
        }
        for (const word of next) {
          const lang = languageOf(word);
          if (!personal.has(word) && lang && hunspell.has(lang)) hunspell.add(lang, word);
        }
      }
      personal = next;
      return { ok: true };
    }],
  ]);

  async function handle(op, payload) {
    const run = ops.get(op);
    if (!run) return { error: 'unknown-op' };
    try {
      return await run(payload);
    } catch (_) {
      return { error: 'spell-failed' };
    }
  }

  return { handle };
}

/* c8 ignore start -- the process entry point, driven by the Electron lane */
if (require.main === module && process.parentPort) {
  const path = require('path');
  const host = createSpellHost({
    fs: require('fs'),
    path,
    dir: path.join(__dirname, '..', '..', '..', 'resources', 'spell'),
    loadModule: () => require('../../../resources/spell/hunspell.js')(),
  });
  process.parentPort.on('message', async ({ data }) => {
    const { id, op, payload } = data || {};
    process.parentPort.postMessage({ id, result: await host.handle(op, payload) });
  });
}
/* c8 ignore stop */

module.exports = { createSpellHost };
