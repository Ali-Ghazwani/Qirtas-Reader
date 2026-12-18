// @ts-check
/**
 * drop-on-editor.spec.js — against the real app.
 *
 * A file dropped on the editor surface (.cm-content) was read by CodeMirror's own drop handler
 * and its text inserted into the open note, which turned dirty; the app's body listener opened
 * the file as a tab as well. A dropped file opens as its own tab and never edits the open note.
 * (The browser lane has no .cm-content at the drop, so this runs in Electron only.)
 */
const { test, expect, _electron: electron } = require('@playwright/test');
const { closeApp } = require('./helpers');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');

test.describe('a file dropped on the editor opens as a tab @electron', () => {
  let electronApp;
  let page;
  let tempRoot;

  test.beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qirtas-drop-editor-'));
    electronApp = await electron.launch({
      args: ['--user-data-dir=' + path.join(tempRoot, 'profile'), ROOT],
      env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true', ELECTRON_ENABLE_LOGGING: '0' },
    });
    page = await electronApp.firstWindow();
    await page.locator('#app').waitFor({ state: 'visible' });
    await page.waitForFunction(() => typeof window.setViewMode === 'function');
  });

  test.afterEach(async () => {
    await closeApp(electronApp, page);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  // A drop event as the OS delivers it: a bubbling DragEvent whose DataTransfer carries the
  // file (or only text), at a point inside the target.
  const drop = (selector, payload) => page.evaluate(({ selector, payload }) => {
    const el = document.querySelector(selector);
    const dt = new DataTransfer();
    if (payload.file) dt.items.add(new File([payload.file.text], payload.file.name, { type: 'text/markdown' }));
    if (payload.text) dt.setData('text/plain', payload.text);
    const box = el.getBoundingClientRect();
    el.dispatchEvent(new DragEvent('drop', {
      bubbles: true, cancelable: true, dataTransfer: dt, clientX: box.left + 5, clientY: box.top + 5,
    }));
  }, { selector, payload });
  const files = () => page.evaluate(() => window._appState.files.map((f) => ({ name: f.name, content: f.content, dirty: !!f.dirty })));

  async function openA() {
    await drop('body', { file: { name: 'a.md', text: '# A\n\nORIGINAL' } });
    await expect.poll(async () => (await files()).map((f) => f.name)).toEqual(['a.md']);
    await page.evaluate(() => window.setViewMode('edit'));
    await page.locator('.cm-content').waitFor({ state: 'visible' });
  }

  test('a file dropped on the editor surface opens as its own tab and never edits the open note', async () => {
    await openA();
    await drop('.cm-content', { file: { name: 'b.md', text: '# B\n\nSECOND_FILE_TEXT' } });
    await expect.poll(async () => (await files()).map((f) => f.name)).toEqual(['a.md', 'b.md']);
    await expect.poll(() => page.evaluate(() => window.getActiveCmAdapter().getValue())).toBe('# B\n\nSECOND_FILE_TEXT');
    const [a, b] = await files();
    expect(a).toEqual({ name: 'a.md', content: '# A\n\nORIGINAL', dirty: false });
    expect(b.content).toBe('# B\n\nSECOND_FILE_TEXT');
    expect(b.dirty).toBe(false);
  });

  test('dragged text (no file) is still dropped into the note', async () => {
    await openA();
    await drop('.cm-content', { text: 'DRAGGED' });
    await expect.poll(() => page.evaluate(() => window.getActiveCmAdapter().getValue())).toContain('DRAGGED');
    expect((await files()).map((f) => f.name)).toEqual(['a.md']);
  });
});
