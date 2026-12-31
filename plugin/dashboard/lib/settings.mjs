// Validators for per-user settings (config.local.json): single module, canonical API.
// Pure: no imports, no files read. config.mjs is the sole reader of the file and adds the "config.local.json: " prefix.
// Cycle (weeklyReset / remiseAZero key): day of week and UTC time; default: Sunday 10:00 UTC (original behavior).

/**
 * Canonical French weekday names kept on disk (`donnees.json` `reset.jour`, `export/reglages.json` `jour`) for
 * compatibility.
 */
const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
/** Accepted weekday names (French and English), matched case-insensitively. */
const DAY_NAMES = new Map([
  ...DAYS.map((d, i) => [d, i]),
  ['sunday', 0], ['monday', 1], ['tuesday', 2], ['wednesday', 3], ['thursday', 4], ['friday', 5], ['saturday', 6],
]);
export const DEFAULT_CYCLE = { day: 'dimanche', dayNum: 0, hourUTC: '10:00' };

/**
 * Validates and normalizes the `weeklyReset` setting (`undefined` yields `DEFAULT_CYCLE`).
 * @param {Object | undefined} value raw `weeklyReset` config value
 * @returns {{ day: string, dayNum: number, hourUTC: string }} normalized reset cycle
 */
export function parseCycle(value) {
  if (value === undefined) return { ...DEFAULT_CYCLE };
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('must be an object { "day": "sunday", "hourUTC": "10:00" }');
  const dayNum = typeof value.day === 'string' ? DAY_NAMES.get(value.day.trim().toLowerCase()) : undefined;
  if (dayNum === undefined) {
    throw new Error(
      `"day" must be a day of the week (e.g. "sunday" or "dimanche"), got ${JSON.stringify(value.day)}`,
    );
  }
  const m = typeof value.hourUTC === 'string' ? value.hourUTC.match(/^(\d{2}):(\d{2})$/) : null;
  if (!m || +m[1] > 23 || +m[2] > 59) {
    throw new Error(
      '"hourUTC" must be an HH:MM time between 00:00 and 23:59 (e.g. "10:00"), '
      + `got ${JSON.stringify(value.hourUTC)}`,
    );
  }
  return { day: DAYS[dayNum], dayNum, hourUTC: `${m[1]}:${m[2]}` };
}

// Used limit resets (resets key).
const RESET_TYPES = ['hebdo', 'fable', 'all'];
/**
 * Checks whether a declared reset splits the all-models weekly counter (single source of truth for "all").
 * @param {string} type normalized reset type (`'hebdo'`, `'fable'` or `'all'`)
 * @returns {boolean} true if the weekly counter is split
 */
export const resetSplitsWeekly = type => type !== 'fable';
/**
 * Checks whether a declared reset splits the Fable counters (single source of truth for "all").
 * @param {string} type normalized reset type (`'hebdo'`, `'fable'` or `'all'`)
 * @returns {boolean} true if the Fable counters are split
 */
export const resetSplitsFable = type => type === 'fable' || type === 'all';
const RESET_FIELDS = ['when', 'type', 'note'];
/** Strict UTC minute timestamp pattern (`Z` required, seconds rejected). */
const WHEN_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;
/**
 * Parses a `YYYY-MM-DDTHH:MMZ` UTC instant into ms, returning `NaN` if malformed or impossible (e.g. Feb 31).
 * @param {*} text candidate UTC timestamp string
 * @returns {number} timestamp in ms, or `NaN`
 */
function parseInstant(text) {
  const ms = typeof text === 'string' && WHEN_RE.test(text) ? Date.parse(text) : NaN;
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 16) === text.slice(0, 16) ? ms : NaN;
}
/**
 * Validates and normalizes the `resets` setting: either legacy `{ "YYYY-MM-DD": "when" }` (marks whole week lost) or
 * list `[{ when, type, note }]` (`"weekly"` / `"hebdo"` splits the all-models week, `"fable"` splits Fable windows,
 * `"all"` splits all three). The list form never populates `weeks` so export does not cancel the split.
 * @param {Object | Object[] | undefined} value raw `resets` config value
 * @param {(ms: number) => string} weekStart cycle helper assigning each instant to its plan week
 * @returns {{ weeks: Record<string, string>, exact: Object[] }} normalized legacy weeks and exact resets
 */
export function parseResets(value, weekStart) {
  if (value === undefined) return { weeks: {}, exact: [] };
  if (Array.isArray(value)) {
    const seen = new Set(), exact = [];
    value.forEach((r, i) => {
      const where = `[${i}]`;
      if (r === null || typeof r !== 'object' || Array.isArray(r)) {
        throw new Error(
          `${where} must be an object { "when": "YYYY-MM-DDTHH:MMZ", "type": "weekly" | "fable" | "all" }`,
        );
      }
      const unknown = Object.keys(r).find(k => !RESET_FIELDS.includes(k));
      if (unknown !== undefined)
        throw new Error(`${where}: unknown field "${unknown}" (allowed fields: when, type, note)`);
      const ms = parseInstant(r.when);
      if (Number.isNaN(ms)) {
        throw new Error(
          `${where} "when" must be a UTC date YYYY-MM-DDTHH:MMZ (e.g. "2026-11-03T21:00Z"), `
          + `got ${JSON.stringify(r.when)}`,
        );
      }
      const type = r.type === 'weekly' ? 'hebdo' : r.type;
      if (!RESET_TYPES.includes(type)) {
        throw new Error(
          `${where} "type" must be "weekly" (or "hebdo"), "fable" or "all", got ${JSON.stringify(r.type)}`,
        );
      }
      if (r.note !== undefined && typeof r.note !== 'string') throw new Error(`${where} "note" must be a string`);
      const dupKey = `${type}:${r.when}`;
      if (seen.has(dupKey)) throw new Error(`${where}: "when" ${r.when} (${type}) is already declared (duplicate)`);
      seen.add(dupKey);
      // "all" already splits everything: a second reset at the same instant would be an empty segment or typo
      const others = RESET_TYPES.filter(t => t !== type && (t === 'all' || type === 'all'));
      if (others.some(t => seen.has(`${t}:${r.when}`)))
        throw new Error(`${where}: "all" already splits all counters at ${r.when}, keep only that entry`);
      exact.push({ when: ms, type, note: r.note ?? '', week: weekStart(ms) });
    });
    return { weeks: {}, exact };
  }
  if (value === null || typeof value !== 'object')
    throw new Error('must be a list [ ... ] or an object { "YYYY-MM-DD": "when" }');
  // Legacy form (#53): each key must be a real date YYYY-MM-DD AND a cycle week start (otherwise weekly.mjs would
  // silently ignore it); value must be a string.
  // Check: the week containing the end of that day (23:59:59.999 UTC, after any reset hour) must start on that day.
  for (const [key, when] of Object.entries(value)) {
    const where = `{ "${key}": ... }`;
    const ms = /^\d{4}-\d{2}-\d{2}$/.test(key) ? Date.parse(`${key}T23:59:59.999Z`) : NaN;
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== key) {
      throw new Error(
        `${where}: key must be a real date YYYY-MM-DD (e.g. "2026-01-04"), got ${JSON.stringify(key)}`,
      );
    }
    const start = weekStart(ms);
    if (start !== key)
      throw new Error(`${where}: ${key} is not a cycle week start (that week starts on ${start})`);
    if (typeof when !== 'string') {
      throw new Error(`${where}: value must be a string, got ${JSON.stringify(when)}`);
    }
  }
  return { weeks: { ...value }, exact: [] };
}

// Manually declared plans (plans / forfaits key).
const PLAN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LABEL_RE = /^[\p{L}\p{N} .+-]+$/u;
function compareText(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
/**
 * Validates and normalizes manually declared `plans` (`{ "YYYY-MM-DD": "label" }`, sorted by date).
 * Labels use a restricted alphabet (no parentheses or `%` so status sentences stay unambiguous); each date's week is
 * evaluated at the cycle reset hour so reset days land in the new week.
 * @param {Object | undefined} value raw `plans` config value
 * @param {{ day: string, dayNum: number, hourUTC: string }} cycle normalized reset cycle
 * @param {(ms: number) => string} weekStart cycle helper assigning each instant to its plan week
 * @returns {Array<{ date: string, week: string, plan: string, changed: boolean }>} sorted plan entries
 */
export function parsePlans(value, cycle, weekStart) {
  if (value === undefined) return [];
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('must be an object { "YYYY-MM-DD": "label" }, e.g. { "2026-01-04": "Pro" }');
  const entries = Object.entries(value).map(([date, label]) => {
    const ms = PLAN_DATE_RE.test(date) ? Date.parse(`${date}T12:00:00Z`) : NaN;
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date)
      throw new Error(`unreadable or impossible date ${JSON.stringify(date)} (format YYYY-MM-DD, e.g. "2026-01-04")`);
    if (typeof label !== 'string')
      throw new Error(`"${date}": label must be a string, got ${JSON.stringify(label)}`);
    const plan = label.trim();
    if (!plan) throw new Error(`"${date}": empty label`);
    if ([...plan].length > 40) throw new Error(`"${date}": label exceeds 40 characters`);
    if (!LABEL_RE.test(plan)) {
      throw new Error(
        `"${date}": label "${plan}" contains disallowed characters `
        + '(letters, digits, space, . + -; no parentheses or %)',
      );
    }
    return { date, week: weekStart(Date.parse(`${date}T${cycle.hourUTC}:00Z`)), plan };
  }).sort((a, b) => compareText(a.date, b.date));
  entries.forEach((e, i) => {
    if (i && e.week === entries[i - 1].week) {
      throw new Error(
        `"${entries[i - 1].date}" and "${e.date}" fall in the same week (ambiguous: keep only one)`,
      );
    }
  });
  return entries.map((e, i) => ({
    ...e,
    changed: i > 0 && e.plan.toLowerCase() !== entries[i - 1].plan.toLowerCase(),
  }));
}

/**
 * Parses a UTC boundary field of a declared period.
 * @param {Object} period raw period object
 * @param {string} field boundary property name (`'start'` or `'end'`)
 * @param {string} where list index label for error messages
 * @returns {number} timestamp in ms
 */
function parseBound(period, field, where) {
  const ms = parseInstant(period[field]);
  if (Number.isNaN(ms)) {
    throw new Error(
      `${where} "${field}" must be a UTC date YYYY-MM-DDTHH:MMZ (e.g. "2026-12-21T19:00Z"), `
      + `got ${JSON.stringify(period[field])}`,
    );
  }
  return ms;
}

// Temporary promotions (promotions key, #134).
const PROMO_FIELDS = ['start', 'end', 'multiplier', 'fable', 'note'];
/** Multiplier bounds (values outside are more likely typos than promotions). */
const MULTIPLIER_MIN = 0.1, MULTIPLIER_MAX = 10;
/**
 * Validates and normalizes declared temporary `promotions` (`[{ start, end, multiplier, fable, note }]`).
 * Never inferred because promotions depend on account and plan (`fable: false` when Fable is billed via credits).
 * @param {Object[] | undefined} value raw `promotions` config list
 * @returns {Object[]} sorted, non-overlapping windows ({ debut, fin, multiplicateur, fable, note })
 */
export function parsePromotions(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('must be a list [{ "start": "...Z", "end": "...Z", "multiplier": 2 }]');
  const parsed = value.map((p, i) => {
    const where = `[${i}]`;
    if (p === null || typeof p !== 'object' || Array.isArray(p))
      throw new Error(`${where} must be an object { "start": "...Z", "end": "...Z", "multiplier": 2 }`);
    const unknown = Object.keys(p).find(k => !PROMO_FIELDS.includes(k));
    if (unknown !== undefined)
      throw new Error(`${where}: unknown field "${unknown}" (allowed fields: ${PROMO_FIELDS.join(', ')})`);
    const [debut, fin] = ['start', 'end'].map(field => parseBound(p, field, where));
    if (fin <= debut) throw new Error(`${where}: "end" (${p.end}) must be after "start" (${p.start})`);
    const m = p.multiplier;
    if (typeof m !== 'number' || !(m >= MULTIPLIER_MIN && m <= MULTIPLIER_MAX) || m === 1) {
      throw new Error(
        `${where} "multiplier" must be a number between ${MULTIPLIER_MIN} and ${MULTIPLIER_MAX}, `
        + `not equal to 1 (e.g. 2 = twice the usage), got ${JSON.stringify(m)}`,
      );
    }
    if (p.fable !== undefined && typeof p.fable !== 'boolean')
      throw new Error(`${where} "fable" must be true or false, got ${JSON.stringify(p.fable)}`);
    const note = p.note === undefined ? '' : p.note;
    if (typeof note !== 'string' || [...note].length > 40 || (note && !LABEL_RE.test(note)))
      throw new Error(`${where} "note": at most 40 characters (letters, digits, space, . + -)`);
    return { debut, fin, multiplicateur: m, fable: p.fable ?? true, note };
  }).sort((a, b) => a.debut - b.debut);
  const overlap = parsed.findIndex((p, i) => i > 0 && p.debut < parsed[i - 1].fin);
  if (overlap !== -1) {
    const start = new Date(parsed[overlap].debut).toISOString().slice(0, 16);
    throw new Error(`the promotion starting on ${start}Z overlaps the previous one`);
  }
  return parsed;
}

// Periods when Fable uses usage credits instead of plan limits (fableCredits key, #135).
const CREDITS_FIELDS = ['start', 'end'];
/**
 * Validates and normalizes `fableCredits` periods (`[{ start, end? }]`) when Fable uses usage credits instead of plan
 * limits (never inferred from plan labels; omitted `end` means ongoing).
 * @param {Object[] | undefined} value raw `fableCredits` config list
 * @returns {Array<{ debut: number, fin: number | null }>} sorted, non-overlapping credit periods
 */
export function parseFableCredits(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('must be a list [{ "start": "...Z", "end": "...Z" }] (end optional)');
  const parsed = value.map((p, i) => {
    const where = `[${i}]`;
    if (p === null || typeof p !== 'object' || Array.isArray(p))
      throw new Error(`${where} must be an object { "start": "...Z", "end": "...Z" } (end optional)`);
    const unknown = Object.keys(p).find(k => !CREDITS_FIELDS.includes(k));
    if (unknown !== undefined)
      throw new Error(`${where}: unknown field "${unknown}" (allowed fields: ${CREDITS_FIELDS.join(', ')})`);
    const debut = parseBound(p, 'start', where);
    const fin = p.end === undefined ? null : parseBound(p, 'end', where);
    if (fin !== null && fin <= debut)
      throw new Error(`${where}: "end" (${p.end}) must be after "start" (${p.start})`);
    return { debut, fin };
  }).sort((a, b) => a.debut - b.debut);
  const overlap = parsed.findIndex((p, i) => i > 0 && p.debut < (parsed[i - 1].fin ?? Infinity));
  if (overlap !== -1) {
    const start = new Date(parsed[overlap].debut).toISOString().slice(0, 16);
    throw new Error(`the period starting on ${start}Z overlaps the previous one`);
  }
  return parsed;
}

/**
 * Finds the root of the sonar repository when running inside a clone or worktree (`.git` directory or file).
 * Returns null for an installed app plugin or an npm package inside another project's `node_modules`.
 * @param {{ here: string, exists: (p: string) => boolean, join?: (a: string, b: string) => string }} opts path probes
 * @returns {string | null} sonar repository root, or null outside a sonar checkout
 */
export function sonarRoot({ here, exists, join = (a, b) => `${a}/${b}` }) {
  const plugin = join(here, '..');
  const root = join(plugin, '..');
  const manifest = join(join(plugin, '.claude-plugin'), 'plugin.json');
  return exists(manifest) && exists(join(root, '.git')) ? root : null;
}

/** Git-ignored data directory names allowed inside the code folder. */
export const DATA_DIRS = ['data', 'donnees'];

/**
 * Returns a refusal message if `path` lies inside the sonar repo where git could publish it, or null if allowed.
 * Only `data/` and `donnees/` under `here` are permitted, plus `here` itself when `settings` is true.
 * Uses `realRelative` so symlinks, Windows short names and casing differences cannot bypass the guard.
 * @param {Object} opts guard inputs (`{ root, here, path, source, relative, settings? }`)
 * @returns {string | null} refusal reason, or null if allowed
 */
export function refuseInsideRepo({ root, here, path, source, relative, settings = false }) {
  const outside = /^(?:\.\.(?:[\\/]|$)|[A-Za-z]:[\\/]|[\\/])/;
  if (outside.test(relative(root, path))) return null;
  const r = relative(here, path);
  if (r === '' ? settings : DATA_DIRS.includes(r.split(/[\\/]/)[0])) return null;
  return `${source} (${path}) is inside the sonar repository (${root}), outside data/ or donnees/ of the dashboard: `
    + `data could be published. Choose a directory outside the repository, or data/ (or donnees/) inside ${here}.`;
}

/** Entries inside the code folder that identify a git clone rather than an installed package. */
export const CLONE_MARKERS = ['.git', 'config.local.json', 'donnees'];
/**
 * Chooses the base folder for settings and data (`CONSO_TOKENS_DIR`, clone folder, or `<home>/.conso-tokens`).
 * `CONSO_TOKENS_SONAR=1` forces package mode so sonar launchers share one archive regardless of install location.
 * @param {Object} opts detection inputs (`{ here, exists, env?, home, join? }`)
 * @returns {{ mode: 'clone' | 'package', base: string, forced: boolean }} resolved base directory and mode
 */
export function chooseBase({ here, exists, env = {}, home, join = (a, b) => `${a}/${b}` }) {
  const clone = env.CONSO_TOKENS_SONAR !== '1'
    && (CLONE_MARKERS.some(n => exists(join(here, n))) || sonarRoot({ here, exists, join }) !== null);
  const mode = clone ? 'clone' : 'package';
  let forced = typeof env.CONSO_TOKENS_DIR === 'string' && env.CONSO_TOKENS_DIR.trim()
    ? env.CONSO_TOKENS_DIR.trim()
    : null;
  // "~" / "~/..." = home directory; a relative path would depend on cwd (two bases depending on where you run) -> error
  if (forced && (forced === '~' || /^~[\\/]/.test(forced)))
    forced = forced === '~' ? home : join(home, forced.slice(2));
  if (forced && !/^([A-Za-z]:[\\/]|[\\/])/.test(forced))
    throw new Error(`CONSO_TOKENS_DIR (${forced}) must be an absolute path or start with ~/`);
  const defaultBase = mode === 'clone' ? here : join(home, '.conso-tokens');
  return { mode, base: forced ?? defaultBase, forced: forced !== null };
}

// Bilingual config keys (lot 1): English and legacy French pairs.
const KEY_PAIRS = [
  ['dataDir', 'dossierDonnees'], ['projectPattern', 'motifProjet'], ['renameProjects', 'renommerProjets'],
  ['weeklyReset', 'remiseAZero'], ['plans', 'forfaits'], ['gaps', 'trous'],
];
const CYCLE_FIELD_PAIRS = [['day', 'jour'], ['hourUTC', 'heureUTC']];
const RESET_FIELD_PAIR = ['when', 'quand'];
function oneNamePerField(obj, pairs, where) {
  // Invalid shape is rejected later with its own error message
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const copy = { ...obj };
  for (const [current, legacy] of pairs) {
    if (obj[current] !== undefined && obj[legacy] !== undefined)
      throw new Error(`${where}: "${current}" and "${legacy}" are two names for the same field, keep only one`);
    if (obj[legacy] !== undefined) { copy[current] = obj[legacy]; delete copy[legacy]; }
  }
  return copy;
}
/**
 * Returns a copy of the raw config normalized from legacy French keys to canonical English keys.
 * Rejects configs specifying both names of the same setting; keeps reset type `"hebdo"` canonical on disk.
 * @param {Object} c raw parsed `config.local.json` object
 * @returns {Object} normalized config object
 */
export function legacyNames(c) {
  const copy = { ...c };
  for (const [current, legacy] of KEY_PAIRS) {
    if (c[current] !== undefined && c[legacy] !== undefined)
      throw new Error(`"${current}" and "${legacy}" are two names for the same setting, keep only one`);
    if (c[legacy] !== undefined) { copy[current] = c[legacy]; delete copy[legacy]; }
  }
  if (copy.weeklyReset !== undefined)
    copy.weeklyReset = oneNamePerField(copy.weeklyReset, CYCLE_FIELD_PAIRS, 'weeklyReset');
  if (Array.isArray(copy.resets)) {
    copy.resets = copy.resets.map((r, i) => {
      const entry = oneNamePerField(r, [RESET_FIELD_PAIR], `resets[${i}]`);
      return entry !== null && typeof entry === 'object' && entry.type === 'weekly'
        ? { ...entry, type: 'hebdo' }
        : entry;
    });
  }
  return copy;
}

/** Default cache rebuild settings (TTL and minimum cache-write token threshold) for main and subagents. */
export const DEFAULT_CACHE = {
  main: { ttl: 'auto', minWrite: 20000 },
  subagents: { ttl: 'auto', minWrite: 10000 },
};
const TTLS = ['auto', '5m', '1h'];
/**
 * Validates and normalizes the `cache` setting (`ttl`: `"auto"`, `"5m"` or `"1h"`; positive integer `minWrite`).
 * @param {Object | undefined} value raw `cache` config value
 * @returns {{ main: Object, subagents: Object }} normalized cache settings ({ ttl, minWrite } each)
 */
export function parseCache(value) {
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (value === undefined)
    return { main: { ...DEFAULT_CACHE.main }, subagents: { ...DEFAULT_CACHE.subagents } };
  if (!isObj(value))
    throw new Error('must be an object { "main": { "ttl": "auto", "minWrite": 20000 }, "subagents": { ... } }');
  const unknownKey = Object.keys(value).find(k => !['main', 'subagents'].includes(k));
  if (unknownKey) throw new Error(`unknown key "${unknownKey}" (main or subagents)`);
  const parseEntry = (name, defaults) => {
    const v = value[name];
    if (v === undefined) return { ...defaults };
    if (!isObj(v)) throw new Error(`"${name}" must be an object { "ttl": ..., "minWrite": ... }`);
    const unknownField = Object.keys(v).find(k => !['ttl', 'minWrite'].includes(k));
    if (unknownField) throw new Error(`"${name}": unknown field "${unknownField}" (ttl or minWrite)`);
    const ttl = v.ttl ?? defaults.ttl;
    if (!TTLS.includes(ttl)) throw new Error(`"${name}.ttl": ${JSON.stringify(ttl)}, expected "auto", "5m" or "1h"`);
    const minWrite = v.minWrite ?? defaults.minWrite;
    if (!Number.isInteger(minWrite) || minWrite < 1)
      throw new Error(`"${name}.minWrite": positive integer expected, got ${JSON.stringify(minWrite)}`);
    return { ttl, minWrite };
  };
  return { main: parseEntry('main', DEFAULT_CACHE.main), subagents: parseEntry('subagents', DEFAULT_CACHE.subagents) };
}

/** Default maximum share of calls above 150k context tokens (50%). */
export const DEFAULT_CONTEXT_GOAL = { maxShare: 0.5 };
/**
 * Validates and normalizes `contextGoal` (`maxShare` as a whole percentage in 0.01..1; the 150k threshold is fixed).
 * @param {Object | undefined} value raw `contextGoal` config value
 * @returns {{ maxShare: number }} normalized context goal
 */
export function parseContextGoal(value) {
  if (value === undefined) return { ...DEFAULT_CONTEXT_GOAL };
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('must be an object { "maxShare": 0.5 }');
  const unknownField = Object.keys(value).find(k => k !== 'maxShare');
  if (unknownField)
    throw new Error(`unknown field "${unknownField}" (only maxShare exists; the 150k threshold is fixed)`);
  // Explicit null is rejected (never silently falls back to default)
  const p = Object.hasOwn(value, 'maxShare') ? value.maxShare : DEFAULT_CONTEXT_GOAL.maxShare;
  // Round to whole percent before comparing: 0.29 * 100 is 28.999999999999996; bounds 1..100 prevent 1e-11 -> 0
  const r = typeof p === 'number' ? Math.round(p * 100) : NaN;
  if (!(r >= 1 && r <= 100) || Math.abs(p * 100 - r) > 1e-9) {
    throw new Error(
      `"maxShare": number from 0.01 to 1 as a whole percent (e.g. 0.4 = 40%), got ${JSON.stringify(p)}`,
    );
  }
  return { maxShare: r / 100 };
}

/**
 * Picks the default data subdirectory (`"donnees"` only if it is the sole existing one, else `"data"`).
 * Throws if both `"data"` and `"donnees"` exist under `base`.
 * @param {{ base: string, exists: (p: string) => boolean, join?: (a: string, b: string) => string }} opts probes
 * @returns {'data' | 'donnees'} chosen subdirectory name
 */
export function chooseDataDir({ base, exists, join = (a, b) => `${a}/${b}` }) {
  const data = exists(join(base, 'data')), donnees = exists(join(base, 'donnees'));
  if (data && donnees)
    throw new Error(`both "data" and "donnees" folders exist in ${base}: keep only one (or set dataDir)`);
  return donnees ? 'donnees' : 'data';
}

/** Display name assigned to Claude Desktop scratch workspaces. */
export const CLAUDE_DESKTOP_SCRATCH_NAME = 'Claude Desktop (scratch)';
// Claude Desktop app folder before scratch-workspaces (Local/Roaming, Application Support, .config/.local):
// a user folder under ~/Documents/claude/... or ~/.claude/... is never grouped by mistake.
const SCRATCH_WORKSPACES =
  '(?:^|-)(?:Local|Roaming|Application-Support|config|share)-Claude-(?:.*-)?scratch-workspaces(?:-|$)';
const SCRATCH_TEMP = '(?:^|-)(?:temp|tmp)-claude-(?:.*-)?scratchpad(?:$|-)';
const SCRATCH_CLAUDE_DESKTOP = new RegExp(`${SCRATCH_WORKSPACES}|${SCRATCH_TEMP}`, 'i');
/**
 * Builds a workspace display-name resolver from log keys or archived project fields (idempotent).
 * User rules (`rename`, then `pattern`) run before default Claude Desktop scratch grouping so they can override it.
 * @param {{ home?: string, pattern?: RegExp | null, rename?: Array<[RegExp, string]> }} [opts] naming rules
 * @returns {(key: string) => string} project display-name resolver
 */
export function makeProjectName({ home = '', pattern = null, rename = [] } = {}) {
  const prefix = home ? home.replace(/[^A-Za-z0-9]/g, '-') + '-' : '';
  const prefixLower = prefix.toLowerCase();
  return function projectName(key) {
    if (key === 'Cowork') return 'Cowork';
    for (const [re, name] of rename) if (re.test(key)) return name;
    if (key === CLAUDE_DESKTOP_SCRATCH_NAME) return CLAUDE_DESKTOP_SCRATCH_NAME;
    const stripped = key.replace(/--claude-worktrees.*$/i, '');
    const extracted = pattern && stripped.match(pattern)?.[1];
    if (extracted) return extracted;
    const short = prefix && stripped.toLowerCase().startsWith(prefixLower)
      ? stripped.slice(prefix.length) || stripped
      : stripped;
    if (SCRATCH_CLAUDE_DESKTOP.test(short)) return CLAUDE_DESKTOP_SCRATCH_NAME;
    return short;
  };
}

// Known missing-log periods (gaps / trous key).
const GAP_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const GAP_MIN_YEAR = 2020;
function calendarDate(text, label, maxYear) {
  const ms = typeof text === 'string' && GAP_DATE_RE.test(text) ? Date.parse(`${text}T12:00:00Z`) : NaN;
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== text) {
    throw new Error(
      `${label} must be a real date YYYY-MM-DD (e.g. "2026-01-10"), got ${JSON.stringify(text)}`,
    );
  }
  const year = +text.slice(0, 4);
  if (year < GAP_MIN_YEAR || year > maxYear) {
    throw new Error(`${label}: year ${year} out of [${GAP_MIN_YEAR}, ${maxYear}]`);
  }
}

/**
 * Validates known missing-log periods (`gaps` / `trous` key: `[[start, end, reason], ...]`).
 * Rejects impossible calendar dates and implausible years so downstream day-by-day loops stay bounded.
 * @param {Array<[string, string, string]> | undefined} value raw `gaps` config value
 * @param {number} [maxYear] upper year bound (defaults to current UTC year + 1)
 * @returns {Array<[string, string, string]>} validated gap triplets
 */
export function parseGaps(value, maxYear = new Date().getUTCFullYear() + 1) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('must be a list [[start, end, reason], ...]');
  return value.map((entry, i) => {
    const where = `[${i}]`;
    if (!Array.isArray(entry) || entry.length !== 3) {
      throw new Error(`${where} must be a triplet [start, end, reason]`);
    }
    const [start, end, reason] = entry;
    calendarDate(start, `${where} start`, maxYear);
    calendarDate(end, `${where} end`, maxYear);
    if (start > end) throw new Error(`${where}: start (${start}) is after end (${end})`);
    if (typeof reason !== 'string') {
      throw new Error(`${where} "reason" must be a string, got ${JSON.stringify(reason)}`);
    }
    return [start, end, reason];
  });
}

/** Default IANA time zone for calendar days. */
export const DEFAULT_TIMEZONE = 'Europe/Paris';
/**
 * Validates and normalizes `timeZone` via `Intl` to its canonical IANA identifier.
 * @param {string | undefined} value raw `timeZone` config value
 * @returns {string} canonical IANA time zone name
 */
export function parseTimeZone(value) {
  if (value === undefined) return DEFAULT_TIMEZONE;
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`must be a non-empty IANA time zone (e.g. "Europe/Paris"), got ${JSON.stringify(value)}`);
  }
  const raw = value.trim();
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: raw }).resolvedOptions().timeZone;
  } catch {
    throw new Error(`unknown IANA time zone ${JSON.stringify(raw)} (e.g. "Europe/Paris", "America/New_York")`);
  }
}

// Per-step timeout bounds for local-server updates (`updateTimeoutSeconds` key, issue #92), in seconds.
export const UPDATE_TIMEOUT_MIN = 5;
export const UPDATE_TIMEOUT_MAX = 3600;
export const UPDATE_TIMEOUT_DEFAULT = 120;
/**
 * Validates `updateTimeoutSeconds` (integer seconds between `UPDATE_TIMEOUT_MIN` and `UPDATE_TIMEOUT_MAX`).
 * @param {number | undefined} value raw `updateTimeoutSeconds` config value
 * @returns {number} validated timeout in seconds
 */
export function parseUpdateTimeout(value) {
  if (value === undefined) return UPDATE_TIMEOUT_DEFAULT;
  if (!Number.isInteger(value) || value < UPDATE_TIMEOUT_MIN || value > UPDATE_TIMEOUT_MAX) {
    throw new Error(
      `must be an integer between ${UPDATE_TIMEOUT_MIN} and ${UPDATE_TIMEOUT_MAX} (seconds), `
      + `got ${JSON.stringify(value)}`,
    );
  }
  return value;
}

/**
 * Validates the `antigravity` setting (`{ enabled: boolean }`, off by default).
 * Stored as an object rather than a boolean so future source settings fit without changing its shape.
 * @param {Object | undefined} value raw `antigravity` config value
 * @returns {{ enabled: boolean }} normalized Antigravity setting
 */
export function parseAntigravity(value) {
  if (value === undefined) return { enabled: false };
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('must be an object { "enabled": true }');
  const field = Object.keys(value).find(k => k !== 'enabled');
  if (field !== undefined) throw new Error(`unknown field "${field}" (allowed field: enabled)`);
  if (typeof value.enabled !== 'boolean')
    throw new Error(`"enabled" must be true or false, got ${JSON.stringify(value.enabled)}`);
  return { enabled: value.enabled };
}

/**
 * Resolves the effective Antigravity source state from config and page choice (`config` wins and locks the switch).
 * @param {Object | undefined} config raw `antigravity` value from `config.local.json`, or undefined
 * @param {Object | undefined} page raw `antigravity` value from `page-settings.json`, or undefined
 * @returns {{ enabled: boolean, locked: boolean }} effective state and lock flag
 */
export function chooseAntigravity(config, page) {
  const locked = config !== undefined;
  return { ...parseAntigravity(locked ? config : page), locked };
}
