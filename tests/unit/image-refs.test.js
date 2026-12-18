/**
 * image-refs.test.js — where a note's `<img src>` points inside its vault. Reading mode
 * builds qirtas:// URLs from vaultRelImage; an export asks main for vaultImagePath, the literal
 * file name (decoded once, as the qirtas:// handler decodes the URL Reading mode builds).
 */
import { describe, test, expect } from 'vitest';
import { normalizeRel, noteDirOf, vaultRelImage, vaultImagePath } from '../../src/renderer/markdown/image-refs.js';

describe('normalizeRel', () => {
  test.each([
    ['a/b/c.png', 'a/b/c.png'],
    ['a/./b//c.png', 'a/b/c.png'],
    ['a\\b\\c.png', 'a/b/c.png'],
    ['a/../b.png', 'b.png'],
    ['', ''],
    [null, ''],
  ])('%j → %j', (input, out) => {
    expect(normalizeRel(input)).toBe(out);
  });
  test('climbing above the start → null', () => {
    expect(normalizeRel('../a.png')).toBeNull();
    expect(normalizeRel('a/../../b.png')).toBeNull();
  });
});

describe('noteDirOf', () => {
  test.each([
    ['note.md', ''],
    ['notes/day.md', 'notes'],
    ['notes\\sub\\day.md', 'notes/sub'],
    ['', ''],
    [undefined, ''],
  ])('%j → %j', (input, out) => {
    expect(noteDirOf(input)).toBe(out);
  });
});

describe('vaultRelImage', () => {
  test('resolves against the note folder', () => {
    expect(vaultRelImage('img/a.png', 'notes')).toBe('notes/img/a.png');
    expect(vaultRelImage('../img/a.png', 'notes')).toBe('img/a.png');
    expect(vaultRelImage('a.png', '')).toBe('a.png');
  });
  test.each([
    ['https://x.test/a.png'], ['data:image/png;base64,AA'], ['file:///c/a.png'], ['C:/a.png'],
    ['//host/a.png'], ['/abs/a.png'], ['#frag'], [''], ['../../a.png'],
  ])('%j is left alone (null)', (src) => {
    expect(vaultRelImage(src, 'notes')).toBeNull();
  });
});

describe('vaultImagePath', () => {
  test('percent-encoded names are decoded once; query and fragment are dropped', () => {
    expect(vaultImagePath('my%20pic.png', 'notes')).toBe('notes/my pic.png');
    expect(vaultImagePath('img/%D8%B5%D9%88%D8%B1%D8%A9.png?v=2#x', '')).toBe('img/صورة.png');
    expect(vaultImagePath('a%2520b.png', '')).toBe('a%20b.png');
  });
  test('a bad escape keeps its text', () => {
    expect(vaultImagePath('100%.png', '')).toBe('100%.png');
  });
  test('an encoded climb out of the vault, an encoded NUL, or a web image → null', () => {
    expect(vaultImagePath('..%2F..%2Fsecret.png', '')).toBeNull();
    expect(vaultImagePath('a%00.png', '')).toBeNull();
    expect(vaultImagePath('https://x.test/a.png', '')).toBeNull();
    expect(vaultImagePath('', '')).toBeNull();
  });
});
