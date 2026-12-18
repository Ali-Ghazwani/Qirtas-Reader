/**
 * spell-boundaries.test.js — the local spellchecker stays local.
 *
 * Its main-side code loads no network module, its renderer code calls nothing but the bridge,
 * Chromium's own spellchecker (which downloads dictionaries) stays off, and every bundled file
 * matches the SHA-256 recorded in resources/spell/SOURCES.json and ships in the package.
 */
import { describe, test, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const mainSpell = readdirSync(path.join(root, 'src/main/spell')).map((name) => `src/main/spell/${name}`)
  .concat('src/main/spelling-words-store.js');
const rendererSpell = ['spell-check.js', 'spell-exclusions.js', 'spell-tokenize.js'].map((name) => `src/renderer/editor/${name}`);
const NETWORK = /require\(\s*['"](?:node:)?(?:https?|http2|net|tls|dgram|dns|child_process)['"]\s*\)|\bnet\.request\b|\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/;

describe('local spellcheck boundaries', () => {
  test('main-side spell code loads no network or process module', () => {
    expect(mainSpell.length).toBeGreaterThanOrEqual(5);
    for (const file of mainSpell) expect(read(file), file).not.toMatch(NETWORK);
  });

  test('renderer spell code imports only its siblings and makes no request', () => {
    for (const file of rendererSpell) {
      const text = read(file);
      expect(text, file).not.toMatch(NETWORK);
      for (const [, spec] of text.matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)) expect(spec, file).toMatch(/^\.\/spell-[\w-]+\.js$/);
    }
  });

  test('only an empty Dictionaries folder is removed from the profile', async () => {
    const { removeEmptyDictionaryFolder } = require('../../src/main/spellcheck-off');
    const profile = mkdtempSync(path.join(os.tmpdir(), 'qirtas-dict-'));
    const folder = path.join(profile, 'Dictionaries');
    mkdirSync(folder);
    removeEmptyDictionaryFolder({ storagePath: profile });
    await expect.poll(() => existsSync(folder)).toBe(false);
    mkdirSync(folder);
    writeFileSync(path.join(folder, 'kept.bdic'), 'x');
    removeEmptyDictionaryFolder({ storagePath: profile });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(existsSync(path.join(folder, 'kept.bdic'))).toBe(true);
    rmSync(profile, { recursive: true, force: true });
  });

  test('Chromium’s spellchecker stays off in the main window', () => {
    expect(read('src/main/window-controller.js')).toMatch(/spellcheck:\s*false/);
  });

  test('every bundled spell file matches SOURCES.json and ships in the package', () => {
    const sources = JSON.parse(read('resources/spell/SOURCES.json'));
    for (const [name, entry] of Object.entries(sources.files)) {
      const digest = createHash('sha256').update(readFileSync(path.join(root, 'resources/spell', name))).digest('hex');
      expect(digest, name).toBe(entry.sha256);
    }
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.build.files).toContain('resources/spell/**');
    const licenses = read('resources/spell/LICENSES.md');
    for (const name of ['MPL-1.1.txt', 'hunspell-LICENSE.txt', 'ar-COPYING.txt', 'ar-AUTHORS.txt', 'en_US-LICENSE.txt']) {
      expect(licenses).toContain(name);
      expect(read(`resources/spell/${name}`).length, name).toBeGreaterThan(100);
    }
    expect(read('resources/spell/MPL-1.1.txt')).toContain('MOZILLA PUBLIC LICENSE');
    expect(read('THIRD-PARTY-NOTICES.md')).toContain('resources/spell/LICENSES.md');
  });
});
