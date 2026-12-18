/**
 * spellcheck.spec.js — the local spellchecker in Edit mode.
 *
 * The bridge is a stand-in that knows a few words (main's real spellcheck process is covered by
 * tests/e2e/electron/spellcheck.spec.js). Misspelled words are underlined; the right-click menu
 * offers suggestions, Add to dictionary and Ignore; Settings turns it off and lists the words.
 */
const { test, expect } = require('@playwright/test');
const path = require('path');

const INDEX_PATH = path.resolve(__dirname, '../../src/renderer/index.html');
const INDEX_URL = `file:///${INDEX_PATH.replace(/\\/g, '/')}`;
const NOTE = 'The quick brownn fox.\n\nكتب الطالب الدرسس.\n\n`codde` and https://exmple.com';

async function boot(page) {
  const external = [];
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith('file:')) return route.continue();
    external.push(url);
    return route.abort();
  });
  await page.addInitScript(() => {
    const known = new Set(['The', 'quick', 'brown', 'fox', 'and', 'كتب', 'الطالب']);
    window.__checked = [];
    window.__words = [];
    window.electronAPI = {
      onContextMenu: (cb) => { window.__showCtx = cb; },
      spellCheck: async ({ ar, en }) => {
        window.__checked.push(...ar, ...en);
        const personal = new Set(window.__words);
        const wrong = (w) => !known.has(w) && !personal.has(w);
        return { misspelled: { ar: ar.filter(wrong), en: en.filter(wrong) } };
      },
      spellSuggest: async (word) => ({ suggestions: word === 'brownn' ? ['brown', 'browns'] : [] }),
      spellAddWord: async (word) => { window.__words.push(word); return { ok: true }; },
      spellRemoveWord: async (word) => { window.__words = window.__words.filter((w) => w !== word); return { ok: true }; },
      spellListWords: async () => ({ words: [...window.__words] }),
      setSettings: async () => ({ ok: true }),
    };
  });
  await page.goto(INDEX_URL);
  await page.waitForSelector('#app', { state: 'visible' });
  await page.evaluate((note) => {
    window._appState.files = [{ name: 'n.md', path: 'n.md', content: note, dirty: false, handle: null }];
    window.renderFile(0);
    window.setViewMode('edit');
  }, NOTE);
  await page.waitForSelector('.cm-content');
  return external;
}

const underlined = (page) => page.locator('.cm-misspelled').allTextContents();

async function rightClickWord(page, word) {
  const box = await page.locator('.cm-misspelled', { hasText: word }).first().boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  await page.evaluate(() => window.__showCtx({ nonce: 'n', descriptors: [], appCommands: [], x: 40, y: 40 }));
}

test.describe('local spellcheck', () => {
  test('misspelled words are underlined; code and URLs are never checked; nothing goes to the web', async ({ page }) => {
    const external = await boot(page);
    await expect.poll(() => underlined(page)).toEqual(['brownn', 'الدرسس']);
    const checked = await page.evaluate(() => window.__checked);
    expect(checked).not.toContain('codde');
    expect(checked).not.toContain('exmple');
    expect(external.filter((u) => /^https?:/i.test(u))).toEqual([]);
  });

  test('a suggestion replaces the word', async ({ page }) => {
    await boot(page);
    await expect.poll(() => underlined(page)).toContain('brownn');
    await rightClickWord(page, 'brownn');
    const menu = page.locator('#ctxMenu .ctx-spell');
    await expect(menu).toContainText('brown');
    await menu.getByText('brown', { exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.getActiveCmAdapter()._view.state.doc.toString()))
      .toContain('The quick brown fox.');
    await expect.poll(() => underlined(page)).toEqual(['الدرسس']);
  });

  test('Add to dictionary keeps the word; Settings lists it and can remove it', async ({ page }) => {
    await boot(page);
    await expect.poll(() => underlined(page)).toContain('الدرسس');
    await rightClickWord(page, 'الدرسس');
    await page.locator('#ctxMenu .ctx-spell').getByText('Add to dictionary').click();
    await expect.poll(() => underlined(page)).toEqual(['brownn']);
    expect(await page.evaluate(() => window.__words)).toEqual(['الدرسس']);

    await page.evaluate(() => window.showSettings());
    await expect(page.locator('#setSpellWords li')).toHaveCount(1);
    await expect(page.locator('#setSpellWords')).toContainText('الدرسس');
    await page.locator('#setSpellWords button').first().click();
    await expect(page.locator('#setSpellWords li')).toHaveCount(0);
    await expect(page.locator('#setSpellWordsEmpty')).toBeVisible();
    expect(await page.evaluate(() => window.__words)).toEqual([]);
  });

  test('Ignore stops underlining the word for this session', async ({ page }) => {
    await boot(page);
    await expect.poll(() => underlined(page)).toContain('brownn');
    await rightClickWord(page, 'brownn');
    await page.locator('#ctxMenu .ctx-spell').getByText('Ignore').click();
    await expect.poll(() => underlined(page)).toEqual(['الدرسس']);
    expect(await page.evaluate(() => window.__words)).toEqual([]);
  });

  test('Settings: turning spellcheck off clears the underlines; a language can be left out', async ({ page }) => {
    await boot(page);
    await expect.poll(() => underlined(page)).toHaveLength(2);
    await page.evaluate(() => window.showSettings());
    const toggle = page.locator('#setSpell');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => underlined(page)).toEqual([]);
    await toggle.click();
    await expect.poll(() => underlined(page)).toHaveLength(2);
    await page.locator('#setSpellEn').click();
    await expect(page.locator('#setSpellEn')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => underlined(page)).toEqual(['الدرسس']);
  });

  // Installed 1.0.0: the editor is mounted, hidden, in Reading mode too, and the
  // spellchecker asked main about its words there, which started the spellcheck process.
  test('Reading mode checks nothing; switching to Edit mode does', async ({ page }) => {
    await boot(page);
    await expect.poll(() => underlined(page)).toHaveLength(2);
    await page.evaluate(() => {
      window.setViewMode('reading');
      window.__checked = [];
      const view = window.getActiveCmAdapter()._view;
      view.dispatch({ changes: { from: view.state.doc.length, insert: '\nnew wordz here\n' } });
    });
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => window.__checked)).toEqual([]);
    await page.evaluate(() => window.setViewMode('edit'));
    await expect.poll(() => page.evaluate(() => window.__checked)).toContain('wordz');
  });

  test('a note opened in Reading mode starts no spellcheck', async ({ page }) => {
    await page.addInitScript(() => {
      window.__checked = [];
      window.electronAPI = { spellCheck: async ({ ar, en }) => { window.__checked.push(...ar, ...en); return { misspelled: { ar: [], en: [] } }; } };
    });
    await page.goto(INDEX_URL);
    await page.waitForSelector('#app', { state: 'visible' });
    await page.evaluate((note) => {
      window._appState.files = [{ name: 'n.md', path: 'n.md', content: note, dirty: false, handle: null }];
      window.renderFile(0);
      window.setViewMode('reading');
    }, NOTE);
    await page.waitForTimeout(1000);
    expect(await page.evaluate(() => window.__checked)).toEqual([]);
  });

  test('right-clicking a correct word shows no spelling group', async ({ page }) => {
    await boot(page);
    await expect.poll(() => underlined(page)).toHaveLength(2);
    const box = await page.locator('.cm-line').first().boundingBox();
    await page.mouse.click(box.x + 8, box.y + box.height / 2, { button: 'right' });
    await page.evaluate(() => window.__showCtx({ nonce: 'n', descriptors: [], appCommands: [], x: 40, y: 40 }));
    await expect(page.locator('#ctxMenu .ctx-spell')).toHaveCount(0);
  });
});
