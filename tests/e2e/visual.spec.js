// @ts-check
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const INDEX_PATH = path.resolve(__dirname, '../../src/renderer/index.html');
const INDEX_URL = `file:///${INDEX_PATH.replace(/\\/g, '/')}`;
const MIXED = fs.readFileSync(path.resolve(__dirname, '../fixtures/mixed-ltr-rtl.md'), 'utf8');

// Baselines are made where they are checked (this machine for win32, the pinned
// Playwright image for linux), so font noise is small; 5000 px hid a changed card or bar.
const SHOT = { maxDiffPixels: 800, threshold: 0.2 };

// Open the app in `theme` the way a restart does: the saved choice is read by
// theme-boot.js and restoreSettings, which put it on <html> and name it in the status bar.
// Set on .app instead, it left the status bar (its colours resolve on :root) in paper.
/** @param {import('@playwright/test').Page} page @param {string} theme */
async function openInTheme(page, theme) {
  await page.addInitScript((t) => { try { localStorage.setItem('qirtasreader-theme', t); } catch (_) { /* no storage */ } }, theme);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(INDEX_URL);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  // restoreSettings is async: wait until it has named the theme, or the shot races it.
  await expect(page.locator('#themeLabel')).toHaveText(new RegExp(`^${theme}$`, 'i'));
}

/** @param {import('@playwright/test').Page} page @param {string} content */
async function openNote(page, content) {
  await page.evaluate((md) => {
    const w = /** @type {any} */ (window);
    w.setViewMode('reading');
    w._appState.files = [{ name: 'mixed.md', path: 'mixed.md', handle: null, content: md, dirty: false }];
    w.renderFile(0);
  }, content);
  await expect(page.locator('#noteContent h1').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

test.describe('visual regression @visual', () => {
  // The empty paper window is rtl-layout.spec.js "ltr-paper-1440x900"; a second copy of the
  // same shot was a byte-identical baseline.
  for (const theme of ['ink', 'sepia', 'oasis']) {
    test(`${theme} theme at 1440x900`, async ({ page }) => {
      await openInTheme(page, theme);
      await expect(page).toHaveScreenshot(`app-${theme}.png`, SHOT);
    });
  }

  // A real note in each theme, so a broken surface, heading or quote colour shows.
  for (const theme of ['paper', 'ink', 'sepia', 'oasis']) {
    test(`a mixed Arabic and English note in the ${theme} theme at 1440x900`, async ({ page }) => {
      await openInTheme(page, theme);
      await openNote(page, MIXED);
      await expect(page).toHaveScreenshot(`doc-${theme}.png`, SHOT);
    });
  }
});
