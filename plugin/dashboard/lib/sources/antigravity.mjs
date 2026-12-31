// Antigravity source (#130): reads Google Antigravity transcripts (desktop, IDE and agy CLI) and stores their
// counters in archive-antigravity.json Maps, alongside Claude Code and never mixed with it.
// From transcripts, only the step type, index, timestamp, model and token counters are kept, never conversation
// content (content, thinking, tool_calls, error). Nothing is ever written under ~/.gemini.
import { lstatSync, readdirSync } from 'node:fs';
import { readFile as readFsFile } from 'node:fs/promises';
import { join } from 'node:path';
import { recordEntry, sameObject } from './scan.mjs';

export const APPS = ['antigravity', 'antigravity-cli', 'antigravity-ide'];
/**
 * Relative transcript path; `transcript_full.jsonl` and `chunks` in the same folder repeat the same answers and
 * reading them would double-count.
 */
const TRANSCRIPT = ['.system_generated', 'logs', 'transcript.jsonl'];

/**
 * Archive counter to transcript field mapping. `input_tokens` does not include cache read tokens (observed on
 * 2026-12-22: `cache_read_tokens` often exceeds it). The last two fields are optional and read if they ever appear.
 */
const FIELDS = {
  entree: 'input_tokens', lectureCache: 'cache_read_tokens', sortie: 'output_tokens',
  ecritureCache: 'cache_creation_tokens', reflexion: 'thinking_tokens',
};
/** Fields with no equivalent in a transcript: always "not provided". */
const NO_FIELD = { ecriture5m: null, ecriture1h: null };
const COUNTERS = [...Object.keys(FIELDS), ...Object.keys(NO_FIELD)];

/**
 * Step type to archive Map name. `CHECKPOINT` (compaction) often carries tokens without a model, hence no reliable
 * price; stored separately so it never enters answer totals.
 */
const TABLES = new Map([['PLANNER_RESPONSE', 'reponses'], ['CHECKPOINT', 'compactages']]);
/**
 * Pre-filter before `JSON.parse`: other lines (messages, tools) are never decoded. Inside quoted text, quotes are
 * escaped and do not match.
 */
const USEFUL_LINE = /"(?:PLANNER_RESPONSE|CHECKPOINT|\w+_tokens)"/;
const TIMESTAMP_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
const UNREADABLE = { unreadable: true };

const isTimestamp = ts => typeof ts === 'string' && TIMESTAMP_RE.test(ts) && Number.isFinite(Date.parse(ts));
/**
 * Parses a non-negative integer token counter; missing or invalid values return null ("not provided"), never 0.
 * @param {*} v raw counter value
 * @returns {number | null} parsed count, or null if absent or invalid
 */
const parseCounter = v => (Number.isInteger(v) && v >= 0 ? v : null);

/**
 * Parses one transcript line into `{ table, key, value }`, `{ unreadable: true }`, or null if it carries no counters.
 * Key combines conversation, step index, and timestamp because Antigravity sometimes reuses an index at another time.
 * @param {string} line raw JSONL transcript line
 * @param {string} conversation conversation identifier
 * @returns {{ table: string, key: string, value: Object } | { unreadable: true } | null} parsed step or marker
 */
export function stepFromLine(line, conversation) {
  if (!USEFUL_LINE.test(line)) return null;
  let obj;
  try {
    obj = JSON.parse(line);
  } catch { // JSON.parse error message quotes the line: never printed
    return UNREADABLE;
  }
  const table = TABLES.get(obj?.type);
  if (!table) {
    // Tokens on another step type: format changed? Counted as unreadable rather than silently dropped
    return Object.values(FIELDS).some(field => parseCounter(obj?.[field]) !== null) ? UNREADABLE : null;
  }
  if (!Number.isInteger(obj.step_index) || !isTimestamp(obj.created_at)) return UNREADABLE;
  return {
    table,
    key: `${conversation}:${obj.step_index}:${obj.created_at}`,
    value: {
      ts: obj.created_at, conversation, modele: typeof obj.model === 'string' && obj.model ? obj.model : null,
      ...Object.fromEntries(Object.entries(FIELDS).map(([name, field]) => [name, parseCounter(obj[field])])),
      ...NO_FIELD,
    },
  };
}

/**
 * Resolves two reads of the same key: larger output wins (a rewritten answer grows); on a tie, the newer read wins.
 * @param {Object} previous earlier read entry
 * @param {Object} value newer read entry
 * @returns {Object} winning entry, preserving any `ambigue` flag
 */
function pickLonger(previous, value) {
  const kept = (value.sortie ?? -1) >= (previous.sortie ?? -1) ? value : previous;
  return previous.ambigue || value.ambigue ? { ...kept, ambigue: true } : kept;
}

/**
 * Records a step inside a single transcript read. Same step index, same second, and different counters in one
 * transcript may be a rewritten answer or two answers; only one is counted and flagged `ambigue` so every run warns.
 * @param {Map} seen per-file step Map
 * @param {string} key step key
 * @param {Object} value parsed step counters
 */
function addRead(seen, key, value) {
  const previous = seen.get(key);
  if (!previous) {
    seen.set(key, value);
    return;
  }
  const { ambigue, ...counters } = previous;
  seen.set(key, pickLonger({ ...counters, ambigue: ambigue || !sameObject(counters, value) }, value));
}

/**
 * Lists transcripts present under `~/.gemini`; a missing app is not an error.
 * @param {string} home user home directory
 * @returns {Array<{ f: string, conversation: string }>} discovered transcript files
 */
function listFiles(home) {
  const isPresent = f => {
    try {
      return lstatSync(f).isFile();
    } catch (e) { // other error (permissions...): kept, scanFiles will report it
      return e.code !== 'ENOENT' && e.code !== 'ENOTDIR';
    }
  };
  return APPS.flatMap(app => {
    const dir = join(home, '.gemini', app, 'brain');
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter(e => !e.isSymbolicLink())
        .map(e => ({ f: join(dir, e.name, ...TRANSCRIPT), conversation: e.name }))
        .filter(({ f }) => isPresent(f));
    } catch (e) {
      if (e.code !== 'ENOENT') {
        console.error(`WARNING: unreadable Antigravity folder, skipped: ${dir} (${e.message})`);
      }
      return [];
    }
  });
}

/**
 * Reads one transcript in isolation and merges it into the archive's `reponses` and `compactages` Maps so re-reading
 * an unchanged file yields the exact same archive entries.
 * @param {{ f: string, conversation: string }} entry transcript file descriptor
 * @param {{ reponses: Map, compactages: Map }} tables archive Maps updated in place
 * @returns {Promise<{ lines: number, unreadable: number, modified: boolean }>} file read counts and change flag
 */
async function readFile({ f, conversation }, tables) {
  const read = { reponses: new Map(), compactages: new Map() };
  let lines = 0;
  let unreadable = 0;
  for (const line of (await readFsFile(f, 'utf8')).split('\n')) {
    const step = stepFromLine(line, conversation);
    if (!step) continue;
    lines++;
    if (step.unreadable) unreadable++;
    else addRead(read[step.table], step.key, step.value);
  }
  let modified = false;
  for (const [table, steps] of Object.entries(read)) {
    for (const [key, value] of steps) {
      const archived = tables[table].get(key);
      if (recordEntry(tables[table], key, archived ? pickLonger(archived, value) : value)) modified = true;
    }
  }
  return { lines, unreadable, modified };
}

/**
 * Lists counters carried by no answer (shown as "not provided", never 0), derived dynamically from answers so the list
 * stays accurate if Antigravity starts providing a field.
 * @param {Object[]} responses archived Antigravity replies
 * @returns {string[]} counter field names that are null on every reply
 */
const missingFields = responses => COUNTERS.filter(name => responses.every(r => r[name] === null));

/** Source contract (#130); `costKind: 'equivalent'` marks API-price cost of usage included in a subscription. */
export const antigravity = { id: 'antigravity', costKind: 'equivalent', missingFields, listFiles, readFile };
