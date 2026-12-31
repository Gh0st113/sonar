// Antigravity part of the SIMULATED data (#130), separate from generate-demo.mjs: its own PRNG stream so the fake
// Claude Code logs do not change by a byte. Everything is invented, and nothing is written outside <dir>/.gemini.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DAY_MS = 864e5;
const HOUR_MS = 36e5;
/** Weighted simulated models ([name, weight]); the "tiered" model has an assumed price so the page flags it. */
const MODELS = [
  ['gemini-4-carbon-high', 5], ['gemini-4-neon-medium', 3], ['gemini-helium-high', 4], ['claude-opus-5-5-high', 2],
  ['gemini-4-hydrogen-tiered-high', 1],
];
/**
 * Weighted simulated folders (`null` = no folder). Two names match Claude Code demo folders (kept unchanged for
 * fingerprints).
 */
const FOLDERS = [['site-vitrine', 4], ['app-mobile', 3], ['maquettes', 2], [null, 1.5]];

/**
 * Creates a deterministic mulberry32 PRNG (same algorithm as `generate-demo.mjs`).
 * @param {number} seed initial 32-bit integer seed
 * @returns {() => number} generator returning floats in [0, 1)
 */
function rng(seed) {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Writes the simulated Antigravity SQLite database linking subagents to parent conversations.
 * Skipped when `node:sqlite` is unavailable (subagents then appear as ordinary conversations).
 * @param {string} file output SQLite database path
 * @param {Object[]} conversations simulated conversations with `{ id, parent }`
 */
async function writeDb(file, conversations) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    return;
  }
  const db = new DatabaseSync(file);
  try {
    db.exec('CREATE TABLE conversation_summaries '
      + '(conversation_id TEXT, parent_conversation_id TEXT, workspace_uris TEXT)');
    const insert = db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?)');
    // Folders left empty: they come from the sonar index, as for a database that does not store them
    for (const { id, parent } of conversations) insert.run(id, parent, '');
  } finally {
    db.close();
  }
}

/**
 * Builds ten days of synthetic sonar quota readings for two pools with separate weekly resets.
 * Uses a deterministic ramp with no PRNG draws so simulated conversations stay untouched.
 * @param {number} now reference timestamp in ms
 * @returns {Object[]} quota log entries
 */
function quotaReadings(now) {
  const second = t => `${new Date(t).toISOString().slice(0, 19)}Z`;
  const quotas = [
    { pool: 'gemini', openedAt: now - 4 * DAY_MS, perHour: 0.5 },
    { pool: '3p', openedAt: now - 2.5 * DAY_MS, perHour: 0.25 },
  ];
  const readings = [];
  // Last reading a few minutes before the end so the page shows an age
  for (let t = now - 10 * DAY_MS - 4 * 60e3; t < now; t += HOUR_MS) {
    for (const { pool, openedAt, perHour } of quotas) {
      const start = t < openedAt ? openedAt - 7 * DAY_MS : openedAt;
      readings.push({
        ts: second(t), source: 'antigravity', pool,
        seven_day: {
          pct: Math.round((t - start) / HOUR_MS * perHour * 100) / 100, resets_at: second(start + 7 * DAY_MS),
        },
      });
    }
  }
  return readings;
}

/**
 * Generates simulated Antigravity transcripts, sonar logs and conversation database in `[start, now]`.
 * @param {string} dest simulated home directory
 * @param {{ start: number, now: number }} range simulation time bounds in ms
 * @returns {Promise<number>} number of generated conversations
 */
export async function writeAntigravityDemo(dest, { start, now }) {
  const rand = rng(20260130);
  const between = (a, b) => a + rand() * (b - a);
  const pick = weights => {
    let rem = rand() * weights.reduce((sum, [, p]) => sum + p, 0);
    return (weights.find(([, p]) => (rem -= p) < 0) ?? weights[0])[0];
  };
  const hex = n => Array.from({ length: n }, () => Math.floor(rand() * 16).toString(16)).join('');
  const conversations = [];

  const add = ({ startedAt, folder, parent = null, callCount }) => {
    const id = `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`;
    const model = pick(MODELS);
    const lines = [];
    let t = startedAt;
    let context = between(8e3, 30e3);
    for (let n = 0; n < callCount && t < now; n++, t += between(15, 120) * 1e3) {
      const step = { step_index: lines.length + 1, created_at: `${new Date(t).toISOString().slice(0, 19)}Z` };
      if (context > 190e3) { // compaction: has tokens, no model
        lines.push({
          ...step, type: 'CHECKPOINT', status: 'DONE', input_tokens: Math.round(context / 4),
          cache_read_tokens: Math.round(context * 0.75), output_tokens: Math.round(between(1e3, 4e3)),
        });
        context = between(15e3, 25e3);
        continue;
      }
      const input = Math.round(between(500, 12e3));
      lines.push({
        ...step, type: 'PLANNER_RESPONSE', status: 'DONE', model, input_tokens: input,
        // Counter occasionally absent: reply counts as incomplete
        ...(rand() < 0.004 ? {} : { cache_read_tokens: Math.round(context) }),
        output_tokens: Math.round(between(100, 3e3)),
      });
      context += input;
    }
    if (lines.length) conversations.push({ id, parent, folder, lines });
    return id;
  };

  // Newer and lighter source than Claude Code: the two views have neither the same days nor the same totals
  for (let day = start + 24 * DAY_MS; day < now; day += DAY_MS) {
    if (rand() < 0.3) continue;
    const count = 1 + Math.floor(between(0, 3));
    for (let i = 0; i < count; i++) {
      const startedAt = day + between(0, 12) * HOUR_MS;
      const folder = pick(FOLDERS);
      const parent = add({ startedAt, folder, callCount: Math.floor(between(8, 70)) });
      if (startedAt < now && rand() < 0.35) {
        add({ startedAt: startedAt + 60e3, folder, parent, callCount: Math.floor(between(4, 25)) });
      }
    }
  }

  const appDir = join(dest, '.gemini', 'antigravity');
  for (const { id, lines } of conversations) {
    const logs = join(appDir, 'brain', id, '.system_generated', 'logs');
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, 'transcript.jsonl'), lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  }
  const sonarDir = join(dest, '.gemini', 'sonar');
  mkdirSync(sonarDir, { recursive: true });
  writeFileSync(join(sonarDir, 'sessions-index.jsonl'), conversations.filter(c => c.folder)
    .map(c => JSON.stringify({ conversationId: c.id, cwd: join(dest, c.folder) }) + '\n').join(''));
  writeFileSync(
    join(sonarDir, 'quota-log.jsonl'),
    quotaReadings(now).map(r => JSON.stringify(r) + '\n').join(''),
  );
  mkdirSync(appDir, { recursive: true });
  await writeDb(join(appDir, 'conversation_summaries.db'), conversations);
  return conversations.length;
}
