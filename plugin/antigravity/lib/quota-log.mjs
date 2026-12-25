// Antigravity per-pool quota readings and quota-log persistence, rotation and history.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readConfig } from '../../core/config.mjs';
import { MAX_LOG_SIZE, archivePathOf, needsHome, resolveLogPath, takeReading } from '../../core/quota-log.mjs';
import { ensureDir, readTextFile, remove, withLock, writeFileAtomic } from './io.mjs';
import { own } from './pricing.mjs';
import { isSafeLogPath } from './settings.mjs';
import { detectHostLocale, getDataDir, loadState, saveState } from './store.mjs';
import { isSince, steady } from './usage.mjs';

const WINDOWS = ['five_hour', 'seven_day'];

// A quota log with no change gets one line per pool at this interval, to show that sonar was measuring.
const PRESENCE_MS = 15 * 60_000;

// Resolves the default Antigravity quota log path (quota-log.jsonl in sonar's data folder, ~/.gemini/sonar),
// while honoring an explicit custom quotaLogPath via quota-log.mjs resolveLogPath(). An unsafe path left in config.json
// (older version, hand edit) falls back to the default.
export function resolveAgyQuotaLogPath(option, homeDir, dataDir) {
  const o = String(option ?? '').trim();
  if (!o || !isSafeLogPath(o)) return `${String(dataDir).replace(/\\/g, '/').replace(/\/+$/, '')}/quota-log.jsonl`;
  return resolveLogPath(o, needsHome(o) ? homeDir : undefined);
}

// One reading per quota pool (`gemini`, `3p`, …), tagged `source` + `pool` so a consumer (conso-tokens) never mixes two
// independent pools into one weekly series: { ts, source: 'antigravity', pool, five_hour?, seven_day? }.
export function poolReadings(groups, now) {
  return (Array.isArray(groups) ? groups : []).flatMap((g) => {
    const r = takeReading(g?.quotas, now);
    return r && g.id ? [{ ts: r.ts, source: 'antigravity', pool: g.id, ...r }] : [];
  });
}

// True for an empty text or a quota log (Antigravity's or Claude's): its first or last line is a reading. Anything else
// belongs to another program. A line cut by an interrupted write is known by its start.
function isQuotaLogText(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const isReading = (l) => {
    try {
      const o = JSON.parse(l);
      return Boolean(o?.ts && (o.five_hour || o.seven_day));
    } catch {
      return l.startsWith('{"ts":"');
    }
  };
  return lines.length === 0 || isReading(lines[0]) || isReading(lines.at(-1));
}

// What the log says last of each pool, read from the end: when it was measured (`at`), the last figure of each
// window and the lines that hold them. Presence lines only count for `at`; a line dated after `now` (clock set back) is ignored.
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
      for (const k of WINDOWS) {
        if (p[k] || !o[k]) continue;
        p[k] = o[k];
        p.lines.add(o);
      }
    } catch { /* damaged line: keep scanning up */ }
  }
  return pools;
}

// Like the Claude mod's updateLog(), per pool: a reading is appended when one of its windows changed since that pool's last
// figure (more than a dip), or, marked `presence`, when nothing changed for PRESENCE_MS. One measured before the pool's
// last line, or dated in the future, is dropped. Past MAX_LOG_SIZE the old text goes to `archive` and the log restarts with the last figures of every
// pool, so each keeps a baseline. undefined when there is nothing to add.
export function updateLogPools(text, readings, now = Date.now()) {
  const t = String(text ?? '');
  const lines = t.split(/\r?\n/);
  const last = lastOfPools(lines, now, (pools) => readings.every((r) => WINDOWS.every((k) => !r[k] || pools.get(r.pool)?.[k])));
  const added = readings.flatMap((measured) => {
    const at = Date.parse(measured.ts);
    const p = last.get(measured.pool);
    const since = p ? at - p.at : Infinity;
    if (!(since > 0) || at > now) return [];
    const r = { ...measured };
    for (const k of WINDOWS) {
      if (!r[k] || !p?.[k]) continue;
      const [pct, resets] = steady(r[k].pct, r[k].resets_at, p[k].pct, p[k].resets_at, at);
      r[k] = resets ? { pct, resets_at: resets } : { pct };
    }
    if (WINDOWS.some((k) => r[k] && (r[k].pct !== p?.[k]?.pct || r[k].resets_at !== p[k].resets_at))) return [r];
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

// The text of the quota log ('' when the file does not exist yet), or undefined when sonar must not write there:
// unreadable, or another program's file.
export function readQuotaLogText(logPath) {
  const text = readTextFile(logPath);
  if (text === undefined) return fs.existsSync(logPath) ? undefined : '';
  return isQuotaLogText(text) ? text : undefined;
}

// Keeps one reading per quota pool in state.json (`cachedReadings[pool]`): the fallback of a cold session (`≥`), and the way
// the CLI status line shares its figures with the panel. A newer one is never replaced.
export function keepReadings(groups, now, dataDir = getDataDir()) {
  const readings = poolReadings(groups, now);
  const newer = (st) => readings.filter((r) => !isSince(Date.parse(own(st.cachedReadings, r.pool)?.ts ?? ''), now));
  if (newer(loadState(dataDir)).length === 0) return readings;
  saveState((cur) => ({
    ...cur,
    cachedReadings: { ...(cur.cachedReadings ?? {}), ...Object.fromEntries(newer(cur).map((r) => [r.pool, r])) },
  }), dataDir);
  return readings;
}

// Records a measurement made at `now` (`agy usage`, never the status line, which does not say when its figures were
// measured): the readings kept above and, when `quotaLog: true`, `quota-log.jsonl` (see updateLogPools).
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
    const updated = updateLogPools(text, readings);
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

// Reads the last N entries of one pool from quota-log.jsonl for sparkline/history display in the UI.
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
