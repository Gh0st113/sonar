// Antigravity quota parsing and settlement, plus `agy usage` execution, caching and background measurement.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { H, isNumber } from '../../core/format.mjs';
import { execFileAsync, withLock, writeJsonFile } from './io.mjs';
import { USAGE_FILE, getDataDir, loadState, saveState } from './store.mjs';

const USAGE_TIMEOUT_MS = 10_000;
const USAGE_CACHE_MS = 60_000;

/**
 * While a quota is in use, `agy usage` answers from two counters in turn, the second one lower by up to 0.95 point
 * (367 dips measured over 4 days). A smaller figure within this margin is that, not a drop.
 */
const DIP = 2;

function normalizeWindowKind(windowOrId) {
  const s = String(windowOrId ?? '').trim().toLowerCase();
  if (s === '5h' || s === 'five_hour' || /(?:^|[-_])5h$/.test(s)) return 'five_hour';
  if (s === 'weekly' || s === '7d' || s === 'seven_day' || /(?:^|[-_])(weekly|7d)$/.test(s)) return 'seven_day';
  return s || 'unknown';
}

/**
 * A number, also written as text.
 * @param {*} x raw value
 * @returns {*} a non-blank text converted to a number (NaN when it is not one), x itself otherwise
 */
const num = (x) => (typeof x === 'string' && x.trim() ? Number(x) : x);

function normalizeResetTime(raw) {
  if (!raw) return undefined;
  const n = num(raw);
  // A number under 1e12 is in seconds: in milliseconds it would be before 2001.
  const ms = isNumber(n) ? (n < 1e12 ? n * 1000 : n) : Date.parse(String(raw));
  // Antigravity emits 1970-01-01T00:00:00Z for an unused 5h window: omit resetsAt so pace() does not mark it "reset".
  // Past 8.64e15 a date does not exist, and toISOString() would throw.
  if (!isNumber(ms) || ms <= 0 || ms > 8.64e15) return undefined;
  return new Date(ms).toISOString();
}

function normalizeBucket(bucket, fallbackId, fetchedAt = Date.now()) {
  if (!bucket || typeof bucket !== 'object') return undefined;
  const id = String(bucket.id ?? fallbackId ?? '').trim();
  const rem = num(bucket.remaining_fraction ?? bucket.remainingFraction);
  const used = num(bucket.percentUsed ?? bucket.used_percentage);
  const resetsAt = normalizeResetTime(bucket.reset_time ?? bucket.resetTime ?? bucket.resetsAt);
  let percentUsed;
  if (isNumber(rem)) {
    percentUsed = Math.round(Math.max(0, Math.min(100, (1 - rem) * 100)) * 100) / 100;
  } else if (isNumber(used)) {
    percentUsed = Math.max(0, Math.min(100, used));
  } else if (bucket.disabled === true || (rem == null && used == null && resetsAt && Date.parse(resetsAt) > fetchedAt)) {
    // Proto3 omits a 0.0 remaining_fraction on the wire: an exhausted window keeps only its future reset_time. An
    // unreadable figure says nothing.
    percentUsed = 100;
  } else {
    return undefined;
  }
  const kind = normalizeWindowKind(bucket.window || id);
  return {
    id: id || kind,
    kind,
    percentUsed,
    ...(resetsAt ? { resetsAt } : {}),
    ...(bucket.name ? { label: String(bucket.name) } : {}),
  };
}

/**
 * The pool a counter id names, the same for `agy usage` and the status line: `gemini-weekly` → `gemini`,
 * `gemini-image-5h` → `gemini-image`. A counter of another window (`gemini-daily`) only tells its family, and nothing when
 * `exact` is asked.
 * @param {string | undefined} id counter id
 * @param {boolean} [exact] true to get a pool only when the id names one exactly
 * @returns {string | undefined} the pool or family name, undefined when the id says nothing usable
 */
function poolOf(id, exact = false) {
  const s = String(id ?? '').trim().toLowerCase();
  const family = /^(gemini|3p)/.exec(s)?.[1];
  const pool = s.replace(/[-_](5h|five_hour|weekly|7d|seven_day)$/, '');
  if (family && pool !== s) return pool.replaceAll('_', '-');
  return exact ? undefined : family;
}

const slug = (name) => String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function inferGroupId(name, buckets) {
  const pick = (exact) => buckets.map((b) => poolOf(b?.id, exact)).filter(Boolean)
    .sort((a, b) => a.length - b.length || (a < b ? -1 : 1))[0];
  const pool = pick(true) ?? pick(false);
  if (pool) return pool;
  const n = String(name ?? '').toLowerCase();
  if (n.includes('gemini')) return 'gemini';
  if (n.includes('claude') || n.includes('gpt')) return '3p';
  return slug(n) || 'other';
}

/**
 * Gives each group its own id. When two share one, the group whose 5h or weekly counter names it keeps it, then the first
 * by name: never the order of the answer, which would swap two series in the log.
 * @param {Array} groups parsed groups, mutated in place
 * @returns {Array} the same groups, with unique ids
 */
function separateIds(groups) {
  const named = (g) => (g.quotas.some((q) => poolOf(q.id, true) === g.id) ? 0 : 1);
  const taken = new Set();
  for (const g of [...groups].sort((a, b) => named(a) - named(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (taken.has(g.id)) g.id = [g.id, slug(g.name)].filter(Boolean).join('-');
    while (taken.has(g.id)) g.id += '-2';
    taken.add(g.id);
  }
  return groups;
}

/**
 * Parses output of `agy usage --json` (full wrapper or inner `data` object).
 * @param {string | Object} raw raw JSON text or already-parsed object
 * @param {number} [fetchedAt] measurement time, in ms
 * @returns {{ groups: Array, fetchedAt: number } | undefined} the parsed usage, undefined when unreadable
 */
export function parseAgyUsage(raw, fetchedAt = Date.now()) {
  let obj = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  if (!obj || typeof obj !== 'object') return undefined;
  const data = obj.command?.data ?? obj.data ?? obj;
  const rawGroups = Array.isArray(data?.groups) ? data.groups : undefined;
  if (!rawGroups) return undefined;

  const groups = [];
  for (const g of rawGroups) {
    if (!g || typeof g !== 'object') continue;
    const buckets = Array.isArray(g.buckets) ? g.buckets : [];
    const quotas = buckets
      .map((b) => normalizeBucket(b, undefined, fetchedAt))
      .filter(Boolean);
    if (quotas.length === 0) continue;
    groups.push({
      id: inferGroupId(g.name, buckets),
      name: String(g.name ?? ''),
      description: g.description ? String(g.description) : undefined,
      quotas,
    });
  }
  if (groups.length === 0) return undefined;
  return { groups: separateIds(groups), fetchedAt };
}

/**
 * A figure measured at `at` ([used, reset time]), given the one before it. In the same window, one that only dipped (see
 * DIP) gives way to it; a larger drop is a reset. The reset time moves by a minute now and then, and one of the two
 * counters may leave it out: the window is then the one the other names, if still open.
 * @param {number} used percent used by the new measurement
 * @param {string | undefined} resetsAt reset time of the new measurement
 * @param {number} oldUsed percent used by the previous measurement
 * @param {string | undefined} oldResetsAt reset time of the previous measurement
 * @param {number} at time of the new measurement, in ms
 * @returns {[number, string | undefined]} the [used, resetsAt] pair to display
 */
export function steady(used, resetsAt, oldUsed, oldResetsAt, at) {
  const [end, oldEnd] = [Date.parse(resetsAt ?? ''), Date.parse(oldResetsAt ?? '')];
  const same = resetsAt && oldResetsAt ? Math.abs(end - oldEnd) < H : end > at || oldEnd > at;
  if (!same || oldUsed - used >= DIP) return [used, resetsAt];
  return used <= oldUsed ? [oldUsed, oldResetsAt ?? resetsAt] : [used, resetsAt ?? oldResetsAt];
}

/**
 * `next` with each figure that only dipped put back to the one measured before, for a steady display.
 * @param {{ groups: Array, fetchedAt: number }} next new measurement
 * @param {{ groups: Array } | undefined} prev previous measurement
 * @returns {{ groups: Array, fetchedAt: number }} the settled measurement
 */
export function settleUsage(next, prev) {
  const before = Array.isArray(prev?.groups) ? prev.groups : [];
  const settle = (q, old) => {
    const p = Array.isArray(old) ? old.find((x) => x?.kind === q.kind && x.id === q.id) : undefined;
    if (!p) return q;
    const [percentUsed, resetsAt] = steady(q.percentUsed, q.resetsAt, p.percentUsed, p.resetsAt, next.fetchedAt);
    return { ...q, percentUsed, ...(resetsAt ? { resetsAt } : {}) };
  };
  return {
    ...next,
    groups: next.groups.map((g) => {
      const old = before.find((x) => x?.id === g.id)?.quotas;
      return { ...g, quotas: g.quotas.map((q) => settle(q, old)) };
    }),
  };
}

/**
 * Parses `quota` map from `agy` CLI statusLine stdin JSON:
 * { "gemini-weekly": { remaining_fraction: 0.93, reset_time: "..." }, "gemini-5h": { ... } }
 * @param {Object} quotaObj the quota map keyed by counter id
 * @param {number} [fetchedAt] measurement time, in ms
 * @returns {{ groups: Array, fetchedAt: number } | undefined} the parsed usage, undefined when empty or invalid
 */
export function parseStatusLineQuota(quotaObj, fetchedAt = Date.now()) {
  if (!quotaObj || typeof quotaObj !== 'object' || Array.isArray(quotaObj)) return undefined;
  const byGroup = new Map();
  for (const [id, entry] of Object.entries(quotaObj)) {
    const q = normalizeBucket({ ...entry, id }, id, fetchedAt);
    if (!q) continue;
    const lower = id.toLowerCase();
    const gid = poolOf(id) ?? (lower.includes('claude') || lower.includes('gpt') ? '3p' : 'default');
    if (!byGroup.has(gid)) {
      const name = gid === 'gemini' ? 'Gemini Models' : gid === '3p' ? 'Claude and GPT models' : gid === 'default' ? 'Quota' : gid;
      byGroup.set(gid, { id: gid, name, quotas: [] });
    }
    byGroup.get(gid).quotas.push(q);
  }
  const groups = [...byGroup.values()].filter((g) => g.quotas.length > 0);
  if (groups.length === 0) return undefined;
  return { groups, fetchedAt };
}

function findAgyBinary() {
  if (process.env.SONAR_AGY_BIN) return process.env.SONAR_AGY_BIN;
  const win = process.platform === 'win32';
  // GUI child processes do not always inherit the installer's directory in PATH: try the known install paths first.
  const candidates = [
    path.join(os.homedir(), '.local', 'bin', win ? 'agy.exe' : 'agy'),
    ...(win && process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe')] : []),
  ];
  for (const bin of candidates) {
    try {
      if (fs.statSync(bin).isFile()) return bin;
    } catch { /* next candidate */ }
  }
  return 'agy';
}

let inFlightUsage = null;

const DISABLE_AUTO_UPDATE_ENV = 'AGY_CLI_DISABLE_AUTO_UPDATE';

/**
 * Avoid waking agy's detached auto-updater every 15 min (which flashes Windows Terminal on Windows
 * despite windowsHide: true). Filter case-insensitively so Windows env objects never hold duplicate keys.
 * @returns {Object} the environment for the `agy usage` child process
 */
function usageChildEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.toUpperCase() !== DISABLE_AUTO_UPDATE_ENV) env[k] = v;
  }
  env[DISABLE_AUTO_UPDATE_ENV] = 'true';
  return env;
}

/**
 * Dates ahead of the clock (it was set back since) are never recent, nor newer than a measurement made now.
 * @param {number | undefined} at measurement time, in ms
 * @param {number} now current time, in ms
 * @param {number} maxAgeMs maximum age to still count as recent, in ms
 * @returns {boolean} true when the measurement is recent
 */
const isRecent = (at, now, maxAgeMs) => at <= Date.now() && now - at < maxAgeMs;
/**
 * Whether a measurement is at least as recent as a reference time; one dated in the future never is.
 * @param {number | undefined} at measurement time, in ms
 * @param {number} now reference time, in ms
 * @returns {boolean} true when the measurement was made at or after `now` and not in the future
 */
export const isSince = (at, now) => at >= now && at <= Date.now();

/**
 * Measures the quotas by running `agy usage --json`, with caching, failure backoff and in-flight deduplication.
 * @param {Object} [options] fetch options
 * @param {boolean} [options.force] ignore the cached measurement and any recent failure
 * @param {number} [options.maxAgeMs] maximum age of a cached measurement, in ms
 * @param {string} [options.dataDir] Sonar data folder
 * @param {number} [options.now] current time, in ms
 * @param {function} [options.runExec] executable runner, injectable for tests
 * @returns {Promise<Object>} the usage measurement, with fromCache and possibly error set
 */
export async function fetchAgyUsage({
  force = false, maxAgeMs = USAGE_CACHE_MS, dataDir = getDataDir(), now = Date.now(), runExec = execFileAsync,
} = {}) {
  const st = loadState(dataDir, USAGE_FILE);
  if (!force && st.usage?.groups?.length && isRecent(st.usage.fetchedAt, now, maxAgeMs)) {
    return { ...st.usage, fromCache: true };
  }
  // The panel asks every 10 s: a failing `agy` is not started again at once.
  if (!force && isRecent(st.failedAt, now, maxAgeMs)) return { groups: [], ...st.usage, fromCache: true, error: st.lastUsageError };
  // A forced one too: it has just started.
  if (inFlightUsage) return inFlightUsage;

  const run = (async () => {
    try {
      const bin = findAgyBinary();
      const { stdout } = await runExec(bin, ['usage', '--json'], {
        timeout: USAGE_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
        env: usageChildEnv(),
      });
      const parsed = parseAgyUsage(stdout, now);
      if (!parsed?.groups?.length) throw Object.assign(new Error(), { code: 'unreadable answer' });
      let usage = settleUsage(parsed, st.usage);
      saveState((cur) => {
        // Another process may have measured in the meantime: the later figures win.
        const late = isSince(cur.usage?.fetchedAt, now + 1);
        usage = late ? cur.usage : settleUsage(parsed, cur.usage);
        return late ? cur : { ...cur, usage, lastUsageError: undefined };
      }, dataDir, USAGE_FILE);
      return { ...usage, fromCache: false };
    } catch (err) {
      // The panel shows this and the model may read it: no command line, which holds the user's folder.
      // Node starts no .cmd or .bat file without a shell. The panel only shows a message that starts with "agy ".
      const script = err?.code === 'EINVAL' && /\.(cmd|bat)$/i.test(process.env.SONAR_AGY_BIN ?? '');
      const msg = script ? 'agy not started: SONAR_AGY_BIN must name agy.exe, not a .cmd or .bat file'
        : err?.code === 'ENOENT' ? 'agy CLI not found' : err?.killed ? 'agy usage timed out' : `agy usage failed (${err?.code ?? err?.name ?? 'error'})`;
      saveState((cur) => ({ ...cur, lastUsageError: msg, failedAt: now }), dataDir, USAGE_FILE);
      return st.usage ? { ...st.usage, fromCache: true, error: msg } : { groups: [], fetchedAt: undefined, error: msg };
    }
  })();

  // Cleared from outside: `agy` can fail before any wait, that is before this line.
  inFlightUsage = run.finally(() => { inFlightUsage = null; });
  return inFlightUsage;
}

/**
 * Starts a measurement of every pool in the background, unless one was made or tried less than `minAgeMs` ago. The attempt
 * is written down first, under the lock: one process starts it, and a failing `agy` is not started again at once.
 * @param {string} dataDir Sonar data folder
 * @param {number} now current time, in ms
 * @param {number} [minAgeMs] minimum age since the last measurement or attempt, in ms
 * @param {function} [start] process starter, injectable for tests
 */
export function measureInBackground(dataDir, now, minAgeMs = USAGE_CACHE_MS, start = spawn) {
  try {
    const due = withLock(dataDir, () => {
      const st = loadState(dataDir, USAGE_FILE);
      if ([st.usage?.fetchedAt, st.lastAttemptAt].some((at) => isRecent(at, now, minAgeMs))) return false;
      writeJsonFile(path.join(dataDir, USAGE_FILE), { ...st, lastAttemptAt: now });
      return true;
    });
    if (!due) return;
    const script = fileURLToPath(new URL('../bin/refresh-usage.mjs', import.meta.url));
    const child = start(process.execPath, [script, `--data-dir=${dataDir}`], {
      detached: true, stdio: 'ignore', windowsHide: true,
    });
    // A launch failure (EAGAIN, EMFILE…) arrives as an async 'error' event that try/catch cannot see: fail open.
    child.on('error', () => {});
    child.unref();
  } catch { /* never fail the host */ }
}
