/**
 * build-config.test.js — cross-platform packaging config. The Linux artifacts can't be
 * BUILT on this win32 host, but the electron-builder config is validated here so it doesn't
 * Silently rot. macOS is not built: no mac config or entitlements are kept.
 */
import { describe, test, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const targetsOf = (cfg) => (cfg?.target || []).map((t) => (typeof t === 'string' ? t : t.target));

describe('electron-builder cross-platform config', () => {
  // macOS is not built or tested, so a mac block was only config that could rot.
  test('macOS is not built: no mac or dmg build config and no entitlements files', () => {
    expect(pkg.build).not.toHaveProperty('mac');
    expect(pkg.build).not.toHaveProperty('dmg');
    expect(JSON.stringify(pkg.build)).not.toMatch(/dmg|notariz|entitlements|macOS/i);
    expect(readdirSync(path.join(root, 'build')).filter((f) => /entitlements|\.plist$|\.icns$/i.test(f))).toEqual([]);
  });

  // Electron takes the window's app_id / WM_CLASS from desktopName, and electron-builder
  // writes StartupWMClass from it. Without it StartupWMClass was "Qirtas Reader" while the window
  // was "qirtasreader", so the dock did not link the window to its menu entry.
  test('linux: the .desktop file, its StartupWMClass and the window share one name', () => {
    expect(pkg.desktopName).toBe(`${pkg.name}.desktop`);
    expect(pkg.build.linux.syncDesktopName).toBe(true);
  });

  // electron-builder writes Comment from the description, after the desktop entry,
  // so a Comment there was dead configuration.
  test('linux: the desktop entry sets no Comment that the description would overwrite', () => {
    expect(pkg.build.linux.desktop.entry).not.toHaveProperty('Comment');
  });

  test('linux builds AppImage + deb with an Office category + maintainer', () => {
    const linux = pkg.build.linux;
    expect(targetsOf(linux)).toEqual(expect.arrayContaining(['AppImage', 'deb']));
    expect(linux.category).toBe('Office');
    expect(typeof linux.maintainer).toBe('string');
  });

  // Without a MIME type the generated .desktop file has no MimeType= line, so Linux file
  // managers never offer this app under "Open with" for Markdown files. electron-builder
  // Appends %U to Exec itself and writes MimeType from linux.mimeTypes. It would also append
  // each fileAssociations MIME type, listing text/markdown three times, so package.json has
  // no fileAssociations: the Windows registration lives in installer.nsh.
  test('linux: the desktop entry lists each Markdown MIME type once', () => {
    expect(pkg.build.fileAssociations).toBeUndefined();
    expect(pkg.build.linux.mimeTypes).toEqual(['text/markdown', 'text/x-markdown']);
  });

  test('win packaging (pre-existing) is preserved alongside the new targets', () => {
    expect(targetsOf(pkg.build.win)).toEqual(expect.arrayContaining(['nsis']));
    expect(pkg.build.appId).toBe('com.alighazwani.qirtasreader');
  });

  test('Windows NSIS and portable build x64 + arm64 only (Electron 44 has no 32-bit Windows binary)', () => {
    const archesOf = (name) => pkg.build.win.target.find((t) => t.target === name)?.arch;
    expect(archesOf('nsis')).toEqual(['x64', 'arm64']);
    expect(archesOf('portable')).toEqual(['x64', 'arm64']);
  });

  // The app has no auto-updater (Help > Check for Updates only reads release metadata),
  // so nothing that exists for one may ship.
  test('no updater files are generated: publish is null', () => {
    expect(pkg.build).toHaveProperty('publish', null);
    expect(pkg.devDependencies).not.toHaveProperty('electron-updater');
    expect(pkg.dependencies || {}).not.toHaveProperty('electron-updater');
  });

  // electron-builder always packs elevate.exe into a per-machine NSIS install (it ignores
  // packElevateHelper there), so the file ships and must carry its notice.
  test('elevate.exe, which a per-machine NSIS install always carries, has a third-party notice', () => {
    expect(pkg.build.nsis.perMachine).toBe(true);
    expect(pkg.build.nsis).not.toHaveProperty('packElevateHelper');
    const notices = readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8');
    expect(notices).toMatch(/\| \[Elevate\]\(https:\/\/github\.com\/jpassing\/elevate\) \| MIT \|[^\n]*resources\/elevate\.exe/);
    expect(notices).toContain('Copyright (c) 2007 Johannes Passing');
  });

  // electron-builder's default desktop entry starts an AppImage with --no-sandbox.
  test('the AppImage desktop entry does not switch the Chromium sandbox off', () => {
    expect(pkg.build.appImage).toEqual({ executableArgs: [] });
    expect(pkg.build.linux.executableArgs).toBeUndefined();
  });

  test('Windows publisher identity is nested under the electron-builder 26 signtool schema', () => {
    expect(pkg.build.win).not.toHaveProperty('publisherName');
    expect(pkg.build.win.signtoolOptions).toEqual(expect.objectContaining({ publisherName: 'Ali Ghazwani' }));
  });

  test('first-party Electron fuses disable runAsNode and extra file: privileges', () => {
    expect(pkg.build.electronFuses).toEqual(expect.objectContaining({
      runAsNode: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      grantFileProtocolExtraPrivileges: false,
    }));
  });

  test('NSIS treats installer warnings as errors', () => {
    expect(pkg.build.nsis.warningsAsErrors).toBe(true);
  });

  test('NSIS assisted installer ships the license page', () => {
    // electron-builder resolves nsis resources relative to buildResourcesDir ('build/')
    expect(pkg.build.nsis.license).toBe('installer/LICENSE-INSTALLER.rtf');
    expect(pkg.build.nsis.oneClick).toBe(false); // license page only exists in assisted flow
  });
});
