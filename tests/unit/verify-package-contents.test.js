import { describe, expect, test } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const {
  REQUIRED, FORBIDDEN_PREFIXES, normalizeEntries, verifyPackageEntries,
  INSTALLER_TOOLING, findInstallerTooling, archiveVersionFailure,
} = require('../../scripts/verify-package-contents.js');

describe('packaged asar contents', () => {
  // The gate walks everything under dist/, where older builds can sit next to the new
  // one; an archive of another version must fail it, not pass for the release.
  test('an archive of another version fails, the current version passes', () => {
    const json = (version) => Buffer.from(JSON.stringify({ name: 'qirtasreader', version }));
    expect(archiveVersionFailure(json('1.0.0'), '1.0.0')).toBe('');
    expect(archiveVersionFailure(json('2.1.0'), '1.0.0')).toBe('packaged version 2.1.0 is not 1.0.0 (an older build left in dist/?)');
    expect(archiveVersionFailure(Buffer.from('not json'), '1.0.0')).toBe('packaged package.json is unreadable');
  });

  test('accepts an archive carrying every required licence file', () => {
    expect(verifyPackageEntries([...REQUIRED, 'src/renderer/app.js'])).toEqual([]);
  });

  test('reports each missing required file by name', () => {
    const failures = verifyPackageEntries(REQUIRED.filter(f => f !== 'LICENSE'));
    expect(failures).toEqual(['missing LICENSE']);
  });

  test('rejects a forbidden path prefix', () => {
    const failures = verifyPackageEntries([...REQUIRED, 'tests/e2e/smoke.spec.js']);
    expect(failures).toEqual(['forbidden packaged path tests/e2e/smoke.spec.js']);
  });

  test('normalises leading separators and backslashes before matching', () => {
    expect(normalizeEntries(['\\LICENSE', '/tests\\e2e\\a.js'])).toEqual(['LICENSE', 'tests/e2e/a.js']);
    // A backslash path must still trip the forbidden-prefix check after normalising.
    expect(verifyPackageEntries([...REQUIRED, '\\tests\\e2e\\a.js']))
      .toEqual(['forbidden packaged path tests/e2e/a.js']);
  });

  test('FORBIDDEN_PREFIXES covers the directories that must never ship', () => {
    expect(FORBIDDEN_PREFIXES).toEqual(expect.arrayContaining(['.git/', 'tests/', 'coverage/']));
  });
});

// electron-winstaller vendors ~31 MB of Windows installer tooling, including 7-Zip 16.04
// (2016) which carries a KEV-listed CVE. It arrives as a REQUIRED peer dependency of
// app-builder-lib -- peerDependenciesMeta does not mark it optional -- and upgrading does not
// help: electron-winstaller@5.4.4, the latest, vendors the same 7-Zip 16.04 as 5.4.0 (measured
// from both tarballs' vendor/7z-x64.exe FileVersion). This project builds nsis and
// portable targets and never a squirrel target, so none of it is reachable.
//
// These assertions make that a gate, so "not shipped" is enforced on every build.
describe('vendored installer tooling never reaches dist/', () => {
  test('matches the 7-Zip, Squirrel and WiX binaries electron-winstaller vendors', () => {
    const vendored = [
      '7z.exe', '7z.dll', '7z-x64.exe', '7z-x64.dll', '7z-arm64.exe', '7z-arm64.dll',
      'Squirrel.exe', 'Squirrel.com', 'Squirrel-Mono.exe', 'StubExecutable.exe',
      'SyncReleases.exe', 'WriteZipToSetup.exe', 'candle.exe', 'light.exe',
      'signtool.exe', 'rcedit.exe', 'nuget.exe', 'wix.dll', 'winterop.dll', 'wconsole.dll',
    ];
    for (const name of vendored) {
      expect(INSTALLER_TOOLING.some(re => re.test(name)), name).toBe(true);
    }
  });

  test('does not match the application binaries or installers this project ships', () => {
    // The names come from package.json and the release allowlist, so they follow
    // a rename.
    const pkg = require('../../package.json');
    const { expectedArtifactNames } = require('../../scripts/release-artifacts.js');
    const shipped = [
      `${pkg.build.productName}.exe`,
      ...expectedArtifactNames(pkg.version),
      'elevate.exe', 'app.asar', 'LICENSE', 'ffmpeg.dll', 'libEGL.dll', 'vk_swiftshader.dll',
    ];
    for (const name of shipped) {
      expect(INSTALLER_TOOLING.some(re => re.test(name)), name).toBe(false);
    }
  });

  test('finds vendored tooling anywhere in the tree, and reports a clean tree as empty', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'qirtas-dist-'));
    try {
      mkdirSync(path.join(dir, 'win-unpacked', 'resources'), { recursive: true });
      writeFileSync(path.join(dir, 'win-unpacked', 'Qirtas Reader.exe'), '');
      writeFileSync(path.join(dir, 'win-unpacked', 'resources', 'app.asar'), '');
      expect(findInstallerTooling(dir)).toEqual([]);

      // A nested leak must still be caught -- this is the shape a packaging change would take.
      writeFileSync(path.join(dir, 'win-unpacked', 'resources', '7z-x64.exe'), '');
      expect(findInstallerTooling(dir).map(p => path.basename(p))).toEqual(['7z-x64.exe']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('returns empty for a directory that does not exist', () => {
    expect(findInstallerTooling(path.join(tmpdir(), 'qirtas-no-such-dist-4c1f'))).toEqual([]);
  });
});
