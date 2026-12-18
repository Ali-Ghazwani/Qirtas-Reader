/**
 * hunspell-engine.js — the Hunspell C API (resources/spell/hunspell.js, WebAssembly) as a
 * small object. Runs inside the spellcheck utility process only. Each dictionary is written to
 * the module's in-memory file system, read by Hunspell_create, then removed: nothing of it
 * stays on disk or goes anywhere.
 */

'use strict';

const MAX_SUGGESTIONS = 8;

function createHunspellEngine(Module) {
  const handles = new Map(); // language → Hunhandle*

  function withString(text, fn) {
    const pointer = Module.stringToNewUTF8(String(text));
    try { return fn(pointer); } finally { Module._free(pointer); }
  }

  function handleOf(lang) {
    const handle = handles.get(lang);
    if (!handle) throw new Error(`dictionary not loaded: ${lang}`);
    return handle;
  }

  return {
    has: (lang) => handles.has(lang),

    load(lang, affBytes, dicBytes) {
      if (handles.has(lang)) return;
      const aff = `/${lang}.aff`;
      const dic = `/${lang}.dic`;
      Module.FS.writeFile(aff, affBytes);
      Module.FS.writeFile(dic, dicBytes);
      let handle = 0;
      try {
        handle = withString(aff, (affPath) => withString(dic, (dicPath) => Module._Hunspell_create(affPath, dicPath)));
      } finally {
        Module.FS.unlink(aff);
        Module.FS.unlink(dic);
      }
      if (!handle) throw new Error(`dictionary failed to load: ${lang}`);
      handles.set(lang, handle);
    },

    spell(lang, word) {
      const handle = handleOf(lang);
      return withString(word, (pointer) => Module._Hunspell_spell(handle, pointer) !== 0);
    },

    suggest(lang, word) {
      const handle = handleOf(lang);
      const listPointer = Module._malloc(4);
      try {
        return withString(word, (pointer) => {
          const count = Module._Hunspell_suggest(handle, listPointer, pointer);
          const list = Module.getValue(listPointer, 'i32');
          const out = [];
          for (let i = 0; i < count && out.length < MAX_SUGGESTIONS; i += 1) {
            out.push(Module.UTF8ToString(Module.getValue(list + i * 4, 'i32')));
          }
          if (count > 0) Module._Hunspell_free_list(handle, listPointer, count);
          return out;
        });
      } finally {
        Module._free(listPointer);
      }
    },

    add(lang, word) {
      const handle = handleOf(lang);
      withString(word, (pointer) => Module._Hunspell_add(handle, pointer));
    },

    remove(lang, word) {
      const handle = handleOf(lang);
      withString(word, (pointer) => Module._Hunspell_remove(handle, pointer));
    },
  };
}

module.exports = { createHunspellEngine, MAX_SUGGESTIONS };
