import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../../plugin/core/config.mjs';
import { deadline, clockTime, formatCost, pct } from '../../plugin/core/format.mjs';
import { FR, EN } from './helpers.mjs';

test('formats by language and clock', () => {
  assert.equal(pct(34), '34');
  assert.equal(pct(33.6), '34');
  assert.equal(pct(0.5, FR), '0,5');
  assert.equal(pct(0.5, EN), '0.5');
  assert.equal(pct(9.96, FR), '10');
  assert.equal(pct(9.96, EN), '10');
  assert.equal(pct(9.95, EN), '10');
  assert.equal(pct(9.94, FR), '9,9');
  assert.equal(pct(9.9, EN), '9.9');
  assert.equal(formatCost(1.234, FR), '1,23 $');
  assert.equal(formatCost(1.234, EN), '$1.23');
  const now = new Date(2026, 9, 27, 10, 0).getTime();
  assert.equal(deadline(new Date(2026, 9, 27, 14, 5).getTime(), now, FR), '14:05');
  assert.equal(deadline(new Date(2026, 10, 2, 9, 0).getTime(), now, FR), 'lun. 09:00');
  assert.equal(deadline(new Date(2026, 10, 2, 9, 0).getTime(), now, EN), 'Mon 09:00');
  const us = readConfig({ language: 'en', clock: '12h' });
  assert.equal(clockTime(new Date(2026, 9, 27, 14, 5).getTime(), us), '2:05 PM');
  assert.equal(clockTime(new Date(2026, 9, 27, 0, 7).getTime(), us), '12:07 AM');
});
