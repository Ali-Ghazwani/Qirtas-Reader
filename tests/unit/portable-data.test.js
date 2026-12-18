import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR_NAME, probeWritable, resolvePortableDataDir } from '../../src/main/portable-data.js';

// The portable .exe keeps its data in a folder beside itself.
let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'qirtas-portable-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

describe('resolvePortableDataDir', () => {
  test('is the folder beside the .exe only for the portable Windows build', () => {
    // Windows paths on any host: the portable stub only exists on Windows.
    const exeDir = 'E:\\Apps\\Reader';
    const ours = { PORTABLE_EXECUTABLE_DIR: exeDir, PORTABLE_EXECUTABLE_APP_FILENAME: 'Qirtas Reader' };
    expect(resolvePortableDataDir({ env: ours, platform: 'win32' })).toBe(`E:\\Apps\\Reader\\${DATA_DIR_NAME}`);
    // Inherited from another portable app that started the installed one.
    expect(resolvePortableDataDir({ env: { ...ours, PORTABLE_EXECUTABLE_APP_FILENAME: 'Other App' }, platform: 'win32' })).toBeNull();
    expect(resolvePortableDataDir({ env: { PORTABLE_EXECUTABLE_DIR: exeDir }, platform: 'win32' })).toBeNull();
    expect(resolvePortableDataDir({ env: {}, platform: 'win32' })).toBeNull();
    expect(resolvePortableDataDir({ env: { PORTABLE_EXECUTABLE_DIR: exeDir }, platform: 'linux' })).toBeNull();
    expect(resolvePortableDataDir({ env: { PORTABLE_EXECUTABLE_DIR: 'relative\\dir' }, platform: 'win32' })).toBeNull();
  });
});

describe('probeWritable', () => {
  test('creates the folder and proves a file can be written there', () => {
    const dir = path.join(root, 'a', 'b');
    expect(probeWritable(fs, path, dir)).toBe(true);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  test('is false when the folder cannot be created', () => {
    const file = path.join(root, 'file');
    fs.writeFileSync(file, '');
    expect(probeWritable(fs, path, path.join(file, 'inside'))).toBe(false);
  });
});
