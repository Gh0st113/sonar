import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_LOG_SIZE, takeReading } from '../../plugin/core/quota-log.mjs';
import { appendReading, lastReading, updateLog } from '../../plugin/claude/quota-log.mjs';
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
