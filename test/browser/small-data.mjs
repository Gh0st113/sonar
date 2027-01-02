// Invented replies, few or simple enough to work out every figure by hand: what the page must show is known before
// any code runs. Not the generator of test/dashboard/simulated-data/, whose totals only the code can tell.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frozenEnv } from '../dashboard/simulated-data/isolated-env.mjs';

/** Friday evening in Paris (19:00), in the plan week that started on Sunday 13 December at 10:00 UTC. */
export const NOW = '2026-12-18T18:00:00.000Z';

/** $ per million tokens: [input, output, cache read]; cache write is 1.25 x input. No price update moves it. */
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

function write(home, path, text) {
  const file = join(home, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${text}\n`);
}

/**
 * Runs the real dashboard on the logs of a fake home folder, as `conso-tokens update` does.
 * @param {Object} env environment given by `prepareSmallData` or `prepareNoReply`
 */
export function update(env) {
  execFileSync(process.execPath, [script('aggregate.mjs')], { env });
  const output = execFileSync(process.execPath, [script('export.mjs')], { env, encoding: 'utf8' });
  if (!output.includes('CHECKS: OK')) throw new Error(`unexpected checks on the small data:\n${output}`);
}

function prepare(home) {
  const env = frozenEnv(home, { now: NOW });
  update(env);
  return { home, env, page: join(home, '.conso-tokens', 'data', 'dashboard.html') };
}

function writeClaude(home, logs) {
  for (const [session, lines] of Object.entries(logs)) {
    write(home, `.claude/projects/${session}.jsonl`, lines.join('\n'));
  }
}

const CONFIG_FILE = '.conso-tokens/config.local.json';
const TRANSCRIPT = '.gemini/antigravity/brain/dddddddd-4/.system_generated/logs/transcript.jsonl';

/**
 * Writes the logs in a fake home folder and runs the real dashboard on them.
 * @param {string} home new folder
 * @param {{ claude?: Object, config?: Object }} [options] Claude logs by session file, and `config.local.json`: without
 *   its `antigravity` key, the choice is made on the page, and Antigravity is not read at first
 * @returns {{ home: string, env: Object, page: string }} the folder, the environment for other dashboard commands, and
 *   the path of `dashboard.html`
 */
export function prepareSmallData(home, { claude: logs = CLAUDE, config = { antigravity: { enabled: true } } } = {}) {
  writeClaude(home, logs);
  write(home, TRANSCRIPT, ANTIGRAVITY.join('\n'));
  write(home, '.gemini/sonar/sessions-index.jsonl', JSON.stringify({
    conversationId: 'dddddddd-4', cwd: join(home, 'design'),
  }));
  write(home, '.conso-tokens/tarifs.json', JSON.stringify(PRICES));
  write(home, CONFIG_FILE, JSON.stringify(config));
  return prepare(home);
}

/** Deletes the only Antigravity conversation, as a user can do in Antigravity. */
export const deleteConversation = home => rmSync(join(home, TRANSCRIPT));

/** Breaks the settings file, as a typing mistake would. */
export const breakConfig = home => write(home, CONFIG_FILE, '{ "antigravity": ');

/** Number of small sessions: number n has one reply, n thousand output tokens x 20 = $0.02 x n. */
export const SMALL_SESSIONS = 27;
/**
 * Claude logs of 31 sessions, one more than the page lists. Each column of figures puts the first three in another
 * order; the fourth has the smallest cost but not the fewest tokens. Two folders have a name that a spreadsheet could
 * misread.
 */
const MANY_SESSIONS = {
  // 3 M output x 10 = $30, a third of it in a subagent
  'atlas/aaaa0001-0000-4000-8000-000000000001': [
    claude('m1', '2026-12-14T10:00:00.000Z', 'claude-sonnet-5-5', 0, 0, 0, 2_000_000),
  ],
  'atlas/aaaa0001-0000-4000-8000-000000000001/subagents/agent-1': [
    claude('m2', '2026-12-14T10:01:00.000Z', 'claude-sonnet-5-5', 0, 0, 0, 1_000_000),
  ],
  // 4 M read x 0.20 + 0.5 M output x 20 = $10.80
  'mango, old/bbbb0002-0000-4000-8000-000000000002': [
    claude('m3', '2026-12-15T10:00:00.000Z', 'claude-opus-5-5', 0, 0, 4_000_000, 500_000),
  ],
  // 4 x 1.5 M read x 0.20 = $1.20, a quarter of it in a subagent
  'zoo/cccc0003-0000-4000-8000-000000000003': [1, 2, 3].map(n => (
    claude(`m4-${n}`, `2026-12-13T10:0${n}:00.000Z`, 'claude-opus-5-5', 0, 0, 1_500_000, 0)
  )),
  'zoo/cccc0003-0000-4000-8000-000000000003/subagents/agent-1': [
    claude('m5', '2026-12-13T10:04:00.000Z', 'claude-opus-5-5', 0, 0, 1_500_000, 0),
  ],
  // 0.05 M read x 0.20 = $0.01
  '=sum/dddd0004-0000-4000-8000-000000000004': [
    claude('m6', '2026-12-12T11:00:00.000Z', 'claude-opus-5-5', 0, 0, 50_000, 0),
  ],
  ...Object.fromEntries(Array.from({ length: SMALL_SESSIONS }, (_, i) => i + 1).map(n => [
    `notes/${String(n).padStart(8, '0')}-0000-4000-8000-000000000005`,
    [claude(`s${n}`, '2026-12-12T10:00:00.000Z', 'claude-opus-5-5', 0, 0, 0, n * 1000)],
  ])),
};

/** Same as `prepareSmallData`, with more sessions than the page lists. */
export const prepareManySessions = home => prepareSmallData(home, { claude: MANY_SESSIONS });

/**
 * Adds a reply to the second Claude session, half an hour before the frozen clock: 1 M output x 20 = $20.
 * @param {string} home folder filled by `prepareSmallData`
 */
export const addReply = home => appendFileSync(
  join(home, '.claude/projects/shop/bbbbbbbb-0000-4000-8000-000000000002.jsonl'),
  `${claude('b3', '2026-12-18T17:30:00.000Z', 'claude-opus-5-5', 0, 0, 0, 1_000_000)}\n`,
);

/** Someone who just installed Claude Code: one message sent, no reply yet. */
const NO_REPLY = {
  'shop/eeeeeeee-0000-4000-8000-000000000005': [JSON.stringify({
    type: 'user', timestamp: '2026-12-18T17:59:00.000Z', uuid: 'uuid-e1', message: { role: 'user', content: 'hello' },
  })],
};

/**
 * Claude Code without a reply, and nothing of Antigravity.
 * @param {string} home new folder
 * @returns {{ home: string, env: Object, page: string }} same as `prepareSmallData`
 */
export function prepareNoReply(home) {
  writeClaude(home, NO_REPLY);
  return prepare(home);
}

/** Same as `prepareSmallData`, for someone who only uses Antigravity. The choice to read it is made on the page. */
export const prepareOnlyAntigravity = home => prepareSmallData(home, { claude: NO_REPLY, config: {} });
