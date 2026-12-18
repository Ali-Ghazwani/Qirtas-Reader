/**
 * Renderer coverage collector for index.html inline JS.
 * Uses Chromium DevTools Protocol to collect V8 coverage while exercising
 * renderer code paths via direct function calls + minimal UI interaction.
 * It runs in the default browser lane too, so each test also asserts what its calls did:
 * a broken renderer must not pass here with empty coverage.
 */

import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';

const INDEX_PATH = path.resolve(process.cwd(), 'src', 'renderer', 'index.html');
const INDEX_URL = 'file:///' + INDEX_PATH.replace(/\\/g, '/');
const COVERAGE_DIR = path.join(process.cwd(), 'coverage', 'renderer');

if (!fs.existsSync(COVERAGE_DIR)) {
  fs.mkdirSync(COVERAGE_DIR, { recursive: true });
}

test.describe('Renderer coverage collector', () => {
  // With COLLECT_RENDERER_COVERAGE=1 the auto fixture in playwright.config.js has already
  // started JSCoverage for this page and writes it itself; the spec then collects nothing.
  let ownCoverage = false;
  test.beforeEach(async ({ page }) => {
    ownCoverage = !process.env.COLLECT_RENDERER_COVERAGE;
    if (ownCoverage) await page.coverage.startJSCoverage();
  });

  test.afterEach(async ({ page }, testInfo) => {
    if (!ownCoverage) return;
    const coverage = await page.coverage.stopJSCoverage();
    expect(coverage.length).toBeGreaterThan(0);
    const fileName = `${testInfo.title.replace(/[^a-z0-9]/gi, '_')}.json`;
    fs.writeFileSync(
      path.join(COVERAGE_DIR, fileName),
      JSON.stringify(coverage, null, 2)
    );
  });

  test('welcome + demo + core functions', async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForSelector('.app', { state: 'visible' });
    await page.click('#emptyLoadDemo');
    await page.waitForSelector('.tree-node', { state: 'visible' });

    // Exercise pure functions
    const pure = await page.evaluate(() => ({
      ar: window.isArabicHeavy('مرحبا'),
      en: window.isArabicHeavy('hello'),
      escaped: window.escapeHtml('<script>alert(1)</script>'),
    }));
    expect(pure).toEqual({ ar: true, en: false, escaped: '&lt;script&gt;alert(1)&lt;/script&gt;' });
    await page.evaluate(() => {
      window.vaultSearch('test');
      window.setZoom(1.2);
      window.setZoom(1.0);
      window.cycleTheme();
      window.cycleTheme();
      window.cycleTheme();
    });
  });

  test('RTL + theme', async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForSelector('.app', { state: 'visible' });
    await page.click('#emptyLoadDemo');
    const dirs = await page.evaluate(() => {
      window.toggleRTL();
      const first = window._appState.forcedDir;
      window.toggleRTL();
      return [first, window._appState.forcedDir];
    });
    expect(dirs).toEqual(['rtl', 'ltr']); // AUTO → RTL → LTR
    const before = await page.evaluate(() => window._appState.theme);
    await page.click('#themeBtn');
    expect(await page.evaluate(() => window._appState.theme)).not.toBe(before);
    await page.click('#themeBtn');
    await page.click('#themeBtn');
  });

  test('find bar + search + toast', async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForSelector('.app', { state: 'visible' });
    await page.click('#emptyLoadDemo');
    await page.evaluate(() => {
      window.openFind();
      window.runFind('hello');
      window.findStep(1);
      window.findStep(-1);
      window.closeFind();
      window.showToast('Test message', 'info');
      window.showToast('Error message', 'error');
    });
    await expect(page.locator('#toast')).toContainText('Error message');
  });

  test('palette + inspector + new note', async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForSelector('.app', { state: 'visible' });
    const counts = await page.evaluate(() => {
      const before = window._appState.files.length;
      window.openPalette();
      window.closePalette();
      window.toggleInspector();
      window.toggleInspector();
      window.newNote();
      window.newDailyNote();
      return [before, window._appState.files.length];
    });
    expect(counts[1]).toBe(counts[0] + 2); // a new note and a daily note
  });

  test('vault search + tags + export', async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForSelector('.app', { state: 'visible' });
    await page.evaluate(() => {
      window._appState.files = [
        { name: 'a.md', content: 'hello world #tag1', path: 'a.md' },
        { name: 'b.md', content: 'hello again #tag2', path: 'b.md' },
      ];
      window.renderTree(window._appState.files);
      window.renderTags();
      window.renderFile(0);
      window.vaultSearch('world');
      window.exportHTML();
    });
    expect(await page.evaluate(() => window.vaultSearch('hello').map((r) => r.name).sort())).toEqual(['a.md', 'b.md']);
  });

  test('file operations + drag drop + external', async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForSelector('.app', { state: 'visible' });
    await page.evaluate(() => window.openExternalFile({ name: 'test.md', content: '# Hello', path: 'test.md' }));
    expect(await page.evaluate(() => window._appState.files.map((f) => f.name))).toContain('test.md');
    await page.evaluate(() => {
      window.initDragDrop();
      window.loadDemo();
      window.saveCurrent();
    });
  });
});
