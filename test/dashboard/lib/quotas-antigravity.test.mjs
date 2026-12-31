// Antigravity weekly quotas: latest reading, window, and early reset. Synthetic readings.
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weeklyQuotas } from '../../../plugin/dashboard/lib/quotas-antigravity.mjs';

const t = s => Date.parse(`2026-12-${s}:00Z`);
const NOW = t('18T12:00'), RESET = '20T16:00'; // window opened on Dec 13 at 16:00
const reading = (when, pct, resetAt = RESET, quota = 'gemini') => (
  { quota, t: t(when), pct, resetAt: resetAt && t(resetAt) }
);
const compute = (...readings) => weeklyQuotas(readings, NOW);
const startOf = (...readings) => compute(...readings)[0].debut;
const OPEN = '2026-12-13T16:00:00.000Z';

test('latest % as recorded, and 7-day window; each quota tracked separately', () => {
  assert.deepEqual(compute(
    reading('14T09:00', 10), reading('17T09:00', 80, '21T08:00', '3p'), reading('15T09:00', 12.34),
  ), [
    {
      quota: '3p', pct: 80, remise: '2026-12-21T08:00:00.000Z', debut: '2026-12-14T08:00:00.000Z',
      vuLe: '2026-12-17T09:00:00.000Z',
    },
    {
      quota: 'gemini', pct: 12.34, remise: '2026-12-20T16:00:00.000Z', debut: OPEN,
      vuLe: '2026-12-15T09:00:00.000Z',
    },
  ]);
  assert.deepEqual(compute(), []);
});

test('out-of-order readings sorted; a future-dated reading does not hide others', () => {
  const [q] = compute(reading('16T09:00', 30), reading('15T09:00', 20), reading('19T09:00', 99));
  assert.equal(q.pct, 30);
});

test('scheduled reset: new window, even after a small drop', () => {
  const [q] = compute(reading('12T09:00', 1.4, '13T15:00'), reading('13T16:05', 0));
  assert.deepEqual([q.pct, q.debut], [0, OPEN]);
});

test('at 0%, reset date advances on each reading: window start follows without an early reset', () => {
  assert.equal(
    startOf(reading('13T10:00', 0, '20T10:00'), reading('13T10:30', 0, '20T10:30'), reading('13T16:00', 0.1)),
    OPEN,
  );
});

test('early reset with same scheduled date: counter restarts from the drop', () => {
  const before = reading('16T09:00', 70), after = reading('16T09:10', 0);
  assert.equal(startOf(before, after), '2026-12-16T09:10:00.000Z');
  // Rest of the window keeps that start
  const [q] = compute(before, after, reading('17T09:00', 8), reading('18T09:00', 15));
  assert.deepEqual([q.pct, q.debut], [15, '2026-12-16T09:10:00.000Z']);
  // Found at 0 after a long gap: nobody used it, restarting from there remains accurate
  assert.equal(startOf(reading('14T09:00', 70), reading('16T09:00', 0)), '2026-12-16T09:00:00.000Z');
  // Near 0 shortly after the previous reading
  assert.equal(startOf(before, reading('16T09:30', 4)), '2026-12-16T09:30:00.000Z');
});

test('drop with unknown time: start is null, never an invented date', () => {
  assert.equal(startOf(reading('14T09:00', 60), reading('16T09:00', 25)), null);
  assert.equal(startOf(reading('14T09:00', 60), reading('16T09:00', 3)), null);
  // Partial recalculation: neither a full reset nor a reliable pace
  assert.equal(startOf(reading('16T09:00', 72), reading('16T09:10', 60)), null);
  // Unknown until the next window
  assert.equal(startOf(reading('14T09:00', 60), reading('16T09:00', 25), reading('17T09:00', 30)), null);
});

test('drop under 5 points: never mistaken for an early reset', () => {
  assert.equal(startOf(reading('16T09:00', 40), reading('16T09:10', 35.1)), OPEN);
  assert.equal(startOf(reading('16T09:00', 3), reading('16T09:10', 0)), OPEN);
  assert.equal(startOf(reading('16T09:00', 40), reading('16T09:10', 35)), null);
});

test('glitchy reading followed by recovery: ignored', () => {
  const [q] = compute(reading('16T09:00', 40), reading('16T09:10', 0), reading('16T09:20', 40.2));
  assert.deepEqual([q.pct, q.debut], [40.2, OPEN]);
});

test('reading without reset date: window continues; never dated means unknown start', () => {
  const [q] = compute(reading('16T09:00', 40), reading('16T10:00', 41, null));
  assert.deepEqual([q.pct, q.remise, q.debut], [41, '2026-12-20T16:00:00.000Z', OPEN]);
  const [undated] = compute(reading('16T09:00', 40, null), reading('16T10:00', 41, null));
  assert.deepEqual([undated.pct, undated.remise, undated.debut], [41, null, null]);
  // Date eventually arrives: start becomes known, even after a drop seen without a date
  const [dated] = compute(reading('08T09:00', 80, null), reading('14T09:00', 30, null), reading('15T09:00', 35));
  assert.deepEqual([dated.pct, dated.debut], [35, OPEN]);
  // Past the scheduled end, an undated reading no longer belongs to the old window
  const [after] = compute(reading('12T09:00', 40, '13T16:00'), reading('14T09:00', 2, null));
  assert.deepEqual([after.pct, after.remise, after.debut], [2, null, null]);
});
