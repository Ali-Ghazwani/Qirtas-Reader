import { parseFrontMatter } from '../markdown/frontmatter.js';
import { crumbSegments, fileMeta } from './doc-meta.js';
import { parseAtxHeading, fenceAfter } from './outline.js';

const TITLE_SCAN_CHARS = 1_000_000;

const ENCODING_LABELS = new Map([
  ['utf8', 'UTF-8'],
  ['utf-8', 'UTF-8'],
  ['windows-1256', 'Windows-1256'],
  ['cp1256', 'Windows-1256'],
  ['utf16le', 'UTF-16 LE'],
  ['utf16be', 'UTF-16 BE'],
]);

// The first H1 outside fenced code, read with the shared linear heading scanner (a
// heading regex backtracks cubically on a heading with trailing whitespace).
function firstH1Text(body) {
  let fence = null; // The outline's fence rule
  for (const line of body.split('\n')) {
    const before = fence;
    fence = fenceAfter(line, fence);
    if (before || fence) continue;
    const heading = parseAtxHeading(line);
    if (heading && heading.level === 1 && heading.text) return heading.text;
  }
  return '';
}

const ASCII_PUNCT = /^[!-/:-@[-`{-~]$/;
const DELIMS = new Set(['*', '_', '~', '=', '^']); // emphasis, strike, sub, mark, sup
const blank = (c) => c === '' || /\s/u.test(c); // '': before the start or past the end
const punct = (c) => c !== '' && /[\p{P}\p{S}]/u.test(c);

// The end of the backtick run of exactly `n` that closes a code span opened before `from`, or -1.
function codeSpanEnd(text, from, n) {
  for (let j = text.indexOf('`', from); j >= 0; j = text.indexOf('`', j)) {
    let end = j;
    while (text.charAt(end) === '`') end++;
    if (end - j === n) return j;
    j = end;
  }
  return -1;
}

/**
 * A heading's inline Markdown as the plain text the Reading view shows: escapes, code
 * spans, links and images give their text; *, _, ~, = and ^ go only where they pair as markup
 * (CommonMark flanking, no intraword _), so "my_var" and "2 * 3" stay. One pass, no backtracking.
 */
function plainInline(text) {
  const parts = []; // strings, or delimiter runs { ch, n } whose n shrinks as they pair
  const openers = new Map(); // delimiter key -> stack of opening runs ('~1': a single ~, sub)
  // Text with a space ends any open sub (~x~) or sup (^x^): those hold no space (markdown.js).
  const pushText = (str) => {
    parts.push(str);
    if (/\s/u.test(str)) { openers.delete('~1'); openers.delete('^'); }
  };
  const unclosedTicks = new Set(); // backtick run lengths with no closer further on
  // The next ']' or ')' at or after a position. Each key is asked with positions that only grow,
  // so a cached answer still holds while it is not behind the position asked (-1: none left).
  const cached = new Map(); // key -> position (-1: none left)
  const next = (key, ch, from) => {
    let at = cached.has(key) ? cached.get(key) : -2;
    if (at !== -1 && at < from) { at = text.indexOf(ch, from); cached.set(key, at); }
    return at;
  };
  for (let i = 0; i < text.length;) {
    const c = text.charAt(i);
    if (c === '\\' && ASCII_PUNCT.test(text.charAt(i + 1))) {
      pushText(text.charAt(i + 1));
      i += 2;
    } else if (c === '`') {
      let n = 0;
      while (text.charAt(i + n) === '`') n++;
      const end = unclosedTicks.has(n) ? -1 : codeSpanEnd(text, i + n, n);
      if (end < 0) {
        unclosedTicks.add(n);
        pushText(text.slice(i, i + n));
        i += n;
      } else {
        let code = text.slice(i + n, end);
        if (code.length > 2 && code.charAt(0) === ' ' && code.at(-1) === ' ' && code.trim()) code = code.slice(1, -1);
        pushText(code);
        i = end + n;
      }
    } else if (c === '[' || (c === '!' && text.charAt(i + 1) === '[')) {
      const start = c === '[' ? i + 1 : i + 2;
      let end = next('bracket', ']', start);
      const inner = next('textOpen', '[', start);
      if (inner >= 0 && inner < end) end = -1; // "[a [b](c)": the link is the inner one
      const after = end >= 0 ? text.charAt(end + 1) : '';
      let tail = after === '(' ? next('paren', ')', end + 2) : -1;
      if (after === '[') { // [text][label]: a label holds no '['
        tail = next('ref', ']', end + 2);
        const open = next('refOpen', '[', end + 2);
        if (open >= 0 && open < tail) tail = -1;
      }
      if (tail < 0) {
        pushText(c);
        i += 1;
      } else {
        pushText(plainInline(text.slice(start, end)));
        i = tail + 1;
      }
    } else if (DELIMS.has(c)) {
      let n = 0;
      while (text.charAt(i + n) === c) n++;
      const before = text.charAt(i - 1);
      const afterRun = text.charAt(i + n);
      const left = !blank(afterRun) && (!punct(afterRun) || blank(before) || punct(before));
      const right = !blank(before) && (!punct(before) || blank(afterRun) || punct(afterRun));
      const canOpen = c === '_' ? left && (!right || punct(before)) : left;
      const canClose = c === '_' ? right && (!left || punct(afterRun)) : right;
      const run = { ch: c, n };
      parts.push(run);
      const key = c === '~' && n === 1 ? '~1' : c;
      const stack = openers.get(key) || [];
      if (c === '=' && n < 2) {
        // a single = is never markup
      } else if (canClose && stack.length) {
        while (run.n > 0 && stack.length) {
          const opener = stack.at(-1);
          const used = Math.min(opener.n, run.n, c === '*' || c === '_' ? 2 : opener.n);
          opener.n -= used;
          run.n -= used;
          if (opener.n === 0) stack.pop();
        }
        if (run.n > 0 && canOpen) stack.push(run);
      } else if (canOpen) {
        stack.push(run);
      }
      openers.set(key, stack);
      i += n;
    } else {
      let j = i + 1;
      while (j < text.length && !'\\`[!*_~=^'.includes(text.charAt(j))) j++;
      pushText(text.slice(i, j));
      i = j;
    }
  }
  return parts.map((part) => (typeof part === 'string' ? part : part.ch.repeat(part.n))).join('');
}

export function docTitle(content, name) {
  const whole = content == null ? '' : String(content);
  // A huge note's title is in its first pages; scanning 100 MB of lines for a missing H1 is not worth it.
  const { body } = parseFrontMatter(whole.length > TITLE_SCAN_CHARS ? whole.slice(0, TITLE_SCAN_CHARS) : whole);
  const heading = plainInline(firstH1Text(body)).trim();
  // A heading of markup characters only ("# **") names nothing: the file name stands in.
  const named = heading && !/^[*_`~=^\s]*$/u.test(heading);
  return named ? heading : String(name || '').replace(/\.(md|markdown|txt)$/i, '');
}

export function encodingLabel(meta) {
  const raw = meta && typeof meta.encoding === 'string' ? meta.encoding : 'utf8';
  return ENCODING_LABELS.get(raw.toLowerCase()) || raw.toUpperCase();
}

export function eolLabel(meta, content, mixedLabel = 'Mixed') {
  // A file with more than one ending style keeps each line's own ending on save.
  if (meta && meta.eolMixed === true) return mixedLabel;
  if (meta && (meta.eol === '\r\n' || meta.eol === '\n')) return meta.eol === '\r\n' ? 'CRLF' : 'LF';
  return /\r\n/.test(content || '') ? 'CRLF' : 'LF';
}

export function inspectorData({ file, ratio, rootName, mixedLabel }) {
  if (!file) return null;
  const meta = fileMeta(file);
  const encoding = encodingLabel(file.meta);
  return {
    title: docTitle(file.content, file.name),
    path: crumbSegments(rootName, file.path || file.name).join(' / '),
    dir: meta.dir,
    words: meta.words,
    minutes: meta.minutes,
    percent: Math.round(ratio * 100),
    encoding,
    eol: eolLabel(file.meta, file.content, mixedLabel),
    legacyEncoding: encoding !== 'UTF-8',
  };
}

function setText(doc, id, text) {
  const el = doc.getElementById(id);
  if (el) el.textContent = text;
}

function setProgressBar(doc, ratio) {
  const el = doc.getElementById('sbProgress');
  if (!el) return;
  if (ratio === null) {
    el.hidden = true;
    return;
  }
  el.style.setProperty('--p', String(Math.min(1, Math.max(0, ratio))));
  el.hidden = false;
}

export function zoomLabel(factor) {
  const value = Number(factor);
  return `${Number.isFinite(value) ? Math.round(value * 100) : 100}%`;
}

export function renderZoom(doc, factor) {
  setText(doc, 'zoomBtn', zoomLabel(factor));
}

export function renderInspectorDoc(doc, data) {
  const header = doc.getElementById('inspDoc');
  if (header) {
    header.hidden = !data;
    if (data) header.dataset.d = data.dir;
  }
  const stat = doc.getElementById('encodingStat');
  if (stat) stat.classList.toggle('warn', Boolean(data && data.legacyEncoding));
  setProgressBar(doc, data ? data.percent / 100 : null);
  if (!data) {
    setText(doc, 'propEncoding', '—');
    setText(doc, 'propEol', '—');
    setText(doc, 'encodingStat', 'UTF-8');
    return;
  }
  setText(doc, 'inspDocTitle', data.title);
  setText(doc, 'inspDocPath', data.path);
  setText(doc, 'statWords', new Intl.NumberFormat('en').format(data.words));
  setText(doc, 'statMin', String(data.minutes));
  setText(doc, 'statProgress', `${data.percent}%`);
  setText(doc, 'propEncoding', data.encoding);
  setText(doc, 'propEol', data.eol);
  setText(doc, 'encodingStat', `${data.encoding} · ${data.eol}`);
}

export function renderInspectorProgress(doc, ratio) {
  const clamped = Math.min(1, Math.max(0, ratio));
  setText(doc, 'statProgress', `${Math.round(clamped * 100)}%`);
  setProgressBar(doc, clamped);
}
