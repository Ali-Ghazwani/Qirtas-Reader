// @ts-check
/**
 * recovery-prompt.spec.js — (latent shape bug).
 *
 * main's `recovery:pop` handler resolves `{ok, files}`; testing `Array.isArray(snaps)` on
 * that whole object would mean the recovery dialog could NEVER appear.
 * This boots the renderer with a mocked bridge and proves the dialog appears, that
 * Restore reopens the snapshot as a dirty tab, and that an unreadable snapshot is
 * reported instead of silently dropped.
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

async function bootWithRecovery(page, popResult) {
  await page.addInitScript(({ settings, pop }) => {
    const noop = () => {};
    window.electronAPI = {
      closeWindow: noop, minimizeWindow: noop, maximizeWindow: noop,
      openFolder: async () => ({ canceled: true }),
      readVault: async () => ({ error: 'unauthorized-capability' }),
      writeFile: async () => ({ ok: true }),
      recoveryPop: async () => pop,
      recoverySnapshot: async () => ({ ok: true }),
      recoveryClear: async () => { window.__recoveryClearCalls = (window.__recoveryClearCalls || 0) + 1; return { ok: true }; },
      getSettings: async () => settings,
      setSettings: async () => ({ ok: true }),
      exportPDF: async () => ({ ok: true }),
      editCommand: noop, onOpenFile: noop, onVaultChanged: noop,
      checkForUpdate: async () => ({}), logError: noop,
    };
  }, { settings: DEFAULTS, pop: popResult });
  await page.goto(INDEX_URL);
  await page.waitForSelector('#app', { state: 'visible' });
}

test.describe('recovery prompt', () => {
  test('a snapshot in the {ok, files} shape actually opens the dialog and restores a dirty tab', async ({ page }) => {
    await bootWithRecovery(page, { ok: true, files: [{ name: 'recovered.md', content: '# Recovered' }] });

    // The prompt is offered automatically at boot — this is the regression guard.
    await page.waitForSelector('#recoveryRestoreBtn', { state: 'visible' });
    await expect(page.locator('#modalOverlay')).toHaveClass(/open/);

    await page.locator('#recoveryRestoreBtn').click();
    await page.waitForFunction(() => window._appState.files.some((f) => f.name === 'recovered.md' && f.dirty));
    const restored = await page.evaluate(() => {
      const f = window._appState.files.find((file) => file.name === 'recovered.md');
      return { content: f.content, dirty: f.dirty };
    });
    expect(restored).toEqual({ content: '# Recovered', dirty: true });
    // An explicit Restore consumes the snapshot.
    await page.waitForFunction(() => (window.__recoveryClearCalls || 0) === 1);
  });

  test('an Escape-dismiss never clears the snapshot; an explicit Discard does', async ({ page }) => {
    await bootWithRecovery(page, { ok: true, files: [{ name: 'recovered.md', content: '# Recovered' }] });
    await page.waitForSelector('#recoveryRestoreBtn', { state: 'visible' });
    await page.keyboard.press('Escape');
    await expect(page.locator('#modalOverlay')).not.toHaveClass(/open/);
    expect(await page.evaluate(() => window.__recoveryClearCalls || 0)).toBe(0);

    // Undecided snapshot re-offers; the user now discards explicitly.
    await page.evaluate(() => { void window._offerRecovery(); });
    await page.waitForSelector('#recoveryDiscardBtn', { state: 'visible' });
    await page.locator('#recoveryDiscardBtn').click();
    await page.waitForFunction(() => (window.__recoveryClearCalls || 0) === 1);
    expect(await page.evaluate(() => window._appState.files.length)).toBe(0);
  });

  test('an unreadable snapshot is announced and opens no dialog', async ({ page }) => {
    await bootWithRecovery(page, { ok: true, files: [], unreadable: 1 });
    await expect(page.locator('#toast')).toContainText('could not be read');
    expect(await page.locator('#recoveryRestoreBtn').count()).toBe(0);
  });

  test('an empty snapshot opens no dialog (normal launch)', async ({ page }) => {
    await bootWithRecovery(page, { ok: true, files: [] });
    expect(await page.locator('#recoveryRestoreBtn').count()).toBe(0);
    expect(await page.evaluate(() => window._appState.files.length)).toBe(0);
  });

  test('dirty notes past the 20-note mirror are announced once, not dropped silently', async ({ page }) => {
    await bootWithRecovery(page, { ok: true, files: [] });
    const sent = await page.evaluate(async () => {
      let count = 0;
      window.electronAPI.recoverySnapshot = async (list) => { count = list.length; return { ok: true, count: list.length }; };
      for (let i = 1; i <= 22; i++) window._appState.files.push({ name: `n${i}.md`, content: 'x', dirty: true });
      await window._mirrorDirtyNotes();
      return count;
    });
    expect(sent).toBe(20);
    await expect(page.locator('#toast')).toContainText('2 more unsaved notes');
    // the same overflow is not announced again on the next tick
    await page.evaluate(() => document.getElementById('toast').classList.remove('show'));
    await page.evaluate(() => window._mirrorDirtyNotes());
    await expect(page.locator('#toast')).not.toHaveClass(/show/);
  });

  test('restoring more than 20 notes leaves the overflow warning on screen', async ({ page }) => {
    const files = Array.from({ length: 22 }, (_, i) => ({ name: `r${i + 1}.md`, content: 'x' }));
    await bootWithRecovery(page, { ok: true, files });
    await page.waitForSelector('#recoveryRestoreBtn', { state: 'visible' });
    await page.locator('#recoveryRestoreBtn').click();
    await page.waitForFunction(() => window._appState.files.filter((f) => f.dirty).length === 22);
    await expect(page.locator('#toast')).toContainText('2 more unsaved notes');
  });

  // A restored note got no size, so a large one came back as an ordinary note. The size
  // is the UTF-8 byte length. The tiers are lowered through the page's test hook (LARGE above
  // 256 KiB): 200 Ki Arabic characters are 400 KiB (LARGE), not 200 Ki (NORMAL).
  test('a restored large note is a large note again, sized in bytes', async ({ page }) => {
    await bootWithRecovery(page, { ok: true, files: [{ name: 'big.md', content: 'ع'.repeat(200 * 1024) }] });
    await page.waitForSelector('#recoveryRestoreBtn', { state: 'visible' });
    await page.evaluate(() => window.applyLimits({ largeNoteBytes: 256 * 1024, confirmNoteBytes: 512 * 1024 }));
    await page.locator('#recoveryRestoreBtn').click();
    await page.waitForFunction(() => window._appState.files.some((f) => f.name === 'big.md'));
    const big = await page.evaluate(() => {
      const f = window._appState.files.find((file) => file.name === 'big.md');
      return { tier: f.largeTier, size: f.sizeBytes, dirty: f.dirty };
    });
    expect(big).toEqual({ tier: 1, size: 400 * 1024, dirty: true });
  });
});
