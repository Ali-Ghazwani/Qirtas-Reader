/**
 * highlight.js — code syntax highlighting, applied to the rendered DOM.
 *
 * Re-highlights fenced code blocks (`<pre><code>`) with an injected highlight.js,
 * routing the highlighter's HTML through an injected `sanitize` (no raw untrusted
 * innerHTML) and forcing `dir="ltr"` on every code block so code never flips with
 * the per-line RTL pass. Operates on an injected root → jsdom-testable.
 */

import { MAX_CODE_BYTES, utf8ByteLength } from '../limits.js';

// hljs.highlightAuto over all 192 registered languages costs 15–170ms PER BLOCK, re-paid
// on every render. Restrict it to a common
// subset and skip auto-detection entirely for large blocks (they render as plain text).
const AUTO_SUBSET = [
  'javascript', 'typescript', 'python', 'bash', 'shell', 'json', 'xml', 'css',
  'sql', 'yaml', 'markdown', 'java', 'c', 'cpp', 'csharp', 'go', 'rust', 'php', 'ruby',
];
const AUTO_DETECT_MAX_BYTES = 4096;

// Highlight cache: the highlighted HTML for a given (language, source) is
// deterministic, and the same blocks are re-highlighted on every render tick. The RAW
// highlighted value is cached; sanitize() still runs on every insertion. Cleared wholesale
// at the cap (simple, no LRU).
const CACHE_MAX = 500;
const hlCache = new Map();
export function clearHighlightCache() { hlCache.clear(); }

// highlight.js writes only `<span class="…">`, `</span>` and text escaped with five
// entities. Output of exactly that shape is built as nodes here: sanitizing it cost two
// DOMPurify passes per code block (the sanitizer, then the Trusted Types policy on the
// innerHTML assignment), 4.5 s for the 4,000 blocks of a 2.5 MB note. Anything else in the
// output returns null and goes through the injected sanitizer.
const HLJS_TOKEN = /<span class="([A-Za-z0-9_ -]+)">|<\/span>|&(amp|lt|gt|quot|#x27);|[^<&]+/y;
const HLJS_ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'" };
export function hljsNodes(value, doc) {
  const out = doc.createDocumentFragment();
  const stack = [out];
  HLJS_TOKEN.lastIndex = 0;
  while (HLJS_TOKEN.lastIndex < value.length) {
    const at = HLJS_TOKEN.lastIndex;
    const m = HLJS_TOKEN.exec(value);
    if (!m || m.index !== at) return null;
    const top = stack.at(-1);
    if (m[1] !== undefined) {
      const span = doc.createElement('span');
      span.className = m[1];
      top.appendChild(span);
      stack.push(span);
    } else if (m[0] === '</span>') {
      if (stack.length === 1) return null;
      stack.pop();
    } else {
      top.appendChild(doc.createTextNode(m[2] !== undefined ? HLJS_ENTITY[m[2]] : m[0]));
    }
  }
  return stack.length === 1 ? out : null;
}

export function highlightCode(root, { hljs, sanitize = (s) => s } = {}) {
  if (!root || typeof root.querySelectorAll !== 'function' || !hljs || typeof hljs.highlight !== 'function') return root;
  root.querySelectorAll('pre > code').forEach((code) => {
    if (code.classList.contains('language-mermaid')) return; // Diagrams are rendered, not highlighted
    const pre = code.parentElement;
    if (pre) pre.setAttribute('dir', 'ltr'); // code is always LTR
    if (code.classList.contains('hljs')) return; // already highlighted (idempotent)

    const m = /\blanguage-([\w-]+)/.exec(code.className || '');
    const lang = m && m[1];
    const text = code.textContent || '';
    if (utf8ByteLength(text) > MAX_CODE_BYTES) {
      code.setAttribute('data-render-skipped', 'oversize');
      return;
    }
    const key = (lang || '?') + '\u0000' + text;
    let value = hlCache.get(key);
    if (value === undefined) {
      try {
        value = (lang && typeof hljs.getLanguage === 'function' && hljs.getLanguage(lang))
          ? hljs.highlight(text, { language: lang }).value
          : (typeof hljs.highlightAuto === 'function' && utf8ByteLength(text) <= AUTO_DETECT_MAX_BYTES
            ? hljs.highlightAuto(text, AUTO_SUBSET).value
            : null);
      } catch (_) {
        return; // a highlighter error must not break rendering
      }
      if (hlCache.size >= CACHE_MAX) hlCache.clear();
      hlCache.set(key, value);
    }
    if (value == null) return;
    const built = hljsNodes(value, code.ownerDocument);
    if (built) code.replaceChildren(built);
    else {
      const clean = sanitize(value);
      if (clean && typeof clean === 'object' && typeof clean.nodeType === 'number') code.replaceChildren(clean);
      else code.innerHTML = clean;
    }
    code.classList.add('hljs');
  });
  return root;
}
