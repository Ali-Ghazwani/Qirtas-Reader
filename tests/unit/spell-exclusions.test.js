/**
 * spell-exclusions.test.js — the parts of a note that are not prose are never checked.
 */
import { describe, test, expect } from 'vitest';
import { frontMatterRange, isExcluded, textExclusions, treeExclusions } from '../../src/renderer/editor/spell-exclusions.js';

/** The excluded text of `text`, as strings. */
const skipped = (text) => textExclusions(text).map(([from, to]) => text.slice(from, to));

describe('textExclusions', () => {
  test('math, inline code, wikilinks, footnotes and tags', () => {
    expect(skipped('a $$x+y$$ b')).toContain('$$x+y$$');
    expect(skipped('a $x^2$ b')).toContain('$x^2$');
    expect(skipped('a `code` b')).toContain('`code`');
    expect(skipped('see [[Some Note]] here')).toContain('[[Some Note]]');
    expect(skipped('text[^note1] more')).toContain('[^note1]');
    expect(skipped('a #tag/sub b')).toContain('#tag/sub');
    expect(skipped('نص #وسم هنا')).toContain('#وسم');
  });

  test('prices are not math', () => {
    expect(skipped('costs $5 and $6 today')).toEqual([]);
  });

  test('a # inside a word or an HTML entity is not a tag', () => {
    expect(skipped('C#sharp')).toEqual([]);
    expect(skipped('&#1234;')).toEqual([]);
  });

  test('HTML, URLs, e-mail addresses and link targets', () => {
    expect(skipped('a <span class="x"> b')).toContain('<span class="x">');
    expect(skipped('go to https://example.com/path?q=1 now')).toContain('https://example.com/path?q=1');
    expect(skipped('www.example.org')).toContain('www.example.org');
    expect(skipped('mail a.b+c@example.co.uk')).toContain('a.b+c@example.co.uk');
    expect(skipped('[label](docs/some-file.md)')).toContain('](docs/some-file.md)');
  });

  test('offsets start at base', () => {
    expect(textExclusions('a `x` b', 100)).toEqual([[102, 105]]);
  });

  test('a long line without matches answers fast', () => {
    const line = `${'word '.repeat(20000)}$`;
    const start = performance.now();
    textExclusions(line);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe('frontMatterRange', () => {
  test('front matter at the very start', () => {
    const doc = '---\ntitle: Hello\n---\nbody';
    expect(frontMatterRange(doc)).toEqual([0, doc.indexOf('body')]);
    const crlf = '---\r\na: b\r\n...\r\nx';
    expect(frontMatterRange(crlf)).toEqual([0, crlf.indexOf('x')]);
  });

  test('nothing when it does not start the note or is not closed', () => {
    expect(frontMatterRange('text\n---\na: b\n---\n')).toBeNull();
    expect(frontMatterRange('---\na: b\n')).toBeNull();
    expect(frontMatterRange(null)).toBeNull();
  });
});

describe('treeExclusions', () => {
  test('ranges of skipped nodes, not their children', () => {
    const nodes = [
      { name: 'Paragraph', from: 0, to: 10 },
      { name: 'FencedCode', from: 11, to: 30 },
      { name: 'CodeText', from: 15, to: 25 },
      { name: 'URL', from: 31, to: 40 },
    ];
    const tree = {
      iterate({ from, to, enter }) {
        let skipUntil = -1;
        for (const node of nodes) {
          if (node.to < from || node.from > to || node.from < skipUntil) continue;
          if (enter(node) === false) skipUntil = node.to;
        }
      },
    };
    expect(treeExclusions(tree, 0, 50)).toEqual([[11, 30], [31, 40]]);
  });

  test('no tree, no ranges', () => {
    expect(treeExclusions(null, 0, 10)).toEqual([]);
    expect(treeExclusions({}, 0, 10)).toEqual([]);
  });
});

describe('isExcluded', () => {
  test('overlap with any range', () => {
    const ranges = [[10, 20], [0, 3]];
    expect(isExcluded(ranges, 12, 14)).toBe(true);
    expect(isExcluded(ranges, 18, 25)).toBe(true);
    expect(isExcluded(ranges, 2, 5)).toBe(true);
    expect(isExcluded(ranges, 3, 10)).toBe(false);
    expect(isExcluded(ranges, 20, 22)).toBe(false);
    expect(isExcluded([], 0, 1)).toBe(false);
  });
});
