// Prix des réponses d'Antigravity : attendus calculés à la main, tarifs de Claude inventés pour le test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chiffrer, sansEffort, GEMINI, SOURCE_GEMINI } from '../../../plugin/dashboard/lib/tarifs-antigravity.mjs';

const TARIFS = {
  tarifs: { 'Opus 5.5': [4, 20, 0.2], 'Haiku 5.5': [0.1, 0.5, 0.01] },
  paliers: { 'Haiku 5.5': { seuil: 100000, tarif: [0.5, 2.5, 0.05] } },
};
// Un million de chaque compteur fourni par Antigravity : le coût est la somme des trois prix
const MILLION = {
  ts: '2026-12-20T10:00:00Z', entree: 1e6, lectureCache: 1e6, sortie: 1e6, ecritureCache: null, reflexion: null,
};
const chiffrerModele = (modele, champs = {}) => chiffrer({ ...MILLION, modele, ...champs }, TARIFS);
const proche = (lu, attendu) => assert.ok(Math.abs(lu - attendu) < 1e-9, `${lu} ≠ ${attendu}`);

test('prix Gemini de la page officielle, relevés le 30/12/2026', () => {
  assert.equal(SOURCE_GEMINI.releveLe, '2026-12-30');
  proche(chiffrerModele('gemini-4-carbon-medium').cout, 24.20); // 4 + 0,20 + 20
  proche(chiffrerModele('gemini-4-neon-high').cout, 18.15); // 3 + 0,15 + 15
  proche(chiffrerModele('gemini-helium-low').cout, 9.075); // 1,50 + 0,075 + 7,50
  proche(chiffrerModele('gemini-4-hydrogen-high').cout, 9.075);
  const r = chiffrerModele('gemini-4-carbon');
  assert.deepEqual([r.coutEntree, r.coutLecture, r.coutSortie, r.coutEcriture], [4, 0.2, 20, null]);
  assert.deepEqual([r.sansTarif, r.suppose], [false, false]);
});

test('hydrogen-tiered : prix de Hydrogen, marqué supposé ; lui seul l’est', () => {
  const r = chiffrerModele('gemini-4-hydrogen-tiered-high');
  assert.equal(r.modele, 'gemini-4-hydrogen-tiered');
  assert.equal(r.suppose, true);
  proche(r.cout, 9.075);
  assert.deepEqual(Object.keys(GEMINI).filter(m => GEMINI[m].suppose), ['gemini-4-hydrogen-tiered']);
});

test('suffixe d’effort retiré, et seulement lui', () => {
  const cas = [
    ['claude-opus-5-5-high', 'claude-opus-5-5'], ['gemini-4-neon-medium', 'gemini-4-neon'],
    ['gemini-helium-low', 'gemini-helium'], ['x-minimal', 'x'], ['x-xhigh', 'x'],
    ['gemini-4-hydrogen-tiered', 'gemini-4-hydrogen-tiered'], ['high', 'high'], ['x-high-v2', 'x-high-v2'],
    [null, null],
  ];
  for (const [brut, attendu] of cas) assert.equal(sansEffort(brut), attendu);
});

test('modèles Claude : tarifs d’Anthropic réutilisés, palier de contexte compris', () => {
  const opus = chiffrerModele('claude-opus-5-5-high');
  assert.equal(opus.modele, 'claude-opus-5-5');
  proche(opus.cout, 24.20); // 4 + 0,20 + 20
  // Contexte de 100 000 jetons : tarif bas ; un de plus : toute la réponse au tarif haut
  const haiku = lectureCache => chiffrerModele('claude-haiku-5-5-low', { entree: 0, lectureCache }).cout;
  proche(haiku(100000), 0.501); // 0,1 M × 0,01 + 0,50
  proche(haiku(100001), 0.100001 * 0.05 + 2.5);
});

test('modèle inconnu ou absent : coût null, jamais 0 ni un prix deviné ; jetons gardés', () => {
  for (const modele of ['gemini-5-carbon-high', 'gemini-4-hydrogen-lite', 'gpt-oss-120b', 'claude-opus-9-9-high',
    'Opus 5.5', 'constructor', null]) {
    const r = chiffrerModele(modele);
    assert.deepEqual([r.cout, r.coutEntree, r.sansTarif, r.suppose, r.sortie], [null, null, true, false, 1e6], modele);
  }
});

test('compteur non fourni : son coût est null, le reste est compté ; aucun compteur : coût null', () => {
  const r = chiffrerModele('gemini-4-carbon', { sortie: null });
  assert.equal(r.coutSortie, null);
  proche(r.cout, 4.20);
  assert.equal(chiffrerModele('gemini-4-carbon', { entree: null, lectureCache: null, sortie: null }).cout, null);
  assert.equal(chiffrerModele('gemini-4-carbon', { entree: 0, lectureCache: 0, sortie: 0 }).cout, 0);
});

test('écriture du cache, si elle est fournie un jour : Claude tout de suite, Gemini 4 depuis le 12/01/2027', () => {
  const ecriture = (modele, ts, ecritureCache = 1e6) => chiffrerModele(modele, { ts, ecritureCache }).coutEcriture;
  proche(ecriture('claude-opus-5-5', '2026-12-20T10:00:00Z'), 5); // 1,25 × 4
  assert.equal(ecriture('gemini-4-carbon', '2027-01-11T23:59:59Z'), 0);
  proche(ecriture('gemini-4-carbon', '2027-01-12T00:00:00Z'), 5);
  // Helium n'est pas cité par la page : gratuit avant cette date, prix inconnu ensuite (hors 0 jeton écrit)
  assert.equal(ecriture('gemini-helium', '2027-01-11T23:59:59Z', 5000), 0);
  assert.equal(ecriture('gemini-helium', '2027-02-01T00:00:00Z'), null);

  const heliumPost = chiffrerModele('gemini-helium-high', {
    ts: '2027-02-01T00:00:00Z', entree: 1000, lectureCache: 2000, sortie: 500, ecritureCache: 5000,
  });
  assert.equal(heliumPost.coutEcriture, null);
  proche(heliumPost.cout, heliumPost.coutEntree + heliumPost.coutLecture + heliumPost.coutSortie);

  // 0 jeton écrit coûte toujours 0 $, connu
  const heliumZero = chiffrerModele('gemini-helium-high', {
    ts: '2027-02-01T00:00:00Z', entree: 1000, lectureCache: 2000, sortie: 500, ecritureCache: 0,
  });
  assert.equal(heliumZero.coutEcriture, 0);

  // Seule l'écriture sans tarif est fournie : coût total null (jamais 0), et les 4 parts à null
  const heliumSeul = chiffrerModele('gemini-helium-high', {
    ts: '2027-02-01T00:00:00Z', entree: null, lectureCache: null, sortie: null, ecritureCache: 5000,
  });
  assert.deepEqual(
    [heliumSeul.cout, heliumSeul.coutEntree, heliumSeul.coutEcriture, heliumSeul.coutLecture, heliumSeul.coutSortie],
    [null, null, null, null, null],
  );
});
