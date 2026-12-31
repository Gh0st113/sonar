// Tests for plan week start (week.mjs): default cycle, configured cycles, and invalid values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCycle, createCycle, DEFAULT_CYCLE } from '../../../plugin/dashboard/lib/week.mjs';

const defaultCycle = createCycle(parseCycle(undefined));
const cycleOf = value => createCycle(parseCycle(value));

test('default: Sunday 10:00 UTC, as before', () => {
  assert.deepEqual(parseCycle(undefined), DEFAULT_CYCLE);
  assert.equal(defaultCycle.weekStart('2026-11-15T09:59:59Z'), '2026-11-08');
  assert.equal(defaultCycle.weekStart('2026-11-15T10:00:00Z'), '2026-11-15');
});

test('default: a Wednesday falls on the preceding Sunday', () => {
  assert.equal(defaultCycle.weekStart('2026-11-18T12:00:00Z'), '2026-11-15');
});

test('default: reset instant = Sunday 10:00 UTC', () => {
  assert.equal(defaultCycle.startInstant('2026-11-15'), Date.parse('2026-11-15T10:00:00Z'));
});

test('Monday 08:00 UTC: 07:59 belongs to the previous Monday, 08:00 to the new one', () => {
  const c = cycleOf({ day: 'lundi', hourUTC: '08:00' });
  // 2026-11-16 is a Monday
  assert.equal(c.weekStart('2026-11-16T07:59:59Z'), '2026-11-09');
  assert.equal(c.weekStart('2026-11-16T08:00:00Z'), '2026-11-16');
  assert.equal(c.weekStart('2026-11-18T12:00:00Z'), '2026-11-16');
  assert.equal(c.startInstant('2026-11-16'), Date.parse('2026-11-16T08:00:00Z'));
});

test('English and French day names, any casing: same normalized result', () => {
  assert.deepEqual(
    parseCycle({ day: 'Monday', hourUTC: '08:00' }),
    parseCycle({ day: 'lundi', hourUTC: '08:00' }),
  );
  assert.deepEqual(parseCycle({ day: 'SUNDAY', hourUTC: '10:00' }), DEFAULT_CYCLE);
  assert.equal(parseCycle({ day: ' samedi ', hourUTC: '10:00' }).dayNum, 6);
  assert.equal(parseCycle({ day: 'saturday', hourUTC: '10:00' }).day, 'samedi');
});

test('minutes accepted: starts at 17:30 sharp', () => {
  const c = cycleOf({ day: 'mardi', hourUTC: '17:30' });
  assert.equal(c.weekStart('2026-11-17T17:29:59Z'), '2026-11-10');
  assert.equal(c.weekStart('2026-11-17T17:30:00Z'), '2026-11-17');
  assert.equal(c.startInstant('2026-11-17'), Date.parse('2026-11-17T17:30:00Z'));
});

test('Saturday 23:30 UTC (Sunday in Paris): week key is the UTC date, Saturday', () => {
  const c = cycleOf({ day: 'samedi', hourUTC: '23:30' });
  // 2026-11-21 is a Saturday; 2026-11-22 00:10 UTC is already Sunday in Paris but stays in Saturday's week
  assert.equal(c.weekStart('2026-11-22T00:10:00Z'), '2026-11-21');
  assert.equal(c.weekStart('2026-11-21T23:29:59Z'), '2026-11-14');
  assert.equal(c.weekStart('2026-11-21T23:30:00Z'), '2026-11-21');
});

test('invalid values: clear error, never a silent fallback', () => {
  assert.throws(() => parseCycle({ day: 'lunid', hourUTC: '08:00' }), /"day"/);
  assert.throws(() => parseCycle({ day: 'lundi', hourUTC: '8h' }), /"hourUTC"/);
  assert.throws(() => parseCycle({ day: 'lundi', hourUTC: '25:00' }), /"hourUTC"/);
  assert.throws(() => parseCycle({ day: 'lundi', hourUTC: '8:00' }), /"hourUTC"/);
  assert.throws(() => parseCycle({ hourUTC: '08:00' }), /"day"/);
  assert.throws(() => parseCycle({ day: 'constructor', hourUTC: '08:00' }), /"day"/);
  assert.throws(() => parseCycle('lundi'), /must be an object/);
  assert.throws(() => parseCycle(null), /must be an object/);
});
