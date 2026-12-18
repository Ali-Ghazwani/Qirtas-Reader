// @ts-check
const { test, expect } = require('@playwright/test');
const path = require('path');

const INDEX_PATH = path.resolve(__dirname, '../../../src/renderer/index.html');
const INDEX_URL = `file:///${INDEX_PATH.replace(/\\/g, '/')}`;

test.describe('Sidebar integration tests', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForLoadState('networkidle');
  });

  test('sidebar pane switching: Files tab is active by default', async ({ page }) => {
    const activeTab = page.locator('.sb-tab.active');
    await expect(activeTab).toHaveAttribute('data-pane', 'files');
  });

  test('sidebar pane switching: clicking Tags tab shows tags pane', async ({ page }) => {
    await page.click('.sb-tab[data-pane="tags"]');
    // Tags pane should be active
    await expect(page.locator('.sb-pane[data-pane="tags"]')).toHaveClass(/active/);
    // Files pane should not be active
    await expect(page.locator('.sb-pane[data-pane="files"]')).not.toHaveClass(/active/);
  });

  test('sidebar pane switching: clicking Search tab shows search pane', async ({ page }) => {
    await page.click('.sb-tab[data-pane="search"]');
    await expect(page.locator('.sb-pane[data-pane="search"]')).toHaveClass(/active/);
    await expect(page.locator('.sb-pane[data-pane="files"]')).not.toHaveClass(/active/);
  });

  test('only one sb-pane has active class at a time', async ({ page }) => {
    // Default state: files pane active
    const activeCount = await page.locator('.sb-pane.active').count();
    expect(activeCount).toBe(1);

    // Switch to tags
    await page.click('.sb-tab[data-pane="tags"]');
    const activeCountAfter = await page.locator('.sb-pane.active').count();
    expect(activeCountAfter).toBe(1);
  });

  test('load demo notes populates file tree', async ({ page }) => {
    // Click the demo button in empty state
    await page.evaluate(() => {
      // Call loadDemo directly via exposed globals
      if (typeof window.loadDemo === 'function') window.loadDemo();
    });

    // Wait for tree to populate
    await page.waitForFunction(() => {
      const tree = document.getElementById('tree');
      return tree && tree.children.length > 0;
    }, { timeout: 5000 });

    const treeItems = page.locator('#tree .tree-node');
    const count = await treeItems.count();
    expect(count).toBeGreaterThan(0);
  });

  test('tag filtering: clicking a tag switches to search pane with tag query', async ({ page }) => {
    // Load demo first
    await page.evaluate(() => { if (typeof window.loadDemo === 'function') window.loadDemo(); });

    // Switch to tags pane
    await page.click('.sb-tab[data-pane="tags"]');

    // Click a tag, then check the search pane and its query.
    const tag = page.locator('#tagsPane .tag, .sb-pane[data-pane="tags"] .tag').first();
    const name = await tag.getAttribute('data-tag');
    await tag.click();
    await expect(page.locator('.sb-pane[data-pane="search"]')).toHaveClass(/active/);
    await expect(page.locator('#sbSearchInput')).toHaveValue('#' + name);
    await expect.poll(async () => page.locator('#searchResults .search-result').count()).toBeGreaterThan(0);
  });

  test('sidebar search: filterFiles returns matches', async ({ page }) => {
    // Load demo files
    await page.evaluate(() => { if (typeof window.loadDemo === 'function') window.loadDemo(); });

    // Switch to search pane
    await page.click('.sb-tab[data-pane="search"]');

    // Type in search box
    await page.fill('#sbSearchInput', 'reading');

    // Should see search results
    const results = page.locator('.search-result');
    await expect.poll(async () => results.count()).toBeGreaterThan(0);
  });

  test('sidebar search: non-matching query shows empty state', async ({ page }) => {
    await page.evaluate(() => { if (typeof window.loadDemo === 'function') window.loadDemo(); });

    await page.click('.sb-tab[data-pane="search"]');

    await page.fill('#sbSearchInput', 'zzznomatchzzz');

    // The page starts with "Type to search.", so wait for the no-match text.
    await expect(page.locator('#searchResults .search-empty')).toHaveText('No matches for “zzznomatchzzz”.');
  });

  test('toggle sidebar hides and shows sidebar', async ({ page }) => {
    // Sidebar should be visible initially (browser/dev default; the packaged app opens collapsed)
    await expect(page.locator('.sidebar')).toBeVisible();

    // Toggle via keyboard shortcut Ctrl+\
    await page.keyboard.press('Control+\\');

    // app-body should have no-sidebar class
    await expect(page.locator('#appBody')).toHaveClass(/no-sidebar/);

    // Toggle back
    await page.keyboard.press('Control+\\');
    await expect(page.locator('#appBody')).not.toHaveClass(/no-sidebar/);
  });

  // the vault-search results, click and 5-hit cap tests are in ui-regressions.spec.js.
  test('vault search: empty query shows "Type to search." state', async ({ page }) => {
    await page.click('.sb-tab[data-pane="search"]');

    // Show a no-match state first, so the placeholder below is the cleared query's.
    await page.fill('#sbSearchInput', 'zzznomatchzzz');
    await expect(page.locator('#searchResults .search-empty')).toHaveText('No matches for “zzznomatchzzz”.');
    await page.fill('#sbSearchInput', '');

    await expect(page.locator('#searchResults .search-empty')).toHaveText('Type to search.');
  });
});
