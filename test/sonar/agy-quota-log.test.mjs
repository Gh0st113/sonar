import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { H, D, T0, iso, withTempDir, callTool, quota, useFakeHome } from './antigravity-helpers.mjs';
import {
  persistQuotaReadings, poolReadings, readQuotaLogHistory, updateLogPools,
} from '../../plugin/antigravity/lib/quota-log.mjs';
import { loadState, loadUserConfig, saveUserConfig } from '../../plugin/antigravity/lib/store.mjs';
import { buildSonarView } from '../../plugin/antigravity/lib/view.mjs';
import { PALETTE, gaugeColor } from '../../plugin/core/gauge.mjs';
import { MAX_LOG_SIZE } from '../../plugin/core/quota-log.mjs';

useFakeHome();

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

test('quota log: a reading stamped with a now ahead of the real clock (stepped back since) is still logged', async () => {
  await withTempDir((dir) => {
    const logPath = path.join(dir, 'quota-log.jsonl');
    const cfg = { quotaLog: true, quotaLogPath: logPath };
    // The caller measured with a clock ahead of the real one (NTP stepped it back since): the reading is
    // dated in the real future, but it is valid for the caller and must not be dropped as "from the future".
    const later = Date.now() + H;
    const groups = [{ id: 'gemini', quotas: [{ kind: 'five_hour', percentUsed: 12, resetsAt: iso(later + 2 * H) }] }];
    const res = persistQuotaReadings(groups, later, cfg, dir, dir);
    assert.equal(res.written, true);
    assert.match(fs.readFileSync(logPath, 'utf8'), /"pct":12/);
  });
});

test('quota log: a cached reading older than lines already on disk is not appended out of order', async () => {
  await withTempDir((dir) => {
    const logPath = path.join(dir, 'quota-log.jsonl');
    const cfg = { quotaLog: true, quotaLogPath: logPath };
    const base = Date.now() - 120_000;
    const line = (t, pct) => `${JSON.stringify({
      ts: iso(t), source: 'antigravity', pool: 'gemini', five_hour: { pct, resets_at: iso(base + 2 * H) },
    })}\n`;
    const text = line(base, 10) + line(base + 60_000, 20);
    fs.writeFileSync(logPath, text);
    const groups = [{ id: 'gemini', quotas: [{ kind: 'five_hour', percentUsed: 15, resetsAt: base + 2 * H }] }];
    const res = persistQuotaReadings(groups, base + 30_000, cfg, dir, dir);
    assert.equal(res.written, false);
    assert.equal(fs.readFileSync(logPath, 'utf8'), text);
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
    // The box in Settings too, unless a good path comes with it.
    assert.equal((await callTool('sonar_set_config', { quotaLog: true }, opts)).isError, true);
    assert.equal(loadUserConfig(dir).quotaLog, undefined);
    assert.equal((await callTool('sonar_set_config', { quotaLog: true, quotaLogPath: '' }, opts)).structuredContent.config.quotaLog, true);
    // An unrelated setting remains editable while the saved log is unusable.
    saveUserConfig({ quotaLog: true, quotaLogPath: '' }, dir);
    fs.writeFileSync(path.join(dir, 'quota-log.jsonl'), foreign);
    assert.equal((await callTool('sonar_set_config', { clock: '24h' }, opts)).isError, undefined);
    assert.equal(loadUserConfig(dir).clock, '24h');
    // Clearing a good custom path also checks the default it would fall back to.
    const good = path.join(dir, 'good.jsonl');
    saveUserConfig({ quotaLog: true, quotaLogPath: good }, dir);
    assert.equal((await callTool('sonar_set_config', { quotaLogPath: '' }, opts)).isError, true);
    assert.equal(loadUserConfig(dir).quotaLogPath, good);
    // Turning the log off does not require the old or default path to be writable.
    assert.equal((await callTool('sonar_set_config', { quotaLog: false, quotaLogPath: '' }, opts)).isError, undefined);
    assert.equal(loadUserConfig(dir).quotaLog, false);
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

test('early reset (issue #104): gemini pool turns orange without affecting 3p, quota-log.jsonl stays free of earlyResets', async () => {
  await withTempDir((dir) => {
    const logPath = path.join(dir, 'quota-log.jsonl');
    const cfg = { language: 'en', quotaLog: true, quotaLogPath: logPath };
    const end7 = T0 + 2 * D;
    const resetAt = T0 - 2 * D;
    const groups = (gPct, pPct) => [
      { id: 'gemini', name: 'Gemini', quotas: [quota('seven_day', gPct, end7)] },
      { id: '3p', name: 'Claude/GPT', quotas: [quota('seven_day', pPct, end7)] },
    ];

    persistQuotaReadings(groups(90, 50), resetAt - H, cfg, dir, dir);
    persistQuotaReadings(groups(0, 55), resetAt, cfg, dir, dir);
    persistQuotaReadings(groups(60, 60), T0, cfg, dir, dir);

    const state = loadState(dir);
    assert.equal(state.cachedReadings.gemini.earlyResets.seven_day.since, resetAt);
    assert.equal(state.cachedReadings['3p'].earlyResets?.seven_day?.since, undefined);

    const view = buildSonarView({
      groups: groups(60, 60),
      quotasFetchedAt: T0,
      cachedReadings: state.cachedReadings,
      model: 'gemini-4-neon',
    }, T0, cfg, 'en-US');
    const geminiWeek = view.allGauges.find((g) => g.key === 'seven_day');
    const thirdPartyWeek = view.secondaryGroups.find((g) => g.id === '3p').gauges.find((g) => g.key === 'seven_day');
    assert.equal(geminiWeek.level, 'warn');
    assert.equal(gaugeColor(geminiWeek), PALETTE.ahead);
    assert.equal(thirdPartyWeek.level, 'ok');
    assert.equal(gaugeColor(thirdPartyWeek), PALETTE.spare);

    // quota-log.jsonl schema stays intact: no `earlyResets` field written to disk, and gemini 0% reset line is logged.
    const logged = fs.readFileSync(logPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(logged.length, 6);
    assert.ok(logged.some((entry) => entry.pool === 'gemini' && entry.seven_day?.pct === 0));
    assert.ok(logged.every((entry) => !Object.hasOwn(entry, 'earlyResets')));
  });
});
