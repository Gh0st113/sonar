// Aggregates token counters from Claude Code logs (~/.claude/projects/**/*.jsonl) into donnees.json.
// With the antigravity config key (off by default, #130), also stores Antigravity transcript counters separately
// (archive-antigravity.json) and prices them in donnees-antigravity.json: donnees.json never depends on it.
// Usage: node aggregate.mjs [--output file.json] [--logs dir]... [--quota-log quota-log.jsonl] [--antigravity]
//   [--full]
//   --output (legacy: --sortie): defaults to donnees.json in the data directory (lib/config.mjs); another path
//     runs in memory without modifying the archives or Antigravity
//   --logs (legacy: --journaux): extra Claude Code "projects" folder (e.g. copied from another PC), repeatable
//   --quota-log (legacy: --journal-quota): sonar mod log outside ~/.claude/sonar/quota-log.jsonl
//     (its quotaLogPath option)
//   --antigravity: enables the Antigravity source if no choice has been saved yet (launched by sonar)
//   --full: re-reads all logs even if unchanged and rewrites the archive
// The archive (archive-appels.json, in the data directory) keeps counters for every reply already seen: Claude Code
// deletes logs unmodified for cleanupPeriodDays days (30 by default).
import { existsSync, rmSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { loadPrices } from './lib/prices.mjs';
import {
  coworkRoots, listFiles, readArchive, writeArchive, readLogs, chooseReadingsFile, readManualReadings,
  appReadings, readSonar, scanFiles, antigravity, readAntigravityArchive, writeAntigravityArchive,
  refreshConversations, attachConversations, NO_FOLDER, readQuotas,
} from './lib/reading.mjs';
import { aggregate } from './lib/aggregates.mjs';
import { aggregateAntigravity } from './lib/aggregates-antigravity.mjs';
import { writePageSettings, readPageSettings } from './lib/page-settings.mjs';
import { DATA_DIRS } from './lib/settings.mjs';
import { weeklyQuotas } from './lib/quotas-antigravity.mjs';
import { withLock, realPath, writeJsonAtomicIfChanged, isMainScript } from './lib/files.mjs';

export const HELP = 'Usage: conso-tokens aggregate [--output <file>] [--logs <dir>]... '
  + `[--quota-log <file>] [--antigravity] [--full]

  --output <file>        output donnees.json file (legacy: --sortie); another path runs in memory
                         without modifying the archives or Antigravity
  --logs <dir>           extra "projects" folder, repeatable (legacy: --journaux)
  --quota-log <file>     sonar mod quota log (legacy: --journal-quota)
  --antigravity          enables reading Antigravity if no choice is saved
  --full                 re-reads all logs even if unchanged and rewrites the archive
  --help, -h             prints this help`;

/**
 * Strictly parses CLI arguments for `aggregate` without reading or writing the disk.
 * @param {string[]} argv argument list (e.g. `process.argv.slice(2)`)
 * @returns {Object} parsed options ({ output, quotaLog, logDirs, full, help, enableAntigravity? })
 */
export function parseAggregateOptions(argv) {
  let output = null;
  let outputOpt = null;
  let quotaLog = null;
  let quotaOpt = null;
  const logDirs = [];
  let logsOpt = null;
  let full = false;
  let enableAntigravity = false;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { help = true; continue; }
    if (a === '--antigravity') {
      if (enableAntigravity) throw new Error('--antigravity can only be specified once');
      enableAntigravity = true;
      continue;
    }
    if (a === '--full') {
      if (full) throw new Error('--full can only be specified once');
      full = true;
      continue;
    }
    if (a === '--output' || a === '--sortie') {
      if (outputOpt && outputOpt !== a) {
        throw new Error('--output and --sortie: two names for the same option, keep only one');
      }
      if (outputOpt === a) throw new Error(`${a} can only be specified once`);
      const val = argv[++i];
      if (!val || val.startsWith('-')) throw new Error(`${a}: missing output file`);
      output = val;
      outputOpt = a;
      continue;
    }
    if (a === '--quota-log' || a === '--journal-quota') {
      if (quotaOpt && quotaOpt !== a) {
        throw new Error('--quota-log and --journal-quota: two names for the same option, keep only one');
      }
      if (quotaOpt === a) throw new Error(`${a} can only be specified once`);
      const val = argv[++i];
      if (!val || val.startsWith('-')) throw new Error(`${a}: missing sonar file`);
      quotaLog = val;
      quotaOpt = a;
      continue;
    }
    if (a === '--logs' || a === '--journaux') {
      if (logsOpt && logsOpt !== a) {
        throw new Error('--logs and --journaux: two names for the same option, keep only one');
      }
      const val = argv[++i];
      if (!val || val.startsWith('-')) throw new Error(`${a}: missing directory`);
      logDirs.push(val);
      logsOpt = a;
      continue;
    }
    throw new Error(`unknown option "${a}"`);
  }

  return {
    output, quotaLog, logDirs, full, help,
    ...(enableAntigravity ? { enableAntigravity: true } : {}),
  };
}

function validateLogDirs(logDirs, root, optName) {
  const label = optName || '--logs';
  const resolved = logDirs.map(r => {
    if (!statSync(r, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`${label}: directory not found: ${r}`);
    }
    return resolve(r);
  });
  return [...new Set(resolved)].filter(r => r !== resolve(root));
}

const EXPECTED_FIELDS = ['modele', 'entree', 'lectureCache', 'sortie'];

/**
 * Prints the Antigravity reply attachment summary (counts only, never folder names).
 * @param {Object[]} responses attached Antigravity replies
 * @param {number} databasesRead number of Antigravity conversation databases read
 */
function printFolders(responses, databasesRead) {
  const noFolder = responses.filter(r => r.cleProjet === NO_FOLDER).length;
  const folders = new Set(responses.filter(r => r.cleProjet !== NO_FOLDER).map(r => r.projet));
  const subagents = new Set(responses.filter(r => r.sousAgent).map(r => r.agent));
  console.log(`Antigravity: ${folders.size} folder(s), ${subagents.size} subagent(s), `
    + `${noFolder} reply(ies) without folder`);
  if (!databasesRead) {
    console.log('WARNING: Antigravity: no conversations database read, folders taken from the sonar index and '
      + 'previous runs');
  }
}

/**
 * Prints the Antigravity cost summary and any warnings that make the cost uncertain.
 * @param {Object} summary priced Antigravity aggregate result
 * @param {string} output destination file path
 */
function printCost({ total, sansTarif, supposes, modeles = [], ecrituresSansTarif = 0 }, output) {
  const summary = total.cout === null
    ? 'unknown cost'
    : `$${total.cout.toFixed(2)} at API price`;
  console.log(`Antigravity: ${summary}, compactions excluded -> ${output}`);
  if (sansTarif.length) {
    console.log('WARNING: Antigravity: unpriced model(s), tokens counted but cost unknown: '
      + sansTarif.join(', '));
  }
  if (supposes.length) {
    const known = modeles.some(m => supposes.includes(m.modele) && m.cout !== null);
    const share = known ? `$${total.coutSuppose.toFixed(2)} of total` : 'unknown cost';
    console.log(`Antigravity: assumed price (not on Google's page) for ${supposes.join(', ')}: ${share}`);
  }
  if (ecrituresSansTarif > 0) {
    const effect = total.cout === null ? 'unknown' : 'underestimated';
    console.log(`WARNING: Antigravity: ${ecrituresSansTarif} reply(ies) with unpriced cache write, cost ${effect}`);
  }
}

/**
 * Reads Antigravity transcripts, updates its archive and prints a summary.
 * @param {Object} archive loaded Antigravity archive state
 * @param {string} archiveFile path to `archive-antigravity.json`
 * @param {{ full: boolean, projectName: (key: string) => string }} opts scan and naming options
 * @returns {Promise<{ responses: Object[], missingFields: string[] }>} attached replies and missing counter names
 */
async function archiveAntigravity(archive, archiveFile, { full, projectName }) {
  const alreadyArchived = archive.reponses.size;
  const files = antigravity.listFiles(homedir());
  const { unreadable, failedFiles, modified, rereadFiles } = await scanFiles(
    files, archive.fichiers, entry => antigravity.readFile(entry, archive), { full },
  );
  const { modified: conversationsModified, databases } = await refreshConversations(archive.conversations, homedir());
  const archiveWritten = archive.isNew || modified || conversationsModified || full;
  if (archiveWritten) writeAntigravityArchive(archiveFile, archive);

  const responses = [...archive.reponses.values()];
  const missing = antigravity.missingFields(responses);
  // Only fields expected on every reply: a counter added later will always be missing on earlier replies
  const incomplete = responses.filter(r => EXPECTED_FIELDS.some(name => r[name] === null));
  const ambiguous = [...responses, ...archive.compactages.values()].filter(r => r.ambigue);
  const failDetail = failedFiles ? `, ${failedFiles} failed file(s)` : '';
  const archiveDetail = archiveWritten ? `-> ${archiveFile}` : `(unchanged: ${archiveFile})`;
  console.log(`Antigravity: ${responses.length} replies, including ${responses.length - alreadyArchived} new, and `
    + `${archive.compactages.size} compactions counted separately, ${rereadFiles}/${files.length} transcripts read `
    + `(${unreadable} unreadable lines${failDetail}) ${archiveDetail}`);
  const attached = attachConversations(responses, archive.conversations, projectName);
  if (responses.length) printFolders(attached, databases);
  if (responses.length && missing.length) {
    console.log(`Antigravity: counters not provided by transcripts: ${missing.join(', ')}`);
  }
  if (incomplete.length) {
    console.log(`WARNING: Antigravity: ${incomplete.length} reply(ies) missing model or a required counter`);
  }
  if (ambiguous.length) {
    console.log(`WARNING: Antigravity: ${ambiguous.length} step(s) with the same index and timestamp as another, `
      + 'with different counters: only the longest is counted');
  }
  return { responses: attached, missingFields: missing };
}

/**
 * Prints migration hints when creating a brand-new counter archive; never picks up another installation's archive
 * automatically (and omits `tarifs.json` inside a clone where git tracks it).
 * @param {{ DATA_DIR: string, BASE: string, BASE_FORCED: boolean, HERE: string }} dirs resolved directory paths
 */
function announceNewArchive({ DATA_DIR, BASE, BASE_FORCED, HERE }) {
  const pricesNote = BASE === HERE ? '' : ' and its tarifs.json if updated,';
  console.log(`Info: new counter archive created in ${DATA_DIR}. If you had a clone of `
    + `conso-tokens, copy its config.local.json into ${BASE} and, if its data lived in `
    + `data/ or donnees/ (default) or a relative path (dataDir), also copy that data folder into `
    + `${DATA_DIR},${pricesNote} BEFORE the next run, to keep its history.`);
  // Directory explicitly set via CONSO_TOKENS_DIR (or test): nothing to report
  if (BASE_FORCED) return;
  const others = [join(homedir(), '.conso-tokens'), HERE].flatMap(b => DATA_DIRS.map(d => join(b, d)))
    .filter(d => d !== DATA_DIR && existsSync(join(d, 'archive-appels.json')));
  for (const d of others) {
    console.log(`Info: another archive exists in ${d}: it stays separate. To continue using it, pass its parent `
      + 'folder in CONSO_TOKENS_DIR.');
  }
}

async function main(argv) {
  let opts;
  try {
    opts = parseAggregateOptions(argv);
  } catch (e) {
    console.error(`conso-tokens aggregate: ${e.message}\n\n${HELP}`);
    process.exit(2);
  }
  if (opts.help) {
    console.log(HELP);
    return;
  }

  if (opts.output) {
    const target = resolve(opts.output);
    if (!statSync(dirname(target), { throwIfNoEntry: false })?.isDirectory()) {
      console.error(`conso-tokens aggregate: output directory not found: ${dirname(target)}`);
      process.exit(2);
    }
    if (statSync(target, { throwIfNoEntry: false })?.isDirectory()) {
      console.error(`conso-tokens aggregate: output points to an existing directory: ${target}`);
      process.exit(2);
    }
  }

  const claudeDir = process.env.CLAUDE_CONFIG_DIR?.trim() || join(homedir(), '.claude');
  const root = join(claudeDir, 'projects');
  let extraDirs;
  try {
    const optName = argv.find(a => a === '--logs' || a === '--journaux');
    extraDirs = validateLogDirs(opts.logDirs, root, optName);
  } catch (e) {
    console.error(`conso-tokens aggregate: ${e.message}`);
    process.exit(2);
  }
  const cowork = coworkRoots(homedir());
  const noLogs = !existsSync(root) && !extraDirs.length && !cowork.length;
  const rejectNoLogs = () => {
    console.error(`No Claude Code logs found in ${root}: run a Claude Code session first, `
      + 'or pass --logs <dir>.');
    process.exit(1);
  };
  // Antigravity alone is enough, but checking whether it is enabled loads config.mjs, which creates DATA_DIR: skip
  // without ~/.gemini
  if (noLogs && !existsSync(join(homedir(), '.gemini'))) rejectNoLogs();

  // Dynamic import after option validation: config.mjs creates DATA_DIR on disk as soon as it loads
  const {
    DATA_DIR, BASE, BASE_FORCED, HERE, WRITTEN_PRICES, BUNDLED_PRICES, RESET_CYCLE, RESETS, EXACT_RESETS, CACHE,
    TIMEZONE, projectName, PROMOTIONS, FABLE_CREDITS, ANTIGRAVITY,
  } = await import('./lib/config.mjs');

  const normalizeTarget = p => (process.platform === 'win32' ? realPath(p).toLowerCase() : realPath(p));
  const defaultTarget = join(DATA_DIR, 'donnees.json');
  const output = opts.output ?? defaultTarget;
  const outputNorm = normalizeTarget(output);
  const customTarget = outputNorm !== normalizeTarget(defaultTarget);
  const relData = relative(normalizeTarget(DATA_DIR), outputNorm);
  const insideData = !isAbsolute(relData) && relData !== '..' && !relData.startsWith(`..${sep}`);
  if (customTarget && insideData) {
    console.error(`conso-tokens aggregate: --output inside the data directory (${DATA_DIR}): `
      + 'only donnees.json is allowed there, choose another directory');
    process.exit(2);
  }
  const quotaLog = opts.quotaLog ?? join(homedir(), '.claude', 'sonar', 'quota-log.jsonl');
  const requestAntigravity = opts.enableAntigravity || process.env.CONSO_TOKENS_ANTIGRAVITY === '1';
  const archiveFile = join(DATA_DIR, 'archive-appels.json');
  const antigravityArchiveFile = join(DATA_DIR, 'archive-antigravity.json');
  const antigravityOutput = join(DATA_DIR, 'donnees-antigravity.json');
  const { prices, tiers } = loadPrices([WRITTEN_PRICES, BUNDLED_PRICES]);
  // Custom target: no writes or deletes in DATA_DIR, reads observe atomic replacements
  const run = customTarget ? fn => fn() : fn => withLock(DATA_DIR, fn);

  try {
    await run(async () => {
      // Persist sonar's enablement while no explicit choice exists: both apps then see the same dashboard.html
      // without erasing Antigravity tables on the next launch from Claude.
      if (!customTarget && requestAntigravity && !ANTIGRAVITY.locked && readPageSettings(DATA_DIR) === undefined) {
        writePageSettings(DATA_DIR, true);
      }
      // Checked after persisting any default: --antigravity never re-enables a source turned off in the page or by
      // config, and nothing would be read (custom --output only aggregates Claude Code, never Antigravity)
      if (noLogs && (customTarget || !ANTIGRAVITY.enabled)) {
        throw Object.assign(new Error('no log source'), { code: 'ENO_LOGS' });
      }
      const readingsFile = chooseReadingsFile(DATA_DIR);
      const archive = readArchive(archiveFile);
      // Read before any write: if unreadable, it halts the run just like Claude Code's archive
      const antigravityArchive = !customTarget && ANTIGRAVITY.enabled
        ? readAntigravityArchive(antigravityArchiveFile)
        : null;
      if (!customTarget && archive.isNew) announceNewArchive({ DATA_DIR, BASE, BASE_FORCED, HERE });
      const alreadyArchived = archive.calls.size;

      const files = [
        ...(existsSync(root) ? listFiles(root) : []).map(f => ({ f, root, cowork: false })),
        ...extraDirs.flatMap(r => listFiles(r).map(f => ({ f, root: r, cowork: false }))),
        ...cowork.flatMap(r => listFiles(r).map(f => ({ f, root: r, cowork: true }))),
      ];
      const { lines, unreadable, failedFiles, modified, rereadFiles } = await readLogs(
        files, archive, projectName, { full: opts.full },
      );
      const archiveWritten = !customTarget && (archive.isNew || modified || opts.full);
      if (archiveWritten) writeArchive(archiveFile, archive);

      const sonar = readSonar(quotaLog);
      const readings = [...readManualReadings(readingsFile), ...appReadings(archive.readings), ...sonar];
      const { sansTarif, ...computed } = aggregate({
        calls: archive.calls.values(), limits: archive.limits.values(),
        compactions: archive.compactions.values(), shapes: archive.shapes.values(), readings, prices, tiers,
        cycle: RESET_CYCLE, resets: RESETS, exactResets: EXACT_RESETS, cache: CACHE, projectName, timeZone: TIMEZONE,
        promotions: PROMOTIONS, fableCredits: FABLE_CREDITS,
      });
      // Nothing new since the last run (same replies, readings, prices): keep the previous file and its date, so a
      // background run that found nothing rewrites nothing and the open page does not reload.
      const donneesWritten = writeJsonAtomicIfChanged(output, {
        genereLe: new Date().toISOString(), lignesUsage: lines, illisibles: unreadable,
        ...(failedFiles ? { fichiersEnEchec: failedFiles } : {}), reponsesUniques: archive.calls.size,
        reset: { jour: RESET_CYCLE.day, heureUTC: RESET_CYCLE.hourUTC, fuseau: 'UTC' }, timeZone: TIMEZONE,
        tarifs: prices, paliers: tiers, ...computed,
      }, ['genereLe']);

      const failDetail = failedFiles ? `, ${failedFiles} failed file(s)` : '';
      console.log(`${archive.calls.size} unique replies (${lines} "usage" lines, ${unreadable} unreadable`
        + `${failDetail}), ${computed.sessions.length} sessions, ${sonar.length} sonar readings `
        + (donneesWritten ? `-> ${output}` : `(unchanged: ${output})`));
      let archiveDetail = `(unchanged: ${archiveFile})`;
      if (customTarget) archiveDetail = '(in memory, custom --output)';
      else if (archiveWritten) archiveDetail = `-> ${archiveFile}`;
      console.log(`archive: ${alreadyArchived} known replies, ${archive.calls.size - alreadyArchived} new, `
        + `${rereadFiles}/${files.length} files read ${archiveDetail}`);
      if (sansTarif.length) {
        console.log(`WARNING: unpriced model(s), counted at $0: ${sansTarif.join(', ')} `
          + '-> run node update-prices.mjs, or add them to BUILTIN_PRICES (lib/prices.mjs)');
      }
      if (customTarget) return;
      if (!antigravityArchive) {
        // Leftover from a run where the source was enabled: stale, and rebuilt from the archive if re-enabled
        rmSync(antigravityOutput, { force: true });
        return;
      }
      const { responses, missingFields } = await archiveAntigravity(
        antigravityArchive, antigravityArchiveFile, { full: opts.full, projectName },
      );
      const pricedAntigravity = aggregateAntigravity({
        responses, compactions: antigravityArchive.compactages.values(), prices, tiers, timeZone: TIMEZONE,
        quotas: weeklyQuotas(readQuotas(homedir()), Date.now()),
      });
      writeJsonAtomicIfChanged(antigravityOutput, {
        genereLe: new Date().toISOString(), source: antigravity.id, costKind: antigravity.costKind, timeZone: TIMEZONE,
        champsAbsents: missingFields, ...pricedAntigravity,
      }, ['genereLe']);
      if (responses.length) printCost(pricedAntigravity, antigravityOutput);
    });
  } catch (e) {
    if (e?.code === 'LOCK_BUSY') {
      console.error(`conso-tokens aggregate: ${e.message}`);
      process.exit(3);
    }
    if (e?.code === 'ENO_LOGS') rejectNoLogs();
    throw e;
  }
}

if (isMainScript(import.meta.url)) await main(process.argv.slice(2));
