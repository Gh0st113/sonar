// Reading the sonar plugin's Antigravity quota log. Run: node --test
import '../../clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { isSafeLogPath } from '../../../../plugin/antigravity/lib/settings.mjs';
import { weeklyQuotas } from '../../../../plugin/dashboard/lib/quotas-antigravity.mjs';
import {
  isAllowedLogPath, quotasFile, readingFromLine, readQuotas, sonarDir,
} from '../../../../plugin/dashboard/lib/sources/antigravity-quotas.mjs';

const LINE = {
  ts: '2026-12-16T09:00:00.000Z', source: 'antigravity', pool: 'gemini',
  five_hour: { pct: 90, resets_at: '2026-12-16T12:00:00Z' },
  seven_day: { pct: 12.5, resets_at: '2026-12-20T16:00:00Z' },
};
const PARSED = {
  quota: 'gemini', t: Date.parse(LINE.ts), pct: 12.5, resetAt: Date.parse(LINE.seven_day.resets_at),
};

test('weekly window only; a "presence" line is a real reading', () => {
  assert.deepEqual(readingFromLine(LINE), PARSED);
  assert.deepEqual(readingFromLine({ ...LINE, presence: true }), PARSED);
  assert.deepEqual(readingFromLine({ ...LINE, seven_day: { pct: 0 } }), { ...PARSED, pct: 0, resetAt: null });
});

test('discarded: other source, missing quota, missing date, invalid weekly %', () => {
  for (const fields of [
    { source: undefined }, { source: 'claude-code' }, { pool: undefined }, { pool: '' }, { ts: 'yesterday' }, { ts: 5 },
    { seven_day: undefined }, { seven_day: { pct: null } }, { seven_day: { pct: '12' } }, { seven_day: { pct: -1 } },
    { seven_day: { pct: 101 } },
  ]) assert.equal(readingFromLine({ ...LINE, ...fields }), null, JSON.stringify(fields));
  assert.equal(readingFromLine(null), null);
});

test('missing log: no readings; truncated line: skipped and reported, others kept', t => {
  const home = mkdtempSync(join(tmpdir(), 'conso-quotas-'));
  const errors = t.mock.method(console, 'error', () => {});
  try {
    assert.deepEqual(readQuotas(home), []);
    assert.equal(errors.mock.callCount(), 0);
    const dir = join(home, '.gemini', 'sonar');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'quota-log.jsonl'), `${JSON.stringify(LINE)}\r\n\n{"ts":"2026-12-16T09:0`);
    assert.deepEqual(readQuotas(home), [PARSED]);
    assert.match(errors.mock.calls[0].arguments[0], /1 unreadable line\(s\)/);
    // Log opened then saved by a Windows editor: first line is still read
    writeFileSync(join(dir, 'quota-log.jsonl'), `\uFEFF${JSON.stringify(LINE)}\n`);
    assert.deepEqual(readQuotas(home), [PARSED]);
    assert.equal(errors.mock.callCount(), 1);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// Disposable home whose sonar config.json holds `content` (raw text); returns the chosen file
function pickWith(content, { env = {}, dir = ['.gemini', 'sonar'] } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'conso-quotas-'));
  try {
    mkdirSync(join(home, ...dir), { recursive: true });
    if (content !== null) writeFileSync(join(home, ...dir, 'config.json'), content);
    const f = quotasFile(home, typeof env === 'function' ? env(home) : env);
    // Platform separator only: a leftover "\" in a path on Linux or macOS is a bug, caught here
    const toSlashes = p => p.split(sep).join('/');
    return toSlashes(f).replace(toSlashes(home), '<home>');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
const DEFAULT_PATH = '<home>/.gemini/sonar/quota-log.jsonl';
const setting = quotaLogPath => JSON.stringify({ language: 'fr', quotaLogPath });

test('quota log: env var, then sonar plugin setting, then default location', () => {
  const abs = process.platform === 'win32' ? 'D:/logs/q.jsonl' : '/logs/q.jsonl';
  assert.equal(pickWith(setting(abs), { env: { SONAR_AGY_QUOTA_LOG: ' /v/q.jsonl ' } }), '/v/q.jsonl');
  assert.equal(pickWith(setting(abs)), abs);
  assert.equal(pickWith(setting(` ${abs} `)), abs);
  assert.equal(pickWith(setting('~/my/q.jsonl')), '<home>/my/q.jsonl');
  assert.equal(pickWith(setting('~\\q.jsonl')), '<home>/q.jsonl');
  assert.equal(pickWith(setting('~\\my\\q.jsonl')), '<home>/my/q.jsonl');
  assert.equal(pickWith(setting(abs.replace('/q', '\\q'))), abs);
  assert.equal(pickWith(`\uFEFF${setting('~/q.jsonl')}`), '<home>/q.jsonl');
  assert.equal(pickWith(null), DEFAULT_PATH);
  for (const broken of ['', '{', 'null', '[]', '"text"', '{}']) assert.equal(pickWith(broken), DEFAULT_PATH, broken);
  for (const rejected of ['', '  ', 5, null, ['~/q.jsonl'], '//server/q.jsonl', '\\\\server\\q.jsonl', 'q.jsonl',
    './q.jsonl', '~', '~other/q.jsonl', '~/q.txt', '~/q\0.jsonl']) {
    assert.equal(pickWith(setting(rejected)), DEFAULT_PATH, JSON.stringify(rejected));
  }
});

test('quota log: SONAR_DATA_DIR relocates settings and log, except relative or plugin_data', () => {
  const dir = ['sonar-elsewhere'];
  const env = home => ({ SONAR_DATA_DIR: join(home, ...dir) });
  assert.equal(pickWith('{}', { env, dir }), '<home>/sonar-elsewhere/quota-log.jsonl');
  assert.equal(pickWith(setting('~/q.jsonl'), { env, dir }), '<home>/q.jsonl');
  for (const ignored of ['', 'relative', '${PLUGIN_DATA}', join(tmpdir(), 'plugin_data', 'sonar')])
    assert.equal(sonarDir('/me', { SONAR_DATA_DIR: ignored }), join('/me', '.gemini', 'sonar'), ignored);
});

test('isAllowedLogPath: matches sonar plugin isSafeLogPath', () => {
  const paths = [
    '~/q.jsonl', '~\\q.jsonl', '~q.jsonl', '/q.jsonl', '//h/q.jsonl', '\\\\h\\q.jsonl', '/\\h/q.jsonl', 'C:/q.jsonl',
    'c:\\d\\Q.JSONL', 'C:q.jsonl', 'C:/a.txt:q.jsonl', 'q.jsonl', '../q.jsonl', '/q.txt', '/q.jsonl/', '/a\0.jsonl',
    '~', '/', ' ~/q.jsonl ', '\t/q.jsonl', ' //h/q.jsonl',
  ];
  for (const platform of ['win32', 'darwin', 'linux']) for (const p of paths)
    assert.equal(isAllowedLogPath(p, platform), isSafeLogPath(p, platform), `${platform} ${JSON.stringify(p)}`);
});

test('rotated archives (#137): read oldest first, deduplicate carried-over baselines, and survive missing active log',
  t => {
    const home = mkdtempSync(join(tmpdir(), 'conso-quotas-rot-'));
    const errors = t.mock.method(console, 'error', () => {});
    try {
      const dir = join(home, 'custom');
      mkdirSync(dir, { recursive: true });
      const active = join(dir, 'agy.jsonl');
      const env = { SONAR_AGY_QUOTA_LOG: active };
      const line = (ts, pool, pct, resets = '2026-12-20T16:00:00Z', extra = {}) => JSON.stringify({
        ts, source: 'antigravity', pool, seven_day: { pct, resets_at: resets }, ...extra,
      });

      // First archive: early reset on gemini (70 -> 0) and a baseline + presence line on 3p
      writeFileSync(join(dir, 'agy.2026-12-16T091500Z.jsonl'), [
        line('2026-12-16T09:00:00.000Z', 'gemini', 70),
        line('2026-12-16T09:10:00.000Z', 'gemini', 0),
        line('2026-12-16T09:05:00.000Z', '3p', 40, '2026-12-21T08:00:00Z'),
        line('2026-12-16T09:14:00.000Z', '3p', 40, '2026-12-21T08:00:00Z', { presence: true }),
      ].join('\n') + '\n');

      // Second archive: gemini advances, then records a single glitchy dip (15 -> 0) right before rotating
      writeFileSync(join(dir, 'agy.2026-12-17T100000Z.jsonl'), [
        // Carried-over baselines from first archive
        line('2026-12-16T09:05:00.000Z', '3p', 40, '2026-12-21T08:00:00Z'),
        line('2026-12-16T09:10:00.000Z', 'gemini', 0),
        line('2026-12-17T09:00:00.000Z', 'gemini', 15),
        line('2026-12-17T09:50:00.000Z', 'gemini', 0),
      ].join('\n') + '\n');

      // Active log: carries over 3p (40%) and gemini's pre-rotation line (0%), then recovers to 15.4%
      writeFileSync(active, [
        line('2026-12-16T09:05:00Z', '3p', 40, '2026-12-21T08:00:00.000Z'),
        line('2026-12-17T09:50:00.000Z', 'gemini', 0),
        line('2026-12-17T10:05:00.000Z', 'gemini', 15.4),
      ].join('\n') + '\n');

      // Non-matching sibling files are ignored
      writeFileSync(join(dir, 'agy.notes.jsonl'), line('2026-12-15T00:00:00Z', 'gemini', 99));
      writeFileSync(join(dir, 'other.2026-12-16T091500Z.jsonl'), line('2026-12-15T00:00:00Z', 'gemini', 98));

      const readings = readQuotas(home, env);
      assert.equal(errors.mock.callCount(), 0);
      assert.deepEqual(
        readings.filter(r => r.quota === 'gemini').map(r => r.pct),
        [70, 0, 15, 0, 15.4],
      );
      assert.deepEqual(
        readings.filter(r => r.quota === '3p').map(r => [r.pct, new Date(r.t).toISOString()]),
        [[40, '2026-12-16T09:05:00.000Z'], [40, '2026-12-16T09:14:00.000Z']],
      );

      // End-to-end with weeklyQuotas: the Dec 16 early reset is preserved while the Dec 17 glitchy dip does not
      // self-confirm from its carried-over baseline line
      const summary = weeklyQuotas(readings, Date.parse('2026-12-18T12:00:00Z'));
      assert.deepEqual(summary, [
        {
          quota: '3p', pct: 40, remise: '2026-12-21T08:00:00.000Z', debut: '2026-12-14T08:00:00.000Z',
          vuLe: '2026-12-16T09:14:00.000Z',
        },
        {
          quota: 'gemini', pct: 15.4, remise: '2026-12-20T16:00:00.000Z', debut: '2026-12-16T09:10:00.000Z',
          vuLe: '2026-12-17T10:05:00.000Z',
        },
      ]);

      // An unreadable archive warns without discarding the other archives or the active log
      const trapArchive = join(dir, 'agy.2026-12-16T200000Z.jsonl');
      mkdirSync(trapArchive);
      assert.equal(readQuotas(home, env).length, readings.length);
      assert.equal(errors.mock.callCount(), 1);
      assert.match(errors.mock.calls[0].arguments[0], /WARNING: Antigravity quotas unreadable/);
      rmSync(trapArchive, { recursive: true, force: true });

      // Missing active file still returns readings from the rotated archives silently
      rmSync(active);
      assert.deepEqual(
        readQuotas(home, env).filter(r => r.quota === 'gemini').map(r => r.pct),
        [70, 0, 15, 0],
      );
      assert.equal(errors.mock.callCount(), 1);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
