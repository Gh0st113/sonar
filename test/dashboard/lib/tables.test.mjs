// Tests des tables du tableau de bord (tables.mjs), à partir de donnees.json calculé sur quelques réponses écrites à
// la main : jours et semaines continus, séries de modèles, sessions, codes, plafonds 5 h, format ancien.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { construireTables, formatAncien, cleAuto, GROUPES } from '../../../plugin/dashboard/lib/tables.mjs';
import { INTEGRES } from '../../../plugin/dashboard/lib/tarifs.mjs';
import { controler, rapport } from '../../../plugin/dashboard/lib/controles.mjs';
import { agreger } from '../../../plugin/dashboard/lib/agregats.mjs';
import { CYCLE_DEFAUT } from '../../../plugin/dashboard/lib/semaine.mjs';

const tarifs = {
  'Opus 5.5': [4, 20, 0.20], 'Haiku 5.5': [0.10, 0.50, 0.01], 'Opus 4.6': [5, 25, 0.50], 'Fable 5.2': [8, 40, 0.20],
};
const appel = (ts, champs = {}) => ({
  ts, projet: 'p1', session: 'session-1', sousAgent: false, modele: 'Opus 5.5',
  entree: 0, ecritureCache: 0, ecriture1h: 0, ecriture5m: 0, lectureCache: 0, sortie: 50000, reflexion: 0, ...champs,
}); // par défaut 1 $ : 50 000 jetons de sortie Opus 5.5
const SANS_PROMO = { promo: null, multiplicateur: null };
const donneesDe = appels => agreger({
  appels, limites: [], releves: [], tarifs, paliers: {}, cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis: [],
});
const construire = (donnees, reglages = {}) => construireTables(donnees, {
  cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis: [], forfaits: [], trous: [],
  maintenant: Date.parse('2026-11-18T12:00:00Z'), ...reglages,
});

test('jours continus : un jour sans appel vaut 0, un trou déclaré apparaît même après les données', () => {
  const donnees = donneesDe([appel('2026-11-16T12:00:00Z'), appel('2026-11-18T12:00:00Z')]);
  const { tables } = construire(donnees, { trous: [['2026-11-19', '2026-11-19', 'journaux perdus']] });
  assert.deepEqual(tables.jours, [
    { jour: '2026-11-16', cout: 1, appels: 1, jetons: 50000, manque: '' },
    { jour: '2026-11-17', cout: 0, appels: 0, jetons: 0, manque: '' },
    { jour: '2026-11-18', cout: 1, appels: 1, jetons: 50000, manque: '' },
    { jour: '2026-11-19', cout: 0, appels: 0, jetons: 0, manque: 'journaux perdus' },
  ]);
  assert.equal(tables.semaines.find(s => s.debut === '2026-11-15').manque, 'journaux perdus');
});

test('reglages (#16) : objectif de contexte écrit dans la ligne unique, 0.5 par défaut', () => {
  const donnees = donneesDe([appel('2026-11-16T12:00:00Z')]);
  assert.equal(construire(donnees).tables.reglages[0].partMaxContexte, 0.5);
  assert.equal(construire(donnees, { objectifContexte: { partMax: 0.4 } }).tables.reglages[0].partMaxContexte, 0.4);
  assert.equal(construire(donnees).tables.reglages.length, 1);
});

test('reglages : heure de lecture des journaux recopiée, null pour un donnees.json qui ne l\'a pas', () => {
  const donnees = donneesDe([appel('2026-11-16T12:00:00Z')]);
  const genereLe = '2026-11-18T11:48:00.000Z';
  assert.equal(construire({ ...donnees, genereLe }).tables.reglages[0].genereLe, genereLe);
  assert.equal(construire({ ...donnees, genereLe: undefined }).tables.reglages[0].genereLe, null);
});

test('semaines continues : une semaine vide vaut 0, la semaine en cours apparaît même sans réponse', () => {
  const donnees = donneesDe([appel('2026-11-02T12:00:00Z'), appel('2026-11-16T12:00:00Z')]);
  const { tables } = construire(donnees, { maintenant: Date.parse('2026-11-23T12:00:00Z') });
  assert.deepEqual(tables.semaines.map(s => [s.debut, s.cout]),
    [['2026-11-01', 1], ['2026-11-08', 0], ['2026-11-15', 1], ['2026-11-22', 0]]);
  assert.deepEqual(tables.plafondsHebdo.map(l => l.etat), ['pasAtteint', 'pasAtteint', 'pasAtteint', 'enCours']);
});

test('modèle hors de GROUPES : série automatique, mêmes colonnes dans chaque ligne', () => {
  const donnees = donneesDe([
    appel('2026-11-10T12:00:00Z'),
    appel('2026-11-16T12:00:00Z', { modele: 'Opus 4.6', sortie: 1000 }),
  ]);
  const { tables, series, inconnus } = construire(donnees);
  assert.equal(cleAuto('Opus 4.6'), 'm_opus_4-6');
  assert.deepEqual(inconnus, ['Opus 4.6']);
  assert.ok(series.includes('opus55') && series.includes('m_opus_4-6'));
  for (const ligne of tables.semaines) {
    for (const cle of ['opus55', 'm_opus_4-6', 'jopus55', 'jm_opus_4-6']) {
      assert.ok(cle in ligne, `${ligne.debut} : ${cle}`);
    }
  }
  const [avant, apres] = tables.semaines;
  assert.equal(avant.opus55, 1);
  assert.equal(avant['m_opus_4-6'], 0);
  assert.equal(apres['jm_opus_4-6'], 1000);
});

test('sessions : triées par coût décroissant, modèle principal = celui qui a donné le plus de réponses', () => {
  const donnees = donneesDe([
    appel('2026-11-16T09:00:00Z', { session: 'petite-session' }),
    appel('2026-11-16T10:00:00Z', { session: 'grosse-session', sortie: 100000 }),
    appel('2026-11-16T10:05:00Z', { session: 'grosse-session', modele: 'Haiku 5.5', sortie: 10 }),
    appel('2026-11-16T10:06:00Z', { session: 'grosse-session', modele: 'Haiku 5.5', sortie: 10 }),
  ]);
  const { tables } = construire(donnees);
  assert.deepEqual(tables.sessions.map(s => [s.session, s.modele, s.debut]),
    [['grosse-s', 'Haiku 5.5', '2026-11-16 10:00'], ['petite-s', 'Opus 5.5', '2026-11-16 09:00']]);
});

test('sessions : jetons par type, sous-agents compris, et réponses sans tarif de tous les modèles', () => {
  const donnees = donneesDe([
    appel('2026-11-16T10:00:00Z', { session: 'types', entree: 1, ecritureCache: 20, lectureCache: 300, sortie: 4000 }),
    appel('2026-11-16T10:01:00Z', {
      session: 'types', sousAgent: true, entree: 2, ecritureCache: 30, lectureCache: 400, sortie: 5000,
    }),
    // Modèle principal avec tarif ; deux autres sans, dont un sous-agent
    appel('2026-11-16T11:00:00Z', { session: 'melange' }),
    appel('2026-11-16T11:01:00Z', { session: 'melange' }),
    appel('2026-11-16T11:01:30Z', { session: 'melange' }),
    appel('2026-11-16T11:02:00Z', { session: 'melange', modele: 'Claude Futur 9' }),
    appel('2026-11-16T11:02:30Z', { session: 'melange', modele: 'Claude Futur 9' }),
    appel('2026-11-16T11:03:00Z', { session: 'melange', modele: 'Claude Futur 10', sousAgent: true }),
    appel('2026-11-16T12:00:00Z', { session: 'inconnue', modele: 'Claude Futur 9' }),
    appel('2026-11-16T12:01:00Z', { session: 'inconnue', modele: 'Claude Futur 10' }),
  ]);
  // Sortie directe, puis donnees.json relu : sansTarif absent, déduit de donnees.tarifs
  for (const lues of [donnees, { ...donnees, sansTarif: undefined, tarifs }]) {
    const parId = Object.fromEntries(construire(lues).tables.sessions.map(s => [s.session, s]));
    const { entree, ecritureCache, lectureCache, sortie, jetons } = parId.types;
    assert.deepEqual([entree, ecritureCache, lectureCache, sortie, jetons], [3, 50, 700, 9000, 9753]);
    assert.deepEqual(['types', 'melange', 'inconnue'].map(id => parId[id].appelsSansTarif), [0, 3, 2]);
    assert.equal(parId.melange.sansTarif, false);
  }
});

test('projets : le coût reste compté à 0 $, les réponses sans tarif sont dites', () => {
  const donnees = donneesDe([
    appel('2026-11-16T10:00:00Z'), appel('2026-11-16T10:01:00Z', { modele: 'Claude Futur 9' }),
    appel('2026-11-17T10:00:00Z', { projet: 'p2', modele: 'Claude Futur 9' }),
  ]);
  assert.deepEqual(construire(donnees).tables.projets, [
    { jour: '2026-11-16', projet: 'p1', cout: 1, appels: 2, jetons: 100000, appelsSansTarif: 1 },
    { jour: '2026-11-17', projet: 'p2', cout: 0, appels: 1, jetons: 50000, appelsSansTarif: 1 },
  ]);
});

test('types de jetons et tranches de contexte : des codes, la page fait les libellés', () => {
  const donnees = donneesDe([appel('2026-11-16T12:00:00Z', { entree: 40000, lectureCache: 80000 })]); // 120k
  const { tables } = construire(donnees);
  assert.deepEqual(tables.types.map(t => t.type), ['cacheRead', 'cacheWrite', 'output', 'input']);
  assert.deepEqual(tables.contexte.map(c => [c.tranche, c.appels]),
    [['0-50k', 0], ['50-100k', 0], ['100-150k', 1], ['150-250k', 0], ['250k+', 0]]);
});

test('types de jetons : une ligne par jour de Paris et par type, la somme retombe sur le total', () => {
  const donnees = donneesDe([
    appel('2026-11-16T12:00:00Z'), // 50 000 jetons de sortie Opus 5.5 = 1 $
    // 23:30 UTC = 00:30 à Paris le 18 : compté le 18, pas le 17
    appel('2026-11-17T23:30:00Z', { entree: 40000, lectureCache: 100000, sortie: 0 }),
  ]);
  const { tables } = construire(donnees);
  // 40 000 jetons d'entrée à 4 $ le million = 0,16 $ ; 100 000 lus en cache à 0,20 $ le million = 0,02 $
  assert.deepEqual(tables.types, [
    { jour: '2026-11-16', type: 'cacheRead', jetons: 0, cout: 0 },
    { jour: '2026-11-16', type: 'cacheWrite', jetons: 0, cout: 0 },
    { jour: '2026-11-16', type: 'output', jetons: 50000, cout: 1 },
    { jour: '2026-11-16', type: 'input', jetons: 0, cout: 0 },
    { jour: '2026-11-18', type: 'cacheRead', jetons: 100000, cout: 0.02 },
    { jour: '2026-11-18', type: 'cacheWrite', jetons: 0, cout: 0 },
    { jour: '2026-11-18', type: 'output', jetons: 0, cout: 0 },
    { jour: '2026-11-18', type: 'input', jetons: 40000, cout: 0.16 },
  ]);
  const somme = k => tables.types.reduce((s, t) => s + t[k], 0);
  assert.equal(somme('jetons'), 190000);
  assert.equal(Math.round(somme('cout') * 100) / 100, Math.round(donnees.total.cout * 100) / 100);
});

test('plafonds 5 h : relevés à 50 % et plus seulement, triés par moment', () => {
  const donnees = {
    ...donneesDe([appel('2026-11-16T07:00:00Z')]),
    plafonds: [{ type: '5h', atteinte: '2026-11-16T10:00:00Z', cout: 11, jetonsSortie: 3 }],
    projections: [
      { type: '5h', releve: '2026-11-16T09:00:00Z', pct: 40, plafondProjete: 10, sortieProjetee: 1 },
      { type: '5h', releve: '2026-11-16T08:00:00Z', pct: 60, plafondProjete: 12, sortieProjetee: 2 },
    ],
  };
  assert.deepEqual(construire(donnees).tables.plafonds5h, [
    { moment: '2026-11-16T08:00', etat: 'projete', pct: 60, plafond: 12, sortie: 2, ...SANS_PROMO },
    { moment: '2026-11-16T10:00', etat: 'atteint', pct: null, plafond: 11, sortie: 3, ...SANS_PROMO },
  ]);
});

test('plafonds 5 h (#134) : fenêtre à cheval sur le début d\'une promotion, puis fenêtre entière en promotion', () => {
  const promotions = [{
    debut: Date.parse('2026-11-16T10:00:00Z'), fin: Date.parse('2026-11-17T10:00:00Z'), multiplicateur: 2,
    fable: true, note: '',
  }];
  const releve = (ts, cinqH, cinqHReset) => ({ ts, cinqH, cinqHReset });
  const donnees = agreger({
    // Plafond de base 10 $ : 3 $ à 1x (30 %), puis 4 $ à 2x (20 %) → 50 % ; fenêtre suivante : 10 $ à 2x → 50 %
    appels: [
      appel('2026-11-16T09:00:00Z', { sortie: 150000 }), appel('2026-11-16T11:00:00Z', { sortie: 200000 }),
      appel('2026-11-16T14:00:00Z', { sortie: 500000 }),
    ],
    releves: [
      releve('2026-11-16T11:30:00Z', 50, '2026-11-16T13:00:00Z'),
      releve('2026-11-16T14:30:00Z', 50, '2026-11-16T18:00:00Z'),
    ],
    limites: [], tarifs, paliers: {}, cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis: [], promotions,
  });
  assert.deepEqual(construire(donnees).tables.plafonds5h, [
    // 7 $ dépensés + (10 − 5) × 2 ; jetons dans le même rapport : 350 000 × 17 ÷ 7
    {
      moment: '2026-11-16T11:30', etat: 'projete', pct: 50, plafond: 17, sortie: 850000,
      promo: 'mixte', multiplicateur: null,
    },
    {
      moment: '2026-11-16T14:30', etat: 'projete', pct: 50, plafond: 20, sortie: 1000000,
      promo: 'pure', multiplicateur: 2,
    },
  ]);
});

test('resets déclarés : une ligne par reset des deux formes, triés par semaine puis par instant', () => {
  const precis = (quand, semaine, type = 'hebdo') => ({ quand: Date.parse(quand), type, note: 'n', semaine });
  const { tables } = construire(donneesDe([appel('2026-11-16T12:00:00Z')]), {
    resets: { '2026-11-08': 'dimanche' },
    resetsPrecis: [
      precis('2026-11-17T12:00:00Z', '2026-11-15', 'fable'),
      precis('2026-11-16T12:00:00Z', '2026-11-15', 'hebdo'),
    ],
  });
  assert.deepEqual(tables.resets, [
    { quand: '', type: 'hebdo', note: 'dimanche', semaine: '2026-11-08' },
    { quand: '2026-11-16T12:00', type: 'hebdo', note: 'n', semaine: '2026-11-15' },
    { quand: '2026-11-17T12:00', type: 'fable', note: 'n', semaine: '2026-11-15' },
  ]);
});

test('plafondsFable (#6) : vide par défaut, rempli quand un relevé hebdo Fable existe', () => {
  assert.deepEqual(construire(donneesDe([appel('2026-11-16T12:00:00Z')])).tables.plafondsFable, []);
  const donnees = agreger({
    appels: [appel('2026-11-16T12:00:00Z', { modele: 'Fable 5.2', sortie: 50000 })], // 2 $ Fable
    limites: [],
    releves: [{ ts: '2026-11-17T12:00:00Z', fable: 25, fableReset: '2026-11-22T10:00:00Z' }],
    tarifs, paliers: {}, cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis: [],
  });
  const { tables } = construire(donnees);
  assert.equal(tables.plafondsFable.length, 1);
  assert.equal(tables.plafondsFable[0].plafond, 8);
  assert.equal(tables.plafondsFable[0].sortie, 200000);
});

test('format ancien : donnees.json sans champs par jour ou sans segments de reset → refusé', () => {
  const donnees = donneesDe([appel('2026-11-16T12:00:00Z')]);
  assert.equal(formatAncien(donnees), false);
  assert.equal(formatAncien({ ...donnees, jourProjet: undefined }), true);
  assert.equal(formatAncien({ ...donnees, projections: [{ type: 'hebdo' }] }), true);
  // Compteur des dossiers : 0 est une valeur normale, seule son absence est ancienne
  assert.equal(donnees.jourProjet['2026-11-16'].p1.appelsSansTarif, 0);
  const { appelsSansTarif, ...sansCompteur } = donnees.jourProjet['2026-11-16'].p1;
  assert.equal(formatAncien({ ...donnees, jourProjet: { '2026-11-16': { p1: sansCompteur } } }), true);
  assert.equal(formatAncien(donneesDe([])), false);
});

test('reconstructions : ligne total par jour, puis une ligne par cause présente ; donnees sans le champ = ancien format', () => {
  const donnees = donneesDe([
    appel('2026-11-16T10:00:00Z', { sortie: 0, lectureCache: 200000 }),
    appel('2026-11-16T10:31:00Z', { sortie: 0, ecritureCache: 40000, ecriture5m: 40000, lectureCache: 15000 }),
  ]);
  assert.deepEqual(construire(donnees).tables.reconstructions, [
    { jour: '2026-11-16', fil: 'principal', cause: 'total', nombre: 2, jetons: 40000, cout: 0.2 },
    { jour: '2026-11-16', fil: 'principal', cause: 'pause', nombre: 1, jetons: 40000, cout: 0.2 },
  ]);
  const { jourReconstructions, ...ancien } = donnees;
  assert.equal(formatAncien(ancien), true);
});

test('details et heures (#152) : par modèle ; le jour de la remise à zéro est partagé entre deux semaines', () => {
  // Dimanche 15/11 : remise à zéro à 10:00 UTC, 11 h à Paris
  const donnees = donneesDe([
    appel('2026-11-15T08:59:00Z', { entree: 1000, lectureCache: 60000 }),
    appel('2026-11-15T12:30:00Z', { ecritureCache: 260000, ecriture5m: 260000 }),
    appel('2026-11-15T12:40:00Z', { modele: 'Inconnu 1', sortie: 7 }),
  ]);
  const { tables } = construire(donnees);
  const tranches = (...n) => Object.fromEntries(
    ['0-50k', '50-100k', '100-150k', '150-250k', '250k+'].map((code, i) => [code, n[i]]),
  );
  const opus = { modele: 'Opus 5.5', appels: 1, sortie: 50000, sansTarif: false };
  const avant = { ...opus, cout: 1.016, jetons: 111000, entree: 1000, ecritureCache: 0, lectureCache: 60000 };
  const apres = { ...opus, cout: 2.3, jetons: 310000, entree: 0, ecritureCache: 260000, lectureCache: 0 };
  const inconnu = {
    modele: 'Inconnu 1', cout: 0, appels: 1, jetons: 7, entree: 0, ecritureCache: 0, lectureCache: 0, sortie: 7,
    sansTarif: true,
  };
  const jour = '2026-11-15';
  assert.deepEqual(tables.details, [
    { jour, semaine: '2026-11-08', ...avant, coutEntree: 0.004, coutEcriture: 0, coutLecture: 0.012, coutSortie: 1,
      ...tranches(0, 1, 0, 0, 0) },
    { jour, semaine: '2026-11-15', ...apres, coutEntree: 0, coutEcriture: 1.3, coutLecture: 0, coutSortie: 1,
      ...tranches(0, 0, 0, 0, 1) },
    { jour, semaine: '2026-11-15', ...inconnu, coutEntree: 0, coutEcriture: 0, coutLecture: 0, coutSortie: 0,
      ...tranches(1, 0, 0, 0, 0) },
  ]);
  assert.deepEqual(tables.heures, [
    { jour, heure: 9, ...avant }, { jour, heure: 13, ...apres }, { jour, heure: 13, ...inconnu },
  ]);
  for (const champ of ['details', 'heures']) assert.equal(formatAncien({ ...donnees, [champ]: undefined }), true);
});

test('details et heures : contrôlés contre le total, les types et les tailles de contexte', () => {
  const donnees = donneesDe([appel('2026-11-16T12:00:00Z', { entree: 3 })]);
  const { tables, series } = construire(donnees);
  const anomalies = (nom, champ, valeur) => controler({ ...donnees, tarifs }, {
    ...tables, [nom]: [{ ...tables[nom][0], [champ]: valeur }],
  }, { maintenant: Date.parse('2026-11-18T12:00:00Z'), groupes: series }).anomalies;
  assert.deepEqual(anomalies('details', 'appels', 1), []);
  assert.match(anomalies('details', 'cout', 1.2).join(), /somme cout de « details »/);
  assert.match(anomalies('heures', 'jetons', 5).join(), /somme jetons de « heures »/);
  assert.match(anomalies('details', 'coutSortie', 0.5).join(), /types = 0,5 \$ ≠ coût 1 \$/);
  assert.match(anomalies('details', '0-50k', 2).join(), /tailles de contexte = 2 ≠ 1 appels/);
});

test('plafonds 5 h (#134) : relevé à 100 % avant une promotion → fenêtre arrêtée là, non marquée', () => {
  const promotions = [{
    debut: Date.parse('2026-11-16T10:00:00Z'), fin: Date.parse('2026-11-17T10:00:00Z'), multiplicateur: 2,
    fable: true, note: '',
  }];
  const donnees = agreger({
    appels: [appel('2026-11-16T09:00:00Z', { sortie: 500000 })],
    releves: [{ ts: '2026-11-16T09:30:00Z', cinqH: 100, cinqHReset: '2026-11-16T13:00:00Z' }],
    limites: [], tarifs, paliers: {}, cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis: [], promotions,
  });
  assert.deepEqual(construire(donnees).tables.plafonds5h, [
    { moment: '2026-11-16T09:30', etat: 'projete', pct: 100, plafond: 10, sortie: 500000, ...SANS_PROMO },
  ]);
});

test('mois (#68) : mois continus sur 3 ans (Paris), sommes non arrondies, séries, trous et contrôles', () => {
  // 170 jetons de sortie Opus 5.5 = 0,0034 $ (arrondi à 0,00 $ par jour, mais 3 × 0,0034 = 0,0102 $ → 0,01 $ sur le
  // mois si l'on somme bien parJour et jourModeleTotal avant d'arrondir).
  const donnees = donneesDe([
    appel('2025-11-20T12:00:00Z', { sortie: 50000 }), // 2025-11 : 1 $
    // 2025-12-31 23:30 UTC = 2026-01-01 00:30 à Paris : compté en janvier 2026, décembre 2025 reste vide (0)
    appel('2025-12-31T23:30:00Z', { sortie: 100000 }), // 2026-01 : 2 $
    appel('2026-06-02T12:00:00Z', { sortie: 170 }),
    appel('2026-06-10T12:00:00Z', { sortie: 170 }),
    appel('2026-06-18T12:00:00Z', { sortie: 170 }),
    appel('2027-02-05T12:00:00Z', { modele: 'Opus 4.6', sortie: 40000 }), // 40k × 25 $/M = 1 $
  ]);
  const maintenant = Date.parse('2027-02-10T12:00:00Z');
  const trous = [
    ['2026-03-04', '2026-03-06', 'panne disque'],
    ['2026-03-20', '2026-03-21', 'second trou'],
  ];
  const { tables, series } = construire(donnees, { maintenant, trous });

  assert.equal(Object.keys(tables).length, 19);
  // De nov. 2025 à fév. 2027 inclus = 16 mois continus sans trou dans la suite des clés AAAA-MM
  assert.equal(tables.mois.length, 16);
  assert.equal(tables.mois[0].mois, '2025-11');
  assert.equal(tables.mois.at(-1).mois, '2027-02');

  const dec2025 = tables.mois.find(m => m.mois === '2025-12');
  assert.equal(dec2025.cout, 0);
  assert.equal(dec2025.appels, 0);
  assert.equal(dec2025.jetons, 0);
  assert.equal(dec2025.manque, '');

  const jan2026 = tables.mois.find(m => m.mois === '2026-01');
  assert.equal(jan2026.cout, 2);
  assert.equal(jan2026.opus55, 2);
  assert.equal(jan2026.jopus55, 100000);

  // Première raison du mois retenue, mois par ailleurs sans appel
  const mars2026 = tables.mois.find(m => m.mois === '2026-03');
  assert.equal(mars2026.cout, 0);
  assert.equal(mars2026.manque, 'panne disque');

  // Somme exacte avant arrondi : les 3 jours de juin valent 0 $ chacun dans jours, mais 0,01 $ au mois
  const joursJuin = tables.jours.filter(j => j.jour.startsWith('2026-06'));
  assert.equal(joursJuin.reduce((s, j) => s + j.cout, 0), 0);
  const juin2026 = tables.mois.find(m => m.mois === '2026-06');
  assert.equal(juin2026.cout, 0.01);
  assert.equal(juin2026.opus55, 0.01);
  assert.equal(juin2026.jopus55, 510);

  const fev2027 = tables.mois.find(m => m.mois === '2027-02');
  assert.equal(fev2027['m_opus_4-6'], 1);
  assert.equal(fev2027['jm_opus_4-6'], 40000);

  // Même jeu de colonnes de séries et j… que semaines sur chaque ligne
  const colsSem = Object.keys(tables.semaines[0]).filter(k => k !== 'debut').sort();
  for (const ligne of tables.mois) {
    assert.deepEqual(Object.keys(ligne).filter(k => k !== 'mois').sort(), colsSem);
  }

  // Contrôles complets sur le jeu multi-années : OK, et détection d'un écart sur mois
  const dAvecTarifs = { ...donnees, tarifs };
  const ok = controler(dAvecTarifs, tables, { maintenant, groupes: series });
  assert.equal(rapport(ok), 'CONTRÔLES : OK', rapport(ok));

  const casseGroupe = structuredClone(tables);
  casseGroupe.mois.find(m => m.mois === '2027-02')['m_opus_4-6'] = 0;
  const errGroupe = controler(dAvecTarifs, casseGroupe, { maintenant, groupes: series });
  assert.ok(errGroupe.anomalies.some(a => a.includes('mois 2027-02 : groupes')));

  const casseJetons = structuredClone(tables);
  casseJetons.mois.find(m => m.mois === '2026-01').jopus55 = 0;
  const errJetons = controler(dAvecTarifs, casseJetons, { maintenant, groupes: series });
  assert.ok(errJetons.anomalies.some(a => a.includes('mois 2026-01 : jetons des groupes')));
});

test('reglages et plafondsFable (#98) : timeZone dédié distinct de fuseau UTC du cycle', () => {
  const donnees = agreger({
    appels: [appel('2026-01-01T03:30:00Z', { modele: 'Fable 5.2', sortie: 50000 })],
    limites: [],
    // Ouverture 2026-01-01T03:00Z = 2025-12-31 22:00 à New York (vs 2026-01-01 04:00 à Paris)
    releves: [{ ts: '2026-01-01T04:00:00Z', fable: 25, fableReset: '2026-01-08T03:00:00Z' }],
    tarifs, paliers: {}, cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis: [], fuseau: 'America/New_York',
  });
  const { tables } = construire(donnees, {
    maintenant: Date.parse('2026-01-02T12:00:00Z'), fuseau: 'America/New_York',
  });
  assert.equal(tables.reglages[0].fuseau, 'UTC');
  assert.equal(tables.reglages[0].timeZone, 'America/New_York');
  assert.equal(tables.plafondsFable[0].semaine, '2025-12-31');
});

test('plafondsHebdo (#102) : porte le forfait de chaque semaine et reste compatible avec controles.mjs', () => {
  const donnees = donneesDe([
    appel('2026-11-02T12:00:00Z'),
    appel('2026-11-09T12:00:00Z'),
    appel('2026-11-16T12:00:00Z'),
    appel('2026-11-23T12:00:00Z'),
  ]);
  const forfaits = [
    { date: '2026-11-09', semaine: '2026-11-08', forfait: 'Pro', changement: false },
    { date: '2026-11-16', semaine: '2026-11-15', forfait: 'Max 5x', changement: true },
  ];
  const maintenant = Date.parse('2026-11-24T12:00:00Z');
  const { tables, series } = construire(donnees, {
    forfaits, resets: { '2026-11-22': 'reset manuel' }, maintenant,
  });
  assert.deepEqual(tables.plafondsHebdo.map(r => [r.semaine, r.forfait]), [
    ['2026-11-01', null],
    ['2026-11-08', 'Pro'],
    ['2026-11-15', 'Max 5x'],
    ['2026-11-22', 'Max 5x'],
  ]);
  const dAvecTarifs = { ...donnees, tarifs };
  assert.equal(rapport(controler(dAvecTarifs, tables, { maintenant, groupes: series })), 'CONTRÔLES : OK');

  // Ancien export sans colonne forfait : accepté sans anomalie
  const ancien = structuredClone(tables);
  for (const r of ancien.plafondsHebdo) delete r.forfait;
  assert.equal(rapport(controler(dAvecTarifs, ancien, { maintenant, groupes: series })), 'CONTRÔLES : OK');

  // Forfait incohérent dans plafondsHebdo : anomalie signalée
  const casse = structuredClone(tables);
  casse.plafondsHebdo[2].forfait = 'Pro';
  const err = controler(dAvecTarifs, casse, { maintenant, groupes: series });
  assert.ok(err.anomalies.some(a => a.includes('semaine 2026-11-15 : forfait')));
});

test('sessions et modeles (#103) : sousAgents, sansTarif (direct et relu) et contrôles de cohérence', () => {
  const donnees = donneesDe([
    appel('2026-11-16T10:00:00Z', { session: 'sans-sa', sortie: 50000 }),
    appel('2026-11-16T11:00:00Z', { session: 'avec-sa', sortie: 50000 }),
    appel('2026-11-16T11:02:00Z', {
      session: 'avec-sa', sousAgent: true, entree: 2000, lectureCache: 8000, sortie: 5000,
    }),
    appel('2026-11-16T12:00:00Z', {
      session: 'inconnue', modele: 'Claude Futur 9', entree: 1000, sortie: 4000,
    }),
  ]);
  const { tables, series } = construire(donnees);

  const parId = Object.fromEntries(tables.sessions.map(s => [s.session, s]));
  assert.equal(parId['sans-sa'].sousAgents, 0);
  assert.equal(parId['sans-sa'].sansTarif, false);
  assert.equal(parId['avec-sa'].sousAgents, 15000);
  assert.equal(parId['avec-sa'].sansTarif, false);
  assert.equal(parId.inconnue.sousAgents, 0);
  assert.equal(parId.inconnue.sansTarif, true);

  const parMod = Object.fromEntries(tables.modeles.map(m => [m.modele, m]));
  assert.equal(parMod['Opus 5.5'].sansTarif, false);
  assert.equal(parMod['Claude Futur 9'].sansTarif, true);

  // Relecture de donnees.json sur disque : sansTarif absent, déduit de donnees.tarifs
  const relu = { ...donnees, sansTarif: undefined, tarifs };
  const { tables: tablesRelues } = construire(relu);
  assert.equal(tablesRelues.modeles.find(m => m.modele === 'Claude Futur 9').sansTarif, true);
  assert.equal(tablesRelues.modeles.find(m => m.modele === 'Opus 5.5').sansTarif, false);
  assert.equal(tablesRelues.sessions.find(s => s.session === 'inconnue').sansTarif, true);
  assert.equal(tablesRelues.sessions.find(s => s.session === 'avec-sa').sansTarif, false);

  // Contrôles sur données saines (modèles tarifés uniquement) + détections d'anomalies sur sousAgents
  const dPropre = donneesDe([
    appel('2026-11-16T11:00:00Z', { session: 'avec-sa', sortie: 50000 }),
    appel('2026-11-16T11:02:00Z', { session: 'avec-sa', sousAgent: true, sortie: 10000 }),
  ]);
  const { tables: tablesPropres, series: seriesPropres } = construire(dPropre);
  const dAvecTarifs = { ...dPropre, tarifs };
  const opts = { maintenant: Date.parse('2026-11-18T12:00:00Z'), groupes: seriesPropres };
  assert.equal(rapport(controler(dAvecTarifs, tablesPropres, opts)), 'CONTRÔLES : OK');

  // Rétrocompatibilité : un ancien export sans la colonne sousAgents passe sans erreur
  const ancien = structuredClone(tablesPropres);
  delete ancien.sessions[0].sousAgents;
  assert.equal(rapport(controler(dAvecTarifs, ancien, opts)), 'CONTRÔLES : OK');

  // Anomalie : sousAgents > jetons
  const tropGrand = structuredClone(tablesPropres);
  tropGrand.sessions[0].sousAgents = tropGrand.sessions[0].jetons + 1;
  const errDepasse = controler(dAvecTarifs, tropGrand, opts);
  assert.ok(errDepasse.anomalies.some(a => a.includes('sousAgents') && a.includes('> jetons')));

  // Anomalie : sousAgents négatif
  const negatif = structuredClone(tablesPropres);
  negatif.sessions[0].sousAgents = -5;
  const errNeg = controler(dAvecTarifs, negatif, opts);
  assert.ok(errNeg.anomalies.some(a => a.includes('sousAgents = -5 (négatif)')));
});

test('GROUPES (#131) : Opus 5.6 en série dédiée opus56, Sonnet 5.6 regroupé dans sonnet', () => {
  assert.equal(GROUPES['Opus 5.6'], 'opus56');
  assert.equal(GROUPES['Sonnet 5.6'], 'sonnet');
  const d = agreger({
    appels: [
      appel('2026-11-16T10:00:00Z', { modele: 'Opus 5.6', sortie: 50000 }),    // 1 $
      appel('2026-11-16T11:00:00Z', { modele: 'Sonnet 5.6', sortie: 100000 }), // 1 $
      appel('2026-11-16T12:00:00Z', { modele: 'Sonnet 5.5', sortie: 100000 }), // 1 $
    ],
    limites: [], releves: [], tarifs: INTEGRES, paliers: {}, cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis: [],
  });
  const { tables, series, inconnus } = construire(d);
  assert.deepEqual(inconnus, []);
  assert.equal(tables.semaines[0].opus56, 1);
  assert.equal(tables.semaines[0].jopus56, 50000);
  assert.equal(tables.semaines[0].sonnet, 2);
  assert.equal(tables.semaines[0].jsonnet, 200000);
  assert.deepEqual(
    tables.modeles.map(m => [m.modele, m.cout, m.sansTarif]).sort(),
    [['Opus 5.6', 1, false], ['Sonnet 5.5', 1, false], ['Sonnet 5.6', 1, false]],
  );
  const opts = { maintenant: Date.parse('2026-11-18T12:00:00Z'), groupes: series };
  assert.equal(rapport(controler({ ...d, tarifs: INTEGRES }, tables, opts)), 'CONTRÔLES : OK');
});
