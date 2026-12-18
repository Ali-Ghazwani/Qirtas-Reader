/**
 * mermaid.js — Mermaid diagram rendering, applied to the rendered DOM.
 *
 * Replaces each ```mermaid fenced block (`<pre><code class="language-mermaid">`) with
 * its rendered SVG, routed through an injected `sanitize` (the SVG-profile sanitizer,
 * which strips script/foreignObject) and wrapped in a `dir="ltr"` `.mermaid` container
 * so diagrams never flip with the per-line RTL pass. Rendering is async and
 * per-block with a TIMEOUT (one hanging render must not stall every later
 * diagram in the note forever); a parse failure or timeout leaves the code block as a
 * fallback plus a visible caption (`errorText`) instead of silent raw source.
 * mermaid is injected → jsdom-testable; the real engine is lazy-loaded + vendored.
 */

const RENDER_TIMEOUT_MS = 8000;

// Attributes that name other elements of the diagram by id, as a whitespace-separated list.
const ID_LIST_ATTRS = new Set(['aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-details']);

/**
 * For diagrams. Mermaid prefixes the ids it makes with the render id, but some
 * layouts (swimlane) keep a subgraph's name as its raw id. A note could then name one
 * `findBar` or `dlgSaveBtn`, and document.getElementById would find the diagram's element
 * instead of the app's. Every id that does not start with the render id gets it as a prefix,
 * and the references inside the diagram (`url(#id)`, `#id`, aria id lists) follow.
 */
function isolateDiagramIds(container, renderId) {
  const renamed = new Map();
  for (const el of container.querySelectorAll('[id]')) {
    const id = el.getAttribute('id');
    if (id.startsWith(renderId)) continue;
    renamed.set(id, `${renderId}-${id}`);
    el.setAttribute('id', `${renderId}-${id}`);
  }
  if (renamed.size === 0) return;
  for (const el of container.querySelectorAll('*')) {
    for (const attr of [...el.attributes]) {
      const value = attr.value;
      let next = value;
      if (ID_LIST_ATTRS.has(attr.name)) {
        next = value.split(/\s+/).map((token) => renamed.get(token) || token).join(' ');
      } else if (value.startsWith('#') && renamed.has(value.slice(1))) {
        next = `#${renamed.get(value.slice(1))}`;
      } else if (value.includes('url(#')) {
        next = value.replace(/url\(#([^)\s]+)\)/g, (whole, id) => (renamed.has(id) ? `url(#${renamed.get(id)})` : whole));
      }
      if (next !== value) el.setAttribute(attr.name, next);
    }
  }
}

// A <style> inside an SVG applies to the whole page. Mermaid scopes the selectors to the
// diagram's id, but it turns entities back into characters after that, so a note's themeCSS can
// end a string early and leave rules of its own. The finished sheet is therefore read by the CSS
// engine, and only what stays inside the diagram is written back: rules under its id, its
// keyframes (renamed, so a note cannot redefine one of the app's) and @media / @supports around
// them. Everything else, a page-wide at-rule included, is left out.
const STYLE_RULE = 1;
const KEYFRAMES_RULE = 7;
const GROUP_RULES = new Map([[4, '@media'], [12, '@supports']]);
const ANIMATION = /animation(?:-name)?\s*:[^;{}]*/gi;

/** The selectors of a list, or [''] when its quotes or brackets do not close. */
function splitSelectors(text) {
  const out = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i += 1;
    else if (quote) { if (c === quote) quote = ''; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
    else if (c === ',' && depth === 0) { out.push(text.slice(start, i)); start = i + 1; }
  }
  out.push(text.slice(start));
  return depth === 0 && !quote ? out : [''];
}

function keptRules(rules, own, renderId, names) {
  const out = [];
  for (const rule of rules) {
    if (rule.type === STYLE_RULE) {
      // A rule nested in it could reach outside the diagram (`:has(&) button`).
      if (!rule.cssRules?.length && splitSelectors(rule.selectorText).every((one) => own.test(one.trim()))) out.push(rule.cssText);
    } else if (rule.type === KEYFRAMES_RULE) {
      if (!/^[-\w]+$/.test(rule.name)) continue;
      names.add(rule.name);
      rule.name = `${renderId}-${rule.name}`;
      out.push(rule.cssText);
    } else if (GROUP_RULES.has(rule.type)) {
      const inner = keptRules(rule.cssRules, own, renderId, names);
      const condition = rule.conditionText ?? rule.media?.mediaText;
      if (inner.length) out.push(`${GROUP_RULES.get(rule.type)} ${condition} {\n${inner.join('\n')}\n}`);
    }
  }
  return out;
}

function scopeDiagramStyles(container, renderId) {
  const Sheet = container.ownerDocument.defaultView?.CSSStyleSheet || globalThis.CSSStyleSheet;
  const own = new RegExp(`^#${renderId}(?![-\\w])`);
  const names = new Set();
  const styles = [...container.querySelectorAll('style')];
  const kept = styles.map((style) => {
    if (!Sheet) return ''; // nothing can check it, so nothing stays
    const sheet = new Sheet();
    sheet.replaceSync(style.textContent);
    return keptRules(sheet.cssRules, own, renderId, names).join('\n');
  });
  const renameIn = (css) => css.replace(ANIMATION, (declaration) => declaration.split(/([\s,:"']+)/)
    .map((word) => (names.has(word) ? `${renderId}-${word}` : word)).join(''));
  styles.forEach((style, i) => { style.textContent = renameIn(kept[i]); });
  // A classDef animation sits on the element itself.
  if (!names.size) return;
  for (const el of container.querySelectorAll('[style]')) el.setAttribute('style', renameIn(el.getAttribute('style')));
}

export async function renderMermaid(root, { mermaid, sanitize = (s) => s, idPrefix = 'mmd', errorText = '', onDiagram = null } = {}) {
  if (!root || typeof root.querySelectorAll !== 'function' || !mermaid || typeof mermaid.render !== 'function') return root;
  const blocks = [...root.querySelectorAll('pre > code.language-mermaid')];
  for (let i = 0; i < blocks.length; i++) {
    const code = blocks[i];
    const pre = code.parentElement;
    if (!pre || pre.dataset.mermaidDone) continue;
    pre.dataset.mermaidDone = '1'; // idempotent: never re-render the same block
    const src = code.textContent || '';
    let svg;
    try {
      let timer;
      const rendered = await Promise.race([
        mermaid.render(`${idPrefix}-${i}`, src),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('mermaid-timeout')), RENDER_TIMEOUT_MS); }),
      ]).finally(() => clearTimeout(timer));
      ({ svg } = rendered);
    } catch (_) {
      pre.setAttribute('data-mermaid-error', '1'); // keep the code block as a fallback
      if (errorText) {
        const cap = root.ownerDocument.createElement('div');
        cap.className = 'mermaid-error';
        cap.textContent = errorText;
        pre.after(cap);
      }
      continue;
    }
    const div = root.ownerDocument.createElement('div');
    div.className = 'mermaid';
    div.setAttribute('dir', 'ltr'); // diagrams are LTR
    div.innerHTML = sanitize(svg);
    isolateDiagramIds(div, `${idPrefix}-${i}`);
    scopeDiagramStyles(div, `${idPrefix}-${i}`);
    if (onDiagram) onDiagram(div);
    pre.replaceWith(div);
  }
  return root;
}
