/**
 * @vitest-environment jsdom
 *
 * mermaid.test.js — Mermaid diagram DOM helper. jsdom-tested with an injected
 * fake mermaid + sanitize (the real mermaid/SVG-sanitize are exercised by the e2e).
 */
import { describe, test, expect, vi } from 'vitest';
import { renderMermaid } from '../../src/renderer/markdown/mermaid.js';

const fakeMermaid = { render: async (id, src) => ({ svg: `<svg data-id="${id}"><text>${src}</text></svg>` }) };
function frag(html) { const d = document.createElement('div'); d.innerHTML = html; return d; }

describe('renderMermaid', () => {
  test('replaces a ```mermaid block with a dir="ltr" .mermaid diagram (sanitized SVG)', async () => {
    const root = frag('<pre><code class="language-mermaid">graph TD; A--&gt;B</code></pre>');
    await renderMermaid(root, { mermaid: fakeMermaid });
    expect(root.querySelector('pre')).toBeNull();
    const div = root.querySelector('.mermaid');
    expect(div.getAttribute('dir')).toBe('ltr');
    expect(div.querySelector('svg')).not.toBeNull();
    expect(div.textContent).toContain('graph TD');
  });

  test('SVG goes through the injected sanitize (no raw untrusted innerHTML)', async () => {
    const root = frag('<pre><code class="language-mermaid">graph TD; A--&gt;B</code></pre>');
    const seen = [];
    await renderMermaid(root, { mermaid: fakeMermaid, sanitize: (s) => { seen.push(s); return s.replace('<text>', '<text data-clean="1">'); } });
    expect(seen.length).toBe(1);
    expect(root.querySelector('.mermaid text').getAttribute('data-clean')).toBe('1');
  });

  test('an id the diagram did not prefix gets the render id, and its references inside the diagram follow', async () => {
    const lanes = {
      render: async (id) => ({
        svg: `<svg id="${id}" aria-labelledby="chart-title-${id} ${id}-own">`
          + `<title id="chart-title-${id}">t</title><g id="${id}-own"></g>`
          + '<g class="cluster swimlane" id="findBar"><rect clip-path="url(#findBar)"></rect></g>'
          + '<a href="#findBar"><text>x</text></a></svg>',
      }),
    };
    const root = frag('<pre><code class="language-mermaid">flowchart LR</code></pre>');
    await renderMermaid(root, { mermaid: lanes, idPrefix: 'mmd-7' });
    const svg = root.querySelector('.mermaid svg');
    expect(svg.id).toBe('mmd-7-0');
    expect(root.querySelector('[id="findBar"]')).toBeNull();
    expect(root.querySelector('g.swimlane').id).toBe('mmd-7-0-findBar');
    expect(root.querySelector('rect').getAttribute('clip-path')).toBe('url(#mmd-7-0-findBar)');
    expect(root.querySelector('a').getAttribute('href')).toBe('#mmd-7-0-findBar');
    expect(root.querySelector('g#mmd-7-0-own')).not.toBeNull(); // Mermaid's own ids are kept
    expect(root.querySelector('title').id).toBe('mmd-7-0-chart-title-mmd-7-0');
    expect(svg.getAttribute('aria-labelledby')).toBe('mmd-7-0-chart-title-mmd-7-0 mmd-7-0-own');
  });

  test('a render error keeps the code block as a fallback (per-block)', async () => {
    const boom = { render: async () => { throw new Error('parse error'); } };
    const root = frag('<pre><code class="language-mermaid">not a diagram</code></pre>');
    await renderMermaid(root, { mermaid: boom });
    expect(root.querySelector('.mermaid')).toBeNull();
    const pre = root.querySelector('pre');
    expect(pre).not.toBeNull();
    expect(pre.getAttribute('data-mermaid-error')).toBe('1');
  });

  test('non-mermaid code blocks are untouched', async () => {
    const root = frag('<pre><code class="language-js">const x = 1;</code></pre>');
    await renderMermaid(root, { mermaid: fakeMermaid });
    expect(root.querySelector('pre')).not.toBeNull();
    expect(root.querySelector('.mermaid')).toBeNull();
  });

  test('idempotent: each block is rendered at most once across passes (proves the done-guard)', async () => {
    const spy = { n: 0, render: async (id, src) => { spy.n++; return { svg: `<svg>${src}</svg>` }; } };
    const root = frag('<pre><code class="language-mermaid">graph TD; A--&gt;B</code></pre>');
    await renderMermaid(root, { mermaid: spy });
    await renderMermaid(root, { mermaid: spy });
    expect(spy.n).toBe(1); // NOT re-rendered — gated by data-mermaidDone, not just <pre> removal
    expect(root.querySelectorAll('.mermaid').length).toBe(1);
  });

  test('a block that errored is NOT retried on a later pass (the <pre> survives but is guarded)', async () => {
    const spy = { n: 0, render: async () => { spy.n++; throw new Error('bad'); } };
    const root = frag('<pre><code class="language-mermaid">bad diagram</code></pre>');
    await renderMermaid(root, { mermaid: spy });
    await renderMermaid(root, { mermaid: spy });
    expect(spy.n).toBe(1); // the done-guard prevents a second attempt on the still-present <pre>
    expect(root.querySelector('pre[data-mermaid-error]')).not.toBeNull();
  });

  test('null root / missing mermaid → safe no-op', async () => {
    await expect(renderMermaid(null, { mermaid: fakeMermaid })).resolves.toBeNull();
    const root = frag('<pre><code class="language-mermaid">graph TD; A--&gt;B</code></pre>');
    await renderMermaid(root, {});
    expect(root.querySelector('.mermaid')).toBeNull();
  });
});

// A hanging or failing render must not stall the note, and must not fail
// silently — the source block stays and a localized caption says why.
describe('renderMermaid failure states', () => {
  test('a parse failure keeps the block and inserts the visible caption after it', async () => {
    const boom = { render: async () => { throw new Error('parse error'); } };
    const root = frag('<pre><code class="language-mermaid">not a diagram</code></pre>');
    await renderMermaid(root, { mermaid: boom, errorText: 'Diagram failed' });
    const pre = root.querySelector('pre');
    expect(pre.getAttribute('data-mermaid-error')).toBe('1');
    const cap = root.querySelector('.mermaid-error');
    expect(cap).not.toBeNull();
    expect(cap.textContent).toBe('Diagram failed');
    expect(pre.nextElementSibling).toBe(cap); // directly after the fallback block
  });

  test('a hanging render times out after 8s, keeps the block, and captions it', async () => {
    vi.useFakeTimers();
    try {
      const hang = { render: () => new Promise(() => { /* never settles */ }) };
      const root = frag('<pre><code class="language-mermaid">graph TD; A--&gt;B</code></pre>');
      const pending = renderMermaid(root, { mermaid: hang, errorText: 'Timed out' });
      await vi.advanceTimersByTimeAsync(8001);
      await pending;
      expect(root.querySelector('pre').getAttribute('data-mermaid-error')).toBe('1');
      expect(root.querySelector('.mermaid-error').textContent).toBe('Timed out');
      expect(root.querySelector('.mermaid')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  test('the first diagram hanging does NOT stop the second from rendering', async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const firstHangs = {
        render: (id, src) => {
          calls += 1;
          if (calls === 1) return new Promise(() => { /* hang */ });
          return Promise.resolve({ svg: `<svg data-id="${id}"><text>${src}</text></svg>` });
        },
      };
      const root = frag('<pre><code class="language-mermaid">first</code></pre><pre><code class="language-mermaid">second</code></pre>');
      const pending = renderMermaid(root, { mermaid: firstHangs, errorText: 'Timed out' });
      await vi.advanceTimersByTimeAsync(8001);
      await pending;
      // The hung first block fell back; the second rendered normally.
      expect(root.querySelectorAll('pre[data-mermaid-error]').length).toBe(1);
      expect(root.querySelectorAll('.mermaid').length).toBe(1);
      expect(root.querySelector('.mermaid').textContent).toContain('second');
    } finally {
      vi.useRealTimers();
    }
  });

  test('no errorText → no caption is inserted (unit harnesses keep the old shape)', async () => {
    const boom = { render: async () => { throw new Error('nope'); } };
    const root = frag('<pre><code class="language-mermaid">bad</code></pre>');
    await renderMermaid(root, { mermaid: boom });
    expect(root.querySelector('.mermaid-error')).toBeNull();
    expect(root.querySelector('pre[data-mermaid-error]')).not.toBeNull();
  });
});

describe('diagram styles cannot reach the app', () => {
  const ID = 'mmd-7-0';
  const render = async (css, extra = '') => {
    const root = frag('<pre><code class="language-mermaid">graph TD; A--&gt;B</code></pre>');
    const mermaid = { render: async (id) => ({ svg: `<svg id="${id}"><style>${css}</style><g class="a"></g>${extra}</svg>` }) };
    await renderMermaid(root, { mermaid, idPrefix: 'mmd-7' });
    return root.querySelector('.mermaid');
  };
  const styleOf = async (css) => (await render(css)).querySelector('style').textContent;
  /** The rules the engine reads from the final <style>. */
  const rulesOf = (css) => { const sheet = new document.defaultView.CSSStyleSheet(); sheet.replaceSync(css); return [...sheet.cssRules]; };
  const selectors = async (css) => rulesOf(await styleOf(css)).map((rule) => rule.selectorText || rule.cssText.split('{')[0].trim());

  test('keyframes take the render id, so an app animation cannot be redefined', async () => {
    const css = await styleOf(`@keyframes modal-pop{from{opacity:0}to{opacity:0}}#${ID} .a{animation-name:modal-pop}`);
    expect(css).toContain(`@keyframes ${ID}-modal-pop`);
    expect(css).toContain(`animation-name: ${ID}-modal-pop`);
    expect(css).not.toMatch(/keyframes\s+modal-pop/);
  });

  test.each([
    ['a comment', '@keyframes/**/modal-pop{to{opacity:0}}'],
    ['a quoted name', '@keyframes "modal-pop"{to{opacity:0}}'],
    ['an escaped name', '@keyframes modal\\-pop{to{opacity:0}}'],
    ['a vendor prefix in capitals', '@-WEBKIT-KEYFRAMES modal-pop{to{opacity:0}}'],
  ])('a keyframes name written with %s is renamed or dropped', async (_label, rule) => {
    expect(await styleOf(rule)).not.toMatch(/keyframes\s*["']?modal/i);
  });

  // Mermaid turns its entities back into characters after it has scoped the CSS, so a
  // themeCSS string can end early and leave top-level rules behind.
  test('only rules under the diagram id stay', async () => {
    expect(await selectors(`#${ID} .a{content:""}body{display:none}.x{content:""}`)).toEqual([`#${ID} .a`]);
    expect(await selectors(`#${ID} .a, body{display:none}#${ID} .b, #${ID} .c{fill:red}`)).toEqual([`#${ID} .b, #${ID} .c`]);
    expect(await selectors(`#${ID}1 .a{fill:red}} body{display:none}`)).toEqual([]);
  });

  test('a rule nested inside a scoped rule is dropped', async () => {
    expect(await styleOf(`#${ID} { :has(&) button { display:none } }`)).not.toContain('button');
  });

  test('page-wide at-rules are dropped', async () => {
    const css = await styleOf(`@font-face{font-family:Inter;src:url(data:,)}@import "x.css";@property --a{syntax:"*";inherits:false}#${ID} .a{fill:red}`);
    expect(css).not.toMatch(/@font-face|@import|@property/);
    expect(css).toContain(`#${ID} .a`);
  });

  test('@media keeps only the rules under the diagram id', async () => {
    const css = await styleOf(`@media screen{#${ID} .a{fill:red}body{display:none}}`);
    expect(css).toContain('@media screen');
    expect(css).toContain(`#${ID} .a`);
    expect(css).not.toContain('body');
  });

  test('an animation named in a style attribute follows its renamed keyframes', async () => {
    const diagram = await render('@keyframes dash{to{stroke-dashoffset:0}}', '<path style="animation: dash 25s linear infinite;"></path>');
    expect(diagram.querySelector('path').getAttribute('style')).toContain('animation: mmd-7-0-dash 25s');
  });
});
