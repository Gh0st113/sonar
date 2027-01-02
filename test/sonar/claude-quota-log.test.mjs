import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_LOG_SIZE, takeReading } from '../../plugin/core/quota-log.mjs';
import { appendReading, historyEntries, lastReading, updateLog } from '../../plugin/claude/quota-log.mjs';
import { H, T0, q5 } from './helpers.mjs';

test('quota log: one line only when the % or the reset time changes', () => {
  const r = (p5, p7, h7 = '2026-11-01T10:00:00Z', ts = T0) => takeReading([q5(p5, 2 * H), { kind: 'seven_day', percentUsed: p7, resetsAt: h7 }], ts);
  const a = appendReading('', r(10, 40));
  assert.equal(a.split('\n').length, 2); // one line + newline
  assert.equal(appendReading(a, r(10, 40, undefined, T0 + 60_000)), undefined); // same figures, other time: nothing
  const b = appendReading(a, r(11, 40));
  assert.equal(b.split('\n').filter(Boolean).length, 2);
  assert.equal(appendReading(b, r(11, 40, '2026-11-08T10:00:00Z')).split('\n').filter(Boolean).length, 3); // reset moved
  // A window that disappears is a change.
  assert.ok(appendReading(b, takeReading([q5(11, 2 * H)], T0)));
  // File with no trailing newline, or a damaged last line (cut write): compare against the last readable line.
  assert.equal(appendReading(a.trimEnd(), r(12, 40)).split('\n').filter(Boolean).length, 2);
  assert.equal(appendReading(`${a}{"ts":"2026-`, r(10, 40)), undefined);
  assert.equal(lastReading('pas du json\n\n'), undefined);
  assert.equal(appendReading('x', undefined), undefined);
});

test('quota log: archive when the append would exceed 3 MiB, never for an unchanged reading', () => {
  const r = (p) => takeReading([q5(p, 2 * H)], T0);
  const lineOf = (p) => `${JSON.stringify(r(p))}\n`;
  assert.deepEqual(updateLog('', r(1)), { text: lineOf(1) });
  assert.equal(updateLog(lineOf(1), r(1)), undefined);
  // Just under the limit: the append would exceed it → archive the old text, the log restarts from the new line.
  const full = `${'#'.repeat(MAX_LOG_SIZE - lineOf(1).length - 10)}\n${lineOf(1)}`;
  assert.deepEqual(updateLog(full, r(2)), { archive: full, text: lineOf(2) });
  // Full but nothing new: no archive, no duplicate in a fresh log.
  assert.equal(updateLog(full, r(1)), undefined);
  // A short log stays in place.
  assert.deepEqual(updateLog(lineOf(1), r(2)), { text: lineOf(1) + lineOf(2) });
});

test('quota log history: last entries oldest first, damaged lines and unreadable windows skipped, limit kept', () => {
  const line = (p5, p7, ts = T0) => JSON.stringify({ ts: new Date(ts).toISOString(), five_hour: { pct: p5 }, seven_day: { pct: p7 } });
  const text = [line(10, 40), line(20, 50, T0 + 60_000), line(30, 60, T0 + 120_000)].join('\n') + '\n';
  // Oldest first, all readings kept.
  assert.deepEqual(historyEntries(text).map((e) => e.five_hour.pct), [10, 20, 30]);
  // Read backward: the limit keeps the LAST entries, still oldest first.
  assert.deepEqual(historyEntries(text, 2).map((e) => e.five_hour.pct), [20, 30]);
  // Damaged lines, empty lines, lines without ts or without a readable window: skipped.
  const messy = `${line(10, 40)}\n{"ts":"2026-\n\n{"noTs":true}\n${JSON.stringify({ ts: new Date(T0).toISOString(), other: 1 })}\n${line(30, 60, T0 + 120_000)}\n`;
  assert.deepEqual(historyEntries(messy).map((e) => e.five_hour.pct), [10, 30]);
  // A window without a numeric pct does not make the line readable, but the other window does.
  const half = `${JSON.stringify({ ts: new Date(T0).toISOString(), five_hour: { pct: 'x' }, seven_day: { pct: 55 } })}\n${line(30, 60, T0 + 60_000)}\n`;
  assert.deepEqual(historyEntries(half).map((e) => e.seven_day.pct), [55, 60]);
  // Nothing readable: no entries.
  assert.deepEqual(historyEntries(''), []);
  assert.deepEqual(historyEntries('pas du json\n'), []);
  assert.deepEqual(historyEntries(undefined), []);
});
