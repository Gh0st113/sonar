// Atomic writes (unique temp file + rename), exclusive lock on the data folder, and canonical real paths.
import {
  lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { HOUR_MS } from './time.mjs';

export const LOCK_NAME = '.agreger.lock';
/** Wide lock expiry safety net in case the OS recycles the PID of an abruptly killed process. */
export const LOCK_MAX_AGE_MS = 2 * HOUR_MS;
/** Grace window so a freshly created 0-byte `wx` file is not mistaken for a corrupt lock. */
export const CORRUPT_LOCK_DELAY_MS = 5_000;
const LOCK_MAX_ATTEMPTS = 5;
const LOCK_RETRY_MS = 100;
/** Errors another process holding the file causes briefly on Windows (a reader, Defender): retryable. */
const isConcurrentAccessError = e => e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES';

let tmpCounter = 0;

/**
 * Resolves a path as stored on disk (following symlinks and restoring Windows short names and casing).
 * Non-existent trailing segments are appended as-is to the deepest existing ancestor.
 * @param {string} filePath input path
 * @returns {string} canonical resolved path
 */
export function realPath(filePath) {
  const tail = [];
  let current = resolve(filePath);
  for (;;) {
    try { return join(realpathSync.native(current), ...tail); } catch { /* not created yet, or unreadable */ }
    const parent = dirname(current);
    if (parent === current) return resolve(filePath);
    tail.unshift(basename(current));
    current = parent;
  }
}

/**
 * Computes `path.relative` between canonical real paths so equivalent spellings yield the same result.
 * @param {string} from base path
 * @param {string} to target path
 * @returns {string} relative path from `from` to `to`
 */
export const realRelative = (from, to) => relative(realPath(from), realPath(to));

/**
 * Checks whether a module is executed directly as the entry script (handling symlinks via `realpathSync`).
 * @param {string} url module `import.meta.url`
 * @returns {boolean} true if run as the main script
 */
export function isMainScript(url) {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url)); }
  catch { return resolve(process.argv[1]) === fileURLToPath(url); }
}

/** Transient rename failures are retried this many times, `RENAME_RETRY_MS` apart, before giving up. */
const RENAME_MAX_ATTEMPTS = 4;
const RENAME_RETRY_MS = 25;
/** Synchronous pause between rename attempts: Atomics.wait blocks the thread without arming a timer. */
const pauseSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Renames `tmp` over `filePath`, retrying transient concurrent-access errors: on Windows, renaming over a file a
 * reader (browser, Defender) briefly holds open fails with EPERM/EACCES/EBUSY.
 * @param {string} tmp temporary file path
 * @param {string} filePath destination file path
 * @param {function} [rename=renameSync] rename implementation, injectable for tests
 */
function renameWithRetry(tmp, filePath, rename = renameSync) {
  for (let attempt = 1; ; attempt++) {
    try {
      rename(tmp, filePath);
      return;
    } catch (e) {
      if (attempt >= RENAME_MAX_ATTEMPTS || !isConcurrentAccessError(e)) throw e;
      pauseSync(RENAME_RETRY_MS);
    }
  }
}

/**
 * Atomically writes `content` to `filePath` via a unique temp file and rename so readers never see a truncated file.
 * @param {string} filePath destination file path
 * @param {string | Buffer} content file contents to write
 * @param {function} [rename=renameSync] rename implementation, injectable for tests
 */
export function writeAtomic(filePath, content, rename = renameSync) {
  const tmp = `${filePath}.${process.pid}.${tmpCounter++}.tmp`;
  try {
    writeFileSync(tmp, content);
    renameWithRetry(tmp, filePath, rename);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch { /* best-effort cleanup if the temp file was never created */ }
    throw e;
  }
}

/**
 * Writes `content` only when the file does not already hold exactly that string: a no-op run rewrites nothing.
 * @param {string} filePath destination file path
 * @param {string} content file contents to write
 * @returns {boolean} true when the file was written, false when it already held `content`
 */
export function writeAtomicIfChanged(filePath, content) {
  try {
    if (readFileSync(filePath, 'utf8') === content) return false;
  } catch { /* missing or unreadable: write */ }
  writeAtomic(filePath, content);
  return true;
}

/**
 * Writes a JSON file only when its data changed, ignoring volatile keys such as the generation timestamp: a run that
 * found nothing new leaves the previous file (and its date) untouched.
 * @param {string} filePath destination file path
 * @param {Object} data object to write (JSON.stringify with 1-space indent, no trailing newline, as the pipeline does)
 * @param {string[]} [ignoreKeys] top-level keys excluded from the comparison
 * @returns {boolean} true when the file was written, false when the data was already there
 */
export function writeJsonAtomicIfChanged(filePath, data, ignoreKeys = []) {
  const strip = (obj) => Object.fromEntries(Object.entries(obj).filter(([k]) => !ignoreKeys.includes(k)));
  try {
    const previous = JSON.parse(readFileSync(filePath, 'utf8'));
    if (previous && typeof previous === 'object'
      && JSON.stringify(strip(previous)) === JSON.stringify(strip(data))) return false;
  } catch { /* missing, unreadable or not an object: write */ }
  writeAtomic(filePath, JSON.stringify(data, null, 1));
  return true;
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM: process exists but belongs to another user; ESRCH: process is gone
    return e.code === 'EPERM';
  }
}

function parseLock(raw) {
  if (!raw || !raw.trim()) return null;
  try {
    const obj = JSON.parse(raw);
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

function lockBusyError(dir, state) {
  const detail = state?.createdAt
    ? `PID ${state.pid}, started at ${state.createdAt}`
    : `PID ${state?.pid ?? 'unknown'}`;
  const err = new Error(`an aggregation is already running in ${dir} (${detail}): try again in a moment`);
  err.code = 'LOCK_BUSY';
  return err;
}

/**
 * Checks whether `.agreger.lock` is still present or pending deletion (`DELETE_PENDING`) in `dir`. Returns `false` if
 * `dir` itself is unreadable or `.agreger.lock` does not exist (`ENOENT`), so open errors on a read-only folder
 * surface immediately.
 * @param {string} dir data directory path
 * @param {string} lockPath full path to the lock file
 * @returns {boolean} true if the lock exists or is pending deletion
 */
function isLockPendingDeletion(dir, lockPath) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return false;
  }
  if (entries.includes(LOCK_NAME)) return true;
  try {
    lstatSync(lockPath);
    return true;
  } catch (e) {
    return isConcurrentAccessError(e);
  }
}

/**
 * Acquires an exclusive (`wx`) lock in `dir`; recovers a stale lock (dead PID, expired, or old corrupt file) via
 * atomic rename and content re-verification so another contender's lock is never deleted.
 * @param {string} dir data directory path
 * @param {{ maxAgeMs?: number, corruptDelayMs?: number }} [options] stale-lock thresholds
 * @returns {() => void} idempotent release callback
 */
export function acquireLock(
  dir,
  { maxAgeMs = LOCK_MAX_AGE_MS, corruptDelayMs = CORRUPT_LOCK_DELAY_MS } = {},
) {
  mkdirSync(dir, { recursive: true });
  const lockPath = join(dir, LOCK_NAME);
  const token = `${process.pid}-${Date.now()}-${tmpCounter++}`;
  const content = JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString(), token });

  let sawGone = false;
  for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS; attempt++) {
    try {
      writeFileSync(lockPath, content, { flag: 'wx' });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        try {
          const current = parseLock(readFileSync(lockPath, 'utf8'));
          if (current?.token !== token) return;
        } catch {
          return;
        }
        const done = `${lockPath}.${process.pid}.${tmpCounter++}.done`;
        try {
          renameSync(lockPath, done);
        } catch (e) {
          if (e.code === 'ENOENT') return;
          try { unlinkSync(lockPath); } catch { /* lock already removed */ }
          return;
        }
        try {
          const rawDone = readFileSync(done, 'utf8');
          if (parseLock(rawDone)?.token !== token) {
            try {
              writeFileSync(lockPath, rawDone, { flag: 'wx' });
            } catch { /* an even newer lock already occupies the path */ }
          }
        } catch { /* always clean up the `.done` file */ }
        try { unlinkSync(done); } catch { /* best-effort cleanup */ }
      };
    } catch (e) {
      if (e.code !== 'EEXIST') {
        if (process.platform !== 'win32' || !isConcurrentAccessError(e)) throw e;
        if (!isLockPendingDeletion(dir, lockPath)) {
          if (sawGone || attempt + 1 >= LOCK_MAX_ATTEMPTS) throw e;
          sawGone = true;
          continue;
        }
      }
    }

    let raw;
    let info;
    try {
      raw = readFileSync(lockPath, 'utf8');
      info = statSync(lockPath, { throwIfNoEntry: false });
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      if (isConcurrentAccessError(e)) throw lockBusyError(dir, null);
      throw e;
    }

    const state = parseLock(raw);
    if (state) {
      const validPid = Number.isInteger(state.pid) && state.pid > 0;
      const timestamp = Date.parse(state.createdAt);
      const expired = Number.isFinite(timestamp) && (Date.now() - timestamp) > maxAgeMs;
      if (validPid && isProcessAlive(state.pid) && !expired) {
        throw lockBusyError(dir, state);
      }
    } else {
      if (!info) continue;
      if ((Date.now() - info.mtimeMs) <= corruptDelayMs) {
        throw lockBusyError(dir, null);
      }
    }

    const stale = `${lockPath}.${process.pid}.${tmpCounter++}.stale`;
    try {
      renameSync(lockPath, stale);
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      if (isConcurrentAccessError(e)) throw lockBusyError(dir, state);
      throw e;
    }

    let rawStale;
    try {
      rawStale = readFileSync(stale, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      throw e;
    }
    if (rawStale !== raw) {
      // Another contender created a new lock between our read and rename: restore it
      try {
        writeFileSync(lockPath, rawStale, { flag: 'wx' });
      } catch { /* an even newer lock already occupies the path */ }
      try { unlinkSync(stale); } catch { /* best-effort cleanup */ }
      throw lockBusyError(dir, parseLock(rawStale));
    }
    try { unlinkSync(stale); } catch { /* best-effort cleanup of stale lock */ }
  }

  throw lockBusyError(dir, null);
}

/**
 * Runs `fn` while holding the exclusive lock on `dir`, optionally waiting up to `waitMs` if the lock is busy.
 * `CONSO_TOKENS_ATTENTE_MS` sets the default wait for click-triggered sonar updates that may collide with `--auto`.
 * @param {string} dir data directory path
 * @param {() => Promise<*> | *} fn callback executed under the lock
 * @param {{ waitMs?: number, maxAgeMs?: number, corruptDelayMs?: number }} [options] lock wait and staleness options
 * @returns {Promise<*>} resolved value of `fn`
 */
export async function withLock(
  dir, fn, { waitMs = Number(process.env.CONSO_TOKENS_ATTENTE_MS) || 0, ...options } = {},
) {
  const deadline = Date.now() + waitMs;
  let release;
  while (!release) {
    try {
      release = acquireLock(dir, options);
    } catch (e) {
      if (e.code !== 'LOCK_BUSY' || Date.now() >= deadline) throw e;
      await delay(LOCK_RETRY_MS);
    }
  }
  try {
    return await fn();
  } finally {
    release();
  }
}
