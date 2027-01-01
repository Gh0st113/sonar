// Cached git status for Antigravity workspaces.
import path from 'node:path';
import { parseGitStatus, repoNameOf } from '../../core/git.mjs';
import { execFileAsync } from './io.mjs';
import { getDataDir, loadState, saveState } from './store.mjs';

const GIT_TIMEOUT_MS = 3_000;
const GIT_CACHE_MS = 5_000;

const GIT_FILE = 'git-cache.json';

const memGitCache = new Map();

/**
 * A date ahead of the clock (it was set back since) is never fresh: it would stay so until that time comes.
 * @param {{ at: number } | undefined} record cache record
 * @param {number} now current time, in ms
 * @returns {boolean} true when the record is younger than GIT_CACHE_MS
 */
const isFresh = (record, now) => record?.at <= now && now - record.at < GIT_CACHE_MS;

/**
 * Remembers a record in memory, dropping entries that are no longer fresh so the map does not keep every
 * folder ever visited. The sweep runs on a miss, not on a read: on a git failure an older record remains
 * the fallback (the caller captured it before any sweep).
 * @param {string} key resolved workspace path
 * @param {{ at: number, value: * }} record cache record
 * @param {number} now current time, in ms
 */
function memSet(key, record, now) {
  for (const [k, v] of memGitCache) if (!isFresh(v, now)) memGitCache.delete(k);
  memGitCache.set(key, record);
}

/**
 * Saves a record to the disk cache, dropping entries that are no longer fresh: the file must not grow with
 * every folder ever visited, and each save would rewrite them all.
 * @param {string} key resolved workspace path
 * @param {{ at: number, value: * }} record cache record
 * @param {number} now current time, in ms
 * @param {string} dataDir sonar data directory
 */
function diskSet(key, record, now, dataDir) {
  saveState((s) => {
    const fresh = Object.fromEntries(Object.entries(s).filter(([, v]) => isFresh(v, now)));
    return { ...fresh, [key]: record };
  }, dataDir, GIT_FILE);
}

/**
 * Git status of a workspace (name, branch, detached, changed, root), from the memory cache, the disk cache
 * or three git calls; failures outside a repo are cached too.
 * @param {string | undefined} cwd working directory to inspect
 * @param {{ useDiskCache?: boolean, dataDir?: string, now?: number, runExec?: Function }} [options] cache and execution options
 * @returns {Promise<object | undefined>} repo info, undefined outside a git repository
 */
export async function getGitRepoInfo(cwd, { useDiskCache = false, dataDir = getDataDir(), now = Date.now(), runExec = execFileAsync } = {}) {
  if (!cwd) return undefined;
  const key = path.resolve(cwd);
  const mem = memGitCache.get(key);
  if (isFresh(mem, now)) return mem.value;

  if (useDiskCache) {
    const cached = loadState(dataDir, GIT_FILE)[key];
    if (isFresh(cached, now)) {
      memGitCache.set(key, cached);
      return cached.value;
    }
  }

  try {
    const opts = { cwd: key, timeout: GIT_TIMEOUT_MS, windowsHide: true, maxBuffer: 2 * 1024 * 1024 };
    // A failed status is rethrown only once all three have exited: no git child outlives this call (on Windows a
    // running child keeps its working directory locked).
    const [statusRes, rootRes, remoteRes] = await Promise.all([
      runExec('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '--branch'], opts).catch((err) => ({ err })),
      runExec('git', ['--no-optional-locks', 'rev-parse', '--show-toplevel'], opts).catch(() => ({ stdout: '' })),
      runExec('git', ['--no-optional-locks', 'config', '--get', 'remote.origin.url'], opts).catch(() => ({ stdout: '' })),
    ]);
    if (statusRes.err) throw statusRes.err;
    const st = parseGitStatus(statusRes.stdout);
    if (!st) return undefined;
    const root = rootRes.stdout.trim() || key;
    const remote = remoteRes.stdout.trim() || undefined;
    const value = {
      name: repoNameOf(remote, root) ?? path.basename(root) ?? 'repo',
      branch: st.branch,
      detached: st.detached,
      changed: st.changed,
      root,
    };
    const record = { at: now, value };
    memSet(key, record, now);
    if (useDiskCache) diskSet(key, record, now, dataDir);
    return value;
  } catch (err) {
    // Exit code 128: not a git repository. Remember it too, or every CLI prompt outside a repo spawns git again.
    if (err?.code === 128) {
      const record = { at: now, value: undefined };
      memSet(key, record, now);
      if (useDiskCache) diskSet(key, record, now, dataDir);
      return undefined;
    }
    return mem && mem.at <= now ? mem.value : undefined;
  }
}
