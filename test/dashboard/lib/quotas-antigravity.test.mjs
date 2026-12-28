// Quotas hebdo d'Antigravity : dernier relevé, fenêtre et remise à zéro anticipée. Relevés inventés.
// Lancer : node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quotasHebdo } from '../../../plugin/dashboard/lib/quotas-antigravity.mjs';

const t = s => Date.parse(`2026-12-${s}:00Z`);
const MAINTENANT = t('18T12:00'), REMISE = '20T16:00'; // fenêtre ouverte le 13 à 16:00
const releve = (quand, pct, remise = REMISE, quota = 'gemini') => (
  { quota, t: t(quand), pct, remise: remise && t(remise) }
);
const calculer = (...releves) => quotasHebdo(releves, MAINTENANT);
const debutDe = (...releves) => calculer(...releves)[0].debut;
const OUVERTURE = '2026-12-13T16:00:00.000Z';

test('dernier % tel que relevé, et fenêtre de 7 jours ; chaque quota à part', () => {
  assert.deepEqual(calculer(
    releve('14T09:00', 10), releve('17T09:00', 80, '21T08:00', '3p'), releve('15T09:00', 12.34),
  ), [
    { quota: '3p', pct: 80, remise: '2026-12-21T08:00:00.000Z', debut: '2026-12-14T08:00:00.000Z',
      vuLe: '2026-12-17T09:00:00.000Z' },
    { quota: 'gemini', pct: 12.34, remise: '2026-12-20T16:00:00.000Z', debut: OUVERTURE,
      vuLe: '2026-12-15T09:00:00.000Z' },
  ]);
  assert.deepEqual(calculer(), []);
});

test('relevés dans le désordre triés ; un relevé daté du futur ne cache pas les autres', () => {
  const [q] = calculer(releve('16T09:00', 30), releve('15T09:00', 20), releve('19T09:00', 99));
  assert.equal(q.pct, 30);
});

test('remise à zéro prévue : nouvelle fenêtre, même après une petite baisse', () => {
  const [q] = calculer(releve('12T09:00', 1.4, '13T15:00'), releve('13T16:05', 0));
  assert.deepEqual([q.pct, q.debut], [0, OUVERTURE]);
});

test('à 0 %, la date avance à chaque relevé : le début suit, sans remise à zéro anticipée', () => {
  assert.equal(debutDe(releve('13T10:00', 0, '20T10:00'), releve('13T10:30', 0, '20T10:30'),
    releve('13T16:00', 0.1)), OUVERTURE);
});

test('remise à zéro anticipée, même date prévue : le compteur repart de la chute', () => {
  const avant = releve('16T09:00', 70), apres = releve('16T09:10', 0);
  assert.equal(debutDe(avant, apres), '2026-12-16T09:10:00.000Z');
  // La suite de la fenêtre garde ce début
  const [q] = calculer(avant, apres, releve('17T09:00', 8), releve('18T09:00', 15));
  assert.deepEqual([q.pct, q.debut], [15, '2026-12-16T09:10:00.000Z']);
  // Retrouvé à 0 après un long silence : personne ne s'en est servi, repartir de là reste juste
  assert.equal(debutDe(releve('14T09:00', 70), releve('16T09:00', 0)), '2026-12-16T09:00:00.000Z');
  // Presque 0 peu après le relevé précédent
  assert.equal(debutDe(avant, releve('16T09:30', 4)), '2026-12-16T09:30:00.000Z');
});

test('chute dont l\'heure n\'est pas connue : début inconnu, pas une date inventée', () => {
  assert.equal(debutDe(releve('14T09:00', 60), releve('16T09:00', 25)), null);
  assert.equal(debutDe(releve('14T09:00', 60), releve('16T09:00', 3)), null);
  // Recalcul partiel : ni remise à zéro, ni rythme fiable
  assert.equal(debutDe(releve('16T09:00', 72), releve('16T09:10', 60)), null);
  // Inconnu jusqu'à la prochaine fenêtre
  assert.equal(debutDe(releve('14T09:00', 60), releve('16T09:00', 25), releve('17T09:00', 30)), null);
});

test('baisse de moins de 5 points : jamais prise pour une remise à zéro', () => {
  assert.equal(debutDe(releve('16T09:00', 40), releve('16T09:10', 35.1)), OUVERTURE);
  assert.equal(debutDe(releve('16T09:00', 3), releve('16T09:10', 0)), OUVERTURE);
  assert.equal(debutDe(releve('16T09:00', 40), releve('16T09:10', 35)), null);
});

test('mesure ratée, remontée au relevé suivant : ignorée', () => {
  const [q] = calculer(releve('16T09:00', 40), releve('16T09:10', 0), releve('16T09:20', 40.2));
  assert.deepEqual([q.pct, q.debut], [40.2, OUVERTURE]);
});

test('relevé sans date : la fenêtre continue ; jamais de date, début inconnu', () => {
  const [q] = calculer(releve('16T09:00', 40), releve('16T10:00', 41, null));
  assert.deepEqual([q.pct, q.remise, q.debut], [41, '2026-12-20T16:00:00.000Z', OUVERTURE]);
  const [sans] = calculer(releve('16T09:00', 40, null), releve('16T10:00', 41, null));
  assert.deepEqual([sans.pct, sans.remise, sans.debut], [41, null, null]);
  // La date finit par arriver : le début est connu, même après une chute vue sans date
  const [date] = calculer(releve('08T09:00', 80, null), releve('14T09:00', 30, null), releve('15T09:00', 35));
  assert.deepEqual([date.pct, date.debut], [35, OUVERTURE]);
  // Après l'échéance, un relevé sans date n'appartient plus à l'ancienne fenêtre
  const [apres] = calculer(releve('12T09:00', 40, '13T16:00'), releve('14T09:00', 2, null));
  assert.deepEqual([apres.pct, apres.remise, apres.debut], [2, null, null]);
});
