// Antigravity quotas (#130): official % from `agy usage`, recorded by the sonar plugin in its log.
// One reading per line and per quota: "gemini" (Gemini models) or "3p" (Claude and GPT). "presence" lines (nothing
// moved for 15 min) are kept: the figure is old, but it was just verified.
// Nothing is ever written under ~/.gemini, and this log contains no conversation text.
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { rotatedArchivesOf } from './scan.mjs';

const parseTime = v => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

/**
 * Extracts a weekly Antigravity quota reading from a parsed sonar log line.
 * @param {Object} o parsed JSONL log entry
 * @returns {{ quota: string, t: number, pct: number, resetAt: number | null } | null} reading, or null if missing or
 *   from another source
 */
export function readingFromLine(o) {
  const t = parseTime(o?.ts), pct = o?.seven_day?.pct;
  if (o?.source !== 'antigravity' || typeof o.pool !== 'string' || !o.pool || t === null) return null;
  if (typeof pct !== 'number' || !(pct >= 0 && pct <= 100)) return null;
  return { quota: o.pool, t, pct, resetAt: parseTime(o.seven_day.resets_at) };
}

/**
 * Resolves the sonar plugin data folder using the same rules as `getDataDir` in `plugin/antigravity/lib/store.mjs`
 * (which this standalone npm package cannot import). Relative paths and `plugin_data` directories are ignored.
 * @param {string} home user home directory
 * @param {Object} [env=process.env] environment variables
 * @returns {string} sonar data directory path
 */
export function sonarDir(home, env = process.env) {
  const chosen = env.SONAR_DATA_DIR;
  if (chosen && isAbsolute(chosen) && !/[\\/]plugin_data([\\/]|$)/.test(chosen)) return chosen;
  return join(home, '.gemini', 'sonar');
}

/**
 * Validates a quota log path using the same rules as `isSafeLogPath` in `plugin/antigravity/lib/settings.mjs` (except
 * empty text): sonar only writes to a `.jsonl` file at an absolute or `~/` path, never on a network share.
 * @param {string} value candidate log path
 * @param {string} [platform=process.platform] target OS platform
 * @returns {boolean} true when the path is allowed
 */
export function isAllowedLogPath(value, platform = process.platform) {
  const text = value.trim();
  if (/^[\\/]{2}/.test(text) || text.includes('\0') || !/\.jsonl$/i.test(text)) return false;
  return platform === 'win32' ? /^(~|[a-z]:)[\\/][^:]*$/i.test(text) : /^(~[\\/]|\/)/.test(text);
}

/**
 * Resolves the Antigravity quota log path: `SONAR_AGY_QUOTA_LOG` (set by sonar when launching the dashboard), else the
 * plugin's `quotaLogPath` setting (so updates started elsewhere keep relocated logs), else its default location.
 * @param {string} home user home directory
 * @param {Object} [env=process.env] environment variables
 * @returns {string} quota log file path
 */
export function quotasFile(home, env = process.env) {
  const override = env.SONAR_AGY_QUOTA_LOG?.trim();
  if (override) return override;
  const dir = sonarDir(home, env);
  let setting;
  try {
    // BOM: added by some Windows editors
    setting = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8').replace(/^\uFEFF/, ''))?.quotaLogPath;
  } catch { /* sonar plugin absent, or its settings unreadable */ }
  if (typeof setting !== 'string' || !isAllowedLogPath(setting)) return join(dir, 'quota-log.jsonl');
  // Sonar writes with "/" on all platforms, even when the setting has "\"
  const text = setting.trim().replaceAll('\\', '/');
  return text.startsWith('~') ? join(home, text.slice(2)) : text;
}

/**
 * Reads one Antigravity sonar quota log file (the active log or a rotated archive). Missing files return `[]`
 * silently; other read errors and malformed JSON lines emit warnings without aborting the remaining files.
 * @param {string} file log file path
 * @returns {Array<{ quota: string, t: number, pct: number, resetAt: number | null }>} parsed readings
 */
function readQuotasFile(file) {
  let content;
  try {
    content = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (e) {
    if (e.code !== 'ENOENT') {
      console.error(`WARNING: Antigravity quotas unreadable, skipped: ${file} (${e.message})`);
    }
    return [];
  }
  const readings = [];
  let unreadable = 0;
  for (const line of content.split('\n')) {
    if (!line.trim()) continue;
    try {
      const reading = readingFromLine(JSON.parse(line));
      if (reading) readings.push(reading);
    } catch {
      unreadable++;
    }
  }
  if (unreadable) {
    console.error(`WARNING: Antigravity quotas (${file}): ${unreadable} unreadable line(s) skipped`);
  }
  return readings;
}

/**
 * Builds the deduplication key of a parsed Antigravity weekly quota reading.
 * @param {{ quota: string, t: number, pct: number, resetAt: number | null }} r parsed reading
 * @returns {string} unique reading identity key
 */
const quotaReadingKey = r => `${r.quota}\0${r.t}\0${r.pct}\0${r.resetAt}`;

/**
 * Reads all Antigravity weekly quota readings from the sonar quota log and its rotated `quota-log.<date>.jsonl`
 * archives (oldest first). Baseline lines carried over into the restarted log at the 3 MiB rotation boundary are
 * deduplicated. A missing log (sonar plugin not installed) returns `[]` without error.
 * @param {string} home user home directory
 * @param {Object} [env=process.env] environment variables
 * @returns {Array<{ quota: string, t: number, pct: number, resetAt: number | null }>} parsed readings
 */
export function readQuotas(home, env = process.env) {
  const file = quotasFile(home, env);
  const seen = new Set();
  const readings = [];
  for (const f of [...rotatedArchivesOf(file), file]) {
    for (const reading of readQuotasFile(f)) {
      const key = quotaReadingKey(reading);
      if (seen.has(key)) continue;
      seen.add(key);
      readings.push(reading);
    }
  }
  return readings;
}
