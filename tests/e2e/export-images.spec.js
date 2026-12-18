/**
 * export-images.spec.js — an export carries the vault images the note shows.
 *
 * The page asks main for them through the bridge (export:images, stubbed here) and embeds
 * them: data: URIs in HTML, files in the EPUB. Web images stay placeholders and nothing is
 * fetched from the network. The real main half (reading the vault) is covered by
 * tests/e2e/electron/export-images.spec.js.
 */
const { test, expect } = require('@playwright/test');
const path = require('path');

const INDEX_PATH = path.resolve(__dirname, '../../src/renderer/index.html');
const INDEX_URL = `file:///${INDEX_PATH.replace(/\\/g, '/')}`;
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
const NOTE = [
  '# Trip',
  '',
  '![a map](img/map.png)',
  '',
  '![again](./img/map.png?v=2)',
  '',
  '![lost](missing.png)',
  '',
  '![web](https://tracker.test/pixel.png)',
].join('\n');

async function boot(page) {
  const external = [];
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith('file:')) return route.continue();
    external.push(url);
    return route.abort();
  });
  await page.goto(INDEX_URL);
  await page.waitForSelector('#app', { state: 'visible' });
  await page.evaluate(({ note, png }) => {
    window.__asked = [];
    window.__sent = null;
    const bytes = Uint8Array.from(window.atob(png), (c) => c.charCodeAt(0));
    window.electronAPI = {
      exportImages: async (payload) => {
        window.__asked.push(payload);
        return {
          images: payload.paths.filter((p) => p === 'trip/img/map.png').map((p) => ({ path: p, type: 'image/png', bytes })),
          skipped: payload.paths.filter((p) => p !== 'trip/img/map.png').map((p) => ({ path: p, reason: 'not-found' })),
        };
      },
      exportHtml: async (payload) => { window.__sent = payload; return { ok: true }; },
      exportEpub: async (payload) => { window.__sent = payload; return { ok: true }; },
    };
    window._appState.files = [{
      name: 'day.md', path: 'trip/day.md', content: note, dirty: false,
      documentId: 'cap-d', vaultId: 'cap-v', handle: null,
    }];
    window.renderFile(0);
  }, { note: NOTE, png: PNG_BASE64 });
  return external;
}

test.describe('images in export', () => {
  test('HTML: the vault image is embedded, asked for once; the rest are placeholders; nothing from the web', async ({ page }) => {
    const external = await boot(page);
    await page.evaluate(() => window.exportHTML());
    const asked = await page.evaluate(() => window.__asked);
    expect(asked).toEqual([{ vaultId: 'cap-v', paths: ['trip/img/map.png', 'trip/missing.png'] }]);
    const html = await page.evaluate(() => window.__sent.html);
    expect(html.match(/<img [^>]*src="data:image\/png;base64,/g)).toHaveLength(2);
    expect(html).toContain('[Image: lost]');
    expect(html).toContain('[Image: web]');
    expect(html).not.toMatch(/tracker\.test|qirtas:|missing\.png|data-export-src/);
    await expect(page.locator('#toast')).toContainText('1 image could not be embedded');
    expect(external.filter((u) => /^https?:/i.test(u))).toEqual([]);
  });

  test('the embedded image is allowed by the export CSP and shows when the file is opened', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => window.exportHTML());
    const html = await page.evaluate(() => window.__sent.html);
    const opened = await page.context().newPage();
    const requests = [];
    opened.on('request', (r) => { if (!r.url().startsWith('data:')) requests.push(r.url()); });
    await opened.setContent(html);
    const widths = await opened.locator('img').evaluateAll((imgs) => Promise.all(imgs.map((img) => (img.complete ? img.naturalWidth : new Promise((r) => { img.onload = () => r(img.naturalWidth); img.onerror = () => r(0); })))));
    expect(widths).toEqual([1, 1]);
    expect(requests).toEqual([]);
    await opened.close();
  });

  test('EPUB: the image is a file in the book and the toast counts the one left out', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => window.exportEpub());
    const text = await page.evaluate(() => new TextDecoder('latin1').decode(window.__sent.bytes));
    expect(text).toContain('OEBPS/images/image-1.png');
    expect(text).toContain('src="images/image-1.png"');
    expect(text).not.toContain('tracker.test');
    await expect(page.locator('#toast')).toContainText('1 image could not be embedded');
  });

  test('the count is said in Arabic in the Arabic interface', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => window.setArabicUI(true));
    await page.evaluate(() => window.exportHTML());
    await expect(page.locator('#toast')).toContainText('تعذّر تضمين صورة واحدة');
  });

  test('a note outside a folder (no vault) asks for nothing and exports placeholders', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => { window._appState.files[0].vaultId = null; window.renderFile(0); });
    await page.evaluate(() => window.exportHTML());
    expect(await page.evaluate(() => window.__asked)).toEqual([]);
    const html = await page.evaluate(() => window.__sent.html);
    expect(html).toContain('[Image: a map]');
    expect(html).not.toContain('data:image/png');
    await expect(page.locator('#toast')).toContainText('Exported day.html');
    await expect(page.locator('#toast')).not.toContainText('could not be embedded');
  });
});
