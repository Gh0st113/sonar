// Vue Claude de la page commune (#152) : passage des tables de l'export à celles de la vue, chiffres clés, part d'Opus,
// contexte, tendances, semaine de forfait et qualité des données. Calculs purs, valeurs attendues faites à la main.
// Lancer : node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agreger } from '../../plugin/dashboard/lib/agregats.mjs';
import { CYCLE_DEFAUT } from '../../plugin/dashboard/lib/semaine.mjs';
import { construireTables } from '../../plugin/dashboard/lib/tables.mjs';
import { detailAbsent, vueClaude } from '../../plugin/dashboard/page/claude.js';
import { LANGUES } from '../../plugin/dashboard/page/dico.js';
import { dernierJourDonnees, premierJourDonnees } from '../../plugin/dashboard/page/donnees.js';
import { estEnCours } from '../../plugin/dashboard/page/graphiques-tendances.js';
import { libelles } from '../../plugin/dashboard/page/libelles.js';
import { elementModele, noterModelesConnus } from '../../plugin/dashboard/page/modeles.js';
import {
  calculerChiffresCles, calculerContexte, calculerDossiers, calculerForfait, calculerJour, calculerModeles,
  calculerQualiteClaude, calculerResume, calculerRythme, calculerTendances, calculerTypes, construireCsvSessions,
  partFamille,
} from '../../plugin/dashboard/page/vue-calcul.js';

const ok = data => ({ status: 'ok', data });
const proche = (lu, attendu) => assert.ok(Math.abs(lu - attendu) < 1e-9, `${lu} au lieu de ${attendu}`);

// Ligne de la table « details » ; tranches : réponses par taille de contexte
const detail = ({ tranches = {}, ...champs }) => ({
  semaine: '2026-11-15', appels: 1, cout: 1, jetons: 100, entree: 5, ecritureCache: 5, lectureCache: 80, sortie: 10,
  coutEntree: 0.1, coutEcriture: 0.2, coutLecture: 0.3, coutSortie: 0.4, sansTarif: false,
  '0-50k': 0, '50-100k': 0, '100-150k': 0, '150-250k': 0, '250k+': 0, ...tranches, ...champs,
});

function creerCtx(brutes, champs = {}) {
  const tables = vueClaude(brutes);
  const enJetons = () => champs.unite === 'jetons';
  return {
    source: 'claude', periode: 'tout', filtreSessions: { modele: champs.modele ?? '' }, enJetons,
    resetDu: jour => new Date(`${jour}T10:00:00Z`),
    genereLe: () => null, jourParis: d => new Date(d.getTime() + 36e5).toISOString().slice(0, 10), // heure d'hiver
    champ: () => (enJetons() ? 'jetons' : 'cout'), nomModele: m => m,
    premierJour: () => premierJourDonnees(tables), dernierJour: () => dernierJourDonnees(tables),
    table: nom => tables[nom] ?? { status: 'error', data: [] }, ...champs,
  };
}

const HISTORIQUE = {
  details: ok([
    detail({
      jour: '2025-11-10', modele: 'Sonnet 5.5', cout: 100, jetons: 1000, appels: 20, tranches: { '0-50k': 20 },
    }),
    detail({ jour: '2026-03-15', modele: 'Opus 5.5', cout: 25, jetons: 300, appels: 5, tranches: { '250k+': 5 } }),
    detail({ jour: '2026-03-15', modele: 'Sonnet 5.5', cout: 25, jetons: 200, appels: 5, tranches: { '0-50k': 5 } }),
    detail({ jour: '2026-10-01', modele: 'Opus 4.8', cout: 20, jetons: 100, appels: 2, tranches: { '150-250k': 2 } }),
    detail({ jour: '2026-10-01', modele: 'Sonnet 5.5', cout: 20, jetons: 300, appels: 6, tranches: { '0-50k': 6 } }),
    detail({ jour: '2026-11-18', modele: 'Opus 5.5', cout: 20, jetons: 200, appels: 4, tranches: { '250k+': 3 } }),
    detail({ jour: '2026-11-20', modele: 'Sonnet 5.5', cout: 10, jetons: 100, appels: 2, tranches: { '0-50k': 3 } }),
  ]),
  sessions: ok([]),
};

test('chiffres clés, part d\'Opus (toutes versions) et contexte au-delà de 150k, par période', () => {
  const attendus = {
    7: [30, 300, 6, 20 / 30, 3 / 6], 90: [70, 700, 14, 40 / 70, 5 / 14],
    2026: [120, 1200, 24, 65 / 120, 10 / 24], tout: [220, 2200, 44, 65 / 220, 10 / 44],
  };
  for (const [periode, [cout, jetons, appels, opus, gros]] of Object.entries(attendus)) {
    const ctx = creerCtx(HISTORIQUE, { periode }), s = calculerChiffresCles(ctx);
    assert.deepEqual([s.cout, s.jetons, s.appels], [cout, jetons, appels], periode);
    proche(partFamille(ctx, 'Opus'), opus);
    proche(calculerContexte(ctx).partGros, gros);
  }
  proche(partFamille(creerCtx(HISTORIQUE, { periode: '7', unite: 'jetons' }), 'Opus'), 200 / 300);
  // Aucune donnée : rien à montrer, jamais un faux 0 %
  const vide = creerCtx(HISTORIQUE, { periode: '2024' });
  assert.deepEqual([calculerChiffresCles(vide), partFamille(vide, 'Opus'), calculerContexte(vide)], [null, null, null]);
});

// [jour, coût, champs] : 7 jours du 14 au 20 novembre, comparés aux 7 d'avant ; le 1er rend les deux périodes couvertes
const deuxSemaines = (...lignes) => ({
  details: ok([['2026-11-01', 0], ...lignes].map(([jour, cout, champs]) => (
    detail({ jour, cout, jetons: cout * 10, modele: 'Opus 5.5', ...champs })))),
  sessions: ok([]),
});

test('évolution : en % entier de la période d\'avant, seulement entre deux totaux complets', () => {
  const lire = (lignes, champs) => (
    calculerResume(creerCtx(deuxSemaines(...lignes), { periode: '7', ...champs })).evolution);
  const sansPrix = { cout: 0, sansTarif: true, modele: 'Inconnu 1', jetons: 340 };
  const cas = [
    ['hausse : 166 / 61 = 2,721', [['2026-11-10', 61], ['2026-11-20', 166]], 172],
    ['baisse : 61 / 166 = 0,367', [['2026-11-10', 166], ['2026-11-20', 61]], -63],
    ['rien avant', [['2026-11-20', 166]], null],
    ['plus rien ensuite', [['2026-11-10', 61], ['2026-11-20', 0]], -100],
    ['presque plus rien', [['2026-11-10', 1000], ['2026-11-20', 1]], -99],
    ['moins de 0,5 %', [['2026-11-10', 1000], ['2026-11-20', 1004]], null],
    ['+ 999 %', [['2026-11-10', 100], ['2026-11-20', 1099]], 999],
    ['+ 1 000 %', [['2026-11-10', 100], ['2026-11-20', 1100]], null],
    ['sans prix avant', [['2026-11-10', 61], ['2026-11-11', 0, sansPrix], ['2026-11-20', 166]], null],
    ['sans prix ensuite', [['2026-11-10', 61], ['2026-11-20', 166], ['2026-11-20', 0, sansPrix]], null],
  ];
  for (const [nom, lignes, attendu] of cas) assert.equal(lire(lignes), attendu, nom);
  // En jetons, une réponse sans prix compte : (1660 + 340) / 610 = 3,279
  assert.equal(lire([['2026-11-10', 61], ['2026-11-20', 166], ['2026-11-20', 0, sansPrix]], { unite: 'jetons' }), 228);
  // Période d'avant non couverte par les données
  assert.equal(calculerResume(creerCtx(deuxSemaines(['2026-11-20', 166]), { periode: '30' })).evolution, null);
});

test('dépense du jour : aujourd\'hui si les données en sont, sinon le dernier jour actif du modèle choisi', () => {
  const lire = (champs, maintenant = '2026-11-20T20:00:00Z') => (
    calculerJour(creerCtx(HISTORIQUE, champs), Date.parse(maintenant)));
  assert.deepEqual(lire({}), { jour: '2026-11-20', enCours: true, valeur: 10 });
  assert.deepEqual(lire({ unite: 'jetons' }), { jour: '2026-11-20', enCours: true, valeur: 100 });
  // Données d'aujourd'hui, le modèle n'a pas encore répondu : un vrai 0
  assert.deepEqual(lire({ modele: 'Opus 5.5' }), { jour: '2026-11-20', enCours: true, valeur: 0 });
  // Passé minuit à Paris (23 h UTC), les mêmes données sont celles de la veille
  const veille = { jour: '2026-11-20', enCours: false, valeur: 10 };
  assert.deepEqual(lire({}, '2026-11-20T23:00:00Z'), veille);
  assert.deepEqual(lire({ modele: 'Opus 5.5' }, '2026-11-20T23:00:00Z'), { ...veille, jour: '2026-11-18', valeur: 20 });
  // Journaux relus aujourd'hui, sans réponse
  const relu = { genereLe: () => Date.parse('2026-11-21T08:00:00Z') };
  for (const periode of ['7', 'tout', '2026']) {
    const lu = lire({ ...relu, periode }, '2026-11-21T09:00:00Z');
    assert.deepEqual(lu, { jour: '2026-11-21', enCours: true, valeur: 0 }, periode);
  }
  // Jour hors de la période demandée, ou modèle sans aucune réponse
  assert.equal(lire({ periode: '2025' }), null);
  assert.equal(lire({ periode: '2026-11-01..2026-11-19' }), null);
  assert.equal(lire({ periode: '7', modele: 'Opus 4.8' }, '2026-11-22T09:00:00Z'), null);
  assert.equal(lire({ modele: 'Absent 1' }, '2026-11-22T09:00:00Z'), null);
});

test('dépense du jour : prix inconnu, donc inconnue et non 0 $', () => {
  const brutes = deuxSemaines(['2026-11-20', 0, { sansTarif: true, modele: 'Inconnu 1', jetons: 70 }]);
  const lire = unite => calculerJour(creerCtx(brutes, { unite }), Date.parse('2026-11-20T20:00:00Z')).valeur;
  assert.deepEqual([lire('usd'), lire('jetons')], [null, 70]);
});

test('modèle sans tarif : coût inconnu, jamais 0 $ ; ses jetons et ses réponses restent comptés', () => {
  const brutes = {
    details: ok([
      detail({ jour: '2026-11-20', modele: 'Opus 9.9', cout: 0, coutSortie: 0, sansTarif: true, appels: 3 }),
      detail({ jour: '2026-11-20', modele: 'Opus 5.5', cout: 6, appels: 2 }),
    ]),
    heures: ok([
      { jour: '2026-11-20', heure: 9, modele: 'Opus 9.9', cout: 0, jetons: 100, appels: 3, sansTarif: 'true' },
    ]),
    sessions: ok([
      { session: 'a', modele: 'Opus 9.9', cout: 0, sansTarif: true },
      { session: 'b', modele: 'Opus 9.9', cout: 2, sansTarif: true },
      { session: 'c', modele: 'Opus 5.5', cout: 2, sansTarif: false },
    ].map(r => ({ ...r, jour: '2026-11-20', jourFin: '2026-11-20', appels: 3 }))),
  };
  const ctx = creerCtx(brutes), s = calculerChiffresCles(ctx);
  assert.deepEqual([s.cout, s.appels, s.jetons, s.partiel, s.parReponse], [6, 5, 200, true, 3]);
  const seul = calculerModeles(ctx).find(m => m.modele === 'Opus 9.9');
  assert.deepEqual([seul.valeur, seul.part, seul.parReponse, seul.sansTarif], [null, null, null, true]);
  assert.equal(ctx.table('heures').data[0].cout, null);
  assert.deepEqual(ctx.table('sessions').data.map(r => [r.cout, r.partiel]), [[null, false], [2, true], [2, false]]);
  assert.equal(calculerTypes(creerCtx(brutes, { modele: 'Opus 9.9' })).find(t => t.code === 'sortie').cout, null);
  assert.deepEqual(calculerQualiteClaude(ctx).modelesSansTarif, ['Opus 9.9']);
});

// De la réponse au CSV : le détail se perdait ENTRE l'export et la page, que les autres tests lisent chacun de son côté
const SESSIONS = {
  A: [['Opus 5.5', 2]], B: [['Opus 5.5', 3], ['Futur 9', 2]], B0: [['Haiku 5.5', 3], ['Futur 9', 2]],
  C: [['Futur 9', 3], ['Opus 5.5', 1]], D: [['Futur 9', 2]], D2: [['Futur 9', 2], ['Futur 10', 1]],
  E: [['Futur 9', 3], ['Haiku 5.5', 1]], F: [['Haiku 5.5', 1]],
};
const exporterSessions = () => exporterReponses(
  Object.entries(SESSIONS).flatMap(([session, modeles]) => modeles.flatMap(([modele, nombre]) => (
    Array.from({ length: nombre }, (_, i) => ({ ts: `2026-11-20T09:0${i}:00Z`, projet: 'p1', session, modele }))))),
);
function exporterReponses(reponses) {
  const appels = reponses.map(r => ({
    sousAgent: false, entree: 1, ecritureCache: 20, ecriture1h: 0, ecriture5m: 20, lectureCache: 300,
    sortie: r.modele === 'Opus 5.5' ? 50000 : 100, reflexion: 7, ...r,
  }));
  const reglages = { cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis: [] };
  const donnees = agreger({
    ...reglages, appels, limites: [], releves: [], paliers: {},
    tarifs: { 'Opus 5.5': [4, 20, 0.2], 'Haiku 5.5': [0.1, 0.5, 0.01] },
  });
  const { tables } = construireTables(donnees, {
    ...reglages, forfaits: [], trous: [], maintenant: Date.parse('2026-11-20T12:00:00Z'),
  });
  return Object.fromEntries(Object.entries(tables).map(([nom, lignes]) => [nom, ok(lignes)]));
}
function csvSessions(brutes, langue) {
  Object.assign(libelles, { langue, formats: LANGUES[langue] });
  try {
    const ctx = creerCtx(brutes, {
      langue, tri: { champ: 'session', sens: 1 }, locale: () => LANGUES[langue].locale, nomDossier: d => d,
      annees: () => ['2026'], dateHeureParis: d => d.toISOString(),
    });
    const [entetes, ...lignes] = construireCsvSessions(ctx).contenu.split('\r\n').map(l => l.split(','));
    return { entetes, parId: Object.fromEntries(lignes.map(l => [l[0], l])) };
  } finally {
    Object.assign(libelles, { langue: 'fr', formats: LANGUES.fr });
  }
}
// Export de la 0.14 : ni compteurs par type, ni réponses sans tarif
function avantDetailSessions(brutes) {
  const nouvelles = ['entree', 'ecritureCache', 'lectureCache', 'sortie', 'appelsSansTarif'];
  const anciennes = brutes.sessions.data.map(r => (
    Object.fromEntries(Object.entries(r).filter(([champ]) => !nouvelles.includes(champ)))));
  return { ...brutes, sessions: ok(anciennes) };
}

test('CSV des sessions : jetons par type et coût partiel, de la réponse au fichier', () => {
  const brutes = exporterSessions();
  const fr = csvSessions(brutes, 'fr'), en = csvSessions(brutes, 'en');
  assert.deepEqual(fr.entetes.slice(9), [
    'Jetons', 'Entrée neuve (jetons)', 'Écriture du cache (jetons)', 'Contexte relu (jetons)', 'Sortie (jetons)',
  ]);
  assert.deepEqual(en.entetes.slice(9), [
    'Tokens', 'Fresh input (tokens)', 'Cache write (tokens)', 'Context read back (tokens)', 'Output (tokens)',
  ]);
  assert.deepEqual(fr.parId.A.slice(9), ['100642', '2', '40', '600', '100000']);
  // [réserve, coût] : une part inconnue n'est jamais tue, et jamais écrite 0 $
  const lire = ({ parId }) => Object.fromEntries(Object.entries(parId).map(([id, l]) => [id, [l[4], l[8]]]));
  assert.deepEqual(lire(fr), {
    A: ['', '2'], B: ['coût partiel', '3'], B0: ['sans tarif', 'inconnu'], C: ['coût partiel', '1'],
    D: ['sans tarif', 'inconnu'], D2: ['sans tarif', 'inconnu'], E: ['sans tarif', 'inconnu'], F: ['', '0'],
  });
  assert.deepEqual(lire(en), {
    A: ['', '2'], B: ['partial cost', '3'], B0: ['no price', 'unknown'], C: ['partial cost', '1'],
    D: ['no price', 'unknown'], D2: ['no price', 'unknown'], E: ['no price', 'unknown'], F: ['', '0'],
  });
});

test('export d\'avant le détail des sessions : signalé, même CSV qu\'avant', () => {
  const neuf = exporterSessions(), ancien = avantDetailSessions(neuf);
  const { sessions: _, ...sansTable } = ancien, illisible = { ...ancien, sessions: { status: 'error', data: [] } };
  assert.deepEqual(
    [ancien, { ...ancien, sessions: ok([]) }, sansTable, illisible, neuf].map(detailAbsent),
    [true, false, false, false, false],
  );
  const { entetes, parId } = csvSessions(ancien, 'fr');
  assert.equal(entetes.length, 10);
  assert.deepEqual(
    ['A', 'B', 'C', 'D', 'E'].map(id => parId[id][4]), ['', '', 'coût partiel', 'sans tarif', 'sans tarif'],
  );
});

test('dossiers : un modèle sans tarif rend le coût inconnu ou partiel, de la réponse à la carte', () => {
  const [avant, apres] = ['2026-11-19', '2026-11-20'], cher = 'Opus 5.5', petit = 'Haiku 5.5', futur = 'Futur 9';
  const brutes = exporterReponses([
    ['connu', apres, cher], ['connu', apres, cher], ['connu', apres, cher], ['inconnu', apres, futur],
    ['un-jour', apres, cher], ['un-jour', apres, cher], ['un-jour', apres, futur],
    ['deux-jours', avant, cher], ['deux-jours', apres, futur],
    ['petit', avant, petit], ['petit', apres, futur],
  ].map(([projet, jour, modele]) => ({ ts: `${jour}T09:00:00Z`, projet, session: projet, modele })));
  const lire = (champs, tables = brutes) => Object.fromEntries(calculerDossiers(creerCtx(tables, champs))
    .map(d => [d.projet, [d.v, d.mentions.map(([texte]) => texte).join()]]));
  const inconnu = [null, 'sans tarif'];
  assert.deepEqual(lire(), {
    connu: [3, ''], 'un-jour': [2, 'coût partiel'], 'deux-jours': [1, 'coût partiel'], inconnu, petit: inconnu,
  });
  // « inconnu » passe après tous les montants
  assert.deepEqual(calculerDossiers(creerCtx(brutes)).map(d => d.v), [3, 2, 1, null, null]);
  // La période ne garde que le jour connu, ou que l'autre
  assert.deepEqual(lire({ periode: `${avant}..${avant}` }), { 'deux-jours': [1, ''], petit: [0, ''] });
  assert.deepEqual(lire({ periode: `${apres}..${apres}` })['deux-jours'], inconnu);
  // Les jetons de toutes les réponses sont connus : 50 321 par réponse Opus, 421 par autre réponse
  assert.deepEqual(lire({ unite: 'jetons' }), {
    connu: [150963, ''], 'un-jour': [101063, ''], 'deux-jours': [50742, ''], petit: [842, ''],
    inconnu: [421, ''],
  });
});

test('export d\'avant le compteur des dossiers : signalé, 0 $ y devient inconnu, le reste ne change pas', () => {
  const neuf = exporterReponses([
    { ts: '2026-11-20T09:00:00Z', projet: 'connu', session: 'a', modele: 'Opus 5.5' },
    { ts: '2026-11-20T09:00:00Z', projet: 'inconnu', session: 'b', modele: 'Futur 9' },
  ]);
  const ancien = { ...neuf, projets: ok(neuf.projets.data.map(({ appelsSansTarif, ...r }) => r)) };
  assert.deepEqual(
    [neuf, ancien, { ...ancien, projets: ok([]) }, { ...ancien, projets: { status: 'error', data: [] } }]
      .map(detailAbsent), [false, true, false, false],
  );
  assert.deepEqual(calculerDossiers(creerCtx(ancien)), [
    { projet: 'connu', v: 1, mentions: [] }, { projet: 'inconnu', v: null, mentions: [] },
  ]);
});

test('types de jetons : part du volume et part du coût ; la réflexion, déjà dans la sortie, n\'a pas de ligne', () => {
  const types = calculerTypes(creerCtx({ details: ok([detail({ jour: '2026-11-20', modele: 'Opus 5.5' })]) }));
  assert.deepEqual(types.map(t => [t.code, t.part, t.partCout]), [
    ['lectureCache', 0.8, 0.3], ['ecritureCache', 0.05, 0.2], ['sortie', 0.1, 0.4], ['entree', 0.05, 0.1],
  ]);
});

test('export d\'avant la 0.10 : totaux gardés, compteurs « non fournis », heures absentes sans erreur', () => {
  const brutes = {
    modeles: ok([{ jour: '2026-11-20', modele: 'Opus 5.5', cout: 4, jetons: 100, appels: 2 }]), sessions: ok([]),
  };
  assert.deepEqual([detailAbsent(brutes), detailAbsent(HISTORIQUE), detailAbsent({})], [true, false, false]);
  const ctx = creerCtx(brutes), s = calculerChiffresCles(ctx);
  assert.deepEqual([s.cout, s.appels, s.partRelue], [4, 2, null]);
  assert.deepEqual([ctx.table('heures').status, calculerContexte(ctx)], ['absente', null]);
  assert.ok(calculerTypes(ctx).every(t => t.jetons === null));
});

test('tendances : le jour de la remise à zéro est partagé entre deux semaines ; journaux manquants signalés', () => {
  const brutes = {
    details: ok([
      detail({ jour: '2026-11-15', semaine: '2026-11-08', modele: 'Opus 5.5', cout: 1 }),
      detail({ jour: '2026-11-15', semaine: '2026-11-15', modele: 'Opus 5.5', cout: 2 }),
      detail({ jour: '2026-11-16', semaine: '2026-11-15', modele: 'Haiku 5.5', cout: 4 }),
    ]),
    jours: ok([{ jour: '2026-11-15', manque: '' }, { jour: '2026-11-16', manque: 'effacés' }]),
    semaines: ok([{ debut: '2026-11-08', manque: '' }, { debut: '2026-11-15', manque: 'effacés' }]),
    mois: ok([{ mois: '2026-11', manque: '' }]),
  };
  const lire = (grain, champs) => calculerTendances(creerCtx(brutes, champs), grain).colonnes
    .map(c => [c.cle, c.total, c.manque]);
  assert.deepEqual(lire('jours'), [['2026-11-15', 3, ''], ['2026-11-16', 4, 'effacés']]);
  assert.deepEqual(lire('semaines'), [['2026-11-08', 1, ''], ['2026-11-15', 6, 'effacés']]);
  assert.deepEqual(lire('mois'), [['2026-11', 7, '']]);
  assert.deepEqual(lire('semaines', { modele: 'Haiku 5.5' }), [['2026-11-08', 0, ''], ['2026-11-15', 4, 'effacés']]);
});

test('semaine en cours (#97) : heure du cycle pour le forfait, dimanche pour une semaine du calendrier', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-15T20:00:00Z') });
  const ctx = heure => ({
    source: 'claude', jourParis: d => d.toISOString().slice(0, 10),
    resetDu: jour => new Date(`${jour}T${heure}:00Z`),
  });
  const lire = c => ['2026-11-08', '2026-11-15'].map(cle => estEnCours(cle, 'semaines', c));
  assert.deepEqual(lire(ctx('10:00')), [false, true]);
  assert.deepEqual(lire(ctx('22:00')), [true, true]);
  const calendrier = { ...ctx('10:00'), source: 'antigravity' };
  assert.deepEqual(['2026-11-02', '2026-11-09'].map(c => estEnCours(c, 'semaines', calendrier)), [false, true]);
  assert.deepEqual(['2026-10', '2026-11'].map(c => estEnCours(c, 'mois', calendrier)), [false, true]);
});

test('jour en cours : celui du fuseau de la page, pas celui de l\'UTC ; les autres jours sont finis', () => {
  const ctx = fuseau => ({
    source: 'claude', jourParis: d => new Intl.DateTimeFormat('sv-SE', { timeZone: fuseau }).format(d),
  });
  const lire = (fuseau, instant) => ['2026-11-14', '2026-11-15', '2026-11-16']
    .map(cle => estEnCours(cle, 'jours', ctx(fuseau), Date.parse(instant)));
  assert.deepEqual(lire('Europe/Paris', '2026-11-15T12:00:00Z'), [false, true, false]);
  assert.deepEqual(lire('Europe/Paris', '2026-11-15T23:30:00Z'), [false, false, true], '00:30 le 16 à Paris');
  assert.deepEqual(lire('America/New_York', '2026-11-15T23:30:00Z'), [false, true, false], '18:30 le 15 à New York');
});

test('semaine de forfait : plafond mesuré, repris d\'une semaine passée, atteint, coupée ; usage hors PC', () => {
  const ligne = champs => ({
    semaine: '2026-11-15', etat: 'projete', forfait: 'Max 5x', consomme: 50, consommeSortie: 1000, plafond: 200,
    sortie: 4000, horsEstime: null, promo: null, indicatifA: null, coupeeDepuis: null, ...champs,
  });
  const lire = (lignes, champs) => calculerForfait(creerCtx({ plafondsHebdo: ok(lignes) }, champs));
  const mesuree = lire([ligne({ semaine: '2026-11-08', consomme: 80 }), ligne({ horsEstime: 20 })]);
  assert.deepEqual([mesuree.part, mesuree.horsPC, mesuree.avant, mesuree.reference], [0.25, 0.2, 80, null]);
  assert.equal(lire([ligne({})], { unite: 'jetons' }).conso, 1000);

  const sans = { plafond: null, sortie: null };
  const reprise = lire([ligne({ semaine: '2026-11-08' }), ligne(sans)]);
  assert.deepEqual([reprise.plafond, reprise.reference, reprise.part], [200, '2026-11-08', 0.25]);
  // Autre forfait, ou plafond passé déjà dépassé : pas d'estimation
  assert.equal(lire([ligne({ semaine: '2026-11-08', forfait: 'Pro' }), ligne(sans)]).plafond, null);
  assert.equal(lire([ligne({ semaine: '2026-11-08' }), ligne({ ...sans, consomme: 210 })]).part, null);
  // Crédits supérieurs au consommé et aucune semaine mesurée : pas d'estimation non plus
  assert.equal(lire([ligne({ ...sans, consomme: 0, coutCredits: 1 })]).plafond, null);

  assert.equal(lire([ligne({ etat: 'atteint' })]).atteint, true);
  const coupee = lire([ligne({ etat: 'atteint', coupeeDepuis: '2026-11-17T12:00', horsEstime: 20 })]);
  assert.deepEqual(
    [coupee.coupee, coupee.atteint, coupee.plafond, coupee.part, coupee.horsPC], [true, false, null, null, 0],
  );
  // En cours, avec les colonnes d'après le reset : la jauge suit le nouveau compteur, sur le plafond déjà mesuré
  const apresReset = ligne({
    coupeeDepuis: '2026-11-15T10:00', depuisReset: '2026-11-17T12:00', consommeDepuis: 20, sortieDepuis: 500,
    plafondDepuis: 200, plafondDepuisSortie: null,
  });
  const ctxReset = creerCtx({ plafondsHebdo: ok([apresReset]) });
  const depuis = calculerForfait(ctxReset, Date.parse('2026-11-18T12:00:00Z'));
  assert.deepEqual([depuis.part, depuis.depuis.conso, depuis.depuis.mesureAvant], [0.1, 20, true]);
  // Le % officiel avancé du coût l'emporte sur consommé ÷ plafond ; les points pris ailleurs y sont compris
  const lireDepuis = (champs, options) => calculerForfait(
    creerCtx({ plafondsHebdo: ok([{ ...apresReset, ...champs }]) }, options), Date.parse('2026-11-18T12:00:00Z'));
  const estimee = lireDepuis({ etat: 'atteint', pctDepuis: 42, horsDepuis: 12 });
  assert.deepEqual([estimee.part, estimee.horsPC, estimee.prise], [0.3, 0.12, 0.42]);
  // « Atteint » décrit le segment d'avant le reset, pas ce compteur
  assert.deepEqual([estimee.depuis.atteint, estimee.depuis.mesureAvant], [false, false]);
  assert.equal(lireDepuis({ pctDepuis: 42, horsDepuis: null }, { unite: 'jetons' }).part, 0.42, 'même % en jetons');
  assert.equal(lireDepuis({ pctDepuis: 0, horsDepuis: null }).part, 0);
  assert.equal(lireDepuis({ pctDepuis: 100, horsDepuis: null }).depuis.atteint, true);
  assert.equal(lireDepuis({ pctDepuis: 99.9, horsDepuis: null }).depuis.atteint, false);
  assert.equal(lireDepuis({ pctDepuis: null, horsDepuis: null, plafondDepuis: null }).part, null);
  // Sans reset, le % officiel l'emporte aussi. Plafond pas encore mesuré : celui du compteur, pas celui d'une semaine
  // passée, qui ignorerait une promotion
  const lireSemaine = (champs, options) => calculerForfait(creerCtx({
    plafondsHebdo: ok([ligne({ semaine: '2026-11-08' }), ligne({ pctDepuis: 12, plafondDepuis: 410, ...champs })]),
  }, options), Date.parse('2026-11-18T12:00:00Z'));
  const officielle = lireSemaine({ pctDepuis: 50, horsEstime: 25 });
  assert.deepEqual([officielle.part, officielle.horsPC, officielle.prise], [0.25, 0.25, 0.5]);
  assert.equal(officielle.plafond, 200, 'plafond mesuré : inchangé');
  const debut = lireSemaine({ ...sans, promo: 'pure', plafondDepuisSortie: 9000 });
  assert.deepEqual([debut.part, debut.plafond, debut.reference], [0.12, 410, null]);
  assert.equal(lireSemaine({ ...sans, plafondDepuisSortie: 9000 }, { unite: 'jetons' }).plafond, 9000);
  const seule = lireSemaine({ ...sans, plafondDepuis: null });
  assert.deepEqual([seule.part, seule.plafond, seule.reference], [0.12, null, null], '% sans plafond connu');
  // Page rouverte la semaine suivante sans nouvel export : ce compteur est fini
  const finie = calculerForfait(ctxReset, Date.parse('2026-11-24T12:00:00Z'));
  assert.deepEqual([finie.enCours, finie.depuis, finie.part], [false, null, null]);
  assert.equal(calculerForfait(creerCtx({})), null);
});

test('jauge du forfait : même part et même rythme en dollars et en jetons, plafond écrit accordé à la jauge', () => {
  const ligne = champs => ({
    semaine: '2026-11-15', etat: 'enCours', forfait: 'Max 5x', consomme: 60, consommeSortie: 900, plafond: null,
    sortie: null, horsEstime: null, promo: null, indicatifA: null, coupeeDepuis: null, ...champs,
  });
  const passee = champs => ligne({
    semaine: '2026-11-08', etat: 'atteint', consomme: 100, consommeSortie: 1000, plafond: 100, sortie: 1000, ...champs,
  });
  // Milieu de la semaine du 15 novembre, puis le mardi d'après
  const mi = Date.parse('2026-11-18T22:00:00Z'), apres = Date.parse('2026-11-24T12:00:00Z');
  const lire = (lignes, unite, instant) => {
    const ctx = creerCtx({ plafondsHebdo: ok(lignes) }, { unite, genereLe: () => instant });
    const { part, prise, horsPC, reference, plafond, depuis, conso, credits } = calculerForfait(ctx, instant);
    // Montant écrit ÷ plafond écrit = jauge, quand elle vient de lui
    if (credits && conso && plafond) proche(Math.round(conso / plafond * 100) / 100, part);
    const rythme = calculerRythme(ctx, calculerForfait(ctx, instant), instant);
    return { commun: { part, prise, horsPC, reference, rythme }, plafond: depuis ? depuis.plafond : plafond };
  };
  // [nom, lignes, part attendue, plafond en dollars, plafond en jetons, instant]
  const cas = [
    ['plafond d\'une semaine passée', [passee(), ligne()], 0.6, 100, 1500],
    ['déjà au-dessus en jetons seulement', [passee(), ligne({ consommeSortie: 1100 })], 0.6, 100, 1833],
    ['déjà au-dessus en dollars', [passee(), ligne({ consomme: 110 })], null, null, null],
    ['semaine passée en promotion : plafond de base',
      [passee({ plafond: 200, plafondBase: 100, promo: 'pure' }), ligne()], 0.6, 100, 1500],
    ['usage hors de ce PC', [passee(), ligne({ horsEstime: 20 })], 0.6, 100, 1500],
    ['semaine finie, mélange changé après le relevé',
      [ligne({ etat: 'pasAtteint', consomme: 90, consommeSortie: 700, plafond: 150, sortie: 2000 })],
      0.6, 150, 1167, apres],
    // Crédits Fable : hors du forfait dans les deux unités
    ['crédits', [passee(), ligne({ coutCredits: 30, sortieCredits: 600 })], 0.3, 100, 1000],
    ['crédits et usage hors de ce PC', [passee(), ligne({ coutCredits: 30, sortieCredits: 600, horsEstime: 20 })],
      0.3, 100, 1000],
    ['crédits et % officiel', [ligne({
      coutCredits: 30, sortieCredits: 600, pctDepuis: 30, plafondDepuis: 100, plafondDepuisSortie: 1000,
    })], 0.3, 100, 1000],
    ['soustraction qui ne tombe pas juste', [passee(), ligne({ consomme: 36.08, coutCredits: 6.08 })], 0.3, 100, 3000],
    ['tout en crédits', [passee(), ligne({ coutCredits: 60, sortieCredits: 900 })], 0, 100, null],
    ['plus de crédits que de dépense', [passee(), ligne({ coutCredits: 61, sortieCredits: 900 })], 0, 100, null],
    ['rien consommé', [passee(), ligne({ consomme: 0, consommeSortie: 0 })], 0, 100, null],
    ['dépensé sans jeton de sortie', [passee(), ligne({ consommeSortie: 0 })], 0.6, 100, null],
    ['aucun plafond connu', [ligne()], null, null, null],
    ['export ancien, après un reset', [ligne({
      coupeeDepuis: '2026-11-17T10:00', depuisReset: '2026-11-17T10:00', consommeDepuis: 20, sortieDepuis: 500,
      plafondDepuis: 200,
    })], 0.1, 200, 5000],
    // Avec un % officiel, le plafond en jetons reste celui de l'export
    ['% officiel', [passee(), ligne({ pctDepuis: 40, plafond: 150, sortie: 1200 })], 0.4, 150, 1200],
    ['% officiel sans plafond connu', [passee(), ligne({ pctDepuis: 12 })], 0.12, null, null],
    ['% officiel, plafond du compteur', [passee(), ligne({ pctDepuis: 12, plafondDepuis: 410 })], 0.12, 410, null],
    ['% officiel, promotion en cours de route',
      [ligne({ pctDepuis: 40, promo: 'mixte', plafond: 150, sortie: 1200 })], 0.4, 150, 1200],
  ];
  for (const [nom, lignes, part, enDollars, enJetons, instant = mi] of cas) {
    const usd = lire(lignes, 'usd', instant), jetons = lire(lignes, 'jetons', instant);
    assert.deepEqual(jetons.commun, usd.commun, nom);
    assert.deepEqual([usd.commun.part, usd.plafond, jetons.plafond], [part, enDollars, enJetons], nom);
  }
  // 60 $ sur 150 $ à mi-semaine, dans les deux unités : le % officiel (40 %) prévoirait la même chose, pas 900 ÷ 1200
  assert.equal(lire(cas.at(-1)[1], 'jetons', mi).commun.rythme.prevision, 0.8);
});

test('couleurs d\'Opus figées sur tout l\'historique, quelle que soit la période filtrée', () => {
  const brutes = {
    details: ok([
      detail({ jour: '2026-10-15', modele: 'Opus 5.6', cout: 10 }),
      detail({ jour: '2026-12-01', modele: 'Opus 6.0', cout: 15 }),
      detail({ jour: '2026-12-10', modele: 'Opus 5.5', cout: 5 }),
    ]),
    sessions: ok([]),
  };
  try {
    const ctx = creerCtx(brutes, { periode: '7' });
    const lignes = calculerModeles(ctx);
    assert.deepEqual(lignes.map(m => m.modele), ['Opus 5.5']);
    assert.equal(elementModele('Opus 5.5').couleur, 'var(--cc-opus-2)');
    assert.equal(elementModele('Opus 5.6').couleur, 'var(--cc-opus-1)');
    assert.equal(elementModele('Opus 6.0').couleur, 'var(--cc-opus-0)');
  } finally {
    noterModelesConnus(null);
  }
});

// Semaine du dimanche 15 novembre 10:00 UTC, plafond de 200 $. MOITIE : 84 h plus tard, données lues à cet instant.
const MOITIE = '2026-11-18T22:00:00Z';
function lireRythme(champs, { lu = MOITIE, maintenant = lu, unite } = {}) {
  const ligne = {
    semaine: '2026-11-15', etat: 'projete', forfait: 'Max 5x', consomme: 100, consommeSortie: 1000, plafond: 200,
    sortie: 4000, horsEstime: null, promo: null, indicatifA: null, coupeeDepuis: null, ...champs,
  };
  const genereLe = () => (lu === null ? null : Date.parse(lu));
  const ctx = creerCtx({ plafondsHebdo: ok([ligne]) }, { unite, genereLe });
  const instant = Date.parse(maintenant ?? MOITIE);
  return calculerRythme(ctx, calculerForfait(ctx, instant), instant);
}
const iso = ms => (ms === null ? null : new Date(ms).toISOString().slice(0, 16));

test('rythme : prévision à la remise à zéro, et heure du plafond si elle tombe avant', () => {
  const lire = (champs, options) => {
    const r = lireRythme(champs, options);
    return [r.ecoule, Math.round(r.prevision * 1000) / 1000, iso(r.plafondLe)];
  };
  assert.deepEqual(lire({ consomme: 78 }), [0.5, 0.78, null]);
  assert.deepEqual(lire({ consomme: 0 }), [0.5, 0, null]);
  assert.deepEqual(lire({ consomme: 100 }), [0.5, 1, '2026-11-22T10:00'], 'pile à la remise à zéro');
  // 75 % en 84 h : 100 % en 112 h, soit 4 jours et 16 h après le dimanche 10:00
  assert.deepEqual(lire({ consomme: 150 }), [0.5, 1.5, '2026-11-20T02:00']);
  // 29 % ici et 10 % ailleurs
  assert.deepEqual(lire({ consomme: 58, horsEstime: 10 }), [0.5, 0.78, null]);
  assert.deepEqual(lire({}, { unite: 'jetons' }), lire({}), '100 $ sur 200, même si 1 000 jetons sur 4 000');
  // Le % officiel l'emporte sur 100 $ ÷ 200 $. Promotion finie en cours de semaine : le % a changé d'allure en route,
  // pas la dépense, qui prévoit donc mieux
  assert.deepEqual(lire({ pctDepuis: 40, plafondDepuis: 250 }), [0.5, 0.8, null]);
  assert.deepEqual(lire({ pctDepuis: 30, plafondDepuis: 200, promo: 'mixte', consomme: 80 }), [0.5, 0.8, null]);
});

test('rythme : mesuré à l\'heure des données, l\'horloge ne change que ce qui est déjà passé', () => {
  const a = lireRythme({ consomme: 150 }), b = lireRythme({ consomme: 150 }, { maintenant: '2026-11-19T08:00:00Z' });
  assert.deepEqual([b.ecoule, b.prevision, b.plafondLe], [a.ecoule, a.prevision, a.plafondLe]);
  assert.deepEqual([a.decale, b.decale, b.depasse], [false, true, false]);
  // 98 % en 84 h : 100 % 1 h 43 plus tard
  assert.equal(lireRythme({ consomme: 196 }, { maintenant: '2026-11-19T01:00:00Z' }).depasse, true);
  assert.equal(lireRythme({ consomme: 196 }).depasse, false, 'juste après une actualisation');
});

test('rythme : semaine coupée, tout part du dernier reset', () => {
  const coupee = {
    coupeeDepuis: '2026-11-17T10:00', depuisReset: '2026-11-17T10:00', consommeDepuis: 50, plafondDepuis: 200,
  };
  // Du mardi 10:00 au dimanche 10:00 : 5 jours, dont 2,5 écoulés
  const lu = '2026-11-19T22:00:00Z', r = lireRythme(coupee, { lu });
  assert.deepEqual([r.ecoule, r.prevision, r.depuisReset], [0.5, 0.5, true]);
  const avant = { ...coupee, etat: 'atteint', coupeeDepuis: '2026-11-15T10:00' };
  assert.equal(lireRythme(avant, { lu }).prevision, 0.5, 'plafond atteint avant le reset');
  assert.equal(lireRythme({ ...coupee, etat: 'atteint' }, { lu }), null, 'atteint depuis le reset');
  // 12 h sur 120 : le temps écoulé est connu, la prévision attend
  const recent = lireRythme(coupee, { lu: '2026-11-17T22:00:00Z' });
  assert.deepEqual([recent.ecoule, recent.prevision, recent.plafondLe, recent.depuisReset], [0.1, null, null, true]);
  assert.equal(lireRythme(coupee, { lu: '2026-11-17T09:00:00Z' }), null, 'données lues avant le reset');
  assert.equal(lireRythme({ ...coupee, plafondDepuis: null }, { lu }), null, 'plafond inconnu');
});

test('rythme : rien quand il est trop tard ou sans plafond, aucune prévision le premier jour', () => {
  const cas = {
    'données de plus de 24 h': [{}, { maintenant: '2026-11-19T22:01:00Z' }],
    'plafond inconnu': [{ plafond: null, sortie: null }],
    'plafond atteint': [{ etat: 'atteint' }],
    'tout pris': [{ consomme: 200 }],
    'pris avec le reste, ailleurs': [{ consomme: 180, horsEstime: 15 }],
    'semaine finie': [{}, { lu: '2026-11-22T09:00:00Z', maintenant: '2026-11-22T10:00:00Z' }],
    'export sans heure': [{}, { lu: null }],
  };
  for (const [nom, args] of Object.entries(cas)) assert.equal(lireRythme(...args), null, nom);
  // Même à une cadence qui atteindrait le plafond : rien n'est prévu avant 24 h pleines
  const presque = lireRythme({ consomme: 190 }, { lu: '2026-11-16T09:59:00Z' });
  assert.deepEqual([presque.prevision, presque.plafondLe, presque.depasse], [null, null, false]);
  assert.ok(lireRythme({ consomme: 190 }, { lu: '2026-11-16T10:00:00Z' }).plafondLe, '24 h écoulées');
  assert.ok(lireRythme({}, { maintenant: '2026-11-19T22:00:00Z' }), 'données de 24 h');
});

test('rythme : 168 h aussi la semaine du changement d\'heure', () => {
  const r = lireRythme({ semaine: '2026-10-18' }, { lu: '2026-10-21T22:00:00Z' });
  assert.deepEqual([r.ecoule, iso(r.fin)], [0.5, '2026-10-25T10:00']);
});
