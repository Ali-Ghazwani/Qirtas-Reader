import { afterEach, describe, expect, test } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { writeCoverageMetadata, loadCoverageInput } = require('../../scripts/coverage-metadata.js');
const { loadExpectedFiles, collectSourceFiles } = require('../../scripts/generate-renderer-coverage.js');
const { verifyPackageEntries, REQUIRED } = require('../../scripts/verify-package-contents.js');
const { PATTERNS, fingerprint, countByRule, compareBaseline } = require('../../scripts/run-security-lint.js');
const {
  unmaskNodeModules, scannedBytes, partitionFindings, withRepoAllowlist,
} = require('../../scripts/audit-secrets-fulltree.js');

const temporary = [];
afterEach(() => {
  for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true });
  delete process.env.GITHUB_SHA;
});

describe('build and test gates', () => {
  test('renderer coverage manifest exactly matches every renderer JavaScript source', () => {
    expect(loadExpectedFiles()).toEqual(collectSourceFiles(path.resolve('src/renderer')));
  });

  test('coverage inputs require current-commit metadata and non-empty data', () => {
    process.env.GITHUB_SHA = 'test-commit';
    const directory = mkdtempSync(path.join(tmpdir(), 'qirtas-coverage-'));
    temporary.push(directory);
    const coveragePath = path.join(directory, 'coverage-final.json');
    writeFileSync(coveragePath, JSON.stringify({ '/source.js': { path: '/source.js' } }));
    writeCoverageMetadata(directory, 'unit', { sourceFiles: 1 });
    expect(loadCoverageInput(coveragePath, 'unit').metadata.commit).toBe('test-commit');
    const metadataPath = path.join(directory, 'run-metadata.json');
    const metadata = JSON.parse(readFileSync(metadataPath, 'utf8'));
    metadata.commit = 'stale-commit';
    writeFileSync(metadataPath, JSON.stringify(metadata));
    expect(() => loadCoverageInput(coveragePath, 'unit')).toThrow(/Stale coverage commit/);
  });

  test('package verification requires license inventory and rejects test payloads', () => {
    expect(verifyPackageEntries(REQUIRED.map(file => '\\' + file.replaceAll('/', '\\')))).toEqual([]);
    expect(verifyPackageEntries([...REQUIRED, 'tests/fixture.js'])).toEqual([
      'forbidden packaged path tests/fixture.js'
    ]);
  });

  test('security lint baseline rejects new or moved findings', () => {
    const findings = [{ file: 'a.js', line: 1, column: 2, severity: 1, rule: 'security/example', fatal: false }];
    const baseline = {
      expectedTotal: 1,
      fingerprintSha256: fingerprint(findings),
      countsByRule: countByRule(findings),
    };
    expect(compareBaseline(findings, baseline)).toEqual([]);
    expect(compareBaseline([...findings, { ...findings[0], line: 2 }], baseline)).not.toEqual([]);
    expect(compareBaseline([{ ...findings[0], line: 3 }], baseline)).not.toEqual([]);
  });

  test('security lint covers CommonJS scripts, including the baseline regenerator', () => {
    // regen-security-baseline.cjs rewrites the reviewed baseline; it must not be the one
    // script the gate never reads.
    expect(PATTERNS).toContain('scripts/**/*.{js,mjs,cjs}');
  });

  test('full-tree secret audit drops only the node_modules allowlist entry', () => {
    const config = [
      '[allowlist]',
      '  paths = [',
      "    '''(?:^|/)node_modules(?:/.*)?$''',",
      "    '''(?:^|/)gradlew$''',",
      '  ]',
    ].join('\n');
    const stripped = unmaskNodeModules(config);
    expect(stripped.removed).toBe(1);
    expect(stripped.body).not.toMatch(/node_modules/);
    expect(stripped.body).toMatch(/gradlew/);
  });

  // The full-tree scan passes its own --config, which stops gitleaks reading the
  // repository's .gitleaks.toml, so the repository allowlist is merged into it.
  test('full-tree secret audit adds the repository allowlist paths to the stripped default', () => {
    const entry = String.raw`    '''(?:^|/)resources/vendor/mermaid/mermaid\.min\.js$''',`;
    const stripped = ['[allowlist]', 'paths = [', "    '''(?:^|/)gradlew$''',", ']', '[[rules]]', 'paths = ['].join('\n');
    const repo = ['[extend]', 'useDefault = true', '[allowlist]', 'paths = [', entry, ']'].join('\n');
    const merged = withRepoAllowlist(stripped, repo);
    const list = merged.slice(merged.indexOf('[allowlist]'), merged.indexOf('[[rules]]'));
    expect(list).toContain(entry.trim());
    expect(list).toContain('gradlew');
    expect(merged.split(entry.trim()).length - 1).toBe(1);
    expect(() => withRepoAllowlist('[[rules]]\nid = "x"', repo)).toThrow(/allowlist/);
    expect(() => withRepoAllowlist('[allowlist]\n[[rules]]\npaths = [', repo)).toThrow(/allowlist/);
    // A regex list in another table of .gitleaks.toml is not a path allowlist.
    const rule = String.raw`    '''secret-[a-z]+''',`;
    const withRule = withRepoAllowlist(stripped, [repo, '[[rules]]', 'id = "x"', 'regexes = [', rule, ']'].join('\n'));
    expect(withRule).not.toContain(rule.trim());
    expect(() => withRepoAllowlist(stripped, '[extend]\nuseDefault = true')).toThrow(/no paths/);
  });

  test('full-tree secret audit reads the scanned byte count so an empty scan fails closed', () => {
    expect(scannedBytes('INF scanned ~393264906 bytes (393.26 MB) in 20.8s')).toBe(393264906);
    expect(scannedBytes('INF scanned ~0 bytes (0) in 7.5ms')).toBe(0);
    expect(scannedBytes('no byte count in this output')).toBeNull();
  });

  test('full-tree secret audit gates on first-party findings only', () => {
    const { firstParty, thirdParty } = partitionFindings([
      { File: 'node_modules/pkijs/build/index.js' },
      { File: 'node_modules\\@peculiar\\webcrypto\\build\\webcrypto.js' },
      { File: 'src/main/index.js' },
    ]);
    expect(firstParty.map((f) => f.File)).toEqual(['src/main/index.js']);
    expect(thirdParty).toHaveLength(2);
  });
});

describe('NSIS installer hardening', () => {
  const build = require('../../package.json').build;

  test('the installers are built with NSIS 3.12, not the 3.0.4.1 default', () => {
    expect(build.toolsets).toEqual({ nsis: '1.2.1' });
  });

  test('on Windows makensis.exe is started directly, not through makensis.cmd', () => {
    const { directCompiler } = require('../../scripts/patch-nsis-template.js');
    const wrapped = { path: path.join('bundle', 'makensis.cmd') };
    expect(directCompiler(wrapped)).toEqual({
      path: path.join('bundle', 'windows', 'makensis.exe'),
      env: { NSISDIR: path.join('bundle', 'windows') },
    });
    const other = { path: path.join('bundle', 'makensis') };
    expect(directCompiler(other)).toBe(other);
  });

  test('the toolset plugin folder, which makensis already searches, is not added again', () => {
    const { isDefaultPluginDir } = require('../../scripts/patch-nsis-template.js');
    const bundled = path.join('cache', 'nsis-bundle-3.12-abc', 'windows', 'Plugins', 'x86-unicode');
    expect(isDefaultPluginDir(bundled)).toBe(true);
    expect(isDefaultPluginDir(path.join('repo', 'build', 'x86-unicode'))).toBe(false);
  });

  test('the shipped elevate.exe stays the MIT one that THIRD-PARTY-NOTICES.md lists', () => {
    const { documentedElevate } = require('../../scripts/patch-nsis-template.js');
    const asked = [];
    documentedElevate((nsis, custom) => asked.push([nsis, custom]))('1.2.1', undefined);
    expect(asked).toEqual([['0.0.0', undefined]]);
  });

  test('the elevated setup never runs an uninstaller registered under HKCU', () => {
    expect(build.beforePack).toBe('./scripts/patch-nsis-template.js');
    const { patchInstallSection } = require('../../scripts/patch-nsis-template.js');
    const patched = patchInstallSection(readFileSync(
      require.resolve('app-builder-lib/templates/nsis/installSection.nsh'), 'utf8'));
    expect(patched).not.toMatch(/uninstallOldVersion HKEY_CURRENT_USER/);
    expect(patched).toMatch(/!insertmacro uninstallOldVersion SHELL_CONTEXT\r?\n/);
    expect(patchInstallSection(patched)).toBe(patched);
    expect(() => patchInstallSection('!include installer.nsh\n')).toThrow(/installSection\.nsh changed/);
  });
});
