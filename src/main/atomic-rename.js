/**
 * atomic-rename.js — the one atomic writer main uses for notes, exports and its own JSON
 * files: write a temp file, flush it, then rename it onto the target, and try the
 * rename again when the target is held for a moment.
 *
 * On Windows a file that another process has open cannot be replaced: antivirus, a sync
 * client (OneDrive, Dropbox) or the search indexer hold a note for a few milliseconds
 * right after it changes, and the rename fails with EPERM, EBUSY or EACCES. One attempt
 * turned that moment into a failed save. The rename is retried a few times over at most
 * 370 ms; only then is the file reported as locked.
 *
 * The wait is synchronous because the writers are (writeFileSync, renameSync): it blocks
 * the main process, but only after a rename has already failed, and for a bounded time.
 * `fs` and `sleep` are parameters so unit tests drive this with fakes and without waiting.
 */

const nodeCrypto = require('crypto');

const RETRY_DELAYS_MS = [20, 50, 100, 200];
// A temp file older than this was orphaned by a crash between its write and its rename;
// every sweeper uses the same age, so a writer's in-flight temp is never swept.
const STALE_TEMP_AGE_MS = 60 * 60 * 1000;
const LOCK_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** True for the errors a held (or read-only) target gives. */
function isLockError(error) {
  return !!error && LOCK_CODES.has(error.code);
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * fs.renameSync with retries on a held target. Throws the last error when it does not
 * succeed; any other error is thrown at once.
 */
function renameWithRetry(fs, from, to, { sleep = sleepSync } = {}) {
  let attempt = 0;
  for (;;) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      if (!isLockError(error) || attempt >= RETRY_DELAYS_MS.length) throw error;
      sleep(RETRY_DELAYS_MS.at(attempt));
      attempt += 1;
    }
  }
}

/**
 * Atomically replace a destination with text or binary data.
 * @returns {{ok:true}|{error:'read-only'|'locked'|'enospc'|'gone'|'write-failed'}} `read-only`:
 *   The target has no write bit. `locked`: the target stayed held by another program
 *   Through every retry.
 */
function atomicWriteFile(fs, absPath, data, encoding, { sleep } = {}) {
  const tmp = `${absPath}.tmp-${nodeCrypto.randomUUID()}`;
  let mode = null;
  try {
    const stat = fs.statSync(absPath);
    if (stat && typeof stat.mode === 'number') mode = stat.mode & 0o7777;
  } catch (_) { /* new file — default mode */ }
  // rename() needs only the folder's write permission, so on Linux and macOS it replaced
  // a read-only file. The mode bits decide, not access(): root passes every access() check,
  // and Windows reports its read-only attribute as these same bits.
  if (mode != null && (mode & 0o222) === 0) return { error: 'read-only' };
  try {
    const options = encoding === undefined ? { flag: 'wx' } : { encoding, flag: 'wx' };
    fs.writeFileSync(tmp, data, options);
    // Re-apply the target's mode so a 0600 note does not widen to the umask default via
    // the fresh temp file. On Windows chmod only toggles the read-only bit (the rename
    // below tolerates it); a failed chmod is best-effort and never blocks the write.
    // The mode is set through the descriptor, and the open does not follow a link: another
    // user of a shared folder could swap the temp for a link, and a chmod by name would
    // then change the file it points to.
    const byDescriptor = typeof fs.fchmodSync === 'function';
    if (fs.fsyncSync) {
      try {
        const fd = fs.openSync(tmp, fs.constants ? fs.constants.O_RDWR | (fs.constants.O_NOFOLLOW || 0) : 'r+');
        try {
          if (byDescriptor && mode != null) {
            try { fs.fchmodSync(fd, mode); } catch (_) { /* best effort */ }
          }
          fs.fsyncSync(fd);
        } finally { fs.closeSync(fd); }
      } catch (_) { /* best effort */ }
    }
    if (!byDescriptor && mode != null && typeof fs.chmodSync === 'function') {
      try { fs.chmodSync(tmp, mode); } catch (_) { /* best effort */ }
    }
    renameWithRetry(fs, tmp, absPath, sleep ? { sleep } : undefined);
    return { ok: true };
  } catch (e) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
    if (isLockError(e)) return { error: 'locked' };
    if (e && e.code === 'ENOSPC') return { error: 'enospc' };
    if (e && e.code === 'ENOENT') return { error: 'gone' };
    return { error: 'write-failed' };
  }
}

module.exports = { atomicWriteFile, STALE_TEMP_AGE_MS };
