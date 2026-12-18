// @ts-check
/**
 * mermaid.spec.js — Mermaid diagrams: lazy-loaded vendored engine, SVG
 * sanitized, dir=ltr, per-block error→code fallback.
 */
const { test, expect } = require('@playwright/test');
const path = require('path');
const fs = require('fs');

const INDEX_PATH = path.resolve(__dirname, '../../src/renderer/index.html');
const INDEX_URL = `file:///${INDEX_PATH.replace(/\\/g, '/')}`;
const DOC = fs.readFileSync(path.resolve(__dirname, '../fixtures/mermaid.md'), 'utf8');

async function inject(page, content) {
  return page.evaluate((md) => {
    window._appState.files = [{ name: 'd.md', path: 'd.md', handle: null, content: md, dirty: false }];
    window.renderFile(0);
    // Reveal the rendered preview (export render path) hidden behind `cm-single`.
    document.getElementById('editorArea').classList.remove('cm-single', 'welcome');
  }, content);
}

test.describe('Mermaid diagrams', () => {
  test('mermaid is lazy: not loaded until a diagram is rendered', async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => typeof window.mermaid)).toBe('undefined'); // not loaded on the welcome screen
    await inject(page, DOC);
    await expect.poll(() => page.evaluate(() => typeof window.mermaid), { timeout: 15000 }).toBe('object');
  });

  test('a valid block renders an inline SVG (dir=ltr, no foreignObject); invalid → code fallback', async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForLoadState('networkidle');
    await inject(page, DOC);
    // valid diagram becomes an SVG (lazy load + async render)
    await expect(page.locator('#noteContent .mermaid svg')).toHaveCount(1, { timeout: 15000 });
    await expect(page.locator('#noteContent .mermaid')).toHaveAttribute('dir', 'ltr');
    expect(await page.locator('#noteContent .mermaid foreignObject').count()).toBe(0); // sanitizer-safe SVG text
    expect(await page.locator('#noteContent .mermaid script').count()).toBe(0);
    // invalid diagram keeps its code block as a fallback
    await expect(page.locator('#noteContent pre[data-mermaid-error]')).toHaveCount(1, { timeout: 15000 });
  });

  // The Trusted Types default policy drops <style>. The diagram's own theme <style> must still
  // reach the page, or every shape is filled black and its label is unreadable.
  test('a diagram keeps its theme styles: shapes are not filled black', async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForLoadState('networkidle');
    await inject(page, DOC);
    await expect(page.locator('#noteContent .mermaid svg')).toHaveCount(1, { timeout: 15000 });
    expect(await page.locator('#noteContent .mermaid svg style').count()).toBeGreaterThan(0);
    const fill = await page.locator('#noteContent .mermaid svg .node rect').first()
      .evaluate((el) => getComputedStyle(el).fill);
    expect(fill).not.toBe('rgb(0, 0, 0)');
  });

  // Mermaid places a shape and measures it in the same task. With animations off in the system,
  // a transition on every element left the shape unmoved at that moment, and the diagram was cut off.
  test('with reduced motion a flowchart is still drawn whole inside its box', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(INDEX_URL);
    await page.waitForLoadState('networkidle');
    const fence = '```';
    await inject(page, `${fence}mermaid\nflowchart TD\n  A[Open the file] --> B{A diagram?}\n  B --> C[Draw the diagram]\n  B --> D[Show the text]\n${fence}\n`);
    await expect(page.locator('#noteContent .mermaid svg')).toHaveCount(1, { timeout: 15000 });
    const outside = await page.evaluate(() => {
      const box = document.querySelector('#noteContent .mermaid svg').getBoundingClientRect();
      return [...document.querySelectorAll('#noteContent .mermaid svg .node')]
        .filter((node) => {
          const r = node.getBoundingClientRect();
          return r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1;
        })
        .map((node) => node.textContent);
    });
    expect(outside).toEqual([]);
  });

  // Mermaid turns its entities back into characters after scoping its CSS, so a themeCSS string
  // could end early and style the whole window.
  test('themeCSS cannot style the app; the diagram keeps its own rules and animation', async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForLoadState('networkidle');
    const fence = '```';
    const attack = '.a{content:"ﬂ°°34¶ß}body{display:none!important}.x{content:ﬂ°°34¶ß"}';
    await inject(page, `${fence}mermaid\n---\nconfig:\n  themeCSS: '${attack}'\n---\nflowchart LR\n  A e1@--> B\n  classDef animate stroke-dasharray: 9\\,5,stroke-dashoffset: 900,animation: dash 25s linear infinite;\n  class e1 animate\n${fence}\n`);
    await expect(page.locator('#noteContent .mermaid svg')).toHaveCount(1, { timeout: 15000 });
    expect(await page.evaluate(() => getComputedStyle(document.body).display)).not.toBe('none');
    const seen = await page.evaluate(() => {
      const svg = document.querySelector('#noteContent .mermaid svg');
      const rules = [...svg.querySelector('style').sheet.cssRules];
      return {
        id: svg.id,
        outside: rules.filter((r) => r.selectorText && !r.selectorText.startsWith(`#${svg.id}`)).map((r) => r.cssText),
        keyframes: rules.filter((r) => r.constructor.name === 'CSSKeyframesRule').map((r) => r.name),
        animations: [...svg.querySelectorAll('path')].map((p) => getComputedStyle(p).animationName).filter((n) => n !== 'none'),
        fill: getComputedStyle(svg.querySelector('.node rect')).fill,
      };
    });
    expect(seen.outside).toEqual([]);
    expect(seen.fill).not.toBe('rgb(0, 0, 0)');
    expect(seen.animations).toContain(`${seen.id}-dash`);
    expect(seen.keyframes).toContain(`${seen.id}-dash`);
  });

  // For diagrams: a swimlane layout keeps a subgraph's name as its raw id, so a note
  // could put an element called "findBar" before the app's own one in the document.
  test('a diagram cannot take the id of an app element (swimlane subgraph named findBar)', async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForLoadState('networkidle');
    const fence = '```';
    const swimlane = `${fence}mermaid\n---\nconfig:\n  layout: swimlane\n---\nflowchart LR\n  subgraph findBar\n    A-->B\n  end\n  subgraph toast\n    C-->D\n  end\n${fence}\n`;
    const directive = `${fence}mermaid\n%%{init: {"layout": "swimlane"}}%%\nflowchart LR\n  subgraph dlgSaveBtn\n    E-->F\n  end\n${fence}\n`;
    await inject(page, `# Lanes\n\n${swimlane}\n${directive}`);
    await expect(page.locator('#noteContent .mermaid svg')).toHaveCount(2, { timeout: 15000 });
    const hijacked = await page.evaluate(() => ['findBar', 'toast', 'dlgSaveBtn']
      .filter((id) => document.getElementById(id)?.closest('.mermaid')));
    expect(hijacked).toEqual([]);
    expect(await page.locator('.mermaid [id="findBar"], .mermaid [id="toast"], .mermaid [id="dlgSaveBtn"]').count()).toBe(0); // reading view and live preview
  });

  // Mermaid drew its "Syntax error in text" graphic into a temporary node in <body>
  // and threw without removing it, so a failed diagram left that graphic under the window.
  test('an invalid diagram leaves no Mermaid error graphic or temporary node in the page', async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForLoadState('networkidle');
    await inject(page, DOC);
    await expect(page.locator('#noteContent pre[data-mermaid-error]')).toHaveCount(1, { timeout: 15000 });
    await expect(page.locator('#noteContent .mermaid-error')).toHaveCount(1); // our own message still shows
    await expect(page.locator('#noteContent .mermaid svg')).toHaveCount(1); // the valid diagram is unaffected
    expect(await page.locator('[id^="dmmd-"], [id^="dcmmmd-"]').count()).toBe(0);
    expect(await page.evaluate(() => [...document.querySelectorAll('svg text')]
      .filter((t) => /Syntax error/.test(t.textContent || '') && !t.closest('#noteContent')).length)).toBe(0);
  });

  // Mermaid draws lines and labels in #333 for a light page (the pinned 'default' theme).
  // On the Ink and Oasis paper that is 1.45:1, so the diagram sits on a light card.
  test('in Ink and Oasis a diagram sits on a ground where #333 lines and labels are readable', async ({ page }) => {
    const groundBehindDiagram = () => page.evaluate(() => {
      const channel = (/** @type {number} */ v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      const lum = (/** @type {number[]} */ [r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      /** @type {Element | null} */
      let el = document.querySelector('#noteContent .mermaid svg');
      /** @type {number[] | null} */
      let rgb = null;
      for (; el; el = el.parentElement) {
        const parts = (getComputedStyle(el).backgroundColor.match(/[\d.]+/g) || []).map(Number);
        if (parts.length === 3 || (parts.length === 4 && parts[3] > 0.99)) { rgb = parts.slice(0, 3); break; }
      }
      if (!rgb) return { contrast: 0, card: 'no opaque ground found' }; // never pass by assuming white
      const a = lum(rgb), b = lum([0x33, 0x33, 0x33]);
      return { contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), card: getComputedStyle(document.querySelector('#noteContent .mermaid')).backgroundColor };
    });
    for (const theme of ['ink', 'oasis']) {
      await page.goto(INDEX_URL);
      await page.waitForLoadState('networkidle');
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      await inject(page, DOC);
      await expect(page.locator('#noteContent .mermaid svg')).toHaveCount(1, { timeout: 15000 });
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const ground = await groundBehindDiagram();
      expect(ground.card, theme).toBe('rgb(252, 252, 251)'); // --diagram-paper
      expect(ground.contrast, theme).toBeGreaterThanOrEqual(4.5);
    }
    // Paper keeps the page as the diagram's ground: no card.
    await page.goto(INDEX_URL);
    await page.waitForLoadState('networkidle');
    await inject(page, DOC);
    await expect(page.locator('#noteContent .mermaid svg')).toHaveCount(1, { timeout: 15000 });
    expect((await groundBehindDiagram()).card).toBe('rgba(0, 0, 0, 0)');
  });

  test('a hostile diagram SVG is sanitized end-to-end: script/foreignObject/handlers stripped', async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.waitForLoadState('networkidle');
    // Stub the (lazy) engine so it emits a HOSTILE SVG; renderMermaid must run it
    // through the real sanitizeSvg (browser DOMPurify) before insertion.
    await page.evaluate(() => {
      window.mermaid = {
        initialize() {},
        render: async () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>window.__mmd_xss=1<\/script><foreignObject><img src=x onerror="window.__mmd_xss=1"></foreignObject><text>safe label</text></svg>' }),
      };
    });
    await inject(page, '```mermaid\ngraph TD; A-->B\n```\n');
    await expect(page.locator('#noteContent .mermaid svg')).toHaveCount(1, { timeout: 5000 });
    expect(await page.locator('#noteContent .mermaid script').count()).toBe(0);
    expect(await page.locator('#noteContent .mermaid foreignObject').count()).toBe(0);
    expect(await page.locator('#noteContent .mermaid img').count()).toBe(0);
    expect(await page.evaluate(() => window.__mmd_xss)).toBeUndefined();
    expect(await page.locator('#noteContent .mermaid text').textContent()).toBe('safe label'); // benign content kept
  });

  test('[Visual] diagram renders at 1440x900 @visual', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(INDEX_URL);
    await page.waitForLoadState('networkidle');
    await inject(page, DOC);
    await expect(page.locator('#noteContent .mermaid svg')).toHaveCount(1, { timeout: 15000 });
    await expect(page).toHaveScreenshot('mermaid-1440x900.png', { maxDiffPixels: 8000, threshold: 0.2 });
  });
});
