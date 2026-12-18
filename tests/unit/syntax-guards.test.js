import { describe, expect, test } from 'vitest';
import { syntaxRangeAllowed, insideCodeBlock } from '../../src/renderer/editor/syntax-guards.js';

function node(name, parent = null) { return { name, parent }; }

describe('syntaxRangeAllowed', () => {
  test.each(['InlineCode', 'FencedCode', 'CodeBlock', 'Comment', 'Escape'])(
    'rejects regex preview matches nested in %s',
    (name) => {
      const syntaxTree = () => ({ resolveInner: () => node('Text', node(name)) });
      expect(syntaxRangeAllowed({ syntaxTree }, {}, 4, 8)).toBe(false);
    },
  );

  test('accepts ordinary text and degrades safely when no syntax tree is injected', () => {
    const syntaxTree = () => ({ resolveInner: () => node('Text', node('Paragraph')) });
    expect(syntaxRangeAllowed({ syntaxTree }, {}, 4, 8)).toBe(true);
    expect(syntaxRangeAllowed({}, {}, 4, 8)).toBe(true);
  });
});

// Enter list continuation asks this before adding a marker.
describe('insideCodeBlock', () => {
  const at = (...names) => {
    let tree = null;
    for (const name of names.reverse()) tree = node(name, tree);
    return { syntaxTree: () => ({ resolveInner: () => tree }) };
  };
  test('is true in a fenced or indented code block, at any depth', () => {
    expect(insideCodeBlock(at('CodeText', 'FencedCode', 'Document'), {}, 3)).toBe(true);
    expect(insideCodeBlock(at('CodeBlock', 'ListItem', 'Document'), {}, 3)).toBe(true);
  });
  test('is false in prose, in inline code, and with no syntax tree', () => {
    expect(insideCodeBlock(at('Text', 'ListItem', 'BulletList'), {}, 3)).toBe(false);
    expect(insideCodeBlock(at('InlineCode', 'Paragraph'), {}, 3)).toBe(false);
    expect(insideCodeBlock({}, {}, 3)).toBe(false);
    expect(insideCodeBlock(null, {}, 3)).toBe(false);
    expect(insideCodeBlock({ syntaxTree: () => null }, {}, 3)).toBe(false);
  });
});
