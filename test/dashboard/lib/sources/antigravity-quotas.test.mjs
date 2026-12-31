// Reading the sonar plugin's Antigravity quota log. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { isSafeLogPath } from '../../../../plugin/antigravity/lib/settings.mjs';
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
