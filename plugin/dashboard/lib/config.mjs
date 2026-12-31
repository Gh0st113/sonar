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

// Code folder = package root (this file lives in lib/): clone or package, bundled prices, safety checks
export const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const choice = chooseBase({ here: HERE, exists: existsSync, env: process.env, home: homedir(), join });
export const MODE = choice.mode;
export const BASE = resolve(choice.base);
export const BASE_FORCED = choice.forced; // via CONSO_TOKENS_DIR
// Sonar repo around the code, even when launched by sonar ("package" mode): the guard depends on location, not mode
const repo = sonarRoot({ here: HERE, exists: existsSync, join });
if (repo !== null) {
  const refusal = refuseInsideRepo({
    root: repo, here: HERE, path: BASE, relative: realRelative, settings: true,
    source: choice.forced ? 'CONSO_TOKENS_DIR' : 'settings directory',
  });
  if (refusal) throw new Error(`conso-tokens: ${refusal}`);
}
// Prices: bundled read-only file (package mode) and the one written by update-prices.mjs (takes priority)
export const BUNDLED_PRICES = join(HERE, 'tarifs.json');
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
// "~" alone or "~/..." = home directory; "~other" rejected (ambiguous meaning)
const resolvePath = (k, p) => {
  requireString(k, p);
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) return join(homedir(), p.slice(1));
  if (p.startsWith('~')) fail(`"${k}": only "~" and "~/..." are accepted`);
  return resolve(BASE, p);
};

// Data directory (donnees.json, archive-appels.json, releves.json, export/): preferably outside the repo.
// Without an explicit path (dataDir or dossierDonnees): data/, or donnees/ if it is the sole existing one.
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
export const projectName = makeProjectName({ home: homedir(), pattern, rename });

// Weekly reset (day and UTC time): weeklyReset / remiseAZero key, default Sunday 10:00 UTC. Sole reader of this key.
let cycle;
try { cycle = parseCycle(c.weeklyReset); } catch (e) { fail(`weeklyReset ${e.message}`); }
export const RESET_CYCLE = cycle;
// Used limit resets, two forms (validation in settings.mjs):
//  - legacy { "YYYY-MM-DD (first day of week)": "when" } -> RESETS (whole week lost, as before);
//  - new [{ "when": "YYYY-MM-DDTHH:MMZ", "type": "weekly" | "hebdo" | "fable" | "all", "note": "..." }]
//    -> EXACT_RESETS (splits the all-models week for "hebdo", 5h and weekly Fable windows for "fable", all three
//    for "all").
let resets;
try { resets = parseResets(c.resets ?? undefined, createCycle(RESET_CYCLE).weekStart); }
catch (e) { fail(`resets ${e.message}`); }
export const RESETS = resets.weeks;
export const EXACT_RESETS = resets.exact;
// Declared temporary promotions (promotions key, #134), default: none (validation in settings.mjs)
let promotions;
try { promotions = parsePromotions(c.promotions); } catch (e) { fail(`promotions ${e.message}`); }
export const PROMOTIONS = promotions;
// Periods when Fable uses usage credits (fableCredits key, #135), default: none (validation in settings.mjs)
let fableCredits;
try { fableCredits = parseFableCredits(c.fableCredits); } catch (e) { fail(`fableCredits ${e.message}`); }
export const FABLE_CREDITS = fableCredits;
// Manually declared plans (plans / forfaits key): [{ date, week, plan, changed }] sorted by date
let plans;
try { plans = parsePlans(c.plans, RESET_CYCLE, createCycle(RESET_CYCLE).weekStart); }
catch (e) { fail(`plans ${e.message}`); }
export const PLANS = plans;
// Cache rebuild settings (cache key): { main, subagents }, each { ttl, minWrite }
let cache;
try { cache = parseCache(c.cache); } catch (e) { fail(`cache ${e.message}`); }
export const CACHE = cache;
// Context goal (contextGoal key, issue #16): { maxShare }, default 0.5
let contextGoal;
try { contextGoal = parseContextGoal(c.contextGoal); } catch (e) { fail(`contextGoal ${e.message}`); }
export const CONTEXT_GOAL = contextGoal;
// Known missing-log periods: [[first day, last day, reason], ...] (orange band on page)
let gaps;
try { gaps = parseGaps(c.gaps); } catch (e) { fail(`gaps ${e.message}`); }
export const GAPS = gaps;
// Calendar-day time zone (timeZone key, issue #98): default Europe/Paris
let timeZone;
try { timeZone = parseTimeZone(c.timeZone); } catch (e) { fail(`timeZone ${e.message}`); }
export const TIMEZONE = timeZone;
// Per-step timeout for Refresh (updateTimeoutSeconds key, issue #92): default 120s
let updateTimeout;
try { updateTimeout = parseUpdateTimeout(c.updateTimeoutSeconds); }
catch (e) { fail(`updateTimeoutSeconds ${e.message}`); }
export const UPDATE_TIMEOUT_S = updateTimeout;
// Antigravity source (#130): antigravity key, else page choice, else CONSO_TOKENS_ANTIGRAVITY=1 (when launched from
// Sonar in Antigravity), else off (rule in settings.mjs).
// When the key is set, page-settings.json is not read so a corrupted file cannot block anything.
function decideAntigravity({ antigravity }) {
  if (antigravity === undefined) {
    const pageChoice = readPageSettings(DATA_DIR);
    if (pageChoice !== undefined) return chooseAntigravity(undefined, pageChoice);
    const fromEnv = process.env.CONSO_TOKENS_ANTIGRAVITY === '1' ? { enabled: true } : undefined;
    return chooseAntigravity(undefined, fromEnv);
  }
  try { return chooseAntigravity(antigravity); } catch (e) { return fail(`antigravity ${e.message}`); }
}
// An invalid key halts immediately, like all other settings. page-settings.json is only read lazily when `enabled` or
// `locked` is requested so a corrupted file cannot stop the server from starting, allowing the page to repair it.
if (c.antigravity !== undefined) decideAntigravity(c);
export const ANTIGRAVITY = {
  get enabled() { return decideAntigravity(c).enabled; },
  get locked() { return decideAntigravity(c).locked; },
};

// State for the page, re-read on every call: the server stays open while files change. `enabled: null` and locked if
// config.local.json is unreadable (we cannot tell what it decides); off if page-settings.json is broken, so the
// switch can repair it.
export function reloadAntigravity() {
  const unknown = { enabled: null, locked: true };
  let config;
  try { config = readConfig(); } catch { return unknown; }
  try { return decideAntigravity(config); }
  catch { return config.antigravity === undefined ? { enabled: false, locked: false } : unknown; }
}
