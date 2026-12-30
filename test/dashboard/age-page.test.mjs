// Âge des données, sous la phrase du haut : un par source, qui vieillit tout seul quand la page reste ouverte.
// Lancer : node --test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { sourceLisible, vueAntigravity } from '../../plugin/dashboard/page/antigravity.js';
import {
  aErreurLot, brancherHorloge, ctx, etat, rechargementAPerdre, suivreHeure,
} from '../../plugin/dashboard/page/app.js';
import { vueClaude } from '../../plugin/dashboard/page/claude.js';
import { LANGUES } from '../../plugin/dashboard/page/dico.js';
import { brancherRechargement } from '../../plugin/dashboard/page/maj.js';
import { DESSINS_VUE, dessinerAge } from '../../plugin/dashboard/page/graphiques-vue.js';
import { libelles } from '../../plugin/dashboard/page/libelles.js';
import { calculerAge } from '../../plugin/dashboard/page/vue-calcul.js';
import { Noeud, creerDocument } from './tests-dom.mjs';

const ok = data => ({ status: 'ok', data });
const enErreur = { status: 'error', data: [] };
const LU_CLAUDE = '2026-12-22T13:05:00.000Z', LU_ANTIGRAVITY = '2026-12-20T08:00:00.000Z';
const MINUTE = 6e4, HEURE = 60 * MINUTE;
const reglages = (genereLe, timeZone = 'Europe/Paris') => ok([{ jourNum: 0, heureUTC: '10:00', timeZone, genereLe }]);
const TABLES = ['jours', 'projets', 'modeles', 'sessions', 'compactages'];
const lesDeux = () => ({
  reglages: reglages(LU_CLAUDE), reglages_antigravity: ok([{ genereLe: LU_ANTIGRAVITY }]),
  ...Object.fromEntries(TABLES.map(nom => [`${nom}_antigravity`, ok([])])),
});

let avant, serveurLocal;
const regler = langue => {
  etat.langue = libelles.langue = langue;
  libelles.formats = LANGUES[langue];
};
before(() => { avant = { document: globalThis.document, location: globalThis.location, etat: { ...etat } }; });
beforeEach(() => {
  serveurLocal = true;
  globalThis.document = {
    ...creerDocument(),
    head: { querySelector: s => (serveurLocal && s.includes('conso-local-api') ? {} : null) },
  };
  regler('fr');
});
after(() => {
  Object.assign(etat, avant.etat);
  regler(avant.etat.langue);
  for (const nom of ['document', 'location']) {
    if (avant[nom] === undefined) delete globalThis[nom];
    else globalThis[nom] = avant[nom];
  }
});

// Texte affiché `apres` ms après la lecture des journaux de Claude Code ; null : rien d'affiché
function afficher(tables, apres = 0) {
  etat.tables = tables;
  const el = new Noeud('p');
  dessinerAge(el, ctx, Date.parse(LU_CLAUDE) + apres);
  return el.hidden ? null : { texte: el.textContent, ancien: el.className === 'cc-age-ancien' };
}

test('âge : à l\'instant, en minutes, en heures, puis la date au-delà d\'un jour', () => {
  const tables = { reglages: reglages(LU_CLAUDE) };
  const cas = [
    [59e3, 'Données à jour à l\'instant', 'Data updated just now', false],
    [12 * MINUTE + 5e3, 'Données à jour il y a 12 min', 'Data updated 12 min ago', false],
    [59 * MINUTE + 59e3, 'Données à jour il y a 59 min', 'Data updated 59 min ago', false],
    [HEURE, 'Données à jour il y a 1 h', 'Data updated 1 h ago', false],
    [24 * HEURE + 59e3, 'Données à jour il y a 24 h', 'Data updated 24 h ago', false],
    [24 * HEURE + MINUTE, 'Données du 22 déc. à 14:05 : cliquez sur Actualiser',
      'Data from Dec 22 at 2:05 PM: click Refresh', true],
    // Horloge en retard sur l'export : jamais d'âge négatif
    [-3 * HEURE, 'Données à jour à l\'instant', 'Data updated just now', false],
  ];
  for (const [apres, fr, en, ancien] of cas) {
    regler('fr');
    assert.deepEqual(afficher(tables, apres), { texte: fr, ancien });
    regler('en');
    // Intl sépare l'heure et « PM » par une espace fine insécable
    const lu = afficher(tables, apres);
    assert.deepEqual({ ...lu, texte: lu.texte.replace(/\s/g, ' ') }, { texte: en, ancien });
  }
});

test('données anciennes : année si elle a changé, fuseau réglé, pas de bouton à cliquer sans serveur local', () => {
  const tables = { reglages: reglages(LU_CLAUDE) };
  assert.match(afficher(tables, 15 * 24 * HEURE).texte, /^Données du 22 déc\. 2026 à 14:05/);
  // 13:05 UTC : déjà le 23 à Auckland
  assert.match(afficher({ reglages: reglages(LU_CLAUDE, 'America/New_York') }, 48 * HEURE).texte, /du 22 déc\. à 8:05/);
  assert.match(afficher({ reglages: reglages(LU_CLAUDE, 'Pacific/Auckland') }, 48 * HEURE).texte, /du 23 déc\. à 2:05/);
  serveurLocal = false;
  assert.equal(afficher(tables, 48 * HEURE).texte, 'Données du 22 déc. à 14:05');
});

test('après Actualiser : l\'alerte s\'éteint, et la ligne se vide pour un export sans heure', () => {
  const el = new Noeud('p');
  const lire = (genereLe, apres) => {
    etat.tables = { reglages: reglages(genereLe) };
    dessinerAge(el, ctx, Date.parse(LU_CLAUDE) + apres);
    return [el.hidden, el.className.includes('cc-age-ancien'), el.textContent];
  };
  assert.equal(lire(LU_CLAUDE, 48 * HEURE)[1], true);
  assert.deepEqual(lire(LU_CLAUDE, 5 * MINUTE), [false, false, 'Données à jour il y a 5 min']);
  assert.deepEqual(lire(null, 0), [true, false, '']);
});

test('heure absente ou illisible : rien d\'affiché, jamais un âge inventé', () => {
  for (const genereLe of [undefined, null, '', 'hier']) {
    assert.equal(afficher({ reglages: reglages(genereLe) }), null, String(genereLe));
  }
  assert.equal(afficher({}), null);
  assert.equal(afficher({ reglages: ok([]) }), null);
});

test('un âge par source : aller et retour sans se mélanger, même si « reglages » est en erreur', () => {
  const brutes = lesDeux();
  const lire = vue => { etat.tables = vue(brutes); return ctx.genereLe(); };
  assert.equal(lire(vueClaude), Date.parse(LU_CLAUDE));
  assert.equal(lire(vueAntigravity), Date.parse(LU_ANTIGRAVITY));
  assert.equal(ctx.fuseau(), 'Europe/Paris');
  assert.equal(lire(vueClaude), Date.parse(LU_CLAUDE), 'la vue Antigravity a modifié la table de Claude Code');
  brutes.reglages = enErreur;
  assert.equal(lire(vueAntigravity), Date.parse(LU_ANTIGRAVITY));
  assert.equal(etat.tables.reglages.status, 'error');
});

test('export d\'avant : pas d\'âge en vue Antigravity, sans bannière ni celui de Claude Code', () => {
  const { reglages_antigravity: _, ...ancien } = lesDeux();
  etat.tables = vueAntigravity(ancien);
  assert.equal(calculerAge(ctx), null);
  assert.equal(aErreurLot(etat.tables), false);
  etat.tables = vueAntigravity({ ...ancien, reglages_antigravity: enErreur });
  assert.equal(calculerAge(ctx), null);
  assert.equal(aErreurLot(etat.tables), true, 'table présente mais illisible : la bannière le dit');
});

test('l\'heure de lecture seule ne rend pas la source Antigravity lisible', () => {
  const illisibles = Object.fromEntries(TABLES.map(nom => [`${nom}_antigravity`, enErreur]));
  assert.equal(sourceLisible('antigravity', { ...lesDeux(), ...illisibles }), false);
  assert.equal(sourceLisible('antigravity', lesDeux()), true);
});

test('page laissée ouverte : âge et forfait à chaque minute, tout au changement de jour ou de semaine', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T14:00:00Z') });
  const dessins = [], origine = { ...DESSINS_VUE };
  for (const nom of Object.keys(DESSINS_VUE)) DESSINS_VUE[nom] = () => dessins.push(nom);
  globalThis.document.querySelectorAll = s => (
    s.startsWith('[data-draw=') ? [Object.assign(new Noeud('p'), { hasChildNodes: () => true })] : []);
  const apres = (instant, charge = true) => {
    dessins.length = 0;
    Object.assign(etat, { charge, source: 'antigravity', tables: vueAntigravity(lesDeux()) });
    t.mock.timers.setTime(Date.parse(instant));
    suivreHeure();
    return dessins.includes('vueTendances') ? 'tout' : dessins.join();
  };
  const minute = 'vueAge,vueForfait,vueQuotaGemini,vueQuotaTiersVolet,vueQuotaTiersResume,vueQuotaTiers';
  try {
    assert.equal(apres('2026-12-22T14:00:00Z', false), '', 'rien avant le premier chargement');
    assert.equal(apres('2026-12-22T14:00:00Z'), 'tout', 'premier repère');
    assert.equal(apres('2026-12-22T14:01:00Z'), minute);
    // 23:00 UTC : minuit à Paris
    assert.equal(apres('2026-12-22T22:59:00Z'), minute);
    assert.equal(apres('2026-12-22T23:00:00Z'), 'tout');
    assert.equal(apres('2026-12-22T23:01:00Z'), minute);
    assert.equal(apres('2026-12-27T09:59:00Z'), 'tout');
    assert.equal(apres('2026-12-27T10:00:00Z'), 'tout', 'remise à zéro du dimanche, 10 h UTC');
    assert.equal(apres('2026-12-27T10:01:00Z'), minute);
  } finally {
    Object.assign(DESSINS_VUE, origine);
  }
});

test('horloge : l\'âge suit chaque minute, et tout de suite au retour sur l\'onglet', t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse(LU_CLAUDE) });
  const el = new Noeud('p'), ecouteurs = {};
  globalThis.document.querySelectorAll = s => (s === '[data-draw="vueAge"]' ? [el] : []);
  globalThis.document.addEventListener = (type, f) => { ecouteurs[type] = f; };
  Object.assign(etat, { charge: true, source: 'claude', tables: { reglages: reglages(LU_CLAUDE) } });
  suivreHeure();
  assert.equal(el.textContent, 'Données à jour à l\'instant');
  brancherHorloge();
  t.mock.timers.tick(5 * MINUTE);
  assert.equal(el.textContent, 'Données à jour il y a 5 min');
  // Onglet caché : le navigateur espace ou suspend les minuteries
  t.mock.timers.setTime(Date.parse(LU_CLAUDE) + 40 * MINUTE + 1);
  for (const [visibilityState, texte] of [['hidden', /./], ['visible', /il y a 40 min$/]]) {
    globalThis.document.visibilityState = visibilityState;
    ecouteurs.visibilitychange();
    assert.match(el.textContent, texte);
  }
});

// dashboard.html ouvert en fichier : `date` est celle du fichier voisin (null : fichier absent)
function ouvrirEnFichier({ autonome = true, protocol = 'file:' } = {}) {
  const lien = new Noeud('a'), tete = new Noeud('head'), ecouteurs = {};
  const vu = { recharges: 0, demandes: [], aPerdre: false };
  globalThis.location = { protocol };
  lien.hidden = true;
  let date = null;
  Object.assign(globalThis.document, {
    getElementById: id => (autonome && id === 'conso-data' ? {} : null),
    querySelectorAll: s => (s === '[data-recharger]' ? [lien] : []),
    addEventListener: (type, f) => { ecouteurs[type] = f; },
    head: {
      querySelector: globalThis.document.head.querySelector,
      append: balise => {
        tete.append(balise);
        balise.remove = () => tete.removeChild(balise);
        vu.demandes.push(balise.src);
        if (date !== null) globalThis.consoDateDonnees = date;
        balise.ecouteurs[date === null ? 'error' : 'load']();
      },
    },
  });
  const ajouter = globalThis.addEventListener;
  globalThis.addEventListener = (type, f) => { ecouteurs[type] = f; };
  try { brancherRechargement({ etat, aPerdre: () => vu.aPerdre, recharger: () => { vu.recharges++; } }); }
  finally { globalThis.addEventListener = ajouter; }
  const revenir = (dateFichier, visibilityState = 'visible', evenement = 'visibilitychange') => {
    date = dateFichier;
    globalThis.document.visibilityState = visibilityState;
    ecouteurs[evenement]();
    return vu.recharges;
  };
  return { lien, tete, ecouteurs, vu, revenir };
}

test('page en fichier : au retour sur l\'onglet, se recharge seulement si le fichier voisin est plus récent', () => {
  serveurLocal = false;
  etat.brutes = { reglages: reglages(LU_CLAUDE) };
  const { lien, tete, vu, revenir } = ouvrirEnFichier();
  try {
    assert.equal(lien.hidden, false);
    assert.equal(revenir('2026-12-22T13:09:00.000Z', 'hidden'), 0, 'onglet caché : rien n\'est lu');
    assert.deepEqual(vu.demandes, []);
    assert.equal(revenir(LU_CLAUDE), 0, 'mêmes chiffres');
    assert.match(vu.demandes[0], /^dashboard-date\.js\?t=\d+$/);
    assert.equal(revenir(LU_ANTIGRAVITY), 0, 'fichier voisin plus ancien : une copie ne doit pas tourner en rond');
    assert.equal(revenir('n\'importe quoi'), 0);
    globalThis.consoDateDonnees = undefined;
    assert.equal(revenir(null), 0, 'fichier voisin absent');
    vu.aPerdre = true;
    assert.equal(revenir('2026-12-22T13:09:00.000Z'), 0, 'un filtre ou un tri serait perdu');
    vu.aPerdre = false;
    assert.equal(revenir('2026-12-22T13:09:00.000Z'), 1);
    // Fenêtre restée visible à côté de l'appli : seul le focus change
    assert.equal(revenir('2026-12-22T13:09:00.000Z', 'visible', 'focus'), 2);
    assert.equal(tete.enfants.length, 0, 'balises retirées');

    let empeche = 0;
    lien.ecouteurs.click({ preventDefault: () => { empeche++; } });
    assert.deepEqual([vu.recharges, empeche], [3, 1]);
  } finally {
    delete globalThis.consoDateDonnees;
  }
});

test('page en fichier : visible sans avoir le focus, elle vérifie chaque minute ; pas pendant qu\'on s\'en sert', t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse(LU_CLAUDE) });
  serveurLocal = false;
  etat.brutes = { reglages: reglages(LU_CLAUDE) };
  const { ecouteurs, vu, revenir } = ouvrirEnFichier();
  const minute = (visibilityState, focus) => {
    Object.assign(globalThis.document, { visibilityState, hasFocus: () => focus });
    t.mock.timers.tick(MINUTE);
    return [vu.demandes.length, vu.recharges];
  };
  try {
    revenir(LU_CLAUDE);
    assert.deepEqual(minute('visible', false), [2, 0], 'rien de neuf');
    revenir('2026-12-22T13:09:00.000Z', 'hidden');
    assert.deepEqual(minute('hidden', false), [2, 0], 'onglet caché');
    assert.deepEqual(minute('visible', true), [2, 0], 'page en cours d\'usage');
    assert.deepEqual(minute('visible', false), [3, 1]);
    // Molette, souris et clavier ne donnent pas le focus : la page attend 60 s entières sans geste (59 s : bloqué)
    for (const geste of ['wheel', 'pointermove', 'keydown']) {
      const [demandes, recharges] = [vu.demandes.length, vu.recharges];
      t.mock.timers.tick(1000);
      ecouteurs[geste]();
      t.mock.timers.tick(59_000);
      assert.deepEqual([vu.demandes.length, vu.recharges], [demandes, recharges], `${geste}, bloqué à 59 s`);
      assert.deepEqual(minute('visible', false), [demandes + 1, recharges + 1], `${geste}, minute sans geste`);
      // Geste juste sur le battement : encore bloqué à 59 s, rechargé à +1 s (60 s exactes)
      ecouteurs[geste]();
      t.mock.timers.tick(59_000);
      assert.deepEqual([vu.demandes.length, vu.recharges], [demandes + 1, recharges + 1], `${geste}, 59 s pile`);
      t.mock.timers.tick(1000);
      assert.deepEqual([vu.demandes.length, vu.recharges], [demandes + 2, recharges + 2], `${geste}, 60 s pile`);
    }
    vu.aPerdre = true;
    assert.deepEqual(minute('visible', false), [10, 7], 'un filtre ou un tri serait perdu');
  } finally {
    delete globalThis.consoDateDonnees;
  }
});

test('rechargement seul : attend si un filtre, un tri, des dates, un texte ou l\'outil affiché seraient perdus', () => {
  const brutes = lesDeux();
  for (const nom of ['jours', 'jours_antigravity']) brutes[nom] = ok([{ jour: '2026-12-22' }]);
  const outils = ['claude', 'antigravity'].map(id => ({ id, coche: true }));
  const panneau = { hidden: true };
  let selection = '', memorise = null;
  const remplaces = ['getSelection', 'localStorage'].map(nom => [
    nom, Object.getOwnPropertyDescriptor(globalThis, nom),
  ]);
  const stockage = { 'cc-source': null, 'cc-outils': null, 'cc-ouverture': null };
  const remplacer = (nom, value) => Object.defineProperty(globalThis, nom, { configurable: true, value });
  remplacer('getSelection', () => ({ toString: () => selection }));
  remplacer('localStorage', { getItem: cle => stockage[cle] ?? null });
  globalThis.document.querySelector = s => (s === '[data-dates-panneau]' ? panneau : null);
  const defaut = {
    brutes, outils, ouverture: 'dernier', source: 'claude', unite: 'usd',
    filtreSessions: { texte: '', projet: '', modele: '' },
    tri: { champ: 'cout', sens: -1 }, triPlafond: { champ: 'semaine', sens: -1 },
  };
  const perdu = (modif = {}) => { Object.assign(etat, defaut, modif); return rechargementAPerdre(); };
  try {
    assert.equal(perdu(), false, 'aucun choix : la page rouvrirait le même outil');
    assert.equal(perdu({ source: 'antigravity' }), true, 'choix refusé par le navigateur : l\'outil changerait');
    stockage['cc-source'] = 'antigravity';
    assert.equal(perdu({ source: 'antigravity' }), false, 'dernier outil affiché : mémorisé');
    assert.equal(perdu({ source: 'antigravity', ouverture: 'premier' }), true, 'la page rouvrirait Claude Code');
    assert.equal(perdu({ ouverture: 'premier' }), false);
    stockage['cc-source'] = 'claude';
    assert.equal(perdu({ filtreSessions: { texte: 'blog', projet: '', modele: '' } }), true);
    assert.equal(perdu({ filtreSessions: { texte: '', projet: 'site', modele: '' } }), true);
    assert.equal(perdu({ tri: { champ: 'cout', sens: 1 } }), true);
    assert.equal(perdu({ tri: { champ: 'debut', sens: -1 } }), true);
    assert.equal(perdu({ unite: 'jetons', tri: { champ: 'totalJetons', sens: -1 } }), false, 'tri de départ');
    const triPlafond = { champ: 'consomme', sens: -1 };
    assert.equal(perdu({ triPlafond }), true);
    stockage['cc-source'] = 'antigravity';
    assert.equal(perdu({ triPlafond, source: 'antigravity' }), false, 'tableau absent de la vue Antigravity');
    stockage['cc-source'] = 'claude';
    panneau.hidden = false;
    assert.equal(perdu(), true, 'plage de dates en cours de saisie');
    panneau.hidden = true;
    selection = 'copier';
    assert.equal(perdu(), true, 'texte sélectionné');
    selection = '';

    // 100 % Antigravity (sans choix cc-source) : recharge tant que Claude reste vide, retient dès qu'il a des données
    const brutesAgySeul = { ...lesDeux(), jours: ok([]), jours_antigravity: ok([{ jour: '2026-12-22' }]) };
    stockage['cc-source'] = null;
    globalThis.consoSourcesDonnees = { claude: false, antigravity: true };
    assert.equal(perdu({ brutes: brutesAgySeul, source: 'antigravity' }), false, '100 % Antigravity : recharge OK');
    globalThis.consoSourcesDonnees = { claude: true, antigravity: true };
    assert.equal(perdu({ brutes: brutesAgySeul, source: 'antigravity' }), true, 'Claude apparu : rechargement retenu');
    globalThis.consoSourcesDonnees = { claude: true };
    assert.equal(perdu({ brutes: brutesAgySeul, source: 'antigravity' }), true, 'Antigravity éteint : retenu');
    delete globalThis.consoSourcesDonnees;

    // Autre onglet qui change cc-outils ou cc-ouverture dans localStorage : l'outil changerait au rechargement
    stockage['cc-source'] = 'antigravity';
    stockage['cc-ouverture'] = 'premier';
    assert.equal(perdu({ source: 'antigravity', ouverture: 'dernier' }), true, 'cc-ouverture changé ailleurs');
    stockage['cc-ouverture'] = null;
    stockage['cc-outils'] = 'claude,-antigravity';
    assert.equal(perdu({ source: 'antigravity' }), true, 'cc-outils changé ailleurs');
  } finally {
    delete globalThis.consoSourcesDonnees;
    for (const [nom, avantTest] of remplaces) {
      if (avantTest) Object.defineProperty(globalThis, nom, avantTest);
      else delete globalThis[nom];
    }
  }
});

test('page servie (serveur local ou hébergement) : ni lien Recharger, ni rechargement', () => {
  // Le dernier cas : dashboard.html copié tel quel sur un site
  for (const [local, autonome, protocol] of [
    [true, false, 'http:'], [false, false, 'https:'], [false, false, 'file:'], [false, true, 'https:'],
  ]) {
    serveurLocal = local;
    const { lien, ecouteurs } = ouvrirEnFichier({ autonome, protocol });
    assert.equal(lien.hidden, true);
    assert.deepEqual(ecouteurs, {});
  }
});
