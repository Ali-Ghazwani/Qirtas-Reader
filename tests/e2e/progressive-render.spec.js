const { test, expect } = require('@playwright/test');
const { bigNote } = require('./helpers/big-note.js');

/**
 * A large note (from PROGRESSIVE_RENDER_MIN_CHARS on) is drawn in parts — the first
 * screen at once, the rest between paints. The finished page must hold the whole note; what
 * needs the whole page (find, an outline click) finishes the drawing first; Edit mode cancels
 * it; an unchanged note comes back from Edit mode without being drawn again.
 */

const URL = 'file:///' + process.cwd().replace(/\\/g, '/') + '/src/renderer/index.html';

async function open(page) {
  await page.goto(URL);
  await page.waitForSelector('#app', { state: 'visible' });
}

// Starts the drawing and returns what is on the page right after renderFile returns.
async function startReading(page, md) {
  return page.evaluate((text) => {
    window.setViewMode('reading');
    window._appState.files = [{ name: 'big.md', content: text, path: 'big.md', dirty: false }];
    window._appState.activeFile = 0;
    window.renderFile(0);
    const note = document.getElementById('noteContent');
    return {
      active: window.readingRenderActive(),
      busy: note.getAttribute('aria-busy'),
      parts: note.querySelectorAll('.note-part').length,
      firstHeading: (note.querySelector('h1') || {}).textContent || '',
    };
  }, md);
}

const finished = (page) => page.waitForFunction(() => !window.readingRenderActive(), null, { timeout: 60_000 });

test.describe('progressive reading render', () => {
  test.describe.configure({ timeout: 120_000 });

  test('the first screen shows at once and the finished page holds the whole note', async ({ page }) => {
    await open(page);
    const { md, sections } = bigNote(400_000);
    const start = await startReading(page, md);
    expect(start.active).toBe(true);
    expect(start.busy).toBe('true');
    expect(start.parts).toBe(1);
    expect(start.firstHeading).toContain('Big note');

    await finished(page);
    const done = await page.evaluate(() => {
      const note = document.getElementById('noteContent');
      const ids = [...note.querySelectorAll('[id]')].map((el) => el.id);
      return {
        busy: note.hasAttribute('aria-busy'),
        parts: note.querySelectorAll('.note-part').length,
        headings: note.querySelectorAll('h2').length,
        tables: note.querySelectorAll('.table-frame > table').length,
        callouts: note.querySelectorAll('.callout').length,
        refs: note.querySelectorAll('.fn-ref').length,
        items: note.querySelectorAll('section.footnotes > ol > li.fn-item').length,
        lists: note.querySelectorAll('section.footnotes ol').length,
        listDir: (note.querySelector('section.footnotes > ol') || {}).dir,
        uniqueIds: new Set(ids).size === ids.length,
        literalRefs: note.textContent.includes('[^n'),
        outline: document.querySelectorAll('#tocList .toc-item').length,
        stamped: window.showsCurrentRender(),
      };
    });
    expect(done.busy).toBe(false);
    expect(done.parts).toBeGreaterThan(5);
    expect(done.headings).toBe(sections);
    expect(done.tables).toBe(sections);
    expect(done.callouts).toBe(sections);
    expect(done.refs).toBe(sections);
    expect(done.items).toBe(sections);
    expect(done.lists).toBe(1);
    expect(done.listDir).toBe('rtl'); // every footnote body is Arabic
    expect(done.uniqueIds).toBe(true);
    expect(done.literalRefs).toBe(false);
    expect(done.outline).toBe(sections + 1);
    expect(done.stamped).toBe(true);
  });

  test('find finishes the drawing first and finds text at the end of the note', async ({ page }) => {
    await open(page);
    const { md } = bigNote(400_000);
    await startReading(page, `${md}\n\nZanzibarend closes the note.\n`);
    const found = await page.evaluate(() => {
      window.openFind();
      window.runFind('Zanzibarend');
      return {
        active: window.readingRenderActive(),
        hits: document.querySelectorAll('#noteContent mark.find-hit').length,
      };
    });
    expect(found.active).toBe(false);
    expect(found.hits).toBe(1);
  });

  test('Edit mode cancels the drawing; Reading mode draws the note again to the end', async ({ page }) => {
    await open(page);
    const { md, sections } = bigNote(400_000);
    await startReading(page, md);
    const cancelled = await page.evaluate(() => {
      window.setViewMode('edit');
      return { active: window.readingRenderActive(), busy: document.getElementById('noteContent').hasAttribute('aria-busy') };
    });
    expect(cancelled).toEqual({ active: false, busy: false });
    await page.evaluate(() => window.setViewMode('reading'));
    await finished(page);
    expect(await page.locator('#noteContent h2').count()).toBe(sections);
  });

  test('an unchanged note comes back from Edit mode as it was: same page, same outline rows', async ({ page }) => {
    await open(page);
    const { md } = bigNote(400_000);
    await startReading(page, md);
    await finished(page);
    const same = await page.evaluate(async () => {
      const note = document.getElementById('noteContent');
      const firstPart = note.querySelector('.note-part');
      const lastHeading = [...note.querySelectorAll('h2')].pop();
      const row = document.querySelector('#tocList .toc-item:last-of-type');
      window.setViewMode('edit');
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      window.setViewMode('reading');
      const rowAfter = document.querySelector('#tocList .toc-item:last-of-type');
      rowAfter.click(); // the kept row still scrolls to its heading
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const pane = note.closest('.preview-pane') || note.parentElement;
      return {
        active: window.readingRenderActive(),
        samePart: note.querySelector('.note-part') === firstPart,
        sameRow: rowAfter === row,
        scrolledDown: pane.scrollTop > 0,
        headingId: lastHeading.id,
      };
    });
    expect(same.active).toBe(false);
    expect(same.samePart).toBe(true);
    expect(same.sameRow).toBe(true);
    expect(same.scrolledDown).toBe(true);
    expect(same.headingId).not.toBe('');
  });

  test('a note below the threshold is drawn in one go', async ({ page }) => {
    await open(page);
    const { md } = bigNote(50_000);
    const start = await startReading(page, md);
    expect(start.active).toBe(false);
    expect(start.parts).toBe(0);
    expect(start.busy).toBe(null);
  });
});
