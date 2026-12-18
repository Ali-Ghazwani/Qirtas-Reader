// @ts-check
/**
 * loose-encoding.spec.js.
 *
 * A note opened by the file picker or by drag-and-drop has no path in main, so the encoding bar
 * ("the encoding is a guess: Keep / Reopen as") never showed for it, and Save As could
 * write the guess over the original. The bridge is mocked: decodeBytes answers as main does.
 */
const { test, expect } = require('@playwright/test');
const path = require('path');

const INDEX_URL = `file:///${path.resolve(__dirname, '../../src/renderer/index.html').replace(/\\/g, '/')}`;

const DEFAULTS = {
  theme: 'paper', zoomFactor: 1,
  sidebarVisible: true, inspectorVisible: true,
  uiDirection: 'ltr', uiLocale: 'en',
  calendar: 'gregorian', arabicKashida: false, italicRecolor: true,
  recents: [], window: { w: 1280, h: 820, maximized: false }, lastSession: null,
};

async function boot(page) {
  await page.addInitScript(({ settings }) => {
    const noop = () => {};
    window.__decodeCalls = [];
    window.__saveAsCalls = 0;
    window.electronAPI = {
      closeWindow: noop, minimizeWindow: noop, maximizeWindow: noop,
      openFolder: async () => ({ canceled: true }),
      readVault: async () => ({ error: 'unauthorized-capability' }),
      writeFile: async () => ({ ok: true }),
      saveFileAs: async () => { window.__saveAsCalls += 1; return { canceled: true }; },
      recoveryPop: async () => ({ ok: true, files: [] }),
      recoverySnapshot: async () => ({ ok: true }),
      recoveryClear: async () => ({ ok: true }),
      getSettings: async () => settings,
      setSettings: async () => ({ ok: true }),
      exportPDF: async () => ({ ok: true }),
      editCommand: noop, onOpenFile: noop, onVaultChanged: noop,
      checkForUpdate: async () => ({}), logError: noop,
      // The first read is a UTF-8 guess with one damaged byte; "Reopen as" gets the picked encoding.
      decodeBytes: async (bytes, encoding) => {
        window.__decodeCalls.push({ size: bytes.byteLength, encoding: encoding === undefined ? null : encoding });
        if (encoding === undefined) {
          return { ok: true, text: 'guessed text\n', meta: { bom: false, eol: '\n', finalNewline: true, encoding: 'utf8', encodingUncertain: true, encodingInvalidBytes: 1 } };
        }
        return { ok: true, text: `read as ${encoding}\n`, meta: { bom: false, eol: '\n', finalNewline: true, encoding } };
      },
    };
  }, { settings: DEFAULTS });
  await page.goto(INDEX_URL);
  await page.waitForSelector('#app', { state: 'visible' });
}

async function pick(page) {
  await page.locator('#fileInput').setInputFiles({ name: 'legacy.md', mimeType: 'text/markdown', buffer: Buffer.from([0x61, 0xE3, 0x0A]) });
  await expect(page.locator('.encoding-banner')).toBeVisible();
}

test.describe('a picked note whose encoding is a guess', () => {
  test('shows the bar, holds Save As, and Keep clears it', async ({ page }) => {
    await boot(page);
    await pick(page);
    await expect(page.locator('.encoding-banner .cf-msg')).toContainText('legacy.md');
    await expect(page.locator('.encoding-banner .enc-reopen')).toHaveCount(3);

    // A loose note has no path to save to, so Save goes on to Save As: held until answered.
    await page.evaluate(async () => { window._appState.files[0].dirty = true; await window.saveCurrent(); });
    expect(await page.evaluate(() => window.__saveAsCalls)).toBe(0);
    await expect(page.locator('#toast')).toContainText('Confirm the encoding of “legacy.md” first');
    await page.evaluate(() => { window._appState.files[0].dirty = false; });

    await page.locator('.encoding-banner .enc-keep').click();
    await expect(page.locator('.encoding-banner')).toHaveCount(0);
    expect(await page.evaluate(() => window._appState.files[0].meta.encodingUncertain)).toBeUndefined();
  });

  test('Reopen as Windows-1256 decodes the same bytes again in that encoding', async ({ page }) => {
    await boot(page);
    await pick(page);
    await page.locator('.encoding-banner .enc-reopen[data-encoding="windows-1256"]').click();
    await expect(page.locator('.encoding-banner')).toHaveCount(0);
    const after = await page.evaluate(() => ({ calls: window.__decodeCalls, file: window._appState.files[0] }));
    expect(after.calls).toEqual([{ size: 3, encoding: null }, { size: 3, encoding: 'windows-1256' }]);
    expect(after.file.content).toBe('read as windows-1256\n');
    expect(after.file.meta.encoding).toBe('windows-1256');
    expect(after.file.dirty).toBe(false);
  });
});
