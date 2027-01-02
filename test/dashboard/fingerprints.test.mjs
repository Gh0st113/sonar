// Safety net for other sources (#64, #130): without them, donnees.json and exported tables must not change by a
// single byte. The simulated data (fixed seed) is aggregated and exported under a frozen clock, and each file's
// fingerprint is compared to the recorded hash below.
// The values behind the hashes are in recorded-exports/ (simulated data only), one row per line: a failure says which
// rows and fields moved, and a pull request that changes a figure shows it.
// An INTENDED change to tables fails this test. Read the list, explain why the old figures were wrong, then:
//   UPDATE_RECORDED_EXPORTS=1 node --test test/dashboard/fingerprints.test.mjs   # rewrites recorded-exports/
//   (PowerShell: $env:UPDATE_RECORDED_EXPORTS = '1' first, and Remove-Item Env:UPDATE_RECORDED_EXPORTS after)
// and copy the new hashes here by hand. Both are needed: the recorded files alone do not make the test pass.
import './clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeChanges } from './describe-changes.mjs';
import { frozenEnv } from './simulated-data/isolated-env.mjs';

const INSTANT = '2026-12-20T12:00:00.000Z';

// Test-local prices: updating tarifs.json must not alter fingerprints
const PRICES = {
  tarifs: {
    'Opus 5.5': [4, 20, 0.2], 'Sonnet 5.5': [2, 10, 0.1], 'Haiku 5.5': [0.1, 0.5, 0.01],
    'Fable 5.2': [8, 40, 0.2], 'Mythos 5.2': [8, 40, 0.2], 'Opus 4.6': [5, 25, 0.5],
  },
  paliers: { 'Haiku 5.5': { seuil: 100000, tarif: [0.5, 2.5, 0.05] } },
};

const EXPECTED = {
  '_tables.json': '4099042d6cf0c74f',
  'contexte.json': 'eef4da8376420091',
  'details.json': '36ee8430e734ef30',
  'donnees.json': '23a404bce7c178d3',
  'forfaits.json': '4f53cda18c2baa0c',
  'heures.json': '327cc43933e77db4',
  'jours.json': '1d2c179fc5bf4ec7',
  'modeles.json': '59ba5a7e4ed87d1f',
  'mois.json': '96660b3b0beacd1f',
  'pentes.json': '86dcc541c32f89e5',
  'plafonds5h.json': 'aa069b3bae008171',
  'plafondsFable.json': 'd7cb42f75ecf808c',
  'plafondsHebdo.json': '2e203b7b1f3854ad',
  'projets.json': '5e3d5f1deee6c69e',
  'promotions.json': '4f53cda18c2baa0c',
  'reconstructions.json': '519f82d2ef62ca2c',
  'reglages.json': '558da503f11ecdc4',
  'resets.json': '4cad2d347372df89',
  'semaines.json': '1e62b54c2ee091c8',
  'sessions.json': 'ad03e36747e680a3',
  'types.json': '1302be5a67d58b19',
};

// Second scenario: fills tables left empty by the simulated data (plans, promotions), adds other reset types and a
// manual reading. Invented settings aligned with the frozen dates; note strings stay verbatim to preserve hashes.
const CONFIG_CUSTOM = {
  plans: { '2026-11-08': 'Pro', '2026-12-06': 'Max 5x' },
  promotions: [
    { start: '2026-12-15T00:00Z', end: '2026-12-17T00:00Z', multiplier: 2, fable: false, note: 'promotion inventee' },
  ],
  resets: [
    { when: '2026-12-09T12:00Z', type: 'weekly', note: 'hebdo inventé' },
    { when: '2026-12-16T12:00Z', type: 'fable', note: 'Fable inventé' },
  ],
};
// One point above the last simulated reading in that window (92%)
const MANUAL_READINGS = [{ ts: '2026-12-13T09:00:00Z', fable: 93, fableReset: '2026-12-13T10:00:00Z' }];
// Only these files change with the custom settings: usage tables must match EXPECTED above
const EXPECTED_CUSTOM = {
  ...EXPECTED,
  'donnees.json': '14e00147323e61b2',
  'forfaits.json': 'b570f5c8a3a351d2',
  'pentes.json': 'f935931d32490a68',
  'plafonds5h.json': '216fa9fc6a10fd7f',
  'plafondsFable.json': '12b2af58997a1276',
  'plafondsHebdo.json': '6b2375d81e0e625e',
  'promotions.json': '8ffa99bf3d0a4891',
  'resets.json': '4c89ebbd3d981599',
};

// Antigravity tables from the simulated transcripts with source enabled: separate from Claude tables, unchanged
const EXPECTED_ANTIGRAVITY = {
  'compactages_antigravity.json': 'fc69d94dbbd321a8',
  'heures_antigravity.json': '81d2dba8e1889565',
  'jours_antigravity.json': 'b65732e7aa838aa4',
  'modeles_antigravity.json': '9fbcd192c90adad5',
  'projets_antigravity.json': '94f2a13148eaefc7',
  'quotas_antigravity.json': '8becb03f879c1a34',
  'reglages_antigravity.json': '5f7306d302aa64c1',
  'sessions_antigravity.json': '2770d65a7f52585f',
};

const DASH = new URL('../../plugin/dashboard/', import.meta.url);
const GENERATOR = '../../test/dashboard/simulated-data/generate.mjs';
const script = name => fileURLToPath(new URL(name, DASH));
const fingerprint = content => createHash('sha256').update(content).digest('hex').slice(0, 16);

function run(name, args, env) {
  const r = spawnSync(process.execPath, [script(name), ...args], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, `${name}: ${r.stderr}`);
  return r.stdout;
}

// { filename: content } for donnees.json and export/
function readOutputs(dataDir) {
  const dir = join(dataDir, 'export');
  return {
    'donnees.json': readFileSync(join(dataDir, 'donnees.json'), 'utf8'),
    ...Object.fromEntries(readdirSync(dir).sort().map(f => [f, readFileSync(join(dir, f), 'utf8')])),
  };
}

// Prices copied into donnees.json also come from BUILTIN_PRICES: a new model is not a mismatch
function withoutPrices(outputs) {
  const { tarifs, paliers, ...data } = JSON.parse(outputs['donnees.json']);
  assert.ok(tarifs && paliers);
  return data;
}

function fingerprints(outputs) {
  return Object.fromEntries(Object.entries({ ...outputs, 'donnees.json': JSON.stringify(withoutPrices(outputs)) })
    .map(([name, content]) => [name, fingerprint(content)]));
}

const RECORDED = new URL('./recorded-exports/', import.meta.url);
const parseFiles = files => Object.fromEntries(Object.entries(files).map(([name, text]) => [name, JSON.parse(text)]));
/** Files recorded for each scenario; the other ones must be those of "claude". */
const OWN_FILES = {
  claude: Object.keys(EXPECTED),
  custom: Object.keys(EXPECTED_CUSTOM).filter(name => EXPECTED_CUSTOM[name] !== EXPECTED[name]),
  antigravity: Object.keys(EXPECTED_ANTIGRAVITY),
};
const readRecorded = scenario => JSON.parse(readFileSync(new URL(`${scenario}.json`, RECORDED), 'utf8'));

// One row per line, for a readable git diff
const formatRecorded = tables => `{\n${Object.entries(tables).map(([name, rows]) => {
  const text = Array.isArray(rows) && rows.length
    ? `[\n${rows.map(row => JSON.stringify(row)).join(',\n')}\n]` : JSON.stringify(rows, null, 1);
  return `${JSON.stringify(name)}: ${text}`;
}).join(',\n')}\n}\n`;

// donnees.json is 1.7 MB and its long lists end up in the tables: their hash is enough to name them. Counters and
// other short values are kept, some of them are in no table
const SHORT = 300;
function recordable(files) {
  const sections = Object.entries(withoutPrices(files)).map(([name, value]) => {
    const text = JSON.stringify(value);
    return [name, text.length <= SHORT ? value : `hash ${fingerprint(text)}`];
  });
  return { ...parseFiles(files), 'donnees.json': Object.fromEntries(sections) };
}

const UPDATE = process.env.UPDATE_RECORDED_EXPORTS === '1';

// The recorded values say what moved; the hashes then see everything, a change of format included
function compareWithRecorded(files, expected, scenario) {
  const actual = recordable(files), own = OWN_FILES[scenario];
  if (UPDATE) {
    const values = Object.fromEntries(own.filter(name => name in actual).map(name => [name, actual[name]]));
    const changes = describeChanges(readRecorded(scenario), values) || 'no change';
    console.log(`recorded-exports/${scenario}.json:\n${changes}`);
    writeFileSync(new URL(`${scenario}.json`, RECORDED), formatRecorded(values));
  }
  const recorded = readRecorded(scenario);
  assert.deepEqual(Object.keys(recorded), own, `recorded-exports/${scenario}.json does not hold the expected files`);
  const common = Object.entries(readRecorded('claude')).filter(([name]) => name in expected);
  const changes = describeChanges({ ...Object.fromEntries(common), ...recorded }, actual);
  assert.ok(!changes, `exported values changed (recorded -> now):\n${changes}`);
  assert.deepEqual(fingerprints(files), expected, 'values equal to recorded-exports/, but not the hashes of this test');
}

// Same period and windows as Claude Code, with different %: if mixed, they would corrupt caps and slopes
const otherSourceReadings = log => log.trimEnd().split('\n').map((line, i) => {
  const { ts, five_hour: fiveH, seven_day: weekly } = JSON.parse(line);
  return JSON.stringify({
    ts, source: 'antigravity', pool: i % 2 ? 'gemini' : '3p',
    five_hour: { ...fiveH, pct: 100 - fiveH.pct }, seven_day: { ...weekly, pct: 100 - weekly.pct },
  });
});

// Simulated data in a temp dir; aggregateAndExport(...options) returns aggregate.mjs stdout and the written files
function withSimulatedData(fn) {
  const root = mkdtempSync(join(tmpdir(), 'conso-fingerprints-'));
  try {
    const home = join(root, 'home'), base = join(root, 'base');
    const env = frozenEnv(home, { base, now: INSTANT });
    run(GENERATOR, [home], env);
    mkdirSync(base);
    writeFileSync(join(base, 'tarifs.json'), JSON.stringify(PRICES));
    // Simulated reset: if undeclared, checks would rightly flag an unexplained % drop
    const { resets } = JSON.parse(readFileSync(join(home, '.conso-tokens', 'config.local.json'), 'utf8'));
    writeFileSync(join(base, 'config.local.json'), JSON.stringify({ resets }));
    fn({
      home, base, resets,
      aggregateAndExport: (...options) => {
        const output = run('./aggregate.mjs', options, env);
        assert.match(run('./export.mjs', [], env), /CHECKS: OK/);
        return { output, files: readOutputs(join(base, 'data')) };
      },
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function compareOutputs(actual, expected, when) {
  assert.deepEqual(Object.keys(actual), Object.keys(expected));
  const moved = Object.keys(expected).filter(name => actual[name] !== expected[name]);
  const only = files => parseFiles(Object.fromEntries(moved.map(name => [name, files[name]])));
  const changes = describeChanges(only(expected), only(actual)) || 'same values, written differently';
  assert.ok(!moved.length, `${moved.join(', ')} changed ${when}:\n${changes}`);
}

// Antigravity source enabled (#130): its files are added, nothing else changes, Claude Code archive included.
// before: files written without it, using the same config
function verifyAntigravitySeparate({ home, base, aggregateAndExport }, before, config) {
  // Without the simulated transcripts (tested separately): a single reply with hand-computed cost
  rmSync(join(home, '.gemini'), { recursive: true });
  const archive = join(base, 'data', 'archive-appels.json');
  const archiveBefore = readFileSync(archive, 'utf8');
  const logs = join(home, '.gemini', 'antigravity', 'brain', 'conv', '.system_generated', 'logs');
  mkdirSync(logs, { recursive: true });
  writeFileSync(join(logs, 'transcript.jsonl'), JSON.stringify({
    step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-18T10:00:00Z',
    model: 'claude-opus-5-5-high', input_tokens: 5e6, cache_read_tokens: 5e6, output_tokens: 5e6,
  }) + '\n');
  const sonarAntigravity = join(home, '.gemini', 'sonar');
  mkdirSync(sonarAntigravity);
  writeFileSync(join(sonarAntigravity, 'sessions-index.jsonl'), JSON.stringify({
    conversationId: 'conv', cwd: join(home, 'project'),
  }) + '\n');
  writeFileSync(join(base, 'config.local.json'), JSON.stringify({ ...config, antigravity: { enabled: true } }));
  const withAntigravity = aggregateAndExport('--full');
  assert.match(withAntigravity.output, /Antigravity: 1 replies/);
  assert.match(withAntigravity.output, /Antigravity: 1 folder\(s\), 0 subagent\(s\), 0 reply\(ies\) without folder/);
  // 5 M tokens of each kind, Opus 5.5: $20 + $1 + $100
  assert.match(withAntigravity.output, /Antigravity: \$121\.00/);
  const isAdded = name => name.includes('_antigravity');
  const added = Object.keys(withAntigravity.files).filter(isAdded);
  assert.deepEqual(added, ['compactages', 'heures', 'jours', 'modeles', 'projets', 'quotas', 'reglages', 'sessions']
    .map(name => `${name}_antigravity.json`));
  const manifest = JSON.parse(withAntigravity.files['_tables.json']);
  assert.deepEqual(manifest.filter(isAdded).map(n => `${n}.json`), added);
  compareOutputs({
    ...Object.fromEntries(Object.entries(withAntigravity.files).filter(([name]) => !isAdded(name))),
    '_tables.json': JSON.stringify(manifest.filter(name => !isAdded(name))),
  }, before, 'with the Antigravity source');
  assert.ok(readFileSync(archive, 'utf8') === archiveBefore, 'archive-appels.json changed with Antigravity');

  // Disabled again: no stale table or output file, while its archive stays
  writeFileSync(join(base, 'config.local.json'), JSON.stringify(config));
  compareOutputs(aggregateAndExport().files, before, 'once the Antigravity source was turned off');
  assert.ok(!existsSync(join(base, 'data', 'donnees-antigravity.json')));
  assert.ok(existsSync(join(base, 'data', 'archive-antigravity.json')));
}

test('exports identical byte-for-byte with or without another source (sonar readings, Antigravity)', () => {
  withSimulatedData(({ home, base, resets, aggregateAndExport }) => {
    const solo = aggregateAndExport();
    compareWithRecorded(solo.files, EXPECTED, 'claude');
    assert.doesNotMatch(solo.output, /another source/);

    const log = join(home, '.claude', 'sonar', 'quota-log.jsonl');
    const others = otherSourceReadings(readFileSync(log, 'utf8'));
    appendFileSync(log, others.join('\n') + '\n');
    const mixed = aggregateAndExport();
    assert.ok(mixed.output.includes(`${others.length} reading(s) from another source`));
    compareOutputs(mixed.files, solo.files, 'with readings from another source');

    verifyAntigravitySeparate({ home, base, aggregateAndExport }, solo.files, { resets });
  });
});

// Subagent parent comes from a SQLite DB: without node:sqlite, the simulated data has none and its sessions differ
const noSqlite = await import('node:sqlite').then(() => false, () => 'node:sqlite missing from this Node.js');

test('simulated Antigravity: separate tables, Claude Code exports unchanged', { skip: !UPDATE && noSqlite }, () => {
  assert.ok(!noSqlite, `${noSqlite}: antigravity.json would stay out of date`);
  withSimulatedData(({ home, base, aggregateAndExport }) => {
    // Config written by the generator: this is what enables the source
    writeFileSync(join(base, 'config.local.json'),
      readFileSync(join(home, '.conso-tokens', 'config.local.json'), 'utf8'));
    // The list of tables grows with the source: checked in verifyAntigravitySeparate
    const { '_tables.json': _, ...files } = aggregateAndExport().files;
    const { '_tables.json': __, ...claude } = EXPECTED;
    compareWithRecorded(files, { ...claude, ...EXPECTED_ANTIGRAVITY }, 'antigravity');
  });
});

test('exports identical with plans, promotions, three reset types, and a manual reading', () => {
  withSimulatedData(({ home, base, resets, aggregateAndExport }) => {
    const config = { ...CONFIG_CUSTOM, resets: [...CONFIG_CUSTOM.resets, ...resets] };
    writeFileSync(join(base, 'config.local.json'), JSON.stringify(config));
    mkdirSync(join(base, 'data'));
    writeFileSync(join(base, 'data', 'readings.json'), JSON.stringify(MANUAL_READINGS));
    const { files } = aggregateAndExport();
    for (const name of ['forfaits', 'plafondsFable', 'promotions', 'resets']) {
      assert.notEqual(files[`${name}.json`], '[]', `${name} empty: its fingerprint protects nothing`);
    }
    compareWithRecorded(files, EXPECTED_CUSTOM, 'custom');
    verifyAntigravitySeparate({ home, base, aggregateAndExport }, files, config);
  });
});
