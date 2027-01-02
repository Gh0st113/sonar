// Everything the aggregator reads from disk: counter archives and % readings here, logs in lib/sources/ (one module
// per tool, the only code that knows its format), re-exported for existing imports.
import { statSync, readFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { writeAtomic } from './files.mjs';
import { rotatedArchivesOf } from './sources/scan.mjs';

export { listFiles, rotatedArchivesOf, scanFiles } from './sources/scan.mjs';
export { antigravity } from './sources/antigravity.mjs';
export { refreshConversations, attachConversations, NO_FOLDER } from './sources/antigravity-folders.mjs';
export { readQuotas } from './sources/antigravity-quotas.mjs';
export {
  coworkRoots, modelFamily, callsFromLine, compactionFromLine, shapeFromLine, limitFromText, detectFormatDrift,
  readLogs,
} from './sources/claude-code.mjs';

const FILE_INT_FIELDS = ['taille', 'lignes', 'illisibles'];
const isValidFileMeta = v => v && typeof v === 'object' && !Array.isArray(v)
  && typeof v.mtimeMs === 'number' && Number.isFinite(v.mtimeMs) && v.mtimeMs >= 0
  && FILE_INT_FIELDS.every(k => Number.isInteger(v[k]) && v[k] >= 0);

const isObject = o => o && typeof o === 'object' && !Array.isArray(o);

/**
 * Reads an archive JSON file, or returns `empty` if it does not exist yet. An unreadable file throws instead of
 * returning an empty archive so existing data is never overwritten with less.
 * @param {string} file archive file path
 * @param {Object} empty default structure when the file does not exist
 * @returns {{ archive: Object, isNew: boolean }} parsed archive and whether it was newly initialized
 */
function readArchiveJson(file, empty) {
  try {
    return { archive: JSON.parse(readFileSync(file, 'utf8')), isNew: false };
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`unreadable archive, nothing written: ${file} (${e.message})`);
    return { archive: empty, isNew: true };
  }
}

const isValidIndex = files => isObject(files) && Object.values(files).every(isValidFileMeta);
const readIndex = files => new Map(
  Object.entries(files).map(([k, v]) => [k, {
    taille: v.taille, mtimeMs: v.mtimeMs, lignes: v.lignes, illisibles: v.illisibles,
  }]),
);

/**
 * Loads the Claude Code counter archive from previous runs (Claude Code deletes old logs; the archive keeps their
 * counters). Throws on unreadable or unexpected shape so it is never overwritten with less.
 * @param {string} file path to `archive-appels.json`
 * @returns {{ calls: Map, limits: Map, readings: Map, compactions: Map, shapes: Map, files: Map, isNew: boolean }}
 *   archive Maps and whether the file did not exist yet
 */
export function readArchive(file) {
  const { archive, isNew } = readArchiveJson(file, { appels: {}, limites: {}, releves: {} });
  // compactages, formes: added Nov 24; fichiers: incremental index (#99), absent from older archives
  if (!isObject(archive) || !['appels', 'limites', 'releves'].every(k => isObject(archive[k]))
    || ['compactages', 'formes'].some(k => archive[k] !== undefined && !isObject(archive[k]))
    || (archive.fichiers !== undefined && !isValidIndex(archive.fichiers))) {
    throw new Error(`unexpected archive shape, nothing written: ${file}`);
  }
  return {
    calls: new Map(Object.entries(archive.appels)),
    limits: new Map(Object.entries(archive.limites)),
    readings: new Map(Object.entries(archive.releves)),
    compactions: new Map(Object.entries(archive.compactages ?? {})),
    shapes: new Map(Object.entries(archive.formes ?? {})),
    files: readIndex(archive.fichiers ?? {}),
    isNew,
  };
}

/**
 * Writes the Claude Code archive atomically (temp file then rename) so an interruption never leaves a truncated file.
 * @param {string} file destination archive path
 * @param {{ calls: Map, limits: Map, readings: Map, compactions?: Map, shapes?: Map, files?: Map }} state archive Maps
 */
export function writeArchive(
  file,
  { calls, limits, readings, compactions = new Map(), shapes = new Map(), files = new Map() },
) {
  writeAtomic(file, JSON.stringify({
    majLe: new Date().toISOString(),
    appels: Object.fromEntries(calls), limites: Object.fromEntries(limits), releves: Object.fromEntries(readings),
    compactages: Object.fromEntries(compactions), formes: Object.fromEntries(shapes),
    fichiers: Object.fromEntries(files),
  }));
}

const isValidConversation = c => isObject(c) && Array.isArray(c.dossiers)
  && c.dossiers.every(d => typeof d === 'string') && (c.parent === null || typeof c.parent === 'string');

/**
 * Loads the Antigravity archive (#130), kept separate from Claude Code's so a pre-#130 version cannot lose data.
 * Throws on unreadable or unexpected shape. `compactages` holds CHECKPOINT steps outside answers; `conversations`
 * stores folders and parent links separately because they may arrive after transcripts (absent from older archives).
 * @param {string} file path to `archive-antigravity.json`
 * @returns {{ reponses: Map, compactages: Map, conversations: Map, fichiers: Map, isNew: boolean }} archive Maps and
 *   whether the file did not exist yet
 */
export function readAntigravityArchive(file) {
  const { archive, isNew } = readArchiveJson(file, { reponses: {}, compactages: {}, fichiers: {} });
  const conversations = archive?.conversations === undefined ? {} : archive.conversations;
  const isValidTable = table => isObject(table) && Object.values(table).every(isObject);
  if (!isObject(archive) || !isValidTable(archive.reponses) || !isValidTable(archive.compactages)
    || !isValidIndex(archive.fichiers) || !isObject(conversations)
    || !Object.values(conversations).every(isValidConversation)) {
    throw new Error(`unexpected archive shape, nothing written: ${file}`);
  }
  return {
    reponses: new Map(Object.entries(archive.reponses)),
    compactages: new Map(Object.entries(archive.compactages)),
    conversations: new Map(Object.entries(conversations)),
    fichiers: readIndex(archive.fichiers),
    isNew,
  };
}

export function writeAntigravityArchive(file, { reponses, compactages, conversations, fichiers }) {
  writeAtomic(file, JSON.stringify({
    majLe: new Date().toISOString(),
    reponses: Object.fromEntries(reponses), compactages: Object.fromEntries(compactages),
    conversations: Object.fromEntries(conversations), fichiers: Object.fromEntries(fichiers),
  }));
}

/**
 * Selects the manual readings file: `readings.json` (English) or `releves.json` (legacy), never both (a same-named
 * directory does not count). Call before any write so an error stops the run before touching the archive.
 * @param {string} dir data directory
 * @returns {string} chosen readings file path
 */
export function chooseReadingsFile(dir) {
  const isFile = p => statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;
  const english = isFile(join(dir, 'readings.json')), legacy = isFile(join(dir, 'releves.json'));
  if (english && legacy) throw new Error(`both readings.json and releves.json exist in ${dir}: keep only one`);
  return join(dir, english ? 'readings.json' : 'releves.json');
}

const isValidPct = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
const PCT_FIELDS = ['hebdo', 'cinqH', 'fable'];

/**
 * Reads manual percentage readings (`[{ ts, hebdo, hebdoReset, cinqH, cinqHReset, fable, fableReset }, ...]`).
 * Unreadable or non-array files are skipped with a warning; entries with an invalid `ts` or `%` are dropped.
 * @param {string} file path to `readings.json` or `releves.json`
 * @returns {Object[]} valid manual readings
 */
export function readManualReadings(file) {
  const name = basename(file);
  let readings = [];
  try {
    readings = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(`WARNING: ${name} unreadable, skipped (${e.message})`);
  }
  if (!Array.isArray(readings)) {
    console.error(`WARNING: ${name} must contain a list [ ... ], skipped`);
    readings = [];
  }
  const valid = [];
  for (let i = 0; i < readings.length; i++) {
    const r = readings[i];
    if (!r || typeof r !== 'object' || Array.isArray(r)
      || typeof r.ts !== 'string' || !Number.isFinite(Date.parse(r.ts))) {
      console.error(`WARNING: ${name}[${i}] missing valid ts date, entry skipped`);
      continue;
    }
    const invalid = PCT_FIELDS.find(c => r[c] !== undefined && r[c] !== null && !isValidPct(r[c]));
    if (invalid) {
      console.error(`WARNING: ${name}[${i}].${invalid} invalid (${JSON.stringify(r[invalid])}), entry skipped`);
      continue;
    }
    valid.push(r);
  }
  return valid;
}

/**
 * Extracts the weekly Fable window from a `unifiedWindows` object or sonar line: canonical `seven_day_fable` key,
 * else any object key containing `"fable"` (resilient if the app names the window differently).
 * @param {Object} obj windows container
 * @returns {Object | null} Fable window object, or null if absent
 */
function extractFableWindow(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (obj.seven_day_fable && typeof obj.seven_day_fable === 'object') return obj.seven_day_fable;
  const entry = Object.entries(obj).find(([k, v]) => /fable/i.test(k) && v && typeof v === 'object');
  return entry ? entry[1] : null;
}

/**
 * Converts archived `rate_limit_event` readings into `readings.json` shape (integer percentages, ISO resets).
 * @param {Map} readings archived `rate_limit_event` Map
 * @returns {Object[]} normalized readings
 */
export function appReadings(readings) {
  const isoReset = raw => {
    if (typeof raw === 'number' && raw > 0) {
      const t = new Date(raw * 1000);
      return Number.isFinite(t.getTime()) ? t.toISOString() : null;
    }
    if (typeof raw === 'string' && Number.isFinite(Date.parse(raw))) return new Date(Date.parse(raw)).toISOString();
    return null;
  };
  const pct = win => {
    if (!win) return null;
    if (typeof win.utilization === 'number') return Math.round(win.utilization * 100);
    return typeof win.pct === 'number' ? Math.round(win.pct) : null;
  };
  const resetOf = win => isoReset(win?.resetsAt ?? win?.resets_at);
  return [...readings.values()].map(({ ts, w }) => {
    const fableWin = extractFableWindow(w);
    return {
      ts, source: 'rate_limit_event',
      hebdo: pct(w?.seven_day), hebdoReset: resetOf(w?.seven_day),
      cinqH: pct(w?.five_hour), cinqHReset: resetOf(w?.five_hour),
      fable: pct(fableWin), fableReset: resetOf(fableWin),
    };
  });
}

const CLAUDE_SOURCE = 'claude-code';
/**
 * Checks whether a sonar log entry comes from Claude Code. A line with no `source` field uses the original format
 * written only by the Claude Code mod; other tools name their own source (e.g. `"antigravity"`).
 * @param {Object} o parsed sonar log line
 * @returns {boolean} true if the entry belongs to Claude Code
 */
const isClaudeReading = o => o.source === undefined || o.source === CLAUDE_SOURCE;

/**
 * Reads one sonar quota log file (the active log or a rotated archive). Readings from other sources are skipped so
 * another tool sharing `quotaLogPath` never skews Claude Code caps.
 * @param {string} file log file path
 * @returns {Object[]} Claude Code quota readings
 */
function readSonarFile(file) {
  const readings = [];
  let content;
  try {
    content = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(`WARNING: sonar log unreadable, skipped: ${file} (${e.message})`);
    return readings;
  }
  let unreadable = 0;
  let otherSources = 0;
  const pct = v => (isValidPct(v) ? v : null);
  for (const line of content.split('\n')) {
    if (!line.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      unreadable++;
      continue;
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)
      || typeof obj.ts !== 'string' || !Number.isFinite(Date.parse(obj.ts))) {
      unreadable++;
      continue;
    }
    if (!isClaudeReading(obj)) {
      otherSources++;
      continue;
    }
    const fableWin = extractFableWindow(obj);
    readings.push({
      ts: obj.ts, source: 'sonar',
      hebdo: pct(obj.seven_day?.pct), hebdoReset: obj.seven_day?.resets_at ?? null,
      cinqH: pct(obj.five_hour?.pct), cinqHReset: obj.five_hour?.resets_at ?? null,
      fable: pct(fableWin?.pct), fableReset: fableWin?.resets_at ?? fableWin?.resetsAt ?? null,
    });
  }
  if (unreadable > 0) {
    console.error(`WARNING: sonar log (${file}): ${unreadable} unreadable line(s) skipped`);
  }
  if (otherSources > 0) {
    console.log(`Info: sonar log (${file}): ${otherSources} reading(s) from another source than Claude Code, skipped`);
  }
  return readings;
}

/**
 * Normalizes a quota reset field for deduplication so equivalent ISO timestamps (`Z` vs `.000Z`) match while `null`
 * and non-date values never collide.
 * @param {*} v raw reset value
 * @returns {string} collision-free normalized reset token
 */
const normReset = v => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? `t:${t}` : JSON.stringify(v ?? null);
};

/**
 * Builds the deduplication key of a parsed Claude Code sonar quota reading.
 * @param {Object} r reading returned by `readSonarFile`
 * @returns {string} unique reading identity key
 */
const sonarReadingKey = r => [
  Date.parse(r.ts), r.hebdo, normReset(r.hebdoReset),
  r.cinqH, normReset(r.cinqHReset), r.fable, normReset(r.fableReset),
].join('\0');

/**
 * Reads the sonar mod quota log (`quotaLog` option): one line per `%` or reset-time change; returns `[]` if missing.
 * Rotated archives beside the active file are read first, oldest first, and identical readings (e.g. after an
 * interrupted rotation) are deduplicated so past weeks survive without double-counting.
 * @param {string} file path to `quota-log.jsonl`
 * @returns {Object[]} Claude Code quota readings
 */
export function readSonar(file) {
  const seen = new Set();
  const readings = [];
  for (const f of [...rotatedArchivesOf(file), file]) {
    for (const r of readSonarFile(f)) {
      const key = sonarReadingKey(r);
      if (seen.has(key)) continue;
      seen.add(key);
      readings.push(r);
    }
  }
  return readings;
}
