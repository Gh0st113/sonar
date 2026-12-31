import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../../plugin/core/config.mjs';
import { PALETTE, gaugeColor } from '../../plugin/core/gauge.mjs';
import { takeReading } from '../../plugin/core/quota-log.mjs';
import { earlyResetOf, freshQuotas, keptQuotas, mergeReading, pace } from '../../plugin/core/quotas.mjs';
import { gauges } from '../../plugin/core/view.mjs';
import { H, D, T0, FR, iso, q5, q7 } from './helpers.mjs';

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

// Issue #104: early window reset (% drops back to ~0 while resetsAt stays the same).
test('early reset (7d, issue #104): 90% -> 0% -> 60% turns green into orange (warn) and 66% into red (alert), perDay unchanged', () => {
  const end7 = iso(T0 + 2 * D); // Sun 10:00 -> Sun+7d 10:00, T0 = Fri 10:00 (2 d left)
  const resetAt = T0 - 2 * D;   // Wed 10:00 (4 d left at reset)
  const colorOf = (qs, now) => gaugeColor(gauges({ quotas: qs }, now, FR)[0]);

  // Baseline without early reset: 5/7 elapsed (~71.4%), 60% looks green (ok).
  const nominal = pace({ kind: 'seven_day', percentUsed: 60, resetsAt: end7 }, T0);
  assert.equal(nominal.level, 'ok');
  assert.equal(colorOf([{ kind: 'seven_day', percentUsed: 60, resetsAt: end7 }], T0), PALETTE.spare);

  // Sequence: 90% before reset -> 0% at Wed 10:00 -> 60% at Fri 10:00.
  const r1 = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 90, resetsAt: end7 }], resetAt - H), undefined, 'a');
  const r2 = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 0, resetsAt: end7 }], resetAt), r1, 'a');
  const r3 = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 60, resetsAt: end7 }], T0), r2, 'a');
  assert.equal(earlyResetOf(r2, 'seven_day', end7, resetAt, 'a'), resetAt);
  assert.equal(earlyResetOf(r3, 'seven_day', end7, T0, 'a'), resetAt);

  const live60 = freshQuotas([{ kind: 'seven_day', percentUsed: 60, resetsAt: end7 }], T0, r3, T0, 'a');
  assert.equal(live60[0].since, resetAt);
  const p60 = pace(live60[0], T0);
  assert.equal(p60.part, 0.5);
  assert.equal(p60.expected, 50);
  assert.equal(p60.ahead, 10);
  assert.equal(p60.level, 'warn');
  assert.equal(p60.perDay, 20);
  assert.equal(colorOf(live60, T0), PALETTE.ahead);

  // 66% at Fri 10:00: ahead = +16 > 15 -> alert (red).
  const live66 = freshQuotas([{ kind: 'seven_day', percentUsed: 66, resetsAt: end7 }], T0, r3, T0, 'a');
  assert.equal(pace(live66[0], T0).level, 'alert');
  assert.equal(colorOf(live66, T0), PALETTE.alert);
});

test('early reset (5h discriminating): 85% -> 2% at T0 - 1h (resets T0 + 3h), 35% at T0 is warn and 45% is alert', () => {
  const end5 = iso(T0 + 3 * H);
  const resetAt = T0 - H;
  // Without early reset: 2 h / 5 h = 40% elapsed -> 35% is ok (green).
  assert.equal(pace({ kind: 'five_hour', percentUsed: 35, resetsAt: end5 }, T0).level, 'ok');

  const r1 = mergeReading(takeReading([{ kind: 'five_hour', percentUsed: 85, resetsAt: end5 }], T0 - 2 * H), undefined, 'a');
  const r2 = mergeReading(takeReading([{ kind: 'five_hour', percentUsed: 2, resetsAt: end5 }], resetAt), r1, 'a');
  const r3 = mergeReading(takeReading([{ kind: 'five_hour', percentUsed: 35, resetsAt: end5 }], T0), r2, 'a');
  const q35 = freshQuotas([{ kind: 'five_hour', percentUsed: 35, resetsAt: end5 }], T0, r3, T0, 'a')[0];
  const p35 = pace(q35, T0);
  assert.equal(p35.part, 0.25);
  assert.equal(p35.ahead, 10);
  assert.equal(p35.level, 'warn');
  const q45 = freshQuotas([{ kind: 'five_hour', percentUsed: 45, resetsAt: end5 }], T0, r3, T0, 'a')[0];
  assert.equal(pace(q45, T0).level, 'alert');
});

test('early reset: grace period kept right after reset, small drops ignored, normal reset purges, second reset updates', () => {
  const end7 = iso(T0 + 4 * D);
  const end5 = iso(T0 + 3 * H);
  // Grace period right after early reset (f = 0 -> 100/7 for 7d, 20% for 5h).
  const p7Grace = pace({ kind: 'seven_day', percentUsed: 10, resetsAt: end7, since: T0 }, T0);
  assert.equal(p7Grace.part, 0);
  assert.ok(Math.abs(p7Grace.expected - 100 / 7) < 1e-9);
  assert.equal(p7Grace.level, 'ok');
  assert.equal(pace({ kind: 'seven_day', percentUsed: 20, resetsAt: end7, since: T0 }, T0).level, 'warn');
  assert.equal(pace({ kind: 'five_hour', percentUsed: 20, resetsAt: end5, since: T0 }, T0).level, 'ok');
  assert.equal(pace({ kind: 'five_hour', percentUsed: 26, resetsAt: end5, since: T0 }, T0).level, 'warn');

  // Small drops or thresholds not met: 50 -> 45, 15 -> 4, 90 -> 10 are ignored.
  for (const [prev, next] of [[50, 45], [15, 4], [90, 10]]) {
    const a = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: prev, resetsAt: end7 }], T0 - H), undefined, 'a');
    const b = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: next, resetsAt: end7 }], T0), a, 'a');
    assert.equal(earlyResetOf(b, 'seven_day', end7, T0, 'a'), undefined, `${prev} -> ${next}`);
  }

  // Normal reset (resets_at moved to the next week) purges earlyResets.
  const hi = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 90, resetsAt: end7 }], T0 - 2 * H), undefined, 'a');
  const er1 = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 0, resetsAt: end7 }], T0 - H), hi, 'a');
  assert.equal(earlyResetOf(er1, 'seven_day', end7, T0, 'a'), T0 - H);
  const nextEnd7 = iso(T0 + 11 * D);
  const nextWeek = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 0, resetsAt: nextEnd7 }], T0), er1, 'a');
  assert.equal(earlyResetOf(nextWeek, 'seven_day', nextEnd7, T0, 'a'), undefined);
  assert.equal(nextWeek.earlyResets, undefined);

  // Second early reset in the same week moves `since` forward.
  const mid = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 50, resetsAt: end7 }], T0 + H), er1, 'a');
  assert.equal(earlyResetOf(mid, 'seven_day', end7, T0 + H, 'a'), T0 - H);
  const er2 = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 0, resetsAt: end7 }], T0 + 2 * H), mid, 'a');
  assert.equal(earlyResetOf(er2, 'seven_day', end7, T0 + 2 * H, 'a'), T0 + 2 * H);
  const after2 = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 30, resetsAt: end7 }], T0 + 3 * H), er2, 'a');
  assert.equal(earlyResetOf(after2, 'seven_day', end7, T0 + 3 * H, 'a'), T0 + 2 * H);
  // Multi-session merge: an in-memory reading still on the 1st reset merged with a store carrying the 2nd keeps the 2nd (`Math.max`).
  const staleMem = { ...takeReading([{ kind: 'seven_day', percentUsed: 40, resetsAt: end7 }], T0 + 4 * H), earlyResets: { seven_day: { resets_at: end7, since: T0 - H } } };
  const reconciled = mergeReading(staleMem, er2, 'a');
  assert.equal(earlyResetOf(reconciled, 'seven_day', end7, T0 + 4 * H, 'a'), T0 + 2 * H);
  assert.equal(freshQuotas([{ kind: 'seven_day', percentUsed: 40, resetsAt: end7, since: T0 - H }], T0 + 4 * H, er2, T0 + 4 * H, 'a')[0].since, T0 + 2 * H);

  // Stale high `before` older than `selfEntry.since` (failed store write) does not shift `since` forward on a <= 5% measure.
  const lowAfterReset = { ...takeReading([{ kind: 'seven_day', percentUsed: 4, resetsAt: end7 }], T0), earlyResets: { seven_day: { resets_at: end7, since: T0 - H } } };
  const keptOrig = mergeReading(lowAfterReset, hi, 'a');
  assert.equal(earlyResetOf(keptOrig, 'seven_day', end7, T0, 'a'), T0 - H);

  // When a newer store reading replaces live in the same window, a newer `q.since` on live is kept over an older `n.since`.
  const newerStoreOlderReset = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 60, resetsAt: end7 }], T0 + 4 * H), er1, 'a');
  const mergedLive = freshQuotas([{ kind: 'seven_day', percentUsed: 30, resetsAt: end7, since: T0 + 2 * H }], T0 + 3 * H, newerStoreOlderReset, T0 + 4 * H, 'a');
  assert.equal(mergedLive[0].percentUsed, 60);
  assert.equal(mergedLive[0].since, T0 + 2 * H);
});

test('early reset: partial readings, bare counter without resets_at, account isolation and preservation', () => {
  const end7 = iso(T0 + 4 * D);
  const end5 = iso(T0 + 3 * H);

  // Partial reading (five_hour only) between 90% and 0% on seven_day preserves high and detects early reset.
  const r1 = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 90, resetsAt: end7 }], T0 - 2 * H), undefined, 'a');
  const partial = mergeReading(takeReading([{ kind: 'five_hour', percentUsed: 10, resetsAt: end5 }], T0 - H), r1, 'a');
  const r3 = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 0, resetsAt: end7 }], T0), partial, 'a');
  assert.equal(earlyResetOf(r3, 'seven_day', end7, T0, 'a'), T0);
  // Partial reading after an early reset preserves `since`.
  const partialAfter = mergeReading(takeReading([{ kind: 'five_hour', percentUsed: 20, resetsAt: end5 }], T0 + H), r3, 'a');
  assert.equal(earlyResetOf(partialAfter, 'seven_day', end7, T0 + H, 'a'), T0);

  // Counter without resets_at (e.g. Antigravity unused 5h window): does not purge open entry or crash.
  const bare = mergeReading({ ts: iso(T0 + 2 * H), five_hour: { pct: 0 }, seven_day: { pct: 15, resets_at: end7 } }, partialAfter, 'a');
  assert.equal(earlyResetOf(bare, 'seven_day', end7, T0 + 2 * H, 'a'), T0);

  // Account isolation: another account's reading never triggers or leaks earlyResets, and `compte` is preserved/never copied from `before`.
  const otherAcc = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 0, resetsAt: end7 }], T0), r1, 'b');
  assert.equal(otherAcc.compte, 'b');
  assert.equal(earlyResetOf(otherAcc, 'seven_day', end7, T0, 'b'), undefined);
  assert.equal(earlyResetOf(r3, 'seven_day', end7, T0, 'b'), undefined);
  // Account-less session (terminal) never inherits `before.compte` or `before.earlyResets`.
  const terminal = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 0, resetsAt: end7 }], T0), r1, undefined);
  assert.equal(terminal.compte, undefined);
  assert.equal(earlyResetOf(terminal, 'seven_day', end7, T0, undefined), undefined);
  // Self `earlyResets` already detected in memory survive even when `before` belongs to another account.
  const keptSelf = mergeReading(r3, { ...r1, compte: 'b' }, 'a');
  assert.equal(keptSelf.compte, 'a');
  assert.equal(earlyResetOf(keptSelf, 'seven_day', end7, T0, 'a'), T0);
});

test('early reset: silent session, startup/resume without `at`, cold session, clock set back, and non-mutation', () => {
  const end7 = iso(T0 + 4 * D);
  const resetAt = T0 - H;
  const r1 = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 90, resetsAt: end7 }], T0 - 2 * H), undefined, 'a');
  const rReset = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 2, resetsAt: end7 }], resetAt), r1, 'a');

  // Silent warm session (`at` before reset, live at 90%): newer reading with early reset replaces 90% with 2% + `since`.
  const live90 = Object.freeze([Object.freeze({ kind: 'seven_day', percentUsed: 90, resetsAt: end7 })]);
  const silent = freshQuotas(live90, T0 - 2 * H, rReset, T0, 'a');
  assert.equal(silent[0].percentUsed, 2);
  assert.equal(silent[0].since, resetAt);
  assert.equal(silent[0].readAt, resetAt);
  assert.equal(live90[0].since, undefined); // live never mutated

  // Startup / resume without `at` (`session.usage()` stale at 90%): replaced by 2% post-reset from store.
  const resumed = freshQuotas(live90, undefined, rReset, T0, 'a');
  assert.equal(resumed[0].percentUsed, 2);
  assert.equal(resumed[0].since, resetAt);
  assert.equal(resumed[0].readAt, resetAt);

  // Cold session (`keptQuotas`): carries `since`.
  const cold = keptQuotas(rReset, T0, 'a');
  assert.equal(cold.length, 1);
  assert.equal(cold[0].percentUsed, 2);
  assert.equal(cold[0].since, resetAt);

  // Clock set back: `r.ts > now` with `since <= now` is ignored; `beforeTs > currTs` ignores `before`.
  const futureReading = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 10, resetsAt: end7 }], T0 + H), rReset, 'a');
  assert.equal(earlyResetOf(futureReading, 'seven_day', end7, T0, 'a'), undefined);
  assert.deepEqual(keptQuotas(futureReading, T0, 'a'), []);

  const beforeInFuture = mergeReading(takeReading([{ kind: 'seven_day', percentUsed: 0, resetsAt: end7 }], T0 - 3 * H), r1, 'a');
  assert.equal(earlyResetOf(beforeInFuture, 'seven_day', end7, T0, 'a'), undefined);

  // Non-mutation of `r` and `before`.
  const frozenBefore = Object.freeze({ ...r1, seven_day: Object.freeze({ ...r1.seven_day }), earlyResets: Object.freeze({ seven_day: Object.freeze({ ...r1.earlyResets.seven_day }) }) });
  const frozenR = Object.freeze({ ts: iso(resetAt), seven_day: Object.freeze({ pct: 0, resets_at: end7 }) });
  const merged = mergeReading(frozenR, frozenBefore, 'a');
  assert.equal(earlyResetOf(merged, 'seven_day', end7, T0, 'a'), resetAt);
});
