// Cross-check with ccusage (17/11): compares, day by day (configured time zone), the tokens in donnees.json with
// what ccusage reads from the same logs (~/.claude/projects). Writes nothing. Downloads ccusage via npx (network)
// on the first run.
// Usage: node compare-ccusage.mjs   (after node aggregate.mjs)
// Negative diff (ccusage < local) is expected: deleted logs kept in archive, --logs, local Cowork.
// Positive diff (ccusage > local): replies that aggregate.mjs did not count -> investigate.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, TIMEZONE } from './lib/config.mjs';
import { parisDay } from './lib/time.mjs';
import { mismatchedTimeZone } from './export.mjs';

/** Pinned ccusage version so a new release never runs without review. */
const CCUSAGE = 'ccusage@20.0.51';
/** Mapping of on-disk `donnees.json` keys to ccusage JSON fields and display labels. */
const FIELDS = [
  ['entree', 'inputTokens', 'input'],
  ['sortie', 'outputTokens', 'output'],
  ['ecritureCache', 'cacheCreationTokens', 'cache write'],
  ['lectureCache', 'cacheReadTokens', 'cache read'],
];

/**
 * Compares ccusage daily totals against `parJour` from `donnees.json`.
 * Days on or after `cutoffDay` (logs still being written) and days absent from ccusage (archived deleted logs) are
 * skipped.
 * @param {Object} byDay per-day totals (`parJour`) from `donnees.json`
 * @param {Object[]} daily daily entries returned by ccusage
 * @param {string} cutoffDay YYYY-MM-DD cutoff day (exclusive)
 * @returns {{ compared: number, mismatches: Object[] }} count of compared days and list of mismatches
 */
export function compareDays(byDay, daily, cutoffDay) {
  const mismatches = [];
  let compared = 0;
  for (const r of daily) {
    if (r.date >= cutoffDay) continue;
    compared++;
    const v = byDay[r.date] ?? {};
    const diffs = FIELDS.map(([local, cc, name]) => [name, (r[cc] ?? 0) - (v[local] ?? 0)]).filter(([, n]) => n);
    const localCost = v.cout ?? 0, ccCost = r.totalCost ?? 0;
    if (diffs.length || Math.abs(ccCost - localCost) > 0.01) {
      mismatches.push({ day: r.date, diffs, ccCost, localCost });
    }
  }
  return { compared, mismatches };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const d = JSON.parse(readFileSync(join(DATA_DIR, 'donnees.json'), 'utf8'));
  const previousTz = mismatchedTimeZone(d, TIMEZONE);
  if (previousTz !== null) {
    console.log(`CCUSAGE: donnees.json was aggregated with another time zone (${previousTz} != ${TIMEZONE}): `
      + 're-run conso-tokens aggregate or conso-tokens update');
    process.exit(1);
  }
  const windows = process.platform === 'win32';
  let raw;
  try {
    // Fixed arguments (no user input): the shell required for npx.cmd on Windows receives nothing else
    const args = ['-y', CCUSAGE, 'claude', 'daily', '--json', '--timezone', TIMEZONE, '--offline'];
    raw = execFileSync(windows ? 'npx.cmd' : 'npx', args, {
      encoding: 'utf8', maxBuffer: 64 * 2 ** 20, stdio: ['ignore', 'pipe', 'pipe'], shell: windows,
      // Same folder as aggregate.mjs (otherwise ccusage also reads ~/.config/claude)
      env: { ...process.env, CLAUDE_CONFIG_DIR: join(homedir(), '.claude') },
    });
  } catch (e) {
    console.log(`CCUSAGE: failed to launch (${String(e.stderr || e.message).trim().split(/\r?\n/)[0]})`);
    process.exit(1);
  }
  let daily;
  try { daily = JSON.parse(raw).daily; } catch { daily = null; }
  if (!Array.isArray(daily)) {
    console.log('CCUSAGE: unexpected output (no "daily" list), nothing compared');
    process.exit(1);
  }

  const cutoffDay = parisDay(d.genereLe, TIMEZONE);
  const { compared, mismatches } = compareDays(d.parJour, daily, cutoffDay);
  const fmtNum = n => (n > 0 ? '+' : '') + n.toLocaleString('en-US');
  const fmtUsd = n => '$' + n.toFixed(2);
  if (!mismatches.length) console.log(`CCUSAGE: OK (${compared} days compared, before ${cutoffDay})`);
  else {
    console.log(
      `CCUSAGE: ${mismatches.length} of ${compared} day(s) differ `
      + `(ccusage - local, days before ${cutoffDay}):`,
    );
    for (const m of mismatches) {
      const detail = m.diffs.map(([name, n]) => `${name} ${fmtNum(n)}`).join(', ') || 'same tokens';
      console.log(`  ${m.day}: ${detail}; ccusage cost ${fmtUsd(m.ccCost)}, local ${fmtUsd(m.localCost)}`);
    }
    console.log(
      '  Negative diff: deleted logs kept in archive, --logs, or local Cowork. '
      + 'Positive diff: replies not counted by aggregate.mjs.',
    );
  }
}
