// Shared Node.js I/O primitives for Antigravity: process entry checks, stdin, locking and atomic JSON files.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/** Promise-based execFile: runs a command, resolves with { stdout, stderr }. */
export const execFileAsync = promisify(execFile);

/**
 * Whether this module is the process entry point (process.argv[1] resolves to it).
 * @param {string} metaUrl import.meta.url of the module
 * @returns {boolean} true when run directly
 */
export function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(metaUrl));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(metaUrl);
  }
}

/**
 * Reads all of stdin.
 * @returns {Promise<string>} full stdin contents as utf8
 */
export async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

const LOCK_STALE_MS = 10_000;

const heldDirs = new Set();
const lockKey = (dir) => (process.platform === 'win32' ? dir.toLowerCase() : dir);
let lockWaitMs = 200;
let hurryUntil = 0;

/**
 * How long this process waits for the lock by default: short for the status line and the panel, longer for a hook
 * or a detached refresh, which have one chance to write.
 * @param {number} ms default lock wait, in ms
 */
export function setLockWait(ms) {
  lockWaitMs = ms;
}

/**
 * Runs `fn` alone among sonar's processes (panel server, hooks, status line) sharing `dir`, and returns its result.
 * Returns undefined without running it when the lock stays taken: nothing is written unprotected. After one such
 * failure the process stops waiting for a while, so a prompt is delayed only once. `fn` is synchronous.
 * @param {string} dir shared directory holding the .lock file
 * @param {Function} fn synchronous critical section
 * @param {number} [waitMs] maximum wait in ms, overrides the default
 * @returns {*} fn's result, undefined when the lock stays taken
 */
export function withLock(dir, fn, waitMs) {
  const resolved = path.resolve(dir);
  const key = lockKey(resolved);
  // Re-enter only for a directory this process already holds: a nested call on another one must take its lock.
  if (heldDirs.has(key)) return fn();
  const file = path.join(dir, '.lock');
  const token = `${process.pid} ${Math.random()}`;
  ensureDir(dir);
  const end = Date.now() + (waitMs ?? (Date.now() < hurryUntil ? 0 : lockWaitMs));
  for (let denied = 0; ;) {
    try {
      fs.writeFileSync(file, token, { flag: 'wx', mode: 0o600 });
      break;
    } catch (err) {
      // Windows answers EPERM or EACCES for a file being deleted; repeated with no lock there, the folder is read-only.
      if (['EPERM', 'EACCES'].includes(err?.code) && !fs.existsSync(file)) denied += 1;
      else if (err?.code !== 'EEXIST' && !['EPERM', 'EACCES'].includes(err?.code)) return undefined;
      if (dropStaleLock(file)) continue;
      if (denied > 3 || Date.now() >= end) {
        hurryUntil = Date.now() + 2_000;
        return undefined;
      }
      pause(5 + Math.random() * 15);
    }
  }
  heldDirs.add(key);
  try {
    return fn();
  } finally {
    heldDirs.delete(key);
    // Only its own: a lock held too long may have been dropped and taken by another process.
    if (readTextFile(file) === token) remove(file, 3);
  }
}

/**
 * A lock older than LOCK_STALE_MS was left by a killed process. Dropping it is itself exclusive, or a second process
 * that saw the same old lock could remove the new one of the first.
 * @param {string} file lock file path
 * @returns {boolean} true when the stale lock is gone
 */
function dropStaleLock(file) {
  const guard = `${file}.stale`;
  if (!isStale(file)) return false;
  try {
    fs.writeFileSync(guard, '', { flag: 'wx', mode: 0o600 });
  } catch {
    if (isStale(guard)) remove(guard);
    return false;
  }
  if (isStale(file)) remove(file);
  remove(guard);
  return !fs.existsSync(file);
}

function isStale(file) {
  try {
    // Either way: the clock may have been set back.
    return Math.abs(Date.now() - fs.statSync(file).mtimeMs) > LOCK_STALE_MS;
  } catch {
    return false;
  }
}

/**
 * Deletes a file, ignoring errors (a lock left behind goes stale).
 * @param {string} file path to delete
 * @param {number} [maxRetries] retries for transient Windows errors
 */
export function remove(file, maxRetries = 0) {
  try {
    fs.rmSync(file, { force: true, maxRetries });
  } catch { /* it goes stale */ }
}

function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Creates a directory and its parents, ignoring errors.
 * @param {string} dirPath directory to create
 */
export function ensureDir(dirPath) {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
  } catch { /* ignore */ }
}

/**
 * Reads a text file.
 * @param {string} filePath file to read
 * @returns {string | undefined} utf8 contents, undefined when unreadable
 */
export function readTextFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * Reads and parses a JSON file (BOM stripped).
 * @param {string} filePath file to read
 * @param {*} fallback value returned on any error
 * @returns {*} parsed JSON, or fallback
 */
export function readJsonFile(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

/**
 * Writes a file via a temporary file and a rename, retrying transient Windows errors.
 * @param {string} filePath destination path
 * @param {string} content file contents
 */
export function writeFileAtomic(filePath, content) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  // On Windows, renaming over a file another process is reading fails briefly with EPERM/EACCES: retry a few times.
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, filePath);
      return;
    } catch (err) {
      if (i >= 4 || (err?.code !== 'EPERM' && err?.code !== 'EACCES')) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
      pause(25);
    }
  }
}

/**
 * Writes a value as pretty-printed JSON (2-space indent, trailing newline), atomically.
 * @param {string} filePath destination path
 * @param {*} obj value to serialize
 */
export function writeJsonFile(filePath, obj) {
  writeFileAtomic(filePath, JSON.stringify(obj, null, 2) + '\n');
}
