// Converts donnees.json (output of aggregate.mjs) into JSON tables for the dashboard (export/ directory), then
// prints the CHECKS line and, in a clone, a REPO line if the repository changed.
// When the Antigravity source is enabled (#130): also emits "..._antigravity" tables from donnees-antigravity.json.
// Usage: node export.mjs
import { existsSync, readFileSync, readdirSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCycle } from './lib/week.mjs';
import { DEFAULT_TIMEZONE, parseTimeZone } from './lib/settings.mjs';
import { buildTables, isLegacyFormat } from './lib/tables.mjs';
import { buildAntigravityTables, SUFFIX } from './lib/aggregates-antigravity.mjs';
import { checkData, checkAntigravity, formatReport } from './lib/checks.mjs';
import { repoStatus } from './lib/repo.mjs';
import { withLock, writeAtomic } from './lib/files.mjs';
import { buildStandaloneHtml } from './lib/bundle.mjs';

export const HELP = `Usage: conso-tokens export

  Reads donnees.json, writes JSON tables to export/, and generates standalone dashboard.html.
  --help, -h      prints this help`;

export function parseExportOptions(argv) {
  let help = false;
  for (const a of argv) {
    if (a === '--help' || a === '-h') { help = true; continue; }
    throw new Error(`unknown option "${a}"`);
  }
  return { help };
}

/**
 * Returns the label of the reset cycle recorded in `donnees.json` if it differs from the current config.
 * @param {Object} data parsed `donnees.json` payload
 * @param {{ day: string, dayNum: number, hourUTC: string }} cycle configured reset cycle
 * @returns {string | null} mismatched cycle label, or null if matching or absent
 */
export function mismatchedCycle(data, cycle) {
  const r = data?.reset;
  if (!r) return null;
  let recorded;
  try {
    recorded = parseCycle({ day: r.jour, hourUTC: r.heureUTC });
  } catch {
    return `${r.jour ?? '?'} ${r.heureUTC ?? '?'} UTC`;
  }
  if (recorded.dayNum === cycle.dayNum && recorded.hourUTC === cycle.hourUTC) return null;
  return `${recorded.day} ${recorded.hourUTC} UTC`;
}

/**
 * Returns the time zone recorded in `donnees.json` if it differs from the current config.
 * An older file without a `timeZone` field is treated as `Europe/Paris`.
 * @param {Object} data parsed `donnees.json` payload
 * @param {string} timeZone configured IANA time zone
 * @returns {string | null} mismatched time zone, or null if matching
 */
export function mismatchedTimeZone(data, timeZone) {
  const raw = data?.timeZone;
  let recorded;
  try {
    recorded = parseTimeZone(raw === undefined ? DEFAULT_TIMEZONE : raw);
  } catch {
    return String(raw).trim() || JSON.stringify(raw);
  }
  const expected = parseTimeZone(timeZone);
  if (recorded === expected) return null;
  return recorded;
}

/**
 * Checks whether `donnees.json` was weighted with different promotions than the current config.
 * @param {Object} data parsed `donnees.json` payload (absent before #134 means none)
 * @param {Object[]} promotions configured promotion windows
 * @returns {boolean} true if promotions differ
 */
export const mismatchedPromotions = (data, promotions) =>
  JSON.stringify(data?.promotions ?? []) !== JSON.stringify(promotions);
/**
 * Checks whether `donnees.json` was aggregated with different Fable credit periods than the current config.
 * @param {Object} data parsed `donnees.json` payload
 * @param {Object[]} fableCredits configured Fable credit periods
 * @returns {boolean} true if Fable credit periods differ
 */
export const mismatchedFableCredits = (data, fableCredits) =>
  JSON.stringify(data?.creditsFable ?? []) !== JSON.stringify(fableCredits);

const exportError = msg => Object.assign(new Error(msg), { code: 'EEXPORT' });

/**
 * Reads and validates `donnees-antigravity.json` when the Antigravity source is enabled.
 * @param {string} dir data directory path
 * @param {{ enabled: boolean }} antigravity Antigravity source state
 * @param {string} timeZone configured IANA time zone
 * @returns {Object | null} parsed Antigravity payload, or null when disabled
 */
function readAntigravity(dir, { enabled }, timeZone) {
  if (!enabled) return null;
  const file = join(dir, 'donnees-antigravity.json');
  const read = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  let defect = 'missing';
  if (read) {
    // heures: absent in 0.8.0 files; context sizes: absent until 0.10.3; quotas: until 0.12.0
    const complete = read.heures && read.quotas && read.total && Object.hasOwn(read.total, 'sansContexte');
    if (!complete) defect = 'aggregated by an older version';
    else if (mismatchedTimeZone(read, timeZone) !== null) defect = 'aggregated with another time zone';
    else return read;
  }
  throw exportError(`ERROR: donnees-antigravity.json ${defect} while the Antigravity source is enabled: `
    + 'run conso-tokens aggregate or conso-tokens update');
}

async function main(argv) {
  let opts;
  try {
    opts = parseExportOptions(argv);
  } catch (e) {
    console.error(`conso-tokens export: ${e.message}\n\n${HELP}`);
    process.exit(2);
  }
  if (opts.help) {
    console.log(HELP);
    return;
  }

  // Dynamic import after --help: config.mjs creates DATA_DIR on disk as soon as it loads
  const {
    DATA_DIR, RESETS, EXACT_RESETS, PLANS, GAPS, RESET_CYCLE, CONTEXT_GOAL, TIMEZONE, HERE, MODE,
    PROMOTIONS, FABLE_CREDITS, ANTIGRAVITY,
  } = await import('./lib/config.mjs');

  const outDir = join(DATA_DIR, 'export');
  const htmlFile = join(DATA_DIR, 'dashboard.html');
  let version = '';
  try {
    const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
    version = String(pkg.version ?? '');
  } catch { /* without package.json, the version meta tag is omitted */ }

  let data;
  let antigravityData;
  let tables;
  let antigravityTables;
  let allTables;
  let series;
  let unknown;
  let now;

  try {
    await withLock(DATA_DIR, async () => {
      data = JSON.parse(readFileSync(join(DATA_DIR, 'donnees.json'), 'utf8'));
      if (isLegacyFormat(data)) {
        throw exportError('ERROR: donnees.json comes from an older version of aggregate.mjs (per-day fields, '
          + 'unpriced reply count per folder, session day or reset segments missing): '
          + 'run node aggregate.mjs');
      }
      const oldCycle = mismatchedCycle(data, RESET_CYCLE);
      if (oldCycle) {
        const newCycle = `${RESET_CYCLE.day} ${RESET_CYCLE.hourUTC} UTC`;
        throw exportError(
          `ERROR: donnees.json was aggregated with a different reset cycle (${oldCycle} != ${newCycle}): `
          + 'run conso-tokens aggregate or conso-tokens update',
        );
      }
      const oldTimeZone = mismatchedTimeZone(data, TIMEZONE);
      if (oldTimeZone !== null) {
        throw exportError(
          `ERROR: donnees.json was aggregated with a different time zone (${oldTimeZone} != ${TIMEZONE}): `
          + 'run conso-tokens aggregate or conso-tokens update',
        );
      }
      if (mismatchedPromotions(data, PROMOTIONS)) {
        throw exportError('ERROR: donnees.json was aggregated with different promotions than config.local.json: '
          + 'run conso-tokens aggregate or conso-tokens update');
      }
      if (mismatchedFableCredits(data, FABLE_CREDITS)) {
        throw exportError('ERROR: donnees.json was aggregated with different fableCredits periods than '
          + 'config.local.json: run conso-tokens aggregate or conso-tokens update');
      }

      antigravityData = readAntigravity(DATA_DIR, ANTIGRAVITY, TIMEZONE);
      // Single "now" for both export and checks: otherwise, right around the weekly reset, they could see two
      // different weeks
      now = Date.now();
      ({ tables, series, unknown } = buildTables(data, {
        cycle: RESET_CYCLE, resets: RESETS, exactResets: EXACT_RESETS, plans: PLANS, gaps: GAPS,
        now, contextGoal: CONTEXT_GOAL, timeZone: TIMEZONE,
      }));
      antigravityTables = antigravityData ? buildAntigravityTables(antigravityData) : {};
      allTables = { ...tables, ...antigravityTables };
      const standaloneHtml = buildStandaloneHtml({ pageDir: join(HERE, 'page'), tables: allTables, version });

      mkdirSync(outDir, { recursive: true });
      for (const [name, rows] of Object.entries(allTables)) {
        writeAtomic(join(outDir, `${name}.json`), JSON.stringify(rows));
      }
      // Manifest: sorted table names written in this run; used by the local server and update routine
      writeAtomic(join(outDir, '_tables.json'), JSON.stringify(Object.keys(allTables).sort()));
      // Source disabled since last run: stop serving its leftover tables (removed after the manifest)
      for (const f of readdirSync(outDir)) {
        if (f.endsWith(`${SUFFIX}.json`) && !Object.hasOwn(allTables, f.slice(0, -'.json'.length))) {
          rmSync(join(outDir, f), { force: true });
        }
      }
      writeAtomic(htmlFile, standaloneHtml);
      // Data timestamp and present sources, re-read by an open page to detect staleness (page/update.js, page/app.js).
      // Written last: a page reloading too early would otherwise read the previous file.
      const dataSources = {
        claude: Boolean(tables.jours.length),
        ...(antigravityData ? { antigravity: Boolean(antigravityTables.jours_antigravity.length) } : {}),
      };
      writeAtomic(join(DATA_DIR, 'dashboard-date.js'),
        `globalThis.consoDateDonnees = ${JSON.stringify(data.genereLe ?? null)};\n`
        + `globalThis.consoSourcesDonnees = ${JSON.stringify(dataSources)};\n`);
    });
  } catch (e) {
    if (e?.code === 'EEXPORT') {
      console.error(e.message);
      process.exit(1);
    }
    if (e?.code === 'LOCK_BUSY') {
      console.error(`conso-tokens export: ${e.message}`);
      process.exit(3);
    }
    throw e;
  }
  console.log(Object.entries(allTables).map(([name, rows]) => `${name}: ${rows.length}`).join(', '), '->', outDir);
  if (unknown.length) {
    console.log(`Info: model(s) outside GROUPS, each in its own chart series: ${unknown.join(', ')}`);
  }
  console.log('dashboard ->', htmlFile);

  // Checks never fail export (exit code 0); the "CHECKS: ..." line is meant to be quoted verbatim
  const checks = checkData(data, tables, { now, groups: series, cycle: RESET_CYCLE, timeZone: TIMEZONE });
  if (antigravityData) {
    const other = checkAntigravity(antigravityData, antigravityTables, data.sessions.map(s => s.id));
    for (const level of ['anomalies', 'toVerify']) checks[level].push(...other[level]);
  }
  console.log(formatReport(checks));
  // Installed package: no repository to guard, and git -C would climb into a host project's repo
  if (MODE === 'clone') for (const line of repoStatus(HERE)) console.log(line);
}

function isMainScript(url) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(url);
  }
}

if (isMainScript(import.meta.url)) await main(process.argv.slice(2));
