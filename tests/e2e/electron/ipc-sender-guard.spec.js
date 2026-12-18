/**
 * ipc-sender-guard.spec.js — the IPC sender guard (src/main/ipc-guard.js) was
 * only unit-tested with hand-made events. This drives it in the REAL main process: a second
 * window loads a page that is not app://ui, with the app's own preload, and calls the real
 * bridge. Its call must be refused before the handler runs, while the same call from the
 * app's own page still reaches the handler (the control).
 */
const { test, expect, _electron: electron } = require('@playwright/test');
const { closeApp } = require('./helpers');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');

test.describe('IPC sender guard in the real main process @electron', () => {
  let electronApp;
  let page;
  let tempRoot;

  test.beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qirtas-ipc-guard-'));
    const profile = path.join(tempRoot, 'profile');
    fs.mkdirSync(profile);
    electronApp = await electron.launch({
      args: ['--user-data-dir=' + profile, ROOT],
      env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true', ELECTRON_ENABLE_LOGGING: '0' },
    });
    page = await electronApp.firstWindow();
    await page.locator('#app').waitFor({ state: 'visible' });
    // The native folder dialog is stubbed: it records each call and cancels.
    await electronApp.evaluate(({ dialog }) => {
      globalThis.__dialogCalls = 0;
      dialog.showOpenDialog = async () => {
        globalThis.__dialogCalls += 1;
        return { canceled: true, filePaths: [] };
      };
    });
  });

  test.afterEach(async () => {
    await closeApp(electronApp, page);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  test('a page that is not app://ui gets untrusted-sender and never reaches the handler', async () => {
    const preload = path.join(ROOT, 'src', 'preload', 'index.js');
    const foreign = await electronApp.evaluate(async ({ BrowserWindow }, preloadPath) => {
      const win = new BrowserWindow({
        show: false,
        webPreferences: { preload: preloadPath, sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      try {
        await win.loadURL('data:text/html,<p>foreign</p>');
        return await win.webContents.executeJavaScript(
          `(async () => ({ origin: location.origin, bridge: typeof window.electronAPI?.openFolder,
            result: await window.electronAPI.openFolder() }))()`);
      } finally {
        win.destroy();
      }
    }, preload);
    // The preload did expose the bridge there, so the refusal comes from the main-side guard.
    expect(foreign.bridge).toBe('function');
    expect(foreign.origin).not.toBe('app://ui');
    expect(foreign.result).toEqual({ error: 'untrusted-sender' });
    expect(await electronApp.evaluate(() => globalThis.__dialogCalls)).toBe(0);

    // Control: the app's own page reaches the same handler.
    expect(await page.evaluate(() => window.electronAPI.openFolder())).toEqual({ canceled: true });
    expect(await electronApp.evaluate(() => globalThis.__dialogCalls)).toBe(1);
  });
});
