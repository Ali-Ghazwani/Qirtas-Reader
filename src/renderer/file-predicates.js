/**
 * file-predicates.js — renderer-side file-type predicates.
 *
 * The strict CSP loads the renderer as raw ES modules, so it cannot require()
 * the CommonJS main-process `main-logic.js`. This is the renderer's single source of
 * truth for the drag-drop filter; keep the extension sets in lockstep with
 * main-logic.js (covered by paired tests). Drag-drop accepts .md/.markdown/.txt.
 * Also the new-note name (nextUntitledName) and the wikilink resolver (resolveWikilink).
 */

import { normalizeArabic } from './components/text-normalize.js';

const DROPPABLE_EXT = /\.(md|markdown|txt)$/i;

export function isDroppableFile(name) {
  return typeof name === 'string' && DROPPABLE_EXT.test(name);
}

/**
 * Name for a new, unsaved note (Ctrl+N): the first free one of Untitled.md, Untitled-1.md,
 * Untitled-2.md, …. Counting open "Untitled*" files instead made the new name collide
 * with a surviving one after a tab was closed. File systems here are case-insensitive, so names
 * are compared in lower case.
 * @param {Iterable<string>} [openNames]  the names of the notes that are open now
 * @param {string} [base]  the name in the interface language ("Untitled", "بلا عنوان")
 * @returns {string}
 */
export function nextUntitledName(openNames, base = 'Untitled') {
  const stem = typeof base === 'string' && base.trim() ? base.trim() : 'Untitled';
  const taken = new Set();
  if (openNames) for (const name of openNames) if (typeof name === 'string') taken.add(name.toLowerCase());
  let name = `${stem}.md`;
  for (let n = 1; taken.has(name.toLowerCase()); n++) name = `${stem}-${n}.md`;
  return name;
}

// ── Wikilinks ([[target]]) ────────────────────────────────────────────────────
// The note extensions main lists in a folder (main-logic.js isVaultFile), in any case.
const NOTE_EXT = /\.(md|markdown)$/i;
const DRIVE_OR_UNC = /^(?:[a-z]:|\/\/)/i;

/** A name or path as links compare it: lower case, Arabic folded (tashkeel, tatweel, alef forms). */
function linkKey(text) {
  return normalizeArabic(String(text).toLowerCase());
}

/**
 * Walk `segments` from the folder `base` (segment list): '.' stays, '..' goes up. null when a
 * segment is empty or '..' would leave the root.
 */
function walkPath(base, segments) {
  const stack = [...base];
  for (const segment of segments) {
    if (segment === '') return null;
    if (segment === '.') continue;
    if (segment === '..') {
      if (!stack.length) return null;
      stack.pop();
    } else {
      stack.push(segment);
    }
  }
  return stack.length ? stack.join('/') : null;
}

/**
 * The open note a wikilink points at: an index into `files`, or -1.
 *  - [[name]] (no folder): the note of that name, the extension optional; "-" may stand for a
 *    space. A note in the linking note's vault (open folder) wins, then the first one open.
 *    A loose note has no folder: from it, [[./x]] finds another loose note named x.
 *  - [[./x]], [[../x]]: relative to the linking note's folder, in its vault.
 *  - [[dir/x]]: from the vault root, the linking note's vault first, then the other open vaults;
 *    if none, relative to the linking note's folder. [[/dir/x]]: from the root only.
 *    No partial-path match, and "-" is not read as a space in a path.
 * Paths use "/" or "\"; case and Arabic vocalization are ignored, as for names.
 * @param {string} target  the link target as written
 * @param {Array<{name:string, path?:string, vaultId?:string|null}>} files  the open notes
 * @param {number|null} activeIndex  the note the link is written in
 */
export function resolveWikilink(target, files, activeIndex) {
  const list = Array.isArray(files) ? files : [];
  const raw = String(target || '').trim().replace(/\\/g, '/');
  const active = Number.isInteger(activeIndex) && activeIndex >= 0 ? list.at(activeIndex) || null : null;
  const activeVault = (active && active.vaultId) || null;
  const sameVault = (f) => ((f && f.vaultId) || null) === activeVault;
  const firstOf = (matches) => {
    let idx = activeVault ? list.findIndex((f) => sameVault(f) && matches(f)) : -1;
    if (idx < 0) idx = list.findIndex(matches);
    return idx;
  };
  if (!raw.includes('/')) {
    const t = linkKey(raw.replace(NOTE_EXT, ''));
    return firstOf((f) => {
      const n = linkKey(String(f.name || '').replace(NOTE_EXT, ''));
      return n === t || n === t.replace(/-/g, ' ');
    });
  }
  if (DRIVE_OR_UNC.test(raw)) return -1;
  const segments = raw.split('/');
  segments.push(segments.pop().replace(NOTE_EXT, ''));
  const pathKey = (f) => linkKey(String(f.path || f.name || '').replace(/\\/g, '/').replace(NOTE_EXT, ''));
  const activePath = active ? String(active.path || active.name || '').replace(/\\/g, '/') : '';
  const activeDir = activePath.includes('/') ? activePath.split('/').slice(0, -1) : [];
  const inActiveFolder = () => {
    const relative = walkPath(activeDir, segments);
    if (relative === null) return -1;
    const key = linkKey(relative);
    return list.findIndex((f) => sameVault(f) && pathKey(f) === key);
  };
  if (segments[0] === '.' || segments[0] === '..') return inActiveFolder();
  const rooted = raw.startsWith('/'); // [[/dir/x]]: from the root only
  const fromRoot = walkPath([], rooted ? segments.slice(1) : segments);
  if (fromRoot === null) return -1;
  const rootKey = linkKey(fromRoot);
  const idx = firstOf((f) => !!f.vaultId && pathKey(f) === rootKey);
  return idx >= 0 || rooted ? idx : inActiveFolder();
}
