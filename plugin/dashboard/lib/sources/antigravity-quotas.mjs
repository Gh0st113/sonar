// Antigravity quotas (#130): official % from `agy usage`, recorded by the sonar plugin in its log.
// One reading per line and per quota: "gemini" (Gemini models) or "3p" (Claude and GPT). "presence" lines (nothing
// moved for 15 min) are kept: the figure is old, but it was just verified.
// Nothing is ever written under ~/.gemini, and this log contains no conversation text.
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const parseTime = v => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

// One line -> { quota, t, pct, resetAt } for the weekly window, or null if missing or from another source
export function readingFromLine(o) {
  const t = parseTime(o?.ts), pct = o?.seven_day?.pct;
  if (o?.source !== 'antigravity' || typeof o.pool !== 'string' || !o.pool || t === null) return null;
  if (typeof pct !== 'number' || !(pct >= 0 && pct <= 100)) return null;
  return { quota: o.pool, t, pct, resetAt: parseTime(o.seven_day.resets_at) };
}

// Sonar plugin folder: same rules as its getDataDir (plugin/antigravity/lib/store.mjs), which this standalone npm
// package cannot import. A relative path or an app's plugin_data directory is ignored.
export function sonarDir(home, env = process.env) {
  const chosen = env.SONAR_DATA_DIR;
  if (chosen && isAbsolute(chosen) && !/[\\/]plugin_data([\\/]|$)/.test(chosen)) return chosen;
  return join(home, '.gemini', 'sonar');
}

// Same rules as isSafeLogPath in the sonar plugin (plugin/antigravity/lib/settings.mjs), except empty text: sonar
// only writes to a .jsonl at an absolute or ~/ path, never on a network share. A test compares both.
export function isAllowedLogPath(value, platform = process.platform) {
  const text = value.trim();
  if (/^[\\/]{2}/.test(text) || text.includes('\0') || !/\.jsonl$/i.test(text)) return false;
  return platform === 'win32' ? /^(~|[a-z]:)[\\/][^:]*$/i.test(text) : /^(~[\\/]|\/)/.test(text);
}

// Quota log: SONAR_AGY_QUOTA_LOG (set by sonar when launching the dashboard), else the plugin's quotaLogPath setting,
// else its default location. Without reading the setting, an update started elsewhere (Claude, npm) would drop quotas
// from a relocated log. Missing, broken or rejected settings: default location.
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

// Missing log (sonar plugin not installed): no readings, not an error
export function readQuotas(home) {
  const file = quotasFile(home);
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
