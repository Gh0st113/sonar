// Tests for update-prices.mjs (13/11): node --test update-prices.test.mjs
// Starts from a saved copy of the Pricing page (test-pricing-20261113.md), breaking it one way per test.
import './clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DOWNLOAD_TIMEOUT_MS, parsePrices, updatePrices, downloadPage,
} from '../../plugin/dashboard/update-prices.mjs';
import { loadPrices, computeCosts } from '../../plugin/dashboard/lib/prices.mjs';

const page = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'test-pricing-20261113.md'), 'utf8');
const lineFor = name => page.split('\n').find(l => l.startsWith(`| Claude ${name} `));

test('real page: prices of used models and Haiku 5.5 long-context tier', () => {
  const { prices, tiers } = parsePrices(page);
  assert.deepEqual(prices['Opus 5.5'], [4, 20, 0.2]);
  assert.deepEqual(prices['Sonnet 5.5'], [2, 10, 0.1]);
  assert.deepEqual(prices['Fable 5.2'], [8, 40, 0.2]);
  assert.deepEqual(prices['Opus 4.6'], [5, 25, 0.5]);
  assert.deepEqual(prices['Haiku 5.5'], [0.1, 0.5, 0.01]); // "up to" row = base price
  assert.deepEqual(tiers['Haiku 5.5'], { seuil: 100000, tarif: [0.5, 2.5, 0.05] });
  assert.equal(prices['Opus 4.1'][0], 15); // "(retired, ...)" suffix stripped
});

test('reordered columns: parsed by header, identical prices', () => {
  const swap = l => { const c = l.split('|'); [c[2], c[6]] = [c[6], c[2]]; return c.join('|'); };
  const lines = page.split('\n'), i = lines.findIndex(l => l.startsWith('| Model'));
  let j = i; while (lines[j]?.startsWith('|')) { lines[j] = swap(lines[j]); j++; }
  assert.deepEqual(parsePrices(lines.join('\n')).prices['Opus 5.5'], [4, 20, 0.2]);
});

test('unknown column: rejected', () => {
  const broken = page.replace('| Output tokens', '| Output tokens (batch)').replace('Output tokens (batch)', 'Other');
  assert.throws(() => parsePrices(broken), /unknown column/);
});

test('cache write outside 1.25x / 2x: rejected', () => {
  const l = lineFor('Opus 5.5');
  assert.throws(() => parsePrices(page.replace(l, l.replace('$8 / MTok', '$6 / MTok'))), /cache write/);
});

test('differently formatted tier ("over 100K"): rejected, does not overwrite base price', () => {
  const l = lineFor('Haiku 5.5 (for prompts over');
  assert.throws(() => parsePrices(page.replace(l, l.replace('100,000', '100K'))), /unrecognized tier/);
});

test('unreadable price: rejected', () => {
  const l = lineFor('Sonnet 5.5');
  assert.throws(() => parsePrices(page.replace(l, l.replace('$10 / MTok', 'TBD'))), /unreadable price/);
});

test('duplicate model: rejected', () => {
  const l = lineFor('Opus 4.8');
  assert.throws(() => parsePrices(page.replace(l, l + '\n' + l)), /duplicate model/);
});

test('<sup> note in model name: stripped', () => {
  const l = lineFor('Opus 4.7');
  const modified = page.replace(l, l.replace('Claude Opus 4.7', 'Claude Opus 4.7<sup>4</sup>'));
  assert.deepEqual(parsePrices(modified).prices['Opus 4.7'], [5, 25, 0.5]);
});

test('missing section: rejected', () => {
  assert.throws(() => parsePrices(page.replace('## Model pricing', '## Prices')), /not found/);
});

test('timeout: clear message without overwriting existing tarifs.json', async () => {
  assert.equal(DOWNLOAD_TIMEOUT_MS, 15_000);
  const dir = mkdtempSync(join(tmpdir(), 'conso-tarifs-timeout-'));
  const pricesFile = join(dir, 'tarifs.json');
  const initialContent = JSON.stringify({ tarifs: { 'Opus 5.5': [99, 99, 99] } });
  writeFileSync(pricesFile, initialContent);

  // Silent local server to trigger AbortSignal.timeout without waiting 15 s
  const srv = http.createServer((_req, _res) => {});
  try {
    await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
    const { port } = srv.address();
    await assert.rejects(
      () => updatePrices({ dir, url: `http://127.0.0.1:${port}/pricing.md`, timeoutMs: 30 }),
      /download timed out.*Pricing page/i,
    );
    assert.equal(readFileSync(pricesFile, 'utf8'), initialContent);
  } finally {
    srv.closeAllConnections?.();
    await new Promise(resolve => srv.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('downloadPage and CLI: HTTP error and missing file exit with code 1 without overwriting', async () => {
  await assert.rejects(
    () => downloadPage('https://example.invalid/pricing.md', {
      timeoutMs: 100,
      fetcher: async () => ({ ok: false, status: 503 }),
    }),
    /Pricing page: HTTP 503/,
  );

  const dir = mkdtempSync(join(tmpdir(), 'conso-tarifs-cli-'));
  const pricesFile = join(dir, 'tarifs.json');
  const initialContent = JSON.stringify({ tarifs: { 'Opus 5.5': [99, 99, 99] } });
  writeFileSync(pricesFile, initialContent);
  try {
    const script = fileURLToPath(new URL('../../plugin/dashboard/update-prices.mjs', import.meta.url));
    const r = spawnSync(
      process.execPath,
      [script, '--page', join(dir, 'absent.md')],
      { env: { ...process.env, CONSO_TOKENS_DIR: dir }, encoding: 'utf8' },
    );
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^conso-tokens prices: file not found/);
    assert.equal(readFileSync(pricesFile, 'utf8'), initialContent);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('removed model (#208): base price and long-context tier preserved and billed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-tarifs-208-'));
  const pageFile = join(dir, 'pricing.md');
  const pricesFile = join(dir, 'tarifs.json');
  const pageWithoutHaiku55 = page.split('\n')
    .filter(l => !l.startsWith('| Claude Haiku 5.5 '))
    .join('\n');
  writeFileSync(pageFile, pageWithoutHaiku55);
  writeFileSync(pricesFile, JSON.stringify({
    tarifs: { 'Haiku 5.5': [0.1, 0.5, 0.01] },
    paliers: { 'Haiku 5.5': { seuil: 100000, tarif: [0.5, 2.5, 0.05] } },
  }));
  try {
    const res = await updatePrices({ page: pageFile, dir });
    assert.deepEqual(res.removed, ['Haiku 5.5']);
    assert.deepEqual(res.prices['Haiku 5.5'], [0.1, 0.5, 0.01]);
    assert.deepEqual(res.tiers['Haiku 5.5'], { seuil: 100000, tarif: [0.5, 2.5, 0.05] });

    const written = JSON.parse(readFileSync(res.output, 'utf8'));
    assert.deepEqual(written.tarifs['Haiku 5.5'], [0.1, 0.5, 0.01]);
    assert.deepEqual(written.paliers['Haiku 5.5'], { seuil: 100000, tarif: [0.5, 2.5, 0.05] });

    const loaded = loadPrices([res.output]);
    const highCall = {
      modele: 'Haiku 5.5', entree: 200_000, ecritureCache: 0,
      ecriture5m: 0, ecriture1h: 0, lectureCache: 0, sortie: 100_000,
    };
    // Over 100,000 tokens: 0.2 M * $0.50 + 0.1 M * $2.50 = $0.35 ($0.07 at base rate)
    assert.equal(Math.round(computeCosts(highCall, loaded).cout * 100), 35);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('model still on page without its tier row: old tier removed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-tarifs-no-tier-'));
  const pageFile = join(dir, 'pricing.md');
  const pricesFile = join(dir, 'tarifs.json');
  const pageWithoutTier = page.split('\n')
    .filter(l => !l.startsWith('| Claude Haiku 5.5 (for prompts over'))
    .join('\n');
  writeFileSync(pageFile, pageWithoutTier);
  writeFileSync(pricesFile, JSON.stringify({
    tarifs: { 'Haiku 5.5': [0.1, 0.5, 0.01] },
    paliers: { 'Haiku 5.5': { seuil: 100000, tarif: [0.5, 2.5, 0.05] } },
  }));
  try {
    const res = await updatePrices({ page: pageFile, dir });
    assert.deepEqual(res.removed, []);
    assert.deepEqual(res.prices['Haiku 5.5'], [0.1, 0.5, 0.01]);
    assert.equal(res.tiers['Haiku 5.5'], undefined);

    const written = JSON.parse(readFileSync(res.output, 'utf8'));
    assert.equal(written.paliers['Haiku 5.5'], undefined);

    const loaded = loadPrices([res.output]);
    const highCall = {
      modele: 'Haiku 5.5', entree: 200_000, ecritureCache: 0,
      ecriture5m: 0, ecriture1h: 0, lectureCache: 0, sortie: 100_000,
    };
    // Without tier, even over 100,000 tokens: base rate = $0.07
    assert.equal(Math.round(computeCosts(highCall, loaded).cout * 100), 7);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('removed model with invalid tier or price in old file: filtered without crashing CLI', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-tarifs-invalid-'));
  const pageFile = join(dir, 'pricing.md');
  const pricesFile = join(dir, 'tarifs.json');
  writeFileSync(pageFile, page);
  writeFileSync(pricesFile, JSON.stringify({
    tarifs: {
      'Old A': [1, 5, 0.1],
      'Old B': [2, 10, 0.2],
      'Old C': [3, 15, 0.3],
      'Broken Price': [1, 2],
      'Null Price': null,
      'Negative Price': [-1, 5, 0.1],
    },
    paliers: {
      'Old A': { seuil: 0, tarif: [5, 25, 0.5] },
      'Old B': { seuil: 100000, tarif: [5, 25] },
      'Old C': null,
      'Broken Price': { seuil: 100000, tarif: [5, 25, 0.5] },
      'Null Price': { seuil: 100000, tarif: [5, 25, 0.5] },
    },
  }));
  try {
    const res = await updatePrices({ page: pageFile, dir });
    assert.deepEqual(res.removed, ['Old A', 'Old B', 'Old C']);
    assert.deepEqual(res.prices['Old A'], [1, 5, 0.1]);
    assert.deepEqual(res.prices['Old B'], [2, 10, 0.2]);
    assert.deepEqual(res.prices['Old C'], [3, 15, 0.3]);
    assert.equal(res.tiers['Old A'], undefined);
    assert.equal(res.tiers['Old B'], undefined);
    assert.equal(res.tiers['Old C'], undefined);
    assert.equal(res.prices['Broken Price'], undefined);
    assert.equal(res.tiers['Broken Price'], undefined);
    assert.equal(res.prices['Null Price'], undefined);
    assert.equal(res.tiers['Null Price'], undefined);
    assert.equal(res.prices['Negative Price'], undefined);

    // CLI does not crash on an old file containing malformed entries
    writeFileSync(pricesFile, JSON.stringify({
      tarifs: { 'Broken Price': 'invalid', 'Old A': [1, 5, 0.1] },
      paliers: { 'Broken Price': { seuil: 100000, tarif: [5, 25, 0.5] } },
    }));
    const script = fileURLToPath(new URL('../../plugin/dashboard/update-prices.mjs', import.meta.url));
    const r = spawnSync(
      process.execPath,
      [script, '--page', pageFile],
      { env: { ...process.env, CONSO_TOKENS_DIR: dir }, encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Old A: 1 \/ 5 \/ 0\.1/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test(
  'no mixing [output, bundled]: does not pull tiers from bundled if output is an object, falls back else',
  async () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-tarifs-fallback-'));
  const pageFile = join(dir, 'pricing.md');
  const outputFile = join(dir, 'tarifs.json');
  const bundledFile = join(dir, 'bundled.json');
  const pageWithoutHaiku55 = page.split('\n')
    .filter(l => !l.startsWith('| Claude Haiku 5.5 '))
    .join('\n');
  writeFileSync(pageFile, pageWithoutHaiku55);
  writeFileSync(bundledFile, JSON.stringify({
    tarifs: { 'Haiku 5.5': [0.1, 0.5, 0.01] },
    paliers: { 'Haiku 5.5': { seuil: 100000, tarif: [0.5, 2.5, 0.05] } },
  }));
  try {
    // Missing output: falls back to bundled for both prices and tiers
    const missing = await updatePrices({ page: pageFile, dir, bundled: bundledFile });
    assert.deepEqual(missing.removed, ['Haiku 5.5']);
    assert.deepEqual(missing.prices['Haiku 5.5'], [0.1, 0.5, 0.01]);
    assert.deepEqual(missing.tiers['Haiku 5.5'], { seuil: 100000, tarif: [0.5, 2.5, 0.05] });

    // Valid object output without tier: does not pull tier from bundled
    writeFileSync(outputFile, JSON.stringify({
      tarifs: { 'Haiku 5.5': [0.2, 1, 0.02] },
    }));
    const noMix = await updatePrices({ page: pageFile, dir, bundled: bundledFile });
    assert.deepEqual(noMix.prices['Haiku 5.5'], [0.2, 1, 0.02]);
    assert.equal(noMix.tiers['Haiku 5.5'], undefined);

    // Corrupt, null, or array output: falls back to bundled for BOTH prices and tiers
    for (const raw of ['{invalid', 'null', '[]']) {
      writeFileSync(outputFile, raw);
      const fallback = await updatePrices({ page: pageFile, dir, bundled: bundledFile });
      assert.deepEqual(fallback.removed, ['Haiku 5.5'], `raw=${raw}`);
      assert.deepEqual(fallback.prices['Haiku 5.5'], [0.1, 0.5, 0.01], `raw=${raw}`);
      assert.deepEqual(fallback.tiers['Haiku 5.5'], { seuil: 100000, tarif: [0.5, 2.5, 0.05] }, `raw=${raw}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
