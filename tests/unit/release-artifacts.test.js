import { afterEach, describe, expect, test } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  PUBLIC_ARTIFACT_NAMES,
  expectedArtifactNames,
  validateReleaseEntries,
} = require('../../scripts/release-artifacts.js');
const {
  verifyChecksums,
  writeChecksums,
} = require('../../scripts/write-artifact-checksums.js');
const pkg = require('../../package.json');

const temporary = [];
afterEach(() => {
  for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function releaseDirectory() {
  const directory = mkdtempSync(path.join(tmpdir(), 'qirtas-release-'));
  temporary.push(directory);
  return directory;
}

function seedArtifacts(directory, version = '1.0.0') {
  for (const name of expectedArtifactNames(version)) {
    writeFileSync(path.join(directory, name), `artifact:${name}`);
  }
}

describe('public v1 release artifact contract', () => {
  test('pins the exact supported public filenames', () => {
    expect(PUBLIC_ARTIFACT_NAMES).toEqual([
      'Qirtas-Reader-{version}-Windows-NSIS-x64.exe',
      'Qirtas-Reader-{version}-Windows-NSIS-arm64.exe',
      'Qirtas-Reader-{version}-Windows-Portable-multiarch.exe',
      'Qirtas-Reader-{version}-Windows-Inno-x64.exe',
      'Qirtas-Reader-{version}-Windows-Inno-x64.source-manifest.json',
      'Qirtas-Reader-{version}-Linux-x86_64.AppImage',
      'Qirtas-Reader-{version}-Linux-arm64.AppImage',
      'Qirtas-Reader-{version}-Linux-amd64.deb',
      'Qirtas-Reader-{version}-Linux-arm64.deb',
    ]);
  });

  test('macOS is not part of the contract: it is not built or tested', () => {
    expect(PUBLIC_ARTIFACT_NAMES.filter((name) => /mac|darwin|\.dmg$|\.zip$/i.test(name))).toEqual([]);
    expect(validateReleaseEntries([...expectedArtifactNames('2.0.0'), 'Qirtas-Reader-2.0.0-macOS-arm64.dmg'], '2.0.0'))
      .toEqual(['unexpected artifact Qirtas-Reader-2.0.0-macOS-arm64.dmg']);
  });

  test('rejects missing, extra, duplicate, and case-colliding entries', () => {
    const exact = expectedArtifactNames('1.0.0');
    expect(validateReleaseEntries(exact, '1.0.0')).toEqual([]);
    expect(validateReleaseEntries(exact.slice(1), '1.0.0')).toContain(`missing artifact ${exact[0]}`);
    expect(validateReleaseEntries([...exact, 'surprise.exe'], '1.0.0')).toContain('unexpected artifact surprise.exe');
    expect(validateReleaseEntries([...exact, exact[0]], '1.0.0')).toContain(`duplicate artifact ${exact[0]}`);
    expect(validateReleaseEntries([...exact, exact[0].toUpperCase()], '1.0.0')).toContain(
      `case-insensitive artifact collision ${exact[0]} / ${exact[0].toUpperCase()}`,
    );
    expect(() => expectedArtifactNames('01.0.0')).toThrow(/Invalid release version/);
  });

  test('writes and verifies one canonical SHA-256 manifest for only the exact allowlist', () => {
    const directory = releaseDirectory();
    seedArtifacts(directory);
    const checksumPath = writeChecksums(directory, '1.0.0');
    const lines = readFileSync(checksumPath, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(9);
    expect(lines.map(line => line.slice(66))).toEqual(expectedArtifactNames('1.0.0').slice().sort());
    expect(verifyChecksums(directory, '1.0.0')).toEqual([]);
  });

  test('fails closed for extra files and checksum tampering', () => {
    const directory = releaseDirectory();
    seedArtifacts(directory);
    writeChecksums(directory, '1.0.0');
    writeFileSync(path.join(directory, expectedArtifactNames('1.0.0')[0]), 'tampered');
    expect(verifyChecksums(directory, '1.0.0')).toContain(
      `checksum mismatch ${expectedArtifactNames('1.0.0')[0]}`,
    );
    writeFileSync(path.join(directory, 'surprise.exe'), 'unexpected');
    expect(() => writeChecksums(directory, '1.0.0')).toThrow(/unexpected artifact surprise\.exe/);
  });

  // A folder in dist/release was hashed like a file, so the check threw EISDIR
  // instead of listing it.
  test('a sub-directory is reported as unexpected instead of throwing EISDIR', () => {
    const directory = releaseDirectory();
    seedArtifacts(directory);
    writeChecksums(directory, '1.0.0');
    mkdirSync(path.join(directory, 'stray'));
    const errors = verifyChecksums(directory, '1.0.0');
    expect(errors).toContain('unexpected artifact stray/');
    expect(errors).not.toContain('SHA256SUMS.txt is not canonical');
  });

  test('rejects a valid but non-canonical checksum line order', () => {
    const directory = releaseDirectory();
    seedArtifacts(directory);
    const checksumPath = writeChecksums(directory, '1.0.0');
    const lines = readFileSync(checksumPath, 'utf8').trim().split('\n').reverse();
    writeFileSync(checksumPath, `${lines.join('\n')}\n`);
    expect(verifyChecksums(directory, '1.0.0')).toContain('SHA256SUMS.txt is not canonical');
  });

  test('package metadata and electron-builder names match the public contract', () => {
    expect(pkg.repository).toEqual({
      type: 'git',
      url: 'git+https://github.com/Ali-Ghazwani/Qirtas-Reader.git',
    });
    expect(pkg.homepage).toBe('https://github.com/Ali-Ghazwani/Qirtas-Reader#readme');
    expect(pkg.bugs).toEqual({ url: 'https://github.com/Ali-Ghazwani/Qirtas-Reader/issues' });
    expect(pkg.build.nsis.artifactName).toBe('Qirtas-Reader-${version}-Windows-NSIS-${arch}.${ext}');
    expect(pkg.build.nsis.buildUniversalInstaller).toBe(false); // one installer per architecture, not one 200 MB file
    expect(pkg.build.portable.artifactName).toBe('Qirtas-Reader-${version}-Windows-Portable-multiarch.${ext}');
    expect(pkg.build).not.toHaveProperty('mac'); // macOS is not built
    expect(pkg.build.linux.artifactName).toBe('Qirtas-Reader-${version}-Linux-${arch}.${ext}');
  });

  test('NSIS Installed Apps name omits the version number', () => {
    expect(pkg.build.nsis.uninstallDisplayName).toBe('${productName}');
  });
});
