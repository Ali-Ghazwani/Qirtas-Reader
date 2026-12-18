/**
 * markdown.js — Markdown parsing, wikilink extension, sanitization
 * Near-pure functions: accept marked/DOMPurify/escapeHtml as injected dependencies.
 */

import { createSanitizeSession, sanitizeHtml } from './trusted.js';
import { chunkRanges } from './render-chunks.js';
import { RENDER_CHUNK_CHARS, RENDER_FIRST_CHUNK_CHARS } from '../limits.js';
import { footnoteExtension, footnoteSection } from './footnotes.js';
import { installRenderGuard, cachedStart, beginRender, endRender, markLimited } from './render-guard.js';
import { escapeHtml as esc } from '../i18n.js';
import { attachSourceLines, dirMarkerExtension, srcLineRenderer, withSourceLines } from './block-direction.js';

// A wikilink alias is author-controlled text rendered into element content.
// The TARGET already had its quotes stripped (an attribute-value guard); the alias needs
// real escaping (escapeHtml, from the dependency-free i18n.js).

export function wikilinkTokenizer(src) {
  const m = /^\[\[([^\]\n|]+?)(?:\|([^\]\n]+?))?\]\]/.exec(src);
  if (m) {
    return {
      type: 'wikilink',
      raw: m[0],
      target: m[1].trim(),
      alias: m[2]?.trim() || m[1].trim()
    };
  }
  return undefined;
}

export function wikilinkRenderer(token) {
  const safe = token.target.replace(/['"]/g, '');
  return `<a class="wikilink" data-target="${safe}">${esc(token.alias)}</a>`;
}

const dirMarker = dirMarkerExtension();
let tagSourceLines = false;
const footnotesOf = new WeakMap(); // Marked instance → its footnote extension

export function configureMarked(marked, { footnoteBackLabel } = {}) {
  if (!marked || typeof marked.use !== 'function') return;
  marked.use({
    gfm: true,
    breaks: true,
    extensions: [{
      name: 'wikilink',
      level: 'inline',
      start: cachedStart((src) => src.indexOf('[[')),
      tokenizer: wikilinkTokenizer,
      renderer: wikilinkRenderer,
    }, {
      // Highlight ==text== → <mark> (Typora/Obsidian). Inner is inline-parsed so **bold** etc.
      // still work inside. Requires non-space right after == so "a == b" stays literal text.
      name: 'highlight', level: 'inline',
      start: cachedStart((src) => src.indexOf('==')),
      tokenizer(src) {
        const m = /^==(?=\S)([\s\S]*?\S)==/.exec(src);
        if (m) return { type: 'highlight', raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) };
      },
      renderer(t) { return `<mark>${this.parser.parseInline(t.tokens)}</mark>`; },
    }, {
      // Subscript ~text~ (single tilde, no spaces inside: H~2~O) → <sub>. The negative
      // lookarounds keep GFM strikethrough ~~text~~ working (handed off to the core tokenizer).
      // With spaces allowed, "~5 dollars ... ~6" became a subscript and lost its tildes.
      name: 'subscript', level: 'inline',
      // 2: the pattern looks one character back, so the first two are tested on their own.
      start: cachedStart((src) => { const i = src.search(/(?<![~\\])~(?!~)/); return i < 0 ? undefined : i; }, 2),
      tokenizer(src) {
        const m = /^(?<![~])~(?!~)([^~\s]+)~(?!~)/.exec(src);
        if (m) return { type: 'subscript', raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) };
      },
      renderer(t) { return `<sub>${this.parser.parseInline(t.tokens)}</sub>`; },
    }, {
      // Superscript ^text^ → <sup> (no spaces inside, e.g. X^2^).
      name: 'superscript', level: 'inline',
      start: cachedStart((src) => src.indexOf('^')),
      tokenizer(src) {
        const m = /^\^([^^\s]+?)\^/.exec(src);
        if (m) return { type: 'superscript', raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) };
      },
      renderer(t) { return `<sup>${this.parser.parseInline(t.tokens)}</sup>`; },
    },
    // A block's pinned direction, `<!-- dir: rtl -->` above it (block-direction.js).
    dirMarker,
    { name: 'srcLine', renderer: srcLineRenderer }],
    // Each rendered top-level block learns its first source line, for the reading view's
    // direction badge. Only while parseMarkdown asks for it: exports never carry the marks.
    hooks: { processAllTokens: (tokens) => (tagSourceLines ? withSourceLines(tokens) : tokens) },
  });
  // Footnotes: marked core doesn't support GFM footnotes — add them as a
  // separate extension+hooks bundle ([^id] refs + [^id]: defs → end-of-doc list).
  const footnotes = footnoteExtension(footnoteBackLabel ? { backLabel: footnoteBackLabel } : {});
  footnotesOf.set(marked, footnotes);
  marked.use(footnotes);
  // A time budget for the inline tokenizers, and cached `start` hints.
  installRenderGuard(marked);
}

// ── Callouts: GitHub/Obsidian `> [!NOTE]` admonitions ───────────────
export const CALLOUT_TYPES = ['note', 'tip', 'important', 'warning', 'caution', 'info'];

/**
 * Parse the first line of a blockquote for a callout marker.
 * @param {string} line e.g. "[!WARNING] Be careful" or "[!note]"
 * @returns {{type:string, title:string}|null}
 */
export function parseCalloutHeader(line) {
  const m = /^\s*\[!(\w+)\]\s*(.*)$/.exec(line || '');
  if (!m) return null;
  const type = m[1].toLowerCase();
  if (!CALLOUT_TYPES.includes(type)) return null;
  const title = (m[2] && m[2].trim()) || (type.charAt(0).toUpperCase() + type.slice(1));
  return { type, title };
}

let renderLimited = false;
/** True when the last parseMarkdown call emitted part of the note as literal text. */
export function lastRenderLimited() { return renderLimited; }

export function parseMarkdown(md, { marked, DOMPurify, escapeHtml, fragment = false, sourceLines = false } = {}) {
  if (!marked || typeof marked.parse !== 'function') {
    return escapeHtml ? escapeHtml(md) : String(md);
  }
  const text = md || '';
  let raw;
  // One render may not stall the window (see render-guard.js).
  beginRender(text.length);
  tagSourceLines = sourceLines;
  try {
    raw = marked.parse(text);
  } catch (error) {
    // Thousands of nested `>` overflow marked's recursion: show the text instead of failing.
    if (!(error instanceof RangeError)) throw error;
    markLimited();
    raw = `<pre>${esc(text)}</pre>`;
  } finally {
    tagSourceLines = false;
    renderLimited = endRender();
  }
  if (DOMPurify && typeof DOMPurify.sanitize === 'function') {
    const out = sanitizeHtml(raw, DOMPurify, { fragment });
    return sourceLines && typeof out === 'object' ? attachSourceLines(out) : out;
  }
  return '';
}

/**
 * The note lexed once, then rendered and sanitized in parts (render-chunks.js), each a
 * fragment with its source lines attached, as parseMarkdown(md, { fragment, sourceLines })
 * returns for the whole note. `next()` returns the next part, then the footnote list (if any),
 * then null. The list comes in parts of its own: the first is the list's section, each later
 * one an `<ol>` whose items placeNotePart moves into that section's list. Null instead of a
 * session when marked or DOMPurify cannot do this, or when the note overflows marked's
 * recursion: the caller then draws the note with parseMarkdown.
 */
export function parseMarkdownChunks(md, {
  marked, DOMPurify, firstChars = RENDER_FIRST_CHUNK_CHARS, chunkChars = RENDER_CHUNK_CHARS,
} = {}) {
  if (!marked || typeof marked.lexer !== 'function' || typeof marked.parser !== 'function' || !marked.defaults) return null;
  if (!DOMPurify || typeof DOMPurify.sanitize !== 'function') return null;
  const options = marked.defaults;
  const hooks = options.hooks || null;
  const text = md || '';
  let tokens;
  // The steps marked.parse takes before it renders (marked 18): preprocess, lex,
  // processAllTokens, walkTokens. The footnote hooks reset and collect here.
  beginRender(text.length);
  tagSourceLines = true;
  try {
    const src = hooks && typeof hooks.preprocess === 'function' ? hooks.preprocess(text) : text;
    tokens = marked.lexer(src, options);
    if (hooks && typeof hooks.processAllTokens === 'function') tokens = hooks.processAllTokens(tokens);
    if (typeof options.walkTokens === 'function' && typeof marked.walkTokens === 'function') marked.walkTokens(tokens, options.walkTokens);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    tokens = null;
  } finally {
    tagSourceLines = false;
    renderLimited = endRender();
  }
  if (!tokens) return null;
  const ranges = chunkRanges(tokens, { firstChars, chunkChars });
  const session = createSanitizeSession();
  const footnotes = footnotesOf.get(marked);
  const notes = footnotes ? footnotes.current() : null; // this note's footnotes, kept between parts
  let index = 0;
  let tail = null; // the footnote list items still to draw, once the body is drawn
  let list = null; // the list the later footnote parts go into
  const draw = (html) => attachSourceLines(sanitizeHtml(html, DOMPurify, { fragment: true, session }));
  return {
    parts: ranges.length,
    next() {
      if (index < ranges.length) {
        const [from, to] = ranges[index++];
        if (!footnotes) return draw(marked.parser(tokens.slice(from, to), options));
        const other = footnotes.swap(notes); // another note may have been parsed since the last part
        try { return draw(marked.parser(tokens.slice(from, to), options)); } finally { footnotes.swap(other); }
      }
      if (tail === null) {
        // marked.parse ends with postprocess on the whole HTML: the footnote list goes after it.
        if (!footnotes) {
          tail = [];
          const html = hooks && typeof hooks.postprocess === 'function' ? hooks.postprocess('') : '';
          return html ? draw(html) : null;
        }
        tail = footnotes.listItems(notes);
      }
      if (!tail.length) return null;
      let size = 0;
      let count = 0;
      while (count < tail.length && (count === 0 || size < chunkChars)) size += tail[count++].length;
      const items = tail.splice(0, count).join('');
      if (!list) {
        const part = draw(`\n${footnoteSection(items)}`);
        list = part.querySelector('section.footnotes > ol');
        return part;
      }
      const part = draw(`<ol>${items}</ol>`);
      part.continues = list;
      return part;
    },
  };
}

/**
 * Put a part from parseMarkdownChunks on the page: a footnote part's items go into the list
 * already there (`part.continues`); any other part is handed to `append`.
 */
export function placeNotePart(part, append) {
  const list = part && part.continues;
  if (!list) { append(part); return null; }
  const ol = part.firstElementChild;
  if (ol) list.append(...ol.children);
  return list;
}
