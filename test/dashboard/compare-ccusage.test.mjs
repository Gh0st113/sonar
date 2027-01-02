// Tests for ccusage comparison (17/11): node --test compare-ccusage.test.mjs
// Pure: neither ccusage nor local data required.
import './clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareDays } from '../../plugin/dashboard/compare-ccusage.mjs';

const dayRow = (date, n, cost) => ({
  date, inputTokens: n, outputTokens: n, cacheCreationTokens: n, cacheReadTokens: n, totalCost: cost,
});
const localRow = (n, cout) => ({ entree: n, sortie: n, ecritureCache: n, lectureCache: n, cout });

test('compareDays: equal day, token diff, rounding cent tolerance, cutoff day skipped', () => {
  const byDay = { '2026-11-14': localRow(10, 1), '2026-11-15': localRow(10, 1), '2026-11-16': localRow(10, 1) };
  const daily = [
    dayRow('2026-11-14', 10, 1.004), dayRow('2026-11-15', 12, 1.5),
    dayRow('2026-11-16', 99, 9), dayRow('2026-11-17', 5, 1),
  ];
  const { compared, mismatches } = compareDays(byDay, daily, '2026-11-16');
  assert.equal(compared, 2); // 16 and 17: logs still written after aggregate ran
  assert.equal(mismatches.length, 1); // 14: same tokens, $0.004 diff tolerated
  assert.equal(mismatches[0].day, '2026-11-15');
  assert.deepEqual(mismatches[0].diffs, [['input', 2], ['output', 2], ['cache write', 2], ['cache read', 2]]);
  assert.deepEqual([mismatches[0].ccCost, mismatches[0].localCost], [1.5, 1]);
});

test('compareDays: day absent locally = all positive diff', () => {
  const { mismatches } = compareDays({}, [dayRow('2026-11-10', 3, 0.5)], '2026-11-17');
  assert.deepEqual(mismatches[0].diffs.map(([, n]) => n), [3, 3, 3, 3]);
});
