// Tests for the Antigravity Sonar plugin (parsers, gauges, ANSI statusLine, hooks, MCP App server).
// Run: node --test plugin/test/antigravity.test.mjs
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  buildSonarView, detectModelGroup, estimateSessionCost,
  inferAgyTtl, updateLogPools, parseAgyCommand, parseAgyTranscript, parseAgyUsage,
  parseStatusLineQuota, poolReadings, renderAnsiStatusLine, resolveAgyQuotaLogPath, selectActiveGroup, settleUsage,
} from '../antigravity/lib/agy-data.mjs';
import { readConfig } from '../core/config.mjs';
import { PALETTE } from '../core/gauge.mjs';
import { MAX_LOG_SIZE } from '../core/quota-log.mjs';
import { isSafeLogPath } from '../antigravity/lib/settings.mjs';
import {
  USAGE_FILE, buildLiveSnapshot, detectHostLocale, fetchAgyUsage, getGitRepoInfo, loadSessions, loadState, loadUserConfig, measureInBackground, persistQuotaReadings,
  readQuotaLogHistory, saveState,
  saveUserConfig, setLockWait, withLock,
} from '../antigravity/lib/runtime.mjs';
import { processHookPayload } from '../antigravity/bin/hook.mjs';
import { renderFromStatusLinePayload } from '../antigravity/bin/statusline.mjs';
import { handleRpcMessage, RESOURCES, TOOLS } from '../antigravity/bin/mcp-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin/.antigravity-plugin/plugin.json'), 'utf8'));
const H = 3_600_000;
const D = 24 * H;
const T0 = Date.parse('2026-12-08T13:00:00Z');
const iso = (ms) => new Date(ms).toISOString();

// No test may reach the user's real ~/.gemini: sonar would read it, write logs there or take over its old settings.
const FAKE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sonar-agy-home-'));
process.env.HOME = FAKE_HOME;
process.env.USERPROFILE = FAKE_HOME;
after(() => {
  const left = fs.readdirSync(FAKE_HOME);
  fs.rmSync(FAKE_HOME, { recursive: true, force: true });
  assert.deepEqual(left, [], 'a test used the default folder: pass dataDir and homeDir');
});

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sonar-agy-test-'));
  return Promise.resolve()
    .then(() => fn(dir))
    // Async rm with maxRetries: on Windows a folder can stay locked (EBUSY) for a moment after a child process used it,
    // and only the async version retries on that error.
    .finally(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
}

test('parseAgyUsage: parses real agy usage --json output and filters 1970 epoch unused reset_time', () => {
  const raw = JSON.stringify({
    conversation_id: '',
    status: 'SUCCESS',
    num_turns: 0,
    usage: { total_tokens: 0 },
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            description: 'Gemini 4 Neon, Carbon, Hydrogen',
            buckets: [
              { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.84, reset_time: iso(T0 + 4 * D) },
              { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 0.77, reset_time: iso(T0 + 2 * H) },
            ],
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              { id: '3p-weekly', window: 'weekly', remaining_fraction: 0.95, reset_time: iso(T0 + 3 * D) },
              { id: '3p-5h', window: '5h', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
            ],
          },
        ],
      },
    },
  });
  const parsed = parseAgyUsage(raw, T0);
  assert.equal(parsed.groups.length, 2);
  assert.equal(parsed.groups[0].id, 'gemini');
  assert.equal(parsed.groups[1].id, '3p');

  const g5 = parsed.groups[0].quotas.find((q) => q.kind === 'five_hour');
  const g7 = parsed.groups[0].quotas.find((q) => q.kind === 'seven_day');
  assert.equal(g5.percentUsed, 23);
  assert.equal(g7.percentUsed, 16);

  // Floating-point drift guard: 1 - 0.93 = 0.06999999999999995 must round to exact 7, not 6.999...
  const exact7 = parseStatusLineQuota({ 'gemini-5h': { remaining_fraction: 0.93, reset_time: iso(T0 + 2 * H) } }, T0);
  assert.equal(exact7.groups[0].quotas[0].percentUsed, 7);

  // Unused 3p-5h has epoch 0 reset_time: resetsAt must be omitted so pace() shows 0%, not "reset".
  const c5 = parsed.groups[1].quotas.find((q) => q.kind === 'five_hour');
  assert.equal(c5.percentUsed, 0);
  assert.equal(c5.resetsAt, undefined);

  assert.equal(parseAgyUsage('not json'), undefined);
  assert.equal(parseAgyUsage({}), undefined);
});

test('parseStatusLineQuota & model group detection', () => {
  assert.equal(detectModelGroup('gemini-4-neon-xhigh'), 'gemini');
  assert.equal(detectModelGroup('Gemini 4 Argon (Medium)'), 'gemini');
  assert.equal(detectModelGroup('claude-opus-5-5'), '3p');
  assert.equal(detectModelGroup('gpt-5'), '3p');

  const parsed = parseStatusLineQuota({
    'gemini-weekly': { remaining_fraction: 0.6, reset_time: iso(T0 + 3 * D) },
    'gemini-5h': { remaining_fraction: 0.8, reset_time: iso(T0 + 2 * H) },
    '3p-weekly': { remaining_fraction: 0.9, reset_time: iso(T0 + 4 * D) },
  }, T0);
  assert.equal(parsed.groups.length, 2);
  assert.equal(selectActiveGroup(parsed.groups, 'claude-sonnet-5-5').id, '3p');
  assert.equal(selectActiveGroup(parsed.groups, 'gemini-4-neon').id, 'gemini');

  // Proto3 drops remaining_fraction 0.0: a window with only a future reset_time (or disabled) is exhausted.
  const exhausted = parseStatusLineQuota({
    'gemini-5h': { reset_time: iso(T0 + 2 * H) },
    'gemini-weekly': { disabled: true },
    '3p-5h': { reset_time: iso(T0 - H) },
  }, T0);
  assert.deepEqual(exhausted.groups.map((g) => g.id), ['gemini']);
  assert.deepEqual(exhausted.groups[0].quotas.map((q) => [q.kind, q.percentUsed]), [['five_hour', 100], ['seven_day', 100]]);

  // A fraction written as text is a fraction, and one that cannot be read is not an exhausted window.
  const one = (entry) => parseStatusLineQuota({ 'gemini-5h': entry }, T0)?.groups[0].quotas[0];
  const later = iso(T0 + 2 * H);
  assert.equal(one({ remaining_fraction: '0.9', reset_time: later }).percentUsed, 10);
  assert.equal(one({ remaining_fraction: '0', reset_time: later }).percentUsed, 100);
  assert.equal(one({ remaining_fraction: null, reset_time: later }).percentUsed, 100);
  for (const bad of ['n/a', '', {}]) assert.equal(one({ remaining_fraction: bad, reset_time: later }), undefined);
  // The same for a percentage.
  assert.equal(one({ used_percentage: '40', reset_time: later }).percentUsed, 40);
  assert.equal(one({ percentUsed: 40, reset_time: later }).percentUsed, 40);
  assert.equal(one({ used_percentage: 'n/a', reset_time: later }), undefined);
  // Reset times in seconds or milliseconds, as a number or as text; an impossible one is left out.
  for (const t of [T0 / 1000, T0, String(T0 / 1000), String(T0)]) assert.equal(one({ remaining_fraction: 0.5, reset_time: t }).resetsAt, iso(T0));
  for (const t of [0, '0', -5, 1e300, 'soon']) assert.equal(one({ remaining_fraction: 0.5, reset_time: t }).resetsAt, undefined);
  // A counter named like a built-in property has no known length: a figure, no pace.
  const odd = buildSonarView({ groups: [{ id: 'gemini', quotas: [{ kind: 'constructor', percentUsed: 40, resetsAt: later }] }], quotasFetchedAt: T0, model: 'gemini-4-neon' }, T0, { language: 'en' });
  assert.deepEqual([odd.allGauges[0].value, odd.allGauges[0].elapsed], ['40%', undefined]);
});

test('parseAgyTranscript: extracts uncached input, cache reads, hit ratio, TTL inference, and compaction boundary', () => {
  const lines = [
    JSON.stringify({ step_index: 0, type: 'USER_INPUT', created_at: iso(T0 - 20 * 60_000) }),
    JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', created_at: iso(T0 - 20 * 60_000), model: 'gemini-4-neon-xhigh', input_tokens: 15000, cache_read_tokens: 0, output_tokens: 500 }),
    JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', created_at: iso(T0 - 10 * 60_000), model: 'gemini-4-neon-xhigh', input_tokens: 3000, cache_read_tokens: 15000, output_tokens: 400 }),
    JSON.stringify({ step_index: 3, type: 'PLANNER_RESPONSE', created_at: iso(T0 - 60_000), model: 'gemini-4-neon-xhigh', input_tokens: 2000, cache_read_tokens: 18000, output_tokens: 300 }),
    // Malformed trailing line (mid-write) is silently skipped.
    '{"step_index":4,"type":"PLANNER_',
  ].join('\n');

  const tx = parseAgyTranscript(lines);
  assert.equal(tx.model, 'gemini-4-neon-xhigh');
  assert.equal(tx.totals.turns, 3);
  assert.equal(tx.totals.inputTokens, 20000);
  assert.equal(tx.totals.cacheReadTokens, 33000);
  assert.equal(tx.totals.outputTokens, 1200);
  assert.equal(tx.totals.cacheHitPct, 62);

  // Claude cache writes count as prompt tokens: 10,000 / 60,100, like the Cache gauge (not 99%).
  const claude = parseAgyTranscript(JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso(T0), model: 'claude-sonnet-5', input_tokens: 100, cache_creation_tokens: 50000, cache_read_tokens: 10000, output_tokens: 10 }));
  assert.equal(claude.totals.cacheWriteTokens, 50000);
  assert.equal(claude.totals.cacheHitPct, 17);
  assert.deepEqual(tx.lastResponse, {
    at: T0 - 60_000,
    read: 18000,
    written: 0,
    fresh: 2000,
    model: 'gemini-4-neon-xhigh',
  });
  // Gemini has no fixed lifetime: the 10 min pause proves nothing, but says how long the cache has already lasted.
  assert.equal(tx.inferredTtl, undefined);
  assert.equal(tx.reusedAfterMs, 10 * 60_000);

  // A complete miss after 10 min infers 5m for Claude, nothing for Gemini.
  const missAfter10 = (model) => inferAgyTtl(
    { at: T0 - 10 * 60_000, read: 10000, written: 0, fresh: 500, model },
    { at: T0, read: 0, written: 0, fresh: 12000, model },
  );
  assert.equal(missAfter10('claude-opus-5-6'), '5m');
  assert.equal(missAfter10('gemini-4-neon'), undefined);

  // Compaction boundary resets active cache state.
  const compacted = parseAgyTranscript([
    JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso(T0 - 5 * 60_000), model: 'gemini-4-neon', input_tokens: 1000, cache_read_tokens: 9000, output_tokens: 100 }),
    JSON.stringify({ type: 'CHECKPOINT', created_at: iso(T0 - 60_000) }),
  ].join('\n'));
  assert.equal(compacted.lastResponse, undefined);

  // Text that only mentions a compaction, or a step named after it, is not one.
  const read = JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso(T0), model: 'gemini-4-neon', input_tokens: 1000, cache_read_tokens: 9000, output_tokens: 100 });
  const mention = JSON.stringify({ type: 'COMPACT_VIEW', content: 'compact_boundary' });
  assert.equal(parseAgyTranscript([read, mention].join('\n')).lastResponse.at, T0);
  for (const step of [{ type: 'compact_boundary' }, { type: 'SYSTEM', subtype: 'compact_boundary' }]) {
    assert.equal(parseAgyTranscript([read, JSON.stringify(step)].join('\n')).lastResponse, undefined);
  }
});

test('cache evidence: from the whole session, for the current model, never across a compaction', () => {
  const r = (min, model, fresh, read) => JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso(T0 + min * 60_000), model, input_tokens: fresh, cache_read_tokens: read, output_tokens: 10 });
  const cut = (min) => JSON.stringify({ type: 'CHECKPOINT', created_at: iso(T0 + min * 60_000) });
  const parse = (...lines) => { const { inferredTtl, reusedAfterMs } = parseAgyTranscript(lines.join('\n')); return [inferredTtl, reusedAfterMs && reusedAfterMs / 60_000]; };
  const [c, o, g] = ['claude-opus-5-6-high', 'claude-sonnet-5-6', 'gemini-4-carbon-medium'];

  // Proved before a compaction: still true after it.
  assert.deepEqual(parse(r(0, c, 9000, 1000), r(20, c, 100, 10000), cut(21), r(22, c, 3000, 0)), ['1h', 20]);
  // A miss right after a compaction says nothing of the lifetime.
  assert.deepEqual(parse(r(0, c, 100, 9900), cut(1), r(20, c, 3000, 0)), [undefined, undefined]);
  // Another model's evidence is not used, but comes back with that model.
  assert.deepEqual(parse(r(0, c, 9000, 1000), r(20, c, 100, 10000), r(21, o, 10000, 0)), [undefined, undefined]);
  assert.deepEqual(parse(r(0, c, 9000, 1000), r(20, c, 100, 10000), r(21, o, 10000, 0), r(22, c, 100, 10100)), ['1h', 20]);
  // Gemini: the longest pause counts, not the last; reading back less than half of the prompt is not enough.
  assert.deepEqual(parse(r(0, g, 9000, 1000), r(50, g, 100, 10000), r(62, g, 100, 10100)), [undefined, 50]);
  assert.deepEqual(parse(r(0, g, 9000, 1000), r(50, g, 6000, 4000)), [undefined, undefined]);
  // What a model reads right after another one is not its own cache lasting.
  assert.deepEqual(parse(r(0, g, 9000, 1000), r(50, 'gemini-4-neon', 100, 10000)), [undefined, undefined]);
});

test('Gemini cache in auto: warm 5 min, uncertain up to 3 h with what the session proved, then cold', () => {
  const at = (min, extra = {}) => {
    const model = extra.model ?? 'gemini-4-neon-high';
    const v = buildSonarView({ model, cache: { at: T0 - min * 60_000, read: 9000, written: 0, fresh: 1000, model: model }, reusedAfterMs: 25.9 * 60_000, ...extra }, T0, { language: 'en', clock: '24h', ...extra.cfg });
    const { value, detail } = v.allGauges.find((el) => el.key === 'cache');
    return [value, detail, v.footer[0].value];
  };
  assert.deepEqual([at(4)[0], at(4)[2]], ['warm', '🔥']);
  assert.match(at(4)[1], /^90% reused, at least until /);
  for (const min of [6, 59, 60, 179]) assert.deepEqual(at(min), ['uncertain', 'already reused after 25 min', '❔']);
  assert.deepEqual(at(180), ['cold', '', '❄️']);
  // Nothing proved past the 5 minutes it always lasts: nothing to add.
  assert.deepEqual(at(60, { reusedAfterMs: 5 * 60_000 }), ['uncertain', '', '❔']);
  assert.deepEqual(at(60, { reusedAfterMs: undefined }), ['uncertain', '', '❔']);
  assert.deepEqual(at(60, { cfg: { language: 'fr' } }).slice(0, 2), ['incertain', 'déjà relu après 25 min']);
  // A forced lifetime wins, and Claude keeps its own limit of one hour.
  assert.equal(at(60, { ttlForced: '1h' })[0], 'cold');
  // A lifetime deduced from turns that do not name their model is not Gemini's.
  assert.equal(at(20, { inferredTtl: '1h' })[0], 'uncertain');
  assert.deepEqual(at(59, { model: 'claude-opus-5-6' }), ['uncertain', '', '❔']);
  assert.equal(at(60, { model: 'claude-opus-5-6' })[0], 'cold');
});

test('Gemini cache in auto: the status line and the panel both say how long it has already lasted', async () => {
  await withTempDir(async (dir) => {
    const [dataDir, transcript] = [path.join(dir, 'data'), path.join(dir, 'transcript.jsonl')];
    const turn = (min, read) => JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso(T0 - min * 60_000), model: 'gemini-helium-high', input_tokens: 1000, cache_read_tokens: read, output_tokens: 0 });
    fs.writeFileSync(transcript, [turn(130, 9000), turn(100, 10000)].join('\n'));
    saveUserConfig({ language: 'en', banner: true }, dataDir);
    fs.writeFileSync(path.join(dataDir, 'sessions.json'), JSON.stringify([{ conversationId: 's1', transcriptPath: transcript, updatedAt: T0 }]));
    const said = /Cache uncertain \(already reused after 30 min\)/;
    assert.match(await renderFromStatusLinePayload({ transcript_path: transcript }, { dataDir, homeDir: dir, now: T0, color: false, skipGit: true }), said);
    assert.match((await buildLiveSnapshot({ conversationId: 's1', skipUsageFetch: true, dataDir, homeDir: dir, now: T0 })).view.summaryText, said);
  });
});

test('figures that are a minimum say so: truncated transcript, model with no known price', async () => {
  // In the footer the cost follows the cache icon; alone when the banner takes the cache.
  const view = (extra) => buildSonarView({ model: 'gemini-4-neon', cache: { at: T0, read: 9, written: 0, fresh: 1, model: 'gemini-4-neon' }, costUsd: 1.234, ...extra }, T0, { language: 'en', clock: '24h', ...extra.cfg });
  const shown = (v) => [v.footer[0].value, v.allGauges.find((el) => el.key === 'cost').value];
  assert.deepEqual(shown(view({})), ['🔥 $1.23', '$1.23']);
  assert.deepEqual(shown(view({ costPartial: true })), ['🔥 ≥ $1.23', '≥ $1.23']);
  assert.deepEqual(shown(view({ costPartial: true, bannerOverride: true, cfg: { language: 'fr' } })), ['≥ 1,23 $', '≥ 1,23 $']);
  assert.match(view({ costPartial: true }).summaryText, /cost ≥ \$1\.23/);
  assert.equal(view({ costPartial: true, costUsd: undefined }).footer[0].value, '🔥');

  // End to end, a transcript over 16 MiB: only its end is read.
  await withTempDir(async (dir) => {
    const [dataDir, transcript] = [path.join(dir, 'data'), path.join(dir, 'transcript.jsonl')];
    const turn = JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso(T0), model: 'gemini-4-neon-high', input_tokens: 1_000_000, cache_read_tokens: 0, output_tokens: 0 });
    const filler = `${JSON.stringify({ type: 'TOOL', content: 'x'.repeat(1024 * 1024) })}\n`;
    const payload = { session_id: 's1', transcript_path: transcript, model: 'gemini-4-neon-high' };
    const line = (extra) => renderFromStatusLinePayload({ ...payload, ...extra }, { dataDir, homeDir: dir, now: T0, color: false, skipGit: true });
    saveUserConfig({ language: 'en' }, dataDir);
    fs.writeFileSync(transcript, `${turn}\n`);
    assert.equal(await line(), '$3.00');
    fs.writeFileSync(transcript, `${turn}\n${filler.repeat(17)}${turn}\n`);
    assert.equal(await line(), '≥ $3.00');
    // The panel, by the same path, then its text answer.
    fs.writeFileSync(path.join(dataDir, 'sessions.json'), JSON.stringify([{ conversationId: 's1', transcriptPath: transcript, updatedAt: T0 }]));
    const snap = await buildLiveSnapshot({ conversationId: 's1', skipUsageFetch: true, dataDir, homeDir: dir, now: T0 });
    assert.deepEqual([snap.session.costPartial, snap.session.totals.partial, snap.session.totals.turns], [true, true, 1]);
    const open = async (args) => (await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'sonar_open', arguments: { conversationId: 's1', args } } },
      { skipUsageFetch: true, dataDir, homeDir: dir })).result;
    const answer = await open('ttl auto');
    assert.match(answer.content[0].text, /^Cache lifetime: inferred from responses, except for Gemini\.$/m);
    assert.match(answer.content[0].text, /cost ≥ \$3\.00[^]*tokens: ≥ 1\.0M new · ≥ 0 cached \(0%\) · ≥ 0 out \(≥ 1 turns\)/);
    assert.equal(answer.structuredContent.session.costPartial, true);
    const enFr = (await open('lang fr')).content[0].text;
    assert.match(enFr, /coût ≥ 3,00 \$[^]*jetons : ≥ 1\.0M neufs · ≥ 0 cache \(0 %\) · ≥ 0 sortie \(≥ 1 tours\)/);
    assert.match((await open('ttl auto')).content[0].text, /^Durée du cache : déduite des réponses, sauf pour Gemini\.$/m);
    saveUserConfig({ language: 'en' }, dataDir);
    // The host's own figure is exact, whatever was read of the transcript.
    assert.equal(await line({ cost: { total_usd: 9 } }), '$9.00');
    const exact = await buildLiveSnapshot({ conversationId: 's1', skipUsageFetch: true, dataDir, homeDir: dir, now: T0 });
    assert.deepEqual([exact.session.costUsd, exact.session.costPartial], [9, false]);
  });
});

test('cache miss: the latest one is kept with its cause (compaction, model switch, expiry, unexplained)', () => {
  const g = 'gemini-4-neon';
  const r = (min, model, fresh, read, extra = {}) => JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso(T0 + min * 60_000), model, input_tokens: fresh, cache_read_tokens: read, output_tokens: 10, ...extra });
  const miss = (...lines) => parseAgyTranscript(lines.join('\n')).lastMiss;

  // No miss: the previous prompt is under the floor, or the cache was read back.
  assert.equal(miss(r(0, g, 9999, 0), r(1, g, 5000, 0)), undefined);
  assert.equal(miss(r(0, g, 10000, 0), r(1, g, 5001, 4999)).tokens, 5001);
  assert.equal(miss(r(0, g, 20000, 0), r(1, g, 500, 20000)), undefined);

  // Same model, one minute later, nothing read back: no proven cause. A later good turn does not clear it.
  const plain = { at: T0 + 60_000, gapMs: 60_000, tokens: 201500, lastsMs: 5 * 60_000 };
  assert.deepEqual(miss(r(0, g, 1000, 200000), r(1, g, 201500, 0), r(2, g, 300, 201500)), plain);
  // A newer miss replaces it; Claude cache writes count as uncached tokens.
  assert.deepEqual(
    miss(r(0, g, 1000, 200000), r(1, g, 201500, 0), r(2, 'claude-sonnet-5', 100, 0, { cache_creation_tokens: 50000 })),
    { at: T0 + 2 * 60_000, gapMs: 60_000, tokens: 50100, cause: 'model', lastsMs: H },
  );
  // Compaction wins over a model switch.
  assert.equal(miss(r(0, g, 1000, 200000), JSON.stringify({ type: 'CHECKPOINT', created_at: iso(T0) }), r(1, 'gemini-4-carbon', 30000, 0)).cause, 'compact');

  const line = (lastMiss, cfg = {}, extra = {}) => buildSonarView({ lastMiss, ...extra }, T0 + 5 * 60_000, { language: 'en', clock: '24h', ...cfg }).missLine;
  assert.match(line(plain), /^last cache miss \d\d:\d\d · unexplained · 201\.5k uncached$/);
  assert.match(line(plain, { language: 'fr' }), /^dernier défaut de cache \d\d:\d\d · inexpliqué · 201\.5k hors cache$/);
  assert.match(line({ ...plain, cause: 'compact' }), / · compaction · /);
  assert.match(line({ ...plain, cause: 'model' }), / · model switch · /);
  // Expiry needs the gap to exceed what the cache of the model that missed surely lasts, unless the TTL is forced.
  const [c, o] = ['claude-opus-5-6', 'claude-sonnet-5-6'];
  const why = (turns, extra) => line(miss(...turns), {}, extra).split(' · ')[1];
  // Claude: the TTL its own turns proved, else one hour. A later turn on another model does not change the answer.
  assert.equal(why([r(0, c, 20000, 0), r(59, c, 20000, 100)]), 'unexplained');
  assert.equal(why([r(0, c, 20000, 0), r(61, c, 20000, 0)]), 'cache expired');
  assert.equal(why([r(0, c, 100, 20000), r(10, c, 20000, 0)]), 'cache expired');
  assert.equal(why([r(0, c, 100, 20000), r(10, c, 20000, 0), r(11, o, 100, 20000)]), 'cache expired');
  assert.equal(why([r(0, c, 100, 20000), r(10, c, 20000, 0)], { ttlForced: '1h' }), 'unexplained');
  // Gemini: 5 min, or the longest pause its cache survived in this session.
  assert.equal(why([r(0, g, 20000, 0), r(5, g, 20000, 0)]), 'unexplained');
  assert.equal(why([r(0, g, 20000, 0), r(6, g, 20000, 0)]), 'cache expired');
  assert.equal(why([r(0, g, 20000, 0), r(6, g, 20000, 0), r(7, c, 100, 20000)]), 'cache expired');
  assert.equal(why([r(0, g, 20000, 0), r(50, g, 100, 20000), r(62, g, 20000, 0)]), 'unexplained');
  assert.equal(why([r(0, g, 20000, 0), r(50, g, 100, 20000), r(101, g, 20000, 0)]), 'cache expired');
  assert.equal(why([r(0, g, 20000, 0), r(6, g, 20000, 0)], { ttlForced: '1h' }), 'unexplained');
  // Hidden with the cache segment.
  assert.equal(line(plain, { segments: 'quotas' }), undefined);
  assert.equal(line(undefined), undefined);
});

test('estimateSessionCost: computes list price for matched models and omits unknown models honestly', () => {
  const est = estimateSessionCost({
    'claude-sonnet-5-5': { input: 100_000, cacheRead: 1_000_000, cacheWrite: 0, output: 10_000 },
  });
  // 0.1*2 + 1*0.1 + 0.01*10 = 0.20 + 0.10 + 0.10 = $0.40
  assert.ok(Math.abs(est.usd - 0.4) < 1e-9);
  assert.equal(est.estimated, true);

  // Version-specific rates: Antigravity's effort-suffixed Opus 5.5 slug, Opus 4.5 and Haiku 4.5 ($ per 1M input).
  const perM = (model) => estimateSessionCost({ [model]: { input: 1_000_000, cacheRead: 0, output: 0 } })?.usd;
  assert.equal(perM('claude-opus-5-5-medium'), 4);
  assert.equal(perM('claude-opus-4-5-20251101'), 5);
  assert.equal(perM('claude-opus-4-1'), 15);
  assert.equal(perM('claude-haiku-4-5'), 1);

  // Published prices ($ per 1M: input, cache read, cache write, output).
  const rates = (model) => ['input', 'cacheRead', 'cacheWrite', 'output'].map((k) => {
    const usd = estimateSessionCost({ [model]: { [k]: 1_000_000 } })?.usd;
    return usd && Math.round(usd * 1000) / 1000;
  });
  for (const m of ['claude-opus-5-6', 'claude-opus-5-6-high', 'Claude Opus 5.6 (High)', 'claude-opus-5-5']) assert.deepEqual(rates(m), [4, 0.2, 5, 20], m);
  for (const m of ['claude-sonnet-5-6-low', 'claude-sonnet-5-5']) assert.deepEqual(rates(m), [2, 0.1, 2.5, 10], m);
  for (const m of ['claude-opus-5', 'claude-opus-5-high', 'claude-opus-4-6-thinking', 'Claude Opus 4.6 (Thinking)', 'claude-opus-4-8']) assert.deepEqual(rates(m), [5, 0.5, 6.25, 25], m);
  assert.deepEqual(rates('claude-sonnet-5'), [2, 0.2, 2.5, 10]);
  for (const m of ['claude-opus-4', 'claude-opus-4-20250514', 'claude-opus-4-1-20250805']) assert.equal(perM(m), 15, m);
  for (const m of ['claude-sonnet-4-20250514', 'claude-sonnet-4-5', 'claude-sonnet-4-6']) assert.equal(perM(m), 3, m);
  assert.deepEqual(rates('gemini-4-carbon-medium'), [4, 0.2, 4, 20]);
  assert.deepEqual(rates('gemini-4-neon-xhigh'), [3, 0.15, 3, 15]);
  for (const m of ['gemini-4-hydrogen-high', 'gemini-helium-low']) assert.deepEqual(rates(m), [1.5, 0.075, 1.5, 7.5], m);
  assert.deepEqual(rates('gemini-2.5-flash-lite'), [0.1, 0.01, 0.1, 0.4]);
  assert.deepEqual(rates('gemini-2.5-flash'), [0.3, 0.03, 0.3, 2.5]);
  assert.deepEqual(rates('gemini-2.5-pro'), [1.25, 0.125, 1.25, 10]);

  for (const m of ['models/gemini-4-neon', 'anthropic/claude-sonnet-5', 'us.anthropic.claude-sonnet-5']) assert.ok(perM(m) > 0, m);

  // Another version or variant may cost something else -> undefined (no fake prices).
  for (const m of [
    'claude-opus-5-7', 'claude-opus-5-55', 'claude-opus-6', 'claude-opus-4-9', 'claude-sonnet-5-7-high', 'claude-sonnet-4-7', 'claude-haiku-5-6',
    'claude-opus-5-6-fast', 'gemini-4-hydrogen-tiered-high', 'gemini-4-argon', 'gemini-5-neon', 'gemini-4-neon-live', 'gemini-3.8-flash',
    'gemini-3.1-pro-preview', 'gemini-2.5-flash-image', 'tiered-gemini-4-hydrogen-high', 'my-claude-opus-5-6',
  ]) assert.equal(perM(m), undefined, m);

  // One model with no price: the total is a minimum, unless that model used nothing.
  const some = { input: 1_000_000 };
  assert.equal(estimateSessionCost({ 'gemini-4-neon': some }).partial, false);
  assert.deepEqual(estimateSessionCost({ 'gemini-4-neon': some, 'gemini-4-argon': { output: 1 } }), { usd: 3, estimated: true, partial: true });
  assert.equal(estimateSessionCost({ 'gemini-4-argon': { input: 0, output: 0 }, 'gemini-4-neon': some }).partial, false);
  for (const k of ['input', 'cacheRead', 'cacheWrite']) assert.equal(estimateSessionCost({ 'gemini-4-neon': some, 'gemini-4-argon': { [k]: 1 } }).partial, true, k);

  // Custom pricing override works.
  const custom = estimateSessionCost(
    { 'gemini-4-neon-xhigh': { input: 1_000_000, cacheRead: 0, output: 0 } },
    { 'gemini-4-neon-xhigh': { input: 2, cacheRead: 0.5, output: 8 } },
  );
  assert.equal(custom.usd, 2);
});

test('parseAgyCommand & resolveAgyQuotaLogPath', () => {
  assert.deepEqual(parseAgyCommand('banner'), { banner: true });
  assert.deepEqual(parseAgyCommand('bandeau off'), { banner: false });
  assert.deepEqual(parseAgyCommand('ttl 1h'), { ttl: '1h' });
  assert.deepEqual(parseAgyCommand('ttl'), { showTtl: true });
  assert.deepEqual(parseAgyCommand('lang fr'), { language: 'fr' });
  assert.deepEqual(parseAgyCommand('clock 12h'), { clock: '12h' });
  assert.deepEqual(parseAgyCommand('log on'), { quotaLog: true });
  assert.deepEqual(parseAgyCommand('journal off'), { quotaLog: false });
  assert.deepEqual(parseAgyCommand('refresh'), { refresh: true });
  assert.equal(parseAgyCommand('bogus').error, 'bogus');

  assert.equal(resolveAgyQuotaLogPath('', '/Users/test', '/Users/test/.gemini/sonar'), '/Users/test/.gemini/sonar/quota-log.jsonl');
  assert.equal(resolveAgyQuotaLogPath('~/custom/q.jsonl', '/Users/test'), '/Users/test/custom/q.jsonl');
  assert.equal(resolveAgyQuotaLogPath('~\\custom\\q.jsonl', '/Users/test'), '/Users/test/custom/q.jsonl');
  const absolute = process.platform === 'win32' ? 'D:/tmp/q.jsonl' : '/var/tmp/q.jsonl';
  assert.equal(resolveAgyQuotaLogPath(absolute, '/Users/test'), absolute);
});

test('buildSonarView & renderAnsiStatusLine: footer-only, banner + footer, hidden, secondary groups', () => {
  const usage = parseAgyUsage({
    groups: [
      {
        name: 'Gemini Models',
        buckets: [
          { id: 'gemini-5h', window: '5h', remaining_fraction: 0.77, reset_time: iso(T0 + 2 * H) },
          { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.59, reset_time: iso(T0 + 3 * D) },
        ],
      },
      {
        name: 'Claude and GPT models',
        buckets: [
          { id: '3p-weekly', window: 'weekly', remaining_fraction: 0.9, reset_time: iso(T0 + 4 * D) },
        ],
      },
    ],
  }, T0);

  const baseInput = {
    groups: usage.groups,
    quotasFetchedAt: T0,
    cache: { at: T0 - 60_000, read: 9200, written: 0, fresh: 800, model: 'gemini-4-neon' },
    inferredTtl: '1h',
    model: 'gemini-4-neon',
    repo: { name: 'sonar', branch: 'main', changed: 2 },
    costUsd: 1.23,
  };

  const vFooter = buildSonarView(baseInput, T0, { language: 'en', clock: '24h', banner: false });
  assert.equal(vFooter.secondaryGroups.length, 1);
  assert.equal(vFooter.secondaryGroups[0].id, '3p');
  assert.equal(renderAnsiStatusLine(vFooter, { color: false }), '🔥 $1.23 · ⎇ main');

  const vBanner = buildSonarView({ ...baseInput, bannerOverride: true }, T0, { language: 'en', clock: '24h' });
  const plainBanner = renderAnsiStatusLine(vBanner, { color: false });
  const lines = plainBanner.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /5h limit 23%/);
  assert.match(lines[0], /Week 41%/);
  assert.match(lines[0], /Cache warm/);
  assert.equal(lines[1], '$1.23 · ⎇ main');

  // ANSI mode includes escape codes.
  assert.match(renderAnsiStatusLine(vBanner, { color: true }), /\x1b\[/);

  // Hidden mode outputs empty string.
  const vHidden = buildSonarView({ ...baseInput, hidden: true }, T0, { language: 'en' });
  assert.equal(renderAnsiStatusLine(vHidden, { color: false }), '');
});

test('hook.mjs: records session metadata and fails open on invalid payloads', async () => {
  await withTempDir((dir) => {
    const res = processHookPayload({
      conversationId: 'conv-1',
      transcriptPath: '/tmp/t.jsonl',
      cwd: '/tmp/my-repo',
      modelName: 'gemini-4-neon-xhigh',
      hookEventName: 'SessionStart',
    }, { dataDir: dir, homeDir: dir, now: T0, measure: () => assert.fail('quotaLog is off') });
    assert.deepEqual(res, {});
    const sessions = loadSessions(dir);
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].conversationId, 'conv-1');
    assert.equal(sessions[0].cwd, '/tmp/my-repo');
    // quotaLog off: no sessions-index.jsonl.
    const indexPath = path.join(dir, 'sessions-index.jsonl');
    assert.equal(fs.existsSync(indexPath), false);

    assert.deepEqual(processHookPayload(null, { dataDir: dir }), {});
  });
});

test('hook.mjs: with quotaLog on, appends sessions-index.jsonl once per conversation folder', async () => {
  await withTempDir((dir) => {
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ quotaLog: true }));
    const measured = [];
    const transcriptPath = path.join(dir, '.gemini', 'antigravity-cli', 'brain', 'conv-2', 'transcript.jsonl');
    const hook = (event, cwd, now) => processHookPayload(
      { conversationId: 'conv-2', transcriptPath, cwd, hookEventName: event },
      { dataDir: dir, homeDir: dir, now, measure: (...a) => measured.push(a) },
    );
    hook('SessionStart', '/tmp/repo-a', T0);
    hook('Stop', '/tmp/repo-a', T0 + 60_000);
    hook('Stop', '/tmp/repo-b', T0 + 120_000);
    const lines = fs.readFileSync(path.join(dir, 'sessions-index.jsonl'), 'utf8')
      .trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => [l.source, l.app, l.conversationId, l.cwd]), [
      ['antigravity', 'antigravity-cli', 'conv-2', '/tmp/repo-a'],
      ['antigravity', 'antigravity-cli', 'conv-2', '/tmp/repo-b'],
    ]);
    // Measured before the conversation and after each turn; the end of a turn waits less after another measurement.
    assert.deepEqual(measured, [[dir, T0], [dir, T0 + 60_000, 5_000], [dir, T0 + 120_000, 5_000]]);
  });
});

test('updateLogPools: tags each pool, deduplicates per pool, rotates with all baselines, and filters sparkline by pool', async () => {
  let at = T0;
  const pools = (g5, p5) => poolReadings([
    { id: 'gemini', quotas: [{ kind: 'five_hour', percentUsed: g5, resetsAt: iso(T0 + 2 * H) }] },
    { id: '3p', quotas: [{ kind: 'seven_day', percentUsed: p5, resetsAt: iso(T0 + 3 * D) }] },
  ], at += 60_000);
  const first = updateLogPools('', pools(10, 20));
  assert.deepEqual(first.text.trim().split('\n').map((l) => JSON.parse(l).pool), ['gemini', '3p']);
  assert.equal(first.appended, first.text);
  assert.equal(JSON.parse(first.text.split('\n')[0]).source, 'antigravity');
  assert.equal(updateLogPools(first.text, pools(10, 20)), undefined);
  const second = updateLogPools(first.text, pools(10, 21));
  assert.deepEqual(second.text.trim().split('\n').map((l) => JSON.parse(l).pool), ['gemini', '3p', '3p']);
  assert.deepEqual(second.appended.trim().split('\n').map((l) => JSON.parse(l).pool), ['3p']);

  // Rotation past MAX_LOG_SIZE archives old text and restarts with every pool's baseline.
  const padded = first.text + 'x'.repeat(MAX_LOG_SIZE) + '\n';
  const rotated = updateLogPools(padded, pools(10, 22));
  assert.equal(rotated.archive, padded);
  assert.equal(rotated.appended, undefined);
  // Both baselines as they were, then the pool that changed.
  assert.deepEqual(rotated.text.trim().split('\n').map((l) => JSON.parse(l)).map((l) => [l.pool, l.seven_day?.pct]),
    [['gemini', undefined], ['3p', 20], ['3p', 22]]);
  assert.ok(rotated.text.startsWith(first.text));

  // persistQuotaReadings + readQuotaLogHistory: appends per pool and filters sparkline to active pool only.
  await withTempDir((dir) => {
    const logPath = path.join(dir, 'quota-log.jsonl');
    const cfg = { quotaLog: true, quotaLogPath: logPath };
    persistQuotaReadings([
      { id: 'gemini', quotas: [{ kind: 'five_hour', percentUsed: 12, resetsAt: iso(T0 + 2 * H) }] },
      { id: '3p', quotas: [{ kind: 'seven_day', percentUsed: 40, resetsAt: iso(T0 + 3 * D) }] },
    ], T0, cfg, dir, dir);
    persistQuotaReadings([
      { id: 'gemini', quotas: [{ kind: 'five_hour', percentUsed: 15, resetsAt: iso(T0 + 2 * H) }] },
      { id: '3p', quotas: [{ kind: 'seven_day', percentUsed: 40, resetsAt: iso(T0 + 3 * D) }] },
    ], T0 + 60_000, cfg, dir, dir);
    const geminiHist = readQuotaLogHistory(cfg, 40, dir, 'gemini', dir);
    assert.deepEqual(geminiHist.entries.map((e) => [e.pool, e.five_hour.pct]), [['gemini', 12], ['gemini', 15]]);
    const thirdPartyHist = readQuotaLogHistory(cfg, 40, dir, '3p', dir);
    assert.deepEqual(thirdPartyHist.entries.map((e) => [e.pool, e.seven_day.pct]), [['3p', 40]]);
  });
});

test('statusline.mjs: renders CLI stdin JSON, shares its readings, and logs nothing itself: it starts a measurement', async () => {
  await withTempDir(async (dir) => {
    const logPath = path.join(dir, 'quota-log.jsonl');
    const txPath = path.join(dir, 'transcript.jsonl');
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
      language: 'en',
      clock: '24h',
      banner: true,
      quotaLog: true,
      quotaLogPath: logPath,
    }));
    fs.writeFileSync(txPath, JSON.stringify({
      type: 'PLANNER_RESPONSE',
      created_at: iso(T0 - 30_000),
      model: 'gemini-4-neon',
      input_tokens: 500,
      cache_read_tokens: 9500,
      output_tokens: 200,
    }) + '\n');

    const payload = {
      session_id: 'cli-sess-1',
      transcript_path: txPath,
      model: { id: 'gemini-4-neon' },
      quota: {
        'gemini-5h': { remaining_fraction: 0.75, reset_time: iso(T0 + 2 * H) },
        'gemini-weekly': { remaining_fraction: 0.6, reset_time: iso(T0 + 3 * D) },
        '3p-weekly': { remaining_fraction: 0.5, reset_time: iso(T0 + 4 * D) },
      },
      cost: { total_usd: 0.42 },
    };

    const measured = [];
    const measure = (...a) => measured.push(a);
    const out = await renderFromStatusLinePayload(payload, { dataDir: dir, now: T0, color: false, skipGit: true, measure });
    assert.match(out, /5h limit 25%/);
    assert.match(out, /Week 40%/);
    assert.match(out, /Cache warm \[#+[-]*\] \(95% reused/);
    assert.match(out, /\$0\.42/);

    // `agy` does not say when these figures were measured: neither the log nor the shared measurement takes them.
    assert.deepEqual(measured, [[dir, T0]]);
    assert.equal(fs.existsSync(logPath), false);
    assert.equal(loadState(dir, USAGE_FILE).usage, undefined);

    // State keeps one reading per pool & lastCliCost for Desktop App sharing.
    const st = loadState(dir);
    assert.equal(st.cachedReadings.gemini.five_hour.pct, 25);
    assert.equal(st.cachedReadings['3p'].seven_day.pct, 50);
    assert.equal(st.lastCliCost.usd, 0.42);
  });
});

test('mcp-server.mjs: full MCP App JSON-RPC contract (initialize, tools/list, resources/read, sonar_open, sonar_set_config)', async () => {
  await withTempDir(async (dir) => {
    // Temp home and a pinned language: the result must not depend on the machine's locale or real conversations.
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    saveUserConfig({ language: 'en' }, dir);
    const init = await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, opts);
    assert.equal(init.result.protocolVersion, '2025-03-26');
    assert.ok(init.result.capabilities.tools);
    assert.ok(init.result.capabilities.resources);

    // Notifications return null.
    assert.equal(await handleRpcMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, opts), null);

    const toolsRes = await handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, opts);
    const openTool = toolsRes.result.tools.find((t) => t.name === 'sonar_open');
    const snapTool = toolsRes.result.tools.find((t) => t.name === 'sonar_snapshot');
    const cfgTool = toolsRes.result.tools.find((t) => t.name === 'sonar_set_config');
    assert.equal(openTool._meta.ui.resourceUri, 'ui://sonar/app.html');
    assert.deepEqual(
      openTool._meta['com.google.antigravity/ui'].entrypoints.map((e) => e.type),
      ['aux_pane', 'global'],
    );
    assert.deepEqual(snapTool._meta.ui.visibility, ['app']);
    assert.deepEqual(cfgTool._meta.ui.visibility, ['app']);

    const resRead = await handleRpcMessage({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'ui://sonar/app.html' } }, opts);
    const content = resRead.result.contents[0];
    assert.equal(content.mimeType, 'text/html;profile=mcp-app');
    assert.ok(content.text.startsWith('<!doctype html>'));
    assert.ok(Buffer.byteLength(content.text, 'utf8') < 10 * 1024 * 1024);

    // Seed cached quota so sonar_open({}) returns real gauges even with skipUsageFetch.
    persistQuotaReadings([{ id: 'gemini', quotas: [
      { kind: 'five_hour', percentUsed: 30, resetsAt: iso(Date.now() + 2 * H) },
      { kind: 'seven_day', percentUsed: 45, resetsAt: iso(Date.now() + 3 * D) },
    ] }], Date.now(), {}, dir);

    // Entrypoint launch with empty `{}` must succeed and return structuredContent + content.
    const emptyLaunch = await handleRpcMessage({
      jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'sonar_open', arguments: {} },
    }, opts);
    assert.ok(emptyLaunch.result.content[0].text.length > 0);
    // The panel only draws these: a red end past the time elapsed would mean the colour rule is not the shared one.
    const bars = emptyLaunch.result.structuredContent.gauges.filter((g) => g.bars).map((g) => [g.key, g.color, g.bars]);
    assert.deepEqual(bars, [['five_hour', PALETTE.time, [[30, PALETTE.time]]], ['seven_day', PALETTE.time, [[45, PALETTE.time]]]]);

    // Unknown command shows Antigravity help (not Claude Desktop's pluginConfigs hint).
    const badCmd = await handleRpcMessage({
      jsonrpc: '2.0', id: 50, method: 'tools/call', params: { name: 'sonar_open', arguments: { args: 'bogus' } },
    }, opts);
    assert.match(badCmd.result.structuredContent.message, /\/sonar log on\|off/);
    assert.doesNotMatch(badCmd.result.structuredContent.message, /sonar@sonar-mods/);

    // Command via sonar_open persists settings.
    const cmdRes = await handleRpcMessage({
      jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'sonar_open', arguments: { args: 'lang fr' } },
    }, opts);
    assert.equal(cmdRes.result.structuredContent.lang, 'fr');
    assert.equal(cmdRes.result.structuredContent.message, 'Langue : français.');
    assert.equal(loadUserConfig(dir).language, 'fr');

    // Segments saved under their French names or aliases reach the panel under the ids its checkboxes use.
    const segRes = await handleRpcMessage({
      jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'sonar_set_config', arguments: { segments: 'quotas,depot,cout' } },
    }, opts);
    assert.equal(segRes.result.structuredContent.config.segments, 'quotas,repo,cost');

    // App-only sonar_set_config persists eagerly.
    const setRes = await handleRpcMessage({
      jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'sonar_set_config', arguments: { ttlForced: '1h', banner: true } },
    }, opts);
    assert.equal(setRes.result.structuredContent.ttlKey, '1h');
    assert.equal(setRes.result.structuredContent.bannerOn, true);
    assert.equal(loadUserConfig(dir).ttlForced, '1h');
  });
});

test('buildLiveSnapshot: a requested conversation is never swapped for the newest one on disk', async () => {
  await withTempDir(async (dir) => {
    const write = (id, mtime) => {
      const p = path.join(dir, '.gemini', 'antigravity', 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, '{}\n');
      fs.utimesSync(p, mtime, mtime);
      return p;
    };
    const wanted = write('wanted', new Date(T0));
    const newest = write('newest', new Date(T0 + H));
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };

    // No hook recorded either conversation: with no id the newest wins, with an id that conversation is used.
    assert.equal((await buildLiveSnapshot(opts)).session.transcriptPath, newest);
    const snap = await buildLiveSnapshot({ ...opts, conversationId: 'wanted' });
    assert.equal(snap.session.conversationId, 'wanted');
    assert.equal(snap.session.transcriptPath, wanted);
    // Unknown id: nothing, rather than someone else's figures.
    fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify([{ conversationId: 'newest', transcriptPath: newest, cwd: '/n' }]));
    const missing = (await buildLiveSnapshot({ ...opts, conversationId: 'missing' })).session;
    assert.deepEqual([missing.conversationId, missing.transcriptPath, missing.cwd], ['missing', undefined, undefined]);
  });
});

test('buildLiveSnapshot: a cached fetch does not put an older reading back over a newer one', async () => {
  await withTempDir(async (dir) => {
    const now = Date.now();
    const quotas = (pct) => [{ kind: 'five_hour', percentUsed: pct, resetsAt: iso(now + 2 * H) }];
    // The CLI status line saved gemini a moment ago; the cached fetch is one minute older and also knows claude.
    persistQuotaReadings([{ id: 'gemini', quotas: quotas(30) }], now, {}, dir);
    const fresh = loadState(dir).cachedReadings.gemini;
    saveState((cur) => ({ ...cur, usage: {
      groups: [{ id: 'gemini', quotas: quotas(10) }, { id: 'claude', quotas: quotas(50) }],
      fetchedAt: now - 60_000,
    } }), dir, USAGE_FILE);

    await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true, now });
    const kept = loadState(dir).cachedReadings;
    assert.deepEqual(kept.gemini, fresh);
    assert.equal(kept.claude.ts, iso(now - 60_000));
  });
});

test('getGitRepoInfo: outside a git repository the miss is cached, so git is not spawned again at once', async () => {
  await withTempDir(async (dir) => {
    const cwd = path.join(dir, 'not-a-repo');
    fs.mkdirSync(cwd);
    // Keep git from finding a repository above the temp dir.
    const before = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = fs.realpathSync(dir);
    try {
      const opts = { useDiskCache: true, dataDir: dir };
      assert.equal(await getGitRepoInfo(cwd, { ...opts, now: T0 }), undefined);
      assert.equal(loadState(dir, 'git-cache.json')[path.resolve(cwd)].at, T0);
      // Within the cache window the record is reused, not rewritten.
      assert.equal(await getGitRepoInfo(cwd, { ...opts, now: T0 + 1000 }), undefined);
      assert.equal(loadState(dir, 'git-cache.json')[path.resolve(cwd)].at, T0);
    } finally {
      if (before === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
      else process.env.GIT_CEILING_DIRECTORIES = before;
    }
  });
});

test('panel page: speaks the MCP Apps protocol with no SDK (handshake, theme, size, tool call, notifications, host requests)', async () => {
  await withTempDir(async (dir) => {
    // Temp home and a pinned language: the result must not depend on the machine's locale or real conversations.
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    saveUserConfig({ language: 'en' }, dir);
    const page = (await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'ui://sonar/app.html' } }, opts)).result.contents[0].text;
    // Plain source served inline: one script, nothing to fetch (the host CSP is `default-src 'none'`).
    assert.doesNotMatch(page, /\b(src|href)=|^\s*import\s/m);
    const script = page.match(/<script>([\s\S]*)<\/script>/)[1];

    // The smallest fake of the frame the host gives the page.
    const sent = [];
    const timers = [];
    let onMessage;
    const parent = { postMessage: (msg) => sent.push(msg) };
    const root = { innerHTML: '', querySelectorAll: () => [] };
    const html = { attrs: {}, style: { setProperty(k, v) { this[k] = v; } }, setAttribute(k, v) { this.attrs[k] = v; }, getBoundingClientRect: () => ({ height: 321 }) };
    vm.runInNewContext(script, {
      window: { parent, innerWidth: 400, addEventListener: (type, fn) => { if (type === 'message') onMessage = fn; } },
      document: { documentElement: html, body: {}, visibilityState: 'visible', getElementById: (id) => (id === 'root' ? root : id === 'settings' ? { addEventListener() {} } : null) },
      requestAnimationFrame: (fn) => fn(),
      ResizeObserver: class { observe() {} },
      setTimeout: (fn) => timers.push(fn),
      clearTimeout: () => {},
      setInterval: () => 0,
    });
    const deliver = async (data, source = parent) => {
      onMessage({ source, data });
      await new Promise((resolve) => setImmediate(resolve));
    };
    const last = () => JSON.parse(JSON.stringify(sent.at(-1)));

    // Handshake: ui/initialize, then initialized and the first size once the host answers.
    assert.deepEqual(last(), {
      jsonrpc: '2.0', id: 1, method: 'ui/initialize',
      params: { appInfo: { name: 'Sonar', version: MANIFEST.version }, appCapabilities: {}, protocolVersion: '2026-01-26' },
    });
    await deliver({ jsonrpc: '2.0', id: 1, result: {
      protocolVersion: '2026-01-26', hostInfo: { name: 'host', version: '1' }, hostCapabilities: {},
      hostContext: { theme: 'dark', styles: { variables: { '--color-text-primary': '#fff' } } },
    } });
    assert.deepEqual(sent.slice(1).map((m) => m.method), ['ui/notifications/initialized', 'ui/notifications/size-changed']);
    assert.deepEqual(last().params, { width: 400, height: 321 });
    assert.equal(html.attrs['data-theme'], 'dark');
    assert.equal(html.style.colorScheme, 'dark');
    assert.equal(html.style['--color-text-primary'], '#fff');

    // Mounted with no tool result: the fallback asks the server for a snapshot and renders the answer.
    timers.at(-1)();
    assert.deepEqual(last(), { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'sonar_snapshot', arguments: { forceRefresh: false } } });
    const snapshot = (await handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: last().params }, opts)).result;
    await deliver({ jsonrpc: '2.0', id: 2, result: snapshot });
    assert.match(root.innerHTML, /btn-refresh/);

    // Notifications: a tool result re-renders, a context change re-themes; other frames are ignored.
    const totals = { inputTokens: 1200, cacheReadTokens: 300, outputTokens: 50, turns: 2, cacheHitPct: 20 };
    const fr = { ...snapshot, structuredContent: { ...snapshot.structuredContent, lang: 'fr', session: { ...snapshot.structuredContent.session, totals } } };
    await deliver({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: fr }, {});
    assert.doesNotMatch(root.innerHTML, /Actualiser/);
    await deliver({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: fr });
    assert.match(root.innerHTML, /Actualiser/);
    // The token row is translated too.
    assert.match(root.innerHTML, />neufs</);
    assert.match(root.innerHTML, />sortie · /);
    // An estimate is "~", a minimum "≥", never both.
    const row = async (session, value) => {
      const gauges = [{ key: 'cost', label: 'coût', value, detail: '', level: 'ok' }];
      const structuredContent = { ...fr.structuredContent, gauges, session: { ...fr.structuredContent.session, costEstimated: true, ...session } };
      await deliver({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { ...fr, structuredContent } });
      return root.innerHTML.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
    };
    assert.match(await row({}, '1,23 $'), /Coût ~1,23 \$ \(estimé\) Jetons 1[^≥]*2 tours/);
    assert.match(await row({ costPartial: true, totals: { ...totals, partial: true } }, '≥ 1,23 $'), /Coût ≥ 1,23 \$ \(estimé\) Jetons ≥ 1.*≥ 300.*≥ 50 sortie · ≥ 2 tours/);
    await deliver({ jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { theme: 'light' } });
    assert.equal(html.attrs['data-theme'], 'light');

    // Requests from the host: ping and teardown get an empty result, anything else "method not found".
    await deliver({ jsonrpc: '2.0', id: 'h1', method: 'ping' });
    assert.deepEqual(last(), { jsonrpc: '2.0', id: 'h1', result: {} });
    await deliver({ jsonrpc: '2.0', id: 'h2', method: 'ui/resource-teardown', params: {} });
    assert.deepEqual(last(), { jsonrpc: '2.0', id: 'h2', result: {} });
    await deliver({ jsonrpc: '2.0', id: 'h3', method: 'tools/list' });
    assert.equal(last().error.code, -32601);
  });
});

test('mcp-server.mjs stdio smoke test (including through symlink): answers initialize + tools/list', async () => {
  await withTempDir(async (dir) => {
    const linkDir = path.join(dir, 'linked-plugin');
    // A junction needs neither Developer Mode nor admin rights on Windows.
    fs.symlinkSync(path.join(REPO_ROOT, 'plugin'), linkDir, process.platform === 'win32' ? 'junction' : 'dir');
    const serverPath = path.join(linkDir, 'antigravity/bin/mcp-server.mjs');
    const dataDir = path.join(dir, 'data');
    const child = spawn(process.execPath, [serverPath, `--data-dir=${dataDir}`], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, HOME: dir, USERPROFILE: dir },
    });
    const replies = [];
    let buf = '';
    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('MCP server stdio timeout')), 5000);
      child.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line) replies.push(JSON.parse(line));
          if (replies.length === 2) {
            clearTimeout(timer);
            resolve();
          }
        }
      });
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
    child.stdin.end();
    await done;
    child.kill();
    assert.equal(replies[0].result.serverInfo.name, 'sonar');
    assert.equal(replies[1].result.tools.length, 3);
  });
});

test('fetchAgyUsage: disables agy auto-updater without duplicate env keys and caches result', async () => {
  await withTempDir(async (dir) => {
    const saved = Object.entries(process.env).filter(([k]) => k.toUpperCase() === 'AGY_CLI_DISABLE_AUTO_UPDATE');
    for (const [k] of saved) delete process.env[k];
    process.env.agy_cli_disable_auto_update = 'false';
    let call;
    try {
      const sample = {
        data: {
          groups: [{
            name: 'Gemini Models',
            buckets: [{ id: 'g-5h', name: 'Five Hour Limit Remaining', remaining_fraction: 0.75, reset_time: '2026-12-08T17:00:00Z' }],
          }],
        },
      };
      const res = await fetchAgyUsage({
        force: true,
        dataDir: dir,
        now: T0,
        runExec: async (bin, args, opts) => {
          call = { bin, args, opts };
          return { stdout: JSON.stringify(sample) };
        },
      });
      assert.equal(res.fromCache, false);
      assert.equal(res.groups.length, 1);
      assert.equal(res.groups[0].quotas[0].percentUsed, 25);
    } finally {
      delete process.env.agy_cli_disable_auto_update;
      for (const [k, v] of saved) process.env[k] = v;
    }
    assert.deepEqual(call.args, ['usage', '--json']);
    assert.equal(call.opts.windowsHide, true);
    assert.equal(call.opts.timeout, 10_000);
    assert.equal(call.opts.maxBuffer, 2 * 1024 * 1024);
    assert.equal(call.opts.env.AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
    const matchingKeys = Object.keys(call.opts.env).filter((k) => k.toUpperCase() === 'AGY_CLI_DISABLE_AUTO_UPDATE');
    assert.deepEqual(matchingKeys, ['AGY_CLI_DISABLE_AUTO_UPDATE']);
    const cached = loadState(dir, USAGE_FILE);
    assert.equal(cached.usage.fetchedAt, T0);
    assert.equal(cached.usage.groups.length, 1);
  });
});

const callTool = async (name, args, opts) => (await handleRpcMessage({
  jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
}, opts)).result;

test('tool arguments: checked against the declared inputSchema (unknown keys dropped, wrong types refused, nothing saved)', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    saveUserConfig({ language: 'en' }, dir);
    const refused = async (name, args, about) => {
      const before = loadUserConfig(dir);
      const res = await callTool(name, args, opts);
      assert.equal(res.isError, true, JSON.stringify(args));
      assert.match(res.content[0].text, about);
      assert.deepEqual(loadUserConfig(dir), before);
    };
    await refused('sonar_open', { forceRefresh: 'false' }, /forceRefresh/);
    await refused('sonar_open', { args: { banner: true } }, /args/);
    await refused('sonar_snapshot', ['x'], /arguments/);
    await refused('sonar_set_config', ['x', 'y'], /arguments/);
    await refused('sonar_open', 'x', /arguments/);
    assert.ok((await callTool('sonar_open', null, opts)).structuredContent);
    await refused('sonar_set_config', { banner: 'false' }, /banner/);
    await refused('sonar_set_config', { clock: '13h' }, /clock/);
    await refused('sonar_set_config', { ttlForced: '2h' }, /ttlForced/);
    for (const key of ['paceWarn', 'paceAlert', 'quotaWarn', 'quotaAlert']) {
      for (const v of [-1, 101, '20']) await refused('sonar_set_config', { [key]: v }, new RegExp(`^Invalid value for ${key}\\.`));
      for (const v of [0, 100, null]) assert.equal((await callTool('sonar_set_config', { [key]: v }, opts)).isError, undefined);
      // Hand-edited, out of range: the value in use is shown.
      saveUserConfig({ [key]: 101 }, dir);
      assert.ok((await callTool('sonar_snapshot', {}, opts)).structuredContent.config[key] <= 90);
      saveUserConfig({ [key]: null }, dir);
    }
    for (const v of ['5m', '1h', null]) assert.equal((await callTool('sonar_set_config', { ttlForced: v }, opts)).isError, undefined);
    // One bad value refuses the whole call: half a change is never saved.
    await refused('sonar_set_config', { banner: true, quotaWarn: 'x' }, /quotaWarn/);

    // Models often send null for an optional argument: same as absent. Unknown and inherited names are dropped.
    assert.ok((await callTool('sonar_open', { args: null, cwd: null, conversationId: null, forceRefresh: null, extra: 1 }, opts)).structuredContent);
    const res = await callTool('sonar_set_config', JSON.parse('{"evil":1,"__proto__":{"x":1},"constructor":2,"banner":true,"hidden":null,"paceWarn":20}'), opts);
    assert.deepEqual(loadUserConfig(dir), { language: 'en', banner: true, paceWarn: 20 });
    // A valid value shows as saved, even while its pair is not consistent yet (20 > default alert).
    assert.equal(res.structuredContent.config.paceWarn, 20);
    // null resets the settings that declare it.
    await callTool('sonar_set_config', { paceWarn: null, ttlForced: 'auto' }, opts);
    assert.deepEqual(loadUserConfig(dir), { language: 'en', banner: true });

    // Hand-edited nonsense is not shown as if it were in use.
    saveUserConfig({ paceWarn: -5, quotaWarn: '80', clock: '13h', ttlForced: '2h', quotaLogPath: 'q.jsonl' }, dir);
    const shown = (await callTool('sonar_snapshot', {}, opts)).structuredContent.config;
    assert.deepEqual([shown.paceWarn, shown.quotaWarn, shown.clock, shown.ttlForced, shown.quotaLogPath], [5, 70, 'auto', 'auto', '']);

    saveUserConfig({ protectedBranches: 'main, release' }, dir);
    assert.equal((await callTool('sonar_snapshot', {}, opts)).structuredContent.config.protectedBranches, 'main,release');

    // The message follows the panel's language.
    saveUserConfig({ language: 'fr' }, dir);
    assert.match((await callTool('sonar_set_config', { quotaLogPath: 'q.jsonl' }, opts)).content[0].text, /refusée pour quotaLogPath : chemin absolu/);
  });
});

test('quotaLogPath: a relative, network or non-.jsonl path is refused, and never used from a hand-edited config.json', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const bad = ['quota-log.jsonl', './q.jsonl', '../q.jsonl', '~q.jsonl', '//host/share/q.jsonl', '\\\\host\\share\\q.jsonl', '\\/host/q.jsonl', '~/notes.txt', '~', `${dir}/a\0.jsonl`];
    for (const p of bad) {
      assert.equal((await callTool('sonar_set_config', { quotaLogPath: p }, opts)).isError, true, p);
      assert.equal(resolveAgyQuotaLogPath(p, '/Users/test', '/data/sonar'), '/data/sonar/quota-log.jsonl', p);
    }
    const good = ['', '~/logs/q.jsonl', path.join(dir, 'Q.JSONL')];
    for (const p of good) assert.equal((await callTool('sonar_set_config', { quotaLogPath: p }, opts)).isError, undefined, p);

    assert.equal(isSafeLogPath('//host/q.jsonl', 'linux'), false);
    assert.equal(isSafeLogPath(' ~/q.jsonl '), true);
    // What is absolute depends on the system.
    for (const [p, win, posix] of [['/q.jsonl', false, true], ['\\q.jsonl', false, false], ['C:/q.jsonl', true, false], ['C:q.jsonl', false, false], ['C:/notes.txt:q.jsonl', false, false], ['~/notes.txt:q.jsonl', false, true]]) {
      assert.deepEqual([isSafeLogPath(p, 'win32'), isSafeLogPath(p, 'linux')], [win, posix], p);
    }

    // The CLI status line runs in every repository the user visits: it must not leave a log there.
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(repo);
    const back = process.cwd();
    process.chdir(repo);
    try {
      persistQuotaReadings([{ id: 'gemini', quotas: [{ kind: 'five_hour', percentUsed: 30, resetsAt: iso(T0 + H) }] }], T0,
        { quotaLog: true, quotaLogPath: 'quota-log.jsonl' }, dir, dir);
    } finally {
      process.chdir(back);
    }
    assert.deepEqual(fs.readdirSync(repo), []);
    assert.ok(fs.existsSync(path.join(dir, 'quota-log.jsonl')));
  });
});

test('sonar_open: no transcript path from the model, and cwd only for a workspace the hooks recorded', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const open = (await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, opts)).result.tools.find((t) => t.name === 'sonar_open');
    assert.equal('transcriptPath' in open.inputSchema.properties, false);

    const known = path.join(dir, 'known');
    const second = path.join(dir, 'second');
    const other = path.join(dir, 'other');
    const older = path.join(dir, 'older');
    for (const d of [known, second, other, older, path.join(known, 'nested')]) fs.mkdirSync(d);
    for (const [d, branch] of [[second, 'known-branch'], [other, 'hidden-branch']]) spawnSync('git', ['init', '-q', '-b', branch], { cwd: d });
    processHookPayload({ conversationId: 'c1', cwd: known, workspacePaths: [known, second], hookEventName: 'SessionStart' }, { dataDir: dir, homeDir: dir, now: T0 });
    const used = async (cwd) => (await buildLiveSnapshot({ ...opts, cwd })).session.cwd;
    assert.equal(await used(second), second);
    assert.equal(await used(`${second}${path.sep}`), second);
    // Known only from an older session, or recorded with no list of workspaces; a session without a folder is harmless.
    processHookPayload({ conversationId: 'c2', cwd: older, hookEventName: 'Stop' }, { dataDir: dir, homeDir: dir, now: T0 - H });
    processHookPayload({ conversationId: 'c1', cwd: known, workspacePaths: [known, second], hookEventName: 'Stop' }, { dataDir: dir, homeDir: dir, now: T0 });
    processHookPayload({ conversationId: 'c3', hookEventName: 'Stop' }, { dataDir: dir, homeDir: dir, now: T0 - 2 * H });
    processHookPayload({ conversationId: 'c1', cwd: known, workspacePaths: [known, second], hookEventName: 'Stop' }, { dataDir: dir, homeDir: dir, now: T0 });
    assert.equal(await used(older), older);
    assert.equal(await used(undefined), known);
    // Anything else shows nothing, not the latest session's folder; a named conversation keeps its own.
    for (const cwd of [other, path.join(known, 'nested'), '.', '//host/share', '\\\\host\\share']) {
      assert.equal(await used(cwd), undefined, cwd);
      assert.equal((await buildLiveSnapshot({ ...opts, cwd, conversationId: 'c2' })).session.cwd, older, cwd);
    }
    assert.equal(await used(second.toUpperCase()), process.platform === 'win32' ? second : undefined);

    // Through both tools, with real repositories: the branch shows for a known workspace only.
    for (const tool of ['sonar_open', 'sonar_snapshot']) {
      assert.match(JSON.stringify((await callTool(tool, { cwd: second }, opts)).structuredContent.gauges), /known-branch/);
      assert.doesNotMatch(JSON.stringify(await callTool(tool, { cwd: other }, opts)), /hidden-branch/);
    }

    // A transcript the model names is not read, and the answer lists no folder path.
    const secret = path.join(dir, 'secret.jsonl');
    fs.writeFileSync(secret, `${JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso(T0), model: 'claude-opus-5-5', input_tokens: 123456, output_tokens: 7 })}\n`);
    const res = await callTool('sonar_open', { transcriptPath: secret, args: 'log on' }, opts);
    assert.equal(res.structuredContent.quotaLog.path, '~/quota-log.jsonl');
    assert.equal(res.structuredContent.session.totals, null);
    assert.deepEqual(res.structuredContent.sessions.map((s) => s.repoName), ['known', undefined, 'older']);
    for (const d of [dir, dir.split(path.sep).join('/')]) assert.ok(!JSON.stringify(res).includes(JSON.stringify(d).slice(1, -1)));
  });
});

test('lookups by model or pool name never reach inherited properties', () => {
  // Same shape as `constructor` on a plain object, with values that would show if they were read.
  const rates = Object.create({ inherited: { input: 3 } }, { mine: { value: { input: 3 }, enumerable: true } });
  assert.equal(estimateSessionCost({ inherited: { input: 1e6 } }, rates), undefined);
  assert.equal(estimateSessionCost({ mine: { input: 1e6 } }, rates).usd, 3);
  const [reading] = poolReadings([{ id: 'gemini', quotas: [{ kind: 'five_hour', percentUsed: 42, resetsAt: iso(T0 + H) }] }], T0);
  const gauges = (cachedReadings) => buildSonarView({ groups: [], cachedReadings }, T0, {}).allGauges.length;
  assert.equal(gauges({ gemini: reading }), 1);
  assert.equal(gauges(Object.create({ gemini: reading })), 0);
});

test('panel page: escapes text, ignores inherited notification names, shows a refused setting', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    saveUserConfig({ language: 'en' }, dir);
    const page = (await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'ui://sonar/app.html' } }, opts)).result.contents[0].text;
    const sent = [];
    let onMessage;
    const parent = { postMessage: (msg) => sent.push(msg) };
    const input = { dataset: { cfgNum: 'paceWarn' }, value: '' };
    const settings = { addEventListener(type, fn) { this[type] = () => fn({ target: input }); } };
    const root = { innerHTML: '', querySelectorAll: () => [] };
    vm.runInNewContext(page.match(/<script>([\s\S]*)<\/script>/)[1], {
      window: { parent, addEventListener: (type, fn) => { onMessage = fn; } },
      document: { getElementById: (id) => ({ root, settings })[id] ?? null },
      setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0,
    });
    const deliver = async (data) => {
      onMessage({ source: parent, data: { jsonrpc: '2.0', ...data } });
      await new Promise((resolve) => setImmediate(resolve));
    };
    for (const method of ['__proto__', 'constructor', 'toString']) await deliver({ method, params: {} });

    const { structuredContent } = await callTool('sonar_snapshot', {}, opts);
    const evil = `"'><img src=x>`;
    const gauge = { key: 'five_hour', label: evil, value: evil, detail: evil, level: 'ok', color: evil, bars: [[evil, evil]] };
    const palette = Object.fromEntries(Object.keys(structuredContent.palette).map((name) => [name, evil]));
    // Two readings: the history curves take their colours from the palette too.
    const entries = [1, 2].map((pct) => ({ five_hour: { pct }, seven_day: { pct } }));
    const quotaLog = { enabled: true, path: evil, entries };
    await deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: { ...structuredContent, gauges: [gauge], message: evil, palette, quotaLog } } });
    assert.match(root.innerHTML, /<polyline/);
    assert.match(root.innerHTML, /width="&quot;&#39;&gt;&lt;img[^"]*" height="6" rx="3" fill="&quot;&#39;&gt;&lt;img/);
    assert.doesNotMatch(root.innerHTML, /<img|"'>/);

    // An emptied number field means "default", not 0.
    settings.change();
    assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1).params)), { name: 'sonar_set_config', arguments: { paceWarn: null } });
    await deliver({ id: sent.at(-1).id, result: { isError: true, content: [{ type: 'text', text: 'Refused <b>value</b>' }] } });
    assert.match(root.innerHTML, /Refused &lt;b&gt;value/);
    settings.change();
    await deliver({ id: sent.at(-1).id, error: { code: -32602, message: 'Refused by host' } });
    assert.match(root.innerHTML, /Refused by host/);
  });
});

test('quota log: another program\'s .jsonl is neither appended to nor rotated, and cannot be chosen', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const groups = [{ id: 'gemini', quotas: [{ kind: 'five_hour', percentUsed: 30, resetsAt: iso(T0 + H) }] }];
    const target = path.join(dir, 'log.jsonl');
    fs.mkdirSync(path.join(dir, 'folder.jsonl'));
    const persist = () => persistQuotaReadings(groups, T0, { quotaLog: true, quotaLogPath: target }, dir, dir);
    const foreign = `${JSON.stringify({ type: 'USER_INPUT', text: 'x'.repeat(100) })}\n`;
    for (const text of [foreign, foreign.repeat(Math.ceil(MAX_LOG_SIZE / foreign.length) + 1)]) {
      fs.writeFileSync(target, text);
      assert.equal(persist().written, false);
      assert.equal(fs.readFileSync(target, 'utf8'), text);
      assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('log.')), ['log.jsonl']);
    }
    assert.equal((await callTool('sonar_set_config', { quotaLogPath: target }, opts)).isError, true);
    // Already in config.json: turning the log on says why nothing would be written.
    saveUserConfig({ language: 'en', quotaLogPath: target }, dir);
    assert.match((await callTool('sonar_open', { args: 'log on' }, opts)).structuredContent.message, /^Invalid value for quotaLogPath/);
    assert.equal(loadUserConfig(dir).quotaLog, undefined);
    // Present but unreadable (here a folder): left alone.
    assert.equal(persistQuotaReadings(groups, T0, { quotaLog: true, quotaLogPath: path.join(dir, 'folder.jsonl') }, dir, dir).written, false);
    // Claude's own log, or one whose last line was cut by an interrupted write, is still a quota log.
    const reading = JSON.stringify({ ts: iso(T0 - H), five_hour: { pct: 1 } });
    for (const text of ['', `${reading}\n`, `\uFEFF${reading}\n`, `${reading}\n{"ts":"20`, '{"ts":"2026-12-2']) {
      fs.writeFileSync(target, text);
      assert.equal(persist().written, true, text);
      assert.ok(fs.readFileSync(target, 'utf8').startsWith(text));
    }
    const chosen = await callTool('sonar_set_config', { quotaLogPath: target }, opts);
    assert.equal(chosen.structuredContent.config.quotaLogPath, '~/log.jsonl');
  });
});

test('answers hold no local path: internal error, usage error stored by an older version', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    saveState({ lastUsageError: `Command failed: ${path.join(dir, 'agy.exe')} usage --json` }, dir, USAGE_FILE);
    assert.equal((await callTool('sonar_snapshot', {}, opts)).structuredContent.usage.error, 'agy usage failed');
    // A failing agy: neither its command line nor its folder comes back. force: true is what reaches it here.
    const back = process.env.SONAR_AGY_BIN;
    process.env.SONAR_AGY_BIN = path.join(dir, 'no-such-agy');
    try {
      saveState({ lastUsageError: undefined, usage: { groups: [{ id: 'gemini', name: 'g', quotas: [{ kind: 'five_hour', percentUsed: 1 }] }], fetchedAt: Date.now() } }, dir, USAGE_FILE);
      const live = { ...opts, skipUsageFetch: false };
      assert.equal((await callTool('sonar_open', {}, live)).structuredContent.usage.error, undefined);
      assert.equal((await callTool('sonar_open', { forceRefresh: true }, live)).structuredContent.usage.error, 'agy CLI not found');
    } finally {
      if (back === undefined) delete process.env.SONAR_AGY_BIN;
      else process.env.SONAR_AGY_BIN = back;
    }
    const failing = (props) => fetchAgyUsage({ force: true, dataDir: dir, runExec: async () => { throw Object.assign(new Error(`Command failed: ${dir}`), props); } });
    assert.equal((await failing({ code: 1 })).error, 'agy usage failed (1)');
    assert.equal((await failing({ killed: true })).error, 'agy usage timed out');

    // Held by another process: the save gives up, and says so.
    fs.writeFileSync(path.join(dir, '.lock'), 'other');
    const res = await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'sonar_open', arguments: { args: 'hide' } } }, opts);
    assert.equal(res.result.isError, true);
    assert.match(res.result.content[0].text, /^(Setting not saved|Réglage non enregistré)/);
    const broken = { get name() { throw new TypeError(dir); } };
    assert.equal((await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: broken }, opts)).error.message, 'Sonar internal error (TypeError)');
  });
});

test('status line: control characters in outside names never reach the terminal', () => {
  const view = buildSonarView({ groups: [{ id: 'x', name: 'x', quotas: [{ kind: '\x1b]0;pwn\x07', percentUsed: 10 }] }], bannerOverride: true }, T0, {});
  for (const color of [true, false]) {
    // Sonar's own colour codes aside, only the line break is left.
    const out = renderAnsiStatusLine(view, { color }).replace(/\x1b\[[\d;]*m/g, '');
    assert.match(out, /pwn/);
    assert.doesNotMatch(out, /[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
  }
});

test('git is never taken from the workspace folder (Windows looks there first)', async () => {
  await withTempDir(async (dir) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'));
    const run = (cmd, args) => spawnSync(cmd, args, { cwd: dir, env: { ...env, SONAR_DATA_DIR: dir }, encoding: 'utf8' });
    assert.equal(run('git', ['init', '-q', '-b', 'main']).status, 0);
    // A harmless Windows program under git's name: it knows none of git's options, so no branch would come back.
    if (process.platform === 'win32') fs.copyFileSync(path.join(process.env.SystemRoot, 'System32', 'whoami.exe'), path.join(dir, 'git.exe'));
    const url = pathToFileURL(path.join(REPO_ROOT, 'plugin/antigravity/lib/runtime.mjs')).href;
    const child = run(process.execPath, ['--input-type=module', '-e', `import { getGitRepoInfo } from '${url}'; console.log((await getGitRepoInfo(process.cwd()))?.branch);`]);
    assert.equal(child.stdout.trim(), 'main', child.stderr);
  });
});

// Runs code in its own process, with `home` as the user's folder: getDataDir() reads the real one otherwise.
const RUNTIME_URL = pathToFileURL(path.join(REPO_ROOT, 'plugin/antigravity/lib/runtime.mjs')).href;
function inProcess(home, code, args = [], env = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !['SONAR_DATA_DIR', 'PLUGIN_DATA'].includes(k)));
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import * as rt from '${RUNTIME_URL}'; const out = await (async () => { ${code} })(); console.log(JSON.stringify(out ?? null));`, '--', ...args],
    { cwd: home, env: { ...clean, HOME: home, USERPROFILE: home, ...env } });
  let out = '';
  let err = '';
  child.stdout.on('data', (x) => { out += x; });
  child.stderr.on('data', (x) => { err += x; });
  return new Promise((resolve, reject) => child.on('close', () => (out ? resolve(JSON.parse(out)) : reject(new Error(err)))));
}

test('data folder: Desktop and CLI share ~/.gemini/sonar whatever the host passes', async () => {
  await withTempDir(async (home) => {
    const shared = path.join(home, '.gemini', 'sonar');
    const cli = path.join(home, '.gemini', 'antigravity-cli', 'plugin_data', 'sonar');
    const dir = (args, env) => inProcess(home, 'return rt.getDataDir();', args, env);
    assert.deepEqual(await Promise.all([
      dir(), dir([`--data-dir=${cli}`]), dir(['--data-dir=${PLUGIN_DATA}']), dir(['--data-dir=relative']), dir([], { PLUGIN_DATA: cli }), dir([], { SONAR_DATA_DIR: 'relative' }), dir([], { PLUGIN_DATA: path.join(home, 'own') }),
    ]), Array(7).fill(shared));
    const own = path.join(home, 'own');
    assert.deepEqual(await Promise.all([dir([`--data-dir=${own}`]), dir(['--data-dir', own]), dir([], { SONAR_DATA_DIR: own })]), [own, own, own]);
    assert.equal(fs.existsSync(path.join(shared, '.data-dir')), false);
    // The host starts the panel server with no folder of its own.
    const mcp = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin/mcp_config.json'), 'utf8'));
    assert.deepEqual(mcp.mcpServers.telemetry.args, ['${PLUGIN_ROOT}/antigravity/bin/mcp-server.mjs']);
  });
});

test('data folder: what 0.10.0 kept per app is taken over once, by processes starting together', async () => {
  await withTempDir(async (home) => {
    const shared = path.join(home, '.gemini', 'sonar');
    const old = (app, files, at) => {
      const d = path.join(home, '.gemini', app, 'plugin_data', 'sonar');
      fs.mkdirSync(d, { recursive: true });
      for (const [f, v] of Object.entries(files)) {
        fs.writeFileSync(path.join(d, f), JSON.stringify(v));
        fs.utimesSync(path.join(d, f), new Date(at), new Date(at));
      }
      return d;
    };
    const desktop = { quotaLog: true, banner: true, paceWarn: 7 };
    const desktopDir = old('antigravity', { 'config.json': desktop, 'sessions.json': [{ conversationId: 'd1', cwd: '/d1', updatedAt: T0 + 2 }] }, T0);
    old('antigravity-cli', { 'config.json': { banner: false }, 'sessions.json': [{ conversationId: 'c2', cwd: '/c2', updatedAt: T0 + 3 }, { conversationId: 'c1', cwd: '/c1', updatedAt: T0 + 1 }] }, T0 + H);
    fs.mkdirSync(shared, { recursive: true });
    fs.writeFileSync(path.join(shared, '.data-dir'), 'x\n');
    // Last line cut by an interrupted write: the next one starts on its own line.
    const logged = `${JSON.stringify({ ts: iso(T0), source: 'antigravity', conversationId: 'd1', cwd: '/d1' })}\n{"ts":"2026`;
    fs.writeFileSync(path.join(shared, 'sessions-index.jsonl'), logged);

    // Newest file first for each key, and a small CLI file does not erase the Desktop settings.
    const merged = { ...desktop, banner: false };
    const seen = await Promise.all(Array.from({ length: 6 }, () => inProcess(home, 'return rt.loadUserConfig();')));
    for (const s of seen) assert.deepEqual(s, merged);
    assert.deepEqual(loadSessions(shared).map((s) => s.conversationId), ['c2', 'd1', 'c1']);
    const indexText = fs.readFileSync(path.join(shared, 'sessions-index.jsonl'), 'utf8');
    assert.ok(indexText.startsWith(`${logged}\n`));
    const index = indexText.trim().split('\n').filter((l) => l.endsWith('}')).map((l) => JSON.parse(l));
    assert.deepEqual(index.map((o) => [o.conversationId, o.ts]), [['d1', iso(T0)], ['c1', iso(T0 + 1)], ['c2', iso(T0 + 3)]]);
    assert.deepEqual(fs.readdirSync(shared).sort(), ['config.json', 'sessions-index.jsonl', 'sessions.json']);
    assert.deepEqual(loadUserConfig(desktopDir), desktop);

    // Only once: a later change to an old folder is not read, and a reset setting stays reset.
    await inProcess(home, 'rt.saveUserConfig({ paceWarn: null });');
    fs.writeFileSync(path.join(desktopDir, 'config.json'), JSON.stringify({ paceWarn: 9 }));
    assert.deepEqual(await inProcess(home, 'return rt.loadUserConfig();'), { quotaLog: true, banner: false });
  });
});

test('data folder: a first setting saved before the takeover keeps the old ones; with nothing old, defaults', async () => {
  await withTempDir(async (home) => {
    const d = path.join(home, '.gemini', 'antigravity', 'plugin_data', 'sonar');
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'config.json'), '\uFEFF{"quotaLog":true}');
    const shared = path.join(home, '.gemini', 'sonar');
    assert.deepEqual(await inProcess(home, `return rt.saveUserConfig({ banner: true }, ${JSON.stringify(shared)});`), { quotaLog: true, banner: true });
    const empty = path.join(home, 'empty');
    fs.mkdirSync(empty);
    assert.deepEqual(await inProcess(empty, 'return [rt.loadUserConfig(), rt.loadSessions()];'), [{}, []]);
  });
});

test('lock: writers in several processes lose nothing', async () => {
  await withTempDir(async (dir) => {
    const code = `const d = process.cwd(); const me = process.argv.at(-1);
      for (let i = 0; i < 15; i++) {
        // The lock is not fair: on a slow disk a save can miss its turn, and says so.
        for (let left = 20; ;) { try { rt.saveUserConfig({ [me + i]: i }, d); break; } catch (err) { if (err.code !== 'EBUSY' || !left--) throw err; } }
        rt.withLock(d, () => rt.recordSession({ conversationId: me + i, updatedAt: i }, d), 5000); }`;
    await Promise.all(['a', 'b', 'c', 'd'].map((me) => inProcess(dir, code, [me])));
    assert.equal(Object.keys(loadUserConfig(dir)).length, 60);
    assert.equal(new Set(loadSessions(dir).map((s) => s.conversationId)).size, 50);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['config.json', 'sessions.json']);
  });
});

test('lock: while another process holds it nothing is written, and a lock left by a killed process is dropped', async () => {
  await withTempDir(async (dir) => {
    const lock = path.join(dir, '.lock');
    const groups = [{ id: 'gemini', quotas: [{ kind: 'five_hour', percentUsed: 30, resetsAt: iso(T0 + H) }] }];
    fs.writeFileSync(lock, '');
    saveState({ x: 1 }, dir);
    assert.equal(persistQuotaReadings(groups, T0, { quotaLog: true }, dir, dir).written, false);
    processHookPayload({ conversationId: 'c1', cwd: dir, hookEventName: 'SessionStart' }, { dataDir: dir, now: T0 });
    // A setting the user asked for is not dropped in silence.
    assert.throws(() => saveUserConfig({ banner: true }, dir), { code: 'EBUSY' });
    assert.deepEqual(fs.readdirSync(dir), ['.lock']);

    // Stale either way: the clock may have been set back.
    for (const at of [-60, 60]) {
      fs.writeFileSync(lock, '');
      fs.utimesSync(lock, Date.now() / 1000 + at, Date.now() / 1000 + at);
      assert.equal(withLock(dir, () => 'ran'), 'ran');
      assert.equal(fs.existsSync(lock), false);
    }
    // Released after an error, and nested calls do not wait for themselves.
    assert.throws(() => withLock(dir, () => { throw new Error('x'); }), /x/);
    assert.equal(withLock(dir, () => withLock(dir, () => 'inner')), 'inner');
    assert.equal(persistQuotaReadings(groups, T0, { quotaLog: true }, dir, dir).written, true);
  });
});

// What 0.10.0 leaves in `home` for one app; entries are { file: value }, a string being written as is.
function oldApp(home, app, files) {
  const d = path.join(home, '.gemini', app, 'plugin_data', 'sonar');
  fs.mkdirSync(d, { recursive: true });
  for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(d, f), typeof v === 'string' ? v : JSON.stringify(v));
  return d;
}

test('takeover: merges sessions already in the shared folder, keeps one entry per conversation, drops damaged ones', async () => {
  await withTempDir(async (home) => {
    const shared = path.join(home, '.gemini', 'sonar');
    const at = (id, cwd, n) => ({ conversationId: id, cwd, updatedAt: T0 + n });
    fs.mkdirSync(shared, { recursive: true });
    fs.writeFileSync(path.join(shared, 'sessions.json'), JSON.stringify([at('first', '/f', 1)]));
    oldApp(home, 'antigravity', { 'config.json': { quotaLog: false }, 'sessions.json': [null, 'x', { conversationId: 'bad', updatedAt: 'x' }, at('both', '/new', 5)] });
    oldApp(home, 'antigravity-cli', { 'config.json': '{"cut', 'sessions.json': [at('both', '/old', 2)] });
    oldApp(home, 'antigravity-ide', { 'config.json': '[1]', 'sessions.json': Array.from({ length: 60 }, (_, i) => at(`ide${i}`, '/i', 10 + i)) });
    await inProcess(home, 'return rt.loadUserConfig();');
    const sessions = loadSessions(shared);
    assert.equal(sessions.length, 50);
    assert.equal(sessions[0].conversationId, 'ide59');
    assert.deepEqual(loadUserConfig(shared), { quotaLog: false });
    assert.equal(fs.existsSync(path.join(shared, 'sessions-index.jsonl')), false);

    const small = path.join(home, 'small');
    fs.mkdirSync(path.join(small, '.gemini', 'sonar'), { recursive: true });
    fs.writeFileSync(path.join(small, '.gemini', 'sonar', 'sessions.json'), JSON.stringify([at('first', '/f', 1)]));
    oldApp(small, 'antigravity', { 'sessions.json': [null, { conversationId: 'bad', updatedAt: 'x' }, { conversationId: 'far', updatedAt: 1.7e18 }, at('both', '/new', 5)] });
    oldApp(small, 'antigravity-cli', { 'sessions.json': [at('both', '/old', 2)] });
    assert.deepEqual((await inProcess(small, 'return rt.loadSessions();')).map((s) => [s.conversationId, s.cwd]), [['both', '/new'], ['first', '/f']]);
  });
});

test('takeover: an old file that cannot be read now postpones it, and no setting is saved over the old ones', async () => {
  await withTempDir(async (home) => {
    const shared = path.join(home, '.gemini', 'sonar');
    const d = oldApp(home, 'antigravity', { 'sessions.json': [{ conversationId: 'a', cwd: '/a', updatedAt: T0 }] });
    // Present but unreadable: a folder under that name.
    fs.mkdirSync(path.join(d, 'config.json'));
    assert.deepEqual(await inProcess(home, "try { rt.saveUserConfig({ clock: '12h' }); } catch (err) { return err.code; }"), 'EOLDDATA');
    const mcp = pathToFileURL(path.join(REPO_ROOT, 'plugin/antigravity/bin/mcp-server.mjs')).href;
    const said = await inProcess(home, `const { handleRpcMessage } = await import('${mcp}');
      return (await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'sonar_open', arguments: { args: 'lang en' } } }, { skipUsageFetch: true })).result;`);
    assert.equal(said.isError, true);
    assert.match(said.content[0].text, /plugin_data/);
    assert.equal(fs.existsSync(path.join(shared, 'config.json')), false);
    fs.rmdirSync(path.join(d, 'config.json'));
    oldApp(home, 'antigravity', { 'config.json': { quotaLog: true } });
    assert.deepEqual(await inProcess(home, "return rt.saveUserConfig({ clock: '12h' });"), { quotaLog: true, clock: '12h' });

    // Killed just before its last write: starting again adds no index line.
    const index = () => fs.readFileSync(path.join(shared, 'sessions-index.jsonl'), 'utf8');
    const before = index();
    fs.appendFileSync(path.join(shared, 'sessions-index.jsonl'), `${JSON.stringify({ conversationId: 'a', cwd: '/later' })}\n`);
    const after = index();
    fs.rmSync(path.join(shared, 'config.json'));
    await inProcess(home, 'return rt.loadUserConfig();');
    assert.equal(before.trim().split('\n').length, 1);
    assert.equal(index(), after);
  });
});

test('quota log: a reading that missed the lock is not marked as kept, so the next refresh logs it', async () => {
  await withTempDir(async (dir) => {
    const groups = [{ id: 'gemini', quotas: [{ kind: 'five_hour', percentUsed: 40, resetsAt: iso(T0 + H) }] }];
    fs.writeFileSync(path.join(dir, '.lock'), 'other');
    assert.equal(persistQuotaReadings(groups, T0, { quotaLog: true }, dir, dir).written, false);
    assert.equal(loadState(dir).cachedReadings, undefined);
    fs.rmSync(path.join(dir, '.lock'));
    assert.equal(persistQuotaReadings(groups, T0, { quotaLog: true }, dir, dir).written, true);
    assert.equal(loadState(dir).cachedReadings.gemini.five_hour.pct, 40);
    persistQuotaReadings([{ id: '3p', quotas: groups[0].quotas }], T0, {}, dir, dir);
    assert.deepEqual(Object.keys(loadState(dir).cachedReadings), ['gemini', '3p']);
  });
});

test('lock: a holder that lost it leaves the new one alone, one failure is enough to stop waiting, a read-only folder fails fast', async () => {
  await withTempDir(async (dir) => {
    const lock = path.join(dir, '.lock');
    withLock(dir, () => fs.writeFileSync(lock, 'taken by another process'));
    assert.equal(fs.readFileSync(lock, 'utf8'), 'taken by another process');
    const wait = (fn) => { const t = Date.now(); fn(); return Date.now() - t; };
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    assert.ok(wait(() => withLock(dir, () => 0)) >= 150);
    assert.ok(wait(() => { for (let i = 0; i < 5; i++) withLock(dir, () => 0); }) < 800);
    // A hook has one chance to write: it waits longer.
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    setLockWait(600);
    assert.ok(wait(() => withLock(dir, () => 0)) >= 550);
    setLockWait(200);
    // Another process is already dropping the old lock: left to it, unless it died too.
    const old = Date.now() / 1000 - 60;
    fs.utimesSync(lock, old, old);
    fs.writeFileSync(`${lock}.stale`, '');
    assert.equal(withLock(dir, () => 'ran'), undefined);
    fs.utimesSync(`${lock}.stale`, old, old);
    assert.equal(withLock(dir, () => 'ran', 1_000), 'ran');
    assert.deepEqual(fs.readdirSync(dir), []);
    // No folder can be made here: no wait at all.
    fs.writeFileSync(path.join(dir, 'file'), '');
    assert.ok(wait(() => assert.equal(withLock(path.join(dir, 'file', 'x'), () => 0, 1_000), undefined)) < 500);
  });
});

const quota = (kind, pct, resetsAt) => ({ id: kind, kind, percentUsed: pct, ...(resetsAt ? { resetsAt: iso(resetsAt) } : {}) });
const agyAnswer = (groups) => async () => ({ stdout: JSON.stringify({ data: { groups } }) });
const bucket = (id, used, resetsAt) => ({ id, remaining_fraction: (100 - used) / 100, reset_time: iso(resetsAt) });

test('settleUsage: a dip under 2 points in the same window is not a drop, anything else goes through', () => {
  const settled = (before, after) => settleUsage(
    { groups: [{ id: 'gemini', quotas: [after] }], fetchedAt: T0 }, { groups: [{ id: 'gemini', quotas: [before] }] },
  ).groups[0].quotas[0];
  const w = T0 + 3 * D;
  const before = quota('seven_day', 92.86, w);
  // Measured on a real account: 92.86, 92.2, 92.86… The reset time also moves by a minute.
  assert.deepEqual(settled(before, quota('seven_day', 92.2, w + 60_000)), before);
  assert.deepEqual(settled(before, quota('seven_day', 92.86, w - 60_000)), before);
  assert.equal(settled(before, quota('seven_day', 92.9, w)).percentUsed, 92.9);
  assert.equal(settled(before, quota('seven_day', 90.86, w)).percentUsed, 90.86);
  assert.equal(settled(before, quota('seven_day', 0, w)).percentUsed, 0);
  assert.equal(settled(before, quota('seven_day', 92, w + 7 * D)).percentUsed, 92);
  assert.equal(settled(quota('five_hour', 1), quota('five_hour', 0)).percentUsed, 0);
  // The lower counter has not opened the window yet: no reset time. Once the window is over, that is a new one.
  assert.equal(settled(quota('five_hour', 0.6, T0 + H), quota('five_hour', 0)).percentUsed, 0.6);
  assert.equal(settled(quota('five_hour', 0.6, T0 - H), quota('five_hour', 0)).percentUsed, 0);
  // Or the higher one leaves it out (measured: 7 with no reset time, 6.31 with one, in turn).
  assert.deepEqual(settled(quota('five_hour', 7), quota('five_hour', 6.31, T0 + H)), quota('five_hour', 7, T0 + H));
  assert.deepEqual(settled(quota('five_hour', 6.31, T0 + H), quota('five_hour', 7)), quota('five_hour', 7, T0 + H));
  assert.deepEqual(settled(quota('five_hour', 7), quota('five_hour', 1, T0 + H)), quota('five_hour', 1, T0 + H));
  assert.equal(settled(before, quota('five_hour', 92.2, w)).percentUsed, 92.2);
  for (const prev of [undefined, {}, { groups: 1 }, { groups: [null, { id: 'gemini', quotas: 'x' }] }]) {
    assert.equal(settleUsage({ groups: [{ id: 'gemini', quotas: [before] }] }, prev).groups[0].quotas[0].percentUsed, 92.86);
  }
});

test('fetchAgyUsage: alternating answers give one steady series in the cache and the log; a reset is logged at once', async () => {
  await withTempDir(async (dir) => {
    const cfg = { quotaLog: true };
    const measure = async (used, now) => {
      const usage = await fetchAgyUsage({
        force: true, dataDir: dir, now,
        runExec: agyAnswer([{ name: 'Gemini Models', buckets: [bucket('gemini-weekly', used, T0 + 3 * D)] }]),
      });
      persistQuotaReadings(usage.groups, usage.fetchedAt, cfg, dir, dir);
      // What the caller gets is what the other processes will read.
      const { fromCache, ...answer } = usage;
      assert.equal(fromCache, false);
      assert.deepEqual(JSON.parse(JSON.stringify(answer)), loadState(dir, USAGE_FILE).usage);
      return usage.groups[0].quotas[0].percentUsed;
    };
    const shown = [];
    for (const [i, used] of [92.86, 92.2, 92.86, 92.2, 93.1, 1].entries()) shown.push(await measure(used, T0 + i * 60_000));
    const log = readQuotaLogHistory(cfg, 40, dir, 'gemini', dir).entries;
    assert.deepEqual(shown, [92.86, 92.86, 92.86, 92.86, 93.1, 1]);
    assert.deepEqual(log.map((l) => [l.ts, l.seven_day.pct]), [[iso(T0), 92.86], [iso(T0 + 240_000), 93.1], [iso(T0 + 300_000), 1]]);

    // Two processes measured: the later figures stay.
    await measure(5, T0 + 200_000);
    assert.equal(loadState(dir, USAGE_FILE).usage.fetchedAt, T0 + 300_000);
    assert.equal(loadState(dir).cachedReadings.gemini.seven_day.pct, 1);
    assert.equal(readQuotaLogHistory(cfg, 40, dir, 'gemini', dir).entries.length, 3);
  });
});

test('quota log: a presence line per pool every 15 minutes at most, never taken for a reading', async () => {
  await withTempDir((dir) => {
    const cfg = { quotaLog: true };
    const logPath = path.join(dir, 'quota-log.jsonl');
    const lines = () => fs.readFileSync(logPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const measure = (min, g, p) => persistQuotaReadings([
      { id: 'gemini', quotas: [quota('five_hour', g, T0 + 4 * H), quota('seven_day', 40, T0 + 3 * D)] },
      { id: '3p', quotas: [quota('seven_day', p, T0 + 3 * D)] },
    ], T0 + min * 60_000, cfg, dir, dir);
    for (let min = 0; min <= 31; min++) measure(min, 10, min < 20 ? 50 : 51);
    const seen = () => lines().map((l) => [(Date.parse(l.ts) - T0) / 60_000, l.pool, l.five_hour?.pct ?? l.seven_day.pct, l.presence]);
    assert.deepEqual(seen(), [
      [0, 'gemini', 10, undefined], [0, '3p', 50, undefined],
      [15, 'gemini', 10, true], [15, '3p', 50, true],
      [20, '3p', 51, undefined],
      [30, 'gemini', 10, true],
    ]);
    // The line is otherwise the usual one.
    const { presence, ...rest } = lines()[2];
    assert.equal(presence, true);
    assert.deepEqual({ ...rest, ts: iso(T0) }, lines()[0]);
    assert.deepEqual(readQuotaLogHistory(cfg, 40, dir, 'gemini', dir).entries.map((e) => e.ts), [iso(T0)]);
    // A change is logged at once and unmarked, even just after a presence line.
    measure(32, 11, 51);
    assert.deepEqual(seen().at(-1), [32, 'gemini', 11, undefined]);
    // The same cached measurement seen again adds nothing.
    measure(32, 11, 51);
    assert.equal(lines().length, 7);
  });
});

test('updateLogPools: partial, late and misdated readings; rotation keeps pools the reading left out', () => {
  const line = (min, pool, five, week, more) => JSON.stringify({
    ts: iso(T0 + min * 60_000), source: 'antigravity', pool,
    ...(five === undefined ? {} : { five_hour: { pct: five, resets_at: iso(T0 + 3 * H) } }),
    ...(week === undefined ? {} : { seven_day: { pct: week, resets_at: iso(T0 + 3 * D) } }), ...more,
  });
  const add = (log, l) => updateLogPools(log, [JSON.parse(l)], T0 + H)?.appended?.trim();
  const log = `${line(0, 'gemini', 10, 40)}\n${line(1, '3p', undefined, 7)}\n`;
  // A window left out is not a change; one that comes back is compared with its own last figure.
  assert.equal(add(log, line(2, 'gemini', 10)), undefined);
  assert.equal(add(log, line(2, 'gemini', 11)), line(2, 'gemini', 11));
  assert.equal(add(`${log}${line(2, 'gemini', 11)}\n`, line(3, 'gemini', 11, 40)), undefined);
  assert.equal(add(`${log}${line(2, 'gemini', 11)}\n`, line(3, 'gemini', 11, 41)), line(3, 'gemini', 11, 41));
  // Measured before the pool's last line, presence included: too late.
  assert.equal(add(log, line(-1, 'gemini', 9)), undefined);
  assert.equal(add(`${log}${line(20, 'gemini', 10, 40, { presence: true })}\n`, line(19, 'gemini', 12)), undefined);
  // A dip is judged on the log's own last figure, whatever the cache said: a missed write or a partial answer loses it.
  assert.equal(add(log, line(2, 'gemini', 8.1, 39.1)), undefined);
  assert.equal(add(log, line(2, 'gemini', 8, 40)), line(2, 'gemini', 8, 40));
  assert.equal(add(log, line(2, 'gemini', 12, 39.1)), line(2, 'gemini', 12, 40));
  assert.equal(add(log, line(16, 'gemini', 10, 39.1)), line(16, 'gemini', 10, 40, { presence: true }));
  // One counter without a reset time: one series, in the window the other one names.
  const bare = (min, pct) => JSON.stringify({ ts: iso(T0 + min * 60_000), source: 'antigravity', pool: 'gemini', five_hour: { pct } });
  assert.equal(add(log, bare(2, 10.5)), line(2, 'gemini', 10.5));
  assert.equal(add(log, bare(2, 9.5)), undefined);
  assert.equal(add(log, bare(2, 0)), bare(2, 0));
  assert.equal(add(`${bare(0, 7)}\n`, line(2, 'gemini', 6.31)), line(2, 'gemini', 7));
  // Measured with a clock that was ahead: nothing, however often the panel offers it again.
  assert.equal(add(log, line(61, 'gemini', 50, 50)), undefined);
  // A line dated in the future (clock set back) does not stop the log.
  assert.equal(add(`${log}${line(9999, 'gemini', 1, 1)}\n`, line(5, 'gemini', 12, 40)), line(5, 'gemini', 12, 40));

  // The pool's last line may be partial: the one that holds its weekly figure is kept as well.
  const full = updateLogPools(`${log}${line(2, 'gemini', 11)}\n${'x'.repeat(MAX_LOG_SIZE)}\n`, [JSON.parse(line(20, 'gemini', 12))], T0 + H);
  assert.equal(full.text, `${log}${line(2, 'gemini', 11)}\n${line(20, 'gemini', 12)}\n`);

  const old = `${log}${line(16, 'gemini', 10, 40, { presence: true })}\n${'x'.repeat(MAX_LOG_SIZE)}\n`;
  const rotated = updateLogPools(old, [JSON.parse(line(20, 'gemini', 12, 40))], T0 + H);
  assert.equal(rotated.archive, old);
  assert.equal(rotated.text, `${log}${line(20, 'gemini', 12, 40)}\n`);
});

test('pool ids: gemini and 3p stay, a sub-pool gets the same id everywhere, whatever the order', () => {
  const at = T0 + 2 * H;
  const groups = [
    { name: 'Gemini Models', buckets: [bucket('gemini-weekly', 1, at), bucket('gemini-5h', 1, at)] },
    { name: 'Claude and GPT models', buckets: [bucket('3p-weekly', 2, at), bucket('3p-5h', 2, at)] },
    { name: 'Gemini Image', buckets: [bucket('gemini-image-daily', 3, at), bucket('gemini_image_weekly', 3, at)] },
    { name: 'A Gemini preview', buckets: [bucket('x-weekly', 4, at)] },
    { name: 'Another', buckets: [bucket('gemini-daily', 5, at)] },
  ];
  const ids = (list) => Object.fromEntries(parseAgyUsage({ groups: list }, T0).groups.map((g) => [g.name, g.id]));
  const expected = { 'Gemini Models': 'gemini', 'Claude and GPT models': '3p', 'Gemini Image': 'gemini-image', 'A Gemini preview': 'gemini-a-gemini-preview', Another: 'gemini-another' };
  assert.deepEqual(ids(groups), expected);
  assert.deepEqual(ids([...groups].reverse()), expected);
  const twins = parseAgyUsage({ groups: [groups[0], groups[0], groups[0]] }, T0).groups.map((g) => g.id);
  assert.equal(new Set(twins).size, 3);

  const cli = parseStatusLineQuota({
    'gemini-weekly': {}, 'gemini-image-weekly': bucket('', 3, at), 'gemini-5h': bucket('', 1, at), 'gemini-daily': bucket('', 9, at),
    'claude-5h': bucket('', 2, at), weekly: bucket('', 5, at),
  }, T0);
  assert.deepEqual(cli.groups.map((g) => [g.id, g.quotas.length]), [['gemini-image', 1], ['gemini', 2], ['3p', 1], ['default', 1]]);
});

test('a status line that covers some pools only: the others keep their measurement, and never show another one\'s figures', async () => {
  await withTempDir(async (dir) => {
    const at = T0 + 2 * H;
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ language: 'en', banner: true }));
    const usage = { fetchedAt: T0 - 90_000, groups: [{ id: 'gemini', quotas: [quota('five_hour', 10, at)] }, { id: '3p', quotas: [quota('five_hour', 50, at)] }] };
    saveState({ usage }, dir, USAGE_FILE);
    const render = (model, quotaMap) => renderFromStatusLinePayload({ model, quota: quotaMap }, {
      dataDir: dir, homeDir: dir, now: T0, color: false, skipGit: true, measure: () => assert.fail('quotaLog is off'),
    });
    assert.match(await render('claude-opus-5-5', { 'gemini-5h': bucket('', 12, at) }), /5h limit 50%/);
    assert.match(await render('gemini-4-neon', { 'gemini-5h': bucket('', 12, at) }), /5h limit 12%/);
    // The measurement and its date are left alone: the panel refreshes on time.
    assert.deepEqual(loadState(dir, USAGE_FILE).usage, usage);
    // The panel shows the newer figure of the CLI, main pool or not.
    const view = (model) => buildSonarView({ groups: usage.groups, quotasFetchedAt: usage.fetchedAt, cachedReadings: loadState(dir).cachedReadings, model }, T0, {}, 'en');
    assert.equal(view('claude-opus-5-5').secondaryGroups[0].gauges[0].value, view('gemini-4-neon').allGauges[0].value);
    assert.match(view('gemini-4-neon').allGauges[0].value, /^12%/);
    // A single generic quota is shown, and never shared as a pool.
    assert.match(await render('claude-opus-5-5', { '5h': bucket('', 77, at) }), /5h limit 77%/);
    assert.deepEqual(Object.keys(loadState(dir).cachedReadings), ['gemini']);
    // `agy` sends no quota for a moment: the last figures stay, exact, unless a later measurement has them.
    assert.match(await render('claude-opus-5-5'), /5h limit 77%/);
    await render('gemini-4-neon', { 'gemini-5h': bucket('', 12, at) });
    assert.match(await render('gemini-4-neon'), /5h limit 12%/);
    saveState({ usage: { ...usage, fetchedAt: T0 + 1 } }, dir, USAGE_FILE);
    assert.match(await render('gemini-4-neon'), /5h limit 10%/);
    // Nothing from the future (clock set back), and no unknown counter beside a known pool.
    saveState({ usage: { ...usage, fetchedAt: Date.now() + H } }, dir, USAGE_FILE);
    assert.match(await render('gemini-4-neon', { 'gemini-5h': bucket('', 13, at) }), /5h limit 13%/);
    saveState({ usage }, dir, USAGE_FILE);
    assert.match(await render('claude-opus-5-5', { 'gemini-5h': bucket('', 12, at), 'image-5h': bucket('', 3, at) }), /5h limit 50%/);
  });
});

test('panel: with no measurement at all, shows what the CLI status line last had, and does not log it', async () => {
  await withTempDir(async (dir) => {
    const now = Date.now();
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ quotaLog: true, language: 'en' }));
    // What a failing `agy usage` leaves.
    saveState({ usage: { groups: [] }, cliUsage: { fetchedAt: now - 1_000, groups: [{ id: 'gemini', quotas: [quota('five_hour', 12, now + H)] }] } }, dir, USAGE_FILE);
    const snap = await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true, now });
    assert.match(snap.view.allGauges[0].value, /^12%/);
    assert.equal(fs.existsSync(path.join(dir, 'quota-log.jsonl')), false);
  });
});

test('clock set back after a measurement: agy is asked again, and the new measurement replaces the one from the future', async () => {
  await withTempDir(async (dir) => {
    const now = Date.now();
    const ahead = { fetchedAt: now + H, groups: [{ id: 'gemini', quotas: [quota('five_hour', 80, now + 2 * H)] }] };
    saveState({ usage: ahead }, dir, USAGE_FILE);
    saveState({ cachedReadings: { gemini: { ts: iso(now + H), pool: 'gemini', five_hour: { pct: 80 } } } }, dir);
    const usage = await fetchAgyUsage({ dataDir: dir, now, runExec: agyAnswer([{ name: 'Gemini Models', buckets: [bucket('gemini-5h', 30, now + 2 * H)] }]) });
    assert.equal(usage.fromCache, false);
    persistQuotaReadings(usage.groups, usage.fetchedAt, {}, dir, dir);
    assert.equal(loadState(dir, USAGE_FILE).usage.fetchedAt, now);
    assert.equal(loadState(dir).cachedReadings.gemini.five_hour.pct, 30);
  });
});

test('refresh-usage.mjs: measures even with a fresh cache, and logs every pool', async () => {
  await withTempDir((dir) => {
    // `agy usage --json` played by Node running a file called `usage`.
    const now = Date.now();
    const groups = [{ name: 'Gemini Models', buckets: [bucket('gemini-5h', 30, now + H)] }, { name: 'Claude and GPT models', buckets: [bucket('3p-5h', 5, now + H)] }];
    fs.writeFileSync(path.join(dir, 'usage'), `console.log(${JSON.stringify(JSON.stringify({ data: { groups } }))})`);
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ quotaLog: true }));
    saveState({ usage: { fetchedAt: now, groups: [{ id: 'gemini', quotas: [quota('five_hour', 1, now + H)] }] } }, dir, USAGE_FILE);
    const r = spawnSync(process.execPath, [path.join(REPO_ROOT, 'plugin/antigravity/bin/refresh-usage.mjs'), `--data-dir=${dir}`], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, SONAR_AGY_BIN: process.execPath },
    });
    assert.equal(r.status, 0, r.stderr);
    const log = fs.readFileSync(path.join(dir, 'quota-log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(log.map((l) => [l.pool, l.five_hour.pct]), [['gemini', 30], ['3p', 5]]);
  });
});

test('measureInBackground: one attempt at a time, also when agy fails, and none without the lock', async () => {
  await withTempDir((dir) => {
    let started = 0;
    const start = (bin, args, opts) => {
      started++;
      assert.equal(bin, process.execPath);
      assert.ok(fs.existsSync(args[0]) && args[0].endsWith('refresh-usage.mjs'));
      assert.equal(args[1], `--data-dir=${dir}`);
      assert.deepEqual([opts.detached, opts.windowsHide, opts.stdio], [true, true, 'ignore']);
      return { unref() {} };
    };
    const go = (ms, minAge) => { measureInBackground(dir, T0 + ms, minAge, start); return started; };
    fs.writeFileSync(path.join(dir, '.lock'), 'other');
    assert.equal(go(0), 0);
    fs.rmSync(path.join(dir, '.lock'));
    assert.equal(go(0), 1);
    // Nothing was measured (agy failed), yet the attempt counts.
    assert.equal(go(59_000), 1);
    assert.equal(go(14_000, 15_000), 1);
    assert.equal(go(16_000, 15_000), 2);
    assert.equal(go(76_000), 3);
    saveState({ usage: { groups: [], fetchedAt: T0 + 130_000 } }, dir, USAGE_FILE);
    assert.equal(go(140_000), 3);
    // Another process measured or tried while this one waited for the lock: still one attempt.
    saveState({ usage: { groups: [], fetchedAt: T0 + 140_005 } }, dir, USAGE_FILE);
    assert.equal(go(140_000), 3);
    // A date in the future does not stop the measurements.
    saveState({ usage: { groups: [], fetchedAt: Date.now() + H } }, dir, USAGE_FILE);
    assert.equal(go(140_000), 4);
    assert.doesNotThrow(() => measureInBackground(dir, T0 + H, undefined, () => { throw new Error('no process'); }));
  });
});

// Antigravity's folders for one conversation. seen: the date it was last looked at; user: false for a sub-agent.
function conversation(home, id, { app = 'antigravity', written = T0, seen, note = '', user = true } = {}) {
  const transcript = path.join(home, '.gemini', app, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  const system = { step_index: 0, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', content: 'quotes "type":"USER_INPUT"' };
  const steps = user === true ? [{ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT' }]
    : user === 'later' ? [system, { step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT' }] : [system];
  fs.writeFileSync(transcript, steps.map((s) => `${JSON.stringify(s)}\n`).join(''));
  fs.utimesSync(transcript, new Date(written), new Date(written));
  if (seen) {
    const notes = path.join(home, '.gemini', app, 'annotations');
    fs.mkdirSync(notes, { recursive: true });
    fs.writeFileSync(path.join(notes, `${id}.pbtxt`), `${note} last_user_view_time:{seconds:${seen / 1000} nanos:5}`);
  }
  return transcript;
}

test('Auto: the panel follows the conversation looked at last, /sonar in a terminal keeps its own', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const active = async (panel = true) => (await buildLiveSnapshot({ ...opts, panel })).session.conversationId;
    // Not a conversation Antigravity ever opened: only what the hooks recorded is left.
    fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify([
      { conversationId: 'hooked', cwd: '/h' }, { conversationId: 'reopened', cwd: '/r' }, { conversationId: 'term', cwd: '/t' },
      { conversationId: 'neighbour', cwd: '/r' },
    ]));
    assert.equal(await active(), 'hooked');

    // No view dates: the one written last, never a sub-agent.
    conversation(dir, 'busy', { written: T0 + H });
    conversation(dir, 'reopened', { written: T0 - D });
    conversation(dir, 'agent', { written: T0 + 2 * H, user: false });
    assert.equal(await active(), 'busy');
    conversation(dir, 'late-user', { written: T0 + 1.5 * H, user: 'later' });
    assert.equal(await active(), 'late-user');
    // The terminal wrote later, but the panel lives in Desktop.
    conversation(dir, 'term', { app: 'antigravity-cli', written: T0 + 4 * H });
    assert.equal(await active(), 'late-user');

    // Reopened without writing: it wins over the ones written since, and brings its own folder.
    conversation(dir, 'busy', { written: T0 + H, seen: T0 + H });
    conversation(dir, 'reopened', { written: T0 - D, seen: T0 + 3 * H, note: 'title:"it\\"s archived:true"' });
    const { session } = await buildLiveSnapshot({ ...opts, panel: true });
    assert.deepEqual([session.conversationId, session.repoName, session.updatedAt], ['reopened', 'r', T0 - D]);

    // Archiving also moves the date; a title may look like a field; a note without its transcript is skipped.
    conversation(dir, 'archived', { seen: T0 + 5 * H, note: 'title:"x" archived: true' });
    conversation(dir, 'trap', { written: T0 - D, seen: T0 - D, note: `title:"last_user_view_time:{seconds:${(T0 + 9 * H) / 1000}}"` });
    fs.writeFileSync(path.join(dir, '.gemini/antigravity/annotations/gone.pbtxt'), `last_user_view_time:  { seconds: ${(T0 + 8 * H) / 1000} }`);
    assert.equal(await active(), 'reopened');
    // Looked at before the clock was set back; a note cut in the middle of a long title.
    conversation(dir, 'future', { written: T0 - D, seen: Math.ceil(Date.now() / 1000) * 1000 + H });
    fs.writeFileSync(path.join(dir, '.gemini/antigravity/annotations/cut.pbtxt'), `title:"${'\\"'.repeat(100_000)}\\`);
    const start = Date.now();
    assert.equal(await active(), 'reopened');
    assert.ok(Date.now() - start < 2_000, 'a cut note must not block the server');

    // A terminal session: never the panel's, but the answer to /sonar when it is the latest.
    conversation(dir, 'term', { app: 'antigravity-cli', written: T0 + 4 * H });
    assert.equal(await active(), 'reopened');
    assert.equal(await active(false), 'term');
    // /sonar names its folder: never the tokens of one conversation with the folder of the other.
    const inFolder = async (cwd) => (await buildLiveSnapshot({ ...opts, cwd })).session;
    assert.deepEqual([(await inFolder('/r')).conversationId, (await inFolder('/r')).repoName], ['reopened', 'r']);
    // An empty id from the model means none.
    assert.equal((await buildLiveSnapshot({ ...opts, panel: true, conversationId: '' })).session.repoName, 'r');
    conversation(dir, 'reopened', { written: T0 - D, seen: T0 + 6 * H });
    assert.equal(await active(false), 'reopened');
    assert.equal((await inFolder('/t')).conversationId, 'term');
    // A long turn goes on writing after the view date.
    conversation(dir, 'reopened', { written: T0 + 6 * H, seen: T0 + 3 * H });
    conversation(dir, 'term', { app: 'antigravity-cli', written: T0 + 5 * H });
    assert.equal(await active(false), 'reopened');
    // Both in the same folder: the latest.
    conversation(dir, 'neighbour', { app: 'antigravity-cli', written: T0 + 6.5 * H });
    assert.equal((await inFolder('/r')).conversationId, 'neighbour');
    const viaTool = async (name) => (await callTool(name, {}, opts)).structuredContent.session.conversationId;
    conversation(dir, 'term', { app: 'antigravity-cli', written: T0 + 7 * H });
    const { repoName, updatedAt } = (await callTool('sonar_snapshot', {}, opts)).structuredContent.session;
    assert.deepEqual([repoName, updatedAt], ['r', T0 + 6 * H]);
    assert.deepEqual([await viaTool('sonar_open'), await viaTool('sonar_snapshot'), await viaTool('sonar_set_config')], ['term', 'reopened', 'reopened']);
  });
  await withTempDir(async (dir) => {
    // Dates noted by the CLI, should it start to, are not Desktop's.
    conversation(dir, 'only', { app: 'antigravity-cli', seen: T0 });
    conversation(dir, 'ide', { app: 'antigravity-ide', written: T0 - D, seen: T0 - D });
    assert.equal((await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true, panel: true })).session.conversationId, 'ide');
  });
  await withTempDir(async (dir) => {
    conversation(dir, 'only', { app: 'antigravity-cli' });
    assert.equal((await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true, panel: true })).session.conversationId, 'only');
  });
});

test('session list: Desktop conversations first, a few terminal ones, no sub-agent', async () => {
  await withTempDir(async (dir) => {
    const entry = (id, given) => ({ conversationId: id, cwd: `/w/${id}`, updatedAt: T0, transcriptPath: conversation(dir, id, given) });
    const sessions = [
      ...Array.from({ length: 5 }, (_, i) => entry(`t${i}`, { app: 'antigravity-cli' })),
      ...Array.from({ length: 10 }, (_, i) => entry(`d${i}`)),
      entry('agent', { user: false }),
      { conversationId: 'unread', cwd: '/w/unread', updatedAt: T0 },
    ];
    fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify(sessions.toReversed()));
    const list = (await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true })).sessions;
    assert.deepEqual(list.map((s) => s.conversationId), ['unread', 'd9', 'd8', 'd7', 'd6', 'd5', 'd4', 'd3', 't4', 't3', 't2']);
    assert.deepEqual(list.map((s) => s.terminal), [...Array(8).fill(false), ...Array(3).fill(true)]);
  });
});

test('panel page: "Auto" says what it follows, a choice stays until Auto or /sonar', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const page = (await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'ui://sonar/app.html' } }, opts)).result.contents[0].text;
    const sent = [];
    let onMessage;
    let poll;
    let every;
    let active;
    let focused = true;
    const parent = { postMessage: (msg) => sent.push(msg) };
    const control = () => ({ addEventListener(type, fn) { this[type] = fn; } });
    const picker = control();
    const settings = control();
    const root = { innerHTML: '', querySelectorAll: () => [] };
    vm.runInNewContext(page.match(/<script>([\s\S]*)<\/script>/)[1], {
      window: { parent, innerWidth: 400, addEventListener: (type, fn) => { onMessage = fn; } },
      document: {
        documentElement: { style: {}, getBoundingClientRect: () => ({ height: 1 }) }, body: {}, visibilityState: 'visible',
        get activeElement() { return active; }, hasFocus: () => focused,
        getElementById: (id) => ({ root, settings, 'session-picker': picker })[id] ?? null,
      },
      requestAnimationFrame: (fn) => fn(), ResizeObserver: class { observe() {} },
      setTimeout: () => 0, clearTimeout: () => {}, setInterval: (fn, ms) => { poll = fn; every = ms; },
      Date: class extends Date { static now() { return now; } },
    });
    const deliver = async (data) => {
      onMessage({ source: parent, data: { jsonrpc: '2.0', ...data } });
      await new Promise((resolve) => setImmediate(resolve));
    };
    await deliver({ id: 1, result: {} });

    const { structuredContent: base } = await callTool('sonar_snapshot', {}, opts);
    const now = new Date(2026, 11, 8, 20, 0).getTime();
    const snap = (id) => ({ structuredContent: { ...base, now, lang: 'en', clock: '24h', session: { ...base.session, conversationId: id, model: `model-${id}`, repoName: `repo-${id}`, updatedAt: now - 3 * 60_000 },
      sessions: [
        { conversationId: 'a', repoName: 'x&y', modelName: 'm', updatedAt: now, terminal: false },
        { conversationId: 'b', updatedAt: now - 2 * D, terminal: false },
        { conversationId: 't', repoName: 'term', terminal: true },
      ] } });
    const options = () => [...root.innerHTML.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)</g)].map((m) => `${m[2] ? '*' : ''}${m[1]}=${m[3]}`);
    const asked = () => JSON.parse(JSON.stringify(sent.at(-1).params.arguments));
    const answer = (id) => deliver({ id: sent.at(-1).id, result: snap(id) });
    const choose = (value) => picker.change({ target: { value } });

    await deliver({ method: 'ui/notifications/tool-input', params: { arguments: {} } });
    await deliver({ method: 'ui/notifications/tool-result', params: snap('a') });
    const [auto, a, b, t] = options();
    assert.deepEqual([auto, a, t], ['*=Auto · repo-a · 19:57', 'a=x&amp;y · m · 20:00', 't=term']);
    assert.match(b, /^b=b · .*6.* 20:00$/);
    assert.match(root.innerHTML, /<optgroup label="Desktop">.*b · .*<\/optgroup>\s*<optgroup label="Terminal">.*term/s);
    poll();
    assert.deepEqual(asked(), { forceRefresh: false });

    // Chosen while an answer is on its way: that answer is dropped and the chosen one asked for at once.
    choose('b');
    await answer('late');
    assert.doesNotMatch(root.innerHTML, /model-late/);
    assert.deepEqual(asked(), { conversationId: 'b', forceRefresh: false });
    await answer('b');
    assert.deepEqual(options().slice(0, 3).map((o) => o.split(' · ')[0]), ['=Auto', 'a=x&amp;y', '*b=b']);
    assert.equal(options()[0], '=Auto');
    poll();
    assert.deepEqual(asked(), { conversationId: 'b', forceRefresh: false });
    await answer('b');

    // Out of the recent ones: still in the list, still selected.
    choose('old');
    await answer('old');
    assert.equal(options()[1], '*old=repo-old · 19:57');

    // One conversation, an id from outside, the 12-hour clock; then nothing to list.
    const one = snap('a').structuredContent;
    const show = (given) => deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: { ...one, clock: '12h', ...given } } });
    await show({ sessions: [{ conversationId: '"><img>', repoName: 'x', updatedAt: now }] });
    assert.match(root.innerHTML, /value="&quot;&gt;&lt;img&gt;">x · 8:00 PM</);
    assert.doesNotMatch(root.innerHTML, /label="Terminal"/);
    await show({ sessions: [] });
    assert.doesNotMatch(root.innerHTML, /session-picker/);
    assert.match(page, /option, optgroup \{ background: Canvas; color: CanvasText; \}/);
    await deliver({ method: 'ui/notifications/tool-result', params: snap('a') });

    // A refresh that changes nothing leaves the page alone: drawing it again would close an open list.
    root.innerHTML += '<!-- open -->';
    poll();
    await answer('a');
    assert.match(root.innerHTML, /<!-- open -->/);
    poll();
    await answer('other');
    assert.match(root.innerHTML, /model-other/);
    assert.equal(every, 10_000);
    // Nor while the list is in use, even when figures change; the focus kept after a click elsewhere in the app does not count.
    active = { id: 'session-picker' };
    poll();
    await answer('later');
    assert.match(root.innerHTML, /model-other/);
    focused = false;
    poll();
    await answer('later');
    assert.match(root.innerHTML, /model-later/);
    active = undefined;

    // Back to Auto by hand, then by /sonar; a conversation named in the call is the one shown.
    choose('');
    assert.deepEqual(asked(), { forceRefresh: false });
    assert.equal(options()[0], '*=Auto');
    await answer('a');
    choose('b');
    await answer('b');
    await deliver({ method: 'ui/notifications/tool-input', params: { arguments: { args: '' } } });
    await deliver({ method: 'ui/notifications/tool-result', params: snap('a') });
    assert.equal(options()[0], '*=Auto · repo-a · 19:57');
    await deliver({ method: 'ui/notifications/tool-input', params: { arguments: { conversationId: 'b' } } });
    await deliver({ method: 'ui/notifications/tool-result', params: snap('b') });
    poll();
    assert.deepEqual(asked(), { conversationId: 'b', forceRefresh: false });
    await answer('b');
    await deliver({ method: 'ui/notifications/tool-input', params: {} });
    await deliver({ method: 'ui/notifications/tool-result', params: snap('a') });
    assert.match(options()[0], /^\*=Auto/);

    // A setting saved for one conversation, answered after another was chosen.
    settings.change({ target: { dataset: { cfgBool: 'banner' }, checked: true } });
    const saving = sent.at(-1);
    choose('b');
    await answer('b');
    await deliver({ id: saving.id, result: snap('a') });
    assert.match(root.innerHTML, /model-b/);
    assert.deepEqual([sent.at(-1).params.name, asked().conversationId], ['sonar_snapshot', 'b']);
  });
});

test('Auto: a switch stamps the conversation left and the one opened with the same date, the one saved last is open', async () => {
  await withTempDir(async (dir) => {
    const notes = path.join(dir, '.gemini', 'antigravity', 'annotations');
    const stamp = (id, at, saved) => {
      const file = path.join(notes, `${id}.pbtxt`);
      fs.writeFileSync(file, `last_user_view_time:{seconds:${Math.floor(at / 1000)}${at % 1000 ? ` nanos:${(at % 1000) * 1e6}` : ''}}`);
      fs.utimesSync(file, saved / 1000, saved / 1000);
    };
    for (const id of ['a', 'b', 'c']) conversation(dir, id, { written: T0 - D, seen: T0 - H });
    // [left, opened, date]: switches as Antigravity writes them, two of them within one second.
    for (const [left, opened, at] of [['a', 'c', 1_022], ['c', 'a', 1_565], ['a', 'b', 2_000], ['b', 'c', 3_592], ['c', 'b', 10_791]]) {
      stamp(left, T0 + at, T0 + at + 4);
      stamp(opened, T0 + at, T0 + at + 11);
      const { session } = await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true, panel: true });
      assert.equal(session.conversationId, opened, `${left} -> ${opened}`);
    }
    // The date comes first: a note saved again for another reason (renamed, pinned) is not a visit.
    stamp('a', T0 + 5_000, T0 + 60_000);
    // A note that cannot be examined does not stop the panel.
    const { statSync } = fs;
    fs.statSync = (file, ...rest) => {
      if (String(file).endsWith('.pbtxt')) throw Object.assign(new Error('locked'), { code: 'EPERM' });
      return statSync(file, ...rest);
    };
    try {
      assert.match((await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true, panel: true })).session.conversationId, /^[bc]$/);
    } finally {
      fs.statSync = statSync;
    }
    // Milliseconds count.
    stamp('c', T0 + 10_792, T0 + 10_000);
    assert.equal((await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true, panel: true })).session.conversationId, 'c');
  });
});

test('fetchAgyUsage: after a failure agy is left alone for a minute, unless asked for', async () => {
  await withTempDir(async (dir) => {
    let runs = 0;
    const failing = async () => { runs++; throw Object.assign(new Error('x'), { code: 'ENOENT' }); };
    const ask = (now, given) => fetchAgyUsage({ dataDir: dir, now, runExec: failing, ...given });
    const start = Date.now() - 10 * 60_000;
    const first = await ask(start);
    assert.deepEqual([runs, first.error], [1, 'agy CLI not found']);
    const again = await ask(start + 10_000);
    assert.deepEqual([runs, again.error, again.groups], [1, 'agy CLI not found', []]);
    await ask(start + 20_000, { force: true });
    assert.equal(runs, 2);
    await ask(start + 81_000);
    assert.equal(runs, 3);
    // An answer that holds no figure is a failure too.
    const empty = { runExec: async () => { runs++; return { stdout: '{"status":"SUCCESS"}' }; } };
    assert.equal((await ask(start + 142_000, empty)).error, 'agy usage failed (unreadable answer)');
    await ask(start + 152_000, empty);
    assert.equal(runs, 4);
  });
});

// The panel page on a fake host: just enough of a browser for its buttons and for the fields of its Settings.
async function mountPanel(opts, first) {
  const page = (await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'ui://sonar/app.html' } }, opts)).result.contents[0].text;
  assert.match(page, /<div id="settings" class="wrap"><\/div>/);
  const p = { sent: [], now: Date.now() };
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const element = () => {
    let html = '';
    let fields = [];
    return {
      get innerHTML() { return html; },
      set innerHTML(v) {
        html = v;
        fields = [...v.matchAll(/<select([^>]*)>([\s\S]*?)<\/select>|<input([^>]*)>/g)].map(([, select, options, input]) => {
          const attrs = select ?? input;
          const attr = (name, from = attrs) => new RegExp(`\\b${name}="([^"]*)"`).exec(from)?.[1];
          const dataset = Object.fromEntries([['cfg', 'data-cfg'], ['cfgNum', 'data-cfg-num'], ['cfgBool', 'data-cfg-bool'], ['seg', 'data-seg']]
            .map(([k, name]) => [k, attr(name)]).filter(([, value]) => value !== undefined));
          const value = select ? attr('value', /<option[^>]* selected>/.exec(options)?.[0] ?? options) : attr('value') ?? 'on';
          const field = { id: attr('id') ?? '', dataset, value, checked: / checked/.test(attrs), focus() { p.document.activeElement = field; } };
          return field;
        });
      },
      querySelectorAll: (sel) => (sel === 'input, select' ? fields : sel === '[data-seg]:checked' ? fields.filter((f) => f.dataset.seg && f.checked) : []),
      contains: (el) => fields.includes(el),
      addEventListener(type, fn) { this[type] = fn; },
    };
  };
  const [root, settings] = [element(), element()];
  const buttons = {};
  p.document = {
    documentElement: { style: {}, getBoundingClientRect: () => ({ height: 1 }) }, body: {}, visibilityState: 'visible', hasFocus: () => true,
    createElement: element,
    getElementById: (id) => ({ root, settings })[id] ?? settings.querySelectorAll('input, select').find((f) => f.id === id)
      ?? (root.innerHTML.includes(`id="${id}"`) ? { addEventListener: (type, fn) => { buttons[id] = fn; } } : null),
  };
  let onMessage;
  const parent = { postMessage: (msg) => p.sent.push(JSON.parse(JSON.stringify(msg))) };
  vm.runInNewContext(page.match(/<script>([\s\S]*)<\/script>/)[1], {
    window: { parent, innerWidth: 400, addEventListener: (type, fn) => { onMessage = fn; } }, document: p.document,
    Date: class extends Date { static now() { return p.now; } },
    requestAnimationFrame: (fn) => fn(), ResizeObserver: class { observe() {} },
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: (fn) => { p.poll = fn; },
  });
  const deliver = async (data) => { onMessage({ source: parent, data: { jsonrpc: '2.0', ...data } }); await settle(); };
  await deliver({ id: 1, result: {} });
  const { structuredContent: base } = await callTool('sonar_snapshot', {}, opts);
  p.snap = (config = {}, more = {}) => ({ structuredContent: { ...base, now: p.now, lang: 'en', ...more, config: { ...base.config, ...config } } });
  p.html = () => root.innerHTML;
  p.settings = settings;
  p.ask = () => deliver({ method: 'ui/notifications/tool-input', params: { arguments: {} } });
  p.result = (result) => deliver({ method: 'ui/notifications/tool-result', params: result });
  p.calls = () => p.sent.filter((m) => m.method === 'tools/call').map((m) => ({ id: m.id, name: m.params.name, args: m.params.arguments }));
  p.last = () => p.calls().at(-1);
  p.answer = (call, result) => deliver({ id: call.id, result });
  p.refuse = (call, text) => p.answer(call, { isError: true, content: [{ type: 'text', text }] });
  p.click = (id) => buttons[id]();
  p.pick = (value) => buttons['session-picker']({ target: { value } });
  p.field = (key) => settings.querySelectorAll('input, select').find((f) => f.id === key || f.dataset.seg === key || f.dataset.cfgBool === key);
  p.type = (id, value) => { p.field(id).focus(); p.field(id).value = value; };
  // What the browser does when a field is left or validated with Enter, or a box is clicked.
  p.change = (id) => { settings.change({ target: p.field(id) }); return p.last(); };
  p.toggle = (id) => { p.field(id).focus(); p.field(id).checked = !p.field(id).checked; return p.change(id); };
  await p.result(first ? first(p) : p.snap());
  return p;
}

test('panel Settings: an update never touches what is being typed, a refused value never stays as if it were saved', async () => {
  await withTempDir(async (dir) => {
    const p = await mountPanel({ dataDir: dir, homeDir: dir, skipUsageFetch: true });
    assert.equal(p.settings.innerHTML, '');
    p.click('btn-settings');
    p.type('s-pw', '7');
    const saved = p.change('s-pw');
    assert.deepEqual(saved.args, { paceWarn: 7 });
    p.type('s-pa', '22');
    const typing = p.field('s-pa');
    await p.answer(saved, p.snap({ paceWarn: 8, protectedBranches: 'main' }));
    assert.equal(p.field('s-pa'), typing);
    assert.deepEqual([typing.value, p.document.activeElement], ['22', typing]);
    // The other fields show what was saved.
    assert.deepEqual([p.field('s-pw').value, p.field('s-branches').value], ['8', 'main']);

    // Refused after the field was left, then with Enter (the field is still in use).
    p.type('s-logpath', 'x.txt');
    let call = p.change('s-logpath');
    p.field('s-qa').focus();
    await p.refuse(call, 'REFUSED 1');
    assert.equal(p.field('s-logpath').value, '');
    assert.match(p.html(), /REFUSED 1/);
    p.type('s-logpath', 'y.txt');
    call = p.change('s-logpath');
    assert.doesNotMatch(p.html(), /y\.txt/);
    await p.refuse(call, 'REFUSED 2');
    assert.equal(p.field('s-logpath').value, '');
    // Typed again before the refusal: the new text stays.
    p.type('s-logpath', 'z.txt');
    call = p.change('s-logpath');
    p.type('s-logpath', 'z.jsonl');
    await p.refuse(call, 'REFUSED 3');
    assert.equal(p.field('s-logpath').value, 'z.jsonl');
    p.field('s-qa').focus();

    // The refusal of one setting shows even when another one is on its way, whose box is left alone.
    p.type('s-logpath', 'x.txt');
    call = p.change('s-logpath');
    const next = p.toggle('banner');
    assert.deepEqual(next.args, { banner: true });
    await p.refuse(call, 'REFUSED 4');
    assert.match(p.html(), /REFUSED 4/);
    assert.equal(p.field('banner').checked, true);
    await p.answer(next, p.snap({ banner: true }));
    assert.deepEqual([p.field('banner').checked, p.field('s-logpath').value], [true, '']);

    // Changed elsewhere, by /sonar: the boxes follow. The last segment cannot be cleared.
    await p.result(p.snap({ banner: false, quotaLog: true, segments: 'cost' }));
    assert.deepEqual(['banner', 'quotaLog', 'repo', 'cost'].map((k) => p.field(k).checked), [false, true, false, true]);
    const { id } = p.last();
    assert.equal(p.toggle('cost').id, id);

    // Figures go on in the page while Settings is open; its labels follow the language, once nothing is being typed.
    p.poll();
    p.type('s-pa', '30');
    await p.answer(p.last(), p.snap({}, { lang: 'fr' }));
    assert.match(p.html(), /Actualiser/);
    assert.deepEqual([p.field('s-pa').value, /Durée du cache/.test(p.settings.innerHTML)], ['30', false]);
    p.field('s-lang').focus();
    p.field('s-lang').value = 'fr';
    await p.answer(p.change('s-lang'), p.snap({ language: 'fr' }, { lang: 'fr' }));
    assert.match(p.settings.innerHTML, /Durée du cache/);
    assert.deepEqual([p.document.activeElement, p.field('s-lang').value], [p.field('s-lang'), 'fr']);

    // A field that only has the focus is not being typed in: it follows /sonar, and a value sent before does not count as typed.
    await p.answer(p.change('s-ttl'), p.snap({ ttlForced: '5m' }, { lang: 'fr' }));
    await p.result(p.snap({ ttlForced: '1h' }, { lang: 'fr' }));
    p.field('s-ttl').focus();
    await p.result(p.snap({}, { lang: 'fr' }));
    assert.equal(p.field('s-ttl').value, 'auto');
    p.field('s-clock').focus();
    await p.result(p.snap({ clock: '12h' }));
    assert.match(p.settings.innerHTML, /Cache lifetime/);
    assert.equal(p.field('s-clock').value, '12h');
    p.type('s-pw', '');
    await p.answer(p.change('s-pw'), p.snap());
    assert.equal(p.field('s-pw').value, '5');
    p.type('s-pw', '');
    p.poll();
    await p.answer(p.last(), p.snap());
    assert.equal(p.field('s-pw').value, '');
    p.click('btn-settings');
    assert.equal(p.settings.innerHTML, '');
  });
});

test('panel page: a late answer never brings an old setting back', async () => {
  await withTempDir(async (dir) => {
    const p = await mountPanel({ dataDir: dir, homeDir: dir, skipUsageFetch: true });
    p.click('btn-settings');
    // A refresh asked before the change and answered after it: dropped, and the figures are asked for again.
    p.click('btn-refresh');
    const refresh = p.last();
    const save = p.toggle('banner');
    await p.answer(save, p.snap({ banner: true }));
    await p.answer(refresh, p.snap({ banner: false }));
    assert.equal(p.field('banner').checked, true);
    assert.deepEqual([p.last().name, p.last().args], ['sonar_snapshot', { forceRefresh: false }]);
    await p.answer(p.last(), p.snap({ banner: true }));
    assert.equal(p.field('banner').checked, true);

    // Two settings, answers the other way round.
    const [a, b] = [p.toggle('quotaLog'), p.toggle('banner')];
    await p.answer(b, p.snap({ quotaLog: true, banner: false }));
    await p.answer(a, p.snap({ quotaLog: true, banner: true }));
    assert.deepEqual([p.field('quotaLog').checked, p.field('banner').checked], [true, false]);

    // Three boxes cleared quickly, with an answer and a refresh in between: none comes back.
    p.poll();
    const poll = p.last();
    const first = p.toggle('cache');
    await p.answer(poll, p.snap());
    const second = p.toggle('repo');
    await p.answer(first, p.snap({ segments: 'quotas,repo,cost' }));
    const third = p.toggle('cost');
    assert.deepEqual(third.args, { segments: 'quotas' });
    await p.answer(second, p.snap({ segments: 'quotas,cost' }));
    await p.answer(third, p.snap({ segments: 'quotas' }));

    // The labels change language once every setting is saved: a box cleared meanwhile stays so.
    p.field('s-lang').value = 'fr';
    const lang = p.change('s-lang');
    const box = p.toggle('quotas');
    assert.equal(box.id, lang.id);
    const quotaLog = p.toggle('quotaLog');
    await p.answer(lang, p.snap({ language: 'fr', quotaLog: false }, { lang: 'fr' }));
    assert.deepEqual([p.field('quotaLog').checked, /Langue/.test(p.settings.innerHTML)], [true, false]);
    await p.answer(quotaLog, p.snap({ language: 'fr', quotaLog: true }, { lang: 'fr' }));
    assert.deepEqual([p.field('quotaLog').checked, /Langue/.test(p.settings.innerHTML)], [true, true]);

    // Closed and opened again while a setting is being saved.
    const slow = p.toggle('quotaLog');
    p.click('btn-settings');
    assert.equal(p.settings.innerHTML, '');
    p.click('btn-settings');
    assert.match(p.settings.innerHTML, /Langue/);
    await p.answer(slow, p.snap({ quotaLog: false }));
    assert.equal(p.field('quotaLog').checked, false);

    // /sonar was slow and something was changed since: its message shows, not its old settings nor its conversation.
    await p.ask();
    const since = p.toggle('banner');
    await p.answer(since, p.snap({ banner: true }));
    await p.result(p.snap({ banner: false }, { message: 'SLOW' }));
    assert.deepEqual([p.field('banner').checked, /SLOW/.test(p.html()), p.last().name], [true, true, 'sonar_snapshot']);
    await p.answer(p.last(), p.snap({ banner: true }, { sessions: [{ conversationId: 'b' }] }));
    await p.ask();
    p.pick('b');
    await p.answer(p.last(), p.snap());
    await p.result(p.snap());
    assert.equal(p.last().args.conversationId, 'b');
    await p.answer(p.last(), p.snap());
    // Nothing changed since: it goes back to Auto, and what was asked for before it is dropped.
    p.poll();
    const older = p.last();
    await p.ask();
    await p.result(p.snap({ banner: false }));
    await p.answer(older, p.snap({ banner: true }));
    assert.deepEqual([p.field('banner').checked, p.last().args.conversationId], [false, undefined]);
  });
});

test('panel page: a refresh asked for is never lost, a message can be read, an old result is not left on screen', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    // Shown again by the host at opening: refreshed at once, its message is over.
    const p = await mountPanel(opts, (page) => page.snap({}, { now: page.now - 61_000, message: 'OLD' }));
    assert.deepEqual([p.calls().length, /OLD/.test(p.html())], [1, false]);
    await p.answer(p.last(), p.snap());

    // Saved by 0.12.0, with its French field names: not drawn, the panel waits for the refresh.
    const french = (now, lang) => ({ structuredContent: {
      now, lang, palette: { temps: '#5b8def', marge: '#3fa66b' }, footer: [],
      gauges: [{ cle: 'cache', etiquette: 'Cache', valeur: 'warm', detail: '', niveau: 'ok', part: 0.5, color: '#d9480f' }],
    } });
    const saved = await mountPanel(opts, (page) => french(page.now - 61_000, 'en'));
    assert.equal(saved.calls().length, 1);
    assert.match(saved.html(), /Sounding Antigravity/);
    assert.doesNotMatch(saved.html(), /undefined|class="gauge"/);
    // The refresh too answers in that format: the server from before the update still runs. Until it is restarted.
    for (const [lang, text] of [['en', /Sonar was updated: restart Antigravity\./], ['fr', /redémarrez Antigravity\./]]) {
      await saved.answer(saved.last(), french(saved.now, lang));
      assert.match(saved.html(), text);
      saved.poll();
    }
    await saved.answer(saved.last(), saved.snap());
    assert.match(saved.html(), /id="btn-refresh"/);
    assert.doesNotMatch(saved.html(), /restart Antigravity|redémarrez/);

    const button = () => /id="btn-refresh"( disabled)?>([^<]*)</.exec(p.html()).slice(1);
    // Settings opened during a refresh do not leave the button greyed out.
    p.poll();
    p.click('btn-settings');
    assert.deepEqual(button(), [' disabled', 'Refreshing…']);
    await p.answer(p.last(), p.snap());
    assert.deepEqual(button(), [undefined, 'Refresh']);
    p.click('btn-settings');

    // Clicked during an automatic refresh: seen at once, and done after it, once.
    p.poll();
    p.click('btn-refresh');
    assert.deepEqual(button(), [' disabled', 'Refreshing…']);
    await p.answer(p.last(), p.snap());
    assert.deepEqual(p.last().args, { forceRefresh: true });
    const count = p.calls().length;
    await p.answer(p.last(), p.snap());
    assert.deepEqual([p.calls().length, ...button()], [count, undefined, 'Refresh']);

    // A command's message: not erased by the refresh on its way nor by the next ones, for a minute.
    const poll = async () => { p.poll(); await p.answer(p.last(), p.snap()); };
    p.poll();
    const before = p.last();
    await p.result(p.snap({}, { message: 'MSG 1' }));
    await p.answer(before, p.snap({}, { lang: 'fr' }));
    assert.match(p.html(), /MSG 1/);
    assert.equal(button()[1], 'Refreshing…');
    await p.answer(p.last(), p.snap());
    p.now += 59_000;
    await poll();
    assert.match(p.html(), /MSG 1/);
    p.now += 2_000;
    await poll();
    assert.doesNotMatch(p.html(), /MSG 1/);
    // Or until the next command, or the next action in the panel.
    await p.result(p.snap({}, { message: 'MSG 2' }));
    await p.result(p.snap());
    assert.doesNotMatch(p.html(), /MSG 2/);
    for (const act of [() => p.click('btn-refresh'), () => p.click('btn-settings'), () => p.toggle('banner'), () => p.pick('a')]) {
      await p.result(p.snap({}, { message: 'MSG 3', sessions: [{ conversationId: 'a' }] }));
      assert.match(p.html(), /MSG 3/);
      act();
      assert.doesNotMatch(p.html(), /MSG 3/);
      await p.answer(p.last(), p.snap());
      assert.doesNotMatch(p.html(), /MSG 3/);
    }

    // The estimate is "~" at the top too, alone or after the cache icon; a minimum or a real cost is not.
    const pill = async (value, session) => {
      const gauges = [{ key: 'cost', label: 'cost', value: '$0.99', detail: '', level: 'ok' }];
      await p.result(p.snap({}, { gauges, footer: [{ key: 'cache', label: '', value, level: 'ok' }, { key: 'repo', label: '⎇', value: 'main', level: 'ok' }], session }));
      return /footer-pill">(.*?)<\/div>/s.exec(p.html())[1].replace(/<[^>]*>/g, '').trim();
    };
    assert.equal(await pill('$0.99', { costEstimated: true }), '~$0.99·⎇ main');
    assert.equal(await pill('🔥 $0.99', { costEstimated: true }), '🔥 ~$0.99·⎇ main');
    assert.equal(await pill('🔥 $0.99', { costEstimated: false }), '🔥 $0.99·⎇ main');
    assert.equal(await pill('🔥 $0.99', { costEstimated: true, costPartial: true }), '🔥 $0.99·⎇ main');
  });
});

test('Settings: turning the banner on brings a hidden status line back, as /sonar banner does', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    saveUserConfig({ hidden: true }, dir);
    await callTool('sonar_set_config', { quotaLog: false }, opts);
    await callTool('sonar_set_config', { banner: false }, opts);
    assert.equal(loadUserConfig(dir).hidden, true);
    await callTool('sonar_set_config', { banner: true }, opts);
    assert.deepEqual(loadUserConfig(dir), { quotaLog: false, banner: true });
    await callTool('sonar_set_config', { banner: true, hidden: true }, opts);
    assert.equal(loadUserConfig(dir).hidden, true);
  });
});

test('fetchAgyUsage: one agy at a time, a forced refresh joins the measurement under way', async () => {
  await withTempDir(async (dir) => {
    const ends = [];
    const runExec = () => new Promise((_, reject) => { ends.push(() => reject(Object.assign(new Error('x'), { code: 'ENOENT' }))); });
    const ask = (force) => fetchAgyUsage({ dataDir: dir, runExec, force });
    const all = [ask(false), ask(true), ask(false)];
    assert.equal(ends.length, 1);
    ends[0]();
    await Promise.all(all);
    const next = ask(true);
    assert.equal(ends.length, 2);
    ends[1]();
    await next;
    // A locked or half-written agy fails at once, before any wait: the next measurement still starts.
    let runs = 0;
    const atOnce = () => { runs += 1; throw Object.assign(new Error('x'), { code: 'EBUSY' }); };
    for (let i = 0; i < 2; i++) await fetchAgyUsage({ dataDir: dir, runExec: atOnce, force: true });
    assert.equal(runs, 2);
  });
});

test('usage-cache.json: a damaged one is ignored, not shown as an error until it is deleted by hand', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const now = Date.now() - 1000;
    const groups = [{ id: 'gemini', name: 'Gemini Models', quotas: [{ id: 'g5', kind: 'five_hour', percentUsed: 42, resetsAt: now + H }] }];
    const gauges = async (saved) => {
      fs.rmSync(path.join(dir, 'state.json'), { force: true });
      fs.writeFileSync(path.join(dir, USAGE_FILE), JSON.stringify(saved));
      return (await callTool('sonar_snapshot', {}, opts)).structuredContent.gauges.filter((g) => g.key === 'five_hour').length;
    };
    assert.equal(await gauges({ usage: { groups, fetchedAt: now } }), 1);
    for (const bad of [{ groups: [null], fetchedAt: now }, { groups: 'x', fetchedAt: now }, { groups, fetchedAt: 'x' }, { groups, fetchedAt: -1e300 }, { groups, fetchedAt: String(now) }, { groups, fetchedAt: '' },
      { groups: [{ id: 'gemini', quotas: 'x' }], fetchedAt: now }, { groups: [{ id: 'gemini' }, { id: '3p' }], fetchedAt: now }, 'x']) {
      assert.equal(await gauges({ usage: bad }), 0, JSON.stringify(bad));
      // The figures of the status line, still sound, are used.
      assert.equal(await gauges({ usage: bad, cliUsage: { groups, fetchedAt: now } }), 1, JSON.stringify(bad));
      assert.equal(await gauges({ cliUsage: bad }), 0, JSON.stringify(bad));
    }
  });
});

test('quota log: when the full log cannot be replaced, no archive is left behind at each measurement', async (t) => {
  await withTempDir(async (dir) => {
    const now = Date.now() - H;
    const log = path.join(dir, 'quota-log.jsonl');
    const line = `${JSON.stringify({ ts: iso(now - H), source: 'antigravity', pool: 'gemini', five_hour: { pct: 1, resets_at: iso(now + H) } })}\n`;
    const full = line.repeat(Math.ceil(MAX_LOG_SIZE / line.length));
    fs.writeFileSync(log, full);
    const rename = fs.renameSync;
    const locked = t.mock.method(fs, 'renameSync', (from, to) => {
      if (path.resolve(to) === log) throw Object.assign(new Error('x'), { code: 'EBUSY' });
      return rename(from, to);
    });
    const persist = (i) => persistQuotaReadings([{ id: 'gemini', quotas: [{ id: 'g5', kind: 'five_hour', percentUsed: 10 * i, resetsAt: now + H }] }], now + i * 60_000, { quotaLog: true }, dir, dir);
    const files = () => fs.readdirSync(dir).filter((f) => f.startsWith('quota-log'));
    assert.equal(persist(1).written, false);
    persist(2);
    assert.deepEqual(files(), ['quota-log.jsonl']);
    assert.equal(fs.readFileSync(log, 'utf8'), full);
    locked.mock.restore();
    assert.equal(persist(3).written, true);
    assert.equal(files().length, 2);
  });
});

test('status line: the hook brings back the path used up to 0.11.0, only in the installed copy', async () => {
  await withTempDir(async (dir) => {
    const installed = path.join(dir, '.gemini/config/plugins/sonar');
    for (const part of ['antigravity/bin', 'antigravity/lib', 'core']) fs.cpSync(path.join(REPO_ROOT, 'plugin', part), path.join(installed, part), { recursive: true });
    const run = (root, file) => spawnSync(process.execPath, [path.join(root, file)], {
      input: JSON.stringify({ session_id: 's', cost: { total_usd: 0.42 } }), encoding: 'utf8',
      env: { ...process.env, HOME: dir, USERPROFILE: dir, SONAR_DATA_DIR: dir },
    });
    // claude.ai refuses a plugin with a bin/ at its root: a checkout must not get one.
    assert.equal(run(path.join(REPO_ROOT, 'plugin'), 'antigravity/bin/hook.mjs').stdout, '{}\n');
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'plugin/bin')), false);
    const old = path.join(installed, 'bin/statusline.mjs');
    assert.equal(fs.existsSync(old), false, 'a checkout writes nothing in the installed copy either');
    // Windows ignores case: the host may name the same folder otherwise.
    const named = process.platform === 'win32' ? installed.toUpperCase() : installed;
    assert.equal(run(named, 'antigravity/bin/hook.mjs').stdout, '{}\n');
    assert.ok(fs.existsSync(old));
    // An interrupted write left it empty: the next hook repairs it, and the one after changes nothing.
    fs.writeFileSync(old, '');
    assert.equal(run(installed, 'antigravity/bin/hook.mjs').stdout, '{}\n');
    const { mtimeMs } = fs.statSync(old);
    assert.equal(run(installed, 'antigravity/bin/hook.mjs').stdout, '{}\n');
    assert.equal(fs.statSync(old).mtimeMs, mtimeMs);
    assert.deepEqual(fs.readdirSync(path.dirname(old)), ['statusline.mjs']);
    const [now, before] = ['antigravity/bin/statusline.mjs', 'bin/statusline.mjs'].map((file) => run(installed, file));
    assert.match(now.stdout, /0[.,]42/, now.stderr);
    assert.equal(before.stdout, now.stdout, before.stderr);
  });
});

test('manifest: skills is a list, agy before 1.4.5 does not load a plugin that gives a string', () => {
  assert.deepEqual(MANIFEST.skills, ['./antigravity/skills']);
});

test('version: both plugins carry the same one', () => {
  const claude = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin/.claude-plugin/plugin.json'), 'utf8'));
  assert.equal(MANIFEST.version, claude.version);
});

test('version: plugin.json is the only place to change', async () => {
  await withTempDir(async (dir) => {
    const copy = path.join(dir, 'plugin');
    for (const part of ['.antigravity-plugin', 'antigravity', 'core']) fs.cpSync(path.join(REPO_ROOT, 'plugin', part), path.join(copy, part), { recursive: true });
    // A byte order mark, which some editors add, changes nothing.
    fs.writeFileSync(path.join(copy, '.antigravity-plugin/plugin.json'), `\uFEFF${JSON.stringify({ ...MANIFEST, version: '9.8.7' })}`);
    const server = await import(pathToFileURL(path.join(copy, 'antigravity/bin/mcp-server.mjs')).href);
    const ask = async (method, params) => (await server.handleRpcMessage({ jsonrpc: '2.0', id: 1, method, params }, { dataDir: dir, homeDir: dir, skipUsageFetch: true })).result;
    assert.equal((await ask('initialize', {})).serverInfo.version, '9.8.7');
    const sent = [];
    const page = (await ask('resources/read', { uri: 'ui://sonar/app.html' })).contents[0].text;
    vm.runInNewContext(page.match(/<script>([\s\S]*)<\/script>/)[1], {
      window: { parent: { postMessage: (msg) => sent.push(msg) }, addEventListener() {} },
      document: { getElementById: () => ({ addEventListener() {}, querySelectorAll: () => [] }) },
      setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0,
    });
    assert.equal(sent[0].params.appInfo.version, '9.8.7');
    // Without it, the server still starts.
    fs.rmSync(path.join(copy, '.antigravity-plugin/plugin.json'));
    const bare = await import(`${pathToFileURL(path.join(copy, 'antigravity/bin/mcp-server.mjs')).href}?bare`);
    assert.equal((await bare.handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { dataDir: dir, homeDir: dir })).result.serverInfo.version, '0');
  });
});

test('/sonar lang and clock: confirmed in the language now in use', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const say = async (args) => (await callTool('sonar_open', { args }, opts)).structuredContent;
    for (const [args, message] of [
      ['lang fr', 'Langue : français.'], ['clock 24h', 'Horloge : 24h.'], ['horloge auto', 'Horloge : automatique.'],
      ['lang en', 'Language: English.'], ['clock 12h', 'Clock: 12h.'], ['clock auto', 'Clock: automatic.'],
      // The model may leave the command's name in.
      ['/sonar clock 24h', 'Clock: 24h.'],
    ]) {
      assert.equal((await say(args)).message, message);
      const [name, value] = args.replace('/sonar ', '').split(' ');
      assert.equal(loadUserConfig(dir)[name === 'lang' ? 'language' : 'clock'], value);
    }
    assert.equal((await say('/sonar')).message, null);
    // Automatic: the machine's language, whatever was chosen before.
    for (const before of ['fr', 'en']) {
      await say(`lang ${before}`);
      const auto = await say('lang auto');
      assert.equal(auto.message, readConfig({}, detectHostLocale()).language === 'fr' ? 'Langue : automatique.' : 'Language: automatic.');
      assert.equal(loadUserConfig(dir).language, 'auto');
    }
  });
});

test('SONAR_AGY_BIN naming a .cmd or .bat file: the error says what to change', async () => {
  await withTempDir(async (dir) => {
    const back = process.env.SONAR_AGY_BIN;
    const failing = async (code) => (await fetchAgyUsage({ force: true, dataDir: dir, runExec: async () => { throw Object.assign(new Error(), { code }); } })).error;
    try {
      process.env.SONAR_AGY_BIN = path.join(dir, 'agy.exe');
      assert.equal(await failing('EINVAL'), 'agy usage failed (EINVAL)');
      for (const name of ['agy.cmd', 'AGY.BAT']) {
        process.env.SONAR_AGY_BIN = path.join(dir, name);
        fs.writeFileSync(process.env.SONAR_AGY_BIN, '@echo off\r\n');
        const clear = 'agy not started: SONAR_AGY_BIN must name agy.exe, not a .cmd or .bat file';
        assert.equal(await failing('EINVAL'), clear);
        assert.equal(await failing(1), 'agy usage failed (1)');
        // The real thing, on the only system where Node refuses these files.
        if (process.platform !== 'win32') continue;
        assert.equal((await callTool('sonar_open', { forceRefresh: true }, { dataDir: dir, homeDir: dir })).structuredContent.usage.error, clear);
      }
    } finally {
      if (back === undefined) delete process.env.SONAR_AGY_BIN;
      else process.env.SONAR_AGY_BIN = back;
    }
  });
});

test('text sent to the model with every request: short, and the skill header names what can be set', () => {
  const seen = TOOLS.filter((t) => !t._meta.ui.visibility).map(({ _meta, ...sheet }) => sheet);
  assert.deepEqual(seen.map((t) => t.name), ['sonar_open']);
  const [, header, body] = fs.readFileSync(path.join(REPO_ROOT, 'plugin/antigravity/skills/sonar/SKILL.md'), 'utf8').replaceAll('\r', '').split('---\n');
  assert.ok(JSON.stringify(seen[0]).length + header.length <= 750, 'it was 1,216 characters in 0.10.1');
  for (const topic of ['banner', 'cache lifetime', 'language', 'clock', 'quota log']) assert.ok(header.replace(/\s+/g, ' ').includes(topic), topic);
  // The commands themselves are in the body.
  for (const command of ['banner', 'banner off', 'ttl`', 'ttl 5m', 'hide', 'show', 'lang en|fr|auto', 'clock 12h|24h|auto', 'log on|off', 'refresh']) assert.ok(body.includes(`/sonar ${command}`), command);
});

test('/sonar ttl alone: the lifetime in use and where it comes from, nothing saved', async () => {
  await withTempDir(async (dir) => {
    const [dataDir, transcript] = [path.join(dir, 'data'), path.join(dir, 'transcript.jsonl')];
    const opts = { dataDir, homeDir: dir, skipUsageFetch: true };
    // One turn per [minutes ago, tokens read from the cache].
    const session = (model, ...turns) => {
      fs.writeFileSync(transcript, turns.map(([min, read]) => JSON.stringify({
        type: 'PLANNER_RESPONSE', created_at: iso(Date.now() - min * 60_000), model, input_tokens: 1000, cache_read_tokens: read, output_tokens: 0,
      })).join('\n'));
      fs.writeFileSync(path.join(dataDir, 'sessions.json'), JSON.stringify([{ conversationId: 's1', transcriptPath: transcript, updatedAt: Date.now() }]));
    };
    const ask = async (args) => {
      const { content, structuredContent } = await callTool('sonar_open', { args, conversationId: 's1' }, opts);
      // The panel and the conversation get the same sentence.
      assert.ok(content[0].text.startsWith(`${structuredContent.message}\n`));
      return structuredContent.message;
    };
    const change = ' /sonar ttl 5m | 1h | auto to change it.';
    saveUserConfig({ language: 'en' }, dataDir);
    session('claude-opus-5-6', [1, 9000]);
    assert.equal(await ask('ttl'), `Cache lifetime: not known yet.${change}`);
    session('claude-opus-5-6', [40, 9000], [10, 9000]);
    assert.equal(await ask('/sonar ttl'), `Cache lifetime: 1h (detected).${change}`);
    session('gemini-4-neon-high', [1, 9000]);
    assert.equal(await ask('ttl'), 'Cache lifetime: not fixed for Gemini. /sonar ttl 5m | 1h to force it.');
    session('gemini-4-neon-high', [40, 9000], [10, 9000]);
    assert.equal(await ask('ttl'), 'Cache lifetime: not fixed for Gemini (already reused after 30 min). /sonar ttl 5m | 1h to force it.');
    assert.deepEqual(loadUserConfig(dataDir), { language: 'en' });
    await ask('ttl 5m');
    assert.equal(await ask('ttl'), `Cache lifetime: 5m (forced).${change}`);
    assert.match(await ask('ttl 10m'), /^unknown argument: "ttl 10m"/);

    await ask('lang fr');
    assert.equal(await ask('ttl'), 'Durée du cache : 5m (forcée). /sonar ttl 5m | 1h | auto pour la changer.');
    await ask('ttl auto');
    assert.equal(await ask('ttl'), 'Durée du cache : pas de durée fixe pour Gemini (déjà relu après 30 min). /sonar ttl 5m | 1h pour la forcer.');
  });
});

test('/sonar refresh: says so when the measurement failed, and only then', async () => {
  await withTempDir(async (dir) => {
    const cwd = process.cwd();
    const back = process.env.SONAR_AGY_BIN;
    process.env.SONAR_AGY_BIN = path.join(dir, 'no-such-agy');
    try {
      const refresh = async (opts) => (await callTool('sonar_open', { args: 'refresh' }, { dataDir: dir, homeDir: dir, ...opts })).structuredContent.message;
      saveUserConfig({ language: 'en' }, dir);
      assert.equal(await refresh(), 'Limits not refreshed: agy CLI not found.');
      // Older figures still on screen are not a success either.
      saveState({ usage: { groups: [{ id: 'gemini', quotas: [{ kind: 'five_hour', percentUsed: 30 }] }], fetchedAt: Date.now() - H } }, dir, USAGE_FILE);
      assert.equal(await refresh(), 'Limits not refreshed: agy CLI not found.');
      saveUserConfig({ language: 'fr' }, dir);
      assert.equal(await refresh(), 'Quotas non actualisés : agy CLI not found.');
      // Then `agy` answers (Node running a file called `usage`), while another process holds the lock: the old error
      // cannot be erased, but this measurement went well.
      const measured = (pct) => fs.writeFileSync(path.join(dir, 'usage'), `console.log(${JSON.stringify(JSON.stringify({ data: { groups: [{ name: 'Gemini Models', buckets: [bucket('gemini-5h', pct, Date.now() + H)] }] } }))})`);
      process.env.SONAR_AGY_BIN = process.execPath;
      process.chdir(dir);
      measured(40);
      fs.writeFileSync(path.join(dir, '.lock'), '');
      assert.equal(await refresh(), 'Mesures actualisées.');
      fs.rmSync(path.join(dir, '.lock'));
      saveUserConfig({ language: 'en' }, dir);
      assert.equal(await refresh(), 'Readings refreshed.');
      // Measured again although the last figures are seconds old.
      measured(60);
      assert.equal(await refresh(), 'Readings refreshed.');
      assert.equal(loadState(dir, USAGE_FILE).usage.groups[0].quotas[0].percentUsed, 60);
    } finally {
      process.chdir(cwd);
      if (back === undefined) delete process.env.SONAR_AGY_BIN;
      else process.env.SONAR_AGY_BIN = back;
    }
  });
});

test('Antigravity has no footer: no text shown there names one, the banner is in the CLI status line', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const seen = [];
    // Every string of an answer, whatever its key ("footer" is one).
    const collect = (v) => { if (typeof v === 'string') seen.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(collect); };
    const said = {};
    for (const lang of ['en', 'fr']) {
      saveUserConfig({ language: lang }, dir);
      // The unknown argument is answered with the help.
      for (const args of ['', 'bogus', 'banner', 'banner off', 'ttl', 'ttl 5m', 'ttl auto', 'hide', 'show', 'clock 24h', 'log on', 'log off', 'refresh', 'banner']) {
        const answer = await callTool('sonar_open', { args }, opts);
        collect(answer);
        (said[lang] ??= {})[args] = [answer.structuredContent.message, answer.structuredContent.stateLine];
      }
      collect(await callTool('sonar_set_config', { banner: true }, opts));
      collect(await callTool('sonar_set_config', { quotaLogPath: 'x.txt' }, opts));
      const p = await mountPanel(opts, (panel) => panel.snap({}, { lang }));
      p.click('btn-settings');
      const shown = (p.html() + p.settings.innerHTML).replace(/<[^>]*>/g, ' ');
      assert.ok(shown.includes(said[lang].banner[1]), 'the state line is at the bottom of the panel');
      seen.push(shown);
    }
    collect([TOOLS, RESOURCES]);
    // Every word of the panel, whatever its state, and what the main READMEs say of the CLI.
    const read = (file) => fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    seen.push(/^const STRINGS = [^]*?^};/m.exec(read('plugin/antigravity/ui/app.js'))[0]);
    for (const file of ['README.md', 'README.fr.md']) {
      const lines = read(file).split('\n').filter((l) => l.includes('Antigravity CLI'));
      assert.ok(lines.length > 0, file);
      seen.push(...lines);
    }
    for (const file of ['.antigravity-plugin/plugin.json', 'antigravity/skills/sonar/SKILL.md']) seen.push(read(`plugin/${file}`));
    // The plugin's own README also covers Claude, which has a footer.
    for (const file of ['README.md', 'README.fr.md']) {
      const part = read(`plugin/${file}`).replaceAll('\r', '').split('\n## Antigravity\n')[1];
      assert.ok(part, file);
      seen.push(part);
    }
    assert.deepEqual(seen.filter((s) => /\b(pied|footer)/i.test(s)), []);

    assert.deepEqual(said.fr.banner, ["Bandeau activé dans la barre d'état du CLI.", 'Bandeau du CLI activé, durée du cache inconnue.']);
    assert.deepEqual(said.fr['banner off'], ["Bandeau retiré de la barre d'état du CLI.", 'Bandeau du CLI désactivé, durée du cache inconnue.']);
    assert.equal(said.fr['ttl 5m'][1], 'Bandeau du CLI désactivé, durée du cache 5m (forcée).');
    assert.deepEqual(said.en.banner, ['Banner turned on in the CLI status line.', 'CLI banner on, cache lifetime unknown.']);
    assert.deepEqual(said.en['banner off'], ['Banner removed from the CLI status line.', 'CLI banner off, cache lifetime unknown.']);
    assert.equal(said.en['ttl 5m'][1], 'CLI banner off, cache lifetime 5m (forced).');
  });
});
