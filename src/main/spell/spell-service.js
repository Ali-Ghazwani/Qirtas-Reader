/**
 * spell-service.js — main's side of the local spellchecker. Starts the spellcheck utility
 * process (spell-host.js) the first time a word is checked, sends it requests and hands back
 * its answers. A request that gets no answer resolves to an error after `timeoutMs`; a process
 * that crashes is started again on the next request, at most `maxRestarts` times per run, and
 * after that every request answers { error: 'spell-unavailable' }.
 *
 * Chromium's own spellchecker stays off (spellcheck-off.js): it downloads its dictionaries.
 * This one reads only the files bundled in resources/spell.
 */

'use strict';

const path = require('path');

const HOST = path.join(__dirname, 'spell-host.js');

function createSpellService({ utilityProcess, getWords = () => [], timeoutMs = 15000, maxRestarts = 2, log = () => {} }) {
  let child = null;
  let crashes = 0;
  const stopping = new WeakSet(); // processes main ended itself: not counted as crashes
  let nextId = 1;
  let disposed = false;
  const pending = new Map(); // id → { resolve, timer, target }

  function settle(id, result) {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    clearTimeout(entry.timer);
    entry.resolve(result);
  }

  function send(target, op, payload) {
    const id = nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle(id, { error: 'spell-timeout' }), timeoutMs);
      pending.set(id, { resolve, timer, target });
      try {
        target.postMessage({ id, op, payload });
      } catch (_) {
        settle(id, { error: 'spell-unavailable' });
      }
    });
  }

  function start() {
    if (child) return child;
    if (disposed || crashes > maxRestarts || !utilityProcess) return null;
    let proc;
    try {
      proc = utilityProcess.fork(HOST, [], { serviceName: 'Qirtas Reader Spellcheck', stdio: 'ignore' });
    } catch (error) {
      log(`spellcheck process failed to start: ${error && error.message}`);
      return null;
    }
    child = proc;
    proc.on('message', (message) => { if (message && message.id) settle(message.id, message.result); });
    proc.on('exit', (code) => {
      if (child === proc) child = null;
      if (!stopping.has(proc)) {
        crashes += 1;
        log(`spellcheck process exited (${code})`);
      }
      for (const [id, entry] of [...pending]) if (entry.target === proc) settle(id, { error: 'spell-unavailable' });
    });
    // The personal dictionary goes first, so no answer is given without it.
    void send(proc, 'setWords', { words: getWords() });
    return proc;
  }

  function request(op, payload) {
    const target = start();
    if (!target) return Promise.resolve({ error: 'spell-unavailable' });
    return send(target, op, payload);
  }

  return {
    check: (words) => request('check', words),
    suggest: (word) => request('suggest', { word }),
    // A changed personal dictionary reaches a running process at once; a later start sends it anyway.
    setWords: (words) => (child ? send(child, 'setWords', { words }) : Promise.resolve({ ok: true })),
    running: () => !!child,
    /** Stop the process (spellcheck turned off); the next request starts it again. */
    stop() {
      const proc = child;
      child = null;
      if (!proc) return;
      stopping.add(proc);
      try { proc.kill(); } catch (_) { /* already gone */ }
    },
    dispose() {
      disposed = true;
      this.stop();
      for (const id of [...pending.keys()]) settle(id, { error: 'spell-unavailable' });
    },
  };
}

module.exports = { createSpellService, HOST };
