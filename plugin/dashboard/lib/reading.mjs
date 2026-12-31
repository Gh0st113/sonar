// Everything the aggregator reads from disk: counter archives and % readings here, logs in lib/sources/ (one module
// per tool, the only code that knows its format), re-exported for existing imports.
import { statSync, readFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { writeAtomic } from './files.mjs';

export { listFiles, scanFiles } from './sources/scan.mjs';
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

// JSON content of an archive, or `empty` if it does not exist yet. Unreadable -> error, never an empty archive: it
// would otherwise be rewritten with less data.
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

// Archive from previous runs (Claude Code deletes old logs, the archive keeps their counters).
// Unreadable or unexpected shape -> error: it must never be overwritten with less.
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

// Written to a temp file then renamed: an interruption mid-write never leaves a truncated archive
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

// Antigravity archive (#130), separate from Claude Code's: a pre-#130 version does not know about it and cannot lose
// anything from it. Same guarantees: unreadable or unexpected shape -> error, atomic write. compactages: CHECKPOINT
// steps, outside answers. conversations: folders and parent of each, separate from answers because they may arrive
// after them; absent from older archives.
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

// Manual readings file: readings.json (English name) or releves.json (legacy name), never both. A same-named folder
// does not count. Call before any write: the error must stop the run before touching the archive.
export function chooseReadingsFile(dir) {
  const isFile = p => statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;
  const english = isFile(join(dir, 'readings.json')), legacy = isFile(join(dir, 'releves.json'));
  if (english && legacy) throw new Error(`both readings.json and releves.json exist in ${dir}: keep only one`);
  return join(dir, english ? 'readings.json' : 'releves.json');
}

const isValidPct = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
const PCT_FIELDS = ['hebdo', 'cinqH', 'fable'];

// Manual readings: % noted by the user or a tool,
// [{ ts, hebdo, hebdoReset, cinqH, cinqHReset, fable, fableReset }, ...] (README).
// Unreadable or not a list: skipped with a warning; entry without valid ts or invalid % dropped with a warning.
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

// Weekly Fable window from a unifiedWindows object or a sonar line: canonical seven_day_fable key, else any object
// key containing "fable" (resilient if the app names the window differently).
function extractFableWindow(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (obj.seven_day_fable && typeof obj.seven_day_fable === 'object') return obj.seven_day_fable;
  const entry = Object.entries(obj).find(([k, v]) => /fable/i.test(k) && v && typeof v === 'object');
  return entry ? entry[1] : null;
}

// Archived rate_limit_event readings, in readings.json format (integer %, resets in ISO)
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

// A sonar log line with no source field comes from Claude Code (original format, the only one its mod writes). Other
// tools name their own (e.g. "antigravity").
const CLAUDE_SOURCE = 'claude-code';
const isClaudeReading = o => o.source === undefined || o.source === CLAUDE_SOURCE;

// Sonar mod log (quotaLog option): one line per % or reset-time change. Missing: empty.
// Readings from another source are skipped: two tools can write to the same file (quotaLogPath), and dividing another
// quota's % by Claude Code's cost would produce bogus caps and resets.
export function readSonar(file) {
  const readings = [];
  let content;
  try {
    content = readFileSync(file, 'utf8');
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
