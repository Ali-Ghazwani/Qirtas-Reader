/**
 * footnotes.js — GFM-style footnotes for marked.
 *
 * marked core + `gfm:true` does NOT implement footnotes, so this adds a custom
 * inline/block extension pair plus parse hooks:
 *   • `[^id]`      → a numbered superscript reference linking to the note body
 *   • `[^id]: …`   → a definition, collected and rendered as an ordered
 *                    `<section class="footnotes">` at the end, each with a backlink.
 *
 * Numbering follows first-reference order (GFM behaviour). Definition bodies are
 * inline Markdown; raw HTML in them is escaped, references in them stay text.
 * The whole output is DOMPurify-sanitized downstream by parseMarkdown(), and
 * `#fn-*`/`#fnref-*` hrefs are safe fragments.
 *
 * Pure factory: returns a marked `use()` config object. State (ref order +
 * definitions) lives in the closure and is reset by the preprocess hook on every
 * parse, so a single registration is safe to reuse across documents.
 */

import { cachedStart } from './render-guard.js';
import { escapeHtml as esc } from '../i18n.js';

// No `[` in an id: a scan then stops at the next marker, so a line of unclosed `[^` stays linear.
const REF_RE = /^\[\^([^\]\s[]+)\]/;
// A definition: `[^id]: text`, plus continuation lines until a blank line or the
// next definition. Up to 3 leading spaces are allowed (CommonMark indent tolerance).
const DEF_RE = /^ {0,3}\[\^([^\]\s[]+)\]:[ \t]*([^\n]*(?:\n(?![ \t]*\n)(?! {0,3}\[\^)[^\n]*)*)\n?/;

// Raw HTML tokens in a footnote body become plain text, which marked escapes when it renders.
function escapeRawHtml(tokens) {
  for (const token of tokens || []) {
    if (token.type === 'html') {
      token.type = 'text';
      token.text = token.raw;
      token.escaped = false;
      delete token.tokens;
    } else if (Array.isArray(token.tokens)) {
      escapeRawHtml(token.tokens);
    }
  }
}

// backLabel(n) names the back-link for screen readers; read at render time, so it
// follows a change of interface language. The default is the English catalog string.
export function footnoteExtension({ backLabel = (n) => `Back to reference ${n}` } = {}) {
  // One document's footnotes. Each parse starts a new one (preprocess); a note drawn in parts
  // keeps its own and puts it back for each part, so a parse in between leaves it alone.
  const newDoc = () => ({
    order: [],              // ref ids in first-appearance (render) order
    defs: new Map(),        // id -> definition body HTML
    refCounts: new Map(),   // footnote number -> occurrence count (unique ref ids)
    position: new Map(),    // Id -> index in `order` (no list scan per reference)
  });
  let doc = newDoc();
  let inDef = false; // true while a footnote body renders
  const indexOf = (id) => {
    let i = doc.position.get(id);
    if (i === undefined) { i = doc.order.push(id) - 1; doc.position.set(id, i); }
    return i + 1; // 1-based footnote number
  };

  // The end-of-note list items, in reference order, each with its backlink.
  const listItems = ({ order, defs } = doc) => order.map((id, idx) => {
    const n = idx + 1;
    const body = defs.has(id) ? defs.get(id) : ''; // HTML from the body's renderer
    return `<li id="fn-${n}" class="fn-item">${body} <a href="#fnref-${n}" class="fn-back" aria-label="${esc(backLabel(n))}">↩</a></li>`;
  });

  const extension = {
    extensions: [
      {
        name: 'footnoteRef',
        level: 'inline',
        // marked's `start` is a SCAN-POSITION HINT, not correctness — when it returns a
        // wrong index/undefined, marked falls back to full scanning and the tokenizer
        // still matches.
        start: cachedStart((src) => { const i = src.search(/\[\^[^\]\s[]+\]/); return i < 0 ? undefined : i; }),
        tokenizer(src) {
          const m = REF_RE.exec(src);
          if (m) return { type: 'footnoteRef', raw: m[0], id: m[1] };
        },
        renderer(token) {
          // A reference with no definition is NOT a footnote — GFM renders the
          // marker as literal text, and a dangling numbered link to an empty list item
          // (plus a stranded <hr>/<ol>) is a visible defect. marked lexes the whole note
          // before it renders, so every definition is known here, wherever it stands.
          // Inside a footnote body a reference stays text: no nested footnotes.
          if (inDef || !doc.defs.has(token.id)) return esc(token.raw);
          const n = indexOf(token.id);
          const k = (doc.refCounts.get(n) || 0) + 1;
          doc.refCounts.set(n, k);
          // The FIRST occurrence keeps the plain `fnref-N` id (the note body's backlink
          // target); later occurrences of the same footnote get a per-occurrence id, so
          // no two elements ever share an id (duplicate ids are fatal for epubcheck).
          const refId = k === 1 ? `fnref-${n}` : `fnref-${n}-${k}`;
          return `<sup class="fn-ref" id="${refId}"><a href="#fn-${n}">${n}</a></sup>`;
        },
      },
      {
        name: 'footnoteDef',
        level: 'block',
        // Where a paragraph must stop for a definition line. marked passes the paragraph
        // minus its first character, so the text passed in never starts a line: only a
        // match after a newline counts (`^` with /m matched there and cut the paragraph).
        start: cachedStart((src) => { const i = src.search(/\n {0,3}\[\^[^\]\s]+\]:/); return i < 0 ? undefined : i + 1; }),
        tokenizer(src) {
          const m = DEF_RE.exec(src);
          if (m) {
            const text = (m[2] || '').replace(/\n[ \t]*/g, ' ').trim();
            doc.defs.set(m[1], ''); // known now; the body's HTML is stored when it renders
            const token = { type: 'footnoteDef', raw: m[0], id: m[1], text, tokens: [] };
            this.lexer.inline(text, token.tokens); // queued: links defined later still resolve
            return token;
          }
        },
        // The body is inline Markdown (emphasis, links, code, math), rendered by the same
        // marked instance; raw HTML in it stays text. The body is emitted by postprocess below.
        renderer(token) {
          escapeRawHtml(token.tokens);
          inDef = true;
          try { doc.defs.set(token.id, this.parser.parseInline(token.tokens)); } finally { inDef = false; }
          return '';
        },
      },
    ],
    hooks: {
      // Reset per-document state before each parse so reuse across notes is clean.
      // Definitions come from the definition tokenizer only: a raw-text scan also counted
      // A "[^id]:" line inside a code fence.
      preprocess(md) {
        doc = newDoc();
        return md;
      },
      // Append the collected footnotes as a numbered list (reference order), each
      // with a ↩ backlink to its first reference. No-op when nothing was referenced.
      postprocess(html) {
        if (doc.order.length === 0) return html;
        return `${html}\n${footnoteSection(listItems().join(''))}`;
      },
    },
  };
  // For a note drawn in parts (markdown.js parseMarkdownChunks): its footnotes, put back
  // for each part (`swap` returns the ones it replaces), and its list items. Not enumerable, so
  // marked.use() does not copy them into its options.
  Object.defineProperties(extension, {
    current: { value: () => doc },
    swap: { value: (next) => { const prev = doc; doc = next; return prev; } },
    listItems: { value: listItems },
  });
  return extension;
}

/** The end-of-note footnote list around its items' HTML. */
export function footnoteSection(itemsHtml) {
  return `<section class="footnotes"><hr><ol>${itemsHtml}</ol></section>`;
}
