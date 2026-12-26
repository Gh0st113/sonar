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
    memGitCache.set(key, record);
    if (useDiskCache) {
      saveState((s) => ({ ...s, [key]: record }), dataDir, GIT_FILE);
    }
    return value;
  } catch (err) {
    // Exit code 128: not a git repository. Remember it too, or every CLI prompt outside a repo spawns git again.
    if (err?.code === 128) {
      const record = { at: now, value: undefined };
      memGitCache.set(key, record);
      if (useDiskCache) saveState((s) => ({ ...s, [key]: record }), dataDir, GIT_FILE);
      return undefined;
    }
    return mem && mem.at <= now ? mem.value : undefined;
  }
}
