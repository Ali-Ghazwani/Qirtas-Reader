/**
 * Unit tests for sourceHeadingPositions() — the outline of the editor source in
 * src/renderer/components/outline.js. (Heading ids come from bidi.headingSlugs,
 * tested in bidi.test.js.)
 */

import { describe, test, expect } from 'vitest';
import { expectLinear } from '../helpers/timing.js';
import { alignHeadings, sourceHeadingPositions } from '../../src/renderer/components/outline.js';

describe('sourceHeadingPositions()', () => {
  test('source positions include Setext headings and keep duplicate text identities', () => {
    const md = 'Same\n====\n\n# Same\n\nSub\n---\n';
    expect(sourceHeadingPositions(md)).toEqual([
      { pos: 0, level: 1, text: 'Same' },
      { pos: 11, level: 1, text: 'Same' },
      { pos: 19, level: 2, text: 'Sub' },
    ]);
  });

  // The last front-matter line read as a Setext heading, and a fence closed on any fence line.
  test('front matter is not a heading; positions stay offsets in the whole note', () => {
    expect(sourceHeadingPositions('---\ntitle: X\ntags: a\n---\n# Real\n')).toEqual([{ pos: 25, level: 1, text: 'Real' }]);
    expect(sourceHeadingPositions('---\ntitle: X\n---\n# Real\n')).toEqual([{ pos: 17, level: 1, text: 'Real' }]);
  });

  test('a fence closes only on the same character, at least as long, with nothing after it', () => {
    expect(sourceHeadingPositions('````md\n```\n# in\n```\n````\n# Out\n')).toEqual([{ pos: 25, level: 1, text: 'Out' }]);
    expect(sourceHeadingPositions('~~~\n```\n~~~\n# Out\n')).toEqual([{ pos: 12, level: 1, text: 'Out' }]);
    expect(sourceHeadingPositions('```\n```js\n# in\n```\n# Out\n')).toEqual([{ pos: 19, level: 1, text: 'Out' }]);
  });

  test('a Setext heading under a line, and a "---" rule that opens a note, are kept', () => {
    expect(sourceHeadingPositions('Title\n---\n# H\n')).toEqual([
      { pos: 0, level: 2, text: 'Title' },
      { pos: 10, level: 1, text: 'H' },
    ]);
  });
});

describe('alignHeadings()', () => {
  const norm = (s) => s.toLowerCase();
  const heads = (texts) => texts.map((text, i) => ({ pos: i * 10, text }));

  test('by index, then by text, then by index again; each source heading once', () => {
    expect(alignHeadings(heads(['A', 'B', 'C']), ['A', 'B', 'C'], norm)).toEqual([0, 10, 20]);
    expect(alignHeadings(heads(['x', 'A', 'B']), ['A', 'B'], norm)).toEqual([10, 20]);
    expect(alignHeadings(heads(['Same', 'Same']), ['same', 'same'], norm)).toEqual([0, 10]);
    expect(alignHeadings(heads(['*a*', '*b*']), ['a', 'b'], norm)).toEqual([0, 10]);
    expect(alignHeadings([], ['a'], norm)).toEqual([null]);
  });

  test('headings whose rendered text differs from the source cost linear time', () => {
    const run = (n) => () => alignHeadings(heads(Array(n).fill('*a*')), Array(n).fill('a'), norm);
    expectLinear(run(2000), run(8000));
  });
});
