/**
 * export-images.spec.js (Electron lane) — end to end: an export carries the vault images
 * the note shows, read by the REAL main process (export:images) from a real folder.
 *
 * Proves against the real IPC, protocol and file system:
 *   - a real PNG is embedded as a data: URI in the HTML and as a file in the EPUB
 *   - an SVG with script and handlers is embedded only after it is sanitized
 *   - a junction out of the folder, and a text file named .png, are never embedded
 *     (the toast counts them), and the outside file's bytes never reach the export
 *   - nothing is fetched over http(s) while the note renders and exports
 *   - a page that is not the app cannot use the channel (IPC sender guard)
 */
const { test, expect, _electron: electron } = require('@playwright/test');
const { closeApp } = require('./helpers');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
// A valid 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64');
const EVIL_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2" onload="alert(1)">'
  + '<script>alert(2)</script><foreignObject><p>x</p></foreignObject><rect width="1" height="1" fill="red"/></svg>';
const SECRET = 'OUTSIDE-SECRET-BYTES';
const NOTE = [
  '# Trip',
  '',
  '![map](img/map.png)',
  '',
  '![drawing](img/evil.svg)',
  '',
  '![escape](../out/secret.png)',
  '',
  '![fake](img/fake.png)',
  '',
  '![web](https://tracker.test/pixel.png)',
  '',
].join('\n');

test.describe('images in export @electron', () => {
  let electronApp;
  let page;
  let tempRoot;
  let vault;
  let outPath;

  test.beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qirtas-export-images-'));
    const profile = path.join(tempRoot, 'profile');
    fs.mkdirSync(profile);
    vault = path.join(tempRoot, 'Vault');
    const outside = path.join(tempRoot, 'Outside');
    fs.mkdirSync(path.join(vault, 'trip', 'img'), { recursive: true });
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(vault, 'trip', 'day.md'), NOTE, 'utf8');
    fs.writeFileSync(path.join(vault, 'trip', 'img', 'map.png'), PNG);
    fs.writeFileSync(path.join(vault, 'trip', 'img', 'evil.svg'), EVIL_SVG, 'utf8');
    fs.writeFileSync(path.join(vault, 'trip', 'img', 'fake.png'), '<html><script>x</script></html>', 'utf8');
    // A PNG signature in front of the secret: only containment keeps it out, not the sniff.
    fs.writeFileSync(path.join(outside, 'secret.png'), Buffer.concat([PNG.subarray(0, 8), Buffer.from(SECRET)]));
    // A junction needs no admin rights on Windows; elsewhere it is a plain directory symlink.
    fs.symlinkSync(outside, path.join(vault, 'out'), 'junction');

    electronApp = await electron.launch({
      args: ['--user-data-dir=' + profile, ROOT],
      env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true', ELECTRON_ENABLE_LOGGING: '0' },
    });
    page = await electronApp.firstWindow();
    await page.locator('#app').waitFor({ state: 'visible' });
    await page.waitForFunction(() => typeof window.openVault === 'function');
    await electronApp.evaluate(({ dialog, session }, dir) => {
      globalThis.__web = [];
      session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
        if (/^https?:/i.test(details.url)) globalThis.__web.push(details.url);
        callback({});
      });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, vault);
    await page.evaluate(() => window.openVault());
    await page.waitForFunction(() => window._appState.files.some((f) => f.name === 'day.md' && f.vaultId));
    await page.evaluate(() => window.renderFile(window._appState.files.findIndex((f) => f.name === 'day.md')));
    await page.waitForFunction(() => window._appState.files[window._appState.activeFile].content.includes('# Trip'));
  });

  test.afterEach(async () => {
    await closeApp(electronApp, page);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  async function saveTo(name) {
    outPath = path.join(tempRoot, name);
    await electronApp.evaluate(({ dialog }, savePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
    }, outPath);
  }

  test('HTML: the PNG and the cleaned SVG are embedded; the escape and the fake are not; no web request', async () => {
    await saveTo('day.html');
    await page.evaluate(() => window.exportHTML());
    await expect(page.locator('#toast')).toContainText('2 images could not be embedded');
    const html = fs.readFileSync(outPath, 'utf8');

    const png = /<img [^>]*src="data:image\/png;base64,([^"]+)"/.exec(html);
    expect(Buffer.from(png[1], 'base64').equals(PNG)).toBe(true);
    const svg = Buffer.from(/<img [^>]*src="data:image\/svg\+xml;base64,([^"]+)"/.exec(html)[1], 'base64').toString('utf8');
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg).toContain('<rect');
    expect(svg).not.toMatch(/script|onload|foreignObject|alert/i);

    expect(html).toContain('[Image: escape]');
    expect(html).toContain('[Image: fake]');
    expect(html).toContain('[Image: web]');
    expect(html).not.toContain(SECRET);
    expect(html).not.toContain(Buffer.from(SECRET).toString('base64').slice(0, 12));
    expect(html).not.toMatch(/tracker\.test|qirtas:|data-export-src/);
    expect(await electronApp.evaluate(() => globalThis.__web)).toEqual([]);
  });

  test('EPUB: the images are files in the book, listed in the manifest', async () => {
    await saveTo('day.epub');
    await page.evaluate(() => window.exportEpub());
    await expect(page.locator('#toast')).toContainText('2 images could not be embedded');
    const book = fs.readFileSync(outPath).toString('latin1');
    expect(book).toContain('OEBPS/images/image-1.png');
    expect(book).toContain('OEBPS/images/image-2.svg');
    expect(book).toContain('<item id="image-1" href="images/image-1.png" media-type="image/png"/>');
    expect(book).not.toContain(SECRET);
    expect(book).not.toMatch(/alert\(/);
  });

  test('a page that is not the app cannot read vault images', async () => {
    const vaultId = await page.evaluate(() => window._appState.files[window._appState.activeFile].vaultId);
    const preload = path.join(ROOT, 'src', 'preload', 'index.js');
    const result = await electronApp.evaluate(async ({ BrowserWindow }, { preloadPath, id }) => {
      const win = new BrowserWindow({
        show: false,
        webPreferences: { preload: preloadPath, sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      try {
        await win.loadURL('data:text/html,<p>foreign</p>');
        return await win.webContents.executeJavaScript(
          `window.electronAPI.exportImages({ vaultId: ${JSON.stringify(id)}, paths: ['trip/img/map.png'] })`);
      } finally {
        win.destroy();
      }
    }, { preloadPath: preload, id: vaultId });
    expect(result).toEqual({ error: 'untrusted-sender' });
    // The control: the app's own page reaches the handler.
    const own = await page.evaluate((id) => window.electronAPI.exportImages({ vaultId: id, paths: ['trip/img/map.png'] }), vaultId);
    expect(own.images.map((i) => i.type)).toEqual(['image/png']);
  });
});
