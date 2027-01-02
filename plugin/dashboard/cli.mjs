#!/usr/bin/env node
// "conso-tokens" CLI (issue #19): runs scripts from the package directory, regardless of current working directory.
// Each subcommand runs in its own Node process (same options as "node script.mjs"); exit code is propagated.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseAggregateOptions } from './aggregate.mjs';
import { withLock, writeAtomic } from './lib/files.mjs';
import { DAY_MS, MINUTE_MS } from './lib/time.mjs';

const script = name => fileURLToPath(new URL(`./${name}`, import.meta.url));
const SCRIPTS = { aggregate: 'aggregate.mjs', export: 'export.mjs', prices: 'update-prices.mjs', serve: 'serve.mjs' };
/** Legacy French subcommand names accepted alongside English names. */
const ALIASES = {
  maj: 'update', agreger: 'aggregate', exporter: 'export', tarifs: 'prices', servir: 'serve',
  aide: 'help', '--help': 'help', '-h': 'help',
};
const HELP = `conso-tokens: Claude Code and Antigravity usage cost, from this PC's logs

  conso-tokens update [options]            aggregates, exports and builds dashboard.html (--logs <dir>, --full, ...)
  conso-tokens aggregate [options]         logs -> donnees.json (--logs <dir>, --output <file>, --full, ...)
  conso-tokens export                      donnees.json -> export/ + standalone dashboard.html + CHECKS line
  conso-tokens prices [--page <file>]      updates prices from the official Pricing page
  conso-tokens serve [--port <n>]          local dashboard on 127.0.0.1 (--no-open, --update-timeout <s>)
  conso-tokens page                        prints page/ (standalone) and export/ paths (for static hosting)
  conso-tokens --version
  conso-tokens help                        prints this help (same with no arguments)

Settings and data: in the code folder for a clone, otherwise ~/.conso-tokens; the CONSO_TOKENS_DIR environment
variable (absolute path or ~/...) overrides this folder. Details: README.
Legacy French subcommands (maj, agreger, exporter, tarifs, servir, aide) and options (--journaux for --logs,
--sortie for --output, --journal-quota for --quota-log, --sans-ouvrir for --no-open) are still accepted.`;

const HELP_UPDATE = `Usage: conso-tokens update [--logs <dir>]... [--quota-log <file>] [--antigravity] [--full]

  Aggregates logs then exports tables (skips export if aggregation fails).
  --logs <dir>           extra "projects" folder, repeatable (legacy: --journaux)
  --quota-log <file>     sonar mod quota log (legacy: --journal-quota)
  --antigravity          enables reading Antigravity if no choice is saved
  --full                 re-reads all logs even if unchanged and rewrites the archive
  --sonar                reserved for the sonar plugin: settings and data in ~/.conso-tokens, even from a clone
                         (CONSO_TOKENS_DIR still takes precedence)
  --auto                 with --sonar: background refresh after a reply, at most every 3 minutes, even before the
                         first opening; never opens the browser
  --auto-gap <ms>        with --auto: minimum ms between two background runs (default 180000)
  --auto-delay <ms>      with --auto: ms to wait before reading anything, so the last answer's logs are flushed
  --claude-dir <dir>     with --sonar: Claude Code folder (CLAUDE_CONFIG_DIR) passed by sonar
  --help, -h             prints this help`;

const HELP_PAGE = `Usage: conso-tokens page

  Prints the page/ and export/ paths for static hosting.
  --help, -h      prints this help`;

const asksHelp = args => args.includes('--help') || args.includes('-h');

const run = (name, args, env = process.env) => {
  const r = spawnSync(process.execPath, [script(name), ...args], { stdio: 'inherit', env, windowsHide: true });
  if (r.error) { console.error(`conso-tokens: failed to launch ${name} (${r.error.message})`); return 1; }
  return r.status ?? 1; // killed by signal: failure
};

// Tracks updates triggered by sonar (in data folder): last open, last run, and per-app paths.
// Each app only knows its own paths; otherwise one would drop the other's readings from the page.
const TRACKER_FILE = 'sonar-refresh.json';
const AUTO_GAP_MS = 3 * MINUTE_MS;
/** Widest `--auto-gap` accepted (ms): a day. */
const MAX_AUTO_GAP_MS = DAY_MS;
/** Widest `--auto-delay` accepted (ms): two minutes. */
const MAX_AUTO_DELAY_MS = 2 * MINUTE_MS;
const CLICK_WAIT_MS = MINUTE_MS;
/** Exit code for --auto when it should retry later (last run too recent, or lock busy); matches lock exit code. */
const LATER = 3;

const textOrNull = v => (typeof v === 'string' && v.trim() ? v.trim() : null);
const sameDir = (a, b) => (process.platform === 'win32' && a && b ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * Stamps (mtime:size) of the aggregated files, to detect a background run that wrote nothing new. Missing files
 * stamp as '', so a first run or a deleted file always counts as changed.
 * @param {string} dataDir data folder holding donnees.json
 * @returns {string[]} one stamp per aggregated file
 */
const dataStamps = (dataDir) => ['donnees.json', 'donnees-antigravity.json'].map((name) => {
  try {
    const st = statSync(join(dataDir, name));
    return `${st.mtimeMs}:${st.size}`;
  } catch { return ''; }
});

/**
 * Extracts `--claude-dir` from `options` before `parseAggregateOptions` (only valid with `--sonar`).
 * @param {string[]} options mutable CLI argument list
 * @returns {string | null} trimmed directory value, or null if absent
 */
function extractClaudeDir(options) {
  let dir = null;
  for (let i = 0; i < options.length; i++) {
    if (options[i] !== '--claude-dir') continue;
    if (dir !== null) throw new Error('--claude-dir can only be specified once');
    const val = options[i + 1];
    if (!val || !val.trim() || val.startsWith('-')) throw new Error('--claude-dir: missing directory');
    dir = val.trim();
    options.splice(i, 2);
    i--;
  }
  return dir;
}

/**
 * Extracts a `--<name> <ms>` option from `options` before `parseAggregateOptions` (only valid with `--sonar --auto`).
 * @param {string[]} options mutable CLI argument list
 * @param {string} name option name, without dashes
 * @param {number} max largest accepted value, in ms
 * @returns {number | null} parsed milliseconds, or null when absent
 */
function extractMsOption(options, name, max) {
  let value = null;
  for (let i = 0; i < options.length; i++) {
    if (options[i] !== `--${name}`) continue;
    if (value !== null) throw new Error(`--${name} can only be specified once`);
    const raw = options[i + 1];
    if (!raw || !/^\d+$/.test(raw)) throw new Error(`--${name}: expected a whole number of milliseconds`);
    value = Number(raw);
    if (value > max) throw new Error(`--${name}: at most ${max} ms`);
    options.splice(i, 2);
    i--;
  }
  return value;
}

/**
 * Reads the sonar refresh tracker; a missing or corrupt file acts as an empty tracker rebuilt on the next run.
 * @param {string} file path to the tracker JSON file
 * @returns {{ openedAt: number, lastRunAt: number, claude: Object, antigravity: Object }} normalized tracker state
 */
function readTracker(file) {
  let parsed;
  try { parsed = JSON.parse(readFileSync(file, 'utf8')); } catch { /* missing or corrupt */ }
  const logs = parsed?.claude?.logs;
  const hasConfigDir = Boolean(parsed?.claude && Object.hasOwn(parsed.claude, 'configDir'));
  return {
    openedAt: Number(parsed?.openedAt) || 0,
    lastRunAt: Number(parsed?.lastRunAt) || 0,
    claude: {
      ...(hasConfigDir ? { configDir: textOrNull(parsed.claude.configDir) } : {}),
      logs: Array.isArray(logs) ? logs.filter(textOrNull) : [],
      quotaLog: textOrNull(parsed?.claude?.quotaLog),
    },
    antigravity: { dataDir: textOrNull(parsed?.antigravity?.dataDir) },
  };
}

/**
 * Returns true if `ts` is within `durationMs` before `now` (future timestamps are rejected so clock skew cannot block
 * updates).
 * @param {number} ts timestamp in ms
 * @param {number} durationMs recency window in ms
 * @param {number} now reference timestamp in ms
 * @returns {boolean} true if recent
 */
const isRecent = (ts, durationMs, now) => ts <= now && now - ts < durationMs;

/**
 * Decides whether a `--sonar --auto` run should be skipped before acquiring the lock.
 * @param {{ lastRunAt: number, claude: Object }} tracker sonar refresh tracker state
 * @param {number} now reference timestamp in ms
 * @param {string | null} resolvedClaudeDir resolved `--claude-dir`, if provided
 * @param {boolean} hasClaudeQuotaLog true when an incoming `--quota-log` identifies a Claude auto
 * @param {number} [gapMs] minimum ms between two runs (`--auto-gap`, default AUTO_GAP_MS)
 * @returns {number | null} exit code when nothing should run, or null to proceed
 */
function skipAuto(tracker, now, resolvedClaudeDir, hasClaudeQuotaLog, gapMs = AUTO_GAP_MS) {
  // Runs even before the first opening: while sonar is active, the dashboard data stays fresh. Only the throttle
  // and the profile check below can skip a run.
  // A passed quota log identifies Claude's default profile too; a bare auto remains available to Antigravity.
  if ((resolvedClaudeDir !== null || hasClaudeQuotaLog) && tracker.claude.configDir !== undefined
    && !sameDir(resolvedClaudeDir, tracker.claude.configDir)) return 0;
  return isRecent(tracker.lastRunAt, gapMs, now) ? LATER : null;
}

/**
 * Prepares an update triggered by sonar, updating the refresh tracker under the data-directory lock.
 * @param {boolean} auto true for a background `--auto` refresh
 * @param {string[]} options remaining aggregate CLI arguments
 * @param {{ logDirs: string[], quotaLog: string | null }} parsed parsed aggregate options
 * @param {string | null} claudeDirOpt value of `--claude-dir`, if given
 * @param {{ gapMs?: number, delayMs?: number }} [autoOpts] `--auto-gap` / `--auto-delay` values
 * @returns {Promise<{ code: number } | { options: string[], env: Object, dataDir: string }>} exit code or child args
 */
async function prepareSonar(auto, options, { logDirs, quotaLog }, claudeDirOpt,
  { gapMs = AUTO_GAP_MS, delayMs = 0 } = {}) {
  process.env.CONSO_TOKENS_SONAR = '1';
  // config.mjs creates the data directory on import: the first --auto run builds the dashboard even if it was
  // never opened, without opening the browser.
  const { DATA_DIR } = await import('./lib/config.mjs');
  const file = join(DATA_DIR, TRACKER_FILE);
  const isAntigravity = process.env.CONSO_TOKENS_ANTIGRAVITY === '1';
  const resolvedClaudeDir = claudeDirOpt ? resolve(claudeDirOpt) : null;
  const hasClaudeQuotaLog = quotaLog !== null;
  // Read first without locking: usually there is nothing to do and nothing is written
  const skip = auto ? skipAuto(readTracker(file), Date.now(), resolvedClaudeDir, hasClaudeQuotaLog, gapMs) : null;
  if (skip !== null) return { code: skip };
  // Flush delay: let the last answer's transcript lines reach disk before anything is read. Slept after the
  // throttle check and before the lock, so a sleeping run holds nothing and a click in between simply wins (the
  // locked re-check below sees its run).
  if (auto && delayMs > 0) await delay(delayMs);
  const waitMs = auto ? 0 : CLICK_WAIT_MS;
  let tracker;
  const code = await withLock(DATA_DIR, () => {
    tracker = readTracker(file);
    const now = Date.now();
    if (auto) {
      const skipLocked = skipAuto(tracker, now, resolvedClaudeDir, hasClaudeQuotaLog, gapMs);
      if (skipLocked !== null) return skipLocked;
      // After an Antigravity-only open, record the Claude profile once, including the default profile (null).
      if ((resolvedClaudeDir !== null || hasClaudeQuotaLog) && tracker.claude.configDir === undefined) {
        tracker.claude.configDir = resolvedClaudeDir;
      }
      // A background refresh that carries --quota-log keeps the tracker current: a later run without it (the
      // other app, an older plugin) replays this path instead of a stale one.
      if (quotaLog !== null) tracker.claude.quotaLog = resolve(quotaLog);
    } else {
      // Still recorded: older bundled cli.mjs gate --auto on a recent opening (7-day window).
      tracker.openedAt = now;
      if (isAntigravity) {
        tracker.antigravity = { dataDir: textOrNull(process.env.SONAR_DATA_DIR) };
      } else {
        const claudeDir = claudeDirOpt ?? textOrNull(process.env.CLAUDE_CONFIG_DIR);
        tracker.claude = {
          configDir: claudeDir ? resolve(claudeDir) : null,
          logs: logDirs.map(d => resolve(d)),
          quotaLog: quotaLog === null ? null : resolve(quotaLog),
        };
      }
    }
    // Recorded before running: a failing run will not be retried immediately
    tracker.lastRunAt = now;
    writeAtomic(file, `${JSON.stringify(tracker, null, 1)}\n`);
    return null;
  }, { waitMs });
  if (code !== null) return { code };

  const { claude, antigravity } = tracker;
  const env = { ...process.env, CONSO_TOKENS_ATTENTE_MS: String(waitMs) };
  if (claude.configDir && (!isAntigravity || !textOrNull(env.CLAUDE_CONFIG_DIR))) {
    env.CLAUDE_CONFIG_DIR = claude.configDir;
  }
  if (antigravity.dataDir && !env.SONAR_DATA_DIR) env.SONAR_DATA_DIR = antigravity.dataDir;
  return {
    env,
    dataDir: DATA_DIR,
    options: [
      ...options,
      // Directory deleted since: aggregate would reject the entire update
      ...(logDirs.length ? [] : claude.logs.filter(d => existsSync(d)).flatMap(d => ['--logs', d])),
      ...(quotaLog === null && claude.quotaLog ? ['--quota-log', claude.quotaLog] : []),
    ],
  };
}

const [rawCmd, ...args] = process.argv.slice(2);
const cmd = Object.hasOwn(ALIASES, rawCmd ?? '') ? ALIASES[rawCmd] : rawCmd;
if (Object.hasOwn(SCRIPTS, cmd ?? '')) process.exitCode = run(SCRIPTS[cmd], args);
else if (cmd === 'update') {
  // --sonar only applies to this command: aggregate and export get the same choice via the environment so they read
  // and write the same folder. A duplicate stays in options and is rejected.
  const sonarIdx = args.indexOf('--sonar');
  const aggregateArgs = sonarIdx === -1 ? args : args.toSpliced(sonarIdx, 1);
  let claudeDirOpt = null;
  let auto = false;
  let autoOpts = {};
  let updateOpts;
  try {
    if (sonarIdx !== -1) claudeDirOpt = extractClaudeDir(aggregateArgs);
    // --auto only makes sense with --sonar: alone, it stays in options and is rejected as unknown
    const autoIdx = sonarIdx === -1 ? -1 : aggregateArgs.indexOf('--auto');
    auto = autoIdx !== -1;
    if (auto) aggregateArgs.splice(autoIdx, 1);
    // --auto-gap and --auto-delay only make sense with --auto: otherwise they stay and are rejected as unknown
    if (auto) {
      const gapMs = extractMsOption(aggregateArgs, 'auto-gap', MAX_AUTO_GAP_MS);
      const delayMs = extractMsOption(aggregateArgs, 'auto-delay', MAX_AUTO_DELAY_MS);
      autoOpts = { ...(gapMs !== null ? { gapMs } : {}), ...(delayMs !== null ? { delayMs } : {}) };
    }
    updateOpts = parseAggregateOptions(aggregateArgs);
  } catch (e) {
    console.error(`conso-tokens update: ${e.message}\n\n${HELP_UPDATE}`);
    process.exitCode = 2;
  }
  if (updateOpts) {
    // export always reads donnees.json from the data folder: a custom --output would make it export the old file
    if (updateOpts.output !== null) {
      console.error('conso-tokens update: --output rejected (export would read the old donnees.json); '
        + 'use conso-tokens aggregate --output (or --sortie)');
      process.exitCode = 2;
    } else if (updateOpts.help) {
      console.log(HELP_UPDATE);
    } else {
      // Also wait for a concurrent sonar background refresh
      let ready = {
        options: aggregateArgs, env: { ...process.env, CONSO_TOKENS_ATTENTE_MS: String(CLICK_WAIT_MS) },
      };
      if (sonarIdx !== -1) {
        try { ready = await prepareSonar(auto, aggregateArgs, updateOpts, claudeDirOpt, autoOpts); }
        catch (e) {
          if (e?.code !== 'LOCK_BUSY') throw e;
          if (!auto) console.error(`conso-tokens update: ${e.message}`);
          ready = { code: LATER };
        }
      }
      if (ready.code !== undefined) process.exitCode = ready.code;
      else {
        // A background run stamps the aggregated files before and after: when aggregate wrote nothing new, the
        // export is skipped entirely (no table, no HTML, no date file rewritten).
        const before = auto && ready.dataDir ? dataStamps(ready.dataDir) : null;
        const code = run('aggregate.mjs', ready.options, ready.env);
        if (code !== 0) process.exitCode = code;
        else {
          const noop = before !== null && dataStamps(ready.dataDir).every((s, i) => s === before[i]);
          process.exitCode = noop ? 0 : run('export.mjs', [], ready.env);
        }
      }
    }
  }
} else if (cmd === 'page') {
  const unknown = args.find(a => a !== '--help' && a !== '-h');
  if (unknown) {
    console.error(`conso-tokens page: unknown option "${unknown}"\n\n${HELP_PAGE}`);
    process.exitCode = 2;
  } else if (asksHelp(args)) {
    console.log(HELP_PAGE);
  } else {
    const { DATA_DIR } = await import('./lib/config.mjs');
    console.log(`page/ directory (standalone): ${script('page')}`);
    console.log(`export/ directory (tables): ${join(DATA_DIR, 'export')}`);
    console.log('Static hosting (nginx / Caddy / TrueNAS): serve page/ (without package.json) and export/.');
  }
} else if (cmd === '--version' || cmd === '-v') {
  if (asksHelp(args)) console.log(HELP);
  else console.log(JSON.parse(readFileSync(script('package.json'), 'utf8')).version);
} else if (cmd === undefined || cmd === 'help') console.log(HELP);
else { console.error(`conso-tokens: unknown command "${cmd}"\n\n${HELP}`); process.exitCode = 2; }
