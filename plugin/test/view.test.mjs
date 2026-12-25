import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../core/config.mjs';
import { keptQuotas } from '../core/quotas.mjs';
import { TTL } from '../core/cache.mjs';
import { SEP_FOOTER, footerItems, gauges, toText } from '../core/view.mjs';
import { takeReading } from '../core/quota-log.mjs';
import { H, D, T0, iso, q5, q7, FR, EN } from './helpers.mjs';

const FULL = {
  quotas: [q7(41, 3 * D), q5(23, 2 * H)], cost: 1.234,
  cache: { at: T0 - 60_000, read: 92, written: 4, fresh: 4, model: 'm' }, ttlMs: TTL['1h'], model: 'm',
  repo: { name: 'projet-a', branch: 'feat/x', changed: 3 },
};
// Symboles de l'ancien affichage : plus aucun dans les jauges (le pied, lui, montre 🔥 ❄️ ❔ ⎇ et « · »).
const SYMBOLS = /[⚠🔥❄❔⎇●→≈↺·]/u;
const footer = (d, cfg = FR, m = T0) => toText(footerItems(d, m, cfg), SEP_FOOTER);

test('pied : cas normal = icône du cache et coût, puis la branche ; jamais la semaine', () => {
  assert.deepEqual(footerItems(FULL, T0, FR), [
    { key: 'cache', label: '', value: '🔥 1,23 $', level: 'ok' },
    { key: 'repo', label: '⎇', value: 'x', level: 'ok' },
  ]);
  assert.equal(footer(FULL), '🔥 1,23 $ · ⎇ x');
  assert.equal(footer({ ...FULL, repo: { name: 'p', branch: 'master', changed: 0 } }, EN), '🔥 $1.23 · ⎇ master');
  // Cible : 35 caractères au plus dans le cas normal (branche coupée à 20) : « 🔥 12,40 $ · ⎇ cache-reprise-fiche » = 33.
  assert.ok([...footer({ ...FULL, cost: 12.4, repo: { name: 'p', branch: 'fix/cache-reprise-fiche', changed: 2 } })].length <= 35);
});

test('coût nul (vieille session rechargée à 0, session neuve) : rien au pied ni au détail', () => {
  const zero = { ...FULL, cost: 0, cache: { ...FULL.cache, at: T0 - 2 * H } };
  assert.equal(footer(zero), '❄️ · ⎇ x');
  assert.equal(footer({ cost: 0 }), '');
  assert.ok(!gauges(zero, T0, FR).some(j => j.key === 'cost'));
});

test('pied : icônes du cache, branche raccourcie ; les limites (5 h, semaine) jamais, même en alerte', () => {
  assert.deepEqual(footerItems({ quotas: [q5(95, 4.5 * H)] }, T0, FR), []);
  assert.deepEqual(footerItems({ quotas: [q5(100, 2 * H)] }, T0, EN), []);
  assert.deepEqual(footerItems({ quotas: [q7(95, 3 * D)] }, T0, FR), []);
  assert.deepEqual(footerItems({ quotas: [q7(100, 2 * D), { kind: 'spend_limit', percentUsed: 92 }] }, T0, FR), []);
  // Ordre : cache + coût, branche.
  const all = { ...FULL, quotas: [q7(95, 3 * D), q5(80, 2 * H)], repo: { name: 'p', branch: 'main', changed: 0 } };
  assert.equal(footer(all), '🔥 1,23 $ · ⎇ main');
  // Branche protégée en orange, les autres sans couleur.
  assert.deepEqual(footerItems(all, T0, FR).map((x) => x.level), ['ok', 'warn']);
  // Cache : froid ❄️ et incertain ❔ en orange ; autre modèle = froid ; rien si inconnu ou sans lecture/écriture.
  const without = { cost: 2.4 };
  const cold = footerItems({ ...without, cache: { at: T0 - 2 * H, read: 9, written: 1, fresh: 0, model: 'm' } }, T0, FR)[0];
  assert.deepEqual(cold, { key: 'cache', label: '', value: '❄️ 2,40 $', level: 'warn' });
  assert.equal(footer({ ...without, cache: { at: T0 - 30 * 60_000, read: 9, written: 1, fresh: 0 } }), '❔ 2,40 $');
  assert.equal(footer({ ...without, cache: { at: T0 - 60_000, read: 9, written: 1, fresh: 0, model: 'a' }, model: 'b' }), '❄️ 2,40 $');
  assert.equal(footer({ ...without, cache: { at: T0, read: 0, written: 0, fresh: 5 } }), '2,40 $');
  assert.equal(footer(without), '2,40 $');
  // Sans coût : l'icône seule ; ni l'un ni l'autre : rien.
  assert.equal(footer({ cache: FULL.cache, ttlMs: TTL['1h'], model: 'm' }), '🔥');
  assert.deepEqual(footerItems({}, T0, FR), []);
  // Branche : tête détachée, hors dépôt.
  assert.equal(footer({ repo: { name: 'p', detached: true, changed: 0 } }), '⎇ détachée');
  assert.equal(footer({ repo: { name: 'p', detached: true, changed: 0 } }, EN), '⎇ detached');
  assert.deepEqual(footerItems({ repo: undefined }, T0, FR), []);
  // Segments désactivés : retirés un à un.
  assert.deepEqual(footerItems(all, T0, readConfig({ language: 'fr', segments: 'quotas' })).map((x) => x.key), []);
  assert.equal(footer(all, readConfig({ language: 'fr', segments: 'cache,repo' })), '🔥 · ⎇ main');
  assert.equal(footer(all, readConfig({ language: 'fr', segments: 'cost' })), '1,23 $');
  // Bandeau actif : le cache y est, le pied le perd (coût et branche seuls).
  const withoutCache = (d, cfg = FR) => toText(footerItems(d, T0, cfg, { withoutCache: true }), SEP_FOOTER);
  assert.equal(withoutCache(all), '1,23 $ · ⎇ main');
  // Bureau : l'appli montre déjà la branche, même protégée ou détachée.
  const withoutRepo = (d, o) => footerItems(d, T0, FR, { withoutRepo: true, ...o }).map((x) => x.value).join(' · ');
  assert.equal(withoutRepo(all), '🔥 1,23 $');
  assert.equal(withoutRepo(all, { withoutCache: true }), '1,23 $');
  assert.equal(withoutRepo({ repo: { name: 'p', detached: true, changed: 0 } }), '');
  assert.equal(withoutCache({ ...without, cache: { at: T0 - 2 * H, read: 9, written: 1, fresh: 0, model: 'm' } }), '2,40 $');
  assert.deepEqual(footerItems({ cache: FULL.cache, ttlMs: TTL['1h'], model: 'm' }, T0, FR, { withoutCache: true }), []);
  assert.deepEqual(footerItems({ ...without, cache: { at: T0 - 2 * H, read: 9, written: 1, fresh: 0, model: 'm' } }, T0, FR, { withoutCache: true }), [{ key: 'cost', label: '', value: '2,40 $', level: 'ok' }]);
});

test('jauges (fr) : tout le détail, sans contexte ni anciens symboles', () => {
  const j = gauges(FULL, T0, FR);
  assert.deepEqual(j.map((x) => x.key), ['five_hour', 'seven_day', 'cache', 'repo', 'cost']);
  const t = toText(j);
  assert.doesNotMatch(t, /undefined|NaN|ctx|contexte/);
  assert.doesNotMatch(t, SYMBOLS);
  assert.match(t, /^Limite 5 h 23 % \(reset \d\d:\d\d\) {3}Semaine 41 % \(20 %\/j, reset \S+ \d\d:\d\d\) {3}Cache chaud \(92 % relu, jusqu'à \d\d:\d\d\) {3}branche feat\/x \(projet-a, 3 modifiés\) {3}coût 1,23 \$$/);
  // Jauge = usage ; repère = part de fenêtre écoulée ; cache = temps qu'il lui reste ; pas de jauge pour la branche.
  assert.equal(j[0].part, 0.23);
  assert.ok(Math.abs(j[0].elapsed - 0.6) < 1e-9);
  assert.ok(Math.abs(j[1].elapsed - 4 / 7) < 1e-9);
  assert.ok(Math.abs(j[2].part - 59 / 60) < 1e-9);
  assert.equal(j[3].part, undefined);
});

test('jauges (en) et cas limites', () => {
  assert.match(toText(gauges(FULL, T0, EN)), /^5h limit 23% \(resets \d\d:\d\d\) {3}Week 41% \(20%\/d, resets [A-Z][a-z]{2} \d\d:\d\d\) {3}Cache warm \(92% reused, until \d\d:\d\d\) {3}branch feat\/x \(projet-a, 3 modified\) {3}cost \$1\.23$/);
  assert.equal(toText(gauges({ quotas: [q5(40, -1)] }, T0, FR)), 'Limite 5 h remis à zéro');
  assert.equal(gauges({ quotas: [q5(40, -1)] }, T0, FR)[0].part, 0);
  assert.equal(toText(gauges({ quotas: [], repo: { name: 'p', detached: true, changed: 1 } }, T0, EN)), 'branch detached HEAD (p, 1 modified)');
  assert.equal(toText(gauges({ quotas: [], repo: { name: 'p', changed: 0 } }, T0, FR)), 'branche p');
  assert.equal(toText(gauges({ quotas: [], cache: { at: T0, read: 9, written: 1, fresh: 0 } }, T0 + 10 * 60_000, FR)), 'Cache incertain');
  assert.match(toText(gauges({ quotas: [], cache: { at: T0, read: 9, written: 1, fresh: 0 } }, T0 + 60_000, FR)), /^Cache chaud \(90 % relu, au moins jusqu'à \d\d:\d\d\)$/);
  assert.equal(toText(gauges({ quotas: [], cache: { at: T0, read: 9, written: 1, fresh: 0, model: 'a' }, model: 'b' }, T0, FR)), 'Cache autre modèle');
  assert.match(toText(gauges({ quotas: [{ kind: 'spend_limit', percentUsed: 62.8, resetsAt: iso(T0 + 10 * D) }] }, T0, EN)), /^Budget 63% \(resets \d{1,2}\/\d{1,2}\)$/);
  assert.match(toText(gauges({ quotas: [q7(97, 0.5 * D)] }, T0, FR)), /^Semaine 97 % \(reste 3 %, reset .+\)$/);
  assert.deepEqual(gauges({ quotas: [] }, T0, FR), []);
  // « context » dans l'option segments est ignoré : le contexte n'est affiché nulle part.
  assert.deepEqual(readConfig({ segments: 'cost, context' }).segments, ['cost']);
});

test('relevé gardé dans le bandeau : « ≥ », âge au-delà d’1 h, remise gardée, pas de rythme', () => {
  const kept = (ageMs, quotas) => keptQuotas(takeReading(quotas, T0 - ageMs), T0, undefined);
  // Moins d'1 h : pas d'âge.
  const recent = gauges({ quotas: kept(30 * 60_000, [q5(87, 2 * H), q7(47, 3 * D)]) }, T0, FR);
  assert.match(toText(recent), /^Limite 5 h ≥ 87 % \(reset \d\d:\d\d\) {3}Semaine ≥ 47 % \(reset [a-z]{3}\. \d\d:\d\d\)$/);
  assert.ok(recent.every(j => j.kept === true));
  // Niveau d'alerte gardé (un minimum à 92 % est au moins 92 %).
  assert.equal(gauges({ quotas: kept(0, [q5(92, 2 * H)]) }, T0, FR)[0].level, 'alert');
  // 3 h 50 : « il y a 3 h » ; 2 j 5 h : « il y a 2 j » ; anglais.
  assert.match(toText(gauges({ quotas: kept(3 * H + 50 * 60_000, [q5(40, H)]) }, T0, FR)), /^Limite 5 h ≥ 40 % \(il y a 3 h, reset \d\d:\d\d\)$/);
  assert.match(toText(gauges({ quotas: kept(2 * D + 5 * H, [q7(30, 3 * D)]) }, T0, FR)), /^Semaine ≥ 30 % \(il y a 2 j, reset /);
  assert.match(toText(gauges({ quotas: kept(3 * H, [q5(40, H)]) }, T0, EN)), /^5h limit ≥ 40% \(3h ago, resets \d\d:\d\d\)$/);
  assert.match(toText(gauges({ quotas: kept(2 * D, [q7(30, 3 * D)]) }, T0, EN)), /^Week ≥ 30% \(2d ago, resets /);
  // Une valeur vive n'est pas marquée.
  assert.ok(!gauges({ quotas: [q5(87, 2 * H)] }, T0, FR)[0].kept);
  // Minimum arrondi vers le bas (87,6 → ≥ 87 ; 5,67 → ≥ 5,6), « épuisé » sans « ≥ » ; pas de ligne de temps (repere).
  assert.match(toText(gauges({ quotas: kept(0, [q5(87.6, 2 * H)]) }, T0, FR)), /^Limite 5 h ≥ 87 % /);
  assert.match(toText(gauges({ quotas: kept(0, [q5(5.67, 2 * H)]) }, T0, FR)), /^Limite 5 h ≥ 5,6 % /);
  assert.match(toText(gauges({ quotas: kept(0, [q5(100, 2 * H)]) }, T0, FR)), /^Limite 5 h épuisé \(/);
  assert.equal(gauges({ quotas: kept(0, [q5(40, 2 * H)]) }, T0, FR)[0].elapsed, undefined);
  assert.notEqual(gauges({ quotas: [q5(40, 2 * H)] }, T0, FR)[0].elapsed, undefined);
});

test('quotas frais dans le bandeau : sans « ≥ », rythme gardé, âge dès 1 h (valeur vive comprise)', () => {
  const dated = (a) => [{ ...q5(40, 3 * H), readAt: a }];
  // Moins d'1 h : comme une valeur vive ; ligne de temps gardée, pas de « ≥ », pas pâle.
  const recent = gauges({ quotas: dated(T0 - 30 * 60_000) }, T0, FR);
  assert.equal(toText(recent), toText(gauges({ quotas: [q5(40, 3 * H)] }, T0, FR)));
  assert.notEqual(recent[0].elapsed, undefined);
  assert.ok(!recent[0].kept);
  // 2 h 10 : « il y a 2 h » avant la remise, sans « ≥ ».
  const old = toText(gauges({ quotas: dated(T0 - 2 * H - 10 * 60_000) }, T0, FR));
  assert.match(old, /^Limite 5 h 40 % \(il y a 2 h, .*reset \d\d:\d\d\)$/);
  assert.doesNotMatch(old, /≥/);
  // Fenêtre déjà remise : pas d'âge.
  assert.equal(toText(gauges({ quotas: [{ ...q5(40, -H), readAt: T0 - 3 * H }] }, T0, FR)), 'Limite 5 h remis à zéro');
});
