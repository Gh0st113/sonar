// Tests des contrôles (13/11) : node --test lib/controles.test.mjs
// Les tests sur jeu de données fixe tournent toujours (même sans donnees.json). Ceux sur les vraies sorties
// (donnees.json + export/) cassent une chose par test et sont sautés sans données (lancer agreger puis exporter).
// Un test qui demande plus d'historique que vos données n'en ont (ex. 4 semaines, 3 pentes) est sauté, pas échoué.
import { test as tester } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DONNEES, REMISE_A_ZERO, FUSEAU } from '../../../plugin/dashboard/lib/config.mjs';
import { fabriquer, CYCLE_DEFAUT } from '../../../plugin/dashboard/lib/semaine.mjs';
import { HEURE_MS, MINUTE_MS, jourParis } from '../../../plugin/dashboard/lib/temps.mjs';
import { SUFFIXE } from '../../../plugin/dashboard/lib/agregats-antigravity.mjs';
import { controler, controlerAntigravity, rapport, forfaitDe, tol } from '../../../plugin/dashboard/lib/controles.mjs';

const ici = DONNEES;
const sansDonnees = !existsSync(join(ici, 'donnees.json')) || !existsSync(join(ici, 'export'));
const lire = () => {
  const d = JSON.parse(readFileSync(join(ici, 'donnees.json'), 'utf8'));
  // « _tables.json » (manifeste, 15/11) n'est pas une table : exclu. Tables d'Antigravity : contrôlées à part
  const tables = Object.fromEntries(readdirSync(join(ici, 'export'))
    .filter(f => f.endsWith('.json') && !f.startsWith('_') && !f.endsWith(`${SUFFIXE}.json`))
    .map(f => [f.slice(0, -5), JSON.parse(readFileSync(join(ici, 'export', f), 'utf8'))]));
  return { d, tables };
};
const base = sansDonnees ? null : lire();
// besoin(données) : faux = pas assez d'historique pour ce test → sauté
const test = (nom, fn, besoin = () => true) => tester(nom,
  { skip: sansDonnees ? 'pas de données : lancer agreger.mjs puis exporter.mjs'
    : !besoin(base) && 'pas assez de données pour ce test' }, fn);
const n = (table, min = 1) => x => (x.tables[table]?.length ?? 0) >= min;
// Groupes de modèles = colonnes de « semaines » qui ont une jumelle « j… » (jetons), comme les écrit lib/tables.mjs
const GROUPES = (() => {
  const cles = new Set((base?.tables.semaines ?? []).flatMap(Object.keys));
  return [...cles].filter(k => !['debut', 'cout', 'appels', 'jetons', 'manque'].includes(k) && cles.has('j' + k));
})();
// « Maintenant » = heure de génération de donnees.json (l'export suit dans la même commande) :
// même semaine que l'export
const maintenantDe = d => Date.parse(d.genereLe);
// Même cycle que l'export (clé remiseAZero) : sinon un cycle réglé ferait voir aux contrôles une autre semaine en cours
const { debutSemaine } = fabriquer(REMISE_A_ZERO);
const verifier = ({ d, tables }, opts = {}) =>
  controler(d, tables, { maintenant: maintenantDe(d), groupes: GROUPES, debutSemaine, fuseau: FUSEAU, ...opts });

// Seule une anomalie (bug certain d'agreger / exporter) fait échouer. Un « à vérifier » peut être vrai (une soirée
// inhabituelle) : il est affiché ici et par exporter à chaque mise à jour, mais un test qui reste rouge pour une
// donnée vraie finit par ne plus être lu, et cache alors le prochain vrai échec.
test('vraies données : aucune anomalie (« à vérifier » affichés, non bloquants)', t => {
  const r = verifier(lire());
  for (const a of r.aVerifier) t.diagnostic(`À VÉRIFIER : ${a}`);
  assert.deepEqual(r.anomalies, [], rapport(r));
});

const donneesAntigravity = join(ici, 'donnees-antigravity.json');
test('vraies données Antigravity (source allumée) : aucune anomalie', () => {
  const tables = Object.fromEntries(readdirSync(join(ici, 'export')).filter(f => f.endsWith(`${SUFFIXE}.json`))
    .map(f => [f.slice(0, -5), JSON.parse(readFileSync(join(ici, 'export', f), 'utf8'))]));
  const d = JSON.parse(readFileSync(donneesAntigravity, 'utf8'));
  assert.deepEqual(controlerAntigravity(d, tables, base.d.sessions.map(s => s.id)).anomalies, []);
}, () => existsSync(donneesAntigravity));

tester('rapport : les deux niveaux sont comptés et listés, OK seulement sans aucun des deux', () => {
  assert.equal(rapport({ anomalies: [], aVerifier: [] }), 'CONTRÔLES : OK');
  assert.equal(rapport({ anomalies: ['a'], aVerifier: ['v'] }),
    'CONTRÔLES : 1 anomalie(s), 1 à vérifier\n  ANOMALIE : a\n  À VÉRIFIER : v');
  assert.match(rapport({ anomalies: [], aVerifier: ['v'] }), /^CONTRÔLES : 0 anomalie\(s\), 1 à vérifier/);
});

test('total absent : une anomalie au lieu de contrôles muets', () => {
  const x = lire(); x.d.total.cout = undefined;
  assert.match(verifier(x).anomalies[0], /total\.cout/);
});

test('coût manquant dans une ligne', () => {
  const x = lire(); delete x.tables.modeles[0].cout;
  assert.ok(verifier(x).anomalies.some(a => a.includes('« modeles » : 1 ligne(s) sans cout')));
}, n('modeles'));

test('appels qui ne retombent pas sur le total', () => {
  const x = lire(); x.tables.sessions[0].appels += 1;
  assert.ok(verifier(x).anomalies.some(a => a.includes('somme appels de « sessions »')));
}, n('sessions'));

test('détail sans l\'un de ses types de coût, ou dont les types ne font plus le coût', () => {
  const x = lire(), [absente, fausse] = x.tables.details; delete absente.coutEntree; fausse.coutSortie += 1;
  const detail = verifier(x).anomalies.filter(a => a.includes('≠ coût'));
  for (const r of [absente, fausse]) {
    assert.ok(detail.some(a => a.startsWith(`détail ${r.jour}, ${r.modele} : types`)), detail.join('\n'));
  }
}, n('details', 2));

test('coût négatif', () => {
  const x = lire(); x.tables.jours[0].cout = -1;
  assert.ok(verifier(x).anomalies.some(a => a.includes('jours[0].cout = -1 (négatif)')));
}, n('jours'));

test('modèle avec tarif mais coût nul', () => {
  const x = lire(); const m = Object.keys(x.d.parModele).find(m => x.d.tarifs?.[m]); x.d.parModele[m].cout = 0;
  assert.ok(verifier(x).anomalies.some(a => a.includes(`modèle « ${m} » :`)));
}, x => Object.keys(x.d.parModele ?? {}).some(m => x.d.tarifs?.[m]));

test('consommé du comparatif ≠ coût de la semaine', () => {
  const x = lire(); x.tables.plafondsHebdo[3].consomme += 5;
  assert.ok(verifier(x).anomalies.some(a => a.includes('≠ coût de la semaine')));
}, n('plafondsHebdo', 4));

test('semaine intermédiaire absente du comparatif', () => {
  const x = lire(); x.tables.plafondsHebdo.splice(2, 1);
  assert.ok(verifier(x).anomalies.some(a => a.includes('semaines du comparatif hebdo')));
}, n('plafondsHebdo', 4));

test('état absent ou inconnu : anomalie, pas plantage', () => {
  const x = lire(); delete x.tables.plafondsHebdo[0].etat; x.tables.plafondsHebdo[1].etat = 'atteint (relevé à 100 %)';
  const a = verifier(x).anomalies;
  assert.ok(a.some(a => a.includes(`semaine ${x.tables.plafondsHebdo[0].semaine} : état « undefined » inconnu`)),
    a.join('\n'));
  assert.ok(a.some(a => a.includes('état « atteint (relevé à 100 %) » inconnu')), a.join('\n'));
}, n('plafondsHebdo', 2));

test('état reset sans note, ou note hors état reset : anomalie', () => {
  // r1 : une autre semaine qui n'est pas déjà une semaine de reset (les données peuvent en avoir une)
  const x = lire();
  const r0 = x.tables.plafondsHebdo[0], r1 = x.tables.plafondsHebdo.slice(1).find(r => r.etat !== 'reset');
  r0.etat = 'reset'; r0.resetNote = null; r1.resetNote = 'oubli';
  const a = verifier(x).anomalies;
  assert.ok(a.some(a => a.includes(`semaine ${r0.semaine} : état reset et resetNote = null`)), a.join('\n'));
  assert.ok(a.some(a => a.includes(`semaine ${r1.semaine} : état ${r1.etat} et resetNote = oubli`)), a.join('\n'));
}, x => (x.tables.plafondsHebdo ?? []).slice(1).some(r => r.etat !== 'reset'));

test('NaN dans une table', () => {
  const x = lire(); x.tables.jours[0].cout = NaN;
  assert.ok(verifier(x).anomalies.some(a => a.includes('jours[0].cout = NaN')));
}, n('jours'));

test('null hors champ d’estimation', () => {
  const x = lire(); x.tables.sessions[0].cout = null;
  assert.ok(verifier(x).anomalies.some(a => a.includes('sessions[0].cout = null')));
}, n('sessions'));

test('null permis sur plafond', () => {
  const x = lire(); x.tables.plafondsHebdo.at(-1).plafond = null;
  assert.ok(!verifier(x).anomalies.some(a => a.includes('plafond = null')));
}, n('plafondsHebdo'));

test('total d’une table qui ne retombe pas juste', () => {
  const x = lire();
  // Dépassement garanti même si la table avait déjà un écart au bord opposé de la tolérance
  x.tables.projets[0].cout += Math.max(1, Math.ceil(2 * tol(x.tables.projets.length)) + 1);
  assert.ok(verifier(x).anomalies.some(a => a.includes('« projets »')));
}, n('projets'));

test('groupe de modèles qui ne retombe pas sur la semaine (ex. Fable compté nulle part)', () => {
  const x = lire();
  const s = x.tables.semaines.at(-1);
  // un groupe qui ne retombe plus sur la semaine
  s[GROUPES[0]] = (s[GROUPES[0]] ?? 0) + 1;
  assert.ok(verifier(x).anomalies.some(a => a.includes(`semaine ${s.debut} : groupes`)));
}, x => n('semaines')(x) && GROUPES.length > 0);

test('groupe de modèles qui ne retombe pas sur le mois', () => {
  const x = lire();
  const m = x.tables.mois.at(-1);
  m[GROUPES[0]] = (m[GROUPES[0]] ?? 0) + 1;
  assert.ok(verifier(x).anomalies.some(a => a.includes(`mois ${m.mois} : groupes`)));
}, x => n('mois')(x) && GROUPES.length > 0);

test('modèle sans tarif', () => {
  const x = lire(); x.d.parModele['Truc 9'] = { cout: 0 };
  assert.ok(verifier(x).anomalies.some(a => a.includes('« Truc 9 » sans tarif')));
});

// Depuis le lot 2a de #17, plus de contrôle « le statut dit N pts / N % » : la phrase est fabriquée par la page depuis
// ces mêmes colonnes (une seule source). Restent les contrôles entre colonnes :
test('plus de points hors PC que de % atteints', () => {
  const x = lire(); const r = x.tables.plafondsHebdo.at(-1);
  r.etat = 'enCours'; r.pct = 20; r.pctFin = 20; r.horsEstime = 25;
  assert.ok(verifier(x).anomalies.some(a => a.includes(`semaine ${r.semaine} : 25 pts hors PC > 20 % atteints`)));
}, n('plafondsHebdo'));

test('pct différent de pctFin', () => {
  const x = lire(); const r = x.tables.plafondsHebdo.at(-1);
  r.etat = 'enCours'; r.pct = 81; r.horsEstime = 10; r.pctFin = 86; // ligne construite, pas de sortie anticipée
  assert.ok(verifier(x).anomalies.some(a => a.includes('pct = 81, pctFin = 86')));
}, n('plafondsHebdo'));

test('pct en texte (relevé sonar non typé) égal à pctFin : pas d’anomalie', () => {
  const x = lire(); const r = x.tables.plafondsHebdo.at(-1);
  r.etat = 'enCours'; r.pct = '50'; r.horsEstime = 10; r.pctFin = 50;
  assert.ok(!verifier(x).anomalies.some(a => a.includes('pctFin')), verifier(x).anomalies.join('\n'));
}, n('plafondsHebdo'));

test('plafond affiché inférieur au consommé', () => {
  // Semaine non coupée (sinon le contrôle compare au coût du segment retenu, pas à r.consomme)
  const x = lire(); const r = x.tables.plafondsHebdo.at(-1);
  r.etat = 'projete'; r.pct = 50; r.plafond = r.consomme - 10; r.horsEstime = null; r.pctFin = null;
  r.coupeePremier = r.coupeeDepuis = null;
  assert.ok(verifier(x).anomalies.some(a => a.includes('> plafond')));
}, n('plafondsHebdo'));

test('jauge après un reset : % hors bornes, points hors PC en trop, plafond sous le consommé', () => {
  const lireAnomalies = champs => {
    const x = lire(); const r = x.tables.plafondsHebdo.at(-1);
    Object.assign(r, { consommeDepuis: 50, pctDepuis: 40, horsDepuis: 10, plafondDepuis: 110 }, champs);
    return verifier(x).anomalies.filter(a => a.includes('depuis le reset'));
  };
  assert.deepEqual(lireAnomalies({}), []);
  assert.deepEqual(lireAnomalies({ plafondDepuis: null }), [], '% lu, sans prix du point');
  assert.deepEqual(lireAnomalies({ pctDepuis: null, horsDepuis: null, plafondDepuis: null }), []);
  for (const champs of [{ pctDepuis: 101 }, { horsDepuis: 41 }, { plafondDepuis: 49 }]) {
    assert.equal(lireAnomalies(champs).length, 1, JSON.stringify(champs));
  }
  // Semaine sans reset : le consommé de toute la semaine, hors crédits Fable
  const sansReset = { consommeDepuis: null, consomme: 60, coutCredits: 10 };
  assert.deepEqual(lireAnomalies({ ...sansReset, plafondDepuis: 50 }), []);
  assert.equal(lireAnomalies({ ...sansReset, plafondDepuis: 49 }).length, 1);
}, n('plafondsHebdo'));

test('plafond inférieur au consommé : permis quand la limite est atteinte ou le relevé à 100 %', () => {
  for (const etat of ['atteint', 'plein']) {
    const x = lire(); const r = x.tables.plafondsHebdo.at(-1);
    r.etat = etat; r.pct = null; r.plafond = r.consomme - 10; r.horsEstime = null; r.pctFin = null;
    assert.ok(!verifier(x).anomalies.some(a => a.includes('> plafond')), etat);
  }
}, n('plafondsHebdo'));

test('semaine en cours absente du comparatif', () => {
  const x = lire(); x.tables.plafondsHebdo.pop();
  assert.ok(verifier(x).anomalies.some(a => a.includes('semaine en cours')));
}, n('plafondsHebdo', 2));

test('pente invalide', () => {
  const x = lire(); x.tables.pentes[0].ecart = 3;
  assert.ok(verifier(x).anomalies.some(a => a.startsWith('pentes[0]')));
}, n('pentes'));

test('plafond récent invraisemblable → à vérifier, pas anomalie', () => {
  const x = lire(); const r = x.tables.plafondsHebdo.at(-1);
  const haut = Math.max(5000, Math.ceil(r.consomme + 1000)) + 7; // au-dessus du consommé : pas d'anomalie « > plafond »
  // plafondBase aussi : pendant une promotion, c'est lui que le contrôle compare à la médiane, pas plafond
  r.plafond = haut; r.plafondBase = haut; r.etat = 'projete'; r.pct = 90; r.horsEstime = null; r.pctFin = null;
  const v = verifier(x);
  assert.ok(v.aVerifier.some(a => a.includes(`plafond de la semaine ${r.semaine} = ${haut} $`)));
  assert.ok(!v.anomalies.some(a => a.includes(String(haut))));
}, x => n('plafondsHebdo')(x) && x.tables.pentes.filter(p => !p.silence).length >= 3);

test('vieille pente hors bande : ignorée (historique connu)', () => {
  const x = lire();
  const max = Math.max(...x.tables.pentes.filter(p => !p.silence).map(p => p.plafond));
  // la médiane reste ≤ max : 3 × max est hors bande
  const vieille = Math.round(max * 30) + 1, recente = Math.round(max * 3) + 1;
  x.tables.pentes.unshift(
    { debut: '2000-01-01T10:00', fin: '2000-01-02T10:00', ecart: 10, heures: 24, plafond: vieille, silence: false });
  x.tables.pentes.push({ debut: x.tables.plafondsHebdo.at(-1).semaine + 'T12:00',
    fin: x.tables.plafondsHebdo.at(-1).semaine + 'T20:00', ecart: 10, heures: 8, plafond: recente, silence: false });
  const v = verifier(x).aVerifier;
  assert.ok(!v.some(a => a.includes(`${vieille} $`)), 'l’ancienne pente doit être ignorée');
  assert.ok(v.some(a => a.includes(`${recente} $`)), 'la pente récente doit être signalée');
}, x => n('plafondsHebdo')(x) && x.tables.pentes.filter(p => !p.silence).length >= 3);

test('sonar muet depuis plus de 24 h alors que le PC consomme', () => {
  const x = lire();
  // 30 h après le dernier relevé, avec une consommation ce jour-là
  x.tables.jours.push({
    jour: jourParis(maintenantDe(x.d) + 30 * HEURE_MS, FUSEAU),
    cout: 5, appels: 1, jetons: 1, manque: '' });
  const w = controler(x.d, x.tables, {
    maintenant: maintenantDe(x.d) + 30 * HEURE_MS, groupes: GROUPES, debutSemaine, fuseau: FUSEAU,
  });
  assert.ok(w.aVerifier.some(a => a.includes('sonar muet')));
}, x => (x.d.projections ?? []).some(p => p.type === 'hebdo'));

// ---- Reset non déclaré et semaine coupée (15/11) : données fabriquées, sans donnees.json ----
const FENETRE = '2026-10-25T10:00:00.000Z';
const releve = (heure, pct, fenetre = FENETRE) =>
  ({ type: 'hebdo', releve: `2026-11-02T${heure}:00:00.000Z`, pct, debutFenetre: fenetre, debutSegment: fenetre });
const dFab = (projections, resetsDeclares = { semaines: {}, precis: [] }) => ({
  total: { cout: 0, appels: 0, entree: 0, ecritureCache: 0, lectureCache: 0, sortie: 0 }, projections, resetsDeclares,
});
const MAINT = Date.parse('2026-11-05T00:00:00Z');
const aSignal = v => v.aVerifier.some(a => a.includes('reset probable'));

tester('baisse confirmée non déclarée → À VÉRIFIER (une fois par fenêtre)', () => {
  const v = controler(dFab([releve('08', 40), releve('09', 60), releve('10', 30), releve('11', 28)]), {},
    { maintenant: MAINT });
  assert.ok(v.aVerifier.some(a =>
    a.includes('reset probable entre le 02/11 09:00 et le 02/11 10:00 UTC (semaine du 2026-10-25)')),
    JSON.stringify(v));
  assert.equal(v.aVerifier.filter(a => a.includes('reset probable')).length, 1);
});

tester('baisse isolée (26 → 12 → 26) : aucun signal', () => {
  assert.ok(!aSignal(controler(dFab([releve('08', 40), releve('09', 60), releve('10', 30), releve('11', 58)]), {},
    { maintenant: MAINT })));
});

tester('remise à zéro du cycle (autre fenêtre) : aucun signal', () => {
  const autre = '2026-11-01T10:00:00.000Z';
  assert.ok(!aSignal(controler(dFab([releve('08', 40), releve('09', 60), releve('10', 30, autre),
    releve('11', 28, autre)]), {}, { maintenant: MAINT })));
});

tester('reset précis déclaré dans ]a, b] : aucun signal', () => {
  const decl = { semaines: {},
    precis: [{ quand: '2026-11-02T09:30:00.000Z', type: 'hebdo', note: '', semaine: '2026-10-25' }] };
  assert.ok(!aSignal(controler(dFab([releve('08', 40), releve('09', 60), releve('10', 30), releve('11', 28)], decl), {},
    { maintenant: MAINT })));
});

tester('reset précis déclaré dans ]b, c] (confirmation expliquée par le reset) : aucun signal', () => {
  const decl = { semaines: {},
    precis: [{ quand: '2026-11-02T10:30:00.000Z', type: 'hebdo', note: '', semaine: '2026-10-25' }] };
  assert.ok(!aSignal(controler(dFab([releve('08', 40), releve('09', 60), releve('10', 30), releve('11', 28)], decl), {},
    { maintenant: MAINT })));
});

tester('baisse qui suit un reset déclaré : aucun signal (maximum remis à zéro)', () => {
  // Avant le reset (09:30) : 60 %. Après : 10, 12, 13 %. Sans limite au segment, la baisse de 11:00 serait
  // signalée à tort.
  const decl = { semaines: {},
    precis: [{ quand: '2026-11-02T09:30:00.000Z', type: 'hebdo', note: '', semaine: '2026-10-25' }] };
  const v = controler(
    dFab([releve('08', 40), releve('09', 60), releve('10', 10), releve('11', 12), releve('12', 13)], decl),
    {}, { maintenant: MAINT });
  assert.ok(!aSignal(v), JSON.stringify(v));
});
tester('semaine déclarée à l’ancienne forme : aucun signal', () => {
  const decl = { semaines: { '2026-10-25': 'nuit du 1er' }, precis: [] };
  assert.ok(!aSignal(controler(dFab([releve('08', 40), releve('09', 60), releve('10', 30), releve('11', 28)], decl), {},
    { maintenant: MAINT })));
});

tester('donnees.json sans resetsDeclares : pas d’exception', () => {
  const d = dFab([releve('08', 40), releve('09', 60), releve('10', 30), releve('11', 28)]); delete d.resetsDeclares;
  assert.doesNotThrow(() => controler(d, {}, { maintenant: MAINT }));
});

// Semaine coupée : la règle « consommé > plafond » compare au coût du segment retenu, pas à la semaine entière
const coupee = cout => {
  const d = dFab([]);
  d.segmentsHebdo = [
    { semaine: '2026-11-01', debut: '2026-11-01T10:00:00.000Z', fin: '2026-11-03T21:00:00.000Z', cout: 70, sortie: 0 },
    { semaine: '2026-11-01', debut: '2026-11-03T21:00:00.000Z', fin: '2026-11-08T10:00:00.000Z', cout, sortie: 0 },
  ];
  const tables = {
    semaines: [{ debut: '2026-11-01', cout: 100, appels: 1, jetons: 0 }],
    plafondsHebdo: [{ semaine: '2026-11-01', etat: 'projete', pct: 50, coupeePremier: '2026-11-03T21:00',
      coupeeDepuis: '2026-11-03T21:00',
      plafond: 40, consomme: 100, horsEstime: null, pctFin: 50, sortie: null, consommeSortie: 0 }],
  };
  return controler(d, tables, { maintenant: MAINT });
};
tester('parties d\'une semaine coupée : contrôlées comme une semaine, somme sans les crédits', () => {
  const partie = champs => ({
    etat: 'pasAtteint', pct: null, pctFin: null, horsEstime: null, plafond: null, consomme: 50, consommeSortie: 500,
    ...champs,
  });
  const lireAnomalies = (parties, champs = {}) => {
    const d = dFab([]);
    d.segmentsHebdo = [{ semaine: '2026-11-01', debut: '2026-11-03T21:00:00.000Z', cout: 50, sortie: 500 }];
    const plafondsHebdo = [{
      semaine: '2026-11-01', etat: 'pasAtteint', pct: null, coupeePremier: '2026-11-03T21:00',
      coupeeDepuis: '2026-11-03T21:00', plafond: null, consomme: 100, horsEstime: null, pctFin: null, sortie: null,
      consommeSortie: 1000, ...(parties && { parties }), ...champs,
    }];
    const semaines = [{ debut: '2026-11-01', cout: 100, appels: 1, jetons: 0 }];
    return controler(d, { semaines, plafondsHebdo }, { maintenant: MAINT }).anomalies.filter(a => /partie/i.test(a));
  };
  assert.deepEqual(lireAnomalies([partie(), partie()]), []);
  assert.deepEqual(lireAnomalies(null), [], 'export d\'avant les parties');
  assert.deepEqual(lireAnomalies([partie(), partie({ consomme: 50.01 })]), [], 'arrondi au centime');
  const credits = { coutCredits: 20, sortieCredits: 200 };
  assert.deepEqual(lireAnomalies([partie(), partie({ consomme: 30, consommeSortie: 300 })], credits), []);
  for (const [parties, attendu] of [
    [[partie(), partie({ consomme: 51 })], /somme des parties 101 \$ ≠ consommé 100 \$/],
    [[partie(), partie({ consommeSortie: 501 })], /somme des parties 1001 jetons de sortie ≠ 1000/],
    [[], /0 partie/],
    [[partie(), partie({ etat: 'faux' })], /partie 2 : état « faux » inconnu/],
    [[partie({ plafond: NaN }), partie()], /partie 1\.plafond = NaN/],
    [[partie({ plafond: 40 }), partie()], /partie 1 : consommé 50 \$ > plafond 40 \$/],
    [[partie({ horsEstime: 30, pctFin: 20 }), partie()], /partie 1 : 30 pts hors PC > 20 % atteints/],
  ]) assert.match(lireAnomalies(parties).join(' | '), attendu);
});

tester('semaine coupée : consommé du segment retenu (30 $ ≤ plafond 40 $) → pas d’anomalie', () => {
  assert.ok(!coupee(30).anomalies.some(a => a.includes('> plafond')), JSON.stringify(coupee(30)));
});
// Segment retenu nommé par coupeeDepuis (ISO à la minute, comme l'écrit exporter.mjs) :
// retrouvé dans segmentsHebdo, ou anomalie
const coupeeDepuis = depuis => {
  // Dates distinctes (premier ≠ depuis) ; segment leurre placé avant le bon :
  // seul le segment nommé par coupeeDepuis compte
  const d = dFab([]);
  d.segmentsHebdo = [
    { semaine: '2026-11-01', debut: '2026-11-03T21:00:00.000Z', fin: '2026-11-05T08:00:00.000Z', cout: 10, sortie: 0 },
    { semaine: '2026-11-01', debut: '2026-11-05T08:00:00.000Z', fin: '2026-11-08T10:00:00.000Z', cout: 50, sortie: 0 },
  ];
  const tables = { semaines: [{ debut: '2026-11-01', cout: 100, appels: 1, jetons: 0 }],
    plafondsHebdo: [{ semaine: '2026-11-01', etat: 'projete', pct: 50, coupeePremier: '2026-11-03T21:00',
      coupeeDepuis: depuis,
      plafond: 40, consomme: 100, horsEstime: null, pctFin: 50, sortie: null, consommeSortie: 0 }] };
  return controler(d, tables, { maintenant: MAINT });
};
tester('coupeeDepuis : le segment retenu est bien retrouvé (et pas le leurre)', () => {
  const v = coupeeDepuis('2026-11-05T08:00');
  assert.ok(!v.anomalies.some(a => a.includes('absent de segmentsHebdo')), JSON.stringify(v));
  assert.ok(v.anomalies.some(a => a.includes('consommé 50 $ > plafond 40 $')), JSON.stringify(v));
});
tester('coupeeDepuis qui ne nomme aucun segment → anomalie', () => {
  const v = coupeeDepuis('2026-11-05T09:00');
  assert.ok(v.anomalies.some(a => a.includes('segment retenu (2026-11-05T09:00) absent de segmentsHebdo')),
    JSON.stringify(v));
});
tester('semaine coupée : consommé du segment retenu (50 $ > plafond 40 $) → anomalie', () => {
  assert.ok(coupee(50).anomalies.some(a => a.includes('consommé 50 $ > plafond 40 $')), JSON.stringify(coupee(50)));
});

// ---- Forfaits déclarés (15/11, plan #2) : données fabriquées.
// Pro jusqu'à la semaine du 18/10, Max 5x depuis celle du 25/10 (changement) ----
const FORF = [
  { date: '2026-10-18', semaine: '2026-10-18', forfait: 'Pro', changement: false },
  { date: '2026-10-25', semaine: '2026-10-25', forfait: 'Max 5x', changement: true },
];
const pente = (debut, plafond, silence = false) =>
  ({ debut, fin: debut.slice(0, 11) + '20:00', ecart: 10, heures: 10, plafond, silence });
// indicatif = forfait d'avant → forfait de la semaine, comme exporter.mjs les écrit (indicatifDe / indicatifA), ou null
const ligneHebdo = (semaine, etat, plafond = null, consomme = 0, indicatif = null) =>
  ({ semaine, etat, pct: etat === 'projete' ? 50 : null, indicatifDe: indicatif?.[0] ?? null,
    indicatifA: indicatif?.[1] ?? null,
    plafond, consomme, horsEstime: null, pctFin: null, sortie: null, consommeSortie: 0 });
const semainesVides = (...debuts) => debuts.map(debut => ({ debut, cout: 0, appels: 0, jetons: 0 }));

tester('forfaitDe : « » avant la première entrée, libellé de l’entrée sur sa semaine et après', () => {
  assert.equal(forfaitDe(FORF, '2026-10-11'), '');
  assert.equal(forfaitDe(FORF, '2026-10-18'), 'Pro');
  assert.equal(forfaitDe(FORF, '2026-10-25'), 'Max 5x');
  assert.equal(forfaitDe(FORF, '2026-11-08'), 'Max 5x');
  assert.equal(forfaitDe([], '2026-11-01'), '');
});

tester('bande par forfait : une pente d’un autre forfait ne déclenche pas À VÉRIFIER', () => {
  // Médiane unique (100, 100, 300) = 100 $ → 300 $ hors bande ; par forfait, Max 5x n’a que cette pente (300 $) :
  // rien à signaler
  const v = controler(dFab([]),
    { forfaits: FORF, semaines: [], plafondsHebdo: [],
      pentes: [pente('2026-10-20T10:00', 100), pente('2026-10-21T10:00', 100), pente('2026-11-02T10:00', 300)] },
    { maintenant: MAINT });
  assert.ok(!v.aVerifier.some(a => a.includes('300 $')), JSON.stringify(v));
});

tester('bande par forfait : un écart reste signalé dans son propre forfait', () => {
  // Max 5x (semaine du 01/11) : 300, 310, 1000 $ → médiane 310 $, 1000 $ hors bande ; nommé « du forfait « Max 5x » »
  const v = controler(dFab([]),
    { forfaits: FORF, semaines: [], plafondsHebdo: [],
      pentes: [pente('2026-11-02T10:00', 300), pente('2026-11-03T10:00', 310), pente('2026-11-04T10:00', 1000)] },
    { maintenant: MAINT });
  assert.ok(v.aVerifier.some(a => a.includes('1000 $') && a.includes('du forfait « Max 5x »')), JSON.stringify(v));
});

tester('semaine de changement : son plafond indicatif et ses pentes ne sont ni comparés ni dans la médiane', () => {
  const v = controler(dFab([]),
    { forfaits: FORF,
      semaines: [...semainesVides('2026-11-01'), { debut: '2026-10-25', cout: 10, appels: 1, jetons: 0 }],
      plafondsHebdo: [ligneHebdo('2026-10-25', 'projete', 5000, 10, ['Pro', 'Max 5x']),
        ligneHebdo('2026-11-01', 'enCours')],
      pentes: [pente('2026-10-20T10:00', 100), pente('2026-10-21T10:00', 100), pente('2026-10-27T10:00', 5000)] },
    { maintenant: MAINT });
  assert.ok(!v.aVerifier.some(a => a.includes('5000')), JSON.stringify(v));
  assert.ok(!v.anomalies.some(a => a.includes('plafond indicatif') || a.includes('changement de forfait')),
    JSON.stringify(v));
});

tester('mention « plafond indicatif » : manquante sur une semaine de changement, ou présente ailleurs → anomalie', () => {
  const v = controler(dFab([]),
    { forfaits: FORF, semaines: semainesVides('2026-10-25', '2026-11-01'),
      plafondsHebdo: [ligneHebdo('2026-10-25', 'enCours'),
        ligneHebdo('2026-11-01', 'enCours', null, 0, ['Pro', 'Max 5x'])] },
    { maintenant: MAINT });
  assert.ok(v.anomalies.some(a => a.includes('semaine 2026-10-25 : changement de forfait sans mention')),
    JSON.stringify(v));
  assert.ok(v.anomalies.some(a => a.includes('semaine 2026-11-01 : mention')
    && a.includes("hors d'une semaine de changement")), JSON.stringify(v));
});

tester('baisse du % dans une semaine de changement : pas de « reset probable » ; hors changement : signalée', () => {
  const pr = [releve('08', 40), releve('09', 60), releve('10', 30), releve('11', 28)];
  assert.ok(!aSignal(controler(dFab(pr), { forfaits: FORF }, { maintenant: MAINT })));
  assert.ok(aSignal(controler(dFab(pr), { forfaits: [] }, { maintenant: MAINT })));
});

test('sans table « forfaits » (export ancien) : mêmes contrôles qu’avec une table vide', () => {
  const vide = lire(); vide.tables.forfaits = [];
  const x = lire(); delete x.tables.forfaits;
  assert.deepEqual(verifier(x), verifier(vide));
});

tester('libellés « Pro » puis « pro » (même forfait, sans changement) : une seule médiane', () => {
  // Groupe Pro = 100, 100 $ ; la pente récente de « pro » (300 $) doit être comparée à ce groupe, donc signalée
  const v = controler(dFab([]),
    { forfaits: [{ date: '2026-10-18', semaine: '2026-10-18', forfait: 'Pro', changement: false },
      { date: '2026-10-25', semaine: '2026-10-25', forfait: 'pro', changement: false }],
      semaines: [], plafondsHebdo: [],
      pentes: [pente('2026-10-20T10:00', 100), pente('2026-10-21T10:00', 100), pente('2026-11-02T10:00', 300)] },
    { maintenant: MAINT });
  assert.ok(v.aVerifier.some(a => a.includes('300 $') && a.includes('du forfait « pro »')), JSON.stringify(v));
});

// ---- Détection de reset Fable non déclaré sur « fable » et « 5h » (#6) ----
const releveType = (type, heure, pct, fenetre) => ({
  type, releve: `2026-11-02T${heure}:00:00.000Z`, pct, debutFenetre: fenetre, debutSegment: fenetre,
});

tester('baisse confirmée sur hebdo Fable (#6) : signalée, tue par type "fable", jamais par type "hebdo"', () => {
  const proj = [
    releveType('fable', '08', 40, FENETRE),
    releveType('fable', '09', 60, FENETRE),
    releveType('fable', '10', 20, FENETRE),
    releveType('fable', '11', 25, FENETRE),
  ];
  const sansReset = controler(dFab(proj), {}, { maintenant: MAINT });
  assert.ok(
    sansReset.aVerifier.some(a => a.includes('reset probable (Fable) entre le 02/11 09:00 et le 02/11 10:00 UTC')),
    JSON.stringify(sansReset),
  );
  // Un reset « hebdo » ne supprime pas l'alerte Fable
  const avecHebdo = {
    semaines: {},
    precis: [{ quand: '2026-11-02T09:30:00.000Z', type: 'hebdo', note: '', semaine: '2026-10-25' }],
  };
  assert.ok(aSignal(controler(dFab(proj, avecHebdo), {}, { maintenant: MAINT })));
  // Un reset « fable » dans ]a, c] supprime l'alerte Fable
  const avecFable = {
    semaines: {},
    precis: [{ quand: '2026-11-02T09:30:00.000Z', type: 'fable', note: '', semaine: '2026-10-25' }],
  };
  assert.ok(!aSignal(controler(dFab(proj, avecFable), {}, { maintenant: MAINT })));
});

tester('baisse confirmée : un reset « all » (#134) éteint l’alerte hebdo et l’alerte Fable', () => {
  const declares = {
    semaines: {},
    precis: [{ quand: '2026-11-02T09:30:00.000Z', type: 'all', note: '', semaine: '2026-10-25' }],
  };
  for (const type of ['hebdo', 'fable']) {
    const proj = [['08', 40], ['09', 60], ['10', 20], ['11', 25]].map(([h, pct]) => releveType(type, h, pct, FENETRE));
    const probable = r => r.aVerifier.some(a => a.startsWith('reset probable'));
    assert.ok(probable(controler(dFab(proj), {}, { maintenant: MAINT })), type);
    assert.ok(!probable(controler(dFab(proj, declares), {}, { maintenant: MAINT })), type);
  }
});

tester('reset Fable non déclaré sur fenêtre ouverte tard le soir UTC : jour de Paris affiché (#6)', () => {
  // 2026-11-15T23:30Z = lundi 2026-11-16 00:30 à Paris (CET, UTC+1), comme dans plafondsFable.semaine
  const fenTard = '2026-11-15T23:30:00.000Z';
  const pt = (heure, pct) => ({
    type: 'fable', releve: `2026-11-17T${heure}:00:00.000Z`, pct, debutFenetre: fenTard, debutSegment: fenTard,
  });
  const proj = [pt('08', 40), pt('09', 60), pt('10', 20), pt('11', 25)];
  const res = controler(dFab(proj), {}, { maintenant: Date.parse('2026-11-18T00:00:00Z') });
  assert.ok(res.aVerifier.some(a => a.includes('(fenêtre du 2026-11-16)')), JSON.stringify(res));
  // Semaine de changement de forfait sur la fenêtre Fable : baisse sautée comme pour « hebdo »
  const chgFable = [
    { date: '2026-11-08', semaine: '2026-11-08', forfait: 'Pro', changement: false },
    { date: '2026-11-15', semaine: '2026-11-15', forfait: 'Max 5x', changement: true },
  ];
  const finMs = Date.parse('2026-11-18T00:00:00Z');
  assert.ok(!aSignal(controler(dFab(proj), { forfaits: chgFable }, { maintenant: finMs })));
});

tester('sources entrelacées dans une fenêtre 5 h (#6) : aucune fausse alerte de reset non déclaré', () => {
  // Deux sources légèrement décalées (54 → 50 → 55 → 51 → 52 en 4 minutes) ne doivent déclencher aucun À VÉRIFIER
  const fen5h = '2026-11-02T07:00:00.000Z';
  const minute5h = (min, pct) => ({
    type: '5h', releve: `2026-11-02T09:0${min}:00.000Z`, pct, debutFenetre: fen5h, debutSegment: fen5h,
  });
  const proj = [minute5h(0, 54), minute5h(1, 50), minute5h(2, 55), minute5h(3, 51), minute5h(4, 52)];
  const res = controler(dFab(proj), {}, { maintenant: MAINT });
  assert.deepEqual(res.aVerifier, []);
});

tester('baisse confirmée sur hebdo : un reset « fable » ne masque pas l’oubli d’un reset « hebdo »', () => {
  const proj = [releve('08', 40), releve('09', 60), releve('10', 30), releve('11', 28)];
  const avecFable = {
    semaines: {},
    precis: [{ quand: '2026-11-02T09:30:00.000Z', type: 'fable', note: '', semaine: '2026-10-25' }],
  };
  assert.ok(aSignal(controler(dFab(proj, avecFable), {}, { maintenant: MAINT })));
});

tester('plafondsFable (#6) : contrôle de l’état, du segment retenu et du dépassement', () => {
  const d = dFab([]);
  d.segmentsFable = [
    {
      debutFenetre: '2026-11-01T10:00:00.000Z',
      debut: '2026-11-01T10:00:00.000Z', fin: '2026-11-03T12:00:00.000Z', cout: 10, sortie: 0,
    },
    {
      debutFenetre: '2026-11-01T10:00:00.000Z',
      debut: '2026-11-03T12:00:00.000Z', fin: '2026-11-08T10:00:00.000Z', cout: 25, sortie: 0,
    },
  ];
  const ok = controler(d, {
    plafondsFable: [{
      semaine: '2026-11-01', debutFenetre: '2026-11-01T10:00', etat: 'projete', pct: 50,
      enCours: true, projete100: true, coupeePremier: '2026-11-03T12:00', coupeeDepuis: '2026-11-03T12:00',
      plafond: 50, sortie: 100000, consomme: 35, consommeSortie: 70000,
    }],
  }, { maintenant: MAINT });
  assert.deepEqual(ok.anomalies, []);

  const depasse = controler(d, {
    plafondsFable: [{
      semaine: '2026-11-01', debutFenetre: '2026-11-01T10:00', etat: 'projete', pct: 50,
      enCours: true, projete100: true, coupeePremier: '2026-11-03T12:00', coupeeDepuis: '2026-11-03T12:00',
      plafond: 20, sortie: 100000, consomme: 35, consommeSortie: 70000,
    }],
  }, { maintenant: MAINT });
  assert.ok(depasse.anomalies.some(a => a.includes('fenêtre Fable 2026-11-01 : consommé 25 $ > plafond 20 $')));
});

tester('parties d\'une fenêtre Fable coupée : mêmes contrôles que celles d\'une semaine', () => {
  const partie = champs => ({
    etat: 'pasAtteint', pct: null, plafond: null, consomme: 50, consommeSortie: 500, enCours: false, ...champs,
  });
  const lireAnomalies = (parties, champs = {}) => {
    const d = dFab([]);
    d.segmentsFable = [
      { debutFenetre: '2026-11-01T10:00:00.000Z', debut: '2026-11-03T12:00:00.000Z', cout: 50, sortie: 500 },
    ];
    return controler(d, { plafondsFable: [{
      semaine: '2026-11-01', debutFenetre: '2026-11-01T10:00', etat: 'pasAtteint', pct: null, plafond: null,
      coupeePremier: '2026-11-03T12:00', coupeeDepuis: '2026-11-03T12:00', consomme: 100, consommeSortie: 1000,
      ...(parties && { parties }), ...champs,
    }] }, { maintenant: MAINT }).anomalies.filter(a => /partie/i.test(a));
  };
  assert.deepEqual(lireAnomalies([partie(), partie({ consomme: 50.01 })]), []);
  assert.deepEqual(lireAnomalies(null), [], 'export d\'avant les parties');
  assert.deepEqual(lireAnomalies([], { coupeePremier: null, coupeeDepuis: null }), [], 'fenêtre non coupée');
  for (const [parties, attendu] of [
    [[partie(), partie({ consomme: 51 })], /^fenêtre Fable 2026-11-01 : somme des parties 101 \$ ≠ consommé 100 \$/],
    [[partie(), partie({ consommeSortie: 501 })], /^fenêtre Fable 2026-11-01 : somme des parties 1001 jetons/],
    [[partie(), partie({ etat: 'inventé' })], /^fenêtre Fable 2026-11-01, partie 2 : état « inventé » inconnu/],
    [[partie(), partie({ etat: 'projete', plafond: 40 })],
      /^fenêtre Fable 2026-11-01, partie 2 : consommé 50 \$ > plafond/],
    [[], /^fenêtre Fable 2026-11-01 : coupeeDepuis = .*, 0 partie/],
  ]) {
    const anomalies = lireAnomalies(parties);
    assert.equal(anomalies.length, 1, anomalies.join(' | '));
    assert.match(anomalies[0], attendu);
  }
});

// ---- Jeu de données fixe minimal (déterministe, exécuté même sans donnees.json) ----
const MAINT_FIXE = Date.parse('2026-11-05T12:00:00Z');
const { debutSemaine: debutSemaineFixe } = fabriquer(CYCLE_DEFAUT);

function jeuFixe() {
  const d = {
    total: { cout: 10, appels: 2, entree: 100, ecritureCache: 0, lectureCache: 800, sortie: 100 },
    tarifs: { 'Opus 5.5': [4, 20, 0.2] },
    parModele: { 'Opus 5.5': { appels: 2, cout: 10 } },
    projections: [{
      type: 'hebdo', releve: '2026-11-05T10:00:00.000Z', pct: 20,
      debutFenetre: '2026-11-01T10:00:00.000Z', debutSegment: '2026-11-01T10:00:00.000Z',
    }],
    resetsDeclares: { semaines: {}, precis: [] },
  };
  const tables = {
    semaines: [{ debut: '2026-11-01', cout: 10, appels: 2, jetons: 1000, opus55: 10, jopus55: 1000 }],
    mois: [{ mois: '2026-11', cout: 10, appels: 2, jetons: 1000, opus55: 10, jopus55: 1000 }],
    jours: [{ jour: '2026-11-05', cout: 10, appels: 2, jetons: 1000 }],
    projets: [{ jour: '2026-11-05', projet: 'app', cout: 10, appels: 2, jetons: 1000 }],
    modeles: [{ jour: '2026-11-05', modele: 'Opus 5.5', cout: 10, appels: 2, jetons: 1000 }],
    sessions: [{ session: 's1', projet: 'app', jour: '2026-11-05', cout: 10, appels: 2, jetons: 1000 }],
    types: [{ jour: '2026-11-05', type: 'output', cout: 10, jetons: 1000 }],
    contexte: [{ jour: '2026-11-05', tranche: '0-20k', appels: 2 }],
    plafondsHebdo: [ligneHebdo('2026-11-01', 'enCours', null, 10)],
    pentes: [
      pente('2026-11-02T10:00', 200),
      pente('2026-11-03T10:00', 210),
      pente('2026-11-04T10:00', 190),
    ],
    forfaits: [],
  };
  return { d, tables };
}

const verifierFixe = ({ d, tables }, opts = {}) => controler(
  d, tables, { maintenant: MAINT_FIXE, groupes: ['opus55'], debutSemaine: debutSemaineFixe, ...opts },
);

tester('jeu fixe minimal : aucune anomalie ni alerte', () => {
  assert.deepEqual(verifierFixe(jeuFixe()), { anomalies: [], aVerifier: [] });
});

tester('tolérance des totaux (jeu fixe) : écart de 1 $ sur 200 lignes signalé en anomalie', () => {
  assert.equal(tol(0), 0.02);
  const x = jeuFixe();
  x.tables.projets = Array.from({ length: 200 }, (_, i) => ({
    jour: '2026-11-05', projet: `p${i}`, cout: 0.05, appels: i === 0 ? 2 : 0, jetons: i === 0 ? 1000 : 0,
  }));
  assert.deepEqual(verifierFixe(x).anomalies, []);

  // Bornes de tol(200) = 0,095 $ : juste dessous (0,09 $) → OK ; juste dessus (0,10 $) → anomalie
  const limite = tol(200);
  const sousTol = jeuFixe();
  sousTol.tables.projets = x.tables.projets.map((r, i) => (i === 0 ? { ...r, cout: 0.05 + limite - 0.005 } : r));
  assert.deepEqual(verifierFixe(sousTol).anomalies, []);

  const surTol = jeuFixe();
  surTol.tables.projets = x.tables.projets.map((r, i) => (i === 0 ? { ...r, cout: 0.05 + limite + 0.005 } : r));
  assert.ok(verifierFixe(surTol).anomalies.some(a => a.includes('somme cout de « projets »')));

  // Écart de 1 $ sur 200 lignes : doit être signalé (l'ancienne tolérance 0,005*n le ratait)
  x.tables.projets[0].cout += 1;
  const res = verifierFixe(x);
  assert.ok(res.anomalies.some(a => a.includes('somme cout de « projets »')), JSON.stringify(res));
});

tester('tolérance des groupes sur semaines et mois (jeu fixe)', () => {
  const groupes = ['g1', 'g2', 'g3', 'g4'];
  const ok = jeuFixe();
  ok.d.total.cout = 0.02;
  ok.tables.semaines = [{ debut: '2026-11-01', cout: 0.02, appels: 2, jetons: 1000,
    g1: 0.01, g2: 0.01, g3: 0.01, g4: 0.01, jg1: 1000, jg2: 0, jg3: 0, jg4: 0 }];
  ok.tables.mois = [{ mois: '2026-11', cout: 0.02, appels: 2, jetons: 1000,
    g1: 0.01, g2: 0.01, g3: 0.01, g4: 0.01, jg1: 1000, jg2: 0, jg3: 0, jg4: 0 }];
  ok.tables.plafondsHebdo[0].consomme = 0.02;
  for (const nom of ['jours', 'projets', 'modeles', 'sessions', 'types']) ok.tables[nom][0].cout = 0.02;
  assert.deepEqual(verifierFixe(ok, { groupes }).anomalies, []);

  ok.tables.semaines[0].g1 += 0.2;
  ok.tables.mois[0].g1 += 0.2;
  const ko = verifierFixe(ok, { groupes });
  assert.ok(ko.anomalies.some(a => a.includes('semaine 2026-11-01 : groupes')), JSON.stringify(ko));
  assert.ok(ko.anomalies.some(a => a.includes('mois 2026-11 : groupes')), JSON.stringify(ko));
});

tester('pente à date invalide (jeu fixe) : anomalie sans RangeError', () => {
  for (const invalide of ['pas-une-date', '2026-99-99T10:00', null]) {
    const x = jeuFixe();
    x.tables.pentes[0].debut = invalide;
    let res;
    assert.doesNotThrow(() => { res = verifierFixe(x); });
    assert.ok(res.anomalies.some(a => a.includes('pentes[0]') && a.includes('date')), JSON.stringify(res));
  }
});

tester('maximum courant des relevés (jeu fixe) : pic antérieur et longue série en O(N)', () => {
  // 69 → 67 ne baisse que de 2 pts par rapport au précédent, mais reste 3 pts sous le pic antérieur 70
  const proj = [releve('08', 20), releve('09', 70), releve('10', 68), releve('11', 69),
    releve('12', 67), releve('13', 66)];
  const v = controler(dFab(proj), {}, { maintenant: MAINT });
  assert.ok(v.aVerifier.some(a => a.includes('02/11 11:00') && a.includes('02/11 12:00')), JSON.stringify(v));

  // Un reset déclaré après le pic de 09:00 remet le maximum courant à zéro : la baisse suivante part de 69
  const decl = { semaines: {},
    precis: [{ quand: '2026-11-02T09:30:00.000Z', type: 'hebdo', note: '', semaine: '2026-10-25' }] };
  assert.ok(!aSignal(controler(dFab(proj, decl), {}, { maintenant: MAINT })));
  const projSuite = [...proj, releve('14', 65), releve('15', 64)];
  const apresReset = controler(dFab(projSuite, decl), {}, { maintenant: MAINT });
  assert.ok(apresReset.aVerifier.some(a => a.includes('02/11 12:00') && a.includes('02/11 13:00')),
    JSON.stringify(apresReset));

  // Série longue : aucun dépassement de pile et détection conservée
  const baseMs = Date.parse('2026-11-02T00:00:00.000Z');
  const longue = Array.from({ length: 5000 }, (_, i) => ({
    type: 'hebdo',
    releve: new Date(baseMs + i * MINUTE_MS).toISOString(),
    pct: i < 4997 ? (i / 4996) * 80 : 70,
    debutFenetre: FENETRE,
    debutSegment: FENETRE,
  }));
  assert.ok(aSignal(controler(dFab(longue), {}, { maintenant: MAINT })));
});

tester('maximum courant des relevés (jeu fixe) : dates/pct invalides et resets aux bornes', () => {
  // Un relevé illisible à 99 % ou un pct NaN ne doit ni empoisonner max ni éteindre la détection
  const invalide = { type: 'hebdo', releve: '', pct: 99, debutFenetre: FENETRE, debutSegment: FENETRE };
  const sansBaisse = [invalide, releve('08', 20), releve('09', 25), releve('10', 30)];
  assert.ok(!aSignal(controler(dFab(sansBaisse), {}, { maintenant: MAINT })));

  const avecNaN = [releve('08', 40), releve('09', 60), releve('10', NaN), releve('11', 30), releve('12', 28)];
  assert.ok(aSignal(controler(dFab(avecNaN), {}, { maintenant: MAINT })));

  // Reset exactement à tb (10:00) et reset avant le premier relevé (07:30) : max remis à zéro sans faux signal
  const resetExact = { semaines: {},
    precis: [{ quand: '2026-11-02T10:00:00.000Z', type: 'hebdo', note: '', semaine: '2026-10-25' }] };
  const suiteExact = [releve('08', 40), releve('09', 60), releve('10', 10), releve('11', 12), releve('12', 14)];
  assert.ok(!aSignal(controler(dFab(suiteExact, resetExact), {}, { maintenant: MAINT })));

  const resetAvant = { semaines: {},
    precis: [{ quand: '2026-11-02T07:30:00.000Z', type: 'hebdo', note: '', semaine: '2026-10-25' }] };
  const baisseApres = [releve('08', 60), releve('09', 30), releve('10', 28)];
  assert.ok(aSignal(controler(dFab(baisseApres, resetAvant), {}, { maintenant: MAINT })));
});

tester('contrôles clés déterministes (jeu fixe) : total invalide, négatif, pente invalide, sonar muet', () => {
  const sansTotal = jeuFixe();
  sansTotal.d.total.cout = NaN;
  assert.match(verifierFixe(sansTotal).anomalies[0], /total\.cout/);

  const negatif = jeuFixe();
  negatif.tables.jours[0].cout = -1;
  assert.ok(verifierFixe(negatif).anomalies.some(a => a.includes('jours[0].cout = -1 (négatif)')));

  const penteKo = jeuFixe();
  penteKo.tables.pentes[0].ecart = 5;
  assert.ok(verifierFixe(penteKo).anomalies.some(a => a.startsWith('pentes[0]')));

  const muet = jeuFixe();
  const tard = MAINT_FIXE + 30 * HEURE_MS;
  muet.tables.jours[0].jour = jourParis(tard);
  assert.ok(verifierFixe(muet, { maintenant: tard }).aVerifier.some(a => a.includes('sonar muet')));
});

tester('tri par instant (jeu fixe) : relevés +01:00 / +02:00 et Z dans le bon ordre chronologique', () => {
  // Ordre réel croissant (pas de reset) : 08:00Z (20 %) → 11:00+02:00 = 09:00Z (40 %) → 10:00+01:00 = 09:00Z (40 %)
  // → 10:30Z (60 %). En tri texte, 11:00+02:00 passait après 10:30Z et déclenchait un faux « reset probable ».
  const croissant = [
    { type: 'hebdo', releve: '2026-11-02T10:30:00.000Z', pct: 60, debutFenetre: FENETRE, debutSegment: FENETRE },
    { type: 'hebdo', releve: '2026-11-02T11:00:00+02:00', pct: 40, debutFenetre: FENETRE, debutSegment: FENETRE },
    { type: 'hebdo', releve: '2026-11-02T10:00:00+01:00', pct: 40, debutFenetre: FENETRE, debutSegment: FENETRE },
    { type: 'hebdo', releve: '2026-11-02T08:00:00.000Z', pct: 20, debutFenetre: FENETRE, debutSegment: FENETRE },
  ];
  assert.ok(!aSignal(controler(dFab(croissant), {}, { maintenant: MAINT })));

  // Baisse avec horodatage +01:00 : l'alerte normalise l'heure affichée en UTC (10:00 et non 11:00)
  const baisseOffset = [
    { type: 'hebdo', releve: '2026-11-02T10:00:00+01:00', pct: 60, debutFenetre: FENETRE, debutSegment: FENETRE },
    { type: 'hebdo', releve: '2026-11-02T11:00:00+01:00', pct: 20, debutFenetre: FENETRE, debutSegment: FENETRE },
    { type: 'hebdo', releve: '2026-11-02T12:00:00+01:00', pct: 22, debutFenetre: FENETRE, debutSegment: FENETRE },
  ];
  const res = controler(dFab(baisseOffset), {}, { maintenant: MAINT });
  assert.ok(res.aVerifier.some(a => a.includes('02/11 09:00') && a.includes('02/11 10:00')), JSON.stringify(res));
});

tester('arrondi biaisé sur 191 projets (1,0049 → 1,00) : aucune fausse anomalie, écart réel détecté et repli', () => {
  const nProj = 191;
  const coutBrut = nProj * 1.0049;
  const coutArrondiTotal = Math.round(coutBrut * 100) / 100;
  const baseProjets = () => {
    const x = jeuFixe();
    x.d.total.cout = coutBrut;
    x.d.parModele['Opus 5.5'].cout = coutBrut;
    x.d.jourProjet = {
      '2026-11-05': Object.fromEntries(Array.from({ length: nProj }, (_, i) => [`p${i}`, { cout: 1.0049 }])),
    };
    x.tables.projets = Array.from({ length: nProj }, (_, i) => ({
      jour: '2026-11-05', projet: `p${i}`, cout: 1, appels: i === 0 ? 2 : 0, jetons: i === 0 ? 1000 : 0,
    }));
    for (const nom of ['semaines', 'mois', 'jours', 'modeles', 'sessions', 'types']) {
      x.tables[nom][0].cout = coutArrondiTotal;
    }
    x.tables.semaines[0].opus55 = coutArrondiTotal;
    x.tables.mois[0].opus55 = coutArrondiTotal;
    x.tables.plafondsHebdo[0].consomme = coutArrondiTotal;
    return x;
  };

  // Écart cumulé 0,9359 $ > tol(191) : exact grâce à d.jourProjet, y compris si d.total.cout est déjà arrondi
  assert.deepEqual(verifierFixe(baseProjets()).anomalies, []);
  const avecTotalArrondi = baseProjets();
  avecTotalArrondi.d.total.cout = coutArrondiTotal;
  assert.deepEqual(verifierFixe(avecTotalArrondi).anomalies, []);

  // Toute altération réelle sur une ligne (+0,02 $ ou +0,98 $) est immédiatement signalée
  for (const delta of [0.02, 0.98]) {
    const altere = baseProjets();
    altere.tables.projets[0].cout += delta;
    const res = verifierFixe(altere);
    assert.ok(res.anomalies.some(a => a.includes('somme cout de « projets »')), `${delta}: ${JSON.stringify(res)}`);
  }

  // Repli sur tol(rows.length) dès que la source brute est absente ou non numérique : 0,9359 $ > tol(191)
  const sansSource = baseProjets();
  delete sansSource.d.jourProjet;
  assert.ok(verifierFixe(sansSource).anomalies.some(a => a.includes('somme cout de « projets »')));

  const sourceNonNum = baseProjets();
  sourceNonNum.d.jourProjet['2026-11-05'].p0.cout = undefined;
  assert.ok(verifierFixe(sourceNonNum).anomalies.some(a => a.includes('somme cout de « projets »')));
});

tester('arrondi biaisé sur les autres tables (jours, semaines, mois, modeles, sessions, types) et repli', () => {
  // 200 jours à 0,004 $ (2 jours par mois sur 100 mois) : écart brut 0,80 $ > tol(200)
  // jours → 200 × 0,00 = 0 $ ; mois → 100 × 0,01 = 1,00 $ (somme par mois avant arrondi)
  const nb = 200;
  const brut = nb * 0.004;
  const construire = () => {
    const x = jeuFixe();
    x.d.total.cout = brut;
    x.d.parModele['Opus 5.5'].cout = brut;
    const parJour = {};
    const parSemaine = {};
    const jourModeleTotal = {};
    const sessionsBrutes = [];
    const jours = [];
    const semaines = [];
    const modeles = [];
    const sessions = [];
    const types = [];
    const mois = [];
    const dim0 = Date.parse('2000-01-02T10:00:00Z');
    for (let i = 0; i < nb; i++) {
      const an = 2000 + Math.floor(i / 24);
      const m = String(Math.floor((i % 24) / 2) + 1).padStart(2, '0');
      const jour = `${an}-${m}-${i % 2 === 0 ? '01' : '02'}`;
      const sem = new Date(dim0 + i * 7 * 24 * HEURE_MS).toISOString().slice(0, 10);
      parJour[jour] = { cout: 0.004, coutLecture: 0.004, coutEcriture: 0, coutSortie: 0, coutEntree: 0 };
      parSemaine[sem] = { cout: 0.004 };
      jourModeleTotal[jour] = { 'Opus 5.5': { cout: 0.004 } };
      sessionsBrutes.push({ cout: 0.004 });
      const app = i === 0 ? 2 : 0;
      const jet = i === 0 ? 1000 : 0;
      jours.push({ jour, cout: 0, appels: app, jetons: jet });
      semaines.push({ debut: sem, cout: 0, appels: app, jetons: jet, opus55: 0, jopus55: jet });
      modeles.push({ jour, modele: 'Opus 5.5', cout: 0, appels: app, jetons: jet });
      sessions.push({ session: `s${i}`, projet: 'app', jour, cout: 0, appels: app, jetons: jet });
      types.push({ jour, type: 'cacheRead', cout: 0, jetons: jet });
      if (i % 2 === 1) {
        const appM = i === 1 ? 2 : 0;
        const jetM = i === 1 ? 1000 : 0;
        mois.push({ mois: `${an}-${m}`, cout: 0.01, appels: appM, jetons: jetM, opus55: 0.01, jopus55: jetM });
      }
    }
    Object.assign(x.d, { parJour, parSemaine, jourModeleTotal, sessions: sessionsBrutes });
    Object.assign(x.tables, { jours, semaines, mois, modeles, sessions, types });
    x.tables.projets[0].cout = Math.round(brut * 100) / 100;
    x.tables.plafondsHebdo = semaines.map(s => ligneHebdo(s.debut, 'enCours'));
    return x;
  };

  const maint = Date.parse('2000-01-02T12:00:00Z') + (nb - 1) * 7 * 24 * HEURE_MS;
  assert.deepEqual(verifierFixe(construire(), { maintenant: maint }).anomalies, []);

  // Altération de +0,02 $ sur chacune des 6 tables → anomalie ciblée
  for (const nom of ['jours', 'semaines', 'mois', 'modeles', 'sessions', 'types']) {
    const x = construire();
    x.tables[nom][0].cout += 0.02;
    const res = verifierFixe(x, { maintenant: maint });
    assert.ok(res.anomalies.some(a => a.includes(`somme cout de « ${nom} »`)), `${nom}: ${JSON.stringify(res)}`);
  }

  // Repli sur tol(n) sans sources brutes : toutes ces tables dépassent tol(n)
  const sansBruts = construire();
  delete sansBruts.d.parJour;
  delete sansBruts.d.parSemaine;
  delete sansBruts.d.jourModeleTotal;
  delete sansBruts.d.sessions;
  const resRepli = verifierFixe(sansBruts, { maintenant: maint });
  for (const nom of ['jours', 'semaines', 'mois', 'modeles', 'sessions', 'types']) {
    assert.ok(resRepli.anomalies.some(a => a.includes(`somme cout de « ${nom} »`)), nom);
  }
});
