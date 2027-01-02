// SIMULATED data for the tests, the CI and the README screenshots: nothing here is shipped to users.
// Builds a fake home folder: <dir>/.claude/projects/<workspace>/<session>.jsonl (Claude Code format)
// and <dir>/.claude/sonar/quota-log.jsonl (sonar format). Fixed-seed PRNG: identical output on every run
// (except dates, aligned to the last 8 weeks).
// Adds fake Antigravity transcripts (<dir>/.gemini) and <dir>/.conso-tokens/config.local.json, which enables
// that source and declares the simulated reset. Nothing is written outside <dir>.
//
// Usage: node generate.mjs <dir>, then run the dashboard with the environment of isolated-env.mjs (see "Running
// dashboard consistency checks" in docs/maintaining.md).
import { mkdirSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DAY_MS, HOUR_MS, MINUTE_MS, iso, parisHour } from '../../../plugin/dashboard/lib/time.mjs';
import { writeSimulatedAntigravity } from './antigravity.mjs';

if (!process.argv[2]) throw new Error('usage: node generate.mjs <new directory>');
const dest = resolve(process.argv[2]);
if (existsSync(dest) && readdirSync(dest).length) throw new Error(`${dest} is not empty: choose a new directory`);

// Fixed-seed pseudo-random generator (mulberry32)
let seed = 20260104;
const rand = () => {
  seed |= 0;
  seed = seed + 0x6d2b79f5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
const between = (a, b) => a + rand() * (b - a);
const pick = weights => {
  let r = rand() * weights.reduce((s, [, p]) => s + p, 0);
  for (const [v, p] of weights) if ((r -= p) < 0) return v;
  return weights[0][0];
};
const hex = n => Array.from({ length: n }, () => Math.floor(rand() * 16).toString(16)).join('');

/** Simulated prices in $/million tokens: [input, output, cache read] (cache write = 1.25x input). */
const PRICES = {
  'claude-opus-5-5': [4, 20, 0.2], 'claude-sonnet-5-5': [2, 10, 0.1], 'claude-haiku-5-5': [0.1, 0.5, 0.01],
  'claude-fable-5-2': [8, 40, 0.2], 'claude-mythos-5-2': [8, 40, 0.2], 'claude-opus-4-6': [5, 25, 0.5],
};
/** Weighted simulated folder names (kept unchanged: fingerprints.test.mjs hashes the output byte-for-byte). */
const FOLDERS = [['site-vitrine', 4], ['api-commandes', 3], ['outils-cli', 2], ['blog', 1], ['app-mobile', 2]];
/** Price of 100% of the weekly limit, in $. */
const CAP = 180;
/** Price of 100% of the 5h window, in $. */
const CAP_5H = 45;
/** Price of 100% of the weekly Fable limit, in $ (higher than the heaviest Fable week). */
const CAP_FABLE = 120;
const WEEKS = 8;

const reset = t => {
  const d = new Date(t);
  let back = (d.getUTCDay() + 7) % 7; // last Sunday 10:00 UTC
  if (back === 0 && d.getUTCHours() < 10) back = 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back, 10);
};
const now = Date.now(), start = reset(now) - (WEEKS - 1) * 7 * DAY_MS;
/**
 * Full reset used during a busy week, near 90% of the limit: Friday 13:00 UTC of week 5.
 * Review this instant and `CAP_FABLE` if the PRNG seed or model weights change.
 */
const USED_RESET = start + 33 * DAY_MS + 3 * HOUR_MS;

const logs = {}, sonar = [];
let prevT = 0, week = null, weekCost = 0, outsideWeek = 0, fableCost = 0;
let window5h = 0, cost5h = 0, lastKey = null, blocked = false;
/**
 * Records a simulated sonar quota reading whenever a whole percentage changes.
 * @param {number} t timestamp in ms
 */
const record = t => {
  const r = {
    ts: iso(t),
    five_hour: { pct: Math.min(100, Math.floor(cost5h / CAP_5H * 100)), resets_at: iso(window5h + 5 * HOUR_MS) },
    seven_day: {
      pct: Math.min(100, Math.floor((weekCost / CAP * 100) + outsideWeek)),
      resets_at: iso(week + 7 * DAY_MS),
    },
  };
  if (fableCost) {
    const pct = Math.min(100, Math.floor(fableCost / CAP_FABLE * 100));
    r.seven_day_fable = { pct, resets_at: r.seven_day.resets_at };
  }
  const key = `${r.five_hour.pct}/${r.seven_day.pct}/${r.seven_day_fable?.pct}`;
  if (key !== lastKey) { sonar.push(r); lastKey = key; }
};

for (let day = start; day < now; day += DAY_MS) {
  const n = Math.floor((day - start) / DAY_MS), inWeek = n % 7;
  if (rand() < 0.12) continue; // day with no usage
  const sessionCount = 1 + Math.floor(between(0, inWeek < 2 ? 2 : 4));
  // Sorted start times, non-overlapping sessions: cumulative cost follows timestamps (no fake % jumps)
  const starts = Array.from({ length: sessionCount }, () => day + between(0, 13) * HOUR_MS).sort((a, b) => a - b);
  for (let s = 0; s < sessionCount; s++) {
    let t = Math.max(starts[s], prevT + between(10, 90) * MINUTE_MS);
    if (t > now) break;
    const project = pick(FOLDERS), session = `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`;
    const older = n < 21, recent = n > 27;
    const model = pick([
      ['claude-opus-5-5', 6], ['claude-sonnet-5-5', 2], ['claude-haiku-5-5', 1],
      ['claude-opus-4-6', older ? 2 : 0], ['claude-fable-5-2', recent ? 1.5 : 0],
      ['claude-mythos-5-2', recent ? 1 : 0],
    ]);
    const lines = (logs[`${project}/${session}`] ??= []);
    let context = between(15e3, 40e3);
    const callCount = Math.floor(between(20, 140));
    for (let a = 0; a < callCount && t < now; a++, t += between(20, 100) * 1e3) {
      const wk = reset(t);
      const afterReset = prevT < USED_RESET && t >= USED_RESET; // clears all counters, 5h included
      if (wk !== week || afterReset) {
        week = wk; weekCost = 0; outsideWeek = 0; fableCost = 0; blocked = false;
      }
      if (afterReset || t >= window5h + 5 * HOUR_MS) { window5h = t; cost5h = 0; }
      if (blocked) break;
      // Usage outside this machine (claude.ai, phone): occasional % bumps with no local spend
      // (reading dated right before the session, after > 2h idle here: increase seen with no local spend)
      if (a === 0 && t - prevT > 2 * HOUR_MS && rand() < 0.1) {
        outsideWeek += Math.floor(between(2, 5));
        record(t - 1e3);
      }
      prevT = t;
      const write = Math.round(between(1e3, 25e3));
      const output = Math.round(between(150, 3500));
      const input = Math.round(between(3, 60));
      const [pi, po, pr] = PRICES[model];
      const cost = (input * pi + write * pi * 1.25 + context * pr + output * po) / 1e6;
      lines.push(JSON.stringify({
        type: 'assistant', timestamp: iso(t), uuid: `${hex(8)}-${hex(4)}`, sessionId: session,
        message: {
          id: `msg_demo${hex(20)}`, model,
          usage: {
            input_tokens: input, cache_creation_input_tokens: write,
            cache_read_input_tokens: Math.round(context), output_tokens: output,
          },
        },
      }));
      weekCost += cost; cost5h += cost;
      if (model === 'claude-fable-5-2') fableCost += cost;
      context = Math.min(context + write * 0.8, between(180e3, 320e3));
      record(t);
      if (weekCost / CAP * 100 + outsideWeek >= 100) { // weekly limit hit: app banner, nothing more until reset
        const h = parisHour(week + 7 * DAY_MS);
        const banner = `You've hit your weekly limit · resets ${h % 12 || 12}${h < 12 ? 'am' : 'pm'} (Europe/Paris)`;
        lines.push(JSON.stringify({
          type: 'assistant', timestamp: iso(t + 1e3), uuid: `${hex(8)}-${hex(4)}`,
          message: {
            id: `msg_demo${hex(20)}`, model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 },
            content: [{ type: 'text', text: banner }],
          },
        }));
        blocked = true;
      }
    }
  }
}

for (const [pathKey, lines] of Object.entries(logs)) {
  const [project, session] = pathKey.split('/');
  mkdirSync(join(dest, '.claude', 'projects', project), { recursive: true });
  writeFileSync(join(dest, '.claude', 'projects', project, `${session}.jsonl`), lines.join('\n') + '\n');
}
mkdirSync(join(dest, '.claude', 'sonar'), { recursive: true });
writeFileSync(join(dest, '.claude', 'sonar', 'quota-log.jsonl'), sonar.map(r => JSON.stringify(r)).join('\n') + '\n');
const conversations = await writeSimulatedAntigravity(dest, { start, now });
mkdirSync(join(dest, '.conso-tokens'));
/** Config enabling Antigravity and declaring the simulated reset so checks do not flag a % drop. */
const config = {
  antigravity: { enabled: true },
  resets: [{ when: `${iso(USED_RESET).slice(0, 16)}Z`, type: 'all', note: 'demo' }],
};
writeFileSync(join(dest, '.conso-tokens', 'config.local.json'), JSON.stringify(config, null, 2) + '\n');
console.log(`${conversations} simulated Antigravity conversations`);
console.log(`${Object.keys(logs).length} simulated sessions, ${sonar.length} sonar readings -> ${dest}`);
