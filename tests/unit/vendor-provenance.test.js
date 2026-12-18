import crypto from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (relative) => readFileSync(path.join(root, relative));
const pkg = JSON.parse(read('package.json'));
const manifest = JSON.parse(read('resources/vendor/vendor-manifest.json'));
const manifestAsset = (relative) => manifest.assets.find((asset) => asset.file === relative);

describe('vendored runtime provenance (DEP-001, DEP-002)', () => {
  test('records exact direct source versions and content hashes', () => {
    for (const source of manifest.sources) {
      expect(pkg.devDependencies[source.package]).toBe(source.version);
    }
    for (const asset of manifest.assets) {
      const digest = crypto.createHash('sha256').update(read(asset.file)).digest('hex');
      expect(digest, asset.file).toBe(asset.sha256);
    }
  });

  test('ships the project, runtime dependency, and font license texts', () => {
    expect(pkg.build.files).toEqual(expect.arrayContaining([
      'LICENSE', 'THIRD-PARTY-NOTICES.md', 'resources/vendor/**',
    ]));
    expect(read('resources/vendor/THIRD-PARTY-LICENSES.txt').toString()).toContain('mermaid@12.1.0');
    expect(read('resources/vendor/fonts/OFL-1.1.txt').toString()).toContain(
      'SIL OPEN FONT LICENSE Version 1.1',
    );
  });

  // The notices named DOMPurify 3.4.13 and KaTeX 0.17.0 while the shipped files were newer.
  test('THIRD-PARTY-NOTICES.md names the versions that are actually vendored', () => {
    const notices = read('THIRD-PARTY-NOTICES.md').toString();
    const version = (name) => manifest.sources.find((source) => source.package === name).version;
    for (const [label, name] of [
      ['marked', 'marked'], ['DOMPurify', 'dompurify'], ['KaTeX', 'katex'],
      ['highlight.js', 'highlight.js'], ['Mermaid', 'mermaid'], ['Lucide Static', 'lucide-static'],
    ]) {
      expect(notices, label).toContain(`[${label} ${version(name)}]`);
    }
  });

  test('all direct dependencies are pinned to exact versions', () => {
    for (const [name, version] of Object.entries(pkg.devDependencies)) {
      expect(version, name).toMatch(/^\d+(?:\.\d+){2}(?:[-+][0-9A-Za-z.-]+)?$/);
    }
  });
});

// The licence file had no text for packages bundled inside mermaid.min.js
// (chevrotain, langium, venn.js, vscode-languageserver, vscode-jsonrpc ...). The generator
// located packages with require.resolve, which fails for ESM-only packages, and skipped the
// failure silently together with everything below it.
// These tests read the licence files of the whole dependency closure from disk: over the
// 5 s default on a busy machine.
describe('bundled licence texts cover the whole dependency closure', { timeout: 60000 }, () => {
  const require = createRequire(import.meta.url);
  const {
    RUNTIME_ROOTS, packageDir, collectRuntimeLicenses, packagesInSources,
  } = require('../../scripts/sync-vendor.js');
  const licenses = read('resources/vendor/THIRD-PARTY-LICENSES.txt').toString();
  const sectionKeys = [...licenses.matchAll(/^={78}\n(\S+@\S+) — .*\n={78}$/gm)].map((match) => match[1]);

  // The closure, computed here from the installed tree and independently of the generator:
  // every package reachable through `dependencies` from the libraries we vendor.
  function closure() {
    const found = new Map();
    const locate = (name, from) => {
      for (let dir = from; ; dir = path.dirname(dir)) {
        const candidate = path.join(dir, 'node_modules', name);
        if (existsSync(path.join(candidate, 'package.json'))) return realpathSync(candidate);
        if (dir === root || dir === path.dirname(dir)) return null;
      }
    };
    const visit = (name, from) => {
      const dir = locate(name, from);
      expect(dir, `${name} (needed from ${from}) is not installed`).not.toBeNull();
      const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
      const key = `${manifest.name}@${manifest.version}`;
      if (found.has(key)) return;
      found.set(key, manifest);
      for (const dependency of Object.keys(manifest.dependencies || {})) visit(dependency, dir);
    };
    for (const name of RUNTIME_ROOTS) visit(name, path.resolve(root));
    return found;
  }

  // What prebuilt files carry inside them, read from the source maps they ship with. Computed
  // here with its own parser, for the two packages whose prebuilt code we vendor.
  function inlinedNames() {
    const names = new Set();
    const mapsUnder = (dir) => readdirSync(dir, { recursive: true }).map(String)
      .filter((file) => file.endsWith('.map')).map((file) => path.join(dir, file));
    const mermaidDir = path.join(root, 'node_modules', 'mermaid');
    const parserDir = path.join(root, 'node_modules', '@mermaid-js', 'parser');
    for (const mapFile of [...mapsUnder(path.join(mermaidDir, 'dist')), ...mapsUnder(path.join(parserDir, 'dist'))]) {
      for (const source of JSON.parse(readFileSync(mapFile, 'utf8')).sources) {
        const match = /^.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(source);
        if (match) names.add(match[1]);
      }
    }
    return names;
  }
  const supplements = JSON.parse(read('scripts/license-supplements/manifest.json')).packages;
  const sectionNames = new Set(sectionKeys.map((key) => key.slice(0, key.lastIndexOf('@'))));

  test('every installed package in the closure has its own section', () => {
    const expected = [...closure().keys()];
    expect(expected.length).toBeGreaterThan(100);
    for (const key of expected) expect(sectionKeys, key).toContain(key);
  });

  test('every package inlined in mermaid or its parser has a section', () => {
    const inlined = [...inlinedNames()].sort();
    expect(inlined).toEqual(expect.arrayContaining(['chevrotain', 'langium', 'vscode-jsonrpc', 'js-yaml', 'cytoscape']));
    for (const name of inlined) expect(sectionNames.has(name), name).toBe(true);
  });

  test('the file has no section beyond the closure and the tracked supplements, and none is empty', () => {
    const expected = [...closure().keys(), ...supplements.map((entry) => `${entry.name}@${entry.version}`)].sort();
    expect([...sectionKeys].sort()).toEqual(expected);
    const bodies = licenses.split(/^={78}\n\S+@\S+ — .*\n={78}$/m).slice(1);
    expect(bodies).toHaveLength(expected.length);
    for (const [index, body] of bodies.entries()) {
      expect(body.trim().length, sectionKeys[index]).toBeGreaterThan(100);
    }
  });

  test.each([
    ['chevrotain', 'Apache License'], ['@chevrotain/gast', 'Apache License'],
    ['@chevrotain/regexp-to-ast', 'Apache License'], ['@chevrotain/utils', 'Apache License'],
    ['chevrotain-allstar', 'TypeFox'], ['langium', 'TypeFox'],
    ['vscode-jsonrpc', 'Microsoft Corporation'], ['vscode-languageserver-protocol', 'Microsoft Corporation'],
    ['vscode-languageserver-types', 'Microsoft Corporation'], ['vscode-languageserver-textdocument', 'Microsoft Corporation'],
    ['js-yaml', 'Vitaly Puzrin'], ['path-browserify', 'Permission is hereby granted'],
    ['@upsetjs/venn.js', 'Permission is hereby granted'], ['@mermaid-js/parser', 'Permission is hereby granted'],
  ])('the package %s is covered by its own licence text', (name, marker) => {
    const index = sectionKeys.findIndex((key) => key.startsWith(`${name}@`));
    expect(index, name).toBeGreaterThanOrEqual(0);
    const body = licenses.split(/^={78}\n\S+@\S+ — .*\n={78}$/m).slice(1)[index];
    expect(body).toContain(marker);
  });

  test('each tracked supplement text still has the hash recorded for it', () => {
    expect(supplements.length).toBeGreaterThan(0);
    for (const entry of supplements) {
      const text = read(`scripts/license-supplements/${entry.file}`);
      expect(crypto.createHash('sha256').update(text).digest('hex'), entry.file).toBe(entry.sha256);
      expect(entry.file).toBe(`${entry.name.replace('/', '__')}@${entry.version}.txt`);
    }
  });

  test('the committed file is exactly what the generator produces today', () => {
    expect(collectRuntimeLicenses()).toBe(licenses);
  });

  test('a dependency that cannot be located stops the generator instead of being skipped', () => {
    expect(() => packageDir('qirtas-no-such-package-b10')).toThrow(/Could not locate installed package qirtas-no-such-package-b10/);
    expect(() => collectRuntimeLicenses(['marked', 'qirtas-no-such-package-b10'])).toThrow(/qirtas-no-such-package-b10/);
  });

  test('an inlined package without a tracked licence text stops the generator', () => {
    const tracked = new Map(supplements.map((entry) => [entry.name, entry]));
    const without = new Map(tracked);
    without.delete('langium');
    expect(() => collectRuntimeLicenses(RUNTIME_ROOTS, { supplements: without }))
      .toThrow(/No license text for langium \(4\.4\.0\)/);
    const wrongVersion = new Map(tracked).set('langium', { ...tracked.get('langium'), version: '3.0.0' });
    expect(() => collectRuntimeLicenses(RUNTIME_ROOTS, { supplements: wrongVersion }))
      .toThrow(/License supplement for langium is 3\.0\.0 but the bundle inlines 4\.4\.0/);
    const tampered = new Map(tracked).set('langium', { ...tracked.get('langium'), sha256: '0'.repeat(64) });
    expect(() => collectRuntimeLicenses(RUNTIME_ROOTS, { supplements: tampered }))
      .toThrow(/License supplement changed: langium@4\.4\.0\.txt/);
  }, 60000); // reads every source map of 137 packages

  test('packages without a main entry are located (the cause of the gap)', () => {
    for (const name of ['@mermaid-js/parser', '@upsetjs/venn.js']) {
      const dir = packageDir(name, packageDir('mermaid'));
      expect(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).name).toBe(name);
    }
  });

  test('packagesInSources reads names and pnpm versions from source-map paths', () => {
    const found = packagesInSources([
      '../src/own-code.ts',
      '../../../node_modules/.pnpm/chevrotain@11.1.2/node_modules/chevrotain/lib/src/api.js',
      '../../../node_modules/.pnpm/@chevrotain+gast@11.1.2/node_modules/@chevrotain/gast/lib/src/model.js',
      '../../../node_modules/.pnpm/langium@4.2.0_peer@1.0.0/node_modules/langium/lib/index.js',
      '../../../node_modules/.pnpm/langium@4.2.0_peer@1.0.0/node_modules/vscode-uri/lib/esm/index.mjs',
      '../../node_modules/d3-array/src/max.js',
      '../../node_modules/@scope/pkg/index.js',
    ]);
    expect(Object.fromEntries([...found].map(([name, versions]) => [name, [...versions]]))).toEqual({
      chevrotain: ['11.1.2'],
      '@chevrotain/gast': ['11.1.2'],
      langium: ['4.2.0'],
      'vscode-uri': [null], // the store directory belongs to langium, not to this package
      'd3-array': [null],
      '@scope/pkg': [null],
    });
  });

  // NOTICES is hand-written; the licence file is generated from the closure. A package
  // whose licence asks more than attribution (EPL, MPL, (L)GPL, CDDL) must be named in
  // NOTICES too, not only in the licence file.
  const notices = read('THIRD-PARTY-NOTICES.md').toString();
  const sections = [...licenses.matchAll(/^={78}\n(\S+)@(\S+) — (.*)\n={78}$/gm)]
    .map(([, name, version, licence]) => ({ name, version, licence }));

  test('NOTICES names every bundled package under a licence that asks more than attribution', () => {
    const strong = sections.filter((s) => /\b(EPL|MPL|LGPL|GPL|AGPL|CDDL|EUPL|CPL|SSPL)\b/.test(s.licence));
    expect(strong.map((s) => s.name)).toContain('elkjs');
    const rows = notices.split('\n').filter((line) => line.startsWith('| ['));
    for (const s of strong) {
      // The row names the package and version (any casing), its licence, and where to get it.
      const row = rows.find((line) => line.toLowerCase().startsWith(`| [${s.name} ${s.version}](`.toLowerCase()));
      expect(row, `${s.name}@${s.version}`).toBeDefined();
      for (const id of s.licence.match(/[A-Z][A-Za-z]*-\d\.\d/g) ?? []) expect(row, `${s.name} ${id}`).toContain(id);
      expect(row, `${s.name} source`).toMatch(/\]\(https:\/\//);
    }
  });

  test('NOTICES names a second, nested version of a vendored library', () => {
    const extra = sections.filter((s) => RUNTIME_ROOTS.includes(s.name)
      && sections.filter((t) => t.name === s.name).length > 1
      && !notices.includes(`[${s.name} ${s.version}](`));
    expect(extra.map((s) => `${s.name}@${s.version}`)).toEqual([]);
  });

  // The minifier drops the elkjs copyright header, so NOTICES is where it is kept. If Mermaid
  // ever drops elk this fails and the row should go too; a Mermaid bump may reword the anchor
  // string (another is "ELK Layered").
  test('the Mermaid bundle carries elkjs and NOTICES keeps its copyright and source', () => {
    const bundle = read('resources/vendor/mermaid/mermaid.min.js').toString();
    expect(bundle).toContain('Eclipse Layout Kernel');
    expect(notices).toContain('Kiel University');
    expect(notices).toContain('https://github.com/kieler/elkjs');
  });
});

// The app fonts and the privileged NSIS EnVar plug-in are static repo assets, not npm
// outputs, so nothing else forces them into the manifest. A missing entry would leave the
// file swappable with no gate noise; the hash check below is what pins the bytes.
describe('static vendored assets are pinned (app fonts, EnVar.dll)', () => {
  const staticAssets = [
    ...readdirSync(path.join(root, 'resources/vendor/fonts'))
      .filter((file) => file.endsWith('.woff2')).sort()
      .map((file) => `resources/vendor/fonts/${file}`),
    'build/x86-unicode/EnVar.dll',
  ];

  test('the manifest carries an entry for every static asset', () => {
    for (const asset of staticAssets) {
      expect(manifestAsset(asset), asset).toBeDefined();
    }
  });

  test('each pinned static asset still hashes to its manifest entry', () => {
    for (const asset of staticAssets) {
      const digest = crypto.createHash('sha256').update(read(asset)).digest('hex');
      expect(digest, asset).toBe(manifestAsset(asset).sha256);
    }
  });
});

// The licence supplements record the npm tarball's sha512, and vendor:sync now
// checks it, hash first, before reading the LICENSE out of the tarball. No network here: the
// tarball is built in the test and handed to the verifier.
describe('licence supplements are verified against their npm tarballs', () => {
  const require = createRequire(import.meta.url);
  const zlib = require('node:zlib');
  const {
    verifySupplementTarballs, tarballIntegrity, licenseFromTarball, tarballUrl,
  } = require('../../scripts/sync-vendor.js');

  function tarWith(entries) {
    const blocks = [];
    for (const [name, body] of entries) {
      const header = Buffer.alloc(512);
      header.write(name, 0, 'utf8');
      header.write(Buffer.byteLength(body).toString(8).padStart(11, '0') + '\0', 124, 'ascii');
      header.write('0', 156, 'ascii');
      blocks.push(header, Buffer.from(body), Buffer.alloc((512 - (Buffer.byteLength(body) % 512)) % 512));
    }
    return zlib.gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
  }
  const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
  const text = 'MIT License\n\nCopyright (c) fake';
  const tgz = tarWith([['package/package.json', '{}'], ['package/LICENSE', `${text}\n`]]);
  const readTracked = () => `${text}\n`;
  const entry = { name: 'fake', version: '1.0.0', file: 'fake@1.0.0.txt', sha256: sha(`${text}\n`), tarballSha512: tarballIntegrity(tgz) };

  test('a tarball whose sha512 and LICENSE match is accepted', async () => {
    const calls = [];
    await expect(verifySupplementTarballs([entry], { readTracked, fetchTarball: async (...args) => { calls.push(args); return tgz; } }))
      .resolves.toBeUndefined();
    expect(calls).toEqual([['fake', '1.0.0']]);
    expect(licenseFromTarball(tgz)).toBe(text);
  });

  test('a file inside a LICENSE.d folder is not taken for the package LICENSE', () => {
    const nested = tarWith([['package/LICENSE.d/notes', 'not the licence\n'], ['package/LICENSE', `${text}\n`]]);
    expect(licenseFromTarball(nested)).toBe(text);
  });

  test('a changed tarball is refused before it is decompressed', async () => {
    // Not gzip at all: a zlib error here would mean it was unpacked before the hash check.
    await expect(verifySupplementTarballs([entry], { readTracked, fetchTarball: async () => Buffer.from('not a gzip') }))
      .rejects.toThrow(/Tarball hash mismatch for fake@1\.0\.0/);
  });

  test('a tarball with the right hash but another LICENSE is refused', async () => {
    const other = tarWith([['package/LICENSE', 'Another licence\n']]);
    await expect(verifySupplementTarballs([{ ...entry, tarballSha512: tarballIntegrity(other) }], { readTracked, fetchTarball: async () => other }))
      .rejects.toThrow(/differs from the tracked fake@1\.0\.0\.txt/);
  });

  test('CRLF line ends in the tarball do not count as a different licence', async () => {
    const crlf = tarWith([['package/LICENSE', `${text.replace(/\n/g, '\r\n')}\r\n`]]);
    await expect(verifySupplementTarballs([{ ...entry, tarballSha512: tarballIntegrity(crlf) }], { readTracked, fetchTarball: async () => crlf }))
      .resolves.toBeUndefined();
  });

  test('a licence kept in another file (licenseSource) must appear in it verbatim', async () => {
    const readme = tarWith([['package/README.md', `# fake\n\n## License\n\n${text}\n\nmore`]]);
    const withSource = { ...entry, licenseSource: 'package/README.md', tarballSha512: tarballIntegrity(readme) };
    await expect(verifySupplementTarballs([withSource], { readTracked, fetchTarball: async () => readme })).resolves.toBeUndefined();
    const edited = tarWith([['package/README.md', `## License\n\n${text.replace('fake', 'someone else')}`]]);
    await expect(verifySupplementTarballs([{ ...withSource, tarballSha512: tarballIntegrity(edited) }], { readTracked, fetchTarball: async () => edited }))
      .rejects.toThrow(/differs from the tracked/);
  });

  test('a failed download stops the run', async () => {
    await expect(verifySupplementTarballs([entry], { readTracked, fetchTarball: async () => { throw new Error('offline'); } }))
      .rejects.toThrow(/offline/);
  });

  test('tarball URLs follow the registry layout, scoped names included', () => {
    expect(tarballUrl('fastdom', '1.0.12')).toBe('https://registry.npmjs.org/fastdom/-/fastdom-1.0.12.tgz');
    expect(tarballUrl('@scope/pkg', '1.0.0')).toBe('https://registry.npmjs.org/@scope/pkg/-/pkg-1.0.0.tgz');
  });

  test('every recorded tarballSha512 is a 64-byte sha512 digest', () => {
    const supplements = JSON.parse(read('scripts/license-supplements/manifest.json')).packages;
    expect(supplements.length).toBeGreaterThan(0);
    for (const s of supplements) expect(Buffer.from(s.tarballSha512, 'base64').length, s.name).toBe(64);
  });
});

// Vendor:check rebuilt from whatever node_modules held, so its "exact locked
// sources" message was only true after `npm ci`. It now compares the installed closure with
// package-lock.json first.
describe('the installed vendor closure matches package-lock.json', () => {
  const require = createRequire(import.meta.url);
  const { lockMismatches, installedClosure } = require('../../scripts/sync-vendor.js');

  test('a package installed at another version than the lockfile is reported', () => {
    const lock = { packages: { 'node_modules/marked': { version: '2.0.0' }, 'node_modules/katex': { version: '1.0.0' } } };
    expect(lockMismatches([['node_modules/marked', '1.0.0'], ['node_modules/katex', '1.0.0'], ['node_modules/gone', '1.0.0']], lock))
      .toEqual(['node_modules/marked is 1.0.0 but package-lock.json has 2.0.0', 'node_modules/gone is not in package-lock.json']);
  });

  test('the real installed closure matches the lockfile', () => {
    const installed = installedClosure();
    expect(installed.length).toBeGreaterThan(50);
    expect(lockMismatches(installed, JSON.parse(read('package-lock.json')))).toEqual([]);
  }, 60000);
});
