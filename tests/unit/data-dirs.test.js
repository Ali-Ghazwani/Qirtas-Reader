import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hasUserDataDirSwitch, prepareDataDirs } from '../../src/main/data-dirs.js';
import { DATA_DIR_NAME } from '../../src/main/portable-data.js';

let root;
let appData;
let roaming;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'qirtas-datadirs-'));
  appData = path.join(root, 'AppData');
  roaming = path.join(appData, 'qirtasreader');
  fs.mkdirSync(appData);
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

function fakeApp() {
  const paths = { userData: roaming, appData };
  return { getPath: vi.fn((name) => paths[name]), setPath: vi.fn((name, value) => { paths[name] = value; }) };
}

describe('hasUserDataDirSwitch', () => {
  test('only the = form Chromium reads counts', () => {
    expect(hasUserDataDirSwitch(['electron', '.', '--user-data-dir=C:\\p'])).toBe(true);
    expect(hasUserDataDirSwitch(['electron', '.', '--user-data-dir'])).toBe(false);
    expect(hasUserDataDirSwitch(['electron', '.'])).toBe(false);
    expect(hasUserDataDirSwitch(undefined)).toBe(false);
  });
});

describe('prepareDataDirs — installed build, dev run and Linux', () => {
  test('leaves userData where it is and creates nothing', () => {
    const app = fakeApp();
    expect(prepareDataDirs({ app, fs, path, env: {}, platform: 'win32', argv: [] })).toBeNull();
    expect(fs.existsSync(roaming)).toBe(false);
    expect(app.setPath).not.toHaveBeenCalled();
  });

  test('an explicit --user-data-dir changes nothing', () => {
    const app = fakeApp();
    prepareDataDirs({ app, fs, path, env: {}, platform: 'win32', argv: ['electron', '.', '--user-data-dir=X'] });
    expect(fs.existsSync(roaming)).toBe(false);
    expect(app.setPath).not.toHaveBeenCalled();
  });

  test('never throws: a broken filesystem is logged and the app starts', () => {
    const log = vi.fn();
    const broken = { mkdirSync: () => { throw new Error('EIO'); } };
    const env = { PORTABLE_EXECUTABLE_DIR: 'C:\\stick', PORTABLE_EXECUTABLE_APP_FILENAME: 'Qirtas Reader' };
    expect(prepareDataDirs({ app: fakeApp(), fs: broken, path, env, platform: 'win32', argv: [], log })).toBeNull();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('is not writable'));
  });
});

// The portable stub sets a Windows path, so these run on Windows.
describe.runIf(process.platform === 'win32')('prepareDataDirs — portable build', () => {
  let stick;
  let portableDir;
  beforeEach(() => {
    stick = path.join(root, 'stick');
    portableDir = path.join(stick, DATA_DIR_NAME);
    fs.mkdirSync(stick);
  });
  const run = (app, extra = {}) => prepareDataDirs({
    app, fs, path, env: { PORTABLE_EXECUTABLE_DIR: stick, PORTABLE_EXECUTABLE_APP_FILENAME: 'Qirtas Reader' }, platform: 'win32', argv: [], ...extra,
  });

  test('moves userData into a folder beside the .exe', () => {
    const app = fakeApp();
    expect(run(app)).toBe(portableDir);
    expect(app.setPath).toHaveBeenCalledWith('userData', portableDir);
    expect(fs.statSync(portableDir).isDirectory()).toBe(true);
  });

  test('a portable folder that already holds data is used as it is', () => {
    fs.mkdirSync(portableDir);
    fs.writeFileSync(path.join(portableDir, 'settings.json'), 'stick data');
    expect(run(fakeApp())).toBe(portableDir);
    expect(fs.readFileSync(path.join(portableDir, 'settings.json'), 'utf8')).toBe('stick data');
  });

  test('a folder that cannot be written keeps the usual userData and says why', () => {
    const app = fakeApp();
    const log = vi.fn();
    const readOnlyStick = { ...fs, writeFileSync: (file, ...rest) => {
      if (String(file).startsWith(stick)) throw new Error('EROFS');
      return fs.writeFileSync(file, ...rest);
    } };
    expect(run(app, { fs: readOnlyStick, log })).toBeNull();
    expect(app.setPath).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('is not writable'));
  });

  test('an explicit --user-data-dir wins over the portable folder', () => {
    const app = fakeApp();
    expect(run(app, { argv: ['--user-data-dir=C:\\profile'] })).toBeNull();
    expect(app.setPath).not.toHaveBeenCalled();
    expect(fs.existsSync(portableDir)).toBe(false);
  });
});
