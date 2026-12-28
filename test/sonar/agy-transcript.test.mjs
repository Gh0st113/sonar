import { test } from 'node:test';
import assert from 'node:assert/strict';

import { H, T0, iso, useFakeHome } from './antigravity-helpers.mjs';
import { inferAgyTtl, parseAgyTranscript } from '../../plugin/antigravity/lib/transcript.mjs';
import { buildSonarView } from '../../plugin/antigravity/lib/view.mjs';

useFakeHome();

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
