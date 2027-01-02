// A dozen invented replies, small enough to work out every figure by hand: what the page must show is known before
// any code runs. Not the generator of test/dashboard/simulated-data/, whose totals only the code can tell.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frozenEnv } from '../dashboard/simulated-data/isolated-env.mjs';

/** Friday evening in Paris (19:00), in the plan week that started on Sunday 13 December at 10:00 UTC. */
export const NOW = '2026-12-18T18:00:00.000Z';

/** $ per million tokens: [input, output, cache read]; cache write is 1.25 x input. Kept here: no price update moves it. */
const PRICES = { tarifs: { 'Opus 5.5': [4, 20, 0.2], 'Sonnet 5.5': [2, 10, 0.1] }, paliers: {} };

const claude = (id, timestamp, model, input, write, read, output) => JSON.stringify({
  type: 'assistant', timestamp, uuid: `uuid-${id}`,
  message: {
    id: `msg_${id}`, model,
    usage: {
      input_tokens: input, cache_creation_input_tokens: write, cache_read_input_tokens: read, output_tokens: output,
    },
  },
});
const CLAUDE = {
  // Week before: 0.46 M output x 20 = $9.20
  'shop/aaaaaaaa-0000-4000-8000-000000000001': [
    claude('a1', '2026-12-10T10:00:00.000Z', 'claude-opus-5-5', 0, 0, 0, 460_000),
  ],
  // 1 M input x 4 + 0.5 M output x 20 = $14; 0.2 M write x 5 + 5 M read x 0.20 = $2
  'shop/bbbbbbbb-0000-4000-8000-000000000002': [
    claude('b1', '2026-12-16T10:00:00.000Z', 'claude-opus-5-5', 1_000_000, 0, 0, 500_000),
    claude('b2', '2026-12-16T10:05:00.000Z', 'claude-opus-5-5', 0, 200_000, 5_000_000, 0),
  ],
  // 1 M input x 2 + 1 M output x 10 = $12
  'blog/cccccccc-0000-4000-8000-000000000003': [
    claude('c1', '2026-12-17T10:00:00.000Z', 'claude-sonnet-5-5', 1_000_000, 0, 0, 1_000_000),
  ],
};

const antigravity = (step, created, model, input, read, output) => JSON.stringify({
  step_index: step, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: created, model,
  input_tokens: input, cache_read_tokens: read, output_tokens: output,
});
// Opus too, at the local price: 1 M input x 4 + 5 M read x 0.20 + 0.5 M output x 20 = $15; 0.1 M output x 20 = $2
const ANTIGRAVITY = [
  antigravity(1, '2026-12-17T14:00:00Z', 'claude-opus-5-5-high', 1_000_000, 5_000_000, 500_000),
  antigravity(2, '2026-12-17T14:05:00Z', 'claude-opus-5-5-high', 0, 0, 100_000),
];

const script = name => fileURLToPath(new URL(`../../plugin/dashboard/${name}`, import.meta.url));

/**
 * Writes the logs in a fake home folder and runs the real dashboard on them.
 * @param {string} home new folder
 * @returns {{ env: Object, page: string }} environment for other dashboard commands, and path of `dashboard.html`
 */
export function prepareSmallData(home) {
  const write = (path, text) => {
    const file = join(home, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${text}\n`);
  };
  for (const [session, lines] of Object.entries(CLAUDE)) write(`.claude/projects/${session}.jsonl`, lines.join('\n'));
  write('.gemini/antigravity/brain/dddddddd-4/.system_generated/logs/transcript.jsonl', ANTIGRAVITY.join('\n'));
  write('.gemini/sonar/sessions-index.jsonl', JSON.stringify({
    conversationId: 'dddddddd-4', cwd: join(home, 'design'),
  }));
  write('.conso-tokens/tarifs.json', JSON.stringify(PRICES));
  write('.conso-tokens/config.local.json', JSON.stringify({ antigravity: { enabled: true } }));
  const env = frozenEnv(home, { now: NOW });
  execFileSync(process.execPath, [script('aggregate.mjs')], { env });
  const output = execFileSync(process.execPath, [script('export.mjs')], { env, encoding: 'utf8' });
  if (!output.includes('CHECKS: OK')) throw new Error(`unexpected checks on the small data:\n${output}`);
  return { env, page: join(home, '.conso-tokens', 'data', 'dashboard.html') };
}
