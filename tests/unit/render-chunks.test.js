// @vitest-environment jsdom
/**
 * render-chunks.test.js — a large note drawn in parts must be the page the whole note
 * gives. The cut rules (render-chunks.js) are checked on their own, then the parts of
 * parseMarkdownChunks are compared with parseMarkdown through the real marked + DOMPurify,
 * cut as finely as the rules allow.
 */
import { describe, expect, test } from 'vitest';
import fc from 'fast-check';
import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import { canSplitBefore, chunkRanges } from '../../src/renderer/markdown/render-chunks.js';
import { configureMarked, parseMarkdown, parseMarkdownChunks, placeNotePart } from '../../src/renderer/markdown/markdown.js';
import { mathExtension } from '../../src/renderer/markdown/math.js';

function configured() {
  const marked = new Marked();
  configureMarked(marked);
  marked.use(mathExtension());
  return marked;
}

const html = (node) => { const holder = document.createElement('div'); holder.appendChild(node); return holder.innerHTML; };

function whole(md, marked) {
  return html(parseMarkdown(md, { marked, DOMPurify, fragment: true, sourceLines: true }));
}
function parted(md, marked, sizes = { firstChars: 1, chunkChars: 1 }) {
  const session = parseMarkdownChunks(md, { marked, DOMPurify, ...sizes });
  const parts = [];
  for (let part = session.next(); part; part = session.next()) parts.push(part);
  // The parts are put in one container, as the reading pane does.
  const holder = document.createElement('div');
  for (const part of parts) placeNotePart(part, (own) => holder.appendChild(own));
  return { html: holder.innerHTML, parts: parts.length, ranges: session.parts };
}

describe('canSplitBefore / chunkRanges', () => {
  const t = (type, raw = '') => ({ type, raw });

  test('a part starts only at a source-line token', () => {
    const tokens = [t('srcLine'), t('paragraph', 'a\n'), t('space', '\n'), t('srcLine'), t('paragraph', 'b')];
    expect(canSplitBefore(tokens, 3)).toBe(true);
    expect(canSplitBefore(tokens, 2)).toBe(false);
    expect(canSplitBefore(tokens, 4)).toBe(false);
    expect(canSplitBefore(tokens, 0)).toBe(false);
  });

  test('a pin and the block it pins stay in one part, past blank lines and link definitions', () => {
    const tokens = [t('srcLine'), t('paragraph', 'a'), t('dirMarker', '<!-- dir: rtl -->'), t('space', '\n'), t('def', '[x]: y'), t('srcLine'), t('paragraph', 'b')];
    expect(canSplitBefore(tokens, 5)).toBe(false);
    expect(canSplitBefore(tokens, 2)).toBe(false); // not a source line
  });

  test('a part does not end just after a heading (its lede is styled as the next sibling)', () => {
    const tokens = [t('srcLine'), t('heading', '# A\n'), t('srcLine'), t('paragraph', 'b'), t('space', '\n'), t('srcLine'), t('paragraph', 'c')];
    expect(canSplitBefore(tokens, 2)).toBe(false);
    expect(canSplitBefore(tokens, 5)).toBe(true);
  });

  test('ranges cover every token once, in order, and honour the first size', () => {
    const tokens = [];
    for (let i = 0; i < 10; i++) tokens.push(t('srcLine'), t('paragraph', 'x'.repeat(10)));
    const ranges = chunkRanges(tokens, { firstChars: 25, chunkChars: 10 });
    expect(ranges[0]).toEqual([0, 6]);
    expect(ranges.flatMap(([from, to]) => Array.from({ length: to - from }, (_, k) => from + k))).toEqual(tokens.map((_, i) => i));
    expect(chunkRanges([], { firstChars: 1, chunkChars: 1 })).toEqual([]);
  });
});

describe('parseMarkdownChunks gives the page parseMarkdown gives', () => {
  const marked = configured();

  test.each([
    ['footnotes referenced before their definitions and listed at the end', 'One[^a] two[^b].\n\nMore[^a].\n\n[^a]: First.\n\n[^b]: Second with **bold**.\n\nLast.'],
    ['a reference link defined at the end', 'See [the site][s].\n\nOther.\n\n[s]: https://example.com'],
    ['pins above blocks', 'a\n\nz\n\n<!-- dir: rtl -->\n\nb\n\n<!-- dir: ltr -->\nc\n\nd'],
    ['ids and #links across parts', 'Go [down](#target).\n\npara\n\n<span id="target">here</span>'],
    ['math, code, callouts, tables and lists', '$x^2$ and $$y$$\n\n```js\nconst a = 1;\n```\n\n> [!NOTE]\n> Hello\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- one\n- two\n  - three\n\n1. x\n2. y'],
    ['wikilinks and inline extensions', '[[Page|alias]] ==mark== H~2~O x^2^\n\n# Heading\n\ntext'],
  ])('%s', (_, md) => {
    const out = parted(md, marked);
    expect(out.ranges).toBeGreaterThan(1);
    expect(out.html).toBe(whole(md, marked));
  });

  test('any note built from these blocks', () => {
    const blocks = [
      '# عنوان', '## Title', 'Arabic نص with English', 'para[^n]', '[^n]: note body', '- a\n- b', '1. one\n2. two',
      '> quote', '> [!WARNING]\n> careful', '```\ncode\n```', '| h |\n|---|\n| c |', '<!-- dir: rtl -->', '[r]: https://example.com',
      'see [r][r]', '$a+b$', '[[Wiki]]', '---', '<span id="x">x</span> [to x](#x)',
    ];
    fc.assert(fc.property(fc.array(fc.constantFrom(...blocks), { maxLength: 14 }), fc.constantFrom('\n\n', '\n'), (picked, sep) => {
      const md = picked.join(sep);
      expect(parted(md, marked).html).toBe(whole(md, marked));
    }), { numRuns: 150 });
  });

  test('the first part is small and the rest are about the part size', () => {
    const md = Array.from({ length: 200 }, (_, i) => `Paragraph ${i} ${'word '.repeat(10)}`).join('\n\n');
    const out = parted(md, marked, { firstChars: 200, chunkChars: 1000 });
    expect(out.ranges).toBeGreaterThan(5);
    expect(out.html).toBe(whole(md, marked));
  });

  test('a long footnote list comes in parts that join one list, in order', () => {
    const md = [
      Array.from({ length: 40 }, (_, i) => `Claim ${i}[^n${i}].`).join('\n\n'),
      Array.from({ length: 40 }, (_, i) => `[^n${i}]: Note ${i} ${'detail '.repeat(8)}`).join('\n\n'),
    ].join('\n\n');
    const out = parted(md, marked, { firstChars: 200, chunkChars: 300 });
    expect(out.parts - out.ranges).toBeGreaterThan(3); // the list itself came in several parts
    expect(out.html).toBe(whole(md, marked));
    const holder = document.createElement('div');
    holder.innerHTML = out.html;
    expect(holder.querySelectorAll('section.footnotes ol')).toHaveLength(1);
    expect([...holder.querySelectorAll('.fn-item')].map((li) => li.id)).toEqual(Array.from({ length: 40 }, (_, i) => `user-content-fn-${i + 1}`));
  });

  test('another note parsed between two parts leaves this note\'s footnotes alone', () => {
    const md = 'One[^a] two[^b].\n\nMid.\n\nMore[^a].\n\n[^a]: First.\n\n[^b]: Second.\n\nLast.';
    const expected = whole(md, marked);
    const session = parseMarkdownChunks(md, { marked, DOMPurify, firstChars: 1, chunkChars: 1 });
    const holder = document.createElement('div');
    for (let part = session.next(); part; part = session.next()) {
      placeNotePart(part, (own) => holder.appendChild(own));
      parseMarkdown('Other[^z].\n\n[^z]: other note.', { marked, DOMPurify, fragment: true }); // e.g. a preview
    }
    expect(holder.innerHTML).toBe(expected);
  });

  test('a note without footnotes ends with its last body part', () => {
    const md = Array.from({ length: 20 }, (_, i) => `Para ${i}`).join('\n\n');
    const out = parted(md, marked);
    expect(out.parts).toBe(out.ranges);
  });

  test('placeNotePart hands a body part to append and returns no list', () => {
    const part = document.createDocumentFragment();
    part.append(document.createElement('p'));
    const appended = [];
    expect(placeNotePart(part, (p) => appended.push(p))).toBeNull();
    expect(appended).toEqual([part]);
  });

  test('without marked.lexer or DOMPurify there is no session (the caller draws the whole note)', () => {
    expect(parseMarkdownChunks('a', { marked: { parse: () => '' }, DOMPurify })).toBeNull();
    expect(parseMarkdownChunks('a', { marked, DOMPurify: null })).toBeNull();
  });
});
