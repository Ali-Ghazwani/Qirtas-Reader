// @ts-check
/**
 * Help menu trimming + About attribution.
 *  - Help menu offers ONLY Keyboard Shortcuts + About Qirtas Reader
 *    (no placeholder "Documentation" / "Report an Issue" items).
 *  - The About dialog credits publisher "Ali Ghazwani" and the "MIT License".
 */
const { test, expect } = require('@playwright/test');
const path = require('path');

const FILE_URL = 'file:///' + path.resolve(__dirname, '../../src/renderer/index.html').replace(/\\/g, '/');

async function openHelpMenu(page) {
  await page.goto(FILE_URL);
  await page.waitForSelector('.app', { state: 'visible' });
  await page.click('.tb-menu-item[data-menu="help"]');
}
async function helpItemNames(page) {
  return page.$$eval('#dropdown .dd-item .dd-name', els => els.map(e => e.textContent.trim()));
}

test.describe('[HELP] Help menu + About attribution', () => {
  test('Help menu offers Keyboard Shortcuts, Check for Updates, and About', async ({ page }) => {
    await openHelpMenu(page);
    expect(await helpItemNames(page)).toEqual(['Keyboard Shortcuts', 'Check for Updates…', 'About Qirtas Reader']);
  });

  test('Help menu offers no Documentation or Report an Issue item', async ({ page }) => {
    await openHelpMenu(page);
    const names = await helpItemNames(page);
    expect(names).not.toContain('Documentation');
    expect(names).not.toContain('Report an Issue');
  });

  test('About dialog shows publisher "Ali Ghazwani" and "MIT License"', async ({ page }) => {
    await openHelpMenu(page);
    const about = await page.evaluateHandle(() =>
      Array.from(document.querySelectorAll('#dropdown .dd-item'))
        .find(el => el.querySelector('.dd-name') &&
          el.querySelector('.dd-name').textContent.trim() === 'About Qirtas Reader'));
    const el = about.asElement();
    if (!el) throw new Error('About Qirtas Reader item not found');
    await el.click();
    await page.waitForSelector('#modalOverlay.open', { state: 'visible' });
    const body = (await page.textContent('#modalBody')) || '';
    expect(body).toContain('Ali Ghazwani');
    expect(body).toContain('MIT License');
    // About shows the product name.
    expect(body).toContain('Qirtas Reader');
    // The pen logo is mounted after the sanitizer, which drops <use>.
    await expect(page.locator('.about-logo svg use')).toHaveAttribute('href', '#ic-qalam');
    expect(((await page.textContent('.about-logo')) || '').trim()).toBe('');
    expect(body).not.toContain('مَرْقَم');
    // Release polish: the About dialog states the real release version, not a prototype
    // label. Derived from package.json rather than pinned to a literal, so a version bump
    // that forgets the dialog fails here instead of shipping a dialog that lies.
    expect(body).toContain(require('../../package.json').version);
    expect(body).not.toContain('prototype');
  });

  test('window title and titlebar brand read "Qirtas Reader"', async ({ page }) => {
    await page.goto(FILE_URL);
    await page.waitForSelector('.app', { state: 'visible' });
    expect(await page.title()).toBe('Qirtas Reader');
    expect(((await page.textContent('.tb-brand-name')) || '').trim()).toBe('Qirtas Reader');
  });
});
