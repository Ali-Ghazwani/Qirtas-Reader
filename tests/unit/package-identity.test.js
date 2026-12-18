/**
 * Pins the packaging identity in package.json, so a change that reverts the product name,
 * appId or publisher metadata is caught by the unit suite.
 */
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(resolve(__dirname, '../../package.json'), 'utf8'));
const { UUID } = createRequire(import.meta.url)('builder-util-runtime');

describe('package.json identity — Qirtas Reader', () => {
  // The name decides the userData folder (%APPDATA%\qirtasreader). A top-level
  // productName would silently move it again, so it stays under build only.
  test('npm package name is the qirtasreader slug, and no top-level productName moves userData', () => {
    expect(pkg.name).toBe('qirtasreader');
    expect(pkg.productName).toBeUndefined();
  });

  test('build.productName is the display name', () => {
    expect(pkg.build.productName).toBe('Qirtas Reader');
  });

  test('build.appId is the reverse-DNS Ali Ghazwani id', () => {
    expect(pkg.build.appId).toBe('com.alighazwani.qirtasreader');
  });

  // electron-builder names the NSIS uninstall key, the install key and the installer
  // mutex after this GUID. The installer scripts spell the same value, so it is written out
  // here, and it is the one electron-builder derives from the appId.
  test('nsis.guid is the GUID electron-builder derives from the appId', () => {
    const builderNamespace = UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3');
    expect(pkg.build.nsis.guid).toBe('9a8cd1d9-6918-5384-abd6-aea46f3c8ba7');
    expect(pkg.build.nsis.guid).toBe(UUID.v5(pkg.build.appId, builderNamespace));
  });

  test('nsis.shortcutName is the display name', () => {
    expect(pkg.build.nsis.shortcutName).toBe('Qirtas Reader');
  });

  test('the display name is Qirtas Reader everywhere users see it', () => {
    const visible = [
      pkg.description, pkg.build.productName, pkg.build.nsis.shortcutName,
      pkg.build.nsis.artifactName, pkg.build.portable.artifactName, pkg.build.linux.artifactName,
      pkg.build.linux.desktop?.entry?.Name ?? pkg.build.linux.desktop?.Name,
    ];
    for (const value of visible) {
      expect(value).toBeTruthy();
      expect(value).toMatch(/Qirtas[ -]Reader/);
    }
  });

  test('publisher (author) and license are declared as Ali Ghazwani / MIT', () => {
    expect(String(pkg.author || '')).toContain('Ali Ghazwani');
    expect(pkg.license).toBe('MIT');
  });

  test('the name, appId and product name all say qirtas', () => {
    expect(pkg.name.toLowerCase()).toContain('qirtas');
    expect(pkg.build.appId.toLowerCase()).toContain('qirtas');
    expect(pkg.build.productName.toLowerCase()).toContain('qirtas');
  });
});
