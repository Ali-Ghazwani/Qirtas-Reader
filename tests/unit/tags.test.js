/**
 * Unit tests for tag extraction — the real logic in src/renderer/components/tags.js
 * (used by renderTags() in app.js).
 */

import { describe, test, expect } from 'vitest';
import { extractTagsFromFiles } from '../../src/renderer/components/tags.js';

// The tag rules are checked through extractTagsFromFiles, which renderTags uses.
const tagsIn = (content) => Object.keys(extractTagsFromFiles([{ content }]));

describe('Tag extraction', () => {
  // Code, numbers and colours polluted the tags pane.
  test('code, numbers and colours are not tags; words that look like hex still are', () => {
    const md = [
      '#reading in prose, issue #123, colour #fff and #1F1B16',
      '```css', 'a { color: #abc; } #incode', '```',
      'inline `x #span` and #add #decade #facade',
    ].join('\n');
    expect(tagsIn(md).sort()).toEqual(['add', 'decade', 'facade', 'reading']);
    expect(extractTagsFromFiles([{ content: md }])).toEqual({ reading: [0], add: [0], decade: [0], facade: [0] });
  });

  test('extracts single tag from text', () => {
    const tags = tagsIn('Some content #reading here');
    expect(tags).toContain('reading');
  });

  test('extracts multiple tags', () => {
    const tags = tagsIn('Content #reading #prose and more #draft');
    expect(tags).toContain('reading');
    expect(tags).toContain('prose');
    expect(tags).toContain('draft');
  });

  test('extracts Arabic tags', () => {
    const tags = tagsIn('محتوى #قراءة و #أدب');
    expect(tags).toContain('قراءة');
    expect(tags).toContain('أدب');
  });

  // A tag stopped at its first diacritic or half-space (a vocalized Arabic tag kept one letter).
  test('keeps Arabic diacritics and the Persian half-space (ZWNJ) and ZWJ inside a tag', () => {
    const vocalized = 'ق\u064Eر\u064Eاء\u064Eة';
    const persian = 'می\u200Cخواهم';
    expect(tagsIn(`#${vocalized} و #${persian} و #a\u200Db`)).toEqual([vocalized, persian, 'a\u200Db']);
  });

  test('a tag does not start with a mark or a joiner, and a joiner at its end is not part of it', () => {
    expect(tagsIn('#\u0651a و #\u200Cb')).toEqual([]);
    expect(tagsIn('#می\u200C و #می')).toEqual(['می']);
  });

  test('deduplicates tags across files', () => {
    const files = [
      { content: 'File one #reading #prose' },
      { content: 'File two #reading #draft' }
    ];
    const tagMap = extractTagsFromFiles(files);
    expect(tagMap['reading']).toEqual([0, 1]);
    expect(tagMap['prose']).toEqual([0]);
    expect(tagMap['draft']).toEqual([1]);
  });

  test('handles empty content', () => {
    const tags = tagsIn('');
    expect(tags).toHaveLength(0);
  });

  test('handles content with no tags', () => {
    const tags = tagsIn('Just plain text with no tags here.');
    expect(tags).toHaveLength(0);
  });

  test('extracts tags with hyphens and underscores', () => {
    const tags = tagsIn('Content #my-tag and #my_tag and #tag123');
    expect(tags).toContain('my-tag');
    expect(tags).toContain('my_tag');
    expect(tags).toContain('tag123');
  });

  test('does not match hashtag inside a word', () => {
    const tags = tagsIn('word#notag');
    expect(tags).toHaveLength(0);
  });

  test('extractTagsFromFiles returns {} for null/undefined input', () => {
    expect(extractTagsFromFiles(null)).toEqual({});
    expect(extractTagsFromFiles(undefined)).toEqual({});
  });

  test('extractTagsFromFiles tolerates files with missing/empty content', () => {
    const tagMap = extractTagsFromFiles([{ name: 'a.md' }, { content: '' }, { content: '#reading' }]);
    expect(tagMap['reading']).toEqual([2]);
  });

  test('extractTagsFromFiles records a file index once even when a tag repeats in that file', () => {
    const tagMap = extractTagsFromFiles([{ content: '#reading and again #reading here' }]);
    expect(tagMap['reading']).toEqual([0]);
  });
  test('reserved Object prototype names are ordinary safe tags', () => {
    expect(tagsIn('#constructor #toString #hasOwnProperty #__proto__')).toEqual([
      'constructor', 'toString', 'hasOwnProperty', '__proto__',
    ]);
    const byFile = extractTagsFromFiles([{ content: '#constructor #__proto__' }, { content: '#constructor' }]);
    expect(byFile.constructor).toEqual([0, 1]);
    expect(byFile.__proto__).toEqual([0]);
  });
});

// The per-file tag list is cached on the file object, keyed by CONTENT (so a
// mutated buffer re-extracts) — a tree repaint must not re-regex the whole vault.
describe('extractTagsFromFiles caching', () => {
  test('repeated calls over the same file objects return identical results', () => {
    const files = [
      { content: 'File one #reading #prose' },
      { content: 'File two #reading #draft' },
    ];
    const first = extractTagsFromFiles(files);
    const second = extractTagsFromFiles(files);
    expect(second).toEqual(first);
    expect(second.reading).toEqual([0, 1]);
  });

  test('the cache is keyed on content, not object identity: an edited buffer is re-scanned', () => {
    const files = [{ content: 'nothing here' }];
    expect(extractTagsFromFiles(files)).toEqual({});
    files[0].content = 'now with #fresh';
    expect(extractTagsFromFiles(files)).toEqual({ fresh: [0] });
    files[0].content = 'nothing here';
    expect(extractTagsFromFiles(files)).toEqual({});
  });

  test('a repeated tag still yields ONE index per file, even with the cached list', () => {
    const files = [
      { content: '#reading #reading and #reading' },
      { content: '#reading' },
    ];
    expect(extractTagsFromFiles(files).reading).toEqual([0, 1]);
    expect(extractTagsFromFiles(files).reading).toEqual([0, 1]);
  });

  test('files with missing/empty content share the empty result and never collide', () => {
    const files = [{ name: 'a.md' }, { content: '' }, { content: '#x' }, { name: 'b.md' }];
    expect(extractTagsFromFiles(files)).toEqual({ x: [2] });
  });
});
