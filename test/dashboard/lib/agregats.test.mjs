// Tests du calcul de donnees.json (agregats.mjs) sur de petites réponses écrites à la main : coûts, jours et semaines,
// sessions, plafonds observés, projections et segments de reset.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agreger, indexer, entre, cumulEntre } from '../../../plugin/dashboard/lib/agregats.mjs';
import { analyserFable } from '../../../plugin/dashboard/lib/hebdo.mjs';
import { fabriquerNomProjet, NOM_SCRATCH_CLAUDE_DESKTOP } from '../../../plugin/dashboard/lib/reglages.mjs';
import { CYCLE_DEFAUT } from '../../../plugin/dashboard/lib/semaine.mjs';

const TARIFS = {
  tarifs: { 'Opus 5.5': [4, 20, 0.20], 'Haiku 5.5': [0.10, 0.50, 0.01], 'Fable 5.2': [8, 40, 0.20] },
  paliers: { 'Haiku 5.5': { seuil: 100000, tarif: [0.50, 2.50, 0.05] } },
};
// Opus 5.5 : 50 000 jetons de sortie × 20 $ par million = 1 $ ; Fable 5.2 : 25 000 × 40 $ par million = 1 $
const UN_DOLLAR = { sortie: 50000 };
const UN_DOLLAR_FABLE = { modele: 'Fable 5.2', sortie: 25000 };
const appel = (ts, champs = {}) => ({
  ts, projet: 'p1', session: 'session-1', sousAgent: false, modele: 'Opus 5.5',
  entree: 0, ecritureCache: 0, ecriture1h: 0, ecriture5m: 0, lectureCache: 0, sortie: 0, reflexion: 0, ...champs,
});
const calculer = (appels, extra = {}) => agreger({
  appels, limites: [], compactages: [], releves: [], ...TARIFS, cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis: [], ...extra,
});
const proche = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test('coût : tarif × jetons, écriture cache à 1,25 × (5 min) ou 2 × (1 h) le prix de l\'entrée', () => {
  const { total } = calculer([appel('2026-11-16T12:00:00Z', {
    entree: 1e6, ecritureCache: 2e6, ecriture5m: 1e6, ecriture1h: 1e6, lectureCache: 1e6, sortie: 1e6,
  })]);
  assert.equal(total.coutEntree, 4);
  assert.equal(total.coutEcriture, 13);
  assert.equal(total.coutLecture, 0.2);
  assert.equal(total.coutSortie, 20);
  proche(total.cout, 37.2);
});

test('palier : au-delà du seuil, toute la requête au tarif haut ; modèle sans tarif compté 0 $ et signalé', () => {
  const haiku = { modele: 'Haiku 5.5', entree: 60000, sortie: 1000 };
  const r = calculer([
    appel('2026-11-16T12:00:00Z', { ...haiku, session: 'haut', lectureCache: 50000 }),
    appel('2026-11-16T12:01:00Z', { ...haiku, session: 'pile', lectureCache: 40000 }),
    appel('2026-11-16T12:02:00Z', { session: 'truc', modele: 'Truc 9', entree: 1e6 }),
  ]);
  const session = id => r.sessions.find(s => s.id === id);
  proche(session('haut').cout, 0.03 + 0.0025 + 0.0025); // 110 000 > 100 000 : tarif haut partout
  proche(session('pile').cout, 0.006 + 0.0004 + 0.0005); // 100 000 pile : pas au-delà
  assert.equal(session('truc').cout, 0);
  assert.deepEqual(r.sansTarif, ['Truc 9']);
});

test('dossiers : réponses sans tarif comptées par jour et par dossier, sous-agents compris', () => {
  const futur = { modele: 'Futur 9', sortie: 10 };
  const { jourProjet } = calculer([
    appel('2026-11-16T12:00:00Z', UN_DOLLAR), appel('2026-11-16T12:01:00Z', futur),
    appel('2026-11-16T12:02:00Z', { ...futur, sousAgent: true }), appel('2026-11-17T12:00:00Z', UN_DOLLAR),
    appel('2026-11-17T12:01:00Z', { ...futur, projet: 'p2' }),
  ]);
  const lire = (jour, projet) => [jourProjet[jour][projet].appels, jourProjet[jour][projet].appelsSansTarif];
  assert.deepEqual(
    [lire('2026-11-16', 'p1'), lire('2026-11-17', 'p1'), lire('2026-11-17', 'p2')], [[3, 2], [1, 0], [1, 1]],
  );
});

test('semaine du cycle en UTC, jour calendaire de Paris', () => {
  const r = calculer([
    appel('2026-11-15T09:59:00Z', UN_DOLLAR), // dimanche avant 10:00 UTC : semaine d'avant
    appel('2026-11-15T10:00:00Z', UN_DOLLAR),
    appel('2026-11-15T23:30:00Z', UN_DOLLAR), // 00:30 lundi à Paris
  ]);
  assert.deepEqual(Object.keys(r.parSemaine).sort(), ['2026-11-08', '2026-11-15']);
  assert.equal(r.parSemaine['2026-11-15'].cout, 2);
  assert.equal(r.parSemaine['2026-11-15'].modeles['Opus 5.5'], 2);
  assert.equal(r.parSemaine['2026-11-15'].jetonsModeles['Opus 5.5'], 100000);
  assert.deepEqual(Object.keys(r.parJour).sort(), ['2026-11-15', '2026-11-16']);
  assert.equal(r.parJour['2026-11-15'].appels, 2);
  assert.equal(r.jourProjet['2026-11-16'].p1.cout, 1);
  assert.equal(r.jourModeleTotal['2026-11-16']['Opus 5.5'].appels, 1);
  assert.equal(r.sessions[0].jour, '2026-11-15');
  assert.equal(r.sessions[0].jourFin, '2026-11-16');
});

test('session : contexte maximal hors sous-agents, jetons des sous-agents à part, réponses par modèle', () => {
  const s = 'principale-xyz', jour = '2026-11-16T';
  const r = calculer([
    appel(jour + '10:00:00Z', { session: s, entree: 1000, lectureCache: 39000, sortie: 100 }), // 40k
    appel(jour + '10:01:00Z', { session: s, sousAgent: true, lectureCache: 300000 }), // 300k, sous-agent
    appel(jour + '10:02:00Z', { session: s, modele: 'Haiku 5.5', entree: 120000 }), // 120k
  ]);
  assert.equal(r.sessions.length, 1);
  const session = r.sessions[0];
  assert.equal(session.id, 'principa');
  assert.equal(session.ctxMax, 120000);
  assert.equal(session.sousAgents, 300000);
  assert.deepEqual(session.modeles, { 'Opus 5.5': 2, 'Haiku 5.5': 1 });
  assert.deepEqual(r.jourTailles['2026-11-16'], [1, 0, 1, 0, 1]);
});

test('plafond hebdo observé : coût de l\'ouverture de la fenêtre au message ; message répété compté une fois', () => {
  const r = calculer([
    appel('2026-11-15T09:59:00Z', UN_DOLLAR), // fenêtre d'avant
    appel('2026-11-16T12:00:00Z', UN_DOLLAR),
    appel('2026-11-18T11:00:00Z', { sortie: 100000 }), // 2 $
    appel('2026-11-18T12:30:00Z', UN_DOLLAR), // après le message
  ], {
    limites: [
      { ts: '2026-11-18T12:00:00Z', type: 'hebdo', h: 0, min: 0 },
      { ts: '2026-11-18T13:00:00Z', type: 'hebdo', h: 0, min: 0 },
    ],
  });
  assert.deepEqual(r.plafonds, [{
    type: 'hebdo', atteinte: '2026-11-18T12:00:00Z', debutFenetre: '2026-11-15T10:00:00.000Z',
    debutSegment: '2026-11-15T10:00:00.000Z', reset: '2026-11-22T10:00:00.000Z',
    cout: 3, appels: 2, jetonsSortie: 150000,
  }]);
});

test('plafond 5 h : remise à zéro annoncée en heure de Paris, fenêtre des 5 h qui la précèdent', () => {
  const r = calculer([appel('2026-11-16T05:00:00Z', UN_DOLLAR), appel('2026-11-16T07:00:00Z', UN_DOLLAR)], {
    limites: [{ ts: '2026-11-16T08:00:00Z', type: '5h', h: 11, min: 30 }], // 11:30 à Paris = 10:30 UTC en novembre
  });
  assert.equal(r.plafonds.length, 1);
  assert.equal(r.plafonds[0].reset, '2026-11-16T10:30:00.000Z');
  assert.equal(r.plafonds[0].debutFenetre, '2026-11-16T05:30:00.000Z');
  assert.equal(r.plafonds[0].cout, 1);
});

test('relevé : coût depuis le début du segment ÷ % ; un reset précis coupe la fenêtre ; % sous 10 ignoré', () => {
  const reset = {
    quand: Date.parse('2026-11-17T12:00:00Z'), type: 'hebdo', note: 'reset du mardi', semaine: '2026-11-15',
  };
  const fins = { hebdoReset: '2026-11-22T10:00:00Z', cinqHReset: '2026-11-18T02:00:00Z' };
  const r = calculer([
    appel('2026-11-16T12:00:00Z', UN_DOLLAR), // 1er segment
    appel('2026-11-17T13:00:00Z', UN_DOLLAR), // 2e segment
    appel('2026-11-17T20:00:00Z', { sortie: 100000 }), // 2e segment, 2 $
  ], {
    resetsPrecis: [reset],
    releves: [
      { ts: '2026-11-18T00:00:00Z', hebdo: 20, cinqH: 5, ...fins },
      { ts: '2026-11-18T01:00:00Z', hebdo: 9, cinqH: 9, ...fins },
    ],
  });
  assert.deepEqual(r.projections, [{
    type: 'hebdo', releve: '2026-11-18T00:00:00Z', pct: 20, debutFenetre: '2026-11-15T10:00:00.000Z',
    debutSegment: '2026-11-17T12:00:00.000Z', coutAuReleve: 3, plafondProjete: 15, sortieProjetee: 750000,
  }]);
  // 9 % : trop bas pour projeter un plafond, mais c'est le dernier % officiel, dont part la jauge
  assert.deepEqual(r.compteurHebdo, {
    releve: '2026-11-18T01:00:00Z', pct: 9, debutSegment: '2026-11-17T12:00:00.000Z', coutAuReleve: 3,
  });
  assert.equal(calculer([]).compteurHebdo, null, 'aucun relevé');
  const W = '2026-11-15T10:00:00.000Z', R = '2026-11-17T12:00:00.000Z', fin = '2026-11-22T10:00:00.000Z';
  assert.deepEqual(r.segmentsHebdo, [
    { semaine: '2026-11-15', debut: W, fin: R, cout: 1, sortie: 50000 },
    { semaine: '2026-11-15', debut: R, fin, cout: 3, sortie: 150000 },
  ]);
  assert.deepEqual(r.resetsDeclares.precis,
    [{ quand: '2026-11-17T12:00:00.000Z', type: 'hebdo', note: 'reset du mardi', semaine: '2026-11-15' }]);
});

test('reset précis à l\'instant exact du début de semaine : ne coupe rien (pas de segment vide)', () => {
  const reset = quand => ({ quand: Date.parse(quand), type: 'hebdo', note: '', semaine: '2026-11-15' });
  const seul = calculer([appel('2026-11-16T12:00:00Z', UN_DOLLAR)], {
    resetsPrecis: [reset('2026-11-15T10:00:00Z')],
    releves: [{ ts: '2026-11-17T00:00:00Z', hebdo: 20, hebdoReset: '2026-11-22T10:00:00Z' }],
  });
  assert.deepEqual(seul.segmentsHebdo, []);
  assert.equal(seul.projections[0].debutSegment, '2026-11-15T10:00:00.000Z');
  // Avec un second reset dans la semaine : deux segments, pas trois
  const avecUnAutre = calculer([appel('2026-11-16T12:00:00Z', UN_DOLLAR)], {
    resetsPrecis: [reset('2026-11-15T10:00:00Z'), reset('2026-11-17T12:00:00Z')],
  });
  assert.deepEqual(avecUnAutre.segmentsHebdo.map(s => [s.debut, s.cout]),
    [['2026-11-15T10:00:00.000Z', 1], ['2026-11-17T12:00:00.000Z', 0]]);
});

// Reconstructions du cache (24/11). Contexte de l'appel précédent = 200k relus ; une reconstruction relit moins de 100k
// et écrit au moins 20k. 40 000 jetons écrits en cache 5 min Opus 5.5 = 40 000 × 1,25 × 4 $ / M = 0,20 $.
const LU = { lectureCache: 200000 };
const REECRIT = { ecritureCache: 40000, ecriture5m: 40000, lectureCache: 15000 };
const causes = (appels, compactages = [], fil = 'principal', cache, formes = []) => {
  const { jourReconstructions: j } = calculer(appels, { compactages, cache, formes });
  return Object.fromEntries(Object.entries(j).filter(([, l]) => l[fil]).map(([jour, l]) =>
    [jour, Object.fromEntries(Object.entries(l[fil]).filter(([, v]) => v.nombre).map(([c, v]) => [c, v.nombre]))]));
};

test('reconstruction : compactage entre les deux réponses → compactage, coût = celui de l\'écriture', () => {
  const appels = [appel('2026-11-16T10:00:00Z', LU), appel('2026-11-16T10:31:00Z', REECRIT)];
  const compactages = [{ ts: '2026-11-16T10:30:00Z', session: 'session-1' }];
  assert.deepEqual(causes(appels, compactages), { '2026-11-16': { total: 2, compactage: 1 } });
  const l = calculer(appels, { compactages }).jourReconstructions['2026-11-16'].principal;
  assert.equal(l.compactage.jetons, 40000);
  proche(l.compactage.cout, 0.2);
  proche(l.total.cout, 0.2);
  // Compactage d'une autre session : sans effet (ici écart de 31 min, cache 5 min : pause)
  assert.deepEqual(causes(appels, [{ ts: '2026-11-16T10:30:00Z', session: 'autre' }]),
    { '2026-11-16': { total: 2, pause: 1 } });
});

test('reconstruction : pause selon la durée du cache (5 min, ou 1 h si la session a écrit en cache 1 h)', () => {
  const cinq = [appel('2026-11-16T10:00:00Z', LU), appel('2026-11-16T10:04:00Z', REECRIT)];
  assert.deepEqual(causes(cinq), { '2026-11-16': { total: 2, autre: 1 } });
  const dix = [appel('2026-11-16T10:00:00Z', LU), appel('2026-11-16T10:10:00Z', REECRIT)];
  assert.deepEqual(causes(dix), { '2026-11-16': { total: 2, pause: 1 } });
  const heure = { ...LU, ecritureCache: 1000, ecriture1h: 1000 };
  const avant1h = [appel('2026-11-16T10:00:00Z', heure), appel('2026-11-16T10:50:00Z', REECRIT)];
  assert.deepEqual(causes(avant1h), { '2026-11-16': { total: 2, autre: 1 } });
  const apres1h = [appel('2026-11-16T10:00:00Z', heure), appel('2026-11-16T11:10:00Z', REECRIT)];
  assert.deepEqual(causes(apres1h), { '2026-11-16': { total: 2, pause: 1 } });
});

test('reconstruction : changement de modèle ; l\'étape du conseiller (même heure) ne compte pas comme un changement', () => {
  const change = [appel('2026-11-16T10:00:00Z', LU), appel('2026-11-16T10:01:00Z', { ...REECRIT, modele: 'Haiku 5.5' })];
  assert.deepEqual(causes(change), { '2026-11-16': { total: 2, modele: 1 } });
  const conseiller = [
    appel('2026-11-16T10:00:00Z', LU),
    appel('2026-11-16T10:01:00Z', { lectureCache: 210000 }),
    appel('2026-11-16T10:01:00Z', { modele: 'Haiku 5.5', ecritureCache: 30000, ecriture5m: 30000 }),
  ];
  assert.deepEqual(causes(conseiller), { '2026-11-16': { total: 3 } });
});

test('reconstruction : ni assez écrit, ni assez perdu, ni premier appel, ni sous-agent', () => {
  const peuEcrit = [appel('2026-11-16T10:00:00Z', LU), appel('2026-11-16T10:01:00Z', { ...REECRIT, ecritureCache: 10000 })];
  const garde = [appel('2026-11-16T10:00:00Z', LU), appel('2026-11-16T10:01:00Z', { ...REECRIT, lectureCache: 150000 })];
  const premier = [appel('2026-11-16T10:00:00Z', REECRIT)];
  for (const appels of [peuEcrit, garde, premier]) {
    assert.ok(Object.values(causes(appels)).every(l => Object.keys(l).join() === 'total'));
  }
  const sous = [appel('2026-11-16T10:00:00Z', LU), appel('2026-11-16T10:20:00Z', { ...REECRIT, sousAgent: true })];
  assert.deepEqual(causes(sous), { '2026-11-16': { total: 1 } });
});

test('reconstruction : forme de la requête changée entre les deux réponses → outils ; même empreinte ou première forme du fil → autre', () => {
  const appels = [appel('2026-11-16T10:00:00Z', LU), appel('2026-11-16T10:01:00Z', REECRIT)];
  const forme = (ts, empreinte, agent) => ({ ts, session: 'session-1', agent, empreinte });
  const change = [forme('2026-11-16T09:59:00Z', 'aaaa'), forme('2026-11-16T10:00:30Z', 'bbbb')];
  assert.deepEqual(causes(appels, [], 'principal', undefined, change), { '2026-11-16': { total: 2, outils: 1 } });
  const meme = [forme('2026-11-16T09:59:00Z', 'aaaa'), forme('2026-11-16T10:00:30Z', 'aaaa')];
  assert.deepEqual(causes(appels, [], 'principal', undefined, meme), { '2026-11-16': { total: 2, autre: 1 } });
  assert.deepEqual(causes(appels, [], 'principal', undefined, [forme('2026-11-16T10:00:30Z', 'bbbb')]),
    { '2026-11-16': { total: 2, autre: 1 } });
  // Changement avant la réponse précédente, ou dans le fil d'un sous-agent : sans effet sur la conversation principale
  const avant = [forme('2026-11-16T09:58:00Z', 'aaaa'), forme('2026-11-16T09:59:00Z', 'bbbb')];
  assert.deepEqual(causes(appels, [], 'principal', undefined, avant), { '2026-11-16': { total: 2, autre: 1 } });
  const ailleurs = [forme('2026-11-16T09:59:00Z', 'aaaa', 'a1'), forme('2026-11-16T10:00:30Z', 'bbbb', 'a1')];
  assert.deepEqual(causes(appels, [], 'principal', undefined, ailleurs), { '2026-11-16': { total: 2, autre: 1 } });
  // Bornes : changement à l'heure exacte de la réponse précédente → sans effet ; à celle de la réponse → outils
  const aT0 = [forme('2026-11-16T09:59:00Z', 'aaaa'), forme('2026-11-16T10:00:00Z', 'bbbb')];
  assert.deepEqual(causes(appels, [], 'principal', undefined, aT0), { '2026-11-16': { total: 2, autre: 1 } });
  const aT1 = [forme('2026-11-16T09:59:00Z', 'aaaa'), forme('2026-11-16T10:01:00Z', 'bbbb')];
  assert.deepEqual(causes(appels, [], 'principal', undefined, aT1), { '2026-11-16': { total: 2, outils: 1 } });
  // Dans un sous-agent : son propre fil
  const sa = appels.map(a => ({ ...a, sousAgent: true, agent: 'a1', ecritureCache: 40000 }));
  assert.deepEqual(causes(sa, [], 'sousAgent', undefined, ailleurs), { '2026-11-16': { total: 2, outils: 1 } });
  // Pause et changement de modèle passent avant
  const tard = [appel('2026-11-16T10:00:00Z', LU), appel('2026-11-16T10:20:00Z', REECRIT)];
  const changeTard = [forme('2026-11-16T09:59:00Z', 'aaaa'), forme('2026-11-16T10:19:00Z', 'bbbb')];
  assert.deepEqual(causes(tard, [], 'principal', undefined, changeTard), { '2026-11-16': { total: 2, pause: 1 } });
});

test('reconstruction : un fil par sous-agent, cache 5 min lu dans ses écritures, seuil 10k ; ses propres compactages', () => {
  const ecrit = { ecritureCache: 15000, ecriture5m: 15000, lectureCache: 1000 };
  const sa = (ts, agent, champs) => appel(ts, { sousAgent: true, agent, ...champs });
  const appels = [
    sa('2026-11-16T10:00:00Z', 'a1', { lectureCache: 40000, ecritureCache: 2000, ecriture5m: 2000 }),
    sa('2026-11-16T10:01:00Z', 'a2', { lectureCache: 40000 }), // autre sous-agent : ne coupe pas le fil de a1
    sa('2026-11-16T10:10:00Z', 'a1', ecrit),
    sa('2026-11-16T10:11:00Z', 'a1', { ...ecrit, lectureCache: 0 }), // 15k relus avant : 0 < 50 %, 1 min → autre
  ];
  // Compactage de la conversation principale : sans effet sur le sous-agent ; le sien → compactage
  const compactages = [{ ts: '2026-11-16T10:05:00Z', session: 'session-1' }];
  assert.deepEqual(causes(appels, compactages, 'sousAgent'), { '2026-11-16': { total: 4, pause: 1, autre: 1 } });
  const sien = [{ ts: '2026-11-16T10:10:30Z', session: 'session-1', agent: 'a1' }];
  assert.deepEqual(causes(appels, sien, 'sousAgent'), { '2026-11-16': { total: 4, pause: 1, compactage: 1 } });
  // 15k écrits : sous le seuil de la conversation principale (20k), donc rien côté principal
  const principal = [appel('2026-11-16T10:00:00Z', { lectureCache: 40000 }), appel('2026-11-16T10:10:00Z', ecrit)];
  assert.deepEqual(causes(principal), { '2026-11-16': { total: 2 } });
  // Sous-agent sans champ agent (archivé avant le 24/11) : au total seulement
  assert.deepEqual(causes([sa('2026-11-16T10:00:00Z', undefined, LU), sa('2026-11-16T10:20:00Z', undefined, REECRIT)], [], 'sousAgent'),
    { '2026-11-16': { total: 2 } });
});

test('reconstruction : écriture mêlée 5 min + 1 h → 5 min ; ttl forcé et seuil réglés par la clé cache', () => {
  const mele = { ...LU, ecritureCache: 2000, ecriture1h: 1000, ecriture5m: 1000 };
  const dix = [appel('2026-11-16T10:00:00Z', mele), appel('2026-11-16T10:10:00Z', REECRIT)];
  assert.deepEqual(causes(dix), { '2026-11-16': { total: 2, pause: 1 } });
  const force = { principal: { ttl: '1h', ecritureMin: 20000 }, sousAgent: { ttl: 'auto', ecritureMin: 10000 } };
  assert.deepEqual(causes(dix, [], 'principal', force), { '2026-11-16': { total: 2, autre: 1 } });
  const haut = { principal: { ttl: 'auto', ecritureMin: 50000 }, sousAgent: { ttl: 'auto', ecritureMin: 10000 } };
  assert.deepEqual(causes(dix, [], 'principal', haut), { '2026-11-16': { total: 2 } });
});

test('reset « fable » (#6) : coupe la fenêtre 5 h et l\'hebdo Fable sans jamais couper l\'hebdo tous modèles', () => {
  // Fenêtre hebdo : 15/11 10:00Z → 22/11 10:00Z. Fenêtre 5 h : 17/11 10:00Z → 17/11 15:00Z.
  // Reset Fable déclaré à 17/11 12:00Z : coupe 5 h et Fable, laisse hebdo tous modèles intact.
  const resetFable = {
    quand: Date.parse('2026-11-17T12:00:00Z'), type: 'fable', note: 'reset Fable midi', semaine: '2026-11-15',
  };
  const r = calculer([
    appel('2026-11-16T10:00:00Z', UN_DOLLAR), // 1 $ Opus hors 5 h, dans hebdo
    appel('2026-11-17T11:00:00Z', UN_DOLLAR_FABLE), // 1 $ Fable avant reset Fable (dans 5 h et Fable segment 1)
    appel('2026-11-17T13:00:00Z', UN_DOLLAR), // 1 $ Opus après reset Fable (dans 5 h segment 2, hors Fable)
    appel('2026-11-17T13:30:00Z', { ...UN_DOLLAR_FABLE, sortie: 50000 }), // 2 $ Fable après reset Fable
  ], {
    resetsPrecis: [resetFable],
    limites: [
      // Deux atteintes 5 h dans [10:00Z, 15:00Z], de part et d'autre du reset Fable (16:00 Paris = 15:00Z)
      { ts: '2026-11-17T11:30:00Z', type: '5h', h: 16, min: 0 },
      { ts: '2026-11-17T14:00:00Z', type: '5h', h: 16, min: 0 },
    ],
    releves: [{
      ts: '2026-11-17T14:00:00Z',
      hebdo: 50, hebdoReset: '2026-11-22T10:00:00Z',
      cinqH: 50, cinqHReset: '2026-11-17T15:00:00Z',
      fable: 25, fableReset: '2026-11-22T10:00:00Z',
    }],
  });

  // 1) Hebdo tous modèles : NON coupé (total 5 $ sur toute la semaine → 5 ÷ 0,5 = 10 $, segmentsHebdo vide)
  assert.deepEqual(r.segmentsHebdo, []);
  const projHebdo = r.projections.find(p => p.type === 'hebdo');
  assert.equal(projHebdo.debutSegment, '2026-11-15T10:00:00.000Z');
  assert.equal(projHebdo.coutAuReleve, 5);
  assert.equal(projHebdo.plafondProjete, 10);

  // 2) Fenêtre 5 h : coupée à 12:00Z → après reset, 1 $ Opus + 2 $ Fable = 3 $ (et non 4 $ avec l'appel de 11:00Z)
  const proj5h = r.projections.find(p => p.type === '5h');
  assert.equal(proj5h.debutFenetre, '2026-11-17T10:00:00.000Z');
  assert.equal(proj5h.debutSegment, '2026-11-17T12:00:00.000Z');
  assert.equal(proj5h.coutAuReleve, 3);
  assert.equal(proj5h.plafondProjete, 6);
  // Les deux messages de limite 5 h (avant et après le reset Fable) appartiennent à deux segments distincts
  assert.deepEqual(r.plafonds.filter(p => p.type === '5h').map(p => [p.debutSegment, p.cout]), [
    ['2026-11-17T10:00:00.000Z', 1],
    ['2026-11-17T12:00:00.000Z', 3],
  ]);

  // 3) Hebdo Fable : coupé à 12:00Z, et seuls les appels Fable comptent (2 $ après reset → 2 ÷ 0,25 = 8 $)
  const projFable = r.projections.find(p => p.type === 'fable');
  assert.equal(projFable.debutSegment, '2026-11-17T12:00:00.000Z');
  assert.equal(projFable.coutAuReleve, 2);
  assert.equal(projFable.plafondProjete, 8);
  assert.equal(projFable.sortieProjetee, 200000);
  assert.deepEqual(r.segmentsFable, [
    {
      debutFenetre: '2026-11-15T10:00:00.000Z',
      debut: '2026-11-15T10:00:00.000Z', fin: '2026-11-17T12:00:00.000Z', cout: 1, sortie: 25000,
    },
    {
      debutFenetre: '2026-11-15T10:00:00.000Z',
      debut: '2026-11-17T12:00:00.000Z', fin: '2026-11-22T10:00:00.000Z', cout: 2, sortie: 50000,
    },
  ]);
});

test('reset « all » (#134) : une seule entrée coupe l\'hebdo tous modèles, la fenêtre 5 h et l\'hebdo Fable', () => {
  const midi = '2026-11-17T12:00:00.000Z';
  const r = calculer([
    appel('2026-11-17T11:00:00Z', { ...UN_DOLLAR_FABLE, sortie: 100000 }), // 4 $ avant le reset
    appel('2026-11-17T13:00:00Z', UN_DOLLAR_FABLE), // 1 $ après
  ], {
    resetsPrecis: [{ quand: Date.parse(midi), type: 'all', note: '', semaine: '2026-11-15' }],
    releves: [{
      ts: '2026-11-17T14:00:00Z',
      hebdo: 50, hebdoReset: '2026-11-22T10:00:00Z',
      cinqH: 50, cinqHReset: '2026-11-17T15:00:00Z',
      fable: 25, fableReset: '2026-11-22T10:00:00Z',
    }],
  });
  assert.deepEqual(r.projections.map(p => [p.type, p.debutSegment, p.coutAuReleve]),
    [['hebdo', midi, 1], ['5h', midi, 1], ['fable', midi, 1]]);
  assert.deepEqual(r.segmentsHebdo.map(s => s.cout), [4, 1]);
  assert.deepEqual(r.segmentsFable.map(s => s.cout), [4, 1]);
});

test('coût pondéré (#134) : ÷ multiplicateur pendant la promotion ; Fable au poids 1 si la promotion l\'exclut', () => {
  const debut = Date.parse('2026-11-17T12:00:00Z');
  const lire = fable => {
    const r = calculer([
      appel('2026-11-17T11:59:59Z', UN_DOLLAR), appel('2026-11-17T12:00:00Z', UN_DOLLAR),
      appel('2026-11-17T12:30:00Z', UN_DOLLAR_FABLE),
    ], {
      promotions: [{ debut, fin: debut + 36e5, multiplicateur: 2, fable, note: '' }],
      releves: [{
        ts: '2026-11-17T13:30:00Z', hebdo: 50, hebdoReset: '2026-11-22T10:00:00Z',
        fable: 25, fableReset: '2026-11-22T10:00:00Z',
      }],
    });
    const [hebdo, projFable] = r.projections;
    assert.equal(hebdo.coutAuReleve, 3, 'le coût réel ne change pas');
    assert.equal(r.parSemaine['2026-11-15'].cout, 3);
    assert.equal(r.parSemaine['2026-11-15'].coutPondere, hebdo.coutPondere);
    assert.equal(r.segmentsFable[0].coutPondere, projFable.coutPondere);
    return [hebdo.coutPondere, projFable.coutPondere];
  };
  assert.deepEqual(lire(true), [2, 0.5]);
  assert.deepEqual(lire(false), [2.5, 1]);
});

test('crédits Fable (#135) : hors des plafonds hebdo, 5 h et Fable pendant [start, end[, mais dans les coûts', () => {
  const midi = Date.parse('2026-11-17T12:00:00Z');
  const appels = [
    appel('2026-11-17T11:00:00Z', UN_DOLLAR),
    appel('2026-11-17T11:59:59Z', UN_DOLLAR_FABLE), // avant la période : compté
    appel('2026-11-17T12:00:00Z', UN_DOLLAR_FABLE), // début inclus : crédits
    appel('2026-11-17T12:10:00Z', UN_DOLLAR), // autre modèle pendant la période : compté
    appel('2026-11-17T12:30:00Z', { ...UN_DOLLAR_FABLE, sortie: 50000 }), // 2 $ en crédits
    appel('2026-11-17T13:00:00Z', UN_DOLLAR_FABLE), // fin exclue : compté
  ];
  const extra = {
    limites: [{ ts: '2026-11-17T14:00:00Z', type: '5h', h: 16, min: 0 }],
    releves: [{
      ts: '2026-11-17T13:30:00Z', hebdo: 50, hebdoReset: '2026-11-22T10:00:00Z',
      cinqH: 40, cinqHReset: '2026-11-17T15:00:00Z', fable: 25, fableReset: '2026-11-22T10:00:00Z',
    }],
  };
  const sans = calculer(appels, extra);
  const avec = calculer(appels, { ...extra, creditsFable: [{ debut: midi, fin: midi + 36e5 }] });
  const couts = r => r.projections.map(p => [p.type, p.coutAuReleve, p.plafondProjete]);
  assert.deepEqual(couts(sans), [['hebdo', 7, 14], ['5h', 7, 17.5], ['fable', 5, 20]]);
  assert.deepEqual(couts(avec), [['hebdo', 4, 8], ['5h', 4, 10], ['fable', 2, 8]]);
  assert.deepEqual([sans.plafonds[0].cout, avec.plafonds[0].cout, avec.plafonds[0].appels], [7, 4, 4]);
  // Coûts affichés : inchangés ; la semaine porte en plus sa part en crédits
  for (const cle of ['total', 'parJour', 'jourProjet', 'jourModeleTotal', 'parModele', 'sessions'])
    assert.deepEqual(avec[cle], sans[cle], cle);
  const { coutCredits, sortieCredits, ...semaine } = avec.parSemaine['2026-11-15'];
  assert.deepEqual([coutCredits, sortieCredits], [3, 75000]);
  assert.deepEqual(semaine, sans.parSemaine['2026-11-15']);
  // Sans la clé, aucun champ nouveau dans donnees.json
  assert.ok(!JSON.stringify(sans).includes('redits'));
  // Avec une promotion ×2 toute la journée : 4 $ comptés pèsent 2 $, les crédits rien
  const promotions = [{ debut: midi - 864e5, fin: midi + 864e5, multiplicateur: 2, fable: true, note: '' }];
  const promo = calculer(appels, { ...extra, promotions, creditsFable: [{ debut: midi, fin: midi + 36e5 }] });
  assert.equal(promo.projections[0].coutPondere, 2);
  assert.equal(promo.parSemaine['2026-11-15'].coutPondere, 2);
});

test('reset « hebdo » : ne coupe ni la fenêtre 5 h ni la fenêtre hebdo Fable', () => {
  const resetHebdo = {
    quand: Date.parse('2026-11-17T12:00:00Z'), type: 'hebdo', note: 'reset hebdo', semaine: '2026-11-15',
  };
  const r = calculer([
    appel('2026-11-17T11:00:00Z', UN_DOLLAR_FABLE), // 1 $ Fable avant reset hebdo
    appel('2026-11-17T13:00:00Z', UN_DOLLAR_FABLE), // 1 $ Fable après reset hebdo
  ], {
    resetsPrecis: [resetHebdo],
    limites: [{ ts: '2026-11-17T14:00:00Z', type: 'fable', h: 11, min: 0 }],
    releves: [{
      ts: '2026-11-17T14:00:00Z',
      hebdo: 20, hebdoReset: '2026-11-22T10:00:00Z',
      cinqH: 40, cinqHReset: '2026-11-17T15:00:00Z',
      fable: 50, fableReset: '2026-11-22T10:00:00Z',
    }],
  });
  assert.equal(r.projections.find(p => p.type === 'hebdo').coutAuReleve, 1);
  assert.equal(r.projections.find(p => p.type === '5h').coutAuReleve, 2);
  assert.equal(r.projections.find(p => p.type === 'fable').coutAuReleve, 2);
  assert.equal(r.plafonds.find(p => p.type === 'fable').cout, 2);
  assert.equal(r.segmentsFable.length, 1);
});

test('limite Fable hors cycle dimanche (#6) : fusionne avec la fenêtre fableReset et gère le passage d’année', () => {
  // Cycle Fable du vendredi 16:00 Paris (15:00 UTC en novembre) : 13/11 15:00Z → 20/11 15:00Z
  const appels = [
    appel('2026-11-16T10:00:00Z', UN_DOLLAR_FABLE), // 1 $ Fable
    appel('2026-11-18T10:00:00Z', { ...UN_DOLLAR_FABLE, sortie: 75000 }), // 3 $ Fable (total 4 $)
  ];
  const releves = [{
    ts: '2026-11-17T12:00:00Z',
    fable: 25, fableReset: '2026-11-20T15:00:00Z',
  }];
  // 1) Bandeau <synthetic> avec mois + jour (« resets Nov 20, 4pm » Paris = 15:00Z) : une seule fenêtre atteinte
  const avecDate = calculer(appels, {
    releves,
    limites: [{ ts: '2026-11-18T14:00:00Z', type: 'fable', h: 16, min: 0, mois: 11, jour: 20 }],
  });
  assert.equal(avecDate.segmentsFable.length, 1);
  assert.equal(avecDate.segmentsFable[0].debutFenetre, '2026-11-13T15:00:00.000Z');
  const lignesAvecDate = analyserFable(avecDate, { maintenant: Date.parse('2026-11-19T00:00:00Z') });
  assert.equal(lignesAvecDate.length, 1);
  assert.deepEqual([lignesAvecDate[0].etat, lignesAvecDate[0].plafond], ['atteint', 4]);

  // 2) Bandeau <synthetic> sans mois/jour : reprend le fableReset des relevés couvrant l'atteinte
  const sansDate = calculer(appels, {
    releves,
    limites: [{ ts: '2026-11-18T14:00:00Z', type: 'fable', h: 16, min: 0 }],
  });
  assert.equal(sansDate.segmentsFable.length, 1);
  assert.equal(sansDate.plafonds[0].debutFenetre, '2026-11-13T15:00:00.000Z');
  const lignesSansDate = analyserFable(sansDate, { maintenant: Date.parse('2026-11-19T00:00:00Z') });
  assert.equal(lignesSansDate.length, 1);
  assert.equal(lignesSansDate[0].etat, 'atteint');

  // 3) Passage d'année fin décembre → début janvier (« resets Jan 3, 4pm » Paris = 2027-01-03T15:00:00.000Z)
  const passageAn = calculer([appel('2026-12-29T10:00:00Z', UN_DOLLAR_FABLE)], {
    limites: [{ ts: '2026-12-29T14:00:00Z', type: 'fable', h: 16, min: 0, mois: 1, jour: 3 }],
  });
  assert.equal(passageAn.plafonds[0].reset, '2027-01-03T15:00:00.000Z');
  assert.equal(passageAn.plafonds[0].debutFenetre, '2026-12-27T15:00:00.000Z');
});

test('nomProjet rétroactif (#69) : cleProjet prioritaire, repli idempotent sur ancien projet, Cowork préservé', () => {
  const archive = [
    // Entrée récente avec cleProjet brute (déjà renommée autrefois en « AncienNom » dans l'archive)
    appel('2026-11-16T10:00:00Z', {
      session: 's-recent', projet: 'AncienNom', cleProjet: 'C--Users-moi-Documents-secret', ...UN_DOLLAR,
    }),
    // Entrée d'archive d'avant #69 (sans cleProjet, préfixe maison déjà retiré)
    appel('2026-11-16T11:00:00Z', {
      session: 's-scratch',
      projet: 'AppData-Local-Claude-Data-claude-1-scratch-workspaces-1af4-scratch-2026-11-16-abcdef',
      ...UN_DOLLAR,
    }),
    // Appels Cowork (avec cleProjet: null ou ancien format sans cleProjet)
    appel('2026-11-16T12:00:00Z', { session: 'cw-1', projet: 'Cowork', cleProjet: null, ...UN_DOLLAR }),
    appel('2026-11-16T13:00:00Z', { session: 'cw-ancien', projet: 'Cowork', ...UN_DOLLAR }),
  ];
  const nomMasque = fabriquerNomProjet({
    maison: 'C:\\Users\\moi',
    renommer: [[/secret/i, 'Confidentiel'], [/cowork/i, 'Interdit']],
  });
  const r1 = calculer(archive, { nomProjet: nomMasque });
  assert.deepEqual(Object.keys(r1.jourProjet['2026-11-16']).sort(), [
    NOM_SCRATCH_CLAUDE_DESKTOP, 'Confidentiel', 'Cowork',
  ]);
  assert.equal(r1.jourProjet['2026-11-16'].Cowork.cout, 2);
  assert.equal(r1.sessions.find(s => s.id === 's-recent').projet, 'Confidentiel');
  assert.equal(r1.sessions.find(s => s.id === 's-scratc').projet, NOM_SCRATCH_CLAUDE_DESKTOP);

  // L'archive d'entrée n'est jamais mutée : retirer renameProjects restaure le nom par défaut
  assert.equal(archive[0].projet, 'AncienNom');
  assert.equal(archive[0].cleProjet, 'C--Users-moi-Documents-secret');
  const r2 = calculer(archive, { nomProjet: fabriquerNomProjet({ maison: 'C:\\Users\\moi' }) });
  assert.equal(r2.sessions.find(s => s.id === 's-recent').projet, 'Documents-secret');
});

test('entre : mêmes réponses, dans le même ordre, que le parcours complet (bornes incluses ou non)', () => {
  const ts = ['2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z', '2026-01-01T01:00:00.000Z',
    '2026-01-01T02:00:00.000Z', '2026-01-01T03:00:00.000Z'];
  const liste = ts.map((t, i) => ({ ts: t, cout: i + 0.1 }));
  const temps = ts.map(Date.parse);
  const filtre = (debut, fin, finIncluse) =>
    liste.filter((_, i) => temps[i] >= debut && (finIncluse ? temps[i] <= fin : temps[i] < fin));
  const index = indexer(liste);
  assert.equal(index.croissant, true);
  const bornes = [-Infinity, temps[0] - 1, ...temps, temps[4] + 1, Infinity, NaN, undefined, null,
    new Date(temps[1]), new Date('illisible'), ts[1]];
  for (const debut of bornes) {
    for (const fin of bornes) {
      for (const finIncluse of [true, false]) {
        assert.deepEqual(entre(index, debut, fin, finIncluse), filtre(debut, fin, finIncluse));
      }
    }
  }
});

test('entre : ordre texte ≠ ordre numérique (décalage horaire) ou date illisible → parcours complet', () => {
  // '+02:00' trié comme texte après 'Z' alors qu'il est 2 h plus tôt : la dichotomie se tromperait
  const decale = indexer([{ ts: '2026-01-01T01:00:00.000Z' }, { ts: '2026-01-01T02:00:00.000+02:00' }]);
  assert.equal(decale.croissant, false);
  assert.deepEqual(entre(decale, Date.parse('2026-01-01T00:00:00Z'), Date.parse('2026-01-01T00:30:00Z'), true),
    [{ ts: '2026-01-01T02:00:00.000+02:00' }]);
  // Sans millisecondes, 'Z' (90) se trie après '.' (46) : 00:00:00Z passe après 00:00:00.500Z
  assert.equal(indexer([{ ts: '2026-01-01T00:00:00.500Z' }, { ts: '2026-01-01T00:00:00Z' }]).croissant, false);
  assert.deepEqual(entre(indexer([]), -Infinity, Infinity, true), []);
  const illisible = indexer([{ ts: 'illisible' }, { ts: '2026-01-01T01:00:00.000Z' }]);
  assert.equal(illisible.croissant, false);
  assert.deepEqual(entre(illisible, -Infinity, Infinity, true), [{ ts: '2026-01-01T01:00:00.000Z' }]);
});

test('tri par instant : décalages +01:00 / +02:00 entremêlés à Z et égalité d’instants', () => {
  // En texte, '2026-07-15T10:30:00Z' < '2026-07-15T11:00:00+02:00', mais 11:00+02:00 = 09:00Z (antérieur)
  const r = calculer([
    appel('2026-07-15T10:30:00Z', { session: 's-mix', ...UN_DOLLAR }),
    appel('2026-07-15T11:00:00+02:00', { session: 's-mix', ...UN_DOLLAR }), // 09:00Z (vrai début de session)
    appel('2026-07-15T12:00:00+01:00', { session: 's-mix', ...UN_DOLLAR }), // 11:00Z (vraie fin de session)
  ], {
    limites: [
      { ts: '2026-07-15T11:00:00Z', type: 'hebdo', h: 0, min: 0 },
      // 11:30+02:00 = 09:30Z : antérieur au 11:00Z ci-dessus, doit être retenu en premier (1 $ et non 3 $)
      { ts: '2026-07-15T11:30:00+02:00', type: 'hebdo', h: 0, min: 0 },
    ],
    releves: [
      { ts: '2026-07-15T10:00:00Z', hebdo: 20, hebdoReset: '2026-07-19T10:00:00Z' },
      { ts: '2026-07-15T11:00:00+01:00', hebdo: 25, hebdoReset: '2026-07-19T10:00:00Z' }, // = 10:00Z (égalité)
      { ts: '2026-07-15T10:45:00+02:00', hebdo: 10, hebdoReset: '2026-07-19T10:00:00Z' }, // 08:45Z (1er)
    ],
  });
  assert.equal(r.sessions[0].debut, '2026-07-15T11:00:00+02:00');
  assert.equal(r.sessions[0].fin, '2026-07-15T12:00:00+01:00');
  assert.equal(r.plafonds.length, 1);
  assert.equal(r.plafonds[0].atteinte, '2026-07-15T11:30:00+02:00');
  assert.equal(r.plafonds[0].cout, 1);
  assert.deepEqual(r.projections.map(p => [p.releve, p.pct, p.coutAuReleve]), [
    ['2026-07-15T10:45:00+02:00', 10, 0],
    ['2026-07-15T10:00:00Z', 20, 1],
    ['2026-07-15T11:00:00+01:00', 25, 1],
  ]);
});

test('fuseau configurable (#98) : jours calendaires et bandeaux <synthetic> en America/New_York', () => {
  // 2026-01-01T03:30Z = 2025-12-31 22:30 à New York (EST, UTC-5), mais 2026-01-01 04:30 à Paris
  const appels = [
    appel('2026-01-01T03:30:00Z', { session: 's-ny', ...UN_DOLLAR }),
    // Fenêtre 5 h NY : 2026-11-17T18:00Z (13:00 EST), « resets 3pm » = 20:00Z → fenêtre [15:00Z, 20:00Z]
    appel('2026-11-17T16:00:00Z', { session: 's-5h', ...UN_DOLLAR }),
    // Limite Fable NY : « resets Nov 20, 4pm » EST = 2026-11-20T21:00Z → début 2026-11-13T21:00Z
    appel('2026-11-18T12:00:00Z', { session: 's-fable', ...UN_DOLLAR_FABLE }),
  ];
  const rNy = calculer(appels, {
    fuseau: 'America/New_York',
    limites: [
      { ts: '2026-11-17T18:00:00Z', type: '5h', h: 15, min: 0 },
      { ts: '2026-11-18T14:00:00Z', type: 'fable', h: 16, min: 0, mois: 11, jour: 20 },
    ],
  });
  assert.ok('2025-12-31' in rNy.parJour);
  assert.ok(!('2026-01-01' in rNy.parJour));
  assert.ok('2025-12-31' in rNy.jourReconstructions);
  const sessNy = rNy.sessions.find(s => s.id === 's-ny');
  assert.equal(sessNy.jour, '2025-12-31');
  assert.equal(sessNy.jourFin, '2025-12-31');

  const pl5h = rNy.plafonds.find(p => p.type === '5h');
  assert.equal(pl5h.reset, '2026-11-17T20:00:00.000Z');
  assert.equal(pl5h.debutFenetre, '2026-11-17T15:00:00.000Z');
  assert.equal(pl5h.cout, 1);

  const plFable = rNy.plafonds.find(p => p.type === 'fable');
  assert.equal(plFable.reset, '2026-11-20T21:00:00.000Z');
  assert.equal(plFable.debutFenetre, '2026-11-13T21:00:00.000Z');
  assert.equal(plFable.cout, 1);
});

test('cumulEntre (#99) : identique à entre sur toutes bornes, non-croissant et sans dérive après gros préfixe', () => {
  const ts = [
    '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z', '2026-01-01T01:00:00.000Z',
    '2026-01-01T02:00:00.000Z', '2026-01-01T03:00:00.000Z',
  ];
  const liste = ts.map((t, i) => ({ ts: t, cout: i + 0.1, sortie: (i + 1) * 100 }));
  const temps = ts.map(Date.parse);
  const index = indexer(liste);
  const bornes = [
    -Infinity, temps[0] - 1, ...temps, temps[4] + 1, Infinity, NaN, undefined, null,
    new Date(temps[1]), new Date('illisible'), ts[1],
  ];
  for (const debut of bornes) {
    for (const fin of bornes) {
      for (const finIncluse of [true, false]) {
        const ref = entre(index, debut, fin, finIncluse);
        const res = cumulEntre(index, debut, fin, finIncluse);
        assert.equal(res.appels, ref.length);
        proche(res.cout, ref.reduce((s, a) => s + a.cout, 0));
        assert.equal(res.sortie, ref.reduce((s, a) => s + a.sortie, 0));
      }
    }
  }

  // Liste vide et liste non croissante (décalage horaire / date illisible)
  assert.deepEqual(cumulEntre(indexer([]), -Infinity, Infinity, true), { appels: 0, cout: 0, sortie: 0 });
  const decale = indexer([
    { ts: '2026-01-01T01:00:00.000Z', cout: 1.5, sortie: 10 },
    { ts: '2026-01-01T02:00:00.000+02:00', cout: 2.25, sortie: 20 },
    { ts: 'illisible', cout: 99, sortie: 999 },
  ]);
  assert.equal(decale.croissant, false);
  assert.deepEqual(
    cumulEntre(decale, Date.parse('2026-01-01T00:00:00Z'), Date.parse('2026-01-01T00:30:00Z'), true),
    { appels: 1, cout: 2.25, sortie: 20 },
  );
  assert.deepEqual(cumulEntre(decale, NaN, Infinity, true), { appels: 0, cout: 0, sortie: 0 });

  // Gros préfixe avant une petite fenêtre : aucune dérive d'arrondi flottant sur 0,005 $ (r2 = 0,01 $)
  const gros = indexer([
    { ts: '2026-01-01T00:00:00.000Z', cout: 1e9, sortie: 1000 },
    { ts: '2026-01-01T01:00:00.000Z', cout: 0.001, sortie: 10 },
    { ts: '2026-01-01T02:00:00.000Z', cout: 0.002, sortie: 20 },
    { ts: '2026-01-01T03:00:00.000Z', cout: 0.002, sortie: 30 },
  ]);
  const fenetre = cumulEntre(gros, Date.parse('2026-01-01T01:00:00Z'), Date.parse('2026-01-01T03:00:00Z'), true);
  assert.equal(fenetre.appels, 3);
  assert.equal(fenetre.cout, 0.005);
  assert.equal(Math.round(fenetre.cout * 100) / 100, 0.01);
  assert.equal(fenetre.sortie, 60);
});

test('déterminisme (#99) : sortie JSON identique octet-pour-octet quel que soit l’ordre des entrées', () => {
  const appels = [
    appel('2026-11-16T10:00:00Z', { session: 's-a', projet: 'p1', ...UN_DOLLAR, lectureCache: 200000 }),
    appel('2026-11-16T10:00:00Z', { session: 's-b', projet: 'p2', modele: 'Haiku 5.5', sortie: 10000 }),
    appel('2026-11-16T10:01:00Z', { session: 's-a', projet: 'p1', ...REECRIT, sortie: 30000 }),
    appel('2026-11-17T12:00:00Z', { session: 's-c', projet: 'p1', ...UN_DOLLAR_FABLE }),
  ];
  const limites = [
    { ts: '2026-11-16T12:00:00Z', type: '5h', h: 16, min: 0 },
    { ts: '2026-11-16T12:00:00Z', type: 'hebdo', h: 11, min: 0 },
  ];
  const releves = [
    { ts: '2026-11-16T11:00:00Z', source: 'sonar', hebdo: 20, hebdoReset: '2026-11-22T10:00:00Z' },
    { ts: '2026-11-16T11:00:00Z', source: 'rate_limit_event', hebdo: 25, hebdoReset: '2026-11-22T10:00:00Z' },
  ];
  const compactages = [
    { ts: '2026-11-16T10:00:30Z', session: 's-a', agent: null },
    { ts: '2026-11-16T10:00:40Z', session: 's-b', agent: null },
  ];
  const formes = [
    { ts: '2026-11-16T09:59:00Z', session: 's-a', agent: null, empreinte: 'aaaa' },
    { ts: '2026-11-16T10:00:30Z', session: 's-a', agent: null, empreinte: 'bbbb' },
    { ts: '2026-11-16T10:00:30Z', session: 's-a', agent: null, empreinte: 'cccc' },
  ];

  const r1 = calculer(appels, { limites, releves, compactages, formes });
  const r2 = calculer([...appels].reverse(), {
    limites: [...limites].reverse(),
    releves: [...releves].reverse(),
    compactages: [...compactages].reverse(),
    formes: [...formes].reverse(),
  });
  assert.equal(JSON.stringify(r1), JSON.stringify(r2));
});
