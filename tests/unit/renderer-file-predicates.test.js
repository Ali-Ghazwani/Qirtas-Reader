/**
 * renderer-file-predicates.test.js — (renderer side).
 * The renderer loads raw ES modules under the strict CSP and cannot require() the
 * CommonJS main-logic, so the drag-drop predicate lives in its own ESM module.
 * (Vault membership is decided by vaultId, not extension, so the renderer has no
 * isVaultFile.)
 */
import { describe, test, expect } from 'vitest';
import { isDroppableFile, resolveWikilink } from '../../src/renderer/file-predicates.js';

describe('isDroppableFile (renderer)', () => {
  test('accepts .md/.markdown/.txt (case-insensitive), rejects others', () => {
    expect(isDroppableFile('a.md')).toBe(true);
    expect(isDroppableFile('a.MARKDOWN')).toBe(true);
    expect(isDroppableFile('notes.txt')).toBe(true);
    expect(isDroppableFile('a.pdf')).toBe(false);
    expect(isDroppableFile('a.md.exe')).toBe(false);
    expect(isDroppableFile(42)).toBe(false);
    expect(isDroppableFile(null)).toBe(false);
    // type guard: a non-string that COERCES to a matching name is still rejected
    expect(isDroppableFile(['a.txt'])).toBe(false);
  });
});

// [[name]] with any note extension, and folder paths ([[dir/note]], [[../note]]).
describe('resolveWikilink', () => {
  const BACKSLASH = String.fromCharCode(92);
  const note = (path, vaultId = 'v1') => ({ name: path.split('/').pop(), path, vaultId });

  test('a name finds .md, .markdown and upper-case .MD notes, with or without the extension', () => {
    const files = [note('home.md'), note('Alpha.markdown'), note('Beta.MD'), note('Gamma.Markdown')];
    expect(resolveWikilink('Alpha', files, 0)).toBe(1);
    expect(resolveWikilink('alpha.MARKDOWN', files, 0)).toBe(1);
    expect(resolveWikilink('beta', files, 0)).toBe(2);
    expect(resolveWikilink('Beta.md', files, 0)).toBe(2);
    expect(resolveWikilink('gamma', files, 0)).toBe(3);
    expect(resolveWikilink('missing', files, 0)).toBe(-1);
  });

  test('a name keeps today\'s rules: "-" for a space, the active vault first, then any open note', () => {
    const files = [note('index.md', 'a'), note('index.md', 'b'), note('notes.md', 'b'), note('My Note.md', 'a')];
    expect(resolveWikilink('index', files, 2)).toBe(1);
    expect(resolveWikilink('index', files, 3)).toBe(0);
    expect(resolveWikilink('my-note', files, 2)).toBe(3);
    expect(resolveWikilink('index', [{ name: 'index.md', path: 'index.md' }], null)).toBe(0);
  });

  test('a folder path is read from the vault root, in any case, with / or a backslash', () => {
    const files = [note('home.md'), note('docs/intro.md'), note('docs/sub/intro.md'), note('Notes/Arabic.md')];
    expect(resolveWikilink('docs/intro', files, 0)).toBe(1);
    expect(resolveWikilink('docs/sub/intro.md', files, 0)).toBe(2);
    expect(resolveWikilink(`docs${BACKSLASH}sub${BACKSLASH}intro`, files, 0)).toBe(2);
    expect(resolveWikilink('DOCS/Intro', files, 0)).toBe(1);
    expect(resolveWikilink('/docs/intro', files, 0)).toBe(1);
    expect(resolveWikilink('sub/intro', files, 0)).toBe(-1); // no partial-path match
    expect(resolveWikilink('notes/arabic', files, 0)).toBe(3);
  });

  test('./ and ../ are relative to the linking note; .. cannot leave the root', () => {
    const files = [note('a/b/n.md'), note('a/b/x.md'), note('a/x.md'), note('x.md')];
    expect(resolveWikilink('./x', files, 0)).toBe(1);
    expect(resolveWikilink('../x', files, 0)).toBe(2);
    expect(resolveWikilink('../../x', files, 0)).toBe(3);
    expect(resolveWikilink('../../../x', files, 0)).toBe(-1);
    expect(resolveWikilink('../x', files, 3)).toBe(-1); // a note at the root has nothing above it
  });

  test('a path not found from the root is tried from the linking note\'s folder, except a /rooted one', () => {
    const files = [note('a/n.md'), note('a/sub/x.md')];
    expect(resolveWikilink('sub/x', files, 0)).toBe(1);
    expect(resolveWikilink('/sub/x', files, 0)).toBe(-1);
  });

  test('a path prefers the active vault, then another open vault; it never reaches a loose note', () => {
    const files = [note('docs/x.md', 'a'), note('docs/x.md', 'b'), note('n.md', 'b'), { name: 'x.md', path: 'x.md' }];
    expect(resolveWikilink('docs/x', files, 2)).toBe(1);
    expect(resolveWikilink('docs/x', files, 3)).toBe(0);
    expect(resolveWikilink('./x', files, 2)).toBe(-1); // vault b has no x.md at its root
  });

  test('Arabic folding applies to folder names; "-" is not a space in a path', () => {
    const files = [note('ملاحظات/مقدمة.md'), note('my notes/a.md')];
    expect(resolveWikilink('ملاحظات/مُقدّمة', files, 1)).toBe(0);
    expect(resolveWikilink('my-notes/a', files, 0)).toBe(-1);
  });

  test('empty segments, a drive letter or a UNC path match nothing', () => {
    const files = [note('a/b.md'), note('b.md')];
    expect(resolveWikilink('a//b', files, 0)).toBe(-1);
    expect(resolveWikilink('a/b/', files, 0)).toBe(-1);
    expect(resolveWikilink(`C:${BACKSLASH}a${BACKSLASH}b`, files, 0)).toBe(-1);
    expect(resolveWikilink('//server/a/b', files, 0)).toBe(-1);
    expect(resolveWikilink('', files, 0)).toBe(-1);
  });
});
