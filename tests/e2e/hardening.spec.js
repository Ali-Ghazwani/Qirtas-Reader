const { test, expect } = require('@playwright/test');
const path = require('path');

const INDEX_URL = 'file:///' + path.resolve(__dirname, '..', '..', 'src', 'renderer', 'index.html').replace(/\\/g, '/');

test.describe('UI hardening contracts', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForSelector('#app');
    await page.evaluate(() => window.loadDemo());
  });

  test('file tree has one roving tab stop and ArrowDown moves it', async ({ page }) => {
    await expect(page.locator('#tree')).toHaveAttribute('role', 'tree');
    const items = page.locator('#tree [role="treeitem"]');
    expect(await items.count()).toBeGreaterThan(1);
    await expect(items.filter({ has: page.locator('[tabindex="0"]') })).toHaveCount(0);
    expect(await page.locator('#tree [role="treeitem"][tabindex="0"]').count()).toBe(1);
    await page.locator('#tree [role="treeitem"][tabindex="0"]').focus();
    await page.keyboard.press('ArrowDown');
    expect(await page.evaluate(() => document.activeElement === document.querySelectorAll('#tree [role="treeitem"]')[1])).toBe(true);
  });

  test('typing updates the active tab in place instead of rebuilding all tabs', async ({ page }) => {
    await page.locator('.cm-mount .cm-editor').waitFor({ state: 'visible', timeout: 8000 });
    await page.evaluate(() => { window.__tabNode = document.querySelector('.tab[aria-selected="true"]'); });
    await page.locator('.cm-content').click();
    await page.keyboard.type('x');
    expect(await page.evaluate(() => window.__tabNode === document.querySelector('.tab[aria-selected="true"]'))).toBe(true);
    await expect(page.locator('.tab[aria-selected="true"]')).toHaveClass(/dirty/);
  });

  test('command palette exposes listbox selection through active-descendant', async ({ page }) => {
    await page.evaluate(() => window.openPalette());
    const input = page.locator('#palInput');
    await expect(input).toHaveAttribute('role', 'combobox');
    await expect(input).toHaveAttribute('aria-activedescendant', 'pal-option-0');
    await input.press('ArrowDown');
    await expect(input).toHaveAttribute('aria-activedescendant', 'pal-option-1');
    await expect(page.locator('#pal-option-1')).toHaveAttribute('aria-selected', 'true');
  });

  // ArrowUp moved the selection out of sight, and a long list had no quicker way through.
  // Home/End stay with the caret: the palette input is an editable combobox (WAI-ARIA APG).
  test('command palette keeps the selection in view, pages through the list, and leaves Home/End to the caret', async ({ page }) => {
    await page.evaluate(() => window.openPalette());
    const input = page.locator('#palInput');
    await expect(input).toBeFocused();
    const active = () => page.evaluate(() => {
      const list = document.getElementById('palResults');
      const a = list.querySelector('.pal-item.active');
      const l = list.getBoundingClientRect(), r = a.getBoundingClientRect();
      return { id: a.id, inView: r.top >= l.top - 1 && r.bottom <= l.bottom + 1, scrolls: list.scrollHeight > list.clientHeight };
    });
    expect((await active()).scrolls, 'the demo list must overflow for this test to mean anything').toBe(true);
    for (let i = 0; i < 25; i++) await input.press('ArrowDown');
    expect((await active()).inView).toBe(true);
    for (let i = 0; i < 24; i++) await input.press('ArrowUp');
    expect(await active()).toMatchObject({ id: 'pal-option-1', inView: true });

    await input.press('PageDown');
    expect(await active()).toMatchObject({ id: 'pal-option-9', inView: true });
    await input.press('PageUp');
    expect(await active()).toMatchObject({ id: 'pal-option-1', inView: true });
    await input.press('PageUp');
    expect(await active()).toMatchObject({ id: 'pal-option-0', inView: true });

    // PageDown stops on the last row.
    for (let i = 0; i < 10; i++) await input.press('PageDown');
    const last = await page.evaluate(() => [...document.querySelectorAll('#palResults .pal-item')].pop().id);
    expect(await active()).toMatchObject({ id: last, inView: true });

    // A new query starts at the top of its list, not where the old one was scrolled to.
    expect(await page.evaluate(() => document.getElementById('palResults').scrollTop)).toBeGreaterThan(0);
    await input.fill('o');
    expect(await active()).toMatchObject({ id: 'pal-option-0', inView: true, scrolls: true });

    await input.press('Home');
    expect(await input.evaluate((e) => /** @type {HTMLInputElement} */ (e).selectionStart)).toBe(0);
    await input.press('End');
    expect(await input.evaluate((e) => /** @type {HTMLInputElement} */ (e).selectionStart)).toBe(1);
    await expect(input).toHaveAttribute('aria-activedescendant', 'pal-option-0');
  });

  test('narrow layout uses bounded chrome and an overflowable editor toolbar', async ({ page }) => {
    await page.setViewportSize({ width: 760, height: 700 });
    const styles = await page.evaluate(() => ({
      toolbarOverflow: getComputedStyle(document.querySelector('.toolbar-strip')).overflowX,
      bodyWidth: document.getElementById('appBody').getBoundingClientRect().width,
      viewportWidth: document.documentElement.clientWidth,
    }));
    expect(styles.toolbarOverflow).toBe('auto');
    expect(styles.bodyWidth).toBeLessThanOrEqual(styles.viewportWidth);
  });

  test('reduced-motion preference suppresses shipped transitions', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const duration = await page.locator('#toast').evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration));
    expect(duration).toBeLessThanOrEqual(0.00001);
  });
});
