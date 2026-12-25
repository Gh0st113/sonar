import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PALETTE, bars, gaugeColor } from '../core/gauge.mjs';

test('jauge : une couleur par jauge, le bleu jusqu’à la part commune, rien à dessiner pour un cache froid', () => {
  const seen = (el) => [gaugeColor(el), bars(el)];
  const { time, spare, ahead, alert, cache } = PALETTE;
  const quota = { key: 'five_hour', level: 'ok', part: 0.23, elapsed: 0.6 };
  assert.deepEqual(seen(quota), [spare, [[60, spare], [23, time]]]);
  assert.deepEqual(seen({ ...quota, part: 0.65 }), [ahead, [[65, ahead], [60, time]]]);
  assert.deepEqual(seen({ ...quota, level: 'warn' }), [ahead, [[60, ahead], [23, time]]]);
  assert.deepEqual(seen({ ...quota, level: 'alert', part: 0.92, elapsed: 0.5 }), [alert, [[92, alert], [50, time]]]);
  // Relevé gardé : l'usage seul. Fenêtre à peine ouverte : pas de barre vide.
  assert.deepEqual(seen({ key: 'five_hour', level: 'ok', part: 0.4, kept: true }), [time, [[40, time]]]);
  assert.deepEqual(seen({ ...quota, part: 0 }), [spare, [[60, spare]]]);
  // Cache : orange sanguin, bleu sous 20 % de sa durée ; froid, la piste seule ; sans part, pas de jauge.
  assert.deepEqual(seen({ key: 'cache', level: 'ok', part: 0.6 }), [cache, [[60, cache]]]);
  assert.deepEqual(seen({ key: 'cache', level: 'ok', part: 0.15 }), [time, [[15, time]]]);
  assert.deepEqual(seen({ key: 'cache', level: 'warn', part: 0 }), [undefined, []]);
  assert.deepEqual(seen({ key: 'repo', level: 'warn' }), [undefined, []]);
});
