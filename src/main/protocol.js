/**
 * protocol.js — pure resolvers for qirtas:// vault assets and the
 * app:// renderer bundle. No Electron; registration glue lives in src/main/index.js.
 */

/**
 * Extract the {vaultId, rel} pair from a qirtas://vault/<vaultId>/<rel> URL, or null.
 * The id is split off the raw URL BEFORE any decoding, so a %2F inside rel can never
 * shift the segment boundary and forge a different vaultId. A literal `?`/`#` is URL
 * syntax (query/fragment), stripped per standard URL semantics before the path is
 * matched — otherwise it decodes into the filename and the request can never resolve
 * on Windows (PROT-01). An ENCODED %3F/%23 is data and survives as part of the name.
 */
function parseQirtasUrl(url) {
  if (typeof url !== 'string') return null;
  const bare = url.split(/[?#]/, 1)[0];
  const m = /^qirtas:\/\/vault\/([^/]+)\/(.+)$/i.exec(bare);
  if (!m) return null;
  const vaultId = m[1];
  let rel;
  try { rel = decodeURIComponent(m[2]); } catch (_) { rel = m[2]; }
  return { vaultId, rel };
}

/**
 * Resolve a qirtas://vault/<vaultId>/* URL to an absolute path under `root`. The caller
 * has already used the URL's vaultId to pick `root` from the set of currently-open
 * vaults; this function only re-derives `rel` from the same URL and applies the
 * containment check, unchanged from the single-vault version.
 * @returns {{path:string}|{error:'bad-url'|'unauthorized-path'}}
 */
function resolveAsset(url, root, pathmod) {
  const parsed = parseQirtasUrl(url);
  if (parsed == null) return { error: 'bad-url' };
  return resolveAssetRel(parsed.rel, root, pathmod);
}

/**
 * The containment check of resolveAsset for a vault-relative path the renderer already
 * resolved against its note (export:images).
 * @returns {{path:string}|{error:'unauthorized-path'}}
 */
function resolveAssetRel(rel, root, pathmod) {
  if (typeof rel !== 'string' || rel === '' || rel.includes('\0')) return { error: 'unauthorized-path' };
  if (!root || typeof root !== 'string') return { error: 'unauthorized-path' };
  if (pathmod.isAbsolute(rel)) return { error: 'unauthorized-path' };
  const full = pathmod.resolve(root, rel);
  const back = pathmod.relative(root, full);
  // Reject anything not strictly INSIDE root: '' = root itself (a directory, not a file);
  // a '..' SEGMENT = escapes the vault; an absolute back-path = a different drive/root.
  if (back === '' || back.split(pathmod.sep).includes('..') || pathmod.isAbsolute(back)) {
    return { error: 'unauthorized-path' };
  }
  return { path: full };
}

const ASSET_MAX_BYTES = 5 * 1024 * 1024;
const ASSET_MIME = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  // An SVG shown as an image runs no script and loads nothing; served with SVG_HEADERS.
  '.svg': 'image/svg+xml',
});
// An SVG opened on its own (not as an <img>) would be a document: it gets no script, no
// loads and no plugins.
const SVG_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:";

/** Response headers for a vault asset of `type`. */
function assetHeaders(type, size) {
  const headers = { 'content-type': type, 'content-length': String(size) };
  if (type === 'image/svg+xml') headers['content-security-policy'] = SVG_CSP;
  return headers;
}

const startsWith = (bytes, sig, at = 0) => bytes.length >= at + sig.length && sig.every((b, i) => bytes[at + i] === b);
const ascii = (text) => [...text].map((c) => c.charCodeAt(0));

/**
 * The image type the bytes say they are (magic numbers), or null. An export embeds a file only
 * when its bytes and its extension agree: a renamed file is not passed off as an image.
 */
function sniffImageType(bytes) {
  if (!bytes || typeof bytes.length !== 'number') return null;
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) return 'image/gif';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp';
  if (startsWith(bytes, ascii('ftyp'), 4)) {
    const head = String.fromCharCode(...bytes.subarray(8, Math.min(bytes.length, 64)));
    if (/avif|avis/.test(head)) return 'image/avif';
  }
  if (startsWith(bytes, ascii('BM'))) return 'image/bmp';
  if (startsWith(bytes, [0x00, 0x00, 0x01, 0x00])) return 'image/x-icon';
  // SVG is text: an <svg> root after an optional BOM, XML declaration, comments and doctype.
  let rest = Buffer.from(bytes.subarray(0, 4096)).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  const prolog = /^(?:<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE\s+svg[^>]*>)/i;
  for (let m = prolog.exec(rest); m; m = prolog.exec(rest)) rest = rest.slice(m[0].length).trimStart();
  if (/^<svg[\s>]/i.test(rest)) return 'image/svg+xml';
  return null;
}

/**
 * One image of an open vault for an export: contained (realpath), a regular file, at most
 * `maxBytes`, and of the type its extension names. Nothing outside the vault is ever read.
 * @returns {Promise<{type:string, bytes:Buffer}|{error:string}>}
 */
async function readVaultImage(rel, root, fs, pathmod, maxBytes = ASSET_MAX_BYTES) {
  const resolved = resolveAssetRel(rel, root, pathmod);
  if (resolved.error) return resolved;
  const checked = await validateAsset(resolved.path, root, fs, pathmod, maxBytes);
  if (checked.error) return checked;
  let bytes;
  try { bytes = await fs.promises.readFile(checked.path); } catch (_) { return { error: 'not-found' }; }
  if (bytes.length > maxBytes) return { error: 'file-too-large' }; // it grew after the check
  if (sniffImageType(bytes) !== checked.type) return { error: 'not-an-image' };
  return { type: checked.type, bytes };
}

async function validateAsset(candidate, root, fs, pathmod, maxBytes = ASSET_MAX_BYTES) {
  const type = ASSET_MIME[pathmod.extname(candidate).toLowerCase()];
  if (!type) return { error: 'unsupported-type' };
  try {
    const [canonicalRoot, canonicalFile] = await Promise.all([
      fs.promises.realpath(root),
      fs.promises.realpath(candidate),
    ]);
    const rel = pathmod.relative(canonicalRoot, canonicalFile);
    if (rel === '' || rel.split(pathmod.sep).includes('..') || pathmod.isAbsolute(rel)) return { error: 'unauthorized-path' };
    const stat = await fs.promises.stat(canonicalFile);
    if (!stat.isFile()) return { error: 'not-regular-file' };
    if (stat.size > maxBytes) return { error: 'file-too-large' };
    return { path: canonicalFile, type, size: stat.size };
  } catch (_) {
    return { error: 'not-found' };
  }
}

const APP_HOST = 'ui';
const APP_RENDERER_URL = 'app://ui/src/renderer/index.html';
const APP_MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
});

function parseAppUrl(url) {
  if (typeof url !== 'string') return null;
  let parsed;
  try { parsed = new URL(url); } catch (_) { return null; }
  if (parsed.protocol !== 'app:') return null;
  if (parsed.hostname !== APP_HOST) return null;
  let rel;
  try { rel = decodeURIComponent(parsed.pathname || ''); } catch (_) { rel = parsed.pathname || ''; }
  rel = rel.replace(/^\/+/, '');
  return rel || null;
}

function resolveAppAsset(url, root, pathmod, fs) {
  const rel = parseAppUrl(url);
  if (rel == null) return { error: 'bad-url' };
  if (!root || typeof root !== 'string') return { error: 'unauthorized-path' };
  if (pathmod.isAbsolute(rel)) return { error: 'unauthorized-path' };
  const full = pathmod.resolve(root, rel);
  const back = pathmod.relative(root, full);
  if (back === '' || back.split(pathmod.sep).includes('..') || pathmod.isAbsolute(back)) {
    return { error: 'unauthorized-path' };
  }
  const posixRel = back.replace(/\\/g, '/');
  if (!posixRel.startsWith('src/renderer/') && !posixRel.startsWith('resources/vendor/')) {
    return { error: 'unauthorized-path' };
  }
  // The prefix check above is purely textual, so a symlink inside an
  // allowed directory could point anywhere on disk. Mirror validateAsset's approach and
  // require the REAL paths to be contained too. Skipped when no fs is injected (the pure
  // 3-arg unit contract); the Electron caller always passes it.
  if (fs && typeof fs.realpathSync === 'function') {
    let realRoot;
    let realTarget;
    try {
      realRoot = fs.realpathSync(root);
      realTarget = fs.realpathSync(full);
    } catch (_) {
      return { error: 'unauthorized-path' }; // unreadable/absent target
    }
    const realBack = pathmod.relative(realRoot, realTarget);
    if (realBack === '' || realBack.split(pathmod.sep).includes('..') || pathmod.isAbsolute(realBack)) {
      return { error: 'unauthorized-path' };
    }
  }
  const type = APP_MIME[pathmod.extname(full).toLowerCase()];
  if (!type) return { error: 'unsupported-type' };
  return { path: full, type };
}

const APP_HTML_TYPE = 'text/html; charset=utf-8';

/**
 * Response headers for an app:// asset.
 *
 * W3C CSP3 §3.3 excludes frame-ancestors (with report-uri and sandbox) from
 * `<meta http-equiv>` delivery, so index.html cannot declare it — the renderer's framing
 * policy has to arrive as a real header on the document response.
 *
 * The gate is exact equality with the HTML MIME, never a substring test: `.js`, `.css`
 * and `.txt` are all inside the app:// allow-list and all contain "text/", and none of
 * them may carry a document policy.
 *
 * @param {string} type resolveAppAsset()'s MIME string
 * @returns {Record<string,string>}
 */
function appResponseHeaders(type) {
  return type === APP_HTML_TYPE
    ? { 'content-type': type, 'content-security-policy': "frame-ancestors 'none'" }
    : { 'content-type': type };
}

module.exports = {
  parseQirtasUrl,
  resolveAsset,
  resolveAssetRel,
  validateAsset,
  assetHeaders,
  sniffImageType,
  readVaultImage,
  APP_RENDERER_URL,
  APP_MIME,
  resolveAppAsset,
  appResponseHeaders,
};
