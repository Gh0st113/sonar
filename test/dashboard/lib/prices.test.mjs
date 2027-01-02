// Tests for lib/prices.mjs (#96): clean fallback to BUILTIN_PRICES / BUILTIN_TIERS when tarifs.json is null/malformed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  loadPrices, computeCosts, BUILTIN_PRICES, BUILTIN_TIERS, isValidPrice, isValidTier,
} from '../../../plugin/dashboard/lib/prices.mjs';

const ROOT_PRICES = new URL('../../../plugin/dashboard/tarifs.json', import.meta.url);

function withConsoleLog(fn) {
  const original = console.log;
  const messages = [];
  console.log = (...args) => messages.push(args.join(' '));
  try {
    return { result: fn(), messages };
  } finally {
    console.log = original;
  }
}

test('loadPrices (#96): null or non-object tarifs.json falls back to BUILTIN_PRICES without TypeError', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-prices-'));
  try {
    for (const raw of ['null', '[]', '"text"', '123', '{"tarifs":null,"paliers":null}',
      '{"tarifs":123,"paliers":"bad"}']) {
      const f = join(dir, 'tarifs.json');
      writeFileSync(f, raw);
      const { result, messages } = withConsoleLog(() => loadPrices([f]));
      assert.deepEqual(result.prices, BUILTIN_PRICES, `raw=${raw}`);
      assert.deepEqual(result.tiers, BUILTIN_TIERS, `raw=${raw}`);
      assert.ok(messages.some(m => /WARNING/.test(m)), `warning expected for ${raw}`);
    }

    // First null file ignored: second valid file is still used
    const fNull = join(dir, 'null.json');
    const fOk = join(dir, 'ok.json');
    writeFileSync(fNull, 'null');
    writeFileSync(fOk, JSON.stringify({ tarifs: { 'Opus 5.5': [9, 45, 0.9] }, paliers: {} }));
    const { result, messages } = withConsoleLog(() => loadPrices([fNull, fOk]));
    assert.deepEqual(result.prices['Opus 5.5'], [9, 45, 0.9]);
    assert.ok(messages.some(m => /WARNING/.test(m)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Opus 5.6 and Sonnet 5.6 (#131): in tarifs.json and BUILTIN_PRICES, inherited on older tarifs.json', () => {
  const bundled = JSON.parse(readFileSync(ROOT_PRICES, 'utf8'));
  assert.deepEqual(bundled.tarifs['Opus 5.6'], [4, 20, 0.2]);
  assert.deepEqual(bundled.tarifs['Sonnet 5.6'], [2, 10, 0.1]);
  assert.deepEqual(BUILTIN_PRICES['Opus 5.6'], [4, 20, 0.2]);
  assert.deepEqual(BUILTIN_PRICES['Sonnet 5.6'], [2, 10, 0.1]);

  const dir = mkdtempSync(join(tmpdir(), 'conso-prices-56-'));
  try {
    const fOld = join(dir, 'tarifs.json');
    writeFileSync(fOld, JSON.stringify({ tarifs: { 'Opus 5.5': [4, 20, 0.2] }, paliers: {} }));
    const loaded = loadPrices([fOld]);
    assert.deepEqual(loaded.prices['Opus 5.6'], [4, 20, 0.2]);
    assert.deepEqual(loaded.prices['Sonnet 5.6'], [2, 10, 0.1]);

    const oneMillionEach = modele => computeCosts({
      modele, entree: 1e6, ecritureCache: 2e6, ecriture5m: 1e6, ecriture1h: 1e6, lectureCache: 1e6, sortie: 1e6,
    }, loaded);
    // Opus 5.6: 4 (input) + 5 (5m) + 8 (1h) + 0.20 (read) + 20 (output) = $37.20
    assert.equal(Math.round(oneMillionEach('Opus 5.6').cout * 100), 3720);
    // Sonnet 5.6: 2 (input) + 2.50 (5m) + 4 (1h) + 0.10 (read) + 10 (output) = $18.60
    assert.equal(Math.round(oneMillionEach('Sonnet 5.6').cout * 100), 1860);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('computeCosts: a model named like an Object.prototype key costs $0 instead of crashing', () => {
  const pricing = {
    prices: { 'Opus 5.5': [4, 20, 0.2] },
    tiers: { 'Haiku 5.5': { seuil: 100000, tarif: [0.5, 2.5, 0.05] } },
  };
  const call = modele => ({
    modele, entree: 1e6, ecritureCache: 0, ecriture5m: 0, ecriture1h: 0, lectureCache: 0, sortie: 1e6,
  });
  for (const modele of ['constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
    const cost = computeCosts(call(modele), pricing);
    assert.deepEqual([cost.cout, cost.coutEntree, cost.coutSortie], [0, 0, 0], modele);
  }
  // A real model still prices normally: 4 (input) + 20 (output) = $24.
  assert.equal(computeCosts(call('Opus 5.5'), pricing).cout, 24);
});

test('isValidPrice and isValidTier: validate shape and numeric bounds', () => {
  assert.equal(isValidPrice([0, 0, 0]), true);
  assert.equal(isValidPrice([0.1, 0.5, 0.01]), true);
  for (const bad of [
    null, undefined, {}, '1,2,3', [], [1, 2], [1, 2, 3, 4],
    [-0.1, 1, 1], [1, NaN, 1], [1, Infinity, 1], [1, '2', 3],
  ]) {
    assert.equal(isValidPrice(bad), false, `price=${JSON.stringify(bad)}`);
  }

  assert.equal(isValidTier({ seuil: 100000, tarif: [0.5, 2.5, 0.05] }), true);
  assert.equal(isValidTier({ seuil: 1, tarif: [0, 0, 0] }), true);
  for (const bad of [
    null, undefined, [], 'tier', {},
    { seuil: 0, tarif: [0.5, 2.5, 0.05] },
    { seuil: -100, tarif: [0.5, 2.5, 0.05] },
    { seuil: NaN, tarif: [0.5, 2.5, 0.05] },
    { seuil: Infinity, tarif: [0.5, 2.5, 0.05] },
    { seuil: '100000', tarif: [0.5, 2.5, 0.05] },
    { seuil: 100000, tarif: [0.5, 2.5] },
    { seuil: 100000, tarif: null },
    { seuil: 100000 },
  ]) {
    assert.equal(isValidTier(bad), false, `tier=${JSON.stringify(bad)}`);
  }
});

test('loadPrices: a __proto__ model key stays an own price and leaves Object.prototype alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-prices-'));
  try {
    const f = join(dir, 'tarifs.json');
    writeFileSync(f, '{"tarifs":{"__proto__":[1,2,3]}}');
    const { result } = withConsoleLog(() => loadPrices([f]));
    assert.equal(Object.getPrototypeOf(result.prices), Object.prototype);
    assert.ok(Object.hasOwn(result.prices, '__proto__'));
    const call = {
      modele: '__proto__', entree: 1_000_000, ecriture5m: 0, ecriture1h: 0, lectureCache: 0, sortie: 0, reflexion: 0,
    };
    const costs = computeCosts(call, result);
    assert.equal(costs.cout, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
