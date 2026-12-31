// Per-user settings: config.local.json in the base folder (git-ignored; template: config.example.json).
// Base folder (issue #19, chooseBase in settings.mjs): the scripts folder for a clone, ~/.conso-tokens for the npm
// package, or CONSO_TOKENS_DIR. Without config.local.json, everything works with the defaults below.
import { readFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  parseCycle, parseResets, parsePlans, parseCache, parseContextGoal, parseGaps, parseTimeZone, chooseBase,
  legacyNames, chooseDataDir, makeProjectName, parseUpdateTimeout, parsePromotions, parseFableCredits,
  chooseAntigravity, DATA_DIRS, sonarRoot, refuseInsideRepo,
} from './settings.mjs';
import { readPageSettings } from './page-settings.mjs';
import { realRelative } from './files.mjs';
import { createCycle } from './week.mjs';

/** Package root directory (parent of `lib/`), used for bundled prices and safety checks. */
export const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const choice = chooseBase({ here: HERE, exists: existsSync, env: process.env, home: homedir(), join });
export const MODE = choice.mode;
export const BASE = resolve(choice.base);
/** True when `BASE` was explicitly set via `CONSO_TOKENS_DIR`. */
export const BASE_FORCED = choice.forced;
/**
 * Enclosing sonar repository root, even in package mode (`--sonar`), because the publishing guard depends on location
 * rather than mode.
 */
const repo = sonarRoot({ here: HERE, exists: existsSync, join });
if (repo !== null) {
  const refusal = refuseInsideRepo({
    root: repo, here: HERE, path: BASE, relative: realRelative, settings: true,
    source: choice.forced ? 'CONSO_TOKENS_DIR' : 'settings directory',
  });
  if (refusal) throw new Error(`conso-tokens: ${refusal}`);
}
/** Bundled read-only `tarifs.json` shipped with the package. */
export const BUNDLED_PRICES = join(HERE, 'tarifs.json');
/** User-updated `tarifs.json` written by `update-prices.mjs` (takes priority over `BUNDLED_PRICES`). */
export const WRITTEN_PRICES = join(BASE, 'tarifs.json');
const fail = m => { throw new Error(`config.local.json: ${m}`); };
function readConfig() {
  let raw = {};
  try { raw = JSON.parse(readFileSync(join(BASE, 'config.local.json'), 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') fail(`unreadable (${e.message})`); }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('must contain an object { ... }');
  // Legacy French keys are normalized to canonical English keys so the rest of this file reads one set of keys
  try { return legacyNames(raw); } catch (e) { return fail(e.message); }
}
const c = readConfig();
const requireString = (k, v) => {
  if (typeof v !== 'string' || !v) fail(`"${k}" must be a non-empty string`);
  return v;
};
const parseRegex = (k, v) => {
  try { return new RegExp(requireString(k, v), 'i'); }
  catch (e) { fail(`"${k}" is not a valid regular expression (${e.message})`); }
};
/**
 * Resolves a config path relative to `BASE`, expanding `"~"` or `"~/..."` to the home directory (`"~other"` rejected).
 * @param {string} k config key name for error messages
 * @param {string} p raw path string
 * @returns {string} resolved absolute path
 */
const resolvePath = (k, p) => {
  requireString(k, p);
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) return join(homedir(), p.slice(1));
  if (p.startsWith('~')) fail(`"${k}": only "~" and "~/..." are accepted`);
  return resolve(BASE, p);
};

/**
 * Picks the default data subdirectory name (`data/` or sole existing `donnees/`) when `dataDir` is omitted.
 * @returns {'data' | 'donnees'} default data subdirectory name
 */
function resolveDefaultDataDir() {
  try {
    return chooseDataDir({
      base: BASE,
      exists: p => statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false,
      join,
    });
  } catch (e) {
    throw new Error(`conso-tokens: ${e.message}`);
  }
}
export const DATA_DIR = c.dataDir === undefined
  ? join(BASE, resolveDefaultDataDir())
  : resolvePath('dataDir', c.dataDir);
// Safety guard in all modes: inside the code folder, and anywhere in the sonar repo if present, data may ONLY go in
// data/ or donnees/ (git-ignored); elsewhere it could be committed and published, or wiped by a package update.
if (repo !== null) {
  const refusal = refuseInsideRepo({
    root: repo, here: HERE, path: DATA_DIR, relative: realRelative, source: 'dataDir (or dossierDonnees)',
  });
  if (refusal) fail(`${refusal} A relative path starts from ${BASE}.`);
}
const insideCode = p => {
  const r = relative(HERE, p);
  return !(isAbsolute(r) || r === '..' || r.startsWith('..' + sep) || r.startsWith('../'));
};
const rel = relative(HERE, DATA_DIR);
if (insideCode(DATA_DIR) && !DATA_DIRS.includes(rel.split(/[\\/]/)[0])) {
  fail(
    `dataDir (or dossierDonnees) (${DATA_DIR}) is inside the repository outside data/ or donnees/: `
    + 'data could be published. Choose a directory outside the repository, or data/ (donnees/ also accepted).',
  );
}
// Installed package: nothing is written inside its folder, not even donnees/ (an update would wipe it)
if (repo === null && MODE === 'package' && (insideCode(BASE) || insideCode(DATA_DIR))) {
  const offending = insideCode(BASE)
    ? `CONSO_TOKENS_DIR (${BASE})`
    : `dataDir (or dossierDonnees) (${DATA_DIR})`;
  throw new Error(
    `conso-tokens: ${offending} is inside the installed package folder (${HERE}): `
    + 'an update would wipe it. Choose another directory.',
  );
}
try { mkdirSync(DATA_DIR, { recursive: true }); }
catch (e) { fail(`unable to create data directory: ${DATA_DIR} (${e.code})`); }

// Workspace display name from its log key (e.g. "C--Users-me-Documents-Code-project").
// projectPattern: regex whose group 1 is the name; without a pattern (or no match), the key minus the home prefix.
// renameProjects: [[regex, display name], ...] checked first (e.g. hide a sensitive folder).
const pattern = c.projectPattern === undefined ? null : parseRegex('projectPattern', c.projectPattern);
if (c.renameProjects !== undefined && !Array.isArray(c.renameProjects))
  fail('"renameProjects" must be a list [[pattern, name], ...]');
const rename = (c.renameProjects ?? []).map((p, i) => {
  if (!Array.isArray(p) || p.length !== 2) fail(`renameProjects[${i}] must be a pair [pattern, name]`);
  return [parseRegex(`renameProjects[${i}]`, p[0]), requireString(`renameProjects[${i}]`, p[1])];
});
/** Workspace display-name resolver built from `projectPattern` and `renameProjects`. */
export const projectName = makeProjectName({ home: homedir(), pattern, rename });

let cycle;
try { cycle = parseCycle(c.weeklyReset); } catch (e) { fail(`weeklyReset ${e.message}`); }
/** Weekly reset cycle (`weeklyReset` / `remiseAZero`, default Sunday 10:00 UTC). */
export const RESET_CYCLE = cycle;
let resets;
try { resets = parseResets(c.resets ?? undefined, createCycle(RESET_CYCLE).weekStart); }
catch (e) { fail(`resets ${e.message}`); }
/** Legacy whole-week resets (`{ "YYYY-MM-DD": "when" }`), marking entire weeks lost. */
export const RESETS = resets.weeks;
/** Exact declared resets (`[{ when, type, note, week }]`) splitting weekly, Fable or all counters. */
export const EXACT_RESETS = resets.exact;
let promotions;
try { promotions = parsePromotions(c.promotions); } catch (e) { fail(`promotions ${e.message}`); }
/** Declared temporary promotions (`promotions` key, #134; default none). */
export const PROMOTIONS = promotions;
let fableCredits;
try { fableCredits = parseFableCredits(c.fableCredits); } catch (e) { fail(`fableCredits ${e.message}`); }
/** Declared periods when Fable uses usage credits (`fableCredits` key, #135; default none). */
export const FABLE_CREDITS = fableCredits;
let plans;
try { plans = parsePlans(c.plans, RESET_CYCLE, createCycle(RESET_CYCLE).weekStart); }
catch (e) { fail(`plans ${e.message}`); }
/** Manually declared plans (`plans` / `forfaits` key), sorted by date. */
export const PLANS = plans;
let cache;
try { cache = parseCache(c.cache); } catch (e) { fail(`cache ${e.message}`); }
/** Cache rebuild settings (`cache` key): `{ main, subagents }`, each `{ ttl, minWrite }`. */
export const CACHE = cache;
let contextGoal;
try { contextGoal = parseContextGoal(c.contextGoal); } catch (e) { fail(`contextGoal ${e.message}`); }
/** Context goal (`contextGoal` key, issue #16): `{ maxShare }`, default 0.5. */
export const CONTEXT_GOAL = contextGoal;
let gaps;
try { gaps = parseGaps(c.gaps); } catch (e) { fail(`gaps ${e.message}`); }
/** Known missing-log periods (`[[firstDay, lastDay, reason], ...]`, rendered as orange bands). */
export const GAPS = gaps;
let timeZone;
try { timeZone = parseTimeZone(c.timeZone); } catch (e) { fail(`timeZone ${e.message}`); }
/** Calendar-day IANA time zone (`timeZone` key, issue #98; default `Europe/Paris`). */
export const TIMEZONE = timeZone;
let updateTimeout;
try { updateTimeout = parseUpdateTimeout(c.updateTimeoutSeconds); }
catch (e) { fail(`updateTimeoutSeconds ${e.message}`); }
/** Per-step timeout in seconds for Refresh (`updateTimeoutSeconds` key, issue #92; default 120). */
export const UPDATE_TIMEOUT_S = updateTimeout;
/**
 * Resolves the Antigravity source state from `config.local.json`, `page-settings.json`, or `CONSO_TOKENS_ANTIGRAVITY`.
 * Skips reading `page-settings.json` when the config key is set so a corrupt file cannot block startup.
 * @param {{ antigravity?: Object }} cfg normalized config object
 * @returns {{ enabled: boolean, locked: boolean }} resolved Antigravity state
 */
function decideAntigravity({ antigravity }) {
  if (antigravity === undefined) {
    const pageChoice = readPageSettings(DATA_DIR);
    if (pageChoice !== undefined) return chooseAntigravity(undefined, pageChoice);
    const fromEnv = process.env.CONSO_TOKENS_ANTIGRAVITY === '1' ? { enabled: true } : undefined;
    return chooseAntigravity(undefined, fromEnv);
  }
  try { return chooseAntigravity(antigravity); } catch (e) { return fail(`antigravity ${e.message}`); }
}
// An invalid config key halts immediately, like all other settings.
if (c.antigravity !== undefined) decideAntigravity(c);
/**
 * Lazy Antigravity source state; reads `page-settings.json` on access so a corrupt file cannot stop server startup and
 * the page can still repair it.
 */
export const ANTIGRAVITY = {
  get enabled() { return decideAntigravity(c).enabled; },
  get locked() { return decideAntigravity(c).locked; },
};

/**
 * Re-reads Antigravity state from disk on every call for the live local server.
 * Returns `{ enabled: null, locked: true }` if `config.local.json` is unreadable, and `{ enabled: false,
 * locked: false }` if only `page-settings.json` is broken so the switch can repair it.
 * @returns {{ enabled: boolean | null, locked: boolean }} current Antigravity state
 */
export function reloadAntigravity() {
  const unknown = { enabled: null, locked: true };
  let config;
  try { config = readConfig(); } catch { return unknown; }
  try { return decideAntigravity(config); }
  catch { return config.antigravity === undefined ? { enabled: false, locked: false } : unknown; }
}
