import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../core/config.mjs';
import { takeReading } from '../core/quota-log.mjs';
import { freshQuotas, keptQuotas, pace } from '../core/quotas.mjs';
import { H, D, T0, iso, q5, q7 } from './helpers.mjs';

test('rythme 7 j : à l’heure, en avance, très en avance', () => {
  // mi-fenêtre (3,5 j écoulés) : attendu 50 %
  assert.equal(pace(q7(50, 3.5 * D), T0).level, 'ok');
  assert.equal(pace(q7(55, 3.5 * D), T0).level, 'ok'); // attendu + 5 : encore ok
  assert.equal(pace(q7(56, 3.5 * D), T0).level, 'warn');
  assert.equal(pace(q7(65, 3.5 * D), T0).level, 'warn'); // attendu + 15
  assert.equal(pace(q7(66, 3.5 * D), T0).level, 'alert');
  assert.equal(pace(q7(10, 3.5 * D), T0).level, 'ok'); // en retard : ok
});

test('rythme : seuils réglables', () => {
  const loose = readConfig({ paceWarn: 10, paceAlert: 30, quotaWarn: 80, quotaAlert: 95 });
  assert.equal(pace(q7(58, 3.5 * D), T0, loose).level, 'ok');
  assert.equal(pace(q7(75, 3.5 * D), T0, loose).level, 'warn');
  assert.equal(pace(q7(81, 3.5 * D), T0, loose).level, 'alert');
  assert.equal(pace(q7(79, 0.2 * D), T0, loose).level, 'ok');
});

test('rythme : seuils absolus 70 et 90 même quand on est à l’heure', () => {
  assert.equal(pace(q7(69, 0.2 * D), T0).level, 'ok');
  assert.equal(pace(q7(70, 0.2 * D), T0).level, 'warn');
  assert.equal(pace(q7(90, 0.2 * D), T0).level, 'alert');
});

test('rythme : début de fenêtre (f = 0), la grâce évite une fausse alerte', () => {
  const r = pace(q7(10, 7 * D), T0);
  assert.equal(r.part, 0);
  assert.ok(Math.abs(r.expected - 100 / 7) < 1e-9);
  assert.equal(r.level, 'ok');
  assert.equal(pace(q5(20, 5 * H), T0).level, 'ok'); // 5 h : 1 h de grâce = 20 %
  assert.equal(pace(q5(26, 5 * H), T0).level, 'warn');
});

test('rythme : remise à l’instant ou passée', () => {
  assert.equal(pace(q5(40, 0), T0).wasReset, true);
  assert.equal(pace(q5(40, -60_000), T0).wasReset, true);
  assert.equal(pace(q5(40, 1), T0).part, 1 - 1 / (5 * H));
});

test('budget par jour (7 j), « reste » sous un jour, épuisé à 100 %', () => {
  assert.equal(pace(q7(40, 3 * D), T0).perDay, 20);
  const r = pace(q7(80, 12 * H), T0);
  assert.equal(r.perDay, undefined);
  assert.equal(r.left, 20);
  const e = pace(q7(100, 2 * D), T0);
  assert.equal(e.exhausted, true);
  assert.equal(e.perDay, undefined);
  assert.equal(e.level, 'alert');
  assert.equal(pace(q5(30, 2 * H), T0).perDay, undefined); // pas de budget/jour pour 5 h
});

test('quota inconnu (passerelle : spend_limit) ou sans date : seuils absolus seulement', () => {
  const r = pace({ kind: 'spend_limit', percentUsed: 75, resetsAt: iso(T0 + 10 * D) }, T0);
  assert.equal(r.expected, undefined);
  assert.equal(r.level, 'warn');
  assert.equal(pace({ kind: 'five_hour', percentUsed: 75 }, T0).level, 'warn');
  assert.equal(pace(undefined, T0), undefined);
  assert.equal(pace({ kind: 'five_hour', percentUsed: NaN }, T0), undefined);
});

// Session froide (issue #33) : le dernier relevé gardé, ressorti comme minimum tant que sa fenêtre court.
test('relevé gardé : fenêtres encore en cours seulement, horloge et compte vérifiés', () => {
  const r = { ts: iso(T0 - 2 * H), compte: 'a', ...takeReading([q5(87, 2 * H), q7(47, 3 * D)], T0 - 2 * H) };
  // Les deux fenêtres courent : les deux, marquées de l'heure du relevé.
  assert.deepEqual(keptQuotas(r, T0, 'a').map(q => [q.kind, q.percentUsed, q.keptAt]), [['five_hour', 87, T0 - 2 * H], ['seven_day', 47, T0 - 2 * H]]);
  // 5 h remise, semaine en cours : la semaine seule ; les deux remises : rien.
  assert.deepEqual(keptQuotas(r, T0 + 2 * H, 'a').map(q => q.kind), ['seven_day']);
  assert.deepEqual(keptQuotas(r, T0 + 3 * D, 'a'), []);
  // Autre compte : rien ; compte inconnu d'un côté (terminal) : accepté.
  assert.deepEqual(keptQuotas(r, T0, 'b'), []);
  assert.equal(keptQuotas(r, T0, undefined).length, 2);
  assert.equal(keptQuotas({ ...r, compte: undefined }, T0, 'a').length, 2);
  // Relevé daté dans le futur (horloge reculée), absent, abîmé, sans heure de remise : rien.
  assert.deepEqual(keptQuotas(r, T0 - 3 * H, 'a'), []);
  for (const x of [undefined, null, 'x', {}, { ts: 'n/a', five_hour: { pct: 1, resets_at: iso(T0 + H) } }, { ts: iso(T0), five_hour: { pct: 1 } }]) {
    assert.deepEqual(keptQuotas(x, T0, 'a'), []);
  }
});

// Session chaude silencieuse (issue #35) : un relevé plus récent d'une autre session remplace la valeur vive.
test('quotas frais : relevé plus récent du même compte pris fenêtre par fenêtre, sinon la valeur vive', () => {
  const live = [q5(40, 3 * H), q7(20, 3 * D), { kind: 'spend_limit', percentUsed: 5 }];
  // Même fenêtres que les vifs (remise au même moment, à quelques secondes près).
  const fresh = { ...takeReading([q5(75, 3 * H + 30_000), q7(30, 3 * D)], T0 - H), compte: 'a' };
  const seen = (l) => l.map(q => [q.kind, q.percentUsed, q.readAt]);
  // Plus récent, même compte : 5 h et semaine du relevé, lus à son heure ; le budget reste vif.
  assert.deepEqual(seen(freshQuotas(live, T0 - 3 * H, fresh, T0, 'a')), [['five_hour', 75, T0 - H], ['seven_day', 30, T0 - H], ['spend_limit', 5, T0 - 3 * H]]);
  assert.ok(freshQuotas(live, T0 - 3 * H, fresh, T0, 'a').every(q => q.keptAt === undefined));
  // Compte inconnu d'un côté : pris ; autre compte : la valeur vive.
  assert.equal(freshQuotas(live, T0 - 3 * H, fresh, T0, undefined)[0].percentUsed, 75);
  assert.equal(freshQuotas(live, T0 - 3 * H, { ...fresh, compte: undefined }, T0, 'a')[0].percentUsed, 75);
  assert.deepEqual(seen(freshQuotas(live, T0 - 3 * H, fresh, T0, 'b')).map(x => x[1]), [40, 20, 5]);
  // Plus ancien ou du même instant (le relevé de la session elle-même) : la valeur vive.
  assert.deepEqual(seen(freshQuotas(live, T0 - H, fresh, T0, 'a')).map(x => x[1]), [40, 20, 5]);
  assert.deepEqual(seen(freshQuotas(live, T0 - 30 * 60_000, fresh, T0, 'a')).map(x => x[1]), [40, 20, 5]);
  // 5 h du relevé remise, semaine en cours : semaine du relevé, 5 h vive.
  assert.deepEqual(seen(freshQuotas(live, T0 - 3 * H, fresh, T0 + 3 * H + 60_000, 'a')).map(x => x[1]), [40, 30, 5]);
  // Relevé plus récent mais d'une fenêtre 5 h plus ancienne (remise 2 h avant celle de la vive) : 5 h vive.
  const older = { ...takeReading([q5(90, H), q7(30, 3 * D)], T0 - H), compte: 'a' };
  assert.deepEqual(seen(freshQuotas(live, T0 - 3 * H, older, T0, 'a')).map(x => x[1]), [40, 30, 5]);
  // Sans heure de mesure (quotas repris au démarrage) : tout relevé valide l'emporte ; la vive restante sans âge.
  assert.deepEqual(seen(freshQuotas(live, undefined, fresh, T0, 'a')), [['five_hour', 75, T0 - H], ['seven_day', 30, T0 - H], ['spend_limit', 5, undefined]]);
  assert.deepEqual(freshQuotas(live, undefined, undefined, T0, 'a'), live);
  // Même fenêtre mais % plus bas (relevé d'avant la reprise) : la vive ; fenêtre suivante plus basse : le relevé.
  const lower = { ...takeReading([q5(30, 3 * H), q7(30, 3 * D)], T0 - H), compte: 'a' };
  assert.deepEqual(seen(freshQuotas(live, undefined, lower, T0, 'a')).map(x => x[1]), [40, 30, 5]);
  const following = { ...takeReading([q5(10, 8 * H)], T0 - H), compte: 'a' };
  assert.equal(freshQuotas(live, T0 - 3 * H, following, T0, 'a')[0].percentUsed, 10);
  // Vive sans heure de remise : le relevé plus récent l'emporte, même plus bas.
  assert.equal(freshQuotas([{ kind: 'five_hour', percentUsed: 90 }], T0 - 3 * H, following, T0, 'a')[0].percentUsed, 10);
  assert.deepEqual(freshQuotas(live, undefined, fresh, T0, 'b'), live);
  assert.deepEqual(seen(freshQuotas(live, T0 - 3 * H, undefined, T0, 'a')).map(x => x[1]), [40, 20, 5]);
});
