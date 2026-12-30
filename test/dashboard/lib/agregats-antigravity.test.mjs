// Calcul, tables et contrôles d'Antigravity : réponses inventées, attendus calculés à la main.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  agregerAntigravity, construireTablesAntigravity,
} from '../../../plugin/dashboard/lib/agregats-antigravity.mjs';
import { controlerAntigravity } from '../../../plugin/dashboard/lib/controles.mjs';
import { rattacher, SANS_DOSSIER } from '../../../plugin/dashboard/lib/sources/antigravity-dossiers.mjs';

const TARIFS = { tarifs: { 'Opus 5.5': [4, 20, 0.2] }, paliers: {} };
const etape = (conversation, ts, modele, entree, lectureCache, sortie) => ({
  ts, conversation, modele, entree, lectureCache, sortie,
  ecritureCache: null, reflexion: null, ecriture5m: null, ecriture1h: null,
});
const CONVERSATIONS = new Map([
  ['mere-0001', { dossiers: ['/code/a'], parent: null }],
  ['fille-001', { dossiers: ['/code/b'], parent: 'mere-0001' }],
]);
const REPONSES = [
  // 23:30 UTC le 19 = le 20 à Paris. Sous-agent d'abord : la session garde quand même le dossier de la mère
  etape('fille-001', '2026-12-19T23:30:00Z', 'gemini-4-hydrogen-tiered-high', 1e6, 0, 1e6), // 1,50 + 7,50 = 9 $
  etape('mere-0001', '2026-12-20T10:00:00Z', 'gemini-4-carbon-medium', 1e6, 2e6, 1e5), // 4 + 0,40 + 2 = 6,40 $
  etape('mere-0001', '2026-12-20T11:00:00Z', 'gemini-4-carbon-high', 1e5, 5e5, null), // 0,40 + 0,10 = 0,50 $
  etape('mere-0001', '2026-12-21T10:00:00Z', 'claude-opus-5-5-high', 1e5, 0, 1e5), // 0,40 + 2 = 2,40 $
  etape('seule-001', '2026-12-21T12:00:00Z', 'modele-inconnu', 10, 20, 30), // sans tarif, sans dossier
];
const COMPACTAGES = [
  etape('mere-0001', '2026-12-20T10:30:00Z', null, 7, null, 3),
  etape('mere-0001', '2026-12-21T10:30:00Z', null, null, null, null),
];
const calculer = (reponses = REPONSES, compactages = COMPACTAGES, fuseau = undefined) => agregerAntigravity({
  reponses: rattacher(reponses, CONVERSATIONS, cle => cle), compactages, ...TARIFS, fuseau,
});
const tables = (...args) => construireTablesAntigravity(calculer(...args));
const extraire = (lignes, ...champs) => lignes.map(ligne => champs.map(champ => ligne[champ]));

test('total : coûts, prix supposé à part, modèle sans tarif et compteur manquant signalés', () => {
  const { total, sansTarif, supposes } = calculer();
  assert.equal(total.appels, 5);
  assert.equal(total.cout.toFixed(6), '18.300000'); // 9 + 6,40 + 0,50 + 2,40
  assert.deepEqual([total.coutSuppose, total.appelsSansTarif, total.appelsIncomplets], [9, 1, 1]);
  assert.deepEqual([total.entree, total.lectureCache, total.sortie], [2200010, 2500020, 1200030]);
  // Jamais fournis : null, et non 0
  assert.deepEqual([total.ecritureCache, total.reflexion, total.coutEcriture], [null, null, null]);
  assert.deepEqual([sansTarif, supposes], [['modele-inconnu'], ['gemini-4-hydrogen-tiered']]);
});

test('tables par jour de Paris, dossier et modèle', () => {
  const t = tables();
  assert.deepEqual(
    Object.keys(t),
    ['jours', 'projets', 'modeles', 'heures', 'sessions', 'compactages', 'reglages', 'quotas']
      .map(nom => `${nom}_antigravity`),
  );
  const genereLe = '2026-12-22T10:00:00.000Z';
  assert.deepEqual(construireTablesAntigravity({ ...calculer(), genereLe }).reglages_antigravity, [{ genereLe }]);
  assert.deepEqual(t.reglages_antigravity, [{ genereLe: null }]);
  assert.deepEqual(extraire(t.jours_antigravity, 'jour', 'cout', 'appels', 'jetons', 'coutSuppose'), [
    ['2026-12-20', 15.9, 3, 5700000, 9], ['2026-12-21', 2.4, 2, 200060, 0],
  ]);
  assert.deepEqual(extraire(t.projets_antigravity, 'jour', 'projet', 'cout'), [
    ['2026-12-20', '-code-b', 9], ['2026-12-20', '-code-a', 6.9], ['2026-12-21', '-code-a', 2.4],
    ['2026-12-21', SANS_DOSSIER, null],
  ]);
  // Deux efforts du même modèle : une seule ligne. Sans tarif : jetons comptés, coût inconnu et non 0
  assert.deepEqual(extraire(t.modeles_antigravity, 'modele', 'cout', 'jetons', 'appelsSansTarif', 'appelsIncomplets'), [
    ['gemini-4-hydrogen-tiered', 9, 2000000, 0, 0], ['gemini-4-carbon', 6.9, 3700000, 0, 1],
    ['claude-opus-5-5', 2.4, 200000, 0, 0], ['modele-inconnu', null, 60, 1, 0],
  ]);
});

const TAILLES = ['0-50k', '50-100k', '100-150k', '150-250k', '250k+', 'sansContexte'];
test('modèles : coût par type de jetons, inconnu et non 0 si le compteur ou le tarif manque', () => {
  const couts = ['modele', 'coutEntree', 'coutEcriture', 'coutLecture', 'coutSortie'];
  assert.deepEqual(extraire(tables().modeles_antigravity, ...couts), [
    ['gemini-4-hydrogen-tiered', 1.5, null, 0, 7.5], ['gemini-4-carbon', 4.4, null, 0.5, 2],
    ['claude-opus-5-5', 0.4, null, 0, 2], ['modele-inconnu', null, null, null, null],
  ]);
});

test('modèles : réponses par taille de contexte, bornes comprises ; compteur manquant → taille inconnue', () => {
  const contextes = [
    [49_999, 0], [0, 50_000], [1, 99_998], [100_000, 0], [150_000, 0], [100_000, 149_999], [100_000, 150_000],
    // 200k d'entrée sans lecture connue : ni « 150-250k », ni une autre
    [200_000, null], [null, 10],
  ];
  const reponses = contextes.map(([entree, lecture], i) => (
    etape('mere-0001', `2026-12-20T10:00:0${i}Z`, 'gemini-4-carbon', entree, lecture, 1)
  ));
  const donnees = calculer(reponses, []), t = construireTablesAntigravity(donnees);
  assert.deepEqual(extraire(t.modeles_antigravity, ...TAILLES), [[1, 2, 1, 2, 1, 2]]);
  assert.deepEqual(controlerAntigravity(donnees, t).anomalies, []);
});

test('modèles : des coûts sous le millionième de dollar ne passent pas pour une anomalie', () => {
  // 0,4 + 0,4 + 0,4 millionième : trois parts arrondies à 0, une somme arrondie à 1
  const donnees = calculer([etape('mere-0001', '2026-12-20T10:00:00Z', 'gemini-4-carbon', 0, 0, 0)], []);
  for (const cumul of [donnees.total, ...Object.values(donnees).filter(Array.isArray).flat()]) {
    if (typeof cumul !== 'object' || cumul.cout == null) continue;
    Object.assign(cumul, { cout: 1.2e-6, coutEntree: 4e-7, coutLecture: 4e-7, coutSortie: 4e-7 });
  }
  const t = construireTablesAntigravity(donnees);
  assert.deepEqual(extraire(t.modeles_antigravity, 'cout', 'coutEntree'), [[0.000001, 0]]);
  assert.deepEqual(controlerAntigravity(donnees, t).anomalies, []);
});

test('heures : une ligne par jour, heure et modèle, mêmes colonnes que « modeles »', () => {
  const t = tables();
  assert.deepEqual(extraire(t.heures_antigravity, 'jour', 'heure', 'modele', 'cout', 'appels', 'jetons'), [
    ['2026-12-20', 0, 'gemini-4-hydrogen-tiered', 9, 1, 2000000],
    ['2026-12-20', 11, 'gemini-4-carbon', 6.4, 1, 3100000], ['2026-12-20', 12, 'gemini-4-carbon', 0.5, 1, 600000],
    ['2026-12-21', 11, 'claude-opus-5-5', 2.4, 1, 200000], ['2026-12-21', 13, 'modele-inconnu', null, 1, 60],
  ]);
  const { heure, ...reste } = t.heures_antigravity[0];
  assert.equal(heure, 0);
  const communes = Object.entries(t.modeles_antigravity[0]).filter(([champ]) => champ in reste);
  assert.deepEqual(reste, Object.fromEntries(communes));
  // Sortie non fournie à midi : null, et non 0
  assert.deepEqual(extraire(t.heures_antigravity, 'sortie', 'appelsIncomplets')[2], [null, 1]);
});

const aux = (...instants) => instants.map(ts => etape('mere-0001', ts, 'gemini-4-carbon', 1e6, 0, 0));
const heuresDe = (instants, fuseau) => {
  const donnees = calculer(aux(...instants), [], fuseau), t = construireTablesAntigravity(donnees);
  assert.deepEqual(controlerAntigravity(donnees, t).anomalies, []);
  return extraire(t.heures_antigravity, 'jour', 'heure', 'appels');
};

test('heures : minuit et changements d’heure, dans le fuseau du jeu de données', () => {
  assert.deepEqual(heuresDe(['2026-12-20T22:59:59Z', '2026-12-20T23:00:00Z']), [
    ['2026-12-20', 23, 1], ['2026-12-21', 0, 1],
  ]);
  // Printemps : 1 h 59 puis 3 h, pas de 2 h
  assert.deepEqual(heuresDe(['2026-03-29T00:59:59Z', '2026-03-29T01:00:00Z']), [
    ['2026-03-29', 1, 1], ['2026-03-29', 3, 1],
  ]);
  // Automne : 2 h passe deux fois, une seule ligne
  assert.deepEqual(heuresDe(['2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z', '2026-10-25T02:00:00Z']), [
    ['2026-10-25', 2, 2], ['2026-10-25', 3, 1],
  ]);
  // Décalage de 5 h 30 : l'heure change à la demie UTC
  assert.deepEqual(heuresDe(['2026-12-20T18:29:59Z', '2026-12-20T18:30:00Z'], 'Asia/Kolkata'), [
    ['2026-12-20', 23, 1], ['2026-12-21', 0, 1],
  ]);
});

test('sessions : sous-agent compté dans celle de sa mère, sans changer son dossier ni son contexte', () => {
  const [mere, seule] = tables().sessions_antigravity;
  assert.deepEqual(mere, {
    session: 'mere-000', projet: '-code-a', jour: '2026-12-20', jourFin: '2026-12-21', debut: '2026-12-19 23:30',
    modele: 'gemini-4-carbon', ctxMax: 3000000, sousAgents: 2000000, cout: 18.3, appels: 4, jetons: 5900000,
    entree: 2200000, ecritureCache: null, lectureCache: 2500000, sortie: 1200000, reflexion: null,
    coutSuppose: 9, appelsSansTarif: 0, appelsIncomplets: 1,
  });
  assert.deepEqual([seule.session, seule.projet, seule.cout, seule.sousAgents], ['seule-00', SANS_DOSSIER, null, 0]);
  // Sous-agent sans aucun compteur : jetons non fournis, et non 0
  const muet = [etape('fille-001', '2026-12-20T10:00:00Z', 'gemini-4-carbon', null, null, null)];
  const [session] = tables(muet, []).sessions_antigravity;
  assert.deepEqual([session.sousAgents, session.jetons, session.cout, session.appels], [null, null, null, 1]);
  assert.deepEqual(controlerAntigravity(calculer(muet, []), tables(muet, [])).anomalies, []);
});

test('sessions : contexte max sur les seules réponses au contexte connu, null si aucune ne l\'est', () => {
  const ctxMax = (...contextes) => tables(contextes.map(([entree, lecture], i) => (
    etape('mere-0001', `2026-12-20T10:00:0${i}Z`, 'gemini-4-carbon', entree, lecture, 1)
  )), []).sessions_antigravity[0].ctxMax;
  assert.equal(ctxMax([500, null]), null);
  assert.equal(ctxMax([null, 500]), null);
  // 900k d'entrée, lecture inconnue : la taille n'est pas connue, même si elle dépasse les autres
  assert.equal(ctxMax([100, 200], [900_000, null], [50, 0]), 300);
  assert.equal(ctxMax([0, 0]), 0);
});

test('compactages : à part, hors du total ; aucun jeton fourni → null', () => {
  assert.deepEqual(tables().compactages_antigravity, [
    { jour: '2026-12-20', appels: 1, jetons: 10, entree: 7, ecritureCache: null, lectureCache: null, sortie: 3,
      reflexion: null },
    { jour: '2026-12-21', appels: 1, jetons: null, entree: null, ecritureCache: null, lectureCache: null, sortie: null,
      reflexion: null },
  ]);
  assert.deepEqual(calculer(REPONSES, []).total, calculer().total);
});

test('même résultat quel que soit l’ordre de l’archive ; aucune réponse → tables vides, sans anomalie', () => {
  // Même seconde que la réponse précédente : l'heure seule ne suffit pas à les ordonner
  const reponses = [...REPONSES, { ...REPONSES[4], conversation: 'autre-001', modele: 'gemini-4-neon-low' }];
  const envers = calculer([...reponses].reverse(), [...COMPACTAGES].reverse());
  assert.equal(JSON.stringify(envers), JSON.stringify(calculer(reponses)));
  const vides = tables([], []);
  const { reglages_antigravity: reglages, ...tablesReponses } = vides;
  assert.ok(Object.values(tablesReponses).every(lignes => lignes.length === 0));
  assert.equal(reglages.length, 1);
  assert.deepEqual(controlerAntigravity(calculer([], []), vides), { anomalies: [], aVerifier: [] });
});

test('contrôles : rien sur un calcul juste, sauf le modèle sans tarif, à vérifier', () => {
  assert.deepEqual(controlerAntigravity(calculer(), tables(), ['autre-id']), {
    anomalies: [], aVerifier: ['Antigravity : 1 réponse(s) sans tarif, coût inconnu : modele-inconnu'],
  });
});

const QUOTA = {
  quota: 'gemini', pct: 40, remise: '2026-12-27T16:00:00.000Z', debut: '2026-12-20T16:00:00.000Z',
  vuLe: '2026-12-22T09:00:00.000Z',
};
test('quotas : exportés tels que relevés ; doublon, % ou dates impossibles signalés', () => {
  const anomalies = (...quotas) => {
    const donnees = { ...calculer(), quotas };
    const t = construireTablesAntigravity(donnees);
    assert.deepEqual(t.quotas_antigravity, quotas);
    return controlerAntigravity(donnees, t).anomalies.join('\n');
  };
  assert.equal(anomalies(), '');
  // Dates inconnues, et fenêtre datée quelques minutes après son relevé (horloge du PC en retard) : permis
  assert.equal(anomalies(QUOTA, { ...QUOTA, quota: '3p', remise: null, debut: null }), '');
  assert.equal(anomalies({ ...QUOTA, debut: '2026-12-22T09:20:00.000Z' }), '');
  assert.match(anomalies(QUOTA, QUOTA), /un quota y est deux fois/);
  assert.match(anomalies({ ...QUOTA, pct: 101 }), /quota gemini : 101 %/);
  assert.match(anomalies({ ...QUOTA, pct: null }), /pct = null/);
  assert.match(anomalies({ ...QUOTA, debut: '2026-12-23T09:00:00.000Z' }), /compteur commencé/);
});

test('contrôles : chaque défaut est vu', () => {
  const casser = [
    [t => { t.jours_antigravity[0].cout += 0.01; }, /somme cout de « jours_antigravity »/],
    [t => { t.projets_antigravity.pop(); }, /somme appels de « projets_antigravity »/],
    [t => { t.projets_antigravity[0].jetons++; }, /somme jetons de « projets_antigravity »/],
    [t => { t.modeles_antigravity[0].sortie++; }, /somme sortie de « modeles_antigravity »/],
    // 0 au lieu de « non fourni »
    [t => { t.sessions_antigravity[0].reflexion = 0; }, /somme reflexion de « sessions_antigravity » = 0 ≠ total null/],
    [t => { t.compactages_antigravity[0].entree = 8; }, /somme entree de « compactages_antigravity »/],
    [t => { t.jours_antigravity[0].jetons = NaN; }, /jours_antigravity\[0\]\.jetons = NaN/],
    [t => { t.jours_antigravity[0].coutSuppose = -1; }, /coutSuppose = -1/],
    [t => { t.projets_antigravity[0].projet = null; }, /projet = null/],
    [t => { t.heures_antigravity[0].heure = 24; }, /heures_antigravity\[0\]\.heure = 24/],
    [t => { t.heures_antigravity[0].heure = -1; }, /heures_antigravity\[0\]\.heure = -1/],
    [t => { t.heures_antigravity[0].heure = 1.5; }, /heures_antigravity\[0\]\.heure = 1\.5/],
    [t => { t.heures_antigravity[1].appels++; }, /2026-12-20, gemini-4-carbon : somme appels des heures = 3 ≠ 2/],
    [t => { t.heures_antigravity[3].reflexion = 0; }, /claude-opus-5-5 : somme reflexion des heures = 0 ≠ null/],
    [t => { t.modeles_antigravity[0].coutLecture = 1; },
      /détail 2026-12-20, gemini-4-hydrogen-tiered : types = 10 \$/],
    // Coût total inconnu : une part chiffrée ne peut pas l'être
    [t => { t.modeles_antigravity[3].coutSortie = 0; }, /modele-inconnu : types = 0 \$ ≠ coût null/],
    [t => { t.modeles_antigravity[3].cout = 0; }, /modele-inconnu : types = 0 \$ ≠ coût 0 \$/],
    [t => { t.modeles_antigravity[1]['250k+']--; }, /gemini-4-carbon : tailles de contexte = 1 ≠ 2 appels/],
    [t => { delete t.modeles_antigravity[1].sansContexte; }, /gemini-4-carbon : tailles de contexte = NaN/],
    // Totaux justes, mais une heure rangée au mauvais jour ou sous le mauvais modèle
    [t => { t.heures_antigravity[1].jour = '2026-12-21'; },
      /2026-12-21, gemini-4-carbon : aucune ligne dans « modeles_/],
    [t => { t.heures_antigravity[0].modele = 'gemini-4-carbon'; },
      /2026-12-20, gemini-4-carbon : somme cout des heures = 15\.9 ≠ 6\.9/],
  ];
  for (const [defaut, attendu] of casser) {
    const t = tables();
    defaut(t);
    assert.match(controlerAntigravity(calculer(), t).anomalies.join('\n'), attendu);
  }
  const melange = controlerAntigravity(calculer(), tables(), ['mere-000']).anomalies;
  assert.match(melange.join(), /1 session\(s\) comptée\(s\) à la fois/);
});

test('écriture du cache sans tarif (Helium depuis le 12/01/2027) : comptée incomplète, sans anomalie (#209)', () => {
  const avecEcriture = (ts, modele, entree, lectureCache, sortie, ecritureCache) => ({
    ...etape('mere-0001', ts, modele, entree, lectureCache, sortie), ecritureCache,
  });
  const verifierCas = (reponses, compactages = []) => {
    const donnees = calculer(reponses, compactages);
    const t = construireTablesAntigravity(donnees);
    assert.deepEqual(controlerAntigravity(donnees, t).anomalies, []);
    return { donnees, t };
  };
  const tablesPrincipales = ['jours', 'projets', 'modeles', 'heures', 'sessions'];

  // 1. Helium post-12/01 avec ecritureCache > 0 et 3 compteurs connus : incomplet partout, 1 écriture sans tarif
  const c1 = verifierCas([avecEcriture('2027-02-01T10:00:00Z', 'gemini-helium-high', 1000, 2000, 500, 5000)]);
  assert.equal(c1.donnees.total.appelsIncomplets, 1);
  assert.equal(c1.donnees.ecrituresSansTarif, 1);
  for (const nom of tablesPrincipales) {
    assert.equal(c1.t[`${nom}_antigravity`][0].appelsIncomplets, 1, nom);
  }

  // 2. Helium post-12/01 avec seul ecritureCache > 0 : coût null (jamais 0), incomplet, 1 écriture sans tarif
  const c2 = verifierCas([avecEcriture('2027-02-01T11:00:00Z', 'gemini-helium-high', null, null, null, 5000)]);
  assert.equal(c2.donnees.total.cout, null);
  assert.equal(c2.donnees.total.appelsIncomplets, 1);
  assert.equal(c2.donnees.ecrituresSansTarif, 1);

  // 3. Helium post-12/01 avec ecritureCache === 0 : 0 jeton écrit coûte toujours 0 $, connu
  const c3 = verifierCas([avecEcriture('2027-02-01T12:00:00Z', 'gemini-helium-high', 1000, 2000, 500, 0)]);
  assert.equal(c3.donnees.total.appelsIncomplets, 0);
  assert.equal(c3.donnees.ecrituresSansTarif, 0);
  assert.equal(c3.donnees.total.coutEcriture, 0);

  // 4. Helium avant le 12/01/2027 avec ecritureCache > 0 : écriture gratuite, connue
  const c4 = verifierCas([avecEcriture('2027-01-11T23:59:59Z', 'gemini-helium-high', 1000, 2000, 500, 5000)]);
  assert.equal(c4.donnees.total.appelsIncomplets, 0);
  assert.equal(c4.donnees.ecrituresSansTarif, 0);
  assert.equal(c4.donnees.total.coutEcriture, 0);

  // 5. Modèle inconnu (sansTarif: true) et compactage (CHECKPOINT) : jamais comptés dans incomplets/ecrituresSansTarif
  const c5 = verifierCas(
    [avecEcriture('2027-02-01T10:00:00Z', 'modele-inconnu', 10, 20, 30, 5000)],
    [avecEcriture('2027-02-01T10:05:00Z', null, 10, 20, 30, 500)],
  );
  assert.equal(c5.donnees.total.appelsSansTarif, 1);
  assert.equal(c5.donnees.total.appelsIncomplets, 0);
  assert.equal(c5.donnees.ecrituresSansTarif, 0);
  assert.equal(c5.donnees.compactages.appelsIncomplets, 0);
});
