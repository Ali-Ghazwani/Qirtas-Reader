/**
 * export.js — build the standalone, bidi-aware export document for a note.
 * Pure/import-testable: the renderer (app.js) injects its configured `parseMarkdown` and the
 * katex/DOMPurify globals; everything else is the project's own pure modules. Shared by HTML
 * export and PDF export; both artifacts deny network access.
 */
import { parseFrontMatter, frontMatterDirection } from './frontmatter.js';
import { resolveBlockDirection, proseText, resolveDocDirection, headingSlugs } from '../bidi.js';
import { applyBidi } from '../bidi-dom.js';
import { escapeHtml } from '../i18n.js';
import { restoreMath } from './math.js';
import { transformCallouts } from './callouts.js';
import { parseCalloutHeader } from './markdown.js';
import { highlightCode } from './highlight.js';
import { renderMermaid } from './mermaid.js';
import { sanitizeSvg, sanitizeSvgImage } from './trusted.js';
import { tableFrameLabel } from '../components/table-frame.js';
import { t, formatMessage, isolateLatinVars } from '../locale.js';

// No frame-ancestors, report-uri or sandbox here: W3C CSP3 3.3 excludes all three from
// <meta http-equiv> delivery, so they protect nothing and make every opened export log a
// console error. The app's own document serves frame-ancestors as a real response header
// instead; a standalone exported file has no response layer, so the directive is dropped
// rather than left in place to read as protection. Pinned by tests/unit/export.test.js.
const EXPORT_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; media-src 'none'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const LANGUAGE_TAG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

// The only hrefs that keep working inside a standalone exported artifact: web links,
// mail/tel, and same-document anchors. Everything else (relative files, app URLs)
// would survive as a dead link — made inert, keeping its inline content.
const EXPORTABLE_HREF = /^(?:https?:|mailto:|tel:|#)/i;

const SVG_NS = 'http://www.w3.org/2000/svg';

// An export speaks the note's language (as the table-frame label does), not the interface's.
function exportText(key, locale, vars) {
  return formatMessage(t(key, locale), locale === 'ar' ? isolateLatinVars(vars) : vars);
}

// An image the export does not carry: its alt text in a box. No address is kept (a web
// image's URL may be a tracker).
function imagePlaceholder(img, locale) {
  const replacement = img.ownerDocument.createElement('span');
  replacement.className = 'export-image-placeholder';
  replacement.textContent = exportText('export.image', locale, { alt: img.getAttribute('alt') || t('export.imageNone', locale) });
  return replacement;
}

// CSS reaches an address too: url() in an SVG presentation attribute, a style attribute or a
// diagram's <style>. Only a reference inside the document or a data: image stays.
const CSS_ATTRIBUTES = ['style', 'fill', 'stroke', 'filter', 'mask', 'clip-path', 'marker', 'marker-start', 'marker-mid', 'marker-end', 'cursor'];
const REMOTE_CSS = /url\((?!\s*(?:["']\s*)?(?:#|data:(?:image|font)\/|data:application\/(?:x-)?font))[^)]*\)?|image-set\([^;{}]*|@import[^;{}]*;?/gi;
// Comments stay: "/*" inside a string is not one, and stripping it hid the url() after it.
const decodeCss = (css) => css
  .replace(/\\([0-9a-f]{1,6})\s?/gi, (escape, hex) => String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)))
  .replace(/\\(.)/g, '$1');

// A rewritten value keeps no backslash: what is left of a doubled escape could spell url( again.
function neutralizeCssAddresses(root) {
  root.querySelectorAll('style').forEach((style) => {
    const css = decodeCss(style.textContent);
    const clean = css.replace(REMOTE_CSS, 'none');
    if (clean !== css) style.textContent = clean.replace(/\\/g, '');
  });
  root.querySelectorAll('*').forEach((el) => {
    for (const name of CSS_ATTRIBUTES) {
      if (!el.hasAttribute(name)) continue;
      const value = decodeCss(el.getAttribute(name));
      const clean = value.replace(REMOTE_CSS, 'none');
      if (clean !== value) el.setAttribute(name, clean.replace(/\\/g, ''));
    }
  });
}

// `keepImage(src)` names the vault images the export embeds later (embedImages): they lose
// their src here, so nothing can fetch them, and keep it in data-export-src.
export function neutralizePassiveResources(root, locale = 'en', keepImage = null) {
  neutralizeCssAddresses(root);
  root.querySelectorAll('img').forEach((img) => {
    const src = (img.getAttribute('src') || '').trim();
    img.removeAttribute('srcset');
    if (/^data:image\//i.test(src)) return;
    const key = src && typeof keepImage === 'function' ? keepImage(src) : null;
    if (key) {
      img.removeAttribute('src');
      img.setAttribute('data-export-src', key);
      return;
    }
    // A web image, a file outside the vault, or an <img> with no src at all.
    img.replaceWith(imagePlaceholder(img, locale));
  });
  root.querySelectorAll('video, audio, source').forEach((media) => {
    media.removeAttribute('src');
    media.removeAttribute('srcset');
    media.removeAttribute('poster');
  });
  // Beyond <img>: an SVG <image> or <feImage>, <input type="image">, <track> and a
  // `background` attribute load an address too. An EPUB has no CSP to block the request, so
  // they keep none. A `#id` reference inside the document (an SVG <use>) and a data: image stay.
  const keepsAddress = (value) => /^(?:#|data:image\/)/i.test(value.trim());
  root.querySelectorAll('*').forEach((el) => {
    el.removeAttribute('background');
    if (el.localName !== 'img' && el.hasAttribute('src') && !keepsAddress(el.getAttribute('src'))) el.removeAttribute('src');
    if (el.localName === 'a') { // HTML links are handled below; an SVG link may use xlink:href
      const target = el.getAttribute('xlink:href');
      if (target !== null && !EXPORTABLE_HREF.test(target.trim())) el.removeAttribute('xlink:href');
      return;
    }
    for (const name of ['href', 'xlink:href']) {
      if (el.hasAttribute(name) && !keepsAddress(el.getAttribute(name))) el.removeAttribute(name);
    }
  });
  root.querySelectorAll('a[href]').forEach((link) => {
    const href = (link.getAttribute('href') || '').trim();
    if (EXPORTABLE_HREF.test(href)) return;
    // An SVG link keeps its place: an HTML span inside an SVG would draw nothing.
    if (link.namespaceURI === SVG_NS) { link.removeAttribute('href'); return; }
    // A bare span with the link's own content (bold, code, math kept), no attributes.
    // Images in it were made placeholders above, so nothing in it can fetch.
    const text = root.ownerDocument.createElement('span');
    while (link.firstChild) text.appendChild(link.firstChild);
    link.replaceWith(text);
  });
  root.querySelectorAll('a.wikilink').forEach((link) => {
    if (link.namespaceURI === SVG_NS) { link.removeAttribute('href'); return; }
    const text = root.ownerDocument.createElement('span');
    text.className = 'wikilink';
    text.textContent = link.textContent || link.getAttribute('data-target') || '';
    link.replaceWith(text);
  });
}

/**
 * The "Notes" appendix appended to an exported HTML/PDF document. Built through the DOM
 * API with textContent only (never innerHTML), so a note containing markup is exported as the
 * literal text the user typed. Returns null when there is nothing to append.
 */
function buildAnnotationsAppendix(doc, annotations, label) {
  if (!Array.isArray(annotations) || annotations.length === 0) return null;
  const section = doc.createElement('section');
  section.className = 'export-annotations';
  const heading = doc.createElement('h2');
  heading.textContent = label;
  section.appendChild(heading);
  const list = doc.createElement('ol');
  list.className = 'export-annotation-list';
  for (const entry of annotations) {
    if (!entry || typeof entry.text !== 'string' || entry.text === '') continue;
    const item = doc.createElement('li');
    const excerpt = doc.createElement('blockquote');
    excerpt.className = 'export-annotation-excerpt';
    excerpt.textContent = entry.text;
    item.appendChild(excerpt);
    if (typeof entry.note === 'string' && entry.note !== '') {
      const note = doc.createElement('p');
      note.className = 'export-annotation-note';
      note.textContent = entry.note;
      item.appendChild(note);
    }
    list.appendChild(item);
  }
  if (!list.childNodes.length) return null;
  section.appendChild(list);
  return section;
}

/** True for a well-formed BCP-47 language tag (shared by the HTML and EPUB exporters). */
export function isLanguageTag(value) {
  return typeof value === 'string' && LANGUAGE_TAG.test(value);
}

/** The front matter's `lang:` when it is a well-formed BCP-47 tag, else null. */
function declaredLanguage(data) {
  return (data && isLanguageTag(data.lang)) ? data.lang : null;
}

/**
 * The language of a right-to-left note without a `lang:`, guessed from its letters.
 * Exporting every RTL note as `ar` would make a screen reader read Persian, Urdu and
 * Hebrew with an Arabic voice. Hebrew has its own block; Persian and Urdu share the Arabic
 * block but use letters Arabic does not (پ چ ژ گ, and ٹ ڈ ڑ ں ے for Urdu). A note in plain
 * Arabic letters stays `ar`. Set `lang:` in the front matter when the guess is wrong.
 */
export function rtlLanguage(text) {
  const s = String(text || '');
  const hebrew = (s.match(/[\u0590-\u05FF]/g) || []).length;
  const arabic = (s.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g) || []).length;
  if (hebrew > arabic) return 'he';
  if (/[\u0679\u0688\u0691\u06BA\u06C1\u06D2]/.test(s)) return 'ur';
  if (/[\u067E\u0686\u0698\u06AF]/.test(s)) return 'fa';
  return 'ar';
}

/** The language of a note: its front matter's `lang:`, else a guess from its letters. */
function noteLanguage(data, dir, prose) {
  return declaredLanguage(data) || (dir === 'rtl' ? rtlLanguage(prose) : 'en');
}

// The reading view gives headings ids (buildTOC in app.js) but the exports did not, so
// a `[see](#section)` link was dead in HTML and PDF and was stripped from EPUB. Same rule.
function assignHeadingIds(el) {
  const headings = [...el.querySelectorAll('h1, h2, h3, h4, h5, h6')];
  const slugs = headingSlugs(headings.map((h) => (h.textContent || '').trim()));
  headings.forEach((h, i) => { if (slugs[i] && !h.id) h.id = slugs[i]; });
}

/**
 * The shared markdown → bidi-rendered-DOM pipeline behind every export artifact (HTML, PDF,
 * EPUB): front matter + direction precedence, callouts, code highlighting, math, the image
 * policy, then one per-block bidi pass. `decorate` runs after the image policy and BEFORE the
 * bidi pass, so an appended block gets the same direction treatment as the body.
 * @returns {{el: HTMLElement, dir: 'ltr'|'rtl', lang: string, explicitDirection: string|null,
 *            data: object, body: string}}
 */
export function renderExportBody(content, {
  direction = 'auto', parseMarkdown, katex = null, DOMPurify = null,
  hljs = null, sanitizeHighlight = (value) => value, decorate = null, images = null,
} = {}) {
  const { data, body } = parseFrontMatter(content || '');
  // Direction precedence: manual override > front-matter direction > content first-strong.
  const explicitDirection = direction === 'rtl' || direction === 'ltr' ? direction : null;
  const dir = resolveDocDirection({
    manual: explicitDirection,
    frontMatter: frontMatterDirection(data),
    content: resolveBlockDirection(proseText(body), 'ltr'), // dominant-script base on prose only (matches the live preview)
  });
  const el = document.createElement('div');
  el.innerHTML = parseMarkdown(body);
  transformCallouts(el, { parseCalloutHeader, resolveDirection: resolveBlockDirection });
  if (hljs) highlightCode(el, { hljs, sanitize: sanitizeHighlight });
  if (katex) restoreMath(el, { katex, DOMPurify }); // pre-render math so the doc needs no JS
  const lang = noteLanguage(data, dir, proseText(body));
  const locale = lang.toLowerCase().startsWith('ar') ? 'ar' : 'en';
  neutralizePassiveResources(el, locale, images && typeof images.resolve === 'function' ? images.resolve : null);
  // The reading view named footnote back-links in the interface language.
  el.querySelectorAll('a.fn-back').forEach((a) => {
    // the sanitizer gives every note id the user-content- prefix (trusted.js)
    const n = /^(?:user-content-)?fn-(\d+)$/.exec(a.closest('li')?.id || '')?.[1];
    if (n) a.setAttribute('aria-label', exportText('fn.back', locale, { n }));
  });
  assignHeadingIds(el);
  if (typeof decorate === 'function') decorate(el);
  applyBidi(el, { baseDir: dir, forceDir: explicitDirection });
  return { el, dir, lang, explicitDirection, data, body, locale };
}

// A Uint8Array as base64, in pieces (String.fromCharCode takes a bounded argument list).
function base64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return globalThis.btoa(binary);
}

// An SVG file can name a web address too, which an EPUB reader or a viewer of the extracted
// file would then contact.
function withoutAddresses(svg, root, locale) {
  const view = root.ownerDocument.defaultView || globalThis;
  if (!svg || !view.DOMParser) return svg;
  const parsed = new view.DOMParser().parseFromString(svg, 'image/svg+xml');
  if (parsed.querySelector('parsererror')) return '';
  neutralizePassiveResources(parsed, locale);
  return new view.XMLSerializer().serializeToString(parsed);
}

/**
 * Put the vault images an export carries into it. `images.load(keys)` answers a Map of
 * key → { type, bytes } (main reads the files, export:images); `place(image, key)` returns
 * the src for one (a data: URI in HTML, a file in an EPUB). An SVG is sanitized first. What
 * cannot be embedded becomes a placeholder. Returns how many images were left out.
 */
export async function embedImages(root, { images = null, DOMPurify = null, locale = 'en', place }) {
  const pending = [...root.querySelectorAll('img[data-export-src]')];
  if (!pending.length) return 0;
  let found = new Map();
  if (images && typeof images.load === 'function') {
    try { found = (await images.load([...new Set(pending.map((img) => img.getAttribute('data-export-src')))])) || new Map(); }
    catch (_) { found = new Map(); }
  }
  const ready = new Map(); // key → src, so an image used twice is placed once
  let skipped = 0;
  for (const img of pending) {
    const key = img.getAttribute('data-export-src');
    if (!ready.has(key)) {
      let image = found.get(key);
      if (image && image.type === 'image/svg+xml') {
        const svg = withoutAddresses(sanitizeSvgImage(new TextDecoder().decode(image.bytes), DOMPurify), root, locale);
        image = svg ? { type: image.type, bytes: new TextEncoder().encode(svg) } : null;
      }
      ready.set(key, image && ArrayBuffer.isView(image.bytes) ? place(image, key) : null);
    }
    const src = ready.get(key);
    if (src) {
      img.setAttribute('src', src);
      img.removeAttribute('data-export-src');
    } else {
      img.replaceWith(imagePlaceholder(img, locale));
      skipped += 1;
    }
  }
  return skipped;
}

/** An image as a data: URI (HTML and PDF exports). */
function dataUri({ type, bytes }) {
  return `data:${type};base64,${base64(bytes)}`;
}

/**
 * A table that cannot fit the page scrolls inside its own frame, never the page. The
 * exported file runs no script, so the frame is always keyboard-focusable. Runs after the
 * bidi pass so the table's own `dir` is already settled.
 */
function frameTables(root, lang) {
  for (const table of [...root.querySelectorAll('table')]) {
    const frame = root.ownerDocument.createElement('div');
    frame.className = 'table-frame';
    frame.setAttribute('role', 'region');
    frame.setAttribute('tabindex', '0');
    frame.setAttribute('aria-label', tableFrameLabel(lang.toLowerCase().startsWith('ar') ? 'ar' : 'en'));
    table.replaceWith(frame);
    frame.appendChild(table);
  }
}

/**
 * Render the note body for a standalone export: the bidi-rendered element plus the facts the
 * document shell needs. The element stays detached so the async transforms (Mermaid, math) can
 * run on it BEFORE serialization.
 */
function renderExportParts(file, {
  direction = 'auto', parseMarkdown, katex = null, DOMPurify = null,
  hljs = null, sanitizeHighlight = (value) => value,
  annotations = [], annotationsLabel = 'Notes', images = null,
} = {}) {
  const { el, dir, lang, locale } = renderExportBody((file && file.content) || '', {
    direction,
    parseMarkdown,
    katex,
    DOMPurify,
    hljs,
    sanitizeHighlight,
    images,
    // The Notes appendix goes in BEFORE the bidi pass so its blocks get the same
    // per-block direction treatment as the body (and it IS part of the exported document).
    decorate: (root) => {
      const appendix = buildAnnotationsAppendix(document, annotations, annotationsLabel);
      if (appendix) root.appendChild(appendix);
    },
  });
  frameTables(el, lang);
  // Strip any accepted note extension (case-insensitive); fall back to a sane name.
  const baseName = ((file && file.name) || '').replace(/\.(md|markdown|txt)$/i, '') || 'document';
  return { el, dir, lang, baseName, locale };
}

// Column alignment (`:--`, `:-:`, `--:`) that follows the direction of the table. Shared by
// the HTML export and the EPUB stylesheet.
export const TABLE_ALIGN_CSS = `th[align="left"], td[align="left"] { text-align: start; }
th[align="right"], td[align="right"] { text-align: end; }
th[align="center"], td[align="center"] { text-align: center; }
/* A cell with its own direction (a Latin cell in an Arabic table) still aligns by the
   direction of the table, so a column lines up. Browsers without :dir() keep the rules above. */
table:dir(rtl) th[align="left"], table:dir(rtl) td[align="left"] { text-align: right; }
table:dir(rtl) th[align="right"], table:dir(rtl) td[align="right"] { text-align: left; }
table:dir(ltr) th[align="left"], table:dir(ltr) td[align="left"] { text-align: left; }
table:dir(ltr) th[align="right"], table:dir(ltr) td[align="right"] { text-align: right; }`;

/**
 * The one place the export document is serialized. Built as a string and never re-parsed:
 * under the app's Trusted Types policy a re-parse sanitizes the document as a fragment, which
 * drops <html lang/dir>, <meta charset>, the CSP meta and <title>.
 */
function assembleExportDoc({ bodyHtml, dir, lang, baseName, extraCss = '' }) {
  const cspMeta = `\n<meta http-equiv="Content-Security-Policy" content="${EXPORT_CSP}">`;
  // A stylesheet is raw text inside <style>; it must not be able to end the element.
  const extraStyle = extraCss ? `\n<style>\n${extraCss.replace(/<\/style/gi, '')}\n</style>` : '';
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}" dir="${dir}">
<head>
<meta charset="UTF-8">${cspMeta}
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(baseName)}</title>
<style>
body { font-family: Georgia, 'Noto Naskh Arabic', 'Segoe UI', Tahoma, 'Geeza Pro', serif; font-size: 18px; line-height: 1.7; max-width: 720px; margin: 60px auto; padding: 0 24px; color: #1F1B16; overflow-wrap: anywhere; }
h1,h2,h3 { font-weight: 600; line-height: 1.2; }
a { color: #C0492C; }
code { background: #F2EDE0; padding: 1px 5px; border-radius: 3px; font-size: 14px; direction: ltr; unicode-bidi: isolate; }
pre { background: #F2EDE0; padding: 16px 20px; border-radius: 6px; white-space: pre-wrap; overflow-wrap: anywhere; overflow-x: auto; direction: ltr; text-align: start; }
pre code { padding: 0; background: none; }
.table-frame { max-width: 100%; margin: 16px 0; overflow-x: auto; }
table { border-collapse: collapse; width: 100%; }
th, td { min-width: 8ch; padding: 6px 10px; border-bottom: 1px solid #D9D2C4; text-align: start; vertical-align: top; }
${TABLE_ALIGN_CSS}
.math-block, .mermaid { display: block; max-width: 100%; overflow-x: auto; direction: ltr; text-align: center; }
.mermaid { contain: paint; }
.mermaid svg { max-width: 100%; height: auto; }
@media print {
  .table-frame, .mermaid { overflow: visible; }
  table { table-layout: fixed; }
  th, td { min-width: 0; }
}
img { max-width: 100%; height: auto; }
blockquote { border-inline-start: 3px solid #C0492C; padding-block: 8px; padding-inline-start: 20px; margin: 24px 0; font-style: italic; }
.callout { margin: 20px 0; padding: 12px 16px; border-inline-start: 3px solid #C0492C; background: #F2EDE0; }
.callout-title { display: flex; gap: 8px; font-weight: 600; }
.export-image-placeholder { display: inline-block; padding: 4px 8px; border: 1px dashed #8A8175; color: #5E554C; }
.export-annotations { margin-top: 48px; padding-top: 16px; border-top: 1px solid #D9D2C4; }
.export-annotations h2 { font-size: 20px; }
.export-annotation-list { padding-inline-start: 24px; }
.export-annotation-excerpt { margin: 0 0 4px; font-size: 15px; color: #5E554C; }
.export-annotation-note { margin: 0 0 12px; }
</style>${extraStyle}
</head>
<body>
${bodyHtml}
</body>
</html>`;
}

// The sync build carries no vault images (they are read by main, asynchronously).
export function buildExportDoc(file, options = {}) {
  const { el, dir, lang, baseName } = renderExportParts(file, { ...options, images: null });
  return { fullHtml: assembleExportDoc({ bodyHtml: el.innerHTML, dir, lang, baseName }), baseName };
}

/**
 * Add the asynchronous stages (vault images, Mermaid, the math stylesheet) before export.
 * `skippedImages` counts the vault images that could not be embedded.
 */
export async function buildExportDocAsync(file, options = {}) {
  const { el, dir, lang, baseName, locale } = renderExportParts(file, options);
  const skippedImages = await embedImages(el, { images: options.images, DOMPurify: options.DOMPurify, locale, place: dataUri });
  if (typeof options.loadMermaid === 'function' && el.querySelector('code.language-mermaid')) {
    let mermaid;
    try { mermaid = await options.loadMermaid(); }
    catch (_) { mermaid = null; }
    if (mermaid) {
      await renderMermaid(el, {
        mermaid,
        sanitize: (svg) => sanitizeSvg(svg, options.DOMPurify),
        idPrefix: 'export-mermaid',
        onDiagram: (diagram) => neutralizePassiveResources(diagram, locale),
      });
    }
  }
  let extraCss = '';
  if (el.querySelector('.katex')) {
    extraCss = await loadKatexExportCss();
    if (!extraCss) stripKatexHtml(el);
  }
  return { fullHtml: assembleExportDoc({ bodyHtml: el.innerHTML, dir, lang, baseName, extraCss }), baseName, skippedImages };
}

// KaTeX output carries TWO copies of every formula — the MathML copy is hidden
// only by katex.min.css (which the export never shipped) and the span copy's layout is
// entirely CSS-driven — so every exported document with math rendered each formula
// twice, one copy broken. Inline the vendored stylesheet (font-faces stripped: the font
// files cannot ride along and url() would only 404); when the stylesheet cannot be
// loaded (offline/test lanes), fall back to the native MathML copy alone (the caller
// strips the span copy when this resolves to '').
let cachedKatexCss = null;
async function loadKatexExportCss() {
  if (cachedKatexCss !== null) return cachedKatexCss;
  try {
    const res = await fetch('../../resources/vendor/katex/katex.min.css');
    if (!res.ok) throw new Error(String(res.status));
    cachedKatexCss = (await res.text()).replace(/@font-face\s*\{[^}]*\}/g, '');
  } catch (_) {
    cachedKatexCss = '';
  }
  return cachedKatexCss;
}

/** Keep only the native MathML copy of each formula (offline exports, EPUB chapters). */
export function stripKatexHtml(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return root;
  for (const span of [...root.querySelectorAll('.katex-html')]) span.remove();
  for (const wrapper of [...root.querySelectorAll('.katex-mathml')]) {
    const math = wrapper.querySelector('math');
    if (math) wrapper.replaceWith(math);
  }
  return root;
}
