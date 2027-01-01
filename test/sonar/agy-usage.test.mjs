import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

import {
  H, D, T0, iso, withTempDir, callTool, quota, agyAnswer, bucket, useFakeHome,
} from './antigravity-helpers.mjs';
import { persistQuotaReadings, readQuotaLogHistory } from '../../plugin/antigravity/lib/quota-log.mjs';
import { USAGE_FILE, loadState, saveState, saveUserConfig } from '../../plugin/antigravity/lib/store.mjs';
import {
  fetchAgyUsage, measureInBackground, parseAgyUsage, parseStatusLineQuota, settleUsage,
} from '../../plugin/antigravity/lib/usage.mjs';
import { buildSonarView, detectModelGroup, selectActiveGroup } from '../../plugin/antigravity/lib/view.mjs';

useFakeHome();

test('parseAgyUsage: parses real agy usage --json output and filters 1970 epoch unused reset_time', () => {
  const raw = JSON.stringify({
    conversation_id: '',
    status: 'SUCCESS',
    num_turns: 0,
    usage: { total_tokens: 0 },
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            description: 'Gemini 4 Neon, Carbon, Hydrogen',
            buckets: [
              { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.84, reset_time: iso(T0 + 4 * D) },
              { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 0.77, reset_time: iso(T0 + 2 * H) },
            ],
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              { id: '3p-weekly', window: 'weekly', remaining_fraction: 0.95, reset_time: iso(T0 + 3 * D) },
              { id: '3p-5h', window: '5h', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
            ],
          },
        ],
      },
    },
  });
  const parsed = parseAgyUsage(raw, T0);
  assert.equal(parsed.groups.length, 2);
  assert.equal(parsed.groups[0].id, 'gemini');
  assert.equal(parsed.groups[1].id, '3p');

  const g5 = parsed.groups[0].quotas.find((q) => q.kind === 'five_hour');
  const g7 = parsed.groups[0].quotas.find((q) => q.kind === 'seven_day');
  assert.equal(g5.percentUsed, 23);
  assert.equal(g7.percentUsed, 16);

  // Floating-point drift guard: 1 - 0.93 = 0.06999999999999995 must round to exact 7, not 6.999...
  const exact7 = parseStatusLineQuota({ 'gemini-5h': { remaining_fraction: 0.93, reset_time: iso(T0 + 2 * H) } }, T0);
  assert.equal(exact7.groups[0].quotas[0].percentUsed, 7);

  // Unused 3p-5h has epoch 0 reset_time: resetsAt must be omitted so pace() shows 0%, not "reset".
  const c5 = parsed.groups[1].quotas.find((q) => q.kind === 'five_hour');
  assert.equal(c5.percentUsed, 0);
  assert.equal(c5.resetsAt, undefined);

  assert.equal(parseAgyUsage('not json'), undefined);
  assert.equal(parseAgyUsage({}), undefined);
});

test('parseStatusLineQuota & model group detection', () => {
  assert.equal(detectModelGroup('gemini-4-neon-xhigh'), 'gemini');
  assert.equal(detectModelGroup('Gemini 4 Argon (Medium)'), 'gemini');
  assert.equal(detectModelGroup('claude-opus-5-5'), '3p');
  assert.equal(detectModelGroup('gpt-5'), '3p');

  const parsed = parseStatusLineQuota({
    'gemini-weekly': { remaining_fraction: 0.6, reset_time: iso(T0 + 3 * D) },
    'gemini-5h': { remaining_fraction: 0.8, reset_time: iso(T0 + 2 * H) },
    '3p-weekly': { remaining_fraction: 0.9, reset_time: iso(T0 + 4 * D) },
  }, T0);
  assert.equal(parsed.groups.length, 2);
  assert.equal(selectActiveGroup(parsed.groups, 'claude-sonnet-5-5').id, '3p');
  assert.equal(selectActiveGroup(parsed.groups, 'gemini-4-neon').id, 'gemini');

  // Proto3 drops remaining_fraction 0.0: a window with only a future reset_time (or disabled) is exhausted.
  const exhausted = parseStatusLineQuota({
    'gemini-5h': { reset_time: iso(T0 + 2 * H) },
    'gemini-weekly': { disabled: true },
    '3p-5h': { reset_time: iso(T0 - H) },
  }, T0);
  assert.deepEqual(exhausted.groups.map((g) => g.id), ['gemini']);
  assert.deepEqual(exhausted.groups[0].quotas.map((q) => [q.kind, q.percentUsed]), [['five_hour', 100], ['seven_day', 100]]);

  // A fraction written as text is a fraction, and one that cannot be read is not an exhausted window.
  const one = (entry) => parseStatusLineQuota({ 'gemini-5h': entry }, T0)?.groups[0].quotas[0];
  const later = iso(T0 + 2 * H);
  assert.equal(one({ remaining_fraction: '0.9', reset_time: later }).percentUsed, 10);
  assert.equal(one({ remaining_fraction: '0', reset_time: later }).percentUsed, 100);
  assert.equal(one({ remaining_fraction: null, reset_time: later }).percentUsed, 100);
  for (const bad of ['n/a', '', {}]) assert.equal(one({ remaining_fraction: bad, reset_time: later }), undefined);
  // The same for a percentage.
  assert.equal(one({ used_percentage: '40', reset_time: later }).percentUsed, 40);
  assert.equal(one({ percentUsed: 40, reset_time: later }).percentUsed, 40);
  assert.equal(one({ used_percentage: 'n/a', reset_time: later }), undefined);
  // Reset times in seconds or milliseconds, as a number or as text; an impossible one is left out.
  for (const t of [T0 / 1000, T0, String(T0 / 1000), String(T0)]) assert.equal(one({ remaining_fraction: 0.5, reset_time: t }).resetsAt, iso(T0));
  for (const t of [0, '0', -5, 1e300, 'soon']) assert.equal(one({ remaining_fraction: 0.5, reset_time: t }).resetsAt, undefined);
  // A counter named like a built-in property has no known length: a figure, no pace.
  const odd = buildSonarView({ groups: [{ id: 'gemini', quotas: [{ kind: 'constructor', percentUsed: 40, resetsAt: later }] }], quotasFetchedAt: T0, model: 'gemini-4-neon' }, T0, { language: 'en' });
  assert.deepEqual([odd.allGauges[0].value, odd.allGauges[0].elapsed], ['40%', undefined]);
});

test('fetchAgyUsage: disables agy auto-updater without duplicate env keys and caches result', async () => {
  await withTempDir(async (dir) => {
    const saved = Object.entries(process.env).filter(([k]) => k.toUpperCase() === 'AGY_CLI_DISABLE_AUTO_UPDATE');
    for (const [k] of saved) delete process.env[k];
    process.env.agy_cli_disable_auto_update = 'false';
    let call;
    try {
      const sample = {
        data: {
          groups: [{
            name: 'Gemini Models',
            buckets: [{ id: 'g-5h', name: 'Five Hour Limit Remaining', remaining_fraction: 0.75, reset_time: '2026-12-08T17:00:00Z' }],
          }],
        },
      };
      const res = await fetchAgyUsage({
        force: true,
        dataDir: dir,
        now: T0,
        runExec: async (bin, args, opts) => {
          call = { bin, args, opts };
          return { stdout: JSON.stringify(sample) };
        },
      });
      assert.equal(res.fromCache, false);
      assert.equal(res.groups.length, 1);
      assert.equal(res.groups[0].quotas[0].percentUsed, 25);
    } finally {
      delete process.env.agy_cli_disable_auto_update;
      for (const [k, v] of saved) process.env[k] = v;
    }
    assert.deepEqual(call.args, ['usage', '--json']);
    assert.equal(call.opts.windowsHide, true);
    assert.equal(call.opts.timeout, 10_000);
    assert.equal(call.opts.maxBuffer, 2 * 1024 * 1024);
    assert.equal(call.opts.env.AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
    const matchingKeys = Object.keys(call.opts.env).filter((k) => k.toUpperCase() === 'AGY_CLI_DISABLE_AUTO_UPDATE');
    assert.deepEqual(matchingKeys, ['AGY_CLI_DISABLE_AUTO_UPDATE']);
    const cached = loadState(dir, USAGE_FILE);
    assert.equal(cached.usage.fetchedAt, T0);
    assert.equal(cached.usage.groups.length, 1);
  });
});

test('settleUsage: a dip under 2 points in the same window is not a drop, anything else goes through', () => {
  const settled = (before, after) => settleUsage(
    { groups: [{ id: 'gemini', quotas: [after] }], fetchedAt: T0 }, { groups: [{ id: 'gemini', quotas: [before] }] },
  ).groups[0].quotas[0];
  const w = T0 + 3 * D;
  const before = quota('seven_day', 92.86, w);
  // Measured on a real account: 92.86, 92.2, 92.86… The reset time also moves by a minute.
  assert.deepEqual(settled(before, quota('seven_day', 92.2, w + 60_000)), before);
  assert.deepEqual(settled(before, quota('seven_day', 92.86, w - 60_000)), before);
  assert.equal(settled(before, quota('seven_day', 92.9, w)).percentUsed, 92.9);
  assert.equal(settled(before, quota('seven_day', 90.86, w)).percentUsed, 90.86);
  assert.equal(settled(before, quota('seven_day', 0, w)).percentUsed, 0);
  assert.equal(settled(before, quota('seven_day', 92, w + 7 * D)).percentUsed, 92);
  assert.equal(settled(quota('five_hour', 1), quota('five_hour', 0)).percentUsed, 0);
  // The lower counter has not opened the window yet: no reset time. Once the window is over, that is a new one.
  assert.equal(settled(quota('five_hour', 0.6, T0 + H), quota('five_hour', 0)).percentUsed, 0.6);
  assert.equal(settled(quota('five_hour', 0.6, T0 - H), quota('five_hour', 0)).percentUsed, 0);
  // Or the higher one leaves it out (measured: 7 with no reset time, 6.31 with one, in turn).
  assert.deepEqual(settled(quota('five_hour', 7), quota('five_hour', 6.31, T0 + H)), quota('five_hour', 7, T0 + H));
  assert.deepEqual(settled(quota('five_hour', 6.31, T0 + H), quota('five_hour', 7)), quota('five_hour', 7, T0 + H));
  assert.deepEqual(settled(quota('five_hour', 7), quota('five_hour', 1, T0 + H)), quota('five_hour', 1, T0 + H));
  assert.equal(settled(before, quota('five_hour', 92.2, w)).percentUsed, 92.2);
  for (const prev of [undefined, {}, { groups: 1 }, { groups: [null, { id: 'gemini', quotas: 'x' }] }]) {
    assert.equal(settleUsage({ groups: [{ id: 'gemini', quotas: [before] }] }, prev).groups[0].quotas[0].percentUsed, 92.86);
  }
});

test('fetchAgyUsage: alternating answers give one steady series in the cache and the log; a reset is logged at once', async () => {
  await withTempDir(async (dir) => {
    const cfg = { quotaLog: true };
    const measure = async (used, now) => {
      const usage = await fetchAgyUsage({
        force: true, dataDir: dir, now,
        runExec: agyAnswer([{ name: 'Gemini Models', buckets: [bucket('gemini-weekly', used, T0 + 3 * D)] }]),
      });
      persistQuotaReadings(usage.groups, usage.fetchedAt, cfg, dir, dir);
      // What the caller gets is what the other processes will read.
      const { fromCache, ...answer } = usage;
      assert.equal(fromCache, false);
      assert.deepEqual(JSON.parse(JSON.stringify(answer)), loadState(dir, USAGE_FILE).usage);
      return usage.groups[0].quotas[0].percentUsed;
    };
    const shown = [];
    for (const [i, used] of [92.86, 92.2, 92.86, 92.2, 93.1, 1].entries()) shown.push(await measure(used, T0 + i * 60_000));
    const log = readQuotaLogHistory(cfg, 40, dir, 'gemini', dir).entries;
    assert.deepEqual(shown, [92.86, 92.86, 92.86, 92.86, 93.1, 1]);
    assert.deepEqual(log.map((l) => [l.ts, l.seven_day.pct]), [[iso(T0), 92.86], [iso(T0 + 240_000), 93.1], [iso(T0 + 300_000), 1]]);

    // Two processes measured: the later figures stay.
    await measure(5, T0 + 200_000);
    assert.equal(loadState(dir, USAGE_FILE).usage.fetchedAt, T0 + 300_000);
    assert.equal(loadState(dir).cachedReadings.gemini.seven_day.pct, 1);
    assert.equal(readQuotaLogHistory(cfg, 40, dir, 'gemini', dir).entries.length, 3);
  });
});

test('pool ids: gemini and 3p stay, a sub-pool gets the same id everywhere, whatever the order', () => {
  const at = T0 + 2 * H;
  const groups = [
    { name: 'Gemini Models', buckets: [bucket('gemini-weekly', 1, at), bucket('gemini-5h', 1, at)] },
    { name: 'Claude and GPT models', buckets: [bucket('3p-weekly', 2, at), bucket('3p-5h', 2, at)] },
    { name: 'Gemini Image', buckets: [bucket('gemini-image-daily', 3, at), bucket('gemini_image_weekly', 3, at)] },
    { name: 'A Gemini preview', buckets: [bucket('x-weekly', 4, at)] },
    { name: 'Another', buckets: [bucket('gemini-daily', 5, at)] },
  ];
  const ids = (list) => Object.fromEntries(parseAgyUsage({ groups: list }, T0).groups.map((g) => [g.name, g.id]));
  const expected = { 'Gemini Models': 'gemini', 'Claude and GPT models': '3p', 'Gemini Image': 'gemini-image', 'A Gemini preview': 'gemini-a-gemini-preview', Another: 'gemini-another' };
  assert.deepEqual(ids(groups), expected);
  assert.deepEqual(ids([...groups].reverse()), expected);
  const twins = parseAgyUsage({ groups: [groups[0], groups[0], groups[0]] }, T0).groups.map((g) => g.id);
  assert.equal(new Set(twins).size, 3);

  const cli = parseStatusLineQuota({
    'gemini-weekly': {}, 'gemini-image-weekly': bucket('', 3, at), 'gemini-5h': bucket('', 1, at), 'gemini-daily': bucket('', 9, at),
    'claude-5h': bucket('', 2, at), weekly: bucket('', 5, at),
  }, T0);
  assert.deepEqual(cli.groups.map((g) => [g.id, g.quotas.length]), [['gemini-image', 1], ['gemini', 2], ['3p', 1], ['default', 1]]);
});

test('clock set back after a measurement: agy is asked again, and the new measurement replaces the one from the future', async () => {
  await withTempDir(async (dir) => {
    const now = Date.now();
    const ahead = { fetchedAt: now + H, groups: [{ id: 'gemini', quotas: [quota('five_hour', 80, now + 2 * H)] }] };
    saveState({ usage: ahead }, dir, USAGE_FILE);
    saveState({ cachedReadings: { gemini: { ts: iso(now + H), pool: 'gemini', five_hour: { pct: 80 } } } }, dir);
    const usage = await fetchAgyUsage({ dataDir: dir, now, runExec: agyAnswer([{ name: 'Gemini Models', buckets: [bucket('gemini-5h', 30, now + 2 * H)] }]) });
    assert.equal(usage.fromCache, false);
    persistQuotaReadings(usage.groups, usage.fetchedAt, {}, dir, dir);
    assert.equal(loadState(dir, USAGE_FILE).usage.fetchedAt, now);
    assert.equal(loadState(dir).cachedReadings.gemini.five_hour.pct, 30);
  });
});

test('measureInBackground: one attempt at a time, also when agy fails, and none without the lock', async () => {
  await withTempDir((dir) => {
    let started = 0;
    let lastChild;
    const start = (bin, args, opts) => {
      started++;
      assert.equal(bin, process.execPath);
      assert.ok(fs.existsSync(args[0]) && args[0].endsWith('refresh-usage.mjs'));
      assert.equal(args[1], `--data-dir=${dir}`);
      assert.deepEqual([opts.detached, opts.windowsHide, opts.stdio], [true, true, 'ignore']);
      lastChild = new EventEmitter();
      lastChild.unref = () => {};
      return lastChild;
    };
    const go = (ms, minAge) => { measureInBackground(dir, T0 + ms, minAge, start); return started; };
    fs.writeFileSync(path.join(dir, '.lock'), 'other');
    assert.equal(go(0), 0);
    fs.rmSync(path.join(dir, '.lock'));
    assert.equal(go(0), 1);
    // A launch failure arrives as an async 'error' event, which try/catch cannot see: the host must not crash.
    assert.doesNotThrow(() => lastChild.emit('error', Object.assign(new Error('EAGAIN'), { code: 'EAGAIN' })));
    // Nothing was measured (agy failed), yet the attempt counts.
    assert.equal(go(59_000), 1);
    assert.equal(go(14_000, 15_000), 1);
    assert.equal(go(16_000, 15_000), 2);
    assert.equal(go(76_000), 3);
    saveState({ usage: { groups: [], fetchedAt: T0 + 130_000 } }, dir, USAGE_FILE);
    assert.equal(go(140_000), 3);
    // Another process measured or tried while this one waited for the lock: still one attempt.
    saveState({ usage: { groups: [], fetchedAt: T0 + 140_005 } }, dir, USAGE_FILE);
    assert.equal(go(140_000), 3);
    // A date in the future does not stop the measurements.
    saveState({ usage: { groups: [], fetchedAt: Date.now() + H } }, dir, USAGE_FILE);
    assert.equal(go(140_000), 4);
    assert.doesNotThrow(() => measureInBackground(dir, T0 + H, undefined, () => { throw new Error('no process'); }));
  });
});

test('fetchAgyUsage: after a failure agy is left alone for a minute, unless asked for', async () => {
  await withTempDir(async (dir) => {
    let runs = 0;
    const failing = async () => { runs++; throw Object.assign(new Error('x'), { code: 'ENOENT' }); };
    const ask = (now, given) => fetchAgyUsage({ dataDir: dir, now, runExec: failing, ...given });
    const start = Date.now() - 10 * 60_000;
    const first = await ask(start);
    assert.deepEqual([runs, first.error], [1, 'agy CLI not found']);
    const again = await ask(start + 10_000);
    assert.deepEqual([runs, again.error, again.groups], [1, 'agy CLI not found', []]);
    await ask(start + 20_000, { force: true });
    assert.equal(runs, 2);
    await ask(start + 81_000);
    assert.equal(runs, 3);
    // An answer that holds no figure is a failure too.
    const empty = { runExec: async () => { runs++; return { stdout: '{"status":"SUCCESS"}' }; } };
    assert.equal((await ask(start + 142_000, empty)).error, 'agy usage failed (unreadable answer)');
    await ask(start + 152_000, empty);
    assert.equal(runs, 4);
  });
});

test('fetchAgyUsage: one agy at a time, a forced refresh joins the measurement under way', async () => {
  await withTempDir(async (dir) => {
    const ends = [];
    const runExec = () => new Promise((_, reject) => { ends.push(() => reject(Object.assign(new Error('x'), { code: 'ENOENT' }))); });
    const ask = (force) => fetchAgyUsage({ dataDir: dir, runExec, force });
    const all = [ask(false), ask(true), ask(false)];
    assert.equal(ends.length, 1);
    ends[0]();
    await Promise.all(all);
    const next = ask(true);
    assert.equal(ends.length, 2);
    ends[1]();
    await next;
    // A locked or half-written agy fails at once, before any wait: the next measurement still starts.
    let runs = 0;
    const atOnce = () => { runs += 1; throw Object.assign(new Error('x'), { code: 'EBUSY' }); };
    for (let i = 0; i < 2; i++) await fetchAgyUsage({ dataDir: dir, runExec: atOnce, force: true });
    assert.equal(runs, 2);
  });
});

test('SONAR_AGY_BIN naming a .cmd or .bat file: the error says what to change', async () => {
  await withTempDir(async (dir) => {
    const back = process.env.SONAR_AGY_BIN;
    const failing = async (code) => (await fetchAgyUsage({ force: true, dataDir: dir, runExec: async () => { throw Object.assign(new Error(), { code }); } })).error;
    try {
      process.env.SONAR_AGY_BIN = path.join(dir, 'agy.exe');
      assert.equal(await failing('EINVAL'), 'agy usage failed (EINVAL)');
      for (const name of ['agy.cmd', 'AGY.BAT']) {
        process.env.SONAR_AGY_BIN = path.join(dir, name);
        fs.writeFileSync(process.env.SONAR_AGY_BIN, '@echo off\r\n');
        const clear = 'agy not started: SONAR_AGY_BIN must name agy.exe, not a .cmd or .bat file';
        assert.equal(await failing('EINVAL'), clear);
        assert.equal(await failing(1), 'agy usage failed (1)');
        // The real thing, on the only system where Node refuses these files.
        if (process.platform !== 'win32') continue;
        saveUserConfig({ language: 'en' }, dir);
        assert.equal((await callTool('sonar_open', { forceRefresh: true }, { dataDir: dir, homeDir: dir })).structuredContent.usage.error, clear);
        saveUserConfig({ language: 'fr' }, dir);
        assert.equal(
          (await callTool('sonar_open', { forceRefresh: true }, { dataDir: dir, homeDir: dir })).structuredContent.usage.error,
          'agy non lancé : SONAR_AGY_BIN doit désigner agy.exe, pas un fichier .cmd ni .bat',
        );
      }
    } finally {
      if (back === undefined) delete process.env.SONAR_AGY_BIN;
      else process.env.SONAR_AGY_BIN = back;
    }
  });
});
