// Antigravity reply pricing: hand-computed expected values, synthetic Claude prices for testing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  priceReply, stripEffort, GEMINI_PRICES, GEMINI_SOURCE,
} from '../../../plugin/dashboard/lib/prices-antigravity.mjs';

const PRICES = {
  prices: { 'Opus 5.5': [4, 20, 0.2], 'Haiku 5.5': [0.1, 0.5, 0.01] },
  tiers: { 'Haiku 5.5': { seuil: 100000, tarif: [0.5, 2.5, 0.05] } },
};
// One million of each counter provided by Antigravity: total cost is the sum of the three rates
const MILLION = {
  ts: '2026-12-20T10:00:00Z', entree: 1e6, lectureCache: 1e6, sortie: 1e6, ecritureCache: null, reflexion: null,
};
const priceModel = (modele, fields = {}) => priceReply({ ...MILLION, modele, ...fields }, PRICES);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} !== ${expected}`);

test('Gemini prices from the official page, recorded on 2026-12-30', () => {
  assert.equal(GEMINI_SOURCE.recordedOn, '2026-12-30');
  near(priceModel('gemini-4-carbon-medium').cout, 24.20); // 4 + 0.20 + 20
  near(priceModel('gemini-4-neon-high').cout, 18.15); // 3 + 0.15 + 15
  near(priceModel('gemini-helium-low').cout, 9.075); // 1.50 + 0.075 + 7.50
  near(priceModel('gemini-4-hydrogen-high').cout, 9.075);
  const r = priceModel('gemini-4-carbon');
  assert.deepEqual([r.coutEntree, r.coutLecture, r.coutSortie, r.coutEcriture], [4, 0.2, 20, null]);
  assert.deepEqual([r.unpriced, r.assumed], [false, false]);
});

test('hydrogen-tiered: Hydrogen price, marked assumed; the only one marked so', () => {
  const r = priceModel('gemini-4-hydrogen-tiered-high');
  assert.equal(r.modele, 'gemini-4-hydrogen-tiered');
  assert.equal(r.assumed, true);
  near(r.cout, 9.075);
  assert.deepEqual(Object.keys(GEMINI_PRICES).filter(m => GEMINI_PRICES[m].assumed), ['gemini-4-hydrogen-tiered']);
});

test('effort suffix stripped, and nothing else', () => {
  const cases = [
    ['claude-opus-5-5-high', 'claude-opus-5-5'], ['gemini-4-neon-medium', 'gemini-4-neon'],
    ['gemini-helium-low', 'gemini-helium'], ['x-minimal', 'x'], ['x-xhigh', 'x'],
    ['gemini-4-hydrogen-tiered', 'gemini-4-hydrogen-tiered'], ['high', 'high'], ['x-high-v2', 'x-high-v2'],
    [null, null],
  ];
  for (const [raw, expected] of cases) assert.equal(stripEffort(raw), expected);
});

test('Claude models: Anthropic prices reused, including long-context tier', () => {
  const opus = priceModel('claude-opus-5-5-high');
  assert.equal(opus.modele, 'claude-opus-5-5');
  near(opus.cout, 24.20); // 4 + 0.20 + 20
  // 100,000-token context: low tier; one more token: whole reply at high tier
  const haiku = lectureCache => priceModel('claude-haiku-5-5-low', { entree: 0, lectureCache }).cout;
  near(haiku(100000), 0.501); // 0.1M * 0.01 + 0.50
  near(haiku(100001), 0.100001 * 0.05 + 2.5);
});

test('unknown or absent model: null cost, never 0 or a guessed price; tokens kept', () => {
  for (const model of ['gemini-5-carbon-high', 'gemini-4-hydrogen-lite', 'gpt-oss-120b', 'claude-opus-9-9-high',
    'Opus 5.5', 'constructor', null]) {
    const r = priceModel(model);
    assert.deepEqual([r.cout, r.coutEntree, r.unpriced, r.assumed, r.sortie], [null, null, true, false, 1e6], model);
  }
});

test('missing counter: its cost is null, the rest is counted; no counter at all -> null cost', () => {
  const r = priceModel('gemini-4-carbon', { sortie: null });
  assert.equal(r.coutSortie, null);
  near(r.cout, 4.20);
  assert.equal(priceModel('gemini-4-carbon', { entree: null, lectureCache: null, sortie: null }).cout, null);
  assert.equal(priceModel('gemini-4-carbon', { entree: 0, lectureCache: 0, sortie: 0 }).cout, 0);
});

test('cache write if ever provided: Claude immediately, Gemini 4 from 2027-01-12', () => {
  const writeCost = (model, ts, ecritureCache = 1e6) => priceModel(model, { ts, ecritureCache }).coutEcriture;
  near(writeCost('claude-opus-5-5', '2026-12-20T10:00:00Z'), 5); // 1.25 * 4
  assert.equal(writeCost('gemini-4-carbon', '2027-01-11T23:59:59Z'), 0);
  near(writeCost('gemini-4-carbon', '2027-01-12T00:00:00Z'), 5);
  // Helium is not mentioned on the page: free before that date, unknown price afterwards (except 0 written tokens)
  assert.equal(writeCost('gemini-helium', '2027-01-11T23:59:59Z', 5000), 0);
  assert.equal(writeCost('gemini-helium', '2027-02-01T00:00:00Z'), null);

  const heliumPost = priceModel('gemini-helium-high', {
    ts: '2027-02-01T00:00:00Z', entree: 1000, lectureCache: 2000, sortie: 500, ecritureCache: 5000,
  });
  assert.equal(heliumPost.coutEcriture, null);
  near(heliumPost.cout, heliumPost.coutEntree + heliumPost.coutLecture + heliumPost.coutSortie);

  // 0 written tokens always costs $0, known
  const heliumZero = priceModel('gemini-helium-high', {
    ts: '2027-02-01T00:00:00Z', entree: 1000, lectureCache: 2000, sortie: 500, ecritureCache: 0,
  });
  assert.equal(heliumZero.coutEcriture, 0);

  // Only unpriced cache write provided: total cost null (never 0), and all 4 parts null
  const heliumOnly = priceModel('gemini-helium-high', {
    ts: '2027-02-01T00:00:00Z', entree: null, lectureCache: null, sortie: null, ecritureCache: 5000,
  });
  assert.deepEqual(
    [heliumOnly.cout, heliumOnly.coutEntree, heliumOnly.coutEcriture, heliumOnly.coutLecture, heliumOnly.coutSortie],
    [null, null, null, null, null],
  );
});
