/**
 * spell-exclusions.js — the parts of a note that are not prose, so the spellchecker skips
 * them: code (fenced, indented, inline), math, HTML, front matter, URLs and e-mail addresses,
 * link targets, wikilinks, footnote labels and #tags.
 *
 * Two sources, merged by the spell plugin: the Markdown syntax tree (code, HTML, URLs as the
 * parser sees them) and the patterns below for what the parser does not know (math, front
 * matter, wikilinks, tags). Each answers [from, to) ranges in document offsets.
 */

// Syntax-tree nodes whose text is never prose.
const SKIP_NODES = new Set([
  'FencedCode', 'CodeBlock', 'InlineCode', 'CodeText', 'CodeInfo',
  'HTMLBlock', 'HTMLTag', 'Comment', 'CommentBlock', 'ProcessingInstruction',
  'URL', 'Autolink', 'LinkLabel', 'LinkReference',
]);

const PATTERNS = [
  /\$\$[\s\S]*?\$\$/g,                       // display math
  /(?<![\\$])\$(?!\s)[^$\n]+?(?<!\s)\$(?!\d)/g, // inline math ($x$, not "$5 and $6")
  /`[^`\n]*`/g,                              // inline code the tree may not have parsed yet
  /\[\[[^\]\n]*\]\]/g,                       // [[wikilinks]]
  /\[\^[^\]\n]*\]/g,                         // [^footnote] labels
  /(?<![\p{L}\p{N}_&])#[\p{L}\p{N}_/-]+/gu,  // #tags
  /<[^>\n]*>/g,                              // HTML tags and <autolinks>
  /\b(?:https?:\/\/|www\.)[^\s<>)\]]+/gi,    // bare URLs
  /[\w.+-]+@[\w-]+\.[\w.-]+/g,               // e-mail addresses
  /\]\([^)\n]*\)/g,                          // link and image targets: ](…)
];

/** Ranges of `text` (starting at document offset `base`) matched by the patterns above. */
export function textExclusions(text, base = 0) {
  const source = String(text || '');
  const out = [];
  for (const pattern of PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(source)) !== null) {
      out.push([base + match.index, base + match.index + match[0].length]);
      if (match[0].length === 0) pattern.lastIndex += 1;
    }
  }
  return out;
}

/** Front matter at the very start of a note: `---` … `---` (or `...`). */
export function frontMatterRange(docText) {
  const match = /^---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(String(docText || ''));
  return match ? [0, match[0].length] : null;
}

/** Ranges of skipped syntax-tree nodes between `from` and `to`. */
export function treeExclusions(tree, from, to) {
  const out = [];
  if (!tree || typeof tree.iterate !== 'function') return out;
  tree.iterate({
    from,
    to,
    enter(node) {
      if (!SKIP_NODES.has(node.name)) return undefined;
      out.push([node.from, node.to]);
      return false; // its children are inside the range already
    },
  });
  return out;
}

/** True when [from, to) overlaps any of the (unsorted) ranges. */
export function isExcluded(ranges, from, to) {
  return ranges.some(([start, end]) => from < end && to > start);
}
