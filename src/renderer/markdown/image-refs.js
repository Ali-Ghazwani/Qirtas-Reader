/**
 * image-refs.js — where a note's `<img src>` points inside its vault. Reading mode turns these
 * paths into qirtas:// URLs (app.js rewriteVaultImages); an export asks main for the same files
 * (export:images) and embeds them. Pure: no DOM, no state.
 */

/** Collapse `.`/`..` segments of a slash path; null when it climbs above its start. */
export function normalizeRel(p) {
  const parts = [];
  for (const seg of String(p || '').split(/[\\/]+/)) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (!parts.length) return null; parts.pop(); continue; }
    parts.push(seg);
  }
  return parts.join('/');
}

/** The vault-relative folder of a note at `notePath` ('' at the vault's top). */
export function noteDirOf(notePath) {
  return normalizeRel(String(notePath || '').replace(/[^\\/]*$/, '')) || '';
}

// Resolve a raw <img> src against the note's directory → vault-relative path, or
// null when it should be left untouched (already a scheme/absolute/anchor).
export function vaultRelImage(src, noteDir) {
  src = String(src || '');
  if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//') || src.startsWith('/') || src.startsWith('#')) return null;
  const rel = normalizeRel((noteDir ? noteDir + '/' : '') + src);
  return rel || null;
}

const decodeSegment = (seg) => { try { return decodeURIComponent(seg); } catch (_) { return seg; } };

/**
 * The file an `<img src>` names in the vault, as a literal path (each segment percent-decoded
 * once, as the qirtas:// handler decodes the URL Reading mode builds), or null. The query and
 * fragment are URL syntax, not part of the name.
 */
export function vaultImagePath(src, noteDir) {
  const bare = String(src || '').split(/[?#]/, 1)[0];
  const rel = vaultRelImage(bare, noteDir);
  if (!rel) return null;
  const literal = rel.split('/').map(decodeSegment).join('/');
  return literal.includes('\0') ? null : normalizeRel(literal) || null;
}
