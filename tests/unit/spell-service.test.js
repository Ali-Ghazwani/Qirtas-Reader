/**
 * spell-service.test.js — main starts the spellcheck process on demand, gives up after
 * repeated crashes, and never leaves a request without an answer. utilityProcess is a fake.
 */
import { afterEach, describe, test, expect, vi } from 'vitest';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createSpellService, HOST } from '../../src/main/spell/spell-service.js';

afterEach(() => vi.useRealTimers());

/** A fake utility process: answers each request with `reply(op, payload)` (or not at all). */
function fakeUtility(reply = (op) => (op === 'setWords' ? { ok: true } : { misspelled: { ar: [], en: [] } })) {
  const procs = [];
  const fork = vi.fn(() => {
    const proc = new EventEmitter();
    proc.sent = [];
    proc.postMessage = vi.fn((message) => {
      proc.sent.push(message);
      const result = reply(message.op, message.payload, proc);
      if (result !== undefined) queueMicrotask(() => proc.emit('message', { id: message.id, result }));
    });
    proc.kill = vi.fn(() => proc.emit('exit', 0));
    proc.crash = (code = 1) => proc.emit('exit', code);
    procs.push(proc);
    return proc;
  });
  return { utilityProcess: { fork }, fork, procs };
}

describe('spell service', () => {
  test('starts the process on the first request, with the personal words first', async () => {
    const { utilityProcess, fork, procs } = fakeUtility();
    const service = createSpellService({ utilityProcess, getWords: () => ['Qirtas'] });
    expect(fork).not.toHaveBeenCalled();
    expect(service.running()).toBe(false);
    expect(await service.check({ ar: [], en: ['x'] })).toEqual({ misspelled: { ar: [], en: [] } });
    expect(fork).toHaveBeenCalledWith(HOST, [], { serviceName: 'Qirtas Reader Spellcheck', stdio: 'ignore' });
    expect(path.basename(HOST)).toBe('spell-host.js');
    expect(procs[0].sent.map((m) => m.op)).toEqual(['setWords', 'check']);
    expect(procs[0].sent[0].payload).toEqual({ words: ['Qirtas'] });
    expect(service.running()).toBe(true);
    await service.suggest('x');
    expect(fork).toHaveBeenCalledTimes(1);
    expect(procs[0].sent[2]).toMatchObject({ op: 'suggest', payload: { word: 'x' } });
  });

  test('no utilityProcess: every request is unavailable', async () => {
    const service = createSpellService({ utilityProcess: null });
    expect(await service.check({ ar: [], en: ['x'] })).toEqual({ error: 'spell-unavailable' });
  });

  test('a fork that throws is logged and answered as unavailable', async () => {
    const log = vi.fn();
    const service = createSpellService({ utilityProcess: { fork: () => { throw new Error('no'); } }, log });
    expect(await service.suggest('x')).toEqual({ error: 'spell-unavailable' });
    expect(log).toHaveBeenCalledWith('spellcheck process failed to start: no');
  });

  test('a request with no answer times out', async () => {
    vi.useFakeTimers();
    const { utilityProcess } = fakeUtility((op) => (op === 'setWords' ? { ok: true } : undefined));
    const service = createSpellService({ utilityProcess, timeoutMs: 1000 });
    const answer = service.check({ ar: [], en: ['x'] });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await answer).toEqual({ error: 'spell-timeout' });
  });

  test('a crash answers the pending requests and the next request starts a new process', async () => {
    const { utilityProcess, fork, procs } = fakeUtility((op) => (op === 'setWords' ? { ok: true } : undefined));
    const log = vi.fn();
    const service = createSpellService({ utilityProcess, log });
    const answer = service.check({ ar: [], en: ['x'] });
    procs[0].crash(3);
    expect(await answer).toEqual({ error: 'spell-unavailable' });
    expect(log).toHaveBeenCalledWith('spellcheck process exited (3)');
    expect(service.running()).toBe(false);
    void service.check({ ar: [], en: ['x'] });
    expect(fork).toHaveBeenCalledTimes(2);
  });

  test('after maxRestarts crashes the spellchecker stays off', async () => {
    const { utilityProcess, fork, procs } = fakeUtility();
    const service = createSpellService({ utilityProcess, maxRestarts: 2 });
    for (let i = 0; i < 3; i += 1) {
      await service.check({ ar: [], en: ['x'] });
      procs.at(-1).crash();
    }
    expect(fork).toHaveBeenCalledTimes(3);
    expect(await service.check({ ar: [], en: ['x'] })).toEqual({ error: 'spell-unavailable' });
    expect(fork).toHaveBeenCalledTimes(3);
  });

  test('stop (spellcheck turned off) is not a crash, however often', async () => {
    const { utilityProcess, fork, procs } = fakeUtility();
    const log = vi.fn();
    const service = createSpellService({ utilityProcess, maxRestarts: 0, log });
    for (let i = 0; i < 4; i += 1) {
      await service.check({ ar: [], en: ['x'] });
      service.stop();
      expect(procs.at(-1).kill).toHaveBeenCalled();
    }
    expect(fork).toHaveBeenCalledTimes(4);
    expect(log).not.toHaveBeenCalled();
    service.stop(); // nothing running: no-op
  });

  test('an answer from a stopped process does not settle the new one’s requests', async () => {
    const { utilityProcess, procs } = fakeUtility((op) => (op === 'setWords' ? { ok: true } : undefined));
    const service = createSpellService({ utilityProcess });
    const first = service.check({ ar: [], en: ['a'] });
    service.stop();
    expect(await first).toEqual({ error: 'spell-unavailable' });
    const second = service.check({ ar: [], en: ['b'] });
    const id = procs[1].sent.at(-1).id;
    procs[1].emit('message', { id, result: { misspelled: { ar: [], en: ['b'] } } });
    expect(await second).toEqual({ misspelled: { ar: [], en: ['b'] } });
  });

  test('setWords reaches a running process only', async () => {
    const { utilityProcess, fork, procs } = fakeUtility();
    const service = createSpellService({ utilityProcess });
    expect(await service.setWords(['a'])).toEqual({ ok: true });
    expect(fork).not.toHaveBeenCalled();
    await service.check({ ar: [], en: ['x'] });
    await service.setWords(['a', 'b']);
    expect(procs[0].sent.at(-1)).toMatchObject({ op: 'setWords', payload: { words: ['a', 'b'] } });
  });

  test('a postMessage that throws answers unavailable', async () => {
    const { utilityProcess, procs } = fakeUtility();
    const service = createSpellService({ utilityProcess });
    await service.check({ ar: [], en: ['x'] });
    procs[0].postMessage = () => { throw new Error('closed'); };
    expect(await service.suggest('x')).toEqual({ error: 'spell-unavailable' });
  });

  test('dispose ends the process, answers what is pending and starts nothing again', async () => {
    const { utilityProcess, fork, procs } = fakeUtility((op) => (op === 'setWords' ? { ok: true } : undefined));
    const service = createSpellService({ utilityProcess });
    const pending = service.check({ ar: [], en: ['x'] });
    service.dispose();
    expect(procs[0].kill).toHaveBeenCalled();
    expect(await pending).toEqual({ error: 'spell-unavailable' });
    expect(await service.check({ ar: [], en: ['x'] })).toEqual({ error: 'spell-unavailable' });
    expect(fork).toHaveBeenCalledTimes(1);
  });

  test('messages without an id are ignored', async () => {
    const { utilityProcess, procs } = fakeUtility();
    const service = createSpellService({ utilityProcess });
    await service.check({ ar: [], en: ['x'] });
    expect(() => { procs[0].emit('message', null); procs[0].emit('message', { result: 1 }); }).not.toThrow();
  });
});
