import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../../plugin/core/config.mjs';
import { takeReading } from '../../plugin/core/quota-log.mjs';
import { freshQuotas, keptQuotas, pace } from '../../plugin/core/quotas.mjs';
import { H, D, T0, iso, q5, q7 } from './helpers.mjs';

test('7d pace: on time, ahead, well ahead', () => {
  // mid-window (3.5 d elapsed): expected 50 %
  assert.equal(pace(q7(50, 3.5 * D), T0).level, 'ok');
  assert.equal(pace(q7(55, 3.5 * D), T0).level, 'ok'); // expected + 5: still ok
  assert.equal(pace(q7(56, 3.5 * D), T0).level, 'warn');
  assert.equal(pace(q7(65, 3.5 * D), T0).level, 'warn'); // expected + 15
  assert.equal(pace(q7(66, 3.5 * D), T0).level, 'alert');
  assert.equal(pace(q7(10, 3.5 * D), T0).level, 'ok'); // behind: ok
});

test('pace: adjustable thresholds', () => {
  const loose = readConfig({ paceWarn: 10, paceAlert: 30, quotaWarn: 80, quotaAlert: 95 });
  assert.equal(pace(q7(58, 3.5 * D), T0, loose).level, 'ok');
  assert.equal(pace(q7(75, 3.5 * D), T0, loose).level, 'warn');
  assert.equal(pace(q7(81, 3.5 * D), T0, loose).level, 'alert');
  assert.equal(pace(q7(79, 0.2 * D), T0, loose).level, 'ok');
});

test('pace: absolute thresholds 70 and 90 even when on time', () => {
  assert.equal(pace(q7(69, 0.2 * D), T0).level, 'ok');
  assert.equal(pace(q7(70, 0.2 * D), T0).level, 'warn');
  assert.equal(pace(q7(90, 0.2 * D), T0).level, 'alert');
});

test('pace: window start (f = 0), the grace period avoids a false alert', () => {
  const r = pace(q7(10, 7 * D), T0);
  assert.equal(r.part, 0);
  assert.ok(Math.abs(r.expected - 100 / 7) < 1e-9);
  assert.equal(r.level, 'ok');
  assert.equal(pace(q5(20, 5 * H), T0).level, 'ok'); // 5 h: 1 h of grace = 20 %
  assert.equal(pace(q5(26, 5 * H), T0).level, 'warn');
});

test('pace: reset right now or in the past', () => {
  assert.equal(pace(q5(40, 0), T0).wasReset, true);
  assert.equal(pace(q5(40, -60_000), T0).wasReset, true);
  assert.equal(pace(q5(40, 1), T0).part, 1 - 1 / (5 * H));
});

test('per-day budget (7 d), « reste » under a day, exhausted at 100 %', () => {
  assert.equal(pace(q7(40, 3 * D), T0).perDay, 20);
  const r = pace(q7(80, 12 * H), T0);
  assert.equal(r.perDay, undefined);
  assert.equal(r.left, 20);
  const e = pace(q7(100, 2 * D), T0);
  assert.equal(e.exhausted, true);
  assert.equal(e.perDay, undefined);
  assert.equal(e.level, 'alert');
  assert.equal(pace(q5(30, 2 * H), T0).perDay, undefined); // no per-day budget for 5 h
});

test('unknown quota (gateway: spend_limit) or no date: absolute thresholds only', () => {
  const r = pace({ kind: 'spend_limit', percentUsed: 75, resetsAt: iso(T0 + 10 * D) }, T0);
  assert.equal(r.expected, undefined);
  assert.equal(r.level, 'warn');
  assert.equal(pace({ kind: 'five_hour', percentUsed: 75 }, T0).level, 'warn');
  assert.equal(pace(undefined, T0), undefined);
  assert.equal(pace({ kind: 'five_hour', percentUsed: NaN }, T0), undefined);
});

// Cold session (issue #33): the last reading is kept, surfaced as a minimum while its window runs.
test('kept reading: windows still running only, clock and account checked', () => {
  const r = { ts: iso(T0 - 2 * H), compte: 'a', ...takeReading([q5(87, 2 * H), q7(47, 3 * D)], T0 - 2 * H) };
  // Both windows run: both, marked with the reading's time.
  assert.deepEqual(keptQuotas(r, T0, 'a').map(q => [q.kind, q.percentUsed, q.keptAt]), [['five_hour', 87, T0 - 2 * H], ['seven_day', 47, T0 - 2 * H]]);
  // 5 h reset, week running: the week only; both reset: nothing.
  assert.deepEqual(keptQuotas(r, T0 + 2 * H, 'a').map(q => q.kind), ['seven_day']);
  assert.deepEqual(keptQuotas(r, T0 + 3 * D, 'a'), []);
  // Other `compte`: nothing; unknown `compte` on one side (terminal): accepted.
  assert.deepEqual(keptQuotas(r, T0, 'b'), []);
  assert.equal(keptQuotas(r, T0, undefined).length, 2);
  assert.equal(keptQuotas({ ...r, compte: undefined }, T0, 'a').length, 2);
  // Reading dated in the future (clock set back), absent, damaged, no reset time: nothing.
  assert.deepEqual(keptQuotas(r, T0 - 3 * H, 'a'), []);
  for (const x of [undefined, null, 'x', {}, { ts: 'n/a', five_hour: { pct: 1, resets_at: iso(T0 + H) } }, { ts: iso(T0), five_hour: { pct: 1 } }]) {
    assert.deepEqual(keptQuotas(x, T0, 'a'), []);
  }
});

// Silent warm session (issue #35): a more recent reading from another session replaces the live value.
test('fresh quotas: a more recent reading from the same account taken window by window, else the live value', () => {
  const live = [q5(40, 3 * H), q7(20, 3 * D), { kind: 'spend_limit', percentUsed: 5 }];
  // Same windows as the live ones (reset at the same moment, within a few seconds).
  const fresh = { ...takeReading([q5(75, 3 * H + 30_000), q7(30, 3 * D)], T0 - H), compte: 'a' };
  const seen = (l) => l.map(q => [q.kind, q.percentUsed, q.readAt]);
  // More recent, same `compte`: 5 h and week from the reading, read at its time; the budget stays live.
  assert.deepEqual(seen(freshQuotas(live, T0 - 3 * H, fresh, T0, 'a')), [['five_hour', 75, T0 - H], ['seven_day', 30, T0 - H], ['spend_limit', 5, T0 - 3 * H]]);
  assert.ok(freshQuotas(live, T0 - 3 * H, fresh, T0, 'a').every(q => q.keptAt === undefined));
  // Unknown `compte` on one side: taken; other `compte`: the live value.
  assert.equal(freshQuotas(live, T0 - 3 * H, fresh, T0, undefined)[0].percentUsed, 75);
  assert.equal(freshQuotas(live, T0 - 3 * H, { ...fresh, compte: undefined }, T0, 'a')[0].percentUsed, 75);
  assert.deepEqual(seen(freshQuotas(live, T0 - 3 * H, fresh, T0, 'b')).map(x => x[1]), [40, 20, 5]);
  // Older or same instant (the session's own reading): the live value.
  assert.deepEqual(seen(freshQuotas(live, T0 - H, fresh, T0, 'a')).map(x => x[1]), [40, 20, 5]);
  assert.deepEqual(seen(freshQuotas(live, T0 - 30 * 60_000, fresh, T0, 'a')).map(x => x[1]), [40, 20, 5]);
  // Reading's 5 h reset, week running: week from the reading, live 5 h.
  assert.deepEqual(seen(freshQuotas(live, T0 - 3 * H, fresh, T0 + 3 * H + 60_000, 'a')).map(x => x[1]), [40, 30, 5]);
  // More recent reading but of an older 5 h window (reset 2 h before the live one's): live 5 h.
  const older = { ...takeReading([q5(90, H), q7(30, 3 * D)], T0 - H), compte: 'a' };
  assert.deepEqual(seen(freshQuotas(live, T0 - 3 * H, older, T0, 'a')).map(x => x[1]), [40, 30, 5]);
  // No measurement time (quotas carried over at startup): any valid reading wins; the remaining live one has no age.
  assert.deepEqual(seen(freshQuotas(live, undefined, fresh, T0, 'a')), [['five_hour', 75, T0 - H], ['seven_day', 30, T0 - H], ['spend_limit', 5, undefined]]);
  assert.deepEqual(freshQuotas(live, undefined, undefined, T0, 'a'), live);
  // Same window but lower % (reading from before the resume): the live one; next window, even if lower: the reading.
  const lower = { ...takeReading([q5(30, 3 * H), q7(30, 3 * D)], T0 - H), compte: 'a' };
  assert.deepEqual(seen(freshQuotas(live, undefined, lower, T0, 'a')).map(x => x[1]), [40, 30, 5]);
  const following = { ...takeReading([q5(10, 8 * H)], T0 - H), compte: 'a' };
  assert.equal(freshQuotas(live, T0 - 3 * H, following, T0, 'a')[0].percentUsed, 10);
  // Live without a reset time: the more recent reading wins, even lower.
  assert.equal(freshQuotas([{ kind: 'five_hour', percentUsed: 90 }], T0 - 3 * H, following, T0, 'a')[0].percentUsed, 10);
  assert.deepEqual(freshQuotas(live, undefined, fresh, T0, 'b'), live);
  assert.deepEqual(seen(freshQuotas(live, T0 - 3 * H, undefined, T0, 'a')).map(x => x[1]), [40, 20, 5]);
});
