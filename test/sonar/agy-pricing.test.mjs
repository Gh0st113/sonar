import { test } from 'node:test';
import assert from 'node:assert/strict';

import { H, T0, iso, useFakeHome } from './antigravity-helpers.mjs';
import { estimateSessionCost } from '../../plugin/antigravity/lib/pricing.mjs';
import { poolReadings } from '../../plugin/antigravity/lib/quota-log.mjs';
import { buildSonarView } from '../../plugin/antigravity/lib/view.mjs';

useFakeHome();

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
