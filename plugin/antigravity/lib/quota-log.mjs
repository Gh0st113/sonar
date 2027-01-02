// Antigravity per-pool quota readings and quota-log persistence, rotation and history.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readConfig } from '../../core/config.mjs';
import { LOG_WINDOWS, MAX_LOG_SIZE, archivePathOf, needsHome, resolveLogPath, takeReading } from '../../core/quota-log.mjs';
import { mergeReading } from '../../core/quotas.mjs';
import { ensureDir, readTextFile, remove, withLock, writeFileAtomic } from './io.mjs';
import { own } from './pricing.mjs';
import { isSafeLogPath } from './settings.mjs';
import { detectHostLocale, getDataDir, loadState, saveState } from './store.mjs';
import { isSince, steady } from './usage.mjs';

/** A quota log with no change gets one line per pool at this interval, to show that sonar was measuring. */
const PRESENCE_MS = 15 * 60_000;

/**
 * Resolves the default Antigravity quota log path (quota-log.jsonl in sonar's data folder, ~/.gemini/sonar),
 * while honoring an explicit custom quotaLogPath via quota-log.mjs resolveLogPath(). An unsafe path left in
 * config.json (older version, hand edit) falls back to the default.
 * @param {string | undefined} option configured quotaLogPath
 * @param {string} homeDir home directory
 * @param {string} dataDir sonar data directory
 * @returns {string} absolute quota log path
 */
export function resolveAgyQuotaLogPath(option, homeDir, dataDir) {
  const o = String(option ?? '').trim();
  if (!o || !isSafeLogPath(o)) return `${String(dataDir).replace(/\\/g, '/').replace(/\/+$/, '')}/quota-log.jsonl`;
  return resolveLogPath(o, needsHome(o) ? homeDir : undefined);
}

/**
 * One reading per quota pool (`gemini`, `3p`, …), tagged `source` + `pool` so a consumer (conso-tokens) never mixes
 * two independent pools into one weekly series: { ts, source: 'antigravity', pool, five_hour?, seven_day? }.
 * @param {Array<object> | undefined} groups quota groups ({ id, quotas })
 * @param {number} now current time, in ms
 * @returns {object[]} one reading per pool
 */
export function poolReadings(groups, now) {
  return (Array.isArray(groups) ? groups : []).flatMap((g) => {
    const r = takeReading(g?.quotas, now);
    return r && g.id ? [{ ts: r.ts, source: 'antigravity', pool: g.id, ...r }] : [];
  });
}

/**
 * True for an empty text or a quota log (Antigravity's or Claude's): its first or last line is a reading. Anything
 * else belongs to another program. A line cut by an interrupted write is known by its start.
 * @param {string | undefined} text file contents
 * @returns {boolean} true when the text is empty or looks like a quota log
 */
function isQuotaLogText(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const isReading = (l) => {
    try {
      const o = JSON.parse(l);
      return Boolean(o?.ts && LOG_WINDOWS.some((k) => o[k]));
    } catch {
      return l.startsWith('{"ts":"');
    }
  };
  return lines.length === 0 || isReading(lines[0]) || isReading(lines.at(-1));
}

/**
 * What the log says last of each pool, read from the end: when it was measured (`at`), the last figure of each
 * window and the lines that hold them. Presence lines only count for `at`; a line dated after `now` (clock set back)
 * is ignored.
 * @param {string[]} lines log lines
 * @param {number} now current time, in ms
 * @param {Function} [enough] stop scanning when this returns true for the pools map
 * @returns {Map<string, object>} per-pool last measurement, figures and lines
 */
function lastOfPools(lines, now, enough = () => false) {
  const pools = new Map();
  for (let i = lines.length - 1; i >= 0 && !enough(pools); i--) {
    if (!lines[i].trim()) continue;
    try {
      const o = JSON.parse(lines[i]);
      const at = Date.parse(o?.ts);
      if (o?.source !== 'antigravity' || !(at <= now)) continue;
      const p = pools.get(o.pool) ?? { at, lines: new Set() };
      pools.set(o.pool, p);
      if (o.presence) continue;
      for (const k of LOG_WINDOWS) {
        if (p[k] || !o[k]) continue;
        p[k] = o[k];
        p.lines.add(o);
      }
    } catch { /* damaged line: keep scanning up */ }
  }
  return pools;
}

/**
 * Like the Claude plugin's updateLog(), per pool: a reading is appended when one of its windows changed since that
 * pool's last figure (more than a dip), or, marked `presence`, when nothing changed for PRESENCE_MS. One measured
 * before the pool's last line, or dated in the future, is dropped. Past MAX_LOG_SIZE the old text goes to `archive`
 * and the log restarts with the last figures of every pool, so each keeps a baseline. undefined when there is
 * nothing to add.
 * @param {string | undefined} text current log text
 * @param {object[]} readings new readings to append
 * @param {number} [now] current time, in ms
 * @returns {{ text: string, appended?: string, archive?: string } | undefined} updated log, undefined when nothing to add
 */
export function updateLogPools(text, readings, now = Date.now()) {
  const t = String(text ?? '');
  const lines = t.split(/\r?\n/);
  const last = lastOfPools(lines, now, (pools) => readings.every((r) => LOG_WINDOWS.every((k) => !r[k] || pools.get(r.pool)?.[k])));
  const added = readings.flatMap((measured) => {
    const at = Date.parse(measured.ts);
    const p = last.get(measured.pool);
    const since = p ? at - p.at : Infinity;
    if (!(since > 0) || at > now) return [];
    const r = { ...measured };
    for (const k of LOG_WINDOWS) {
      if (!r[k] || !p?.[k]) continue;
      const [pct, resets] = steady(r[k].pct, r[k].resets_at, p[k].pct, p[k].resets_at, at);
      r[k] = resets ? { pct, resets_at: resets } : { pct };
    }
    if (LOG_WINDOWS.some((k) => r[k] && (r[k].pct !== p?.[k]?.pct || r[k].resets_at !== p[k].resets_at))) return [r];
    return since >= PRESENCE_MS ? [{ ...r, presence: true }] : [];
  });
  if (added.length === 0) return undefined;
  const join = (rs) => rs.map((r) => `${JSON.stringify(r)}\n`).join('');
  const appended = `${t && !t.endsWith('\n') ? '\n' : ''}${join(added)}`;
  const newText = `${t}${appended}`;
  if (newText.length <= MAX_LOG_SIZE || !t) return { text: newText, appended };
  const base = [...lastOfPools(lines, now).values()].flatMap((p) => [...p.lines])
    .reverse().sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  return { archive: t, text: join([...base, ...added]) };
}

/**
 * The text of the quota log ('' when the file does not exist yet), or undefined when sonar must not write there:
 * unreadable, or another program's file.
 * @param {string} logPath quota log path
 * @returns {string | undefined} log text, undefined when sonar must not write there
 */
export function readQuotaLogText(logPath) {
  const text = readTextFile(logPath);
  if (text === undefined) return fs.existsSync(logPath) ? undefined : '';
  return isQuotaLogText(text) ? text : undefined;
}

/**
 * Keeps one reading per quota pool in state.json (`cachedReadings[pool]`): the fallback of a cold session (`≥`),
 * and the way the CLI status line shares its figures with the panel. A newer one is never replaced.
 * @param {Array<object>} groups quota groups
 * @param {number} now current time, in ms
 * @param {string} [dataDir] sonar data directory
 * @returns {object[]} the readings of these groups
 */
export function keepReadings(groups, now, dataDir = getDataDir()) {
  const readings = poolReadings(groups, now);
  const newer = (st) => readings.filter((r) => !isSince(Date.parse(own(st.cachedReadings, r.pool)?.ts ?? ''), now));
  if (newer(loadState(dataDir)).length === 0) return readings;
  saveState((cur) => ({
    ...cur,
    cachedReadings: {
      ...(cur.cachedReadings ?? {}),
      ...Object.fromEntries(newer(cur).map((r) => [r.pool, mergeReading(r, own(cur.cachedReadings, r.pool))])),
    },
  }), dataDir);
  return readings;
}

/**
 * Records a measurement made at `now` (`agy usage`, never the status line, which does not say when its figures were
 * measured): the readings kept above and, when `quotaLog: true`, `quota-log.jsonl` (see updateLogPools).
 * @param {Array<object>} groups quota groups
 * @param {number} now measurement time, in ms
 * @param {object} rawConfig raw user config
 * @param {string} [dataDir] sonar data directory
 * @param {string} [homeDir] home directory
 * @returns {object | undefined} outcome ({ readings, logPath, written }, or { readings } alone when the log is off),
 * undefined when there are no readings
 */
export function persistQuotaReadings(groups, now, rawConfig, dataDir = getDataDir(), homeDir = os.homedir()) {
  const readings = poolReadings(groups, now);
  if (readings.length === 0) return undefined;

  const cfg = readConfig(rawConfig, detectHostLocale());
  if (cfg.log === null) return { readings: keepReadings(groups, now, dataDir) };

  const logPath = resolveAgyQuotaLogPath(cfg.log, homeDir, dataDir);

  // The log first, under the same lock: a kept reading is not offered to the log again.
  return withLock(dataDir, () => {
    const result = appendReadings(logPath, readings, now);
    keepReadings(groups, now, dataDir);
    return result;
  }) ?? { readings, logPath, written: false };
}

function appendReadings(logPath, readings, now) {
  let archive;
  try {
    const text = readQuotaLogText(logPath);
    if (text === undefined) return { readings, logPath, written: false };
    // Judge future-dated readings against the caller's now, not the real clock: the clock may have stepped
    // back since the measurement, and a valid reading would be dropped as "from the future". Never earlier
    // than the real clock either: a cached measurement can be older than lines already written to the log.
    const updated = updateLogPools(text, readings, Math.max(now, Date.now()));
    if (!updated) return { readings, logPath, written: false };
    ensureDir(path.dirname(logPath));
    if (updated.archive !== undefined) {
      archive = archivePathOf(logPath, now);
      fs.writeFileSync(archive, updated.archive, { mode: 0o600 });
      writeFileAtomic(logPath, updated.text);
    } else {
      fs.appendFileSync(logPath, updated.appended, { mode: 0o600 });
    }
    return { readings, logPath, written: true };
  } catch {
    // The log still holds everything: one more copy at each measurement would fill the disk.
    if (archive) remove(archive);
    return { readings, logPath, written: false };
  }
}

/**
 * Reads the last N entries of one pool from quota-log.jsonl for sparkline/history display in the UI.
 * @param {object} rawConfig raw user config
 * @param {number} [limit] maximum number of entries
 * @param {string} [homeDir] home directory
 * @param {string} [pool] pool to filter on, all pools when undefined
 * @param {string} [dataDir] sonar data directory
 * @returns {{ enabled: boolean, path: string | undefined, entries: object[] }} log status and last entries
 */
export function readQuotaLogHistory(rawConfig, limit = 40, homeDir = os.homedir(), pool = undefined, dataDir = getDataDir()) {
  const cfg = readConfig(rawConfig, detectHostLocale());
  if (cfg.log === null) return { enabled: false, path: undefined, entries: [] };
  const logPath = resolveAgyQuotaLogPath(cfg.log, homeDir, dataDir);
  try {
    const raw = fs.readFileSync(logPath, 'utf8');
    const lines = raw.split(/\r?\n/).filter(Boolean);
    const entries = [];
    for (let i = lines.length - 1; i >= 0 && entries.length < limit; i--) {
      try {
        const o = JSON.parse(lines[i]);
        if (o?.ts && !o.presence && (!pool || o.pool === pool)) entries.unshift(o);
      } catch { /* skip */ }
    }
    return { enabled: true, path: logPath, entries };
  } catch {
    return { enabled: true, path: logPath, entries: [] };
  }
}
