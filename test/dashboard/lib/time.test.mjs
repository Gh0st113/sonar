// Unit tests for lib/time.mjs: Paris DST transitions (summer/winter), year rollover, and invalid dates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MINUTE_MS, HOUR_MS, DAY_MS, WEEK_MS,
  iso, utcDay, noon, parisDay, parisHour, parisToUtc, parisDateTimeToUtc,
} from '../../../plugin/dashboard/lib/time.mjs';

test('constants and simple helpers (iso, utcDay, noon, parisDay, parisHour)', () => {
  assert.equal(MINUTE_MS, 60_000);
  assert.equal(HOUR_MS, 3_600_000);
  assert.equal(DAY_MS, 86_400_000);
  assert.equal(WEEK_MS, 7 * 86_400_000);
  const t = Date.parse('2026-12-31T23:30:00Z');
  assert.equal(iso(t), '2026-12-31T23:30:00.000Z');
  assert.equal(utcDay(t), '2026-12-31');
  assert.equal(parisDay(t), '2027-01-01');
  assert.equal(parisHour(t), 0); // not 24
  assert.equal(parisHour('2026-12-31T22:59:59Z'), 23);
  assert.equal(parisHour(t, 'Asia/Kolkata'), 5);
  assert.equal(parisDay('2026-12-31T22:59:59Z'), '2026-12-31');
  assert.equal(noon('2026-06-15'), Date.parse('2026-06-15T12:00:00Z'));
});

test('spring-forward DST in Paris (2026-03-29: 01:59 CET -> 03:00 CEST, 02:30 nonexistent)', () => {
  // Before 01:00Z (02:00 CET) = UTC+1; from 01:00Z (03:00 CEST) = UTC+2
  assert.equal(parisDay('2026-03-28T22:59:59Z'), '2026-03-28');
  assert.equal(parisDay('2026-03-28T23:00:00Z'), '2026-03-29');

  // parisToUtc from 2026-03-28T23:30Z (00:30 Paris on 29/03): 02:30 does not exist within 24 h -> null
  const prevEve = Date.parse('2026-03-28T23:30:00Z');
  assert.equal(parisToUtc(prevEve, 1, 30), Date.parse('2026-03-29T00:30:00Z'));
  assert.equal(parisToUtc(prevEve, 2, 30), null);
  assert.equal(parisToUtc(prevEve, 3, 0), Date.parse('2026-03-29T01:00:00Z'));
  // 04:00 Paris is only 3 h 30 after 00:30 Paris (the night is only 23 h long)
  assert.equal(parisToUtc(prevEve, 4, 0), Date.parse('2026-03-29T02:00:00Z'));

  // From 00:45Z (01:45 CET), the 24 h window reaches 02:30 the next day (30/03, CEST = UTC+2)
  assert.equal(parisToUtc(Date.parse('2026-03-29T00:45:00Z'), 2, 30), Date.parse('2026-03-30T00:30:00Z'));

  // parisDateTimeToUtc on 2026-03-29
  const base = Date.parse('2026-03-28T12:00:00Z');
  assert.equal(parisDateTimeToUtc(base, 3, 29, 1, 30), Date.parse('2026-03-29T00:30:00Z'));
  assert.equal(parisDateTimeToUtc(base, 3, 29, 2, 30), null);
  assert.equal(parisDateTimeToUtc(base, 3, 29, 3, 0), Date.parse('2026-03-29T01:00:00Z'));
  assert.equal(parisDateTimeToUtc(base, 3, 29, 12, 0), Date.parse('2026-03-29T10:00:00Z'));
});

test('fall-back DST in Paris (2026-10-25: 02:59 CEST -> 02:00 CET, ambiguous hour)', () => {
  // 00:30Z = 02:30 CEST (1st occurrence); 01:30Z = 02:30 CET (2nd occurrence)
  const beforeFirst = Date.parse('2026-10-24T22:00:00Z');
  const betweenBoth = Date.parse('2026-10-25T00:45:00Z');
  assert.equal(parisToUtc(beforeFirst, 2, 30), Date.parse('2026-10-25T00:30:00Z'));
  assert.equal(parisToUtc(betweenBoth, 2, 30), Date.parse('2026-10-25T01:30:00Z'));

  const prevDay = Date.parse('2026-10-24T12:00:00Z');
  assert.equal(parisDateTimeToUtc(prevDay, 10, 25, 2, 30), Date.parse('2026-10-25T00:30:00Z'));
  assert.equal(parisDateTimeToUtc(betweenBoth, 10, 25, 2, 30), Date.parse('2026-10-25T01:30:00Z'));
  assert.equal(parisDateTimeToUtc(prevDay, 10, 25, 12, 0), Date.parse('2026-10-25T11:00:00Z'));
});

test('year rollover (2026-12-31 evening UTC -> 2027-01-01 Paris)', () => {
  // Base still in 2026 UTC and 2026 Paris -> target 2027-01-01 00:30 Paris = 2026-12-31T23:30:00Z
  assert.equal(
    parisDateTimeToUtc(Date.parse('2026-12-29T10:00:00Z'), 1, 1, 0, 30),
    Date.parse('2026-12-31T23:30:00Z'),
  );
  // Base already on 2027-01-01 in Paris (00:15) but still on 2026-12-31 in UTC (23:15Z)
  assert.equal(
    parisDateTimeToUtc(Date.parse('2026-12-31T23:15:00Z'), 1, 1, 0, 30),
    Date.parse('2026-12-31T23:30:00Z'),
  );
  // 2027-01-01 00:15 already passed at 23:15Z: no longer within the next 14 days -> null
  assert.equal(parisDateTimeToUtc(Date.parse('2026-12-31T23:15:00Z'), 1, 1, 0, 15), null);
});

test('impossible dates, out-of-range hours, and 14-day window', () => {
  const base = Date.parse('2026-02-25T10:00:00Z');
  assert.equal(parisDateTimeToUtc(base, 2, 30, 12, 0), null); // Feb 30 impossible
  assert.equal(parisDateTimeToUtc(base, 2, 29, 12, 0), null); // 2026 not a leap year
  assert.equal(parisDateTimeToUtc(Date.parse('2028-02-25T10:00:00Z'), 2, 29, 12, 0),
    Date.parse('2028-02-29T11:00:00Z')); // 2028 leap year
  assert.equal(parisDateTimeToUtc(base, 13, 1, 12, 0), null);
  assert.equal(parisDateTimeToUtc(base, 3, 0, 12, 0), null);
  assert.equal(parisDateTimeToUtc(base, 3, 2, 25, 0), null);
  assert.equal(parisToUtc(base, 25, 0), null);
  // Beyond 14 days -> null
  assert.equal(parisDateTimeToUtc(base, 3, 12, 12, 0), null);
  // Unreadable string on noon
  assert.equal(Number.isNaN(noon('not-a-date')), true);
});

test('America/New_York (#98): March/November DST and year rollover', () => {
  const ny = 'America/New_York';
  // Year rollover: 2027-01-01T03:30Z = 2026-12-31 22:30 EST in New York
  assert.equal(parisDay('2027-01-01T03:30:00Z', ny), '2026-12-31');
  assert.equal(parisDay('2027-01-01T05:00:00Z', ny), '2027-01-01');
  assert.equal(
    parisDateTimeToUtc(Date.parse('2027-01-01T03:00:00Z'), 12, 31, 23, 30, ny),
    Date.parse('2027-01-01T04:30:00Z'),
  );
  assert.equal(
    parisDateTimeToUtc(Date.parse('2027-01-01T03:00:00Z'), 1, 1, 0, 30, ny),
    Date.parse('2027-01-01T05:30:00Z'),
  );

  // Spring 2026-03-08: 01:59 EST (06:59Z) -> 03:00 EDT (07:00Z), 02:30 nonexistent -> null
  const beforeMarch = Date.parse('2026-03-08T05:30:00Z'); // 00:30 EST
  assert.equal(parisToUtc(beforeMarch, 1, 30, ny), Date.parse('2026-03-08T06:30:00Z'));
  assert.equal(parisToUtc(beforeMarch, 2, 30, ny), null);
  assert.equal(parisToUtc(beforeMarch, 3, 0, ny), Date.parse('2026-03-08T07:00:00Z'));
  const marchBase = Date.parse('2026-03-07T12:00:00Z');
  assert.equal(parisDateTimeToUtc(marchBase, 3, 8, 1, 30, ny), Date.parse('2026-03-08T06:30:00Z'));
  assert.equal(parisDateTimeToUtc(marchBase, 3, 8, 2, 30, ny), null);
  assert.equal(parisDateTimeToUtc(marchBase, 3, 8, 3, 0, ny), Date.parse('2026-03-08T07:00:00Z'));

  // Fall 2026-11-01: 01:59 EDT (05:59Z) -> 01:00 EST (06:00Z), 01:30 repeated (05:30Z then 06:30Z)
  const beforeNov = Date.parse('2026-11-01T04:00:00Z'); // 00:00 EDT
  const betweenBoth = Date.parse('2026-11-01T05:45:00Z'); // 01:45 EDT (after 1st 01:30, before 2nd 01:30)
  assert.equal(parisToUtc(beforeNov, 1, 30, ny), Date.parse('2026-11-01T05:30:00Z'));
  assert.equal(parisToUtc(betweenBoth, 1, 30, ny), Date.parse('2026-11-01T06:30:00Z'));
  assert.equal(
    parisDateTimeToUtc(Date.parse('2026-10-31T12:00:00Z'), 11, 1, 1, 30, ny),
    Date.parse('2026-11-01T05:30:00Z'),
  );
  assert.equal(parisDateTimeToUtc(betweenBoth, 11, 1, 1, 30, ny), Date.parse('2026-11-01T06:30:00Z'));
});

test('half-hour, quarter-hour, and extreme time zones (#98): Kolkata, Kathmandu, Kiritimati', () => {
  // Asia/Kolkata (+05:30)
  assert.equal(parisDay('2026-06-15T18:30:00Z', 'Asia/Kolkata'), '2026-06-16');
  assert.equal(
    parisToUtc(Date.parse('2026-06-15T04:00:00Z'), 10, 0, 'Asia/Kolkata'),
    Date.parse('2026-06-15T04:30:00Z'),
  );
  assert.equal(
    parisDateTimeToUtc(Date.parse('2026-06-14T12:00:00Z'), 6, 15, 10, 0, 'Asia/Kolkata'),
    Date.parse('2026-06-15T04:30:00Z'),
  );

  // Asia/Kathmandu (+05:45)
  assert.equal(parisDay('2026-06-15T18:15:00Z', 'Asia/Kathmandu'), '2026-06-16');
  assert.equal(
    parisToUtc(Date.parse('2026-06-15T04:00:00Z'), 10, 0, 'Asia/Kathmandu'),
    Date.parse('2026-06-15T04:15:00Z'),
  );
  assert.equal(
    parisDateTimeToUtc(Date.parse('2026-06-14T12:00:00Z'), 6, 15, 10, 0, 'Asia/Kathmandu'),
    Date.parse('2026-06-15T04:15:00Z'),
  );

  // Pacific/Kiritimati (+14:00): 2026-12-31T10:00Z is already 2027-01-01 00:00 local
  assert.equal(parisDay('2026-12-31T09:59:59Z', 'Pacific/Kiritimati'), '2026-12-31');
  assert.equal(parisDay('2026-12-31T10:00:00Z', 'Pacific/Kiritimati'), '2027-01-01');
  assert.equal(
    parisToUtc(Date.parse('2026-12-31T09:00:00Z'), 0, 30, 'Pacific/Kiritimati'),
    Date.parse('2026-12-31T10:30:00Z'),
  );
  assert.equal(
    parisDateTimeToUtc(Date.parse('2026-12-31T09:00:00Z'), 1, 1, 0, 30, 'Pacific/Kiritimati'),
    Date.parse('2026-12-31T10:30:00Z'),
  );
});

test('parisToUtc 25 h day and NaN / non-integer guard (#98)', () => {
  // 25 h day in America/New_York (2026-11-01): at 00:00:30 EDT (04:00:30Z), the next 00:00 is 24 h 59 m 30 s
  // later (2026-11-02T05:00:00Z, EST)
  assert.equal(
    parisToUtc(Date.parse('2026-11-01T04:00:30Z'), 0, 0, 'America/New_York'),
    Date.parse('2026-11-02T05:00:00Z'),
  );
  // NaN or non-integer inputs -> null without throwing RangeError
  const base = Date.parse('2026-06-15T10:00:00Z');
  assert.equal(parisToUtc(NaN, 12, 0), null);
  assert.equal(parisToUtc(base, NaN, 0), null);
  assert.equal(parisToUtc(base, 12, NaN), null);
  assert.equal(parisToUtc(base, 12.5, 0), null);
  assert.equal(parisDateTimeToUtc(NaN, 6, 16, 12, 0), null);
  assert.equal(parisDateTimeToUtc(base, NaN, 16, 12, 0), null);
  assert.equal(parisDateTimeToUtc(base, 6, NaN, 12, 0), null);
  assert.equal(parisDateTimeToUtc(base, 6, 16, NaN, 0), null);
  assert.equal(parisDateTimeToUtc(base, 6, 16, 12, NaN), null);
  assert.equal(parisDateTimeToUtc(base, 6.5, 16, 12, 0), null);
});
