// Quota reading log (quotaLog option, disabled by default): a reading, its file and its archive.
import { isNumber } from './format.mjs';

// One JSON line per change of the % or reset time of five_hour / seven_day; no call to the model.
// Field names are read by an external analysis script: do not change them.
export const LOG_WINDOWS = ['five_hour', 'seven_day'];
const DEFAULT_LOG_PATH = '.claude/sonar/quota-log.jsonl';
// $.fs reads and writes at most 4 MiB at a time: at 3 MiB the log is archived and starts over.
export const MAX_LOG_SIZE = 3 * 1024 * 1024;

// ISO UTC to the second ("2026-11-01T10:00:00Z"); unreadable → undefined.
export function isoUtc(x) {
  const ms = typeof x === 'number' ? x : Date.parse(String(x ?? ''));
  return isNumber(ms) ? new Date(Math.round(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z') : undefined;
}

// Reading at `now`: { ts, five_hour?, seven_day? }; undefined if neither window is readable.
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

// What compares two readings: the windows, not the reading's time.
export const readingKey = (r) => (r ? JSON.stringify(LOG_WINDOWS.map((k) => [r[k]?.pct ?? null, r[k]?.resets_at ?? null])) : '');

// Log path: empty → ~/.claude/sonar/quota-log.jsonl; "~/…" under the home folder; otherwise as is.
// undefined if the home folder is unknown while one is needed.
export function resolveLogPath(option, home) {
  const o = String(option ?? '').trim().replace(/\\/g, '/');
  // "/" (home folder at the root) becomes '': the paths below put the "/" back.
  const m = home ? String(home).replace(/\\/g, '/').replace(/\/+$/, '') : undefined;
  if (!o) return m !== undefined ? `${m}/${DEFAULT_LOG_PATH}` : undefined;
  if (o === '~' || o.startsWith('~/')) return m !== undefined ? `${m}${o.slice(1)}` : undefined;
  return o;
}

// The home folder only serves the default path and "~/…".
export const needsHome = (option) => /^$|^~([\\/]|$)/.test(String(option ?? '').trim());

// Archive of a full log: "quota-log.jsonl" → "quota-log.2026-10-27T224200Z.jsonl".
export function archivePathOf(filePath, now) {
  const date = isoUtc(now).replace(/[:-]/g, '').replace(/^(\d{4})(\d\d)(\d\d)/, '$1-$2-$3');
  const m = /^(.*?)(\.[^./]+)?$/.exec(filePath);
  return `${m[1]}.${date}${m[2] ?? ''}`;
}
