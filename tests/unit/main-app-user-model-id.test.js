/**
 * main-app-user-model-id.test.js — the NSIS shortcuts carry the AppUserModelID
 * com.alighazwani.qirtasreader (electron-builder stamps build.appId on them), so the running
 * window must use the same ID. Without it Electron falls back to electron.app.<name>, and a
 * pinned shortcut and the window form separate taskbar groups.
 */
import { describe, test, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { bootstrap } from '../../src/main/index.js';
import { buildMockElectron, buildMockFs, buildMockProc } from '../helpers/main-harness.js';

const ROOT = path.resolve(__dirname, '..', '..');
const APP_ID = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).build.appId;

function start(platform) {
  const el = buildMockElectron();
  el.app.setAppUserModelId = vi.fn();
  const proc = buildMockProc(['node', 'src/main/index.js']);
  proc.platform = platform;
  bootstrap({ electron: el, fs: buildMockFs(), proc });
  return el.app.setAppUserModelId;
}

describe('the Windows AppUserModelID', () => {
  test('on Windows the app uses build.appId, the ID on its NSIS shortcuts', () => {
    const setId = start('win32');
    expect(setId).toHaveBeenCalledTimes(1);
    expect(setId).toHaveBeenCalledWith(APP_ID);
  });

  test('elsewhere it sets none', () => {
    expect(start('linux')).not.toHaveBeenCalled();
  });

  test('the Inno shortcuts carry the same ID', () => {
    const iss = readFileSync(path.join(ROOT, 'build', 'installer', 'setup.iss'), 'utf8');
    const icons = iss.split(/\r?\n/).filter((line) => /^Name: "\{(?:group|autodesktop)\}\\\{#MyAppName\}"/.test(line));
    expect(icons).toHaveLength(2);
    for (const line of icons) expect(line).toContain(`AppUserModelID: "${APP_ID}"`);
  });
});
