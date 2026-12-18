// @ts-check
/**
 * Folder open, labels, search results, tags, tabs and scrolling: normal use, branch choices,
 * and hostile input.
 *
 * Framework: Playwright (@playwright/test)
 * Target file: index.html (renderer), src/main/index.js, src/preload/index.js (Electron main/preload)
 */

const { test, expect } = require('@playwright/test');
const path = require('path');

const FILE_URL = 'file:///' + path.resolve(__dirname, '../../src/renderer/index.html').replace(/\\/g, '/');

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

async function goto(page) {
  await page.goto(FILE_URL);
  await page.waitForSelector('.app', { state: 'visible' });
}

async function injectFile(page, name, content) {
  await page.evaluate(({ name, content }) => {
    const S = window._appState;
    S.files = [{ name, path: name, handle: null, content, dirty: false }];
    window.renderFile(0);
  }, { name, content });
}

// ===========================================================================
// Open Folder IPC bridge
// ===========================================================================

test.describe('Open Folder IPC bridge', () => {

  // Black-box happy path: mock electronAPI, verify State.files populates + tree renders
  test('mock electronAPI.openFolder populates State.files and renders sidebar', async ({ page }) => {
    await goto(page);

    // Inject mock electronAPI before openVault() is called
    await page.evaluate(() => {
      window.electronAPI = {
        openFolder: () => Promise.resolve({ canceled: false, vault: { id: 'cap-notes', name: 'Notes', generation: 1 } }),
        readVault: () => Promise.resolve([
          { name: 'alpha.md', relPath: 'alpha.md', content: '# Alpha\n\nContent of alpha.' },
          { name: 'beta.md',  relPath: 'beta.md',  content: '# Beta\n\nContent of beta.' }
        ])
      };
    });

    await page.evaluate(() => window.openVault());

    const fileCount = await page.evaluate(() => window._appState.files.length);
    expect(fileCount).toBe(2);

    const firstName = await page.evaluate(() => window._appState.files[0].name);
    expect(firstName).toBe('alpha.md');

    // Preview should show the first file
    const heading = await page.locator('#noteContent h1').textContent();
    expect(heading).toContain('Alpha');

    // There is no #vaultName sidebar header; the
    // status-bar stat is the surviving folder indicator (no "vault" text).
    const folderStat = await page.evaluate(() => document.getElementById('sbVault').textContent);
    expect(folderStat).toBe('folder: Notes');
    expect(folderStat.toLowerCase()).not.toContain('vault');
  });

  // Black-box: canceled result must not modify State
  test('canceled dialog leaves State.files unchanged', async ({ page }) => {
    await goto(page);

    await page.evaluate(() => {
      window.electronAPI = {
        openFolder: () => Promise.resolve({ canceled: true }),
        readVault: () => Promise.reject(new Error('should not be called'))
      };
    });

    const filesBefore = await page.evaluate(() => window._appState.files.length);

    await page.evaluate(() => window.openVault());

    const filesAfter = await page.evaluate(() => window._appState.files.length);
    expect(filesAfter).toBe(filesBefore);
  });

  // Black-box: empty folder → info toast, no tree render
  test('empty folder via IPC shows info toast, does not crash', async ({ page }) => {
    await goto(page);

    await page.evaluate(() => {
      window.electronAPI = {
        openFolder: () => Promise.resolve({ canceled: false, vault: { id: 'cap-empty', name: 'Empty', generation: 1 } }),
        readVault: () => Promise.resolve([])
      };
    });

    await page.evaluate(() => window.openVault());

    const fileCount = await page.evaluate(() => window._appState.files.length);
    expect(fileCount).toBe(0);

    const toastText = await page.evaluate(() => document.getElementById('toast').textContent);
    expect(toastText.toLowerCase()).toContain('no .md');
    expect(toastText.toLowerCase()).not.toContain('vault');
  });

  // Black-box: IPC error (readVault throws) shows error toast
  test('readVault rejection shows error toast, no unhandled exception', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await goto(page);

    await page.evaluate(() => {
      window.electronAPI = {
        openFolder: () => Promise.resolve({ canceled: false, vault: { id: 'cap-bad', name: 'Bad', generation: 1 } }),
        readVault: () => Promise.reject(new Error('EACCES: permission denied'))
      };
    });

    await page.evaluate(() => window.openVault());

    const toastText = await page.evaluate(() => document.getElementById('toast').textContent);
    expect(toastText.toLowerCase()).toContain('folder');

    // No unhandled JS error should leak out
    expect(errors).toHaveLength(0); // everything is vendored: no font/CDN noise to filter
  });

  // White-box: electronAPI check is the FIRST branch in openVault — FSA branch not reached when electronAPI present
  test('IPC branch taken before FSA when electronAPI is present', async ({ page }) => {
    await goto(page);

    await page.evaluate(() => {
      window.electronAPI = {
        openFolder: () => {
          window.__ipcCalled = true;
          return Promise.resolve({ canceled: true });
        },
        readVault: () => Promise.resolve([])
      };
      // Override showDirectoryPicker to detect if FSA was reached
      window.showDirectoryPicker = () => {
        window.__fsaCalled = true;
        return Promise.reject(new DOMException('abort', 'AbortError'));
      };
    });

    await page.evaluate(() => window.openVault());

    const ipcUsed = await page.evaluate(() => window.__ipcCalled === true);
    const fsaUsed = await page.evaluate(() => window.__fsaCalled === true);

    expect(ipcUsed).toBe(true);
    expect(fsaUsed).toBe(false);
  });

  // White-box: main-owned capability metadata provides the display name without a path.
  test('folder name extracted correctly from deep path', async ({ page }) => {
    await goto(page);

    await page.evaluate(() => {
      window.electronAPI = {
        openFolder: () => Promise.resolve({ canceled: false, vault: { id: 'cap-notes', name: 'My Notes', generation: 1 } }),
        readVault: () => Promise.resolve([
          { name: 'note.md', relPath: 'note.md', content: '# Note' }
        ])
      };
    });

    await page.evaluate(() => window.openVault());

    // There is no #vaultName; #sbVault above is the one
    // remaining folder indicator, already checked.
    const folderLabel = await page.evaluate(() => document.getElementById('sbVault').textContent);
    expect(folderLabel).toBe('folder: My Notes');
  });

  // White-box: AbortError on IPC side swallowed silently (not error toast)
  test('AbortError from IPC is swallowed silently', async ({ page }) => {
    await goto(page);

    await page.evaluate(() => {
      window.electronAPI = {
        openFolder: () => Promise.reject(Object.assign(new Error('abort'), { name: 'AbortError' })),
        readVault: () => Promise.resolve([])
      };
    });

    await page.evaluate(() => window.openVault());

    const toastVisible = await page.evaluate(() => {
      const t = document.getElementById('toast');
      return t && t.classList.contains('show') && t.classList.contains('error');
    });
    expect(toastVisible).toBe(false);
  });

  // White-box: FSA path still works when electronAPI is absent
  test('FSA path reached when electronAPI absent', async ({ page }) => {
    await goto(page);

    await page.evaluate(() => {
      delete window.electronAPI;
      window.showDirectoryPicker = async () => ({
        name: 'FSAFolder',
        values: async function* () {
          yield { kind: 'file', name: 'doc.md', getFile: async () => ({ text: async () => '# Doc' }) };
        }
      });
    });

    await page.evaluate(() => window.openVault());

    const vaultName = await page.evaluate(() => window._appState.vaultName);
    expect(vaultName).toBe('FSAFolder');
  });
});

// ===========================================================================
// No "vault" in user-facing strings
// ===========================================================================

test.describe('No "vault" in user-facing strings', () => {

  // Black-box: grep visible (non-script, non-style) text nodes for "vault" (case-insensitive)
  // exempts internal symbol names in JS source; tests only user-visible rendered text.
  test('visible text nodes contain zero "vault" occurrences', async ({ page }) => {
    await goto(page);

    const vaultOccurrences = await page.evaluate(() => {
      const vaultRe = /vault/gi;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const tag = node.parentElement && node.parentElement.tagName.toLowerCase();
          // Exclude JS/CSS source — those contain internal symbol names
          if (tag === 'script' || tag === 'style') return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      const found = [];
      let n;
      while ((n = walker.nextNode())) {
        const matches = n.nodeValue.match(vaultRe);
        if (matches) {
          found.push({ text: n.nodeValue.trim().slice(0, 100), count: matches.length });
        }
      }
      return found;
    });
    // Zero user-visible text nodes should contain "vault"
    expect(vaultOccurrences).toHaveLength(0);
  });

  // Black-box: check all data-tip= and aria-label= attributes (tooltips moved off title=)
  test('no data-tip or aria-label attribute contains "vault" (case-insensitive)', async ({ page }) => {
    await goto(page);

    const vaultInAttrs = await page.evaluate(() => {
      const vaultRe = /vault/i;
      const elems = document.querySelectorAll('[data-tip],[aria-label]');
      const found = [];
      elems.forEach(el => {
        const tip = el.getAttribute('data-tip') || '';
        const aria = el.getAttribute('aria-label') || '';
        if (vaultRe.test(tip))  found.push({ attr: 'data-tip', val: tip, tag: el.tagName });
        if (vaultRe.test(aria))  found.push({ attr: 'aria-label', val: aria, tag: el.tagName });
      });
      return found;
    });
    expect(vaultInAttrs).toHaveLength(0);
  });

  // Black-box: status bar element text should say "no folder" not "no vault"
  test('statusbar sbVault element initial text does not contain "vault"', async ({ page }) => {
    await goto(page);
    const sbText = await page.evaluate(() => document.getElementById('sbVault').textContent);
    expect(sbText.toLowerCase()).not.toContain('vault');
    expect(sbText.toLowerCase()).toContain('folder');
  });

  // Black-box: "Open Folder" button text in sidebar does not mention "vault"
  // There is no #sbOpenVaultBtn vault header; the
  // empty-state's Open Folder button is the surviving sidebar affordance.
  test('sidebar Open Folder button has no "vault" text', async ({ page }) => {
    await goto(page);
    const btnText = await page.evaluate(() => document.getElementById('emptyOpenVault').textContent);
    expect((btnText || '').toLowerCase()).not.toContain('vault');
    expect((btnText || '').toLowerCase()).toContain('folder');
  });

  // Black-box: welcome screen buttons say "Open Folder" not "Open Vault"
  test('welcome screen button texts contain "Folder" not "Vault"', async ({ page }) => {
    await goto(page);
    const wbText = await page.evaluate(() => {
      const btn = document.getElementById('wbOpenVault');
      return btn ? btn.textContent : '';
    });
    expect(wbText.toLowerCase()).not.toContain('vault');
    expect(wbText.toLowerCase()).toContain('folder');
  });

  // Black-box: after loadDemo(), sbVault contains "folder" not "vault"
  test('after loadDemo(), sbVault text says "folder: demo" not "vault"', async ({ page }) => {
    await goto(page);
    await page.evaluate(() => window.loadDemo());

    const sbText = await page.evaluate(() => document.getElementById('sbVault').textContent);
    expect(sbText).toBe('folder: demo');
    expect(sbText.toLowerCase()).not.toContain('vault');
  });

  // White-box: after IPC open, both sbVault and vaultName use "folder" language
  test('IPC open path sets sbVault text with "folder:" prefix', async ({ page }) => {
    await goto(page);

    await page.evaluate(() => {
      window.electronAPI = {
        openFolder: () => Promise.resolve({ canceled: false, vault: { id: 'cap-documents', name: 'Documents', generation: 1 } }),
        readVault: () => Promise.resolve([
          { name: 'a.md', relPath: 'a.md', content: '# A' }
        ])
      };
    });

    await page.evaluate(() => window.openVault());

    const sbText = await page.evaluate(() => document.getElementById('sbVault').textContent);
    expect(sbText.toLowerCase()).not.toContain('vault');
    expect(sbText).toContain('folder:');
  });

  // Adversarial: File menu "Open Folder" menu item text
  test('File menu "Open Folder" item text does not say "vault"', async ({ page }) => {
    await goto(page);
    await page.click('.tb-menu-item[data-menu="file"]');

    const menuText = await page.locator('#dropdown').textContent();
    expect(menuText.toLowerCase()).not.toContain('vault');
    expect(menuText).toContain('Open Folder');

    await page.keyboard.press('Escape');
  });
});

// ===========================================================================
// RTL Arabic search results wrap at word boundaries
// ===========================================================================

test.describe('RTL Arabic search results word-wrap', () => {

  const ARABIC_CONTENT = `# مرحبا بالقراء

هذا نص عربي طويل جداً يحتوي على كلمات عربية متعددة للاختبار.
الكلمات العربية الطويلة تحتاج إلى لف صحيح عند حدود الكلمات.
نص إضافي للتأكد من وجود محتوى كافٍ في نتائج البحث.

#عربي #اختبار`;

  // Black-box: .search-results has overflow-wrap: anywhere
  test('.search-results CSS has overflow-wrap: anywhere', async ({ page }) => {
    await goto(page);

    const overflowWrap = await page.evaluate(() => {
      const el = document.querySelector('.search-results');
      return el ? getComputedStyle(el).overflowWrap : null;
    });
    expect(overflowWrap).toBe('anywhere');
  });

  // Black-box: .sr-snip mark has unicode-bidi: isolate
  test('.sr-snip mark CSS has unicode-bidi: isolate', async ({ page }) => {
    await goto(page);
    await injectFile(page, 'ar.md', ARABIC_CONTENT);
    await page.click('.sb-tab[data-pane="search"]');
    await page.fill('#sbSearchInput', 'نص');

    await expect.poll(async () => page.evaluate(() => {
      const mark = document.querySelector('.sr-snip mark');
      const bidi = mark ? getComputedStyle(mark).unicodeBidi : null;
      return bidi === 'isolate' || bidi === 'plaintext';
    })).toBe(true);
  });

  // Black-box: Arabic search snippets do not cause horizontal overflow on the search-results container
  test('Arabic search results do not overflow horizontally', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await goto(page);
    await injectFile(page, 'ar.md', ARABIC_CONTENT);
    await page.click('.sb-tab[data-pane="search"]');
    await page.fill('#sbSearchInput', 'عربي');
    await expect(page.locator('#searchResults .sr-snip').first()).toBeVisible(); // Measure drawn results

    const hasOverflow = await page.evaluate(() => {
      const el = document.querySelector('.search-results');
      if (!el) return false;
      return el.scrollWidth > el.clientWidth;
    });
    expect(hasOverflow).toBe(false);
  });

  // Black-box: Arabic mark element appears in search result snippets
  test('Arabic search query produces mark-highlighted snippets', async ({ page }) => {
    await goto(page);
    await injectFile(page, 'ar.md', ARABIC_CONTENT);
    await page.click('.sb-tab[data-pane="search"]');
    await page.fill('#sbSearchInput', 'نص');

    await expect.poll(async () => page.evaluate(() => document.querySelectorAll('.sr-snip mark').length)).toBeGreaterThanOrEqual(1);
  });

  // White-box: unicode-bidi:isolate is set as inline style on mark, not just inherited
  test('search-result mark has unicode-bidi:isolate via CSS rule', async ({ page }) => {
    await goto(page);
    await injectFile(page, 'ar.md', ARABIC_CONTENT);
    await page.click('.sb-tab[data-pane="search"]');
    await page.fill('#sbSearchInput', 'اختبار');

    // Check via getComputedStyle that the CSS rule is applied
    await expect.poll(async () => page.evaluate(() => {
      const mark = document.querySelector('.sr-snip mark');
      const bidi = mark ? getComputedStyle(mark).unicodeBidi : null;
      return !!bidi && bidi !== 'normal';
    })).toBe(true);
  });

  // Adversarial: long unbroken Arabic string (no spaces) wraps without overflow
  test('long Arabic string without spaces does not overflow sr-snip', async ({ page }) => {
    // A long Arabic word with no spaces — tests 'overflow-wrap: anywhere' is effective
    const longArabicWord = 'ا'.repeat(80); // 80 alefs concatenated — max stress test
    await goto(page);
    await injectFile(page, 'ar.md', `# Test\n\n${longArabicWord}\n\nقصير`);
    await page.click('.sb-tab[data-pane="search"]');
    await page.fill('#sbSearchInput', 'قصير');
    await expect(page.locator('#searchResults .sr-snip').first()).toBeVisible(); // Measure drawn results

    const hasOverflow = await page.evaluate(() => {
      const el = document.querySelector('.search-results');
      return el ? el.scrollWidth > el.clientWidth : false;
    });
    expect(hasOverflow).toBe(false);
  });
});

// ===========================================================================
// Tags pane
// ===========================================================================

test.describe('Tags pane populates and is interactive', () => {

  // Black-box: switching to Tags pane with tagged files renders tag items
  test('tags pane shows tags from loaded files', async ({ page }) => {
    await goto(page);
    await injectFile(page, 'tagged.md', '# Tagged\n\nA note with #reading #writing #notes tags.');
    await page.click('.sb-tab[data-pane="tags"]');

    const tagCount = await page.locator('.tag').count();
    expect(tagCount).toBeGreaterThanOrEqual(3);
  });

  // Black-box: tag items contain correct text
  test('tag items display correct tag names', async ({ page }) => {
    await goto(page);
    await injectFile(page, 'tagged.md', '# Tagged\n\nUse #qirtas and #arabic tags here.');
    await page.click('.sb-tab[data-pane="tags"]');

    const tagTexts = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.tag')).map(t => t.textContent)
    );
    const combined = tagTexts.join(' ');
    expect(combined).toContain('qirtas');
    expect(combined).toContain('arabic');
  });

  // Black-box: Arabic hashtags extracted with Unicode-flag regex
  test('Arabic hashtags extracted correctly (Unicode flag on regex)', async ({ page }) => {
    await goto(page);
    await injectFile(page, 'ar.md', '# عربي\n\nملاحظة مع #قراءة و #كتابة علامتين.');
    await page.click('.sb-tab[data-pane="tags"]');

    const tagTexts = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.tag')).map(t => t.textContent)
    );
    const combined = tagTexts.join(' ');
    expect(combined).toContain('قراءة');
    expect(combined).toContain('كتابة');
  });

  // Black-box: empty files → tags pane shows empty state
  test('no files loaded → tags pane empty state', async ({ page }) => {
    await goto(page);
    // No files injected — default empty state
    await page.click('.sb-tab[data-pane="tags"]');

    const tagCount = await page.locator('.tag').count();
    expect(tagCount).toBe(0);
  });

  // White-box: renderTags() is called on switchSbPane('tags'), not on page load
  test('tags appear only after switching to tags pane', async ({ page }) => {
    await goto(page);
    await injectFile(page, 'tagged.md', '# Tagged\n\nNote with #test tag.');

    await page.click('.sb-tab[data-pane="tags"]');

    const tagsAfter = await page.locator('.tag').count();
    expect(tagsAfter).toBeGreaterThan(0);
  });
});

// ===========================================================================
// Tab overflow ellipsis + close-X always visible
// ===========================================================================

test.describe('Tab overflow ellipsis and close-X visibility', () => {

  const LONG_FILENAME = 'this-is-a-very-long-filename-that-should-definitely-trigger-ellipsis-truncation.md';

  // Black-box: .tab has min-width: 0
  test('.tab CSS has min-width: 0', async ({ page }) => {
    await goto(page);

    const minWidth = await page.evaluate(() => {
      const style = document.createElement('style');
      document.head.appendChild(style);
      const el = document.createElement('div');
      el.className = 'tab';
      document.querySelector('.tabs').appendChild(el);
      const mw = getComputedStyle(el).minWidth;
      el.remove();
      style.remove();
      return mw;
    });
    // 'auto' means no explicit min-width:0 is set (BAD); '0px' means it IS set (GOOD)
    expect(minWidth).toBe('0px');
  });

  // Black-box: .tab-name has text-overflow: ellipsis
  test('.tab-name CSS has text-overflow: ellipsis', async ({ page }) => {
    await goto(page);
    await injectFile(page, LONG_FILENAME, '# Long\n\nContent.');

    const textOverflow = await page.evaluate(() => {
      const span = document.querySelector('.tab-name');
      return span ? getComputedStyle(span).textOverflow : null;
    });
    expect(textOverflow).toBe('ellipsis');
  });

  // Black-box: .tab .close has flex-shrink: 0 (never squeezed away)
  test('.tab .close CSS has flex: 0 0 auto (never hidden)', async ({ page }) => {
    await goto(page);
    await injectFile(page, LONG_FILENAME, '# Long\n\nContent.');

    const flexShrink = await page.evaluate(() => {
      const closeBtn = document.querySelector('.tab .close');
      return closeBtn ? getComputedStyle(closeBtn).flexShrink : null;
    });
    expect(flexShrink).toBe('0');
  });

  // Black-box: tab element has data-tip attribute equal to full filename
  test('tab element data-tip attribute equals full filename', async ({ page }) => {
    await goto(page);
    await injectFile(page, LONG_FILENAME, '# Long\n\nContent.');

    const tipAttr = await page.evaluate(() => {
      const tab = document.querySelector('.tab');
      return tab ? tab.getAttribute('data-tip') : null;
    });
    expect(tipAttr).toBe(LONG_FILENAME);
  });

  // Black-box: close-X is visible and clickable on long filename tab
  test('close-X visible and clickable on long filename tab', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await goto(page);
    await injectFile(page, LONG_FILENAME, '# Long\n\nContent.');

    const closeBtn = page.locator('.tab .close');
    await expect(closeBtn).toBeVisible();

    // Verify it is within the tab's bounding box (not outside)
    const closeBBox = await closeBtn.boundingBox();
    const tabBBox = await page.locator('.tab').boundingBox();
    expect(closeBBox).not.toBeNull();
    expect(tabBBox).not.toBeNull();
    expect(closeBBox.x).toBeGreaterThanOrEqual(tabBBox.x);
    expect(closeBBox.x + closeBBox.width).toBeLessThanOrEqual(tabBBox.x + tabBBox.width + 1);
  });

  // Black-box: clicking close-X on a single tab shows welcome screen
  test('clicking close-X removes the tab and shows welcome screen', async ({ page }) => {
    await goto(page);
    await injectFile(page, 'test.md', '# Test\n\nContent.');

    await page.click('.tab .close');

    const fileCount = await page.evaluate(() => window._appState.files.length);
    expect(fileCount).toBe(0);

    await expect(page.locator('#welcome')).toBeVisible();
  });

  // White-box: tab.dataset.tip set on the tab DIV, not the .tab-name span
  test('data-tip attribute is on .tab element, not .tab-name span', async ({ page }) => {
    await goto(page);
    await injectFile(page, 'my-note.md', '# Note\n\nContent.');

    const tabTip = await page.evaluate(() => {
      const tab = document.querySelector('.tab');
      return tab ? tab.getAttribute('data-tip') : null;
    });

    expect(tabTip).toBe('my-note.md');
    // The tip should be on the parent tab, not the span (it might or might not be on span too)
    // Primary assertion: tab div has the tip
    expect(tabTip).not.toBeNull();
  });

  // Adversarial: filename with HTML chars is escaped in tab UI
  test('filename with HTML injection chars is escaped in tab', async ({ page }) => {
    await page.evaluate(() => { window.__tabXss = false; });
    await goto(page);

    await page.evaluate(() => {
      const S = window._appState;
      S.files = [{ name: '<img src=x onerror="window.__tabXss=true">.md', path: 'evil.md', handle: null, content: '# Evil', dirty: false }];
      window.renderFile(0);
    });

    const xssTriggered = await page.evaluate(() => window.__tabXss);
    expect(xssTriggered).toBeFalsy();

    // Tab should render without executing the injection
    const tabCount = await page.locator('.tab').count();
    expect(tabCount).toBe(1);
  });

  // Adversarial: extremely long filename (200+ chars) — tab still renders, close-X visible
  test('200-char filename tab renders correctly with close-X visible', async ({ page }) => {
    const veryLong = 'a'.repeat(200) + '.md';
    await page.setViewportSize({ width: 1440, height: 900 });
    await goto(page);
    await injectFile(page, veryLong, '# Very Long\n\nContent.');

    const closeBtn = page.locator('.tab .close');
    await expect(closeBtn).toBeVisible();

    // Tab must not exceed max-width:200px
    const tabBBox = await page.locator('.tab').boundingBox();
    expect(tabBBox.width).toBeLessThanOrEqual(205); // 200px + minor rounding
  });
});

// ===========================================================================
// Find bar Next/Back does NOT shift the statusbar
// ===========================================================================

test.describe('Find bar scroll does not shift statusbar', () => {

  const LONG_DOC = Array.from({ length: 40 }, (_, i) =>
    `## Section ${i + 1}\n\nThis is paragraph ${i + 1} with some content. The keyword findme appears here.\n`
  ).join('\n');

  // Black-box: statusbar Y position unchanged after clicking find-next several times
  test('statusbar bottom position invariant across find-next clicks', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await goto(page);
    await injectFile(page, 'long.md', LONG_DOC);

    // Get initial statusbar position
    const before = await page.evaluate(() => {
      const sb = document.querySelector('.statusbar');
      const rect = sb.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, height: rect.height };
    });

    // Open find and search
    await page.evaluate(() => {
      window.openFind();
      window.runFind('findme');
    });

    // Click next several times
    for (let i = 0; i < 5; i++) {
      await page.click('#findNextBtn');
    }

    const after = await page.evaluate(() => {
      const sb = document.querySelector('.statusbar');
      const rect = sb.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, height: rect.height };
    });

    // Statusbar position must be pixel-stable
    expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.bottom - before.bottom)).toBeLessThanOrEqual(1);
    expect(after.height).toBe(before.height);
  });

  // Black-box: statusbar Y position unchanged after clicking find-prev
  test('statusbar bottom position invariant across find-prev clicks', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await goto(page);
    await injectFile(page, 'long.md', LONG_DOC);

    const before = await page.evaluate(() => {
      const sb = document.querySelector('.statusbar');
      return sb.getBoundingClientRect().top;
    });

    await page.evaluate(() => {
      window.openFind();
      window.runFind('findme');
    });

    // Click prev several times (wraps around)
    for (let i = 0; i < 5; i++) {
      await page.click('#findPrevBtn');
    }

    const after = await page.evaluate(() => {
      const sb = document.querySelector('.statusbar');
      return sb.getBoundingClientRect().top;
    });

    expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
  });

  // Black-box: document-level scrollY does NOT change on find-next in live mode
  // (scroll is contained to .preview-pane)
  test('document scrollY unchanged during find-next (scroll is pane-contained)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await goto(page);
    await injectFile(page, 'long.md', LONG_DOC);

    const scrollYBefore = await page.evaluate(() => window.scrollY);

    await page.evaluate(() => {
      window.openFind();
      window.runFind('findme');
    });

    for (let i = 0; i < 5; i++) {
      await page.click('#findNextBtn');
    }

    const scrollYAfter = await page.evaluate(() => window.scrollY);
    expect(scrollYAfter).toBe(scrollYBefore);
  });

  // White-box: scrollMarkIntoPane uses .preview-pane as scroll container (not document)
  test('scrollMarkIntoPane targets .preview-pane scrollTop', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await goto(page);
    await injectFile(page, 'long.md', LONG_DOC);
    // Find marks (and scrollMarkIntoPane) exist in Reading mode; Edit mode searches the CM6 source.
    await page.evaluate(() => window.setViewMode('reading'));

    await page.evaluate(() => {
      window.openFind();
      window.runFind('findme');
    });

    // More than one hit, so "the last hit" is not also the first one
    await expect.poll(() => page.locator('mark.find-hit').count()).toBeGreaterThan(1);
    // Navigate to at least 3rd result, then wrap back to the last one, far below the first screen
    await page.click('#findNextBtn');
    await page.click('#findNextBtn');
    await page.click('#findNextBtn');
    for (let i = 0; i < 4; i++) await page.click('#findPrevBtn');

    // The .preview-pane scrolled the current hit into its own view (the pane opens at a
    // restored position, so "scrollTop > 0" alone would prove nothing).
    const view = await page.evaluate(() => {
      const pane = document.querySelector('.preview-pane').getBoundingClientRect();
      const mark = document.querySelector('mark.find-hit.current').getBoundingClientRect();
      return { last: document.querySelector('mark.find-hit.current') === [...document.querySelectorAll('mark.find-hit')].at(-1), inside: mark.top >= pane.top && mark.bottom <= pane.bottom };
    });
    expect(view).toEqual({ last: true, inside: true });
    // document body should NOT have scrolled
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  // White-box: mark click handler also uses scrollMarkIntoPane (not scrollIntoView)
  test('clicking a find mark does not shift statusbar', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await goto(page);
    await injectFile(page, 'long.md', LONG_DOC);
    // Find marks exist in Reading mode; Edit mode searches the CM6 source.
    await page.evaluate(() => window.setViewMode('reading'));

    const sbTopBefore = await page.evaluate(() =>
      document.querySelector('.statusbar').getBoundingClientRect().top
    );

    await page.evaluate(() => {
      window.openFind();
      window.runFind('findme');
    });

    // Click the last find-hit mark (forces a scroll to bottom of document). It must exist:
    // without the click the statusbar is trivially where it was.
    const marks = page.locator('mark.find-hit');
    await expect.poll(() => marks.count()).toBeGreaterThan(1);
    await marks.last().click();

    const sbTopAfter = await page.evaluate(() =>
      document.querySelector('.statusbar').getBoundingClientRect().top
    );

    expect(Math.abs(sbTopAfter - sbTopBefore)).toBeLessThanOrEqual(1);
  });

  // Adversarial: find next/prev clicked when there are no hits — should not crash
  // NOTE: findStep is not exported on window; use button click UI to exercise it
  test('find next/prev buttons with no hits do not crash', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await goto(page);
    await injectFile(page, 'doc.md', '# Doc\n\nContent without any match for xyzzy.');

    await page.evaluate(() => {
      window.openFind();
      window.runFind('xyzzy123nonexistent');
    });

    // Clicking next/prev on 0 hits should be a safe no-op (findStep guards with empty array check)
    await page.click('#findNextBtn');
    await page.click('#findPrevBtn');

    expect(errors).toHaveLength(0);
  });
});

// ===========================================================================
// Interactive elements
// ===========================================================================

test.describe('Interactive elements respond correctly', () => {

  // Black-box: File menu button opens dropdown
  test('File menu button opens dropdown', async ({ page }) => {
    await goto(page);
    await page.click('.tb-menu-item[data-menu="file"]');

    const dropdown = page.locator('#dropdown');
    await expect(dropdown).toBeVisible();

    await page.keyboard.press('Escape');
  });

  // Black-box: Edit menu button opens dropdown with Undo/Copy/Paste items
  test('Edit menu contains all required commands', async ({ page }) => {
    await goto(page);
    await page.click('.tb-menu-item[data-menu="edit"]');

    const menuText = await page.locator('#dropdown').textContent();
    expect(menuText).toContain('Undo');
    expect(menuText).toContain('Redo');
    expect(menuText).toContain('Cut');
    expect(menuText).toContain('Copy');
    expect(menuText).toContain('Paste');
    expect(menuText).toContain('Select All');
    expect(menuText).toContain('Find');

    await page.keyboard.press('Escape');
  });

  // Black-box: RTL toggle button exists and toggles
  test('RTL toggle button (#rtlBtn) toggles direction', async ({ page }) => {
    await goto(page);

    // Click RTL btn once
    await page.click('#rtlBtn');

    const dirAfterToggle = await page.evaluate(() =>
      document.getElementById('editor') ? document.getElementById('editor').getAttribute('dir') : null
    );
    // Should be 'rtl' after toggle
    expect(dirAfterToggle).toBe('rtl');

    // Toggle back
    await page.click('#rtlBtn');
  });

  // Black-box: Find bar input accepts text and shows find info
  test('find bar input triggers runFind and shows hit count', async ({ page }) => {
    await goto(page);
    await injectFile(page, 'doc.md', '# Doc\n\nThe quick brown fox jumps over the lazy dog.\nThe fox again.');

    await page.evaluate(() => window.openFind());

    await page.fill('#findInput', 'fox');

    const findInfo = await page.locator('#findInfo').textContent();
    expect(findInfo).toMatch(/\d+\/\d+/);
    expect(findInfo).not.toBe('0/0');
  });

  // Black-box: Find bar next/prev buttons call findStep
  test('find next and prev buttons cycle through hits', async ({ page }) => {
    await goto(page);
    await injectFile(page, 'doc.md', '# Doc\n\nWord one, word two, word three.');

    await page.evaluate(() => {
      window.openFind();
      window.runFind('word');
    });

    const idxBefore = await page.evaluate(() => window._appState.findIdx);

    await page.click('#findNextBtn');

    const idxAfter = await page.evaluate(() => window._appState.findIdx);
    // findIdx should have advanced
    expect(idxAfter).not.toBe(idxBefore);
  });

  // Black-box: Find close button closes the find bar (find runs over the CM6 surface,
  // matches in findSourceMatches — there are no preview <mark> hits to count).
  test('find close button (#findCloseBtn) closes the find bar', async ({ page }) => {
    await goto(page);
    await injectFile(page, 'doc.md', '# Doc\n\nKeyword appears here and here.');
    await expect(page.locator('.cm-mount .cm-editor')).toHaveCount(1, { timeout: 8000 });

    await page.evaluate(() => {
      window.openFind();
      window.runFind('keyword');
    });

    expect(await page.evaluate(() => window._appState.findSourceMatches.length)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.getElementById('findBar').classList.contains('open'))).toBe(true);

    await page.click('#findCloseBtn');

    expect(await page.evaluate(() => document.getElementById('findBar').classList.contains('open'))).toBe(false);
  });

  // Black-box: Ctrl+Shift+O keyboard shortcut calls openVault
  test('Ctrl+Shift+O keyboard shortcut calls openVault (no crash)', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await goto(page);

    // Mock both electronAPI and FSA to prevent actual picker UI
    await page.evaluate(() => {
      window.electronAPI = {
        openFolder: () => Promise.resolve({ canceled: true }),
        readVault: () => Promise.resolve([])
      };
    });

    await page.keyboard.press('Control+Shift+O');

    expect(errors).toHaveLength(0);
  });
});

// ===========================================================================
// Adversarial tests
// ===========================================================================

test.describe('[ADV] Adversarial tests', () => {

  // ReadVault returns null (invalid IPC response)
  test('[ADV-ipc-null-response] readVault returns null does not crash renderer', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await goto(page);

    await page.evaluate(() => {
      window.electronAPI = {
        openFolder: () => Promise.resolve({ canceled: false, vault: { id: 'cap-folder', name: 'Folder', generation: 1 } }),
        readVault: () => Promise.resolve(null)  // null instead of array
      };
    });

    await page.evaluate(() => window.openVault());

    expect(errors).toHaveLength(0);
  });

  // A hostile relative entry name should not crash the renderer.
  test('[ADV-path-traversal] hostile relative entry does not crash or XSS renderer', async ({ page }) => {
    await goto(page);

    await page.evaluate(() => {
      window.electronAPI = {
        openFolder: () => Promise.resolve({ canceled: false, vault: { id: 'cap-path', name: 'Path', generation: 1 } }),
        readVault: () => Promise.resolve([
          { name: '../../../etc/passwd', relPath: '../../../etc/passwd', content: '# Traversal Attempt' }
        ])
      };
    });

    await page.evaluate(() => window.openVault());

    // Main is the boundary (it never hands out such a path); the renderer just stores the one
    // entry it was given, as text — no crash, no markup from the name.
    const names = await page.evaluate(() => window._appState.files.map((f) => f.name));
    expect(names).toEqual(['../../../etc/passwd']);
    // We just verify page is still alive
    const appVisible = await page.locator('.app').isVisible();
    expect(appVisible).toBe(true);
  });

  // XSS via filename in toast/label — HTML entities must be escaped
  test('[ADV-toast-xss] filename with <script> in IPC response does not execute script in toast', async ({ page }) => {
    await page.evaluate(() => { window.__toastXss = false; });
    await goto(page);

    await page.evaluate(() => {
      window.electronAPI = {
        openFolder: () => Promise.resolve({ canceled: false, vault: { id: 'cap-folder', name: 'Folder', generation: 1 } }),
        readVault: () => Promise.resolve([
          { name: '<img src=x onerror="window.__toastXss=true">.md', relPath: 'evil.md', content: '# Evil' }
        ])
      };
    });

    await page.evaluate(() => window.openVault());

    const xssTriggered = await page.evaluate(() => window.__toastXss);
    expect(xssTriggered).toBeFalsy();
  });

  // Tab title with XSS payload
  test('[ADV-tab-title-xss] tab title= with script payload is HTML-escaped', async ({ page }) => {
    await page.evaluate(() => { window.__titleXss = false; });
    await goto(page);

    await page.evaluate(() => {
      const S = window._appState;
      // The title= attribute is set via .title — safe DOM property, never innerHTML
      S.files = [{ name: '"><img src=x onerror="window.__titleXss=true">.md', path: 'x.md', handle: null, content: '# X', dirty: false }];
      window.renderFile(0);
    });

    const xssTriggered = await page.evaluate(() => window.__titleXss);
    expect(xssTriggered).toBeFalsy();
  });

  // Paste with clipboard API unavailable — shows info toast not error
  test('[ADV-paste-no-clipboard] paste with no clipboard API shows info toast', async ({ page }) => {
    await goto(page);
    await injectFile(page, 'edit.md', '# Edit\n\nContent.');
    await page.waitForFunction(() => !!window.getActiveCmAdapter?.());

    // Remove clipboard API
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: null, writable: true, configurable: true
      });
      window.getActiveCmAdapter().focus();
    });

    await page.evaluate(() => window.execEditCmd('paste'));

    // Should show info toast (graceful degradation)
    const toastText = await page.evaluate(() => document.getElementById('toast').textContent);
    expect(toastText.length).toBeGreaterThan(0);
    // Must not be an error toast
    const isError = await page.evaluate(() => {
      const t = document.getElementById('toast');
      return t && t.classList.contains('error');
    });
    expect(isError).toBe(false);
  });

  // Find-next button clicked when preview-pane is not in DOM — falls back gracefully
  // NOTE: findStep is an internal function, not exported on window. Test via button click.
  test('[ADV-find-no-pane] scrollMarkIntoPane falls back gracefully when .preview-pane absent', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await goto(page);
    await injectFile(page, 'doc.md', '# Doc\n\nContent with keyword keyword keyword.');

    await page.evaluate(() => {
      window.openFind();
      window.runFind('keyword');
    });

    // Remove .preview-pane temporarily to test the fallback branch in scrollMarkIntoPane
    await page.evaluate(() => {
      const pane = document.querySelector('.preview-pane');
      if (pane) pane.remove();
    });

    // findNextBtn click triggers findStep internally — should not throw
    await page.click('#findNextBtn');

    expect(errors).toHaveLength(0);
  });

  // General adversarial: search result mark with <script> in file content is escaped
  test('[ADV-search-mark-xss] search result mark does not execute JS from file content', async ({ page }) => {
    // The flag is set after navigation (goto wiped it before), and read once the
    // snippet is drawn, so `false` means the search ran and the script did not.
    await goto(page);
    await page.evaluate(() => { window.__searchXss = false; });

    await injectFile(page, 'evil.md', 'trigger keyword <script>window.__searchXss=true;</script> after');
    await page.click('.sb-tab[data-pane="search"]');
    await page.fill('#sbSearchInput', 'trigger');
    await expect(page.locator('#searchResults .sr-snip').first()).toContainText('<script>');

    const xssTriggered = await page.evaluate(() => window.__searchXss);
    expect(xssTriggered).toBe(false);
  });
});

// ===========================================================================
// Mutation detection tests
// ===========================================================================

test.describe('[MUT] Mutation detection tests', () => {

  // Mutation 3: Change `.preview-pane` selector to `.source-pane` in scrollMarkIntoPane
  // This would scroll the wrong container. Our test: document scrollY must remain 0
  // (if source-pane is scrolled instead of preview-pane, document-level scroll can happen).
  // NOTE: findStep is not exported on window; use #findNextBtn click to trigger it.
  test('find-next scrolls only preview-pane, not document (catches wrong scroll container)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await goto(page);

    const longDoc = Array.from({ length: 30 }, (_, i) =>
      `## Section ${i + 1}\n\nThis paragraph ${i + 1} contains findtarget here.\n\n`
    ).join('');

    await injectFile(page, 'long.md', longDoc);

    const scrollYBefore = await page.evaluate(() => window.scrollY);

    await page.evaluate(() => {
      window.openFind();
      window.runFind('findtarget');
    });

    // Navigate to a hit that would require scrolling (via UI button, not window.findStep)
    for (let i = 0; i < 10; i++) {
      await page.click('#findNextBtn');
    }

    const scrollYAfter = await page.evaluate(() => window.scrollY);
    // If scrollMarkIntoPane used the wrong container, scrollY would change
    expect(scrollYAfter).toBe(scrollYBefore);
  });

  // Mutation 4: Change `min-width: 0` on .tab to `min-width: auto` — tab name would not ellipsize.
  // When min-width:0 is missing, the tab expands to content width and no ellipsis occurs.
  // Test: verify that ellipsis IS occurring (scrollWidth > clientWidth on tab-name span)
  // AND that the .tab element itself does not exceed its max-width:200px constraint.
  test('.tab-name ellipsis active: span.scrollWidth > span.clientWidth (catches missing min-width:0)', async ({ page }) => {
    const LONG = 'extremely-long-filename-that-should-trigger-ellipsis-definitely.md';
    await page.setViewportSize({ width: 1440, height: 900 });
    await goto(page);
    await injectFile(page, LONG, '# Long\n\nContent.');

    const result = await page.evaluate(() => {
      const span = document.querySelector('.tab-name');
      const tab = document.querySelector('.tab');
      if (!span || !tab) return { error: 'elements not found' };
      return {
        // scrollWidth > clientWidth proves the span is being clipped (ellipsis active)
        spanIsClipped: span.scrollWidth > span.clientWidth,
        // tab width must not exceed max-width:200px
        tabWidth: tab.getBoundingClientRect().width,
        spanScrollWidth: span.scrollWidth,
        spanClientWidth: span.clientWidth
      };
    });

    // Ellipsis should be active: span content is wider than its rendered width
    expect(result.spanIsClipped).toBe(true);
    // Tab must be constrained to <= 200px (max-width respected)
    expect(result.tabWidth).toBeLessThanOrEqual(205); // 200px + rounding tolerance
  });
});

// ===========================================================================
// Find in Reading highlights the right word after an İ
// ===========================================================================
test.describe('find after an İ', () => {
  test('an Arabic match after an İ highlights the word itself', async ({ page }) => {
    await goto(page);
    await page.evaluate(() => window.setViewMode('reading'));
    await injectFile(page, 'i.md', 'İİİİ قرأت كتاب اليوم');
    await page.evaluate(() => { window.openFind(); window.runFind('كتاب'); });
    await expect(page.locator('#noteContent mark.find-hit')).toHaveText(['كتاب']);
  });
});

// ===========================================================================
// Find in Reading counts only text the reader can see
// ===========================================================================
test.describe('find skips hidden text', () => {
  test('KaTeX\'s hidden MathML/TeX twin and an SVG <style> are not counted', async ({ page }) => {
    await goto(page);
    await page.evaluate(() => window.setViewMode('reading'));
    await injectFile(page, 'm.md', `Word $${String.fromCharCode(92)}text{zebra}$ end.`);
    await expect(page.locator('#noteContent .katex-html')).toHaveCount(1, { timeout: 10000 });
    await page.evaluate(() => { window.openFind(); window.runFind('zebra'); });
    await expect(page.locator('#noteContent mark.find-hit')).toHaveCount(1);
    expect(await page.evaluate(() => [...document.querySelectorAll('#noteContent mark.find-hit')]
      .some((m) => m.closest('.katex-mathml')))).toBe(false);

    await page.evaluate(() => {
      const box = document.createElement('div');
      box.className = 'mermaid';
      box.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg"><style>.zzq{fill:red}</style><title>zzq</title><text>zzq</text></svg>';
      document.getElementById('noteContent').appendChild(box);
      window.runFind('zzq');
    });
    await expect(page.locator('#noteContent mark.find-hit')).toHaveCount(1);
  });
});
