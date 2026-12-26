// Quota reading log (quotaLog option, disabled by default): a reading, its file and its archive.
import { isNumber } from './format.mjs';

/** Logged windows: one JSON line per change of their % or reset time, no call to the model. Field names are read by an external analysis script: do not change them. */
export const LOG_WINDOWS = ['five_hour', 'seven_day'];
const DEFAULT_LOG_PATH = '.claude/sonar/quota-log.jsonl';
/** Size at which the log is archived and starts over: $.fs reads and writes at most 4 MiB at a time. */
export const MAX_LOG_SIZE = 3 * 1024 * 1024;

/**
 * ISO UTC to the second ("2026-11-01T10:00:00Z"); unreadable → undefined.
 * @param {number | string | undefined} x timestamp in ms, or a parseable date
 * @returns {string | undefined} the ISO date, undefined if unreadable
 */
export function isoUtc(x) {
  const ms = typeof x === 'number' ? x : Date.parse(String(x ?? ''));
  return isNumber(ms) ? new Date(Math.round(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z') : undefined;
}

/**
 * Reading at `now`: { ts, five_hour?, seven_day? }; undefined if neither window is readable.
 * @param {Array<object> | undefined} quotas live quotas
 * @param {number} now current time, in ms
 * @returns {{ ts: string, five_hour?: object, seven_day?: object } | undefined} the reading, undefined if no window is readable
 */
export function takeReading(quotas, now) {
  const r = { ts: new Date(now).toISOString() };
  for (const kind of LOG_WINDOWS) {
    const q = (quotas ?? []).find((x) => x?.kind === kind && isNumber(x.percentUsed));
    if (!q) continue;
    const resets = isoUtc(q.resetsAt);
    r[kind] = resets ? { pct: q.percentUsed, resets_at: resets } : { pct: q.percentUsed };
  }
  return LOG_WINDOWS.some((k) => r[k]) ? r : undefined;
}

/**
 * What compares two readings: the windows, not the reading's time.
 * @param {object | undefined} r reading
 * @returns {string} a key of the windows' pct and resets_at, '' without a reading
 */
export const readingKey = (r) => (r ? JSON.stringify(LOG_WINDOWS.map((k) => [r[k]?.pct ?? null, r[k]?.resets_at ?? null])) : '');

/**
 * Log path: empty → ~/.claude/sonar/quota-log.jsonl; "~/…" under the home folder; otherwise as is.
 * undefined if the home folder is unknown while one is needed.
 * @param {string | undefined} option the quotaLogPath option
 * @param {string | undefined} home home folder
 * @returns {string | undefined} the log path, undefined if the home folder is needed but unknown
 */
export function resolveLogPath(option, home) {
  const o = String(option ?? '').trim().replace(/\\/g, '/');
  // "/" (home folder at the root) becomes '': the paths below put the "/" back.
  const m = home ? String(home).replace(/\\/g, '/').replace(/\/+$/, '') : undefined;
  if (!o) return m !== undefined ? `${m}/${DEFAULT_LOG_PATH}` : undefined;
  if (o === '~' || o.startsWith('~/')) return m !== undefined ? `${m}${o.slice(1)}` : undefined;
  return o;
}

/**
 * The home folder only serves the default path and "~/…".
 * @param {string | undefined} option the quotaLogPath option
 * @returns {boolean} true if the home folder is needed
 */
export const needsHome = (option) => /^$|^~([\\/]|$)/.test(String(option ?? '').trim());

/**
 * Archive of a full log: "quota-log.jsonl" → "quota-log.2026-10-27T224200Z.jsonl".
 * @param {string} filePath log file path
 * @param {number} now current time, in ms
 * @returns {string} the archive path
 */
export function archivePathOf(filePath, now) {
  const date = isoUtc(now).replace(/[:-]/g, '').replace(/^(\d{4})(\d\d)(\d\d)/, '$1-$2-$3');
  const m = /^(.*?)(\.[^./]+)?$/.exec(filePath);
  return `${m[1]}.${date}${m[2] ?? ''}`;
}
