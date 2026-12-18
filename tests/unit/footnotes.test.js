/**
 * footnotes.test.js — GFM footnotes extension.
 *
 * Exercises footnoteExtension() through a REAL marked instance (marked@^18, the
 * vendored version), since the ref/def tokenizers + numbering + postprocess hook
 * only run when marked actually parses. Asserts concrete output, not tautologies.
 */

import { describe, test, expect, beforeAll } from 'vitest';
import { footnoteExtension } from '../../src/renderer/markdown/footnotes.js';
import { expectLinear as expectLinearTime } from '../helpers/timing.js';
import { configureMarked, parseMarkdown } from '../../src/renderer/markdown/markdown.js';
import { mathExtension } from '../../src/renderer/markdown/math.js';
import { JSDOM } from 'jsdom';
import createDOMPurify from 'dompurify';

describe('footnoteExtension via real marked', () => {
  let MarkedClass;
  beforeAll(async () => { MarkedClass = (await import('marked')).Marked; });

  function fresh() {
    const inst = new MarkedClass();
    inst.use(footnoteExtension());
    return inst;
  }

  test('a reference + definition render a numbered ref and an end-of-doc list', () => {
    const m = fresh();
    const out = m.parse('Text with a note.[^1]\n\n[^1]: The footnote body.');
    // ref: a superscript anchor to #fn-1
    expect(out).toMatch(/<sup class="fn-ref" id="fnref-1"><a href="#fn-1">1<\/a><\/sup>/);
    // The literal [^1] marker must NOT survive as text
    expect(out).not.toContain('[^1]');
    // definition list with the body + backlink
    expect(out).toMatch(/<section class="footnotes">/);
    expect(out).toMatch(/<li id="fn-1"[^>]*>The footnote body\./);
    expect(out).toMatch(/<a href="#fnref-1"[^>]*>↩<\/a>/);
  });

  test('numbering follows first-reference order, not definition order', () => {
    const m = fresh();
    const out = m.parse('First[^a] then second[^b].\n\n[^b]: Bee.\n\n[^a]: Ay.');
    // [^a] referenced first → 1, [^b] → 2, regardless of def order
    expect(out).toMatch(/id="fnref-1"><a href="#fn-1">1/);
    expect(out).toMatch(/id="fnref-2"><a href="#fn-2">2/);
    // list item 1 is "Ay." (the first-referenced one)
    expect(out).toMatch(/<li id="fn-1"[^>]*>Ay\./);
    expect(out).toMatch(/<li id="fn-2"[^>]*>Bee\./);
  });

  test('no footnotes → no <section> appended', () => {
    const m = fresh();
    const out = m.parse('Just a plain paragraph.');
    expect(out).not.toContain('class="footnotes"');
  });

  test('definition body is HTML-escaped (XSS-safe)', () => {
    const m = fresh();
    const out = m.parse('ref[^x]\n\n[^x]: <img src=x onerror=alert(1)>');
    expect(out).not.toContain('<img src=x onerror');
    expect(out).toContain('&lt;img');
  });

  test('state resets between parses (preprocess hook)', () => {
    const m = fresh();
    m.parse('one[^1]\n\n[^1]: first');
    const out2 = m.parse('two[^9]\n\n[^9]: second');
    // numbering restarts at 1 for the second document
    expect(out2).toMatch(/id="fnref-1"><a href="#fn-1">1/);
    expect(out2).toMatch(/<li id="fn-1"[^>]*>second/);
    // and the first doc's note didn't leak in
    expect(out2).not.toContain('first');
  });

  test('a multi-line definition is joined into one body (continuation lines)', () => {
    const m = fresh();
    const out = m.parse('ref[^1]\n\n[^1]: first line\n   second line');
    // continuation line is folded in with a single space, leading indent collapsed
    expect(out).toMatch(/<li id="fn-1"[^>]*>first line second line/);
  });

  test('a definition with no space after the colon still parses', () => {
    const m = fresh();
    const out = m.parse('ref[^1]\n\n[^1]:tight');
    expect(out).toMatch(/<li id="fn-1"[^>]*>tight/);
  });

  test('repeated references to the same id reuse one number', () => {
    const m = fresh();
    const out = m.parse('a[^1] b[^1]\n\n[^1]: once');
    // both refs are numbered 1; exactly one list item exists
    expect(out.match(/href="#fn-1"/g)).toHaveLength(2);
    expect(out.match(/<li id="fn-/g)).toHaveLength(1);
  });

  test('repeated references get UNIQUE ids (first keeps fnref-N, later ones get -k)', () => {
    const m = fresh();
    const out = m.parse('a[^1] b[^1] c[^1]\n\n[^1]: once');
    // no two elements share an id (duplicate ids are epubcheck-fatal)…
    const ids = [...out.matchAll(/id="(fnref-[^"]+)"/g)].map((mm) => mm[1]);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
    // …the first keeps the plain id the note body's backlink targets…
    expect(ids).toEqual(['fnref-1', 'fnref-1-2', 'fnref-1-3']);
    // …every ref still links to the shared note body, and the backlink still
    // points at the FIRST reference's id.
    expect(out.match(/href="#fn-1"/g)).toHaveLength(3);
    expect(out).toContain('href="#fnref-1"');
  });

  test('esc() escapes &, <, >, and "', () => {
    const m = fresh();
    const out = m.parse('r[^1]\n\n[^1]: a & b < c > d "e"');
    expect(out).toContain('a &amp; b &lt; c &gt; d &quot;e&quot;');
  });

  test('the backlink markup is exact (↩ glyph, aria-label, href)', () => {
    const m = fresh();
    const out = m.parse('r[^1]\n\n[^1]: body');
    expect(out).toContain('<a href="#fnref-1" class="fn-back" aria-label="Back to reference 1">↩</a>');
  });

  test('multi-character ids are matched in full (ref + def)', () => {
    const m = fresh();
    const out = m.parse('see[^note-12] here\n\n[^note-12]: multi char id body');
    // the WHOLE id is consumed (a regex that dropped the + would only take one char,
    // leaving "ote-12]" as raw text and losing the definition)
    expect(out).not.toContain('ote-12]');
    expect(out).toMatch(/id="fnref-1"><a href="#fn-1">1<\/a>/);
    expect(out).toMatch(/<li id="fn-1"[^>]*>multi char id body/);
  });

  test('the empty footnoteDef renderer emits nothing at the definition position', () => {
    const m = fresh();
    const out = m.parse('text[^1] more\n\n[^1]: the body');
    // The def line must NOT render its own paragraph before the footnotes section;
    // "the body" appears ONLY inside the <li>, not as inline/standalone content.
    const beforeSection = out.split('<section class="footnotes">')[0];
    expect(beforeSection).not.toContain('the body');
  });

  test('a reference NOT at the start of a line is still detected', () => {
    const m = fresh();
    const out = m.parse('lots of text before the marker[^1] here\n\n[^1]: body');
    expect(out).toMatch(/id="fnref-1"><a href="#fn-1">1<\/a>/);
  });

  test('configureMarked wires footnotes into the standard pipeline', () => {
    const inst = new MarkedClass();
    configureMarked(inst);
    const out = inst.parse('hi[^1]\n\n[^1]: there');
    expect(out).toMatch(/id="fnref-1"/);
    expect(out).toMatch(/<li id="fn-1"[^>]*>there/);
  });
});

// A reference with no definition is literal text (GFM), not a
// numbered link to an empty list item in a stranded footnotes section.
describe('dangling footnote references', () => {
  let Marked;
  beforeAll(async () => { ({ Marked } = await import('marked')); });
  const fresh = () => {
    const inst = new Marked();
    inst.use(footnoteExtension());
    return inst;
  };
  test('a reference without a definition renders as literal text and emits no section', () => {
    const html = fresh().parse('see [^3] for details\n');
    expect(html).toContain('[^3]');
    expect(html).not.toContain('fn-ref');
    expect(html).not.toContain('footnotes');
  });
  test('a reference BEFORE its definition still resolves (pre-scan)', () => {
    const html = fresh().parse('see [^a]\n\n[^a]: the note\n');
    expect(html).toContain('fn-ref');
    expect(html).toContain('the note');
  });
});

// A definition inside a code fence made a reference real (with an empty note); numbering
// rescanned the list per reference; a paragraph whose second character began "[^id]:" was cut.
describe('footnote bugs', () => {
  let Marked;
  beforeAll(async () => { ({ Marked } = await import('marked')); });
  const fresh = () => {
    const inst = new Marked();
    inst.use(footnoteExtension());
    return inst;
  };
  const guarded = () => {
    const inst = new Marked();
    configureMarked(inst);
    return inst;
  };
  const FENCE = '`'.repeat(3);

  test('a definition inside a code fence does not make a reference real', () => {
    for (const fence of [FENCE, '~~~']) {
      const html = fresh().parse(`real[^a]\n\n${fence}\n[^a]: fake def\n${fence}\n`);
      expect(html, fence).toContain('real[^a]');
      expect(html, fence).toContain('[^a]: fake def');
      expect(html, fence).not.toContain('fn-ref');
      expect(html, fence).not.toContain('class="footnotes"');
    }
  });

  test('numbering does not rescan the list per reference', () => {
    const n = 3000;
    const md = `${Array.from({ length: n }, (_, i) => `r[^f${i}]`).join(' ')}\n\n${
      Array.from({ length: n }, (_, i) => `[^f${i}]: body ${i}`).join('\n\n')}\n`;
    const original = Array.prototype.indexOf;
    let scanned = 0;
    Array.prototype.indexOf = function countingIndexOf(x, ...rest) {
      if (this.length > 500 && typeof x === 'string') scanned += this.length;
      return original.call(this, x, ...rest);
    };
    let html;
    try { html = fresh().parse(md); } finally { Array.prototype.indexOf = original; }
    expect(html).toContain(`<li id="fn-${n}"`);
    expect(scanned).toBeLessThan(100000);
  });

  test('a paragraph whose second character starts "[^id]:" keeps all its text', () => {
    for (const make of [fresh, guarded]) {
      const html = make().parse('x[^a]: tail\n\n[^a]: real\n');
      expect(html).toContain(': tail</p>');
      expect(html).toMatch(/<p>x<sup class="fn-ref" id="fnref-1">/);
    }
  });

  test('a definition line still ends the paragraph above it', () => {
    for (const make of [fresh, guarded]) {
      const html = make().parse('para\n[^a]: real\n\nuse[^a]\n');
      expect(html).toContain('<p>para</p>');
      expect(html).toMatch(/<li id="fn-1"[^>]*>real/);
    }
  });
});

// feature: a footnote body is inline Markdown, rendered by the same marked instance.
describe('Markdown in footnote bodies', () => {
  let Marked;
  beforeAll(async () => { ({ Marked } = await import('marked')); });
  const fresh = () => {
    const inst = new Marked();
    inst.use(footnoteExtension());
    return inst;
  };
  const item = (html) => (html.match(/<li id="fn-1"[^>]*>([\s\S]*?) <a href="#fnref-1"/) || [])[1];
  const BT = '`';

  test('emphasis, links and code render inside the note', () => {
    const html = fresh().parse(`r[^1]\n\n[^1]: has *em*, **strong**, [l](http://x.com) and ${BT}c<d>${BT}\n`);
    expect(item(html)).toBe('has <em>em</em>, <strong>strong</strong>, <a href="http://x.com">l</a> and <code>c&lt;d&gt;</code>');
  });

  test('a continuation line joins the body and keeps its markup', () => {
    const html = fresh().parse('r[^1]\n\n[^1]: first\n  line *em*\n');
    expect(item(html)).toBe('first line <em>em</em>');
  });

  test('a reference-style link defined later in the note resolves', () => {
    const html = fresh().parse('r[^1]\n\n[^1]: see [docs][d]\n\n[d]: http://example.com/docs\n');
    expect(item(html)).toBe('see <a href="http://example.com/docs">docs</a>');
  });

  test('raw HTML in a body stays text, inside markup too', () => {
    const html = fresh().parse('r[^1]\n\n[^1]: <b>x</b> and *<img src=x onerror=alert(1)>*\n');
    expect(item(html)).toBe('&lt;b&gt;x&lt;/b&gt; and <em>&lt;img src=x onerror=alert(1)&gt;</em>');
  });

  test('a reference inside a body stays text: no nested or recursive footnotes', () => {
    const html = fresh().parse('a[^1] b[^2]\n\n[^1]: see [^2] and [^1]\n\n[^2]: two\n');
    expect(item(html)).toBe('see [^2] and [^1]');
    expect(html.match(/class="fn-item"/g)).toHaveLength(2);
    expect(html).toMatch(/<li id="fn-2" class="fn-item">two /);
  });

  test('math in a body is handled like math in a paragraph', () => {
    const inst = new Marked();
    configureMarked(inst);
    inst.use(mathExtension());
    const para = inst.parse('$x^2$\n').replace(/^<p>|<\/p>\n$/g, '');
    const html = inst.parse('r[^1]\n\n[^1]: $x^2$\n');
    expect(para).not.toContain('$x^2$');
    expect(item(html)).toBe(para);
  });

  test('after sanitizing, a javascript: link in a body is inert and the anchors still match', () => {
    const inst = new Marked();
    configureMarked(inst);
    const { window } = new JSDOM('');
    const DOMPurify = createDOMPurify(window);
    const out = parseMarkdown('r[^1]\n\n[^1]: [go](javascript:alert(1)) *ok*\n', { marked: inst, DOMPurify });
    expect(out).not.toMatch(/javascript:/i);
    expect(out).toContain('<em>ok</em>');
    const ref = out.match(/<a href="#([^"]+)">1<\/a>/)[1];
    expect(out).toContain(`id="${ref}"`);
  });
});

// The back-link's screen-reader name must not stay English in the Arabic interface.
describe('footnote back-link label', () => {
  test('a backLabel option names the back-link, escaped, and is read at render time', async () => {
    const { Marked } = await import('marked');
    let word = 'عودة "';
    const m = new Marked();
    m.use(footnoteExtension({ backLabel: (n) => `${word}${n}` }));
    expect(m.parse('r[^1]\n\n[^1]: body')).toContain('aria-label="عودة &quot;1"');
    word = 'back ';
    expect(m.parse('r[^1]\n\n[^1]: body')).toContain('aria-label="back 1"');
  });
});

describe('footnote start hint — linear time', { timeout: 60000 }, () => {
  test('a paragraph of unclosed [^ markers', () => {
    const { start } = footnoteExtension().extensions[0];
    const small = '[^'.repeat(8 * 1024);
    const large = '[^'.repeat(32 * 1024);
    // linear = 4, quadratic = 16
    expectLinearTime(() => start.call({}, small), () => start.call({}, large), { bound: 9, ceilingMs: 2000 });
  });
});
