import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_LOG_SIZE, takeReading } from '../core/quota-log.mjs';
import { appendReading, lastReading, updateLog } from '../claude/quota-log.mjs';
import { H, T0, q5 } from './helpers.mjs';

test('journal des quotas : une ligne seulement quand le % ou l’heure de remise change', () => {
  const r = (p5, p7, h7 = '2026-11-01T10:00:00Z', ts = T0) => takeReading([q5(p5, 2 * H), { kind: 'seven_day', percentUsed: p7, resetsAt: h7 }], ts);
  const a = appendReading('', r(10, 40));
  assert.equal(a.split('\n').length, 2); // une ligne + fin de ligne
  assert.equal(appendReading(a, r(10, 40, undefined, T0 + 60_000)), undefined); // même chiffres, autre heure : rien
  const b = appendReading(a, r(11, 40));
  assert.equal(b.split('\n').filter(Boolean).length, 2);
  assert.equal(appendReading(b, r(11, 40, '2026-11-08T10:00:00Z')).split('\n').filter(Boolean).length, 3); // remise déplacée
  // Une fenêtre qui disparaît est un changement.
  assert.ok(appendReading(b, takeReading([q5(11, 2 * H)], T0)));
  // Fichier sans fin de ligne, ou dernière ligne abîmée (écriture coupée) : on compare à la dernière ligne lisible.
  assert.equal(appendReading(a.trimEnd(), r(12, 40)).split('\n').filter(Boolean).length, 2);
  assert.equal(appendReading(`${a}{"ts":"2026-`, r(10, 40)), undefined);
  assert.equal(lastReading('pas du json\n\n'), undefined);
  assert.equal(appendReading('x', undefined), undefined);
});

test('journal des quotas : archive quand l’ajout dépasserait 3 Mio, jamais pour un relevé inchangé', () => {
  const r = (p) => takeReading([q5(p, 2 * H)], T0);
  const lineOf = (p) => `${JSON.stringify(r(p))}\n`;
  assert.deepEqual(updateLog('', r(1)), { text: lineOf(1) });
  assert.equal(updateLog(lineOf(1), r(1)), undefined);
  // Juste sous la limite : l'ajout la dépasserait → archive de l'ancien texte, le journal repart de la nouvelle ligne.
  const full = `${'#'.repeat(MAX_LOG_SIZE - lineOf(1).length - 10)}\n${lineOf(1)}`;
  assert.deepEqual(updateLog(full, r(2)), { archive: full, text: lineOf(2) });
  // Plein mais rien de nouveau : ni archive ni doublon dans un journal neuf.
  assert.equal(updateLog(full, r(1)), undefined);
  // Un journal court reste en place.
  assert.deepEqual(updateLog(lineOf(1), r(2)), { text: lineOf(1) + lineOf(2) });
});
