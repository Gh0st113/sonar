// Tests for export.mjs: option validation, detection of cycle/timezone/config changes after aggregation.
import './clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  mismatchedFableCredits, mismatchedCycle, mismatchedTimeZone, mismatchedPromotions, parseExportOptions,
} from '../../plugin/dashboard/export.mjs';
import { LOCK_NAME } from '../../plugin/dashboard/lib/files.mjs';
import { runDefaultUpdate } from '../../plugin/dashboard/lib/server.mjs';

const AGGREGATE = fileURLToPath(new URL('../../plugin/dashboard/aggregate.mjs', import.meta.url));
const EXPORT = fileURLToPath(new URL('../../plugin/dashboard/export.mjs', import.meta.url));

test('parseExportOptions: --help / -h and rejection of unknown options', () => {
  assert.deepEqual(parseExportOptions([]), { help: false });
  assert.deepEqual(parseExportOptions(['--help']), { help: true });
  assert.deepEqual(parseExportOptions(['-h']), { help: true });
  assert.throws(() => parseExportOptions(['--unknown']), /unknown option/);
});

test('mismatchedCycle: compares donnees.reset to config (normalized FR/EN day names)', () => {
  const sunday10 = { day: 'dimanche', dayNum: 0, hourUTC: '10:00' };
  assert.equal(mismatchedCycle({ reset: { jour: 'dimanche', heureUTC: '10:00', fuseau: 'UTC' } }, sunday10), null);
  assert.equal(mismatchedCycle({ reset: { jour: 'Sunday', heureUTC: '10:00', fuseau: 'UTC' } }, sunday10), null);
  assert.equal(mismatchedCycle({}, sunday10), null);
  const monday08 = { day: 'lundi', dayNum: 1, hourUTC: '08:00' };
  assert.equal(
    mismatchedCycle({ reset: { jour: 'dimanche', heureUTC: '10:00' } }, monday08),
    'dimanche 10:00 UTC',
  );
  assert.equal(
    mismatchedCycle({ reset: { jour: 'dimanche', heureUTC: '12:00' } }, sunday10),
    'dimanche 12:00 UTC',
  );
});

test('export.mjs: refuses if weeklyReset changed since aggregate.mjs, succeeds after re-aggregation', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-exp-reset-'));
  try {
    const home = join(base, 'home');
    const dataDir = join(base, 'conso');
    const proj = join(home, '.claude', 'projects', 'C--projet');
    mkdirSync(proj, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(proj, 's1.jsonl'), JSON.stringify({
      type: 'assistant',
      timestamp: '2026-11-15T10:00:00.000Z',
      message: {
        id: 'msg_reset',
        model: 'claude-opus-5-5',
        usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      },
    }) + '\n');
    const env = { ...process.env, HOME: home, USERPROFILE: home, CONSO_TOKENS_DIR: dataDir };

    // 1. Aggregation with the default cycle (Sunday 10:00 UTC)
    const agr1 = spawnSync(process.execPath, [AGGREGATE], { env, encoding: 'utf8' });
    assert.equal(agr1.status, 0, agr1.stderr);

    // 2. User changes weeklyReset in config.local.json without re-aggregating
    writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify({
      weeklyReset: { day: 'monday', hourUTC: '08:00' },
    }));
    const expKo = spawnSync(process.execPath, [EXPORT], { env, encoding: 'utf8' });
    assert.notEqual(expKo.status, 0);
    assert.match(expKo.stderr, /reset cycle/);
    assert.match(expKo.stderr, /conso-tokens aggregate|conso-tokens update/);
    assert.equal(existsSync(join(dataDir, 'data', 'export', '_tables.json')), false);
    assert.equal(existsSync(join(dataDir, 'data', LOCK_NAME)), false);

    // 3. After re-aggregation, export succeeds and writes _tables.json
    const agr2 = spawnSync(process.execPath, [AGGREGATE], { env, encoding: 'utf8' });
    assert.equal(agr2.status, 0, agr2.stderr);
    const expOk = spawnSync(process.execPath, [EXPORT], { env, encoding: 'utf8' });
    assert.equal(expOk.status, 0, expOk.stderr);
    assert.equal(existsSync(join(dataDir, 'data', 'export', '_tables.json')), true);
    const data = JSON.parse(readFileSync(join(dataDir, 'data', 'donnees.json'), 'utf8'));
    assert.deepEqual(data.reset, { jour: 'lundi', heureUTC: '08:00', fuseau: 'UTC' });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('mismatchedTimeZone (#98): legacy donnees.json, case normalization, and time zone mismatch', () => {
  // Legacy donnees.json without timeZone field -> implicit Europe/Paris
  assert.equal(mismatchedTimeZone({}, 'Europe/Paris'), null);
  assert.equal(mismatchedTimeZone({}, 'America/New_York'), 'Europe/Paris');
  // Same time zone (case-normalized)
  assert.equal(mismatchedTimeZone({ timeZone: 'europe/paris' }, 'Europe/Paris'), null);
  assert.equal(mismatchedTimeZone({ timeZone: 'America/New_York' }, 'america/new_york'), null);
  // Different time zones or invalid recorded value (never falsy)
  assert.equal(mismatchedTimeZone({ timeZone: 'America/New_York' }, 'Europe/Paris'), 'America/New_York');
  assert.equal(mismatchedTimeZone({ timeZone: 'Mars/Olympus' }, 'Europe/Paris'), 'Mars/Olympus');
  assert.equal(mismatchedTimeZone({ timeZone: '' }, 'Europe/Paris'), '""');
  assert.equal(mismatchedTimeZone({ timeZone: '   ' }, 'Europe/Paris'), '"   "');
  assert.equal(mismatchedTimeZone({ timeZone: null }, 'Europe/Paris'), 'null');
});

test('mismatchedPromotions (#134): missing field = no promotion; any difference requires re-aggregation', () => {
  const promo = { debut: 1, fin: 2, multiplicateur: 2, fable: true, note: '' };
  assert.equal(mismatchedPromotions({}, []), false);
  assert.equal(mismatchedPromotions({ promotions: [promo] }, [{ ...promo }]), false);
  assert.equal(mismatchedPromotions({}, [promo]), true);
  assert.equal(mismatchedPromotions({ promotions: [promo] }, [{ ...promo, fable: false }]), true);
  assert.equal(mismatchedPromotions({ promotions: [promo] }, []), true);
});

test('export.mjs (#98): refuses if timeZone changed since aggregate.mjs, succeeds after re-aggregation', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-exp-tz-'));
  try {
    const home = join(base, 'home');
    const dataDir = join(base, 'conso');
    const proj = join(home, '.claude', 'projects', 'C--projet');
    mkdirSync(proj, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(proj, 's1.jsonl'), JSON.stringify({
      type: 'assistant',
      timestamp: '2026-01-01T03:30:00.000Z',
      message: {
        id: 'msg_tz',
        model: 'claude-opus-5-5',
        usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      },
    }) + '\n');
    const env = { ...process.env, HOME: home, USERPROFILE: home, CONSO_TOKENS_DIR: dataDir };

    // 1. Aggregation with default time zone (Europe/Paris)
    const agr1 = spawnSync(process.execPath, [AGGREGATE], { env, encoding: 'utf8' });
    assert.equal(agr1.status, 0, agr1.stderr);

    // 2. Changing timeZone without re-aggregating -> exit code 1
    writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify({ timeZone: 'America/New_York' }));
    const expKo = spawnSync(process.execPath, [EXPORT], { env, encoding: 'utf8' });
    assert.equal(expKo.status, 1);
    assert.match(expKo.stderr, /time zone/);
    assert.match(expKo.stderr, /conso-tokens aggregate|conso-tokens update/);
    assert.equal(existsSync(join(dataDir, 'data', 'export', '_tables.json')), false);
    assert.equal(existsSync(join(dataDir, 'data', LOCK_NAME)), false);

    // 3. Re-aggregation then export: timeZone propagated, reset.fuseau remains UTC
    const agr2 = spawnSync(process.execPath, [AGGREGATE], { env, encoding: 'utf8' });
    assert.equal(agr2.status, 0, agr2.stderr);
    const expOk = spawnSync(process.execPath, [EXPORT], { env, encoding: 'utf8' });
    assert.equal(expOk.status, 0, expOk.stderr);
    const data = JSON.parse(readFileSync(join(dataDir, 'data', 'donnees.json'), 'utf8'));
    assert.equal(data.timeZone, 'America/New_York');
    assert.equal(data.reset.fuseau, 'UTC');
    assert.ok('2025-12-31' in data.parJour);
    const settings = JSON.parse(readFileSync(join(dataDir, 'data', 'export', 'reglages.json'), 'utf8'));
    assert.equal(settings[0].fuseau, 'UTC');
    assert.equal(settings[0].timeZone, 'America/New_York');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('export.mjs (#130): Antigravity enabled -> refuses missing, wrong time zone, or 0.8.0 output', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-exp-antigravity-'));
  try {
    const home = join(base, 'home'), data = join(base, 'data');
    mkdirSync(join(home, '.claude', 'projects'), { recursive: true });
    const env = { ...process.env, HOME: home, USERPROFILE: home, CONSO_TOKENS_DIR: base };
    const run = (script, status) => {
      const r = spawnSync(process.execPath, [script], { env, encoding: 'utf8' });
      assert.equal(r.status, status, r.stderr);
      return r.stdout + r.stderr;
    };
    run(AGGREGATE, 0);
    // Source enabled since aggregation: its tables would be silently missing
    writeFileSync(join(base, 'config.local.json'), JSON.stringify({ antigravity: { enabled: true } }));
    assert.match(run(EXPORT, 1), /donnees-antigravity\.json missing.*conso-tokens update/);
    assert.equal(existsSync(join(data, 'export')), false);

    run(AGGREGATE, 0);
    assert.match(run(EXPORT, 0), /jours_antigravity: 0.*CHECKS: OK/s);
    const file = join(data, 'donnees-antigravity.json');
    const read = JSON.parse(readFileSync(file, 'utf8'));
    // Its checks join Claude Code's on the same line
    writeFileSync(file, JSON.stringify({ ...read, total: { ...read.total, appels: 1 } }));
    assert.match(run(EXPORT, 0), /CHECKS: \d+ anomaly.*sum of appels in "jours_antigravity"/s);
    writeFileSync(file, JSON.stringify({ ...read, timeZone: 'Asia/Tokyo' }));
    assert.match(run(EXPORT, 1), /donnees-antigravity\.json aggregated with another time zone/);
    // Upgrade from 0.8.0, which lacked heures
    const { heures, ...legacy } = read;
    assert.deepEqual(heures, []);
    writeFileSync(file, JSON.stringify(legacy));
    assert.match(run(EXPORT, 1), /aggregated by an older version.*conso-tokens update/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('mismatchedFableCredits (#135): missing field = no period; open period re-read from JSON', () => {
  const open = { debut: 1, fin: null };
  assert.equal(mismatchedFableCredits({}, []), false);
  const reread = JSON.parse(JSON.stringify({ creditsFable: [open] }));
  assert.equal(mismatchedFableCredits(reread, [open]), false);
  assert.equal(mismatchedFableCredits({}, [open]), true);
  assert.equal(mismatchedFableCredits({ creditsFable: [open] }, [{ debut: 1, fin: 2 }]), true);
  assert.equal(mismatchedFableCredits({ creditsFable: [open] }, []), true);
});

test('export.mjs: active lock -> exit code 3, and server.mjs returns busy error', async () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-exp-lock-'));
  try {
    const home = join(base, 'home');
    const dataDir = join(base, 'conso');
    const dataSubdir = join(dataDir, 'data');
    mkdirSync(dataSubdir, { recursive: true });
    writeFileSync(join(dataSubdir, LOCK_NAME), JSON.stringify({
      pid: process.pid, createdAt: new Date().toISOString(), token: 'test-lock',
    }));
    const env = { ...process.env, HOME: home, USERPROFILE: home, CONSO_TOKENS_DIR: dataDir };
    const r = spawnSync(process.execPath, [EXPORT], { env, encoding: 'utf8' });
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stderr, /already running/);

    // Local server must also translate exit code 3 from export.mjs into error "busy" (HTTP 409)
    const fakeCode = join(base, 'code');
    mkdirSync(fakeCode, { recursive: true });
    writeFileSync(join(fakeCode, 'aggregate.mjs'), 'process.exit(0);\n');
    writeFileSync(join(fakeCode, 'export.mjs'), 'console.error("already running"); process.exit(3);\n');
    const res = await runDefaultUpdate(fakeCode, { env });
    assert.equal(res.ok, false);
    assert.equal(res.step, 'export');
    assert.equal(res.error, 'busy');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
