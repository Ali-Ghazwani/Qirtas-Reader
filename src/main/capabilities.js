/**
 * Main-process filesystem capability registry.
 *
 * Absolute paths never cross the preload boundary. Native picker results are
 * canonicalized here, persisted in a main-owned file, and represented to the
 * renderer by unguessable opaque IDs. Renderer settings may remember those IDs,
 * but cannot create authority by writing a path into settings.
 */

const CAPABILITY_VERSION = 1;
const CAPABILITY_ID = /^cap-[A-Za-z0-9_-]{1,128}$/;
const { atomicWriteJson, readJsonFileChecked, setAsideCorruptFile } = require('./json-store');
const { isNetworkPath } = require('./main-logic');

function isInside(child, root, path) {
  const rel = path.relative(root, child);
  return rel !== '' && !rel.split(path.sep).includes('..') && !path.isAbsolute(rel);
}

/**
 * Records indexed by path, compared in Unicode NFC. macOS hands out
 * the same name precomposed or decomposed for one file; NTFS and ext4 store both forms as two
 * different files. So a key collision alone never merges two grants: a record with another
 * spelling is reused only when `sameFile` proves both spellings reach the same file.
 */
function createPathIndex(sameFile) {
  const buckets = new Map();
  const keyOf = (p) => p.normalize('NFC');
  return {
    find(p) {
      const bucket = buckets.get(keyOf(p));
      if (!bucket) return undefined;
      return bucket.find((record) => record.path === p) || bucket.find((record) => sameFile(record.path, p));
    },
    /** `first`: this record wins a lookup over records already filed under the same path. */
    add(record, { first = false } = {}) {
      const bucket = buckets.get(keyOf(record.path));
      if (!bucket) buckets.set(keyOf(record.path), [record]);
      else if (first) bucket.unshift(record);
      else bucket.push(record);
    },
    remove(record) {
      const bucket = buckets.get(keyOf(record.path));
      const at = bucket ? bucket.indexOf(record) : -1;
      if (at < 0) return;
      bucket.splice(at, 1);
      if (!bucket.length) buckets.delete(keyOf(record.path));
    },
  };
}

function createCapabilityRegistry({ fs, path, userDataDir, randomId, now = Date.now } = {}) {
  const file = path.join(userDataDir, 'capabilities.json');
  const makeId = randomId || (() => `cap-${require('crypto').randomUUID()}`);
  const vaults = new Map();
  const documents = new Map();
  // Path indexes, so a grant lookup does not scan every record.
  const vaultsByPath = createPathIndex(sameFile);
  const documentsByPath = createPathIndex(sameFile);
  // `\/srv` and `/\srv` are UNC paths on Windows only; follow the injected path flavour.
  const windows = path.sep === '\\';
  const isNetwork = (p) => isNetworkPath(p, windows);

  // Same volume and file ID. Any doubt (a stat that fails, no file ID) means "not proven".
  function sameFile(a, b) {
    try {
      const x = fs.statSync(a, { bigint: true });
      const y = fs.statSync(b, { bigint: true });
      return x.ino != null && String(x.ino) !== '0' && x.ino === y.ino && x.dev === y.dev;
    } catch (_) {
      return false;
    }
  }

  function validRecord(record) {
    return record && typeof record === 'object' && CAPABILITY_ID.test(record.id)
      && typeof record.path === 'string' && path.isAbsolute(record.path)
      && !isNetwork(record.path);
  }

  // What the read found, and whether the file may be replaced. A file that could not be
  // read, or a damaged one that could not be moved aside, is never written over: starting
  // empty and saving would drop every grant, and the highlights stored under their ids.
  let status = null;
  let writable = true;

  function readFile() {
    return readJsonFileChecked(fs, file, (value) => !!value && value.version === CAPABILITY_VERSION);
  }

  /**
   * Adds the valid records of a read file; a record whose id is already known is kept as is.
   * A file record wins lookups by path: after a recovered read, a path granted again during
   * the outage must resolve to the id its highlights are stored under.
   */
  function absorb(parsed) {
    try {
      if (Array.isArray(parsed.vaults)) {
        for (const record of parsed.vaults) {
          if (!validRecord(record) || vaults.has(record.id)) continue;
          const kept = { id: record.id, path: record.path, generation: Number(record.generation) || 1 };
          vaults.set(kept.id, kept);
          vaultsByPath.add(kept, { first: true });
        }
      }
      if (Array.isArray(parsed.documents)) {
        for (const record of parsed.documents) {
          if (!validRecord(record) || documents.has(record.id) || !/\.(md|markdown)$/i.test(record.path)) continue;
          // validRecord only checks SHAPE. A hand-edited (or tampered)
          // registry could otherwise restore authority for a document that names an
          // unknown vault or sits outside the vault it claims. Re-validate containment
          // structurally — string level, no disk access, so an unmounted drive can never
          // shed an otherwise-valid grant.
          const vaultRef = record.vaultId != null ? vaults.get(record.vaultId) : null;
          if (record.vaultId != null && (!vaultRef || !isInside(record.path, vaultRef.path, path))) continue;
          const vaultId = CAPABILITY_ID.test(record.vaultId || '') && vaults.has(record.vaultId) ? record.vaultId : null;
          const kept = { id: record.id, path: record.path, vaultId };
          documents.set(kept.id, kept);
          documentsByPath.add(kept, { first: true });
        }
      }
    } catch (_) { /* a record list of the wrong shape adds nothing */ }
  }

  function load() {
    const read = readFile();
    status = read.status;
    // A torn file, or one written by another version (a downgrade), is kept as
    // capabilities.json.corrupt-<timestamp> and the registry starts fresh.
    if (status === 'corrupt') writable = setAsideCorruptFile(fs, file, now()) !== null;
    if (status === 'unreadable') writable = false;
    if (read.status === 'ok') absorb(read.value);
  }

  /** Throws persist-failed unless the file on disk may be replaced; retries a failed read once per call. */
  function ensureWritable() {
    if (writable) return;
    if (status === 'unreadable') {
      const read = readFile();
      if (read.status === 'unreadable') throw new Error('persist-failed');
      status = read.status;
      if (read.status === 'ok') absorb(read.value);
      if (read.status !== 'corrupt') { writable = true; return; }
    }
    // corrupt: try once more to move it aside before writing a fresh file
    if (setAsideCorruptFile(fs, file, now()) === null) throw new Error('persist-failed');
    writable = true;
  }

  function persist() {
    ensureWritable();
    // Session-only records (persistGrant:false, minted per vault read) exist for conflict
    // bookkeeping inside this run alone; serializing them would write the vault's whole
    // file listing to disk. They persist only after an explicit re-grant promotes them.
    const result = atomicWriteJson(fs, file, JSON.stringify({
      version: CAPABILITY_VERSION,
      vaults: [...vaults.values()],
      documents: [...documents.values()].filter((record) => !record.sessionOnly),
    }, null, 2));
    if (result.error) throw new Error('persist-failed');
  }

  function relocateVault(id, realPath) {
    const record = vaults.get(id);
    if (!record || typeof realPath !== 'string' || !path.isAbsolute(realPath)) return false;
    // Same UNC rejection canonical() enforces at grant time: a local directory replaced
    // by a junction/mount between sessions must not re-pin a record onto a network path
    // that validRecord would then silently drop on the next load.
    if (isNetwork(realPath)) return false;
    if (realPath === record.path) return true;
    vaultsByPath.remove(record);
    record.path = realPath;
    vaultsByPath.add(record);
    return true;
  }

  function relocateDocument(id, realPath) {
    const record = documents.get(id);
    if (!record || typeof realPath !== 'string' || !path.isAbsolute(realPath)) return false;
    if (isNetwork(realPath)) return false;
    if (realPath === record.path) return true;
    documentsByPath.remove(record);
    record.path = realPath;
    documentsByPath.add(record);
    return true;
  }

  function canonical(candidate) {
    if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) throw new Error('Invalid absolute path');
    if (isNetwork(candidate)) throw new Error('Network paths are not supported');
    // The JS realpath keeps the caller's spelling, so `c:\notes\a.md` and
    // `C:\Notes\a.md` (one file on Windows) became two grants. The native call returns the
    // name as stored on disk. It also resolves a mapped drive to its \\server path, which
    // validRecord drops on the next load, so that case keeps the drive-letter spelling.
    const real = fs.realpathSync(candidate);
    const native = typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(candidate) : real;
    return isNetwork(native) ? real : native;
  }

  function nextId() {
    for (let attempt = 0; attempt < 10; attempt++) {
      const id = makeId();
      if (!CAPABILITY_ID.test(id)) throw new Error('Invalid capability ID');
      if (!vaults.has(id) && !documents.has(id)) return id;
    }
    throw new Error('Could not allocate capability ID');
  }

  function grantVault(candidate) {
    const real = canonical(candidate);
    const stat = fs.statSync(real);
    if (!stat || !stat.isDirectory()) throw new Error('Vault must be a directory');
    const existing = vaultsByPath.find(real);
    if (existing) return { id: existing.id, name: path.basename(real), generation: existing.generation };
    const record = { id: nextId(), path: real, generation: 1 };
    vaults.set(record.id, record);
    vaultsByPath.add(record);
    try {
      persist();
    } catch (error) {
      // A grant that was not written is not kept, so asking again tries the write again.
      vaults.delete(record.id); vaultsByPath.remove(record);
      throw error;
    }
    return { id: record.id, name: path.basename(real), generation: record.generation };
  }

  function grantDocument(candidate, { vaultId = null, persistGrant = true } = {}) {
    const real = canonical(candidate);
    if (!/\.(md|markdown)$/i.test(real)) throw new Error('Document must be Markdown');
    const stat = fs.statSync(real);
    if (!stat || !stat.isFile()) throw new Error('Document must be a regular file');
    if (vaultId != null) {
      const vault = vaults.get(vaultId);
      if (!vault || !isInside(real, vault.path, path)) throw new Error('Document must be inside vault');
    }
    const existing = documentsByPath.find(real);
    if (existing) {
      let changed = false;
      // Only a PERSISTED grant may convert a standalone record into a
      // vault-owned one. The per-read session lane (persistGrant:false, every vault
      // file) must not merge vaultId: closing the folder would then flip the still-open
      // standalone tab's authority to a closed vault, and its autosave would die
      // silently. Session reads keep the record's own identity; the documentGrant
      // merge in ipc-controller accepts either lane.
      const before = { vaultId: existing.vaultId, sessionOnly: existing.sessionOnly };
      if (persistGrant && vaultId && !existing.vaultId) { existing.vaultId = vaultId; changed = true; }
      if (persistGrant && existing.sessionOnly) { existing.sessionOnly = false; changed = true; }
      if (changed && persistGrant) {
        try { persist(); } catch (error) { Object.assign(existing, before); throw error; }
      }
      return { id: existing.id, name: path.basename(real), vaultId: existing.vaultId };
    }
    const record = { id: nextId(), path: real, vaultId };
    if (!persistGrant) record.sessionOnly = true;
    documents.set(record.id, record);
    documentsByPath.add(record);
    if (persistGrant) {
      try { persist(); } catch (error) { documents.delete(record.id); documentsByPath.remove(record); throw error; }
    }
    return { id: record.id, name: path.basename(real), vaultId };
  }

  function resolveVault(id) {
    const record = typeof id === 'string' ? vaults.get(id) : null;
    return record ? { ...record } : null;
  }

  function resolveDocument(id) {
    const record = typeof id === 'string' ? documents.get(id) : null;
    return record ? { ...record } : null;
  }

  // Without pruning the registry would keep every path ever granted, forever.
  // Prune to what settings still reference (recents + lastSession); returns counts.
  function prune({ keepVaultIds, keepDocumentIds } = {}) {
    ensureWritable(); // never drop records from a registry that was not read
    const keepV = keepVaultIds instanceof Set ? keepVaultIds : new Set(keepVaultIds || []);
    const keepD = keepDocumentIds instanceof Set ? keepDocumentIds : new Set(keepDocumentIds || []);
    let removedVaults = 0;
    let removedDocuments = 0;
    for (const [id, record] of [...vaults.entries()]) {
      if (keepV.has(id)) continue;
      vaults.delete(id); vaultsByPath.remove(record); removedVaults++;
    }
    for (const [id, record] of [...documents.entries()]) {
      if (record.vaultId && keepV.has(record.vaultId)) continue;
      if (!record.vaultId && keepD.has(id)) continue;
      documents.delete(id); documentsByPath.remove(record); removedDocuments++;
    }
    persist();
    return { removedVaults, removedDocuments };
  }

  load();
  /** Promote session-only documents to persisted grants in ONE atomic write. */
  function promoteDocuments(ids) {
    const promoted = [];
    for (const id of ids || []) {
      const record = documents.get(id);
      if (record && record.sessionOnly) {
        record.sessionOnly = false;
        promoted.push(record);
      }
    }
    const changed = promoted.length > 0;
    if (changed) {
      try { persist(); } catch (error) { for (const record of promoted) record.sessionOnly = true; throw error; }
    }
    return { changed };
  }

  return {
    grantVault,
    grantDocument,
    promoteDocuments,
    resolveVault,
    resolveDocument,
    relocateVault,
    relocateDocument,
    prune,
    listVaults: () => [...vaults.values()].map((record) => ({ ...record })),
    listDocuments: () => [...documents.values()].map((record) => ({ ...record })),
    flush: persist,
    file,
  };
}

module.exports = { createCapabilityRegistry, isInside };
