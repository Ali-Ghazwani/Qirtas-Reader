/**
 * main-export-images.test.js — `export:images` IPC handler.
 *
 * An export embeds the vault images Reading mode shows. Main reads them only from an open,
 * granted vault: contained (realpath), regular files, at most 5 MiB each and 48 MiB in all,
 * whose bytes are the type their name says. What it cannot embed it lists, so the page can say so.
 *
 * Drives the real bootstrap({ electron, fs, proc }) via the shared harness seam.
 */
import { describe, test, expect, beforeEach } from 'vitest';
import { bootstrap } from '../../src/main/index.js';
import { buildMockElectron, buildMockFs, buildMockProc } from '../helpers/main-harness.js';

const getHandle = (electron, name) => electron.ipcMain.handle.mock.calls.find((c) => c[0] === name)?.[1];
const MIB = 1024 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>');
const slash = (p) => String(p).replace(/\\/g, '/');

describe('export:images', () => {
  let electron, fs, handler, files;

  // Files by their path under the vault ('/vault/...'); the mock answers realpath/stat/readFile.
  function serve(map) {
    files = new Map(Object.entries(map));
    const find = (p) => [...files.keys()].find((k) => slash(p).endsWith(k));
    fs.promises.stat.mockImplementation(async (p) => {
      const key = find(p);
      if (!key) throw new Error('ENOENT');
      return { isFile: () => true, size: files.get(key).length };
    });
    fs.promises.readFile.mockImplementation(async (p) => {
      const key = find(p);
      if (!key) throw new Error('ENOENT');
      return files.get(key);
    });
  }

  async function openVault(root) {
    electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [root] });
    const picked = await getHandle(electron, 'dialog:openFolder')();
    fs.promises.readdir.mockResolvedValueOnce([]);
    await getHandle(electron, 'fs:readVault')({}, picked.vault.id);
    return picked.vault.id;
  }

  beforeEach(async () => {
    electron = buildMockElectron();
    fs = buildMockFs();
    bootstrap({ electron, fs, proc: buildMockProc(['node', 'src/main/index.js']) });
    await new Promise((r) => setTimeout(r, 50));
    handler = getHandle(electron, 'export:images');
  });

  test('is registered', () => {
    expect(typeof handler).toBe('function');
  });

  test('invalid payloads → { error: "invalid" }, nothing read', async () => {
    fs.promises.readFile.mockClear();
    const tooMany = Array.from({ length: 501 }, (_, i) => `a${i}.png`);
    for (const payload of [
      null, {}, { vaultId: 1, paths: [] }, { vaultId: 'v', paths: 'a.png' }, { vaultId: 'v', paths: tooMany },
      { vaultId: 'v', paths: [''] }, { vaultId: 'v', paths: [42] }, { vaultId: 'v', paths: ['x'.repeat(1025)] },
    ]) {
      expect(await handler({}, payload)).toEqual({ error: 'invalid' });
    }
    expect(fs.promises.readFile).not.toHaveBeenCalled();
  });

  test('a vault that was never opened → an error, nothing read', async () => {
    fs.promises.readFile.mockClear();
    const res = await handler({}, { vaultId: 'cap-never-opened', paths: ['a.png'] });
    expect(res.error).toBeTruthy();
    expect(res.images).toBeUndefined();
    expect(fs.promises.readFile).not.toHaveBeenCalled();
  });

  test('reads the named images of an open vault: type and bytes, each path once', async () => {
    const vaultId = await openVault('/vault');
    serve({ '/vault/img/a.png': PNG, '/vault/b.svg': SVG });
    const res = await handler({}, { vaultId, paths: ['img/a.png', 'b.svg', 'img/a.png'] });
    expect(res.skipped).toEqual([]);
    expect(res.images.map((i) => [i.path, i.type])).toEqual([['img/a.png', 'image/png'], ['b.svg', 'image/svg+xml']]);
    expect(res.images[0].bytes).toBeInstanceOf(Uint8Array);
    expect([...res.images[0].bytes]).toEqual([...PNG]);
  });

  test('traversal, a missing file, a renamed non-image and an unknown type are skipped with a reason', async () => {
    const vaultId = await openVault('/vault');
    serve({ '/vault/fake.png': Buffer.from('<html>'), '/vault/notes.md': Buffer.from('# x') });
    const res = await handler({}, { vaultId, paths: ['../etc/passwd.png', 'gone.png', 'fake.png', 'notes.md'] });
    expect(res.images).toEqual([]);
    expect(res.skipped).toEqual([
      { path: '../etc/passwd.png', reason: 'unauthorized-path' },
      { path: 'gone.png', reason: 'not-found' },
      { path: 'fake.png', reason: 'not-an-image' },
      { path: 'notes.md', reason: 'unsupported-type' },
    ]);
  });

  test('a symlink out of the vault is skipped and never read', async () => {
    const vaultId = await openVault('/vault');
    serve({ '/vault/link.png': PNG });
    fs.promises.realpath.mockImplementation(async (p) => (slash(p).endsWith('/vault/link.png') ? '/outside/secret.png' : p));
    fs.promises.readFile.mockClear();
    const res = await handler({}, { vaultId, paths: ['link.png'] });
    expect(res.skipped).toEqual([{ path: 'link.png', reason: 'unauthorized-path' }]);
    expect(fs.promises.readFile).not.toHaveBeenCalled();
  });

  test('an image over 5 MiB is skipped; the export stops taking images at 48 MiB in all', async () => {
    const vaultId = await openVault('/vault');
    const big = Buffer.concat([PNG, Buffer.alloc(5 * MIB - PNG.length)]); // exactly 5 MiB: allowed
    const map = { '/vault/huge.png': Buffer.concat([big, Buffer.alloc(1)]) };
    for (let i = 0; i < 10; i += 1) map[`/vault/p${i}.png`] = big;
    serve(map);
    const paths = ['huge.png', ...Array.from({ length: 10 }, (_, i) => `p${i}.png`)];
    const res = await handler({}, { vaultId, paths });
    expect(res.skipped[0]).toEqual({ path: 'huge.png', reason: 'file-too-large' });
    expect(res.images.map((i) => i.path)).toEqual(['p0.png', 'p1.png', 'p2.png', 'p3.png', 'p4.png', 'p5.png', 'p6.png', 'p7.png', 'p8.png']);
    expect(res.skipped.slice(1)).toEqual([{ path: 'p9.png', reason: 'export-too-large' }]);
  });

  test('getLimits reports the image count cap to the page', async () => {
    const limits = await getHandle(electron, 'app:limits')();
    expect(limits.maxExportImages).toBe(500);
  });
});
