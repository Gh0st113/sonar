// Vue Antigravity de la page (#130) : choix de la source, null contre 0, arrondis, libellés, mode anonyme et CSV.
// Lancer : node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SANS_DOSSIER as SANS_DOSSIER_EXPORT } from '../../plugin/dashboard/lib/sources/antigravity-dossiers.mjs';
import { LANGUES, jourCourt, jourLong } from '../../plugin/dashboard/page/dico.js';
import { libelles } from '../../plugin/dashboard/page/libelles.js';
import {
  SANS_DOSSIER, cocherOutil, deplacerOutil, detailAbsentAntigravity, ecrireOutils, lireOutils, outilsAffiches,
  sourceAOuvrir, sourceAffichable, tablesClaude, vueAntigravity,
} from '../../plugin/dashboard/page/antigravity.js';
import {
  MODELE_INCONNU, comparerModeles, elementModele, legendeModeles, nomModele, noterModelesConnus,
} from '../../plugin/dashboard/page/modeles.js';
import {
  calculerChiffresCles, calculerContexte, calculerDossiers, calculerHeures, calculerModeles, calculerQualite,
  calculerResume, calculerTendances, calculerTypes, construireCsvHeures, construireCsvJours, construireCsvSessions,
  etendue, lireSessions, mentionsSession,
} from '../../plugin/dashboard/page/vue-calcul.js';
import { filtrerSessions } from '../../plugin/dashboard/page/graphiques-calcul.js';
import { DESSINS_VUE } from '../../plugin/dashboard/page/graphiques-vue.js';
import {
  etat, ctx, aErreurLot, chargerDonnees, choisirAnonyme, choisirGrainHeures, choisirOutils, choisirOuverture,
  choisirSource, choisirUnite,
} from '../../plugin/dashboard/page/app.js';
import { sessionsDansPeriode } from '../../plugin/dashboard/page/donnees.js';
import { Noeud, creerDocument } from './tests-dom.mjs';

const ok = data => ({ status: 'ok', data });
// Ligne d'une table « …_antigravity » : écriture du cache et réflexion jamais fournies, comme dans les vrais exports
const ligne = champs => ({
  cout: 1, appels: 1, jetons: 100, entree: 10, ecritureCache: null, lectureCache: 80, sortie: 10, reflexion: null,
  coutSuppose: 0, appelsSansTarif: 0, appelsIncomplets: 0, ...champs,
});
const SANS_PRIX = { cout: null, appels: 3, appelsSansTarif: 3 };
const session = champs => ligne({
  session: 'a1', projet: 'commun', jour: '2026-12-10', jourFin: '2026-12-10', debut: '2026-12-10 09:00',
  modele: 'gemini-4-carbon', ctxMax: 90, sousAgents: 0, ...champs,
});

// Réponses par heure : [jour, heure, champs]
const heures = (...lignes) => ok(lignes.map(([jour, heure, champs]) => (
  ligne({ jour, heure, modele: 'gemini-4-carbon', ...champs })
)));

const claude = () => ({
  reglages: ok([{ jourNum: 0, heureUTC: '10:00', timeZone: 'Europe/Paris' }]),
  jours: ok([{ jour: '2026-12-01', cout: 40, jetons: 900, appels: 5 }]),
  semaines: ok([{ debut: '2026-11-29', cout: 40, jetons: 900, appels: 5, opus55: 40, jopus55: 900 }]),
  modeles: ok([{ jour: '2026-12-01', modele: 'Opus 5.5', cout: 40, jetons: 900, appels: 5 }]),
  contexte: ok([]),
  projets: ok([
    { jour: '2026-12-01', projet: 'claude-seul', cout: 30, jetons: 500 },
    { jour: '2026-12-01', projet: 'commun', cout: 10, jetons: 400 },
  ]),
  sessions: ok([]),
});
const antigravity = () => ({
  jours_antigravity: ok([
    ligne({ jour: '2025-12-30' }),
    ligne({ jour: '2026-12-10', cout: 0.4, coutSuppose: 0.1, appelsIncomplets: 1 }),
    ligne({ jour: '2026-12-13', ...SANS_PRIX }),
  ]),
  projets_antigravity: ok([
    ligne({ jour: '2026-12-10', projet: 'anti-secret', cout: 9 }),
    ligne({ jour: '2026-12-10', projet: 'commun' }),
    ligne({ jour: '2026-12-13', projet: SANS_DOSSIER, ...SANS_PRIX }),
  ]),
  modeles_antigravity: ok([
    ligne({ jour: '2026-12-10', modele: 'claude-opus-5-5', cout: 0.1 }),
    ligne({ jour: '2026-12-10', modele: 'gemini-4-hydrogen-tiered', cout: 0.3, coutSuppose: 0.1 }),
    ligne({ jour: '2026-12-13', modele: 'gemini-9-inconnu', ...SANS_PRIX }),
  ]),
  sessions_antigravity: ok([
    session({ cout: 0.123456, sousAgents: null, ctxMax: null, appelsIncomplets: 1 }),
    session({ session: 'b2', projet: 'anti-secret', modele: 'gemini-9-inconnu', jetons: null, ...SANS_PRIX }),
    session({ session: 'c3', projet: SANS_DOSSIER, coutSuppose: 1 }),
  ]),
  compactages_antigravity: ok([{ jour: '2026-12-10', appels: 2, jetons: 5000 }]),
  heures_antigravity: heures(['2026-12-10', 9, { cout: 0.4 }], ['2026-12-13', 23, SANS_PRIX]),
});
const lesDeux = () => ({ ...claude(), ...antigravity() });

const regler = code => {
  etat.langue = code;
  libelles.langue = code;
  libelles.formats = LANGUES[code];
};

// Page chargée avec ces tables, sans vrai DOM ; l'état et les globales sont remis comme avant
async function avecPage(brutes, champs, fn) {
  const avant = { ...etat };
  const docAvant = globalThis.document;
  const stockageAvant = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const stockage = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, writable: true,
    value: { getItem: k => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, v) },
  });
  const selecteur = new Noeud('span');
  selecteur.hidden = true;
  globalThis.document = {
    ...creerDocument(sel => (sel === '[data-sources]' ? [selecteur] : [])),
    documentElement: {}, getElementById: () => null, querySelector: () => null,
  };
  try {
    Object.assign(etat, { periode: 'tout', unite: 'usd', anonyme: false, ...champs });
    regler(champs?.langue ?? 'fr');
    const charger = tables => chargerDonnees({ chargerLotFn: async () => tables });
    await charger(brutes);
    await fn({ stockage, selecteur, charger });
  } finally {
    noterModelesConnus(null);
    globalThis.document = docAvant;
    if (stockageAvant) Object.defineProperty(globalThis, 'localStorage', stockageAvant);
    else delete globalThis.localStorage;
    Object.assign(etat, avant);
    regler('fr');
  }
}
const ANTIGRAVITY = { sourceVoulue: 'antigravity' };
const avecVue = (fn, { brutes = lesDeux(), ...champs } = {}) => avecPage(brutes, { ...ANTIGRAVITY, ...champs }, fn);
const filtrer = modele => { etat.filtreSessions = { texte: '', projet: '', modele }; };
// Faux élément : seulement ce que les dessins testés ici appellent
function fauxElement() {
  const el = {
    enfants: [], hidden: false, dataset: {}, style: { setProperty() {} }, classList: { remove() {} },
    append(...ajouts) { el.enfants.push(...ajouts); },
    replaceChildren(...nouveaux) { el.enfants = nouveaux; },
    setAttribute() {}, addEventListener() {},
  };
  return el;
}
const texteDe = el => (typeof el === 'string' ? el : el.enfants.map(texteDe).join(' '));
const proche = (lu, attendu) => assert.ok(Math.abs(lu - attendu) < 1e-9, `${lu} au lieu de ${attendu}`);

test('source : Claude par défaut, Antigravity seulement si ses cinq tables sont là', () => {
  assert.equal(sourceAffichable('claude', lesDeux()), 'claude');
  assert.equal(sourceAffichable('antigravity', lesDeux()), 'antigravity');
  assert.equal(sourceAffichable('antigravity', claude()), 'claude');
  assert.equal(sourceAffichable('antigravity', undefined), 'claude');
  const { sessions_antigravity: _, ...incompletes } = lesDeux();
  assert.equal(sourceAffichable('antigravity', incompletes), 'claude');
});

test('source : choix mémorisé, sélecteur caché et retour à Claude quand les tables disparaissent', async () => {
  await avecPage(lesDeux(), {}, async ({ stockage, selecteur, charger }) => {
    assert.equal(etat.source, 'claude');
    assert.equal(selecteur.hidden, false);
    etat.filtreSessions = { texte: '', projet: 'commun', modele: 'Opus 5.5' };
    choisirSource('antigravity');
    assert.equal(stockage.get('cc-source'), 'antigravity');
    assert.equal(ctx.source, 'antigravity');
    assert.deepEqual(etat.filtreSessions, { texte: '', projet: '', modele: '' });
    etat.tri = { champ: 'partSousAgents', sens: 1 };

    await charger(claude());
    assert.equal(etat.source, 'claude');
    assert.equal(selecteur.hidden, true);
    assert.equal(etat.dernierJour, '2026-12-01');
    assert.deepEqual(etat.tri, { champ: 'cout', sens: -1 });
  });
});

// Quatre outils : la page n'en lit que deux, mais le réglage ne doit pas dépendre de leur nombre
const QUATRE = ['claude', 'antigravity', 'codex', 'autre'];
const lus = (texte, connus) => ecrireOutils(lireOutils(texte, connus));

test('outils affichés : lecture du réglage, tout coché par défaut, valeurs douteuses ignorées', () => {
  assert.deepEqual(lireOutils(null), [{ id: 'claude', coche: true }, { id: 'antigravity', coche: true }]);
  assert.equal(lus('antigravity,-claude'), 'antigravity,-claude');
  assert.equal(lus('codex,-claude', QUATRE), 'codex,-claude,antigravity,autre', 'nouvel outil : à la fin et coché');
  for (const [texte, attendu] of [
    ['', 'claude,antigravity'], ['{"x":1}', 'claude,antigravity'], ['inconnu,-antigravity', '-antigravity,claude'],
    ['-claude,claude,claude', '-claude,antigravity'], ['--claude', 'claude,antigravity'],
    ['constructor,__proto__', 'claude,antigravity'],
  ]) assert.equal(lus(texte), attendu, texte);
});

test('outils affichés : ordre du sélecteur, et réglage ignoré si aucun outil coché n\'est dans l\'export', () => {
  const outils = lireOutils('codex,-claude,antigravity', QUATRE);
  assert.deepEqual(outilsAffiches(outils, QUATRE), ['codex', 'antigravity', 'autre']);
  assert.deepEqual(outilsAffiches(outils, ['claude', 'antigravity']), ['antigravity']);
  assert.deepEqual(outilsAffiches(outils, ['claude']), ['claude'], 'décoché, mais seul à avoir des tables');
});

test('outils affichés : cocher et déplacer, un outil absent de l\'export ne coûte pas de clic', () => {
  const outils = lireOutils('claude,codex,antigravity,-autre', QUATRE), presents = ['claude', 'antigravity', 'autre'];
  const bouger = (id, sens) => ecrireOutils(deplacerOutil(outils, presents, id, sens));
  assert.equal(bouger('antigravity', -1), 'antigravity,codex,claude,-autre');
  assert.equal(bouger('antigravity', 1), 'claude,codex,-autre,antigravity', 'l\'état suit l\'outil');
  assert.equal(bouger('claude', -1), ecrireOutils(outils), 'déjà en haut');
  assert.equal(bouger('autre', 1), ecrireOutils(outils), 'déjà en bas');
  const cocher = (id, coche) => ecrireOutils(cocherOutil(outils, ['claude', 'antigravity'], id, coche));
  assert.equal(cocher('claude', false), '-claude,codex,antigravity,-autre');
  assert.equal(cocher('autre', true), 'claude,codex,antigravity,autre');
  // Réglage ignoré : les cases montrent « coché » ; en décocher une garde les autres
  const ignore = lireOutils('-claude,-antigravity,codex', QUATRE.slice(0, 3));
  const reste = cocherOutil(ignore, ['claude', 'antigravity'], 'claude', false);
  assert.equal(ecrireOutils(reste), '-claude,antigravity,codex');
});

test('ouverture : dernier outil consulté ou toujours le premier de la liste, jamais un outil décoché', () => {
  const ouvrir = (texte, ouverture, derniere) => sourceAOuvrir({ outils: lireOutils(texte), ouverture, derniere });
  assert.equal(ouvrir('antigravity,claude', 'dernier', 'claude'), 'claude');
  assert.equal(ouvrir('antigravity,claude', 'premier', 'claude'), 'antigravity');
  assert.equal(ouvrir('-antigravity,claude', 'premier', 'antigravity'), 'claude');
  assert.equal(ouvrir('antigravity,-claude', 'dernier', 'claude'), null);
  assert.equal(ouvrir('', 'dernier', 'inconnu'), null);
  assert.equal(ouvrir('-claude,-antigravity', 'premier', null), null);
});

test('source sans choix : premier outil qui a des données ; une table en erreur reste visible', () => {
  const vide = { ...lesDeux(), ...Object.fromEntries(Object.keys(claude()).map(n => [n, { status: 'ok', data: [] }])) };
  assert.equal(sourceAffichable(null, lesDeux()), 'claude');
  assert.equal(sourceAffichable(null, vide), 'antigravity', 'Claude Code jamais utilisé');
  assert.equal(sourceAffichable('claude', vide), 'claude', 'choix explicite respecté');
  assert.equal(sourceAffichable(null, { ...vide, sessions: { status: 'error', data: [] } }), 'claude');
  assert.equal(sourceAffichable(null, { ...vide, jours_antigravity: { status: 'ok', data: [] } }), 'claude');
  assert.equal(sourceAffichable(null, lesDeux(), lireOutils('antigravity,claude')), 'antigravity');
  assert.equal(sourceAffichable('claude', lesDeux(), lireOutils('-claude')), 'antigravity');
  assert.equal(sourceAffichable('claude', claude(), lireOutils('-claude')), 'claude', 'pas de page sans issue');
});

test('outils affichés : décocher l\'outil ouvert passe au suivant ; un seul outil, plus de sélecteur', async () => {
  await avecPage(lesDeux(), {}, async ({ stockage, selecteur, charger }) => {
    const boutons = () => selecteur.children.map(b => [b.textContent, b.getAttribute('aria-pressed') === 'true']);
    assert.deepEqual(boutons(), [['Claude Code', true], ['Antigravity', false]]);
    choisirOutils(lireOutils('antigravity,claude'));
    assert.deepEqual(boutons(), [['Antigravity', false], ['Claude Code', true]], 'déplacer ne change pas la vue');
    choisirOutils(lireOutils('antigravity,-claude'));
    assert.deepEqual([etat.source, selecteur.hidden], ['antigravity', true]);
    assert.deepEqual([stockage.get('cc-outils'), stockage.get('cc-source')], ['antigravity,-claude', 'antigravity']);
    // Antigravity éteint depuis : Claude Code revient, sans effacer le réglage
    await charger(claude());
    assert.deepEqual([etat.source, ecrireOutils(etat.outils)], ['claude', 'antigravity,-claude']);
    await charger(lesDeux());
    assert.equal(etat.source, 'antigravity');
    choisirOutils(lireOutils('antigravity,claude'));
    assert.deepEqual([etat.source, selecteur.hidden], ['antigravity', false], 'recocher ne change pas la vue');
  });
});

test('Actualiser ne change pas d\'outil quand Claude Code reçoit ses premières données', async () => {
  const vide = { ...lesDeux(), ...Object.fromEntries(Object.keys(claude()).map(n => [n, { status: 'ok', data: [] }])) };
  await avecPage(vide, {}, async ({ stockage, charger }) => {
    assert.equal(etat.source, 'antigravity');
    assert.equal(stockage.has('cc-source'), false, 'pas un choix : la prochaine ouverture en décidera');
    await charger(lesDeux());
    assert.equal(etat.source, 'antigravity');
  });
});

test('ouverture : revenir à « dernier consulté » retient l\'outil affiché', async () => {
  await avecPage(lesDeux(), ANTIGRAVITY, ({ stockage }) => {
    stockage.set('cc-source', 'claude');
    choisirOuverture('premier');
    assert.deepEqual([etat.ouverture, stockage.get('cc-ouverture'), stockage.get('cc-source')],
      ['premier', 'premier', 'claude']);
    assert.equal(etat.source, 'antigravity', 'rien ne bouge avant la prochaine ouverture');
    choisirOuverture('dernier');
    assert.deepEqual([stockage.get('cc-ouverture'), stockage.get('cc-source')], ['dernier', 'antigravity']);
  });
});

test('source : année sans données Antigravity remplacée par 90 j, puis rendue au retour à Claude', async () => {
  const brutes = lesDeux();
  brutes.jours.data.unshift({ jour: '2024-05-01', cout: 1, jetons: 1, appels: 1 });
  await avecPage(brutes, { periode: '2024' }, ({ stockage }) => {
    stockage.set('cc-periode', '2024');
    assert.equal(etat.periode, '2024');
    choisirSource('antigravity');
    assert.equal(etat.periode, '90');
    assert.deepEqual(etat.annees, ['2025', '2026']);
    choisirSource('claude');
    assert.equal(etat.periode, '2024');
  });
});

test('vue Claude identique, source Antigravity allumée ou éteinte', async () => {
  const photographier = () => structuredClone({
    tables: etat.tables, jours: [etat.premierJour, etat.dernierJour], annees: etat.annees, periode: etat.periode,
    montants: [ctx.usd(0.4), ctx.usd(40)], resets: ctx.resetsDuJourParis('2026-12-06').length,
  });
  let eteinte;
  await avecPage(claude(), { periode: '30' }, () => { eteinte = photographier(); });
  await avecPage(lesDeux(), { periode: '30' }, () => assert.deepEqual(photographier(), eteinte));
  assert.deepEqual(eteinte.jours, ['2026-12-01', '2026-12-01']);
  assert.equal(eteinte.resets, 1);
  // Une table d'Antigravity en erreur ne concerne pas la vue Claude
  assert.deepEqual(tablesClaude({ ...claude(), jours_antigravity: { status: 'error', data: [] } }), claude());
});

test('vue Antigravity : table en erreur gardée ; export de la 0.8.0, sans les heures, sans bannière', () => {
  const enErreur = vueAntigravity({ ...lesDeux(), projets_antigravity: { status: 'error', data: [] } });
  assert.equal(enErreur.projets.status, 'error');
  assert.equal(enErreur.jours.status, 'ok');
  const { heures_antigravity: _, ...ancien } = lesDeux();
  assert.equal(sourceAffichable('antigravity', ancien), 'antigravity');
  assert.equal(vueAntigravity(ancien).heures.status, 'absente');
  assert.equal(aErreurLot(vueAntigravity(ancien)), false);
  assert.equal(aErreurLot(vueAntigravity({ ...ancien, heures_antigravity: { status: 'error', data: [] } })), true);
});

test('période : bornée aux données ; comparée à la durée d\'avant seulement si les données la couvrent', async () => {
  await avecVue(() => {
    const resume = periode => { etat.periode = periode; return calculerResume(ctx); };
    // « tout » commence à la première donnée, 2025-12-30, et rien ne la précède
    assert.deepEqual([etendue(ctx).debut, etendue(ctx).fin, etendue(ctx).n], ['2025-12-30', '2026-12-13', 349]);
    assert.equal(resume('tout').avant, null);
    const [debut, , total, avant] = ['debut', 'fin', 'total', 'avant'].map(c => resume('2026-12-11..2026-12-13')[c]);
    assert.deepEqual([debut, total], ['2026-12-11', null]); // 3 réponses sans prix : inconnu, et non 0
    proche(avant, 0.4); // les 8, 9 et 10 décembre
    assert.equal(resume('7').avant, 0); // durée d'avant couverte, sans aucune réponse
    assert.equal(resume('2027'), null);
    etat.periode = '2025';
    assert.deepEqual([etendue(ctx).debut, etendue(ctx).fin], ['2025-12-30', '2025-12-31']);
  });
});

test('chiffres clés : moyennes sur les seules réponses au prix connu, sessions, jours actifs', async () => {
  await avecVue(() => {
    const s = calculerChiffresCles(ctx);
    proche(s.cout, 0.4);
    assert.deepEqual([s.appels, s.jetons, s.joursActifs, s.jours], [5, 300, 2, 349]);
    proche(s.parReponse, 0.2); // 0,40 $ pour 2 réponses : les 3 sans prix ne font pas baisser la moyenne
    proche(s.parMillion, 2000); // 0,40 $ pour 200 jetons
    proche(s.partRelue, 240 / 270);
    assert.deepEqual([s.sessions, s.sessionsAvecSousAgents, s.partiel], [3, 1, true]);
    proche(s.parSession, 0.4 / 3);
    proche(s.parJourActif, 0.2);
  });
});

test('null contre 0 : un total inconnu le reste, une période sans réponse vaut 0', async () => {
  await avecVue(() => {
    const cles = periode => { etat.periode = periode; return calculerChiffresCles(ctx); };
    const sansPrix = cles('2026-12-13..2026-12-13');
    assert.deepEqual([sansPrix.cout, sansPrix.jetons], [null, 100]);
    assert.deepEqual([sansPrix.parReponse, sansPrix.parMillion], [null, null]);
    const vide = cles('2026-12-11..2026-12-12');
    assert.deepEqual([vide.cout, vide.appels, vide.jetons, vide.sessions], [0, 0, 0, 0]);
    assert.deepEqual([vide.parReponse, vide.partRelue, vide.parJourActif], [null, null, null]);
    assert.deepEqual(
      [calculerTendances(ctx, 'jours').colonnes, calculerTypes(ctx), calculerHeures(ctx)], [[], [], null],
    );
  });
});

test('modèle choisi : filtre chiffres clés, jours, heures, jetons et sessions, jamais les dossiers', async () => {
  await avecVue(() => {
    const dossiers = calculerDossiers(ctx);
    filtrer('claude-opus-5-5');
    const s = calculerChiffresCles(ctx);
    proche(s.cout, 0.1);
    // Les sessions ont un modèle principal, ici jamais celui-là ; leur coût moyen ne voudrait rien dire
    assert.deepEqual([s.appels, s.sessions, s.parSession], [1, 0, null]);
    proche(s.parReponseTous, 0.2);
    assert.deepEqual(calculerTendances(ctx, 'jours').modeles, ['claude-opus-5-5']);
    assert.equal(calculerHeures(ctx), null);
    assert.equal(calculerTypes(ctx).find(x => x.code === 'lectureCache').jetons, 80);
    assert.equal(lireSessions(ctx).totalFiltre, 0);
    assert.equal(calculerResume(ctx).modele, 'claude-opus-5-5');
    assert.deepEqual(calculerDossiers(ctx), dossiers);
    // Toutes les cases restent, pour pouvoir changer de modèle
    assert.equal(calculerModeles(ctx).length, 3);
    // Un second clic libère le modèle
    ctx.choisirModele('claude-opus-5-5');
    assert.equal(etat.filtreSessions.modele, '');
  });
});

test('modèles : parts, prix supposé, coût inconnu ; case gardée pour un modèle choisi hors période', async () => {
  await avecVue(() => {
    const [h, op, autre] = calculerModeles(ctx);
    assert.deepEqual([h.modele, op.modele, autre.modele],
      ['gemini-4-hydrogen-tiered', 'claude-opus-5-5', 'gemini-9-inconnu']);
    proche(h.part, 0.75);
    assert.deepEqual([h.suppose, h.sansTarif, op.suppose], [true, false, false]);
    assert.deepEqual([autre.valeur, autre.part, autre.parReponse, autre.sansTarif], [null, null, null, true]);
    assert.equal(h.etincelle.length, 30);
    proche(h.etincelle.reduce((a, b) => a + b, 0), 0.3);
    filtrer('claude-opus-5-5');
    etat.periode = '2026-12-13..2026-12-13';
    assert.deepEqual(calculerModeles(ctx).map(m => [m.modele, m.appels, m.valeur]),
      [['claude-opus-5-5', 0, 0], ['gemini-9-inconnu', 3, null]]);
  });
});

test('jours : une colonne par jour, même sans réponse ; modèles toujours dans le même ordre', async () => {
  await avecVue(() => {
    const { colonnes: jours, modeles } = calculerTendances(ctx, 'jours');
    assert.deepEqual(jours.map(j => [j.cle, j.appels, j.parts.length]),
      [['2026-12-10', 2, 2], ['2026-12-11', 0, 0], ['2026-12-12', 0, 0], ['2026-12-13', 3, 1]]);
    assert.deepEqual([jours[1].total, jours[3].total], [0, null]);
    assert.deepEqual(modeles, ['gemini-4-hydrogen-tiered', 'claude-opus-5-5', 'gemini-9-inconnu']);
    assert.deepEqual(jours[0].parts.map(p => p.modele), modeles.slice(0, 2));
  }, { periode: '2026-12-10..2026-12-13' });
});

// Forfait et remise à zéro inconnus : semaines du calendrier, du lundi au dimanche
test('semaines et mois du calendrier : entiers au bord de la période, vides compris', async () => {
  const brutes = { ...lesDeux(), modeles_antigravity: ok([
    ligne({ jour: '2026-11-29', modele: 'gemini-helium', cout: 1 }), // dimanche
    ligne({ jour: '2026-11-30', modele: 'gemini-helium', cout: 2 }), // lundi
    ligne({ jour: '2026-12-13', modele: 'gemini-4-carbon', cout: 4 }), // dimanche
    ligne({ jour: '2026-12-13', modele: 'gemini-9-inconnu', ...SANS_PRIX }),
  ]) };
  const lire = grain => calculerTendances(ctx, grain).colonnes.map(c => [c.cle, c.total, c.appels]);
  await avecVue(() => {
    assert.deepEqual(lire('semaines'), [['2026-11-30', 2, 1], ['2026-12-07', 4, 4]]);
    assert.deepEqual(lire('mois'), [['2026-12', 4, 4]]);
    etat.periode = '2026-11-27..2026-11-29';
    assert.deepEqual(lire('semaines'), [['2026-11-23', 1, 1]]);
    assert.deepEqual(lire('mois'), [['2026-11', 3, 2]]);
  }, { brutes, periode: '2026-12-02..2026-12-13' });
});

test('semaines vides jusqu\'à celle de la lecture ; jours, mois, période et chiffres inchangés', async () => {
  // Dernière réponse le dimanche 13 décembre
  const lire = async (genereLe, timeZone = 'Europe/Paris') => {
    const brutes = {
      ...lesDeux(), reglages: ok([{ jourNum: 0, heureUTC: '10:00', timeZone }]),
      ...(genereLe === undefined ? {} : { reglages_antigravity: ok([{ genereLe }]) }),
    };
    let lu;
    await avecVue(() => {
      const cles = grain => calculerTendances(ctx, grain).colonnes.map(c => c.cle);
      const semaines = cles('semaines').filter(cle => cle >= '2026-12-07');
      const reste = [cles('jours'), cles('mois'), ctx.premierJour(), ctx.dernierJour(), calculerChiffresCles(ctx)];
      etat.periode = '7';
      lu = { semaines, reste: [...reste, etendue(ctx), cles('semaines'), calculerChiffresCles(ctx)] };
    }, { brutes });
    return lu;
  };
  const avant = await lire(undefined), lue = await lire('2026-12-25T10:00:00.000Z');
  assert.deepEqual(avant.semaines, ['2026-12-07']);
  assert.deepEqual(lue.semaines, ['2026-12-07', '2026-12-14', '2026-12-21']);
  assert.deepEqual(lue.reste, avant.reste);
  // Illisible, ou plus ancienne que la dernière réponse
  for (const date of [null, 'hier', '2026-12-01T10:00:00.000Z']) {
    assert.deepEqual((await lire(date)).semaines, avant.semaines, String(date));
  }
  // Dimanche 23:30 UTC : déjà lundi à Paris, encore dimanche à New York
  assert.equal((await lire('2026-12-20T23:30:00.000Z')).semaines.at(-1), '2026-12-21');
  assert.equal((await lire('2026-12-20T23:30:00.000Z', 'America/New_York')).semaines.at(-1), '2026-12-14');
});

test('en jetons : échelle « non fourni » et « Jetons par jour actif », dans les deux langues', async () => {
  const brutes = { ...lesDeux(), heures_antigravity: heures(['2026-12-10', 8, { cout: null, jetons: null }]) };
  const attendus = {
    fr: { usd: ['inconnu', 'Par jour actif'], jetons: ['non fourni', 'Jetons par jour actif'] },
    en: { usd: ['unknown', 'Per active day'], jetons: ['not provided', 'Tokens per active day'] },
  };
  for (const [langue, unites] of Object.entries(attendus)) {
    for (const [unite, [echelle, titre]] of Object.entries(unites)) {
      for (const sourceVoulue of ['antigravity', 'claude']) {
        await avecPage(brutes, { langue, unite, sourceVoulue }, () => {
          globalThis.document.createElement = fauxElement;
          const lire = dessin => {
            const el = fauxElement();
            DESSINS_VUE[dessin](el, ctx);
            return el;
          };
          assert.equal(texteDe(lire('vueCles').enfants.at(-1).enfants[0]), titre);
          if (sourceVoulue === 'antigravity') {
            assert.equal(texteDe(lire('vueEchelleHeures').enfants[0].enfants[1]), echelle);
          }
        });
      }
    }
  }
});

test('session avec tarif arrondie à 0 $ : « < 0,01 $ » ; un vrai zéro et un coût inconnu restent dits', async () => {
  const lire = async (champs, langue) => {
    let lu;
    const ligneClaude = session({ modele: 'Haiku 5.5', jour: '2026-12-01', jourFin: '2026-12-01', ...champs });
    await avecPage({ ...claude(), sessions: ok([ligneClaude]) }, { langue }, () => {
      const cadre = new Noeud('section'), corps = new Noeud('tbody');
      cadre.querySelector = () => null;
      corps.closest = () => cadre;
      DESSINS_VUE.vueSessions(corps, ctx);
      lu = corps.enfants[0].enfants.at(-1).textContent.replace(/\s/g, ' ');
    });
    return lu;
  };
  assert.equal(await lire({ cout: 0, jetons: 200 }, 'fr'), '< 0,01 $');
  assert.equal(await lire({ cout: 0, jetons: 200 }, 'en'), '< $0.01');
  assert.equal(await lire({ cout: 0, jetons: 0 }, 'fr'), '0 $');
  assert.equal(await lire({ cout: 0, jetons: 0 }, 'en'), '$0');
  assert.equal(await lire({ cout: 0, jetons: 200, appelsSansTarif: 1 }, 'fr'), 'inconnu');
  assert.equal(await lire({ cout: 0, jetons: 200, appelsSansTarif: 1 }, 'en'), 'unknown');
});

test('dossiers : « sans tarif » et « coût partiel » à côté du nom, en dollars seulement', async () => {
  const dossier = (projet, champs) => ligne({ jour: '2026-12-10', projet, ...champs });
  const brutes = { ...lesDeux(), projets_antigravity: ok([
    dossier('connu', { cout: 9 }), dossier('suppose', { cout: 8, coutSuppose: 8 }),
    dossier('partiel-tarif', { cout: 7, appelsSansTarif: 1 }), dossier('incomplet', { cout: 6, appelsIncomplets: 1 }),
    dossier('petit', { cout: 0.001 }), dossier('petit', { cout: null, appelsSansTarif: 1 }),
    dossier('inconnu', SANS_PRIX), dossier('tout-incomplet', { cout: null, appelsIncomplets: 1 }),
    dossier('zero-puis-incomplet', { cout: 0 }), dossier('zero-puis-incomplet', { cout: null, appelsIncomplets: 1 }),
  ]) };
  let largeurs;
  const dessiner = async champs => {
    let boutons;
    await avecVue(() => {
      const el = new Noeud('div');
      DESSINS_VUE.vueDossiers(el, ctx);
      boutons = el.enfants;
    }, { brutes, ...champs });
    largeurs = boutons.map(b => b.enfants[2].enfants[0].style.width);
    // [nom, étiquettes, montant] ; la barre est le troisième et dernier enfant du bouton
    return boutons.map(b => {
      const [nom, montant, barre] = b.enfants, [texte, ...etiquettes] = nom.enfants;
      assert.deepEqual([b.enfants.length, barre.tagName], [3, 'u']);
      return [texte, ...etiquettes, montant].map(n => n.textContent.replace(/\s/g, ' ')).join(' | ');
    });
  };
  assert.deepEqual(await dessiner(), [
    'connu | 9 $', 'suppose | 8 $', 'partiel-tarif | coût partiel | 7 $', 'incomplet | coût partiel | 6 $',
    'petit | coût partiel | < 0,01 $', 'inconnu | sans tarif | inconnu', 'tout-incomplet | inconnu',
    'zero-puis-incomplet | inconnu',
  ]);
  // Barres rapportées au dossier le plus cher (9 $) ; vides pour un coût inconnu, un trait pour un coût minuscule
  assert.deepEqual([largeurs[0], ...largeurs.slice(4)], ['100%', '0.4%', '0%', '0%', '0%']);
  proche(parseFloat(largeurs[3]), 600 / 9);
  const anglais = await dessiner({ langue: 'en' });
  assert.deepEqual([anglais[2], anglais[4], anglais[5], anglais[6]], [
    'partiel-tarif | partial cost | $7', 'petit | partial cost | < $0.01', 'inconnu | no price | unknown',
    'tout-incomplet | unknown',
  ]);
  assert.ok((await dessiner({ unite: 'jetons' })).every(texte => /^[a-z-]+ \| \d+$/.test(texte)));
  const anonyme = await dessiner({ anonyme: true });
  assert.ok(anonyme.every(texte => /^Dossier \d+ \| /.test(texte)), anonyme.join('\n'));
  assert.match(anonyme[2], /\| coût partiel \| 7 \$$/);
});

test('heures : tranches de 2 h, moyenne hebdo, quatre moments (null contre 0) et créneau record', async () => {
  const brutes = { ...lesDeux(), heures_antigravity: heures(
    ['2026-12-10', 8, { cout: 1 }], ['2026-12-10', 9, { cout: 2 }], // jeudi, même tranche
    ['2026-12-12', 23, { cout: 5 }], // samedi
    ['2026-12-13', 0, SANS_PRIX], // dimanche
  ) };
  await avecVue(() => {
    const h = calculerHeures(ctx);
    assert.deepEqual([h.grain, h.jours, h.colonnes.length], ['jours', 14, 14]);
    // Du lundi 30 novembre au dimanche 13 décembre : deux jeudis, dont un sans réponse
    assert.deepEqual(h.colonnes[10].cases[4], { v: 3, autre: 200, appels: 2 });
    assert.deepEqual(h.semaine[3][4], { v: 1.5, autre: 100, appels: 1 });
    assert.deepEqual(h.semaine[5][11], { v: 2.5, autre: 50, appels: 0.5 });
    assert.deepEqual(h.colonnes[13].cases[0], { v: null, autre: 100, appels: 3 }, 'coût inconnu, et non 0');
    assert.deepEqual(h.colonnes[0].cases[0], { v: 0, autre: 0, appels: 0 });
    assert.equal(h.charge.moment, 3);
    proche(h.charge.part, 5 / 8);
    assert.deepEqual(h.moments.map(m => [m.v, m.appels, m.pic]), [
      [null, 3, false], [3, 2, false], [0, 0, false], [5, 1, true],
    ]);
    assert.equal(h.moments[0].part, null, 'moment sans tarif : part inconnue, jamais 0 %');
    assert.equal(h.moments[2].part, 0, 'moment sans réponse : vrai 0 %');
    proche(h.moments[3].part, 5 / 8);
    assert.deepEqual(h.picSemaine, { jour: 5, rangee: 11, v: 2.5 });

    globalThis.document.createElement = fauxElement;
    const elMoments = fauxElement(), elEchelle = fauxElement(), elResume = fauxElement();
    DESSINS_VUE.vueMomentsHeures(elMoments, ctx);
    DESSINS_VUE.vueEchelleHeures(elEchelle, ctx);
    DESSINS_VUE.vueResumeHeures(elResume, ctx);
    assert.equal(elMoments.enfants.length, 4);
    assert.match(texteDe(elMoments.enfants[0]), /—/);
    assert.match(texteDe(elMoments.enfants[3]), /PIC.*63\s*%/);
    assert.match(texteDe(elEchelle), /0\s*\$.*2,50\s*\$.*\/\s*2\s*h/);
    assert.match(elResume.textContent, /samedi, 22 h à 24 h/);

    // Période avec uniquement des réponses sans tarif : pas de faux pic ni d'échelle à 0 $
    etat.periode = '2026-12-13..2026-12-13';
    const sansPrix = calculerHeures(ctx);
    assert.deepEqual([sansPrix.charge, sansPrix.picSemaine, sansPrix.maxSemaine], [null, null, null]);
    DESSINS_VUE.vueEchelleHeures(elEchelle, ctx);
    assert.match(texteDe(elEchelle), /inconnu/);
  }, { brutes, periode: '2026-11-30..2026-12-13' });

  // Réponse tarifée à 0 $ (gratuit connu, distinct de null) : pas de point pic, mais l'échelle affiche bien 0 $
  const gratuites = { ...lesDeux(), heures_antigravity: heures(['2026-12-10', 8, { cout: 0 }]) };
  await avecVue(() => {
    const h = calculerHeures(ctx);
    assert.deepEqual([h.picSemaine, h.maxSemaine], [null, 0]);
    globalThis.document.createElement = fauxElement;
    const elEchelle = fauxElement();
    DESSINS_VUE.vueEchelleHeures(elEchelle, ctx);
    assert.match(texteDe(elEchelle), /0\s*\$.*0\s*\$/);
  }, { brutes: gratuites, periode: '2026-12-10..2026-12-10' });
});

test('heures : bascule Jours | Semaines | Mois sur 121 et 600 jours, sans rien perdre', async () => {
  // 600 jours du vendredi 2 mai 2025 au mardi 22 décembre 2026 (20 mois, 87 semaines calendaires : 3 j + 85×7 j + 2 j)
  const brutes = {
    ...lesDeux(),
    jours_antigravity: ok([ligne({ jour: '2025-05-02' }), ligne({ jour: '2026-12-22' })]),
    heures_antigravity: heures(
      ['2025-05-02', 9, { cout: 2 }], ['2025-05-04', 9, { cout: 3 }], ['2026-02-28', 14, { cout: 4 }],
      ['2026-08-24', 22, { cout: 5 }], ['2026-12-22', 22, { cout: 6 }],
    ),
  };
  const sommeGrille = h => h.colonnes.reduce(
    (total, c) => total + c.cases.reduce((s, x) => s + (x.v ?? 0), 0), 0,
  );
  await avecVue(({ stockage }) => {
    assert.equal(etendue(ctx).n, 600);
    // Défaut : Jours — les 600 jours restent tous là, aucun basculement forcé à 120 jours
    const parJours = calculerHeures(ctx);
    assert.deepEqual([parJours.grain, parJours.colonnes.length], ['jours', 600]);
    assert.deepEqual([parJours.colonnes[0].debut, parJours.colonnes.at(-1).fin], ['2025-05-02', '2026-12-22']);
    assert.equal(sommeGrille(parJours), 20);

    choisirGrainHeures('semaines');
    assert.equal(stockage.get('cc-grain-heures'), 'semaines');
    const parSemaines = calculerHeures(ctx);
    assert.deepEqual([parSemaines.grain, parSemaines.colonnes.length], ['semaines', 87]);
    assert.deepEqual(
      [parSemaines.colonnes[0].debut, parSemaines.colonnes[0].fin, parSemaines.colonnes[1].debut,
        parSemaines.colonnes.at(-1).fin],
      ['2025-05-02', '2025-05-04', '2025-05-05', '2026-12-22'],
    );
    assert.equal(parSemaines.colonnes[0].cases[4].v, 5);
    assert.equal(sommeGrille(parSemaines), 20);
    assert.deepEqual(parSemaines.semaine, parJours.semaine);

    // Pas la semaine du forfait, qui commence à l'heure de la remise à zéro : le titre le dit
    globalThis.document.createElement = fauxElement;
    const elSemaines = fauxElement();
    for (const [langue, titre] of [
      ['fr', 'Semaine par semaine, du lundi au dimanche · 87 semaines'],
      ['en', 'Week by week, Monday to Sunday · 87 weeks'],
    ]) {
      regler(langue);
      DESSINS_VUE.vueGrainHeures(elSemaines, ctx);
      assert.equal(elSemaines.textContent, titre);
    }
    regler('fr');

    choisirGrainHeures('mois');
    assert.equal(stockage.get('cc-grain-heures'), 'mois');
    const parMois = calculerHeures(ctx);
    assert.deepEqual([parMois.grain, parMois.colonnes.length], ['mois', 20]);
    assert.deepEqual(
      [parMois.colonnes[0].debut, parMois.colonnes[0].fin, parMois.colonnes[9].fin, parMois.colonnes.at(-1).fin],
      ['2025-05-02', '2025-05-31', '2026-02-28', '2026-12-22'],
    );
    assert.equal(sommeGrille(parMois), 20);

    const elTitre = fauxElement();
    DESSINS_VUE.vueGrainHeures(elTitre, ctx);
    assert.equal(elTitre.textContent, 'Mois par mois · 20 mois');
    regler('en');
    DESSINS_VUE.vueGrainHeures(elTitre, ctx);
    assert.equal(elTitre.textContent, 'Month by month · 20 months');
    regler('fr');

    // Cas 121 jours (août → décembre) : reste à 121 colonnes en mode Jours
    choisirGrainHeures('jours');
    etat.periode = '2026-08-24..2026-12-22';
    const centVingtEtUn = calculerHeures(ctx);
    assert.deepEqual([centVingtEtUn.grain, centVingtEtUn.colonnes.length], ['jours', 121]);
    DESSINS_VUE.vueGrainHeures(elTitre, ctx);
    assert.equal(elTitre.textContent, 'Jour par jour · 121 jours');

    // Cas court (20 jours, sans défilement) : tuiles plafonnées à 16 px et mini-frise à trame fine gardée en mode Jours
    const largeursCases = [], donneesJointes = [];
    let dansCases = false;
    const trace = new Proxy({}, {
      get: (_, nom) => (...args) => {
        if (nom === 'attr' && args[0] === 'class') dansCases = args[1] === 'cc-vue-cases';
        if (nom === 'attr' && args[0] === 'width' && dansCases && typeof args[1] === 'number') {
          largeursCases.push(args[1]);
        }
        if (nom === 'data' && Array.isArray(args[0])) donneesJointes.push(args[0].length);
        return trace;
      },
    });
    const d3Avant = globalThis.d3;
    globalThis.d3 = { select: () => trace, range: n => Array.from({ length: n }, (_, i) => i) };
    try {
      etat.periode = '2026-12-03..2026-12-22';
      const elApercu = Object.assign(fauxElement(), { hidden: true });
      const elEchelle = Object.assign(fauxElement(), { hidden: true });
      const elFenetre = fauxElement();
      const correspondances = {
        '[data-apercu-heures]': elApercu, '[data-echelle-grille]': elEchelle, '[data-fenetre-heures]': elFenetre,
      };
      const bloc = { querySelector: sel => correspondances[sel] ?? null };
      const elGrille = Object.assign(fauxElement(), {
        clientWidth: 640, closest: () => bloc, querySelector: () => null,
      });
      DESSINS_VUE.vueHeures(elGrille, ctx);
      assert.equal(largeursCases[0], 16);
      assert.equal(donneesJointes.at(-1), Math.floor(640 / 5.5));
      assert.deepEqual([elApercu.hidden, elEchelle.hidden], [false, true]);
      assert.doesNotMatch(texteDe(elApercu), /cliquer ou glisser/);
      choisirGrainHeures('semaines');
      DESSINS_VUE.vueHeures(elGrille, ctx);
      assert.deepEqual([elApercu.hidden, elEchelle.hidden], [true, false]);
    } finally {
      globalThis.d3 = d3Avant;
    }
  }, { brutes, periode: 'tout' });
});

test('jetons : compteurs absents « non fournis », réflexion hors du total', async () => {
  await avecVue(() => {
    const types = Object.fromEntries(calculerTypes(ctx).map(x => [x.code, x]));
    assert.deepEqual([types.ecritureCache.jetons, types.reflexion.jetons], [null, null]);
    proche(types.lectureCache.part, 0.8);
    assert.deepEqual([types.reflexion.horsTotal, types.reflexion.part], [true, null]);
  });
});

// Table « modeles_antigravity » avec le coût par type et les tailles de contexte ; `tailles` : les non nulles
const detail = ({ tailles = {}, ...champs }) => ligne({
  jour: '2026-12-10', modele: 'gemini-4-carbon', coutEntree: 0.4, coutEcriture: null, coutLecture: 0.1, coutSortie: 0.5,
  '0-50k': 0, '50-100k': 0, '100-150k': 0, '150-250k': 0, '250k+': 0, sansContexte: 0, ...tailles, ...champs,
});
const avecDetail = (...lignes) => ({ ...lesDeux(), modeles_antigravity: ok(lignes.map(detail)) });
const DETAILS = avecDetail(
  { appels: 5, tailles: { '0-50k': 1, '150-250k': 2, '250k+': 1, sansContexte: 1 } },
  { modele: 'claude-opus-5-5', cout: 3, coutEntree: 1, coutLecture: 1, coutSortie: 1, tailles: { '0-50k': 1 } },
);
const dessiner = nom => {
  globalThis.document.createElement = fauxElement;
  const el = fauxElement();
  DESSINS_VUE[nom](el, ctx);
  return texteDe(el).replace(/\s+/g, ' ').trim();
};

test('coût par type : part du coût, écriture du cache « non fournie » sans part ni montant', async () => {
  await avecVue(() => {
    const types = Object.fromEntries(calculerTypes(ctx).map(x => [x.code, x]));
    proche(types.lectureCache.cout, 1.1);
    proche(types.lectureCache.partCout, 1.1 / 4);
    proche(types.sortie.partCout, 1.5 / 4);
    assert.deepEqual([types.ecritureCache.cout, types.ecritureCache.partCout], [null, null]);
    assert.match(dessiner('vueTypes'), /Écriture du cache non fournis? Réflexion/);
    filtrer('claude-opus-5-5');
    proche(calculerTypes(ctx).find(x => x.code === 'entree').partCout, 1 / 3);
  }, { brutes: DETAILS });
});

test('coût par type : réponses sans tarif dites sur la carte, dans les deux langues', async () => {
  const sansPrix = {
    modele: 'gemini-9-inconnu', ...SANS_PRIX, coutEntree: null, coutLecture: null, coutSortie: null,
    tailles: { '0-50k': 3 },
  };
  const brutes = avecDetail({ tailles: { '0-50k': 1 } }, sansPrix);
  await avecVue(() => {
    assert.match(dessiner('vueTypes'), /Coût sans 3 réponses d'un modèle sans tarif, dont les jetons sont comptés\.$/);
    filtrer('gemini-4-carbon');
    assert.doesNotMatch(dessiner('vueTypes'), /sans tarif/);
    // Aucun coût affiché : pas de note sur un coût absent
    filtrer('gemini-9-inconnu');
    assert.doesNotMatch(dessiner('vueTypes'), /sans tarif/);
  }, { brutes });
  await avecVue(() => {
    assert.match(dessiner('vueTypes'), /Cost without 3 replies from a model with no price/);
  }, { brutes, langue: 'en' });
});

// Par type : { nom : [montants, barres dans l'ordre] } ; une barre claire est notée entre parenthèses
function lireTypes() {
  globalThis.document.createElement = fauxElement;
  const el = fauxElement();
  DESSINS_VUE.vueTypes(el, ctx);
  return Object.fromEntries(el.enfants.filter(n => n.className.startsWith('cc-vue-type')).map(type => {
    const [titre, ...barres] = type.enfants, [nom, montants] = titre.enfants.map(texteDe);
    return [nom, [montants.replace(/\s/g, ' '), barres.map(({ enfants: [mot, piste] }) => (
      piste.enfants[0].className === 'cc-vue-clair' ? `(${texteDe(mot)})` : texteDe(mot))).join(' ')]];
  }));
}

test('types de jetons : l\'unité choisie devant et en couleur pleine, dans les deux vues', async () => {
  const LECTURE = 'Contexte relu (cache)', LECTURE_EN = 'Context read back (cache)';
  const detailClaude = {
    jour: '2026-12-01', modele: 'Opus 5.5', appels: 5, cout: 40, jetons: 1001, entree: 1, ecritureCache: 100,
    lectureCache: 800, sortie: 100, coutEntree: 4, coutEcriture: 10, coutLecture: 6, coutSortie: 20,
  };
  const brutes = { ...DETAILS, details: ok([detailClaude]) };
  await avecVue(() => {
    assert.deepEqual(lireTypes()[LECTURE], ['1,10 $, 160 jetons', 'coût (jetons)']);
    // Écriture du cache et réflexion : sans coût ni jetons, comme avant
    assert.deepEqual(Object.values(lireTypes()).filter(([, barres]) => !barres).length, 2);
    choisirUnite('jetons');
    assert.deepEqual(lireTypes()[LECTURE], ['160, 1,10 $', 'jetons (coût)']);
  }, { brutes });
  await avecVue(() => {
    assert.deepEqual(lireTypes()[LECTURE_EN], ['$1.10, 160 tokens', 'cost (tokens)']);
  }, { brutes, langue: 'en' });
  await avecPage(brutes, {}, () => {
    assert.deepEqual(lireTypes()[LECTURE], ['6 $, 800 jetons', 'coût (jetons)']);
    assert.ok(Object.values(lireTypes()).some(([montants]) => montants === '4 $, 1 jeton'), 'singulier');
    choisirUnite('jetons');
    assert.deepEqual(lireTypes()[LECTURE], ['800, 6 $', 'jetons (coût)']);
  });
});

test('types de jetons : sans coût connu, les jetons restent devant en dollars', async () => {
  const sansPrix = {
    modele: 'gemini-9-inconnu', ...SANS_PRIX, coutEntree: null, coutLecture: null, coutSortie: null,
    tailles: { '0-50k': 3 },
  };
  await avecVue(() => {
    // Mélange : le coût connu passe devant, sur les jetons des deux modèles
    assert.deepEqual(lireTypes()['Contexte relu (cache)'], ['0,10 $, 160 jetons', 'coût (jetons)']);
    filtrer('gemini-9-inconnu');
    const [montants, barres] = lireTypes()['Contexte relu (cache)'];
    assert.match(montants, /^80, /);
    assert.equal(barres, 'jetons');
  }, { brutes: avecDetail({ tailles: { '0-50k': 1 } }, sansPrix) });
  // Ancien export, sans coût par type
  await avecVue(() => {
    for (const [, barres] of Object.values(lireTypes())) assert.ok(['', 'jetons'].includes(barres), barres);
  });
});

test('taille du contexte : part au-delà de 150k sur les réponses connues, les autres sont dites', async () => {
  await avecVue(() => {
    const c = calculerContexte(ctx);
    assert.deepEqual(c.tranches.map(t => t.appels), [2, 0, 0, 2, 1]);
    assert.deepEqual([c.partGros, c.inconnus], [3 / 5, 1]);
    assert.match(dessiner('vueObjectif'), /^60 % des réponses au-delà de 150k .*pas atteint$/);
    assert.match(dessiner('vueContexte'), / 1 1 réponse hors de ce compte : contexte non fourni\.$/);
    filtrer('claude-opus-5-5');
    assert.deepEqual([calculerContexte(ctx).partGros, calculerContexte(ctx).inconnus], [0, 0]);
    assert.doesNotMatch(dessiner('vueContexte'), /fourni/);
  }, { brutes: DETAILS });
});

test('taille du contexte : rien que des réponses inconnues, la carte le dit au lieu de rester vide', async () => {
  const brutes = avecDetail({ appels: 12, tailles: { sansContexte: 12 } });
  const seule = avecDetail({ appels: 1, tailles: { sansContexte: 1 } });
  await avecVue(() => {
    assert.deepEqual([calculerContexte(ctx).partGros, calculerContexte(ctx).inconnus], [null, 12]);
    assert.equal(dessiner('vueObjectif'), '');
    assert.equal(
      dessiner('vueContexte'), 'Taille inconnue : Antigravity n\'a pas fourni le contexte de ces 12 réponses.',
    );
  }, { brutes });
  await avecVue(() => {
    assert.equal(
      dessiner('vueContexte'), 'Unknown size: Antigravity did not provide the context of these 12 replies.',
    );
  }, { brutes, langue: 'en' });
  await avecVue(() => {
    assert.equal(
      dessiner('vueContexte'), 'Taille inconnue : Antigravity n\'a pas fourni le contexte de cette réponse.',
    );
  }, { brutes: seule });
  await avecVue(() => {
    assert.equal(dessiner('vueContexte'), 'Unknown size: Antigravity did not provide the context of this reply.');
  }, { brutes: seule, langue: 'en' });
});

test('export d\'avant le détail : signalé, sauf table vide ou illisible ; la vue reste lisible', async () => {
  const modeles = table => ({ modeles_antigravity: table });
  assert.deepEqual(
    [antigravity(), DETAILS, modeles(ok([])), modeles({ status: 'error', data: [] }), {}].map(detailAbsentAntigravity),
    [true, false, false, false, false],
  );
  await avecVue(() => {
    assert.equal(calculerContexte(ctx), null);
    assert.ok(calculerTypes(ctx).every(t => !('cout' in t)));
  });
});

test('qualité : compactages à part, prix supposé, sans tarif, incomplets ; illisible n\'est pas 0', async () => {
  await avecVue(() => {
    assert.deepEqual(calculerQualite(ctx), {
      compactages: 2, jetonsCompactages: 5000, coutSuppose: 0.1, modelesSupposes: ['gemini-4-hydrogen-tiered'],
      sansTarif: 3, modelesSansTarif: ['gemini-9-inconnu'], incomplets: 1, sansDossier: 1,
    });
  });
  const brutes = { ...lesDeux(), compactages_antigravity: { status: 'error', data: [] } };
  await avecVue(() => assert.equal(calculerQualite(ctx).compactages, null), { brutes });
});

test('sessions : part des sous-agents, 0 sans sous-agent, null si un compteur manque ; tri sur elle', async () => {
  const sessions = ok([
    session({ session: 'a', sousAgents: 50, jetons: 100 }), session({ session: 'b', sousAgents: 60, jetons: 600 }),
    session({ session: 'c', sousAgents: 0 }), session({ session: 'd', sousAgents: null }),
  ]);
  await avecVue(() => {
    const lues = Object.fromEntries(ctx.table('sessions').data.map(r => [r.session, r.partSousAgents]));
    assert.deepEqual(lues, { a: 0.5, b: 0.1, c: 0, d: null });
    etat.tri = { champ: 'partSousAgents', sens: -1 };
    assert.deepEqual(lireSessions(ctx).affichees.slice(0, 2).map(r => r.session), ['a', 'b']);
  }, { brutes: { ...lesDeux(), sessions_antigravity: sessions } });
});


test('actualisation ratée d\'une source : ses données restent, même si l\'autre source est lisible', async () => {
  const enErreur = tables => Object.fromEntries(
    Object.keys(tables).map(nom => [nom, { status: 'error', data: [] }]),
  );
  const actualiser = brutes => chargerDonnees({ rechargement: true, chargerLotFn: async () => brutes });
  await avecPage(lesDeux(), {}, async () => {
    const avant = etat.tables;
    await assert.rejects(actualiser({ ...enErreur(claude()), ...antigravity() }));
    assert.equal(etat.tables, avant);
  });
  await avecPage(lesDeux(), ANTIGRAVITY, async () => {
    const avant = etat.tables;
    await assert.rejects(actualiser({ ...claude(), ...enErreur(antigravity()) }));
    assert.equal(etat.tables, avant);
  });
});

test('arrondis : au centime sous 10 $, au dollar au-dessus, jamais 0 pour un coût connu', async () => {
  await avecPage(lesDeux(), { ...ANTIGRAVITY, langue: 'en' }, () => {
    assert.deepEqual(
      [0, 0.000012, 0.123456, 2, 5.438792, 12.7].map(ctx.usd), ['$0', '< $0.01', '$0.12', '$2', '$5.44', '$13'],
    );
  });
  await avecPage(lesDeux(), { langue: 'en' }, () => assert.equal(ctx.usd(5.438792), '$5.44'));
  assert.deepEqual([0, 0.0001, 0.0738].map(ctx.usdMillieme), ['0,000\u00a0$', '< 0,001\u00a0$', '0,074\u00a0$']);
  assert.deepEqual([0.063, 0.0996, 0.42].map(ctx.pctFin), ['6,3\u00a0%', '10\u00a0%', '42\u00a0%']);
  // Une part connue et non nulle n'est jamais écrite 0 ; un vrai 0 le reste
  assert.deepEqual([0, 0.0004, 0.0005].map(ctx.pctFin), ['0\u00a0%', '< 0,1\u00a0%', '0,1\u00a0%']);
  assert.deepEqual([0, 0.004, 0.005].map(ctx.pct), ['0\u00a0%', '< 1\u00a0%', '1\u00a0%']);
  const axe = graduations => graduations.map(ctx.formatAxe(graduations));
  assert.deepEqual(axe([0, 0.5, 1]), ['0,00\u00a0$', '0,50\u00a0$', '1,00\u00a0$']);
  assert.deepEqual(axe([0, 0.001, 0.002]), ['0,000\u00a0$', '0,001\u00a0$', '0,002\u00a0$']);
  assert.deepEqual(axe([0, 50, 100]), ['0\u00a0$', '50\u00a0$', '100\u00a0$']);
});


test('libellés : noms de modèles lisibles, repli pour un nom d\'une autre forme', () => {
  const attendus = {
    'gemini-4-carbon': 'Gemini 4 Carbon', 'gemini-helium': 'Gemini Helium', 'claude-opus-5-5': 'Claude Opus 5.5',
    'gemini-4-hydrogen-tiered': 'Gemini 4 Hydrogen Tiered', 'gemini-3.5-pro': 'Gemini 3.5 Pro',
    'claude-haiku-4-5-20251001': 'Claude Haiku 4.5 20251001', 'gpt-oss-120b': 'GPT OSS 120b',
    'MODEL_PLACEHOLDER_M8': 'MODEL_PLACEHOLDER_M8', 'constructor': 'Constructor',
  };
  for (const [slug, nom] of Object.entries(attendus)) assert.equal(nomModele(slug), nom);
  assert.equal(nomModele(null), 'modèle inconnu');
});

test('modèles : symbole et couleur tirés du nom, jamais du rang ; dégradé dynamique par famille', () => {
  assert.equal(MODELE_INCONNU, '?');
  const attendus = {
    'gemini-4-carbon': ['C', '--cc-vue-f0'], 'gemini-helium': ['He', '--cc-vue-f1'],
    'gemini-4-hydrogen': ['H', '--cc-vue-f2'], 'gemini-4-hydrogen-tiered': ['Ht', '--cc-vue-f3'],
    'gemini-4-hydrogen-lite': ['H', '--cc-vue-f2'], 'gemini-4-neon': ['Ne', '--cc-vue-f4'],
    'claude-opus-5-5': ['Op', '--cc-opus-0'], 'claude-sonnet-4-6': ['So', '--cc-sonnet-0'],
    'claude-haiku-4-5': ['Ha', '--cc-vue-neutre'], 'claude-fable-5': ['Fa', '--cc-vue-neutre'],
    'gpt-oss-120b': ['Gp', '--cc-vue-g0'], MODEL_PLACEHOLDER_M8: ['Mo', '--cc-vue-neutre'],
    '?': ['?', '--cc-vue-neutre'], 42: ['?', '--cc-vue-neutre'],
  };
  for (const [slug, [symbole, variable]] of Object.entries(attendus)) {
    const element = elementModele(slug);
    assert.deepEqual([element.symbole, element.couleur], [symbole, `var(${variable})`], slug);
  }
  assert.deepEqual(
    legendeModeles(['claude-opus-5-6', 'claude-opus-5-5']).map(e => e.nom),
    ['Claude Opus'],
  );
  // Claude Code : familles déclaratives, dégradé de trois paliers pour Opus et Sonnet
  try {
    noterModelesConnus([
      'Opus 5.6', 'Opus 5.5', 'Opus 4.8', 'Opus 4.6',
      'Sonnet 6.0', 'Sonnet 5.6', 'Sonnet 5.5', 'Sonnet 4.6',
    ]);
    const deClaude = {
      'Opus 5.6': ['Op', '5.6', '--cc-opus-0'], 'Opus 5.5': ['Op', '5.5', '--cc-opus-1'],
      'Opus 4.8': ['Op', '4.8', '--cc-opus-2'], 'Opus 4.6': ['Op', '4.6', '--cc-vue-neutre'],
      'Sonnet 6.0': ['So', '6.0', '--cc-sonnet-0'], 'Sonnet 5.6': ['So', '5.6', '--cc-sonnet-1'],
      'Sonnet 5.5': ['So', '5.5', '--cc-sonnet-2'], 'Sonnet 4.6': ['So', '4.6', '--cc-vue-neutre'],
      'Haiku 5.5': ['Ha', '5.5', '--cc-haiku'], 'Fable 5.2': ['Fa', '5.2', '--cc-fable'],
      'Mythos 5': ['My', '5', '--cc-mythos'],
    };
    for (const [nom, [symbole, version, variable]] of Object.entries(deClaude)) {
      const element = elementModele(nom);
      assert.deepEqual([element.symbole, element.version, element.couleur],
        [symbole, version, `var(${variable})`], nom);
    }
    assert.deepEqual(
      legendeModeles([
        'Opus 5.6', 'Haiku 5.5', 'Haiku 4.5', 'Sonnet 5.6', 'Sonnet 5.5', 'Opus 4.6', 'Opus 4.5',
      ]).map(e => e.nom),
      ['Opus 5.6', 'Haiku', 'Sonnet 5.6', 'Sonnet 5.5', 'Opus 4.6', 'Opus 4.5'],
    );
    // Zéro maintenance : de nouvelles versions (dont multi-chiffres) décalent automatiquement les teintes et le tri
    noterModelesConnus(['Opus 4.8', 'Opus 5.6', 'Opus 6.0', 'Opus 5.10', 'Opus 5.5']);
    const attendusOpus = {
      'Opus 6.0': '--cc-opus-0', 'Opus 5.10': '--cc-opus-1', 'Opus 5.6': '--cc-opus-2',
      'Opus 5.5': '--cc-vue-neutre', 'Opus 4.8': '--cc-vue-neutre',
    };
    for (const [nom, variable] of Object.entries(attendusOpus)) {
      assert.equal(elementModele(nom).couleur, `var(${variable})`, nom);
    }
    const ordreOpus = ['Opus 6.0', 'Opus 5.10', 'Opus 5.6', 'Opus 5.5', 'Opus 4.8', 'Sonnet 5.6'];
    assert.deepEqual([...ordreOpus].reverse().sort(comparerModeles), ordreOpus);
  } finally {
    noterModelesConnus(null);
  }
  assert.equal(elementModele('claude-haiku-4-5-20251001').version, '4.5');
  const ordre = [
    'gemini-10-carbon', 'gemini-9-carbon', 'gemini-4-hydrogen', 'gemini-4-hydrogen-tiered', 'claude-opus-5-5',
  ];
  assert.deepEqual([...ordre].reverse().sort(comparerModeles), ordre);
});

test('modèles GPT : les deux plus récents ont une couleur, les autres le gris', () => {
  const couleurs = slugs => Object.fromEntries(slugs.map(slug => [slug, elementModele(slug).couleur]));
  try {
    const slugs = ['gpt-oss-120b', 'gpt-6-mini', 'gpt-6'];
    noterModelesConnus({ modeles: ok([...slugs, 'claude-opus-5-5', null].map(modele => ({ modele }))) });
    assert.deepEqual(couleurs(slugs), {
      'gpt-6': 'var(--cc-vue-g0)', 'gpt-6-mini': 'var(--cc-vue-g1)', 'gpt-oss-120b': 'var(--cc-vue-neutre)',
    });
    // Une version plus récente décale les teintes ; « 5.10 » suit « 5.9 »
    noterModelesConnus(['gpt-5.9', 'gpt-5.10']);
    assert.deepEqual(couleurs(['gpt-5.10', 'gpt-5.9']), {
      'gpt-5.10': 'var(--cc-vue-g0)', 'gpt-5.9': 'var(--cc-vue-g1)',
    });
    // Lettre collée au numéro, date et taille
    for (const [vus, attendus] of [
      [['gpt-4', 'gpt-4.1', 'gpt-5o'], ['gpt-5o', 'gpt-4.1']],
      [['gpt-6-20260101', 'gpt-6-20260601', 'gpt-6-20261201'], ['gpt-6-20261201', 'gpt-6-20260601']],
      [['gpt-oss-20b', 'gpt-oss-70b', 'gpt-oss-120b'], ['gpt-oss-120b', 'gpt-oss-70b']],
    ]) {
      noterModelesConnus(vus);
      const colores = ['g0', 'g1'].map(t => vus.filter(m => elementModele(m).couleur === `var(--cc-vue-${t})`));
      assert.deepEqual(colores, attendus.map(m => [m]), vus.join(', '));
    }
    // La vue Claude n'a pas de GPT : rien ne reste de l'autre source
    noterModelesConnus(['Opus 5.6']);
    assert.equal(elementModele('gpt-5.9').couleur, 'var(--cc-vue-g0)');
  } finally {
    noterModelesConnus(null);
  }
  assert.equal(elementModele('gptx-1').couleur, 'var(--cc-vue-neutre)');
});

test('modèle non fourni : affiché « modèle inconnu », et filtrable comme les autres', async () => {
  const brutes = { ...lesDeux(), sessions_antigravity: ok([session({ modele: null }), session({ session: 'b' })]) };
  await avecVue(() => {
    filtrer(MODELE_INCONNU);
    assert.deepEqual(lireSessions(ctx).affichees.map(r => ctx.nomModele(r.modele)), ['modèle inconnu']);
  }, { brutes });
});

test('libellés : « sans dossier » et phrase de la période, dans les deux langues', async () => {
  assert.equal(SANS_DOSSIER, SANS_DOSSIER_EXPORT);
  const champs = { debut: 'A', fin: 'B', unJour: false, n: '30', total: 'T', avant: 'V', modele: null };
  const attendus = {
    fr: ['(sans dossier)', 'Du A au B : T, contre V les 30 jours d\'avant.', 'M, le A : T.'],
    en: ['(no folder)', 'From A to B: T, against V over the previous 30 days.', 'M, on A: T.'],
  };
  for (const [langue, [dossier, complete, courte]] of Object.entries(attendus)) {
    await avecVue(() => assert.equal(ctx.nomDossier(SANS_DOSSIER), dossier), { langue });
    const { resume } = libelles.PHRASES[langue].vue;
    const phrase = c => resume({ ...champs, ...c }).map(([texte]) => texte).join('');
    assert.equal(phrase({}), complete);
    assert.equal(phrase({ unJour: true, avant: null, modele: 'M' }), courte);
  }
});

test('mode anonyme : dossiers Antigravity masqués, même numéro qu\'en vue Claude pour un dossier commun', async () => {
  let enClaude;
  await avecPage(lesDeux(), { anonyme: true }, () => {
    enClaude = ['claude-seul', 'commun'].map(ctx.nomDossier);
  });
  assert.deepEqual(enClaude, ['Dossier 1', 'Dossier 2']);
  await avecPage(lesDeux(), { ...ANTIGRAVITY, anonyme: true }, () => {
    assert.deepEqual(['commun', 'anti-secret', SANS_DOSSIER].map(ctx.nomDossier),
      ['Dossier 2', 'Dossier 3', '(sans dossier)']);
    assert.equal(ctx.resoudreDossier(ctx.cleDossier('anti-secret')), 'anti-secret');
    assert.doesNotMatch(construireCsvSessions(ctx).contenu, /anti-secret|commun/);
  });
});

test('mode anonyme : le texte de recherche est effacé, les autres filtres restent', async () => {
  for (const sourceVoulue of ['claude', 'antigravity']) {
    await avecPage(lesDeux(), { sourceVoulue }, () => {
      etat.filtreSessions = { texte: 'anti-secret', projet: 'commun', modele: 'gemini-4-carbon' };
      choisirAnonyme(true);
      assert.deepEqual(etat.filtreSessions, { texte: '', projet: 'commun', modele: 'gemini-4-carbon' });
      // Au retour, rien n'est à cacher
      etat.filtreSessions.texte = 'carbon';
      choisirAnonyme(false);
      assert.equal(etat.filtreSessions.texte, 'carbon');
    });
  }
});

test('chiffres clés : « total partiel » suit l\'équivalent API, en dollars comme en jetons', async () => {
  for (const unite of ['usd', 'jetons']) {
    await avecVue(() => {
      globalThis.document.createElement = fauxElement;
      const lire = () => {
        const el = fauxElement();
        DESSINS_VUE.vueCles(el, ctx);
        return el.enfants.map(texteDe);
      };
      const partiels = lire().filter(bloc => bloc.includes('total partiel'));
      assert.equal(partiels.length, 1, unite);
      assert.match(partiels[0], /^ ?Équivalent API/);
      filtrer('claude-opus-5-5');
      assert.ok(!lire().some(bloc => bloc.includes('partiel')), unite);
    }, { unite });
  }
});

test('dépense du jour et évolution : grande tuile et phrase du haut, avec les données d\'Antigravity', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-13T12:00:00Z') });
  const lire = nom => {
    const el = fauxElement();
    DESSINS_VUE[nom](el, ctx);
    const accoler = n => (typeof n === 'string' ? n : n.enfants.map(accoler).join(''));
    return accoler(nom === 'vueCles' ? el.enfants[0] : el).replace(/\s/g, ' ');
  };
  await avecVue(() => {
    globalThis.document.createElement = fauxElement;
    // Le 13 : trois réponses sans prix
    assert.match(lire('vueCles'), /Aujourd'hui, journée en cours : inconnu/);
    t.mock.timers.setTime(Date.parse('2026-12-20T12:00:00Z'));
    assert.match(lire('vueCles'), /Dernier jour actif, 13 déc\. : inconnu/);
    filtrer('claude-opus-5-5');
    assert.match(lire('vueCles'), /Dernier jour actif, 10 déc\. : 0,10 \$/);
    etat.periode = '2026-12-12..2026-12-13';
    assert.doesNotMatch(lire('vueCles'), /Dernier jour actif/);
  });
  const parJour = (...lignes) => ok(lignes.map(([jour, cout, champs]) => (
    ligne({ jour, cout, modele: 'gemini-4-carbon', ...champs }))));
  const phrase = async (avant, total, champs, langue = 'fr') => {
    let lue;
    await avecVue(() => {
      globalThis.document.createElement = fauxElement;
      const modeles = parJour(['2026-12-01', 0], ['2026-12-05', avant], ['2026-12-10', total, champs]);
      etat.tables = { ...etat.tables, modeles };
      etat.periode = '2026-12-07..2026-12-10';
      lue = lire('vueResume');
    }, { langue });
    return lue;
  };
  assert.match(await phrase(61, 166), /: 166 \$, contre 61 \$ les 4 jours d'avant \(\+172 %\)\.$/);
  assert.match(await phrase(166, 61), /d'avant \(−63 %\)\.$/);
  assert.match(await phrase(61, 166, { appelsIncomplets: 1 }), /contre 61 \$ les 4 jours d'avant\.$/);
  // Coût connu en partie seulement : la ligne a un montant, mais trop bas
  assert.match(await phrase(61, 166, { appelsSansTarif: 1 }), /contre 61 \$ les 4 jours d'avant\.$/);
  // 50,6 et 51,4 s'écrivent tous deux 51 $
  assert.match(await phrase(50.6, 51.4), /: 51 \$, contre 51 \$ les 4 jours d'avant\.$/);
  assert.match(await phrase(61, 166, {}, 'en'), /: \$166, against \$61 over the previous 4 days \(\+172%\)\.$/);
  await avecVue(() => {
    globalThis.document.createElement = fauxElement;
    filtrer('claude-opus-5-5');
    assert.match(lire('vueCles'), /Last active day, Dec 10: \$0\.10/);
    t.mock.timers.setTime(Date.parse('2026-12-13T12:00:00Z'));
    assert.match(lire('vueCles'), /Today so far: \$0$/);
  }, { langue: 'en' });
});

test('phrase du haut en jetons (#191) : le mot suit le premier montant connu, dans les deux vues', async () => {
  // Jetons de la période d'avant (5 décembre) et de la période choisie (10 décembre)
  const phrase = async (avant, total, options = {}) => {
    const { langue = 'fr', periode = '2026-12-07..2026-12-10', modele, ...champs } = options;
    const jours = [['2026-12-01', 0], ['2026-12-05', avant], ['2026-12-10', total]];
    const lignes = ok(jours.map(([jour, jetons]) => ligne({ jour, jetons, modele: 'claude-opus-5-5' })));
    // L'autre source a d'autres jetons : la lire par erreur changerait la phrase
    const autres = ok(jours.map(([jour]) => ligne({ jour, jetons: 777, modele: 'claude-opus-5-5' })));
    const lues = [];
    for (const sourceVoulue of ['claude', 'antigravity']) {
      const [deClaude, dAntigravity] = sourceVoulue === 'claude' ? [lignes, autres] : [autres, lignes];
      const brutes = {
        ...lesDeux(), jours: deClaude, modeles: deClaude,
        jours_antigravity: dAntigravity, modeles_antigravity: dAntigravity,
      };
      await avecPage(brutes, { unite: 'jetons', ...champs, langue, sourceVoulue }, () => {
        globalThis.document.createElement = fauxElement;
        assert.equal(ctx.source, sourceVoulue);
        etat.periode = periode;
        if (modele) filtrer(modele);
        const el = fauxElement();
        DESSINS_VUE.vueResume(el, ctx);
        lues.push(el.enfants.map(n => (typeof n === 'string' ? n : n.enfants.join(''))).join('').replace(/\s/g, ' '));
      });
    }
    assert.equal(lues[0], lues[1], 'même phrase dans les deux vues');
    return lues[0];
  };
  assert.match(await phrase(1.5e9, 1.8e9), / : 1,8 Md jetons, contre 1,5 Md les 4 jours d'avant \(\+20 %\)\.$/);
  assert.match(
    await phrase(1.5e9, 1.8e9, { langue: 'en' }), /: 1\.8B tokens, against 1\.5B over the previous 4 days \(\+20%\)\.$/,
  );
  // 1,76 et 1,84 milliard s'écrivent tous deux 1,8 Md : pas de « +5 % » à côté
  assert.match(await phrase(1.76e9, 1.84e9), / : 1,8 Md jetons, contre 1,8 Md les 4 jours d'avant\.$/);
  // Total inconnu : la comparaison porte l'unité, sinon aucun mot ne la donnerait
  assert.match(await phrase(1.5e9, null), / : non fourni, contre 1,5 Md jetons les 4 jours d'avant\.$/);
  assert.match(await phrase(1.5e9, null, { langue: 'en' }), /: not provided, against 1\.5B tokens over/);
  assert.match(await phrase(null, null), / : non fourni\.$/);
  assert.match(await phrase(null, 1.8e9), / : 1,8 Md jetons\.$/);
  const unJour = { periode: '2026-12-10..2026-12-10' };
  assert.match(await phrase(5, 2, unJour), /^Le 10 déc\. : 2 jetons, contre 0 la veille\.$/);
  assert.match(await phrase(5, 1, unJour), / : 1 jeton, /);
  assert.match(await phrase(5, 0, unJour), / : 0 jeton, /);
  assert.match(await phrase(5, 0, { ...unJour, langue: 'en' }), /: 0 tokens, /);
  assert.match(await phrase(5, 1, { ...unJour, langue: 'en' }), /: 1 token, /);
  assert.match(await phrase(5, 9, { modele: 'claude-opus-5-5' }), /Opus 5\.5, du .* : 9 jetons, contre 5 les/);
  // En dollars, le $ suffit
  assert.doesNotMatch(await phrase(5, 9, { unite: 'usd' }), /jeton/);
});

test('sessions : infobulle cachée quand le tableau se vide sous la souris', async () => {
  const vider = {
    'aucun résultat': () => { etat.filtreSessions = { texte: 'introuvable', projet: '', modele: '' }; },
    'table illisible': () => { etat.tables = { ...etat.tables, sessions: { status: 'error', data: [] } }; },
  };
  for (const [cas, appliquer] of Object.entries(vider)) {
    await avecVue(() => {
      globalThis.document.createElement = fauxElement;
      const bulle = { hidden: false }, corps = fauxElement();
      corps.closest = () => ({ querySelector: () => bulle });
      appliquer();
      DESSINS_VUE.vueSessions(corps, ctx);
      assert.equal(bulle.hidden, true, cas);
    });
  }
});

test('sessions Claude : jetons par type au survol, rien pour un export d\'avant', async () => {
  const { reflexion: _, ...neuve } = session({ modele: 'Opus 5.5', jour: '2026-12-01', jourFin: '2026-12-01' });
  Object.assign(neuve, { entree: 1, ecritureCache: 2, lectureCache: 3, sortie: 4, jetons: 10, sousAgents: 5 });
  const { entree: _e, ecritureCache: _c, lectureCache: _l, sortie: _s, ...ancienne } = neuve;
  const survoler = () => {
    const cadre = new Noeud('section'), corps = new Noeud('tbody');
    cadre.querySelector = () => null;
    corps.closest = () => cadre;
    DESSINS_VUE.vueSessions(corps, ctx);
    corps.enfants[0].ecouteurs.pointermove?.({ clientX: 0, clientY: 0 });
    const [bulle] = cadre.enfants;
    return { ouverte: !bulle.hidden, lignes: bulle.enfants.map(e => e.textContent) };
  };
  const attendues = {
    fr: [
      'Opus 5.5', 'Contexte relu (cache) : 3', 'Entrée neuve : 1', 'Écriture du cache : 2', 'Sortie : 4',
      'Sous-agents : 5',
    ],
    en: [
      'Opus 5.5', 'Context read back (cache): 3', 'Fresh input: 1', 'Cache write: 2', 'Output: 4', 'Subagents: 5',
    ],
  };
  for (const [langue, lignes] of Object.entries(attendues)) {
    await avecPage({ ...claude(), sessions: ok([neuve]) }, { langue }, () => {
      const lu = survoler();
      assert.ok(lu.ouverte);
      assert.deepEqual(lu.lignes.map(l => l.replaceAll('\u00a0', ' ')), lignes);
    });
  }
  await avecPage({ ...claude(), sessions: ok([ancienne]) }, {}, () => assert.equal(survoler().ouverte, false));
});

test('sessions : toute session active dans la période, même finie après', async () => {
  const lignes = [['a', '08', '09'], ['b', '09', '10'], ['c', '08', '12'], ['d', '10', '10'], ['e', '07', '08']]
    .map(([id, jour, fin]) => session({ session: id, jour: `2026-12-${jour}`, jourFin: `2026-12-${fin}` }));
  const actives = (periode, dernier = '2026-12-12') => (
    sessionsDansPeriode(lignes, periode, dernier).map(r => r.session).join('')
  );
  assert.equal(actives('2026-12-09..2026-12-09'), 'abc');
  assert.equal(actives('2026-12-11..2026-12-11'), 'c');
  assert.equal(actives('tout'), 'abcde');
  assert.equal(actives('7'), 'abcde');
  assert.equal(actives('7', '2026-12-15'), 'abcd'); // depuis le 9 : e, finie le 8, est dehors
  assert.equal(actives('7', undefined), 'abcde');
  assert.equal(sessionsDansPeriode([], '7').length, 0);
  // À cheval sur le Nouvel An : active les deux années
  const cheval = [{ jour: '2025-12-31', jourFin: '2026-01-01' }];
  assert.deepEqual(['2024', '2025', '2026'].map(a => sessionsDansPeriode(cheval, a).length), [0, 1, 1]);
  // Tableau et moyenne par session suivent la même règle, dans les deux vues
  const brutes = { ...lesDeux(), sessions_antigravity: ok(lignes), sessions: ok(lignes) };
  for (const vue of [ANTIGRAVITY, {}]) {
    await avecPage(brutes, { ...vue, periode: '2026-12-10..2026-12-10' }, () => {
      const { totalFiltre } = filtrerSessions(ctx.table('sessions').data, { periode: etat.periode });
      assert.equal(totalFiltre, 3);
      if (vue === ANTIGRAVITY) assert.equal(calculerChiffresCles(ctx).sessions, 3);
    });
  }
});

test('jetons : moyennes par réponse et par session dans l\'unité affichée, réponses sans prix comprises', async () => {
  await avecVue(() => {
    const s = calculerChiffresCles(ctx);
    assert.deepEqual([s.parReponse, s.parSession], [60, 100]); // 300 jetons, 5 réponses, 3 sessions
    proche(s.parMillion, 2000); // toujours un coût
    assert.equal(calculerModeles(ctx).find(m => m.sansTarif).parReponse, 100 / 3);
    const { colonnes: jours } = calculerTendances(ctx, 'jours');
    assert.deepEqual([jours[0].total, jours.at(-1).autre], [200, null]);
  }, { unite: 'jetons', periode: '2026-12-10..2026-12-13' });
});

test('sessions : les 30 plus grosses dans l\'unité choisie, dans les deux vues ; le CSV les garde toutes', async () => {
  const lignes = ok([
    session({ session: 'longue', cout: 1, jetons: 5000 }),
    ...Array.from({ length: 31 }, (_, i) => session({ session: `s${i}`, cout: 10 + i, jetons: 100 })),
  ]);
  const brutes = { ...lesDeux(), sessions_antigravity: lignes, sessions: lignes };
  const noms = () => lireSessions(ctx).affichees.map(r => r.session);
  const csv = () => construireCsvSessions(ctx).contenu.split('\r\n').toSorted();
  for (const vue of [ANTIGRAVITY, {}]) {
    await avecPage(brutes, vue, () => {
      assert.deepEqual([noms().length, noms()[0], noms().includes('longue')], [30, 's30', false]);
      const enDollars = csv();
      choisirUnite('jetons');
      assert.deepEqual([noms().length, noms()[0], noms().at(-1)], [30, 'longue', 's2']);
      const gardees = noms().toSorted();
      etat.tri = { champ: 'cout', sens: -1 };
      assert.deepEqual([noms()[0], noms().at(-1)], ['s30', 'longue']);
      assert.deepEqual(noms().toSorted(), gardees);
      assert.deepEqual(csv(), enDollars);
      assert.equal(construireCsvSessions(ctx).nbLignes, 32);
    });
  }
});

test('sessions : tri, jauge et colonne suivent le bouton dollars / jetons, sauf un tri choisi ailleurs', async () => {
  const brutes = { ...lesDeux(), sessions_antigravity: ok([
    session({ session: 'chere', cout: 9, jetons: 100 }), session({ session: 'longue', cout: 1, jetons: 400 }),
  ]) };
  await avecVue(() => {
    globalThis.document.createElement = fauxElement;
    const ordre = () => lireSessions(ctx).affichees.map(r => r.session);
    // Colonnes qui portent une jauge : 4 = jetons, 5 = coût
    const jauges = () => {
      const corps = fauxElement();
      corps.closest = () => null;
      DESSINS_VUE.vueSessions(corps, ctx);
      return corps.enfants[0].enfants.flatMap((td, i) => (
        td.enfants.some(e => e.className === 'cc-vue-jauge') ? [i] : []
      ));
    };
    assert.deepEqual([ordre(), jauges()], [['chere', 'longue'], [5]]);
    choisirUnite('jetons');
    assert.deepEqual([ordre(), jauges()], [['longue', 'chere'], [4]]);
    choisirUnite('usd');
    assert.deepEqual(ordre(), ['chere', 'longue']);
    etat.tri = { champ: 'appels', sens: 1 };
    choisirUnite('jetons');
    assert.deepEqual(etat.tri, { champ: 'appels', sens: 1 });
    // En changeant de vue déjà en jetons, la liste est triée par jetons
    choisirSource('claude');
    assert.equal(etat.tri.champ, 'totalJetons');
    choisirUnite('usd');
    assert.equal(etat.tri.champ, 'cout');
    choisirUnite('jetons');
    choisirSource('antigravity');
    assert.equal(etat.tri.champ, 'totalJetons');
  }, { brutes });
});

test('modèles : réserve sur le prix près de la part en dollars, sur la ligne « Coût » en jetons', async () => {
  // Le mini-graphique n'est pas testé ici : chaque appel de d3 rend le même faux objet
  const trace = new Proxy({}, { get: (_, nom) => () => (nom === 'node' ? '' : trace) });
  const d3Avant = globalThis.d3;
  globalThis.d3 = { create: () => trace };
  try {
    for (const [unite, attendu] of [['usd', [true, false]], ['jetons', [false, true]]]) {
      await avecVue(() => {
        globalThis.document.createElement = fauxElement;
        const el = Object.assign(fauxElement(), { contains: () => false });
        DESSINS_VUE.vueModeles(el, ctx);
        const [tete, , , faits] = el.enfants[0].enfants;
        assert.deepEqual([tete, faits].map(x => texteDe(x).includes('prix supposé')), attendu, unite);
      }, { unite });
    }
  } finally {
    globalThis.d3 = d3Avant;
  }
});

test('chiffres clés : rien à mesurer donne « — » ; un total inconnu n\'est pas « partiel »', async () => {
  const lire = periode => {
    etat.periode = periode;
    globalThis.document.createElement = fauxElement;
    const el = fauxElement();
    DESSINS_VUE.vueCles(el, ctx);
    return el.enfants.map(texteDe).join(' | ');
  };
  await avecVue(() => {
    const vide = lire('2026-12-11..2026-12-12');
    assert.doesNotMatch(vide, /inconnu|non fourni/);
    assert.match(vide, /Coût par réponse —/);
    const sansPrix = lire('2026-12-13..2026-12-13');
    assert.match(sansPrix, /Équivalent API inconnu/);
    assert.match(sansPrix, /Coût par réponse inconnu/);
    assert.doesNotMatch(sansPrix, /partiel|par million|par session/);
  });
});

test('recherche de session : ce qui est affiché (fuseau, espaces insécables) et la date AAAA-MM-JJ', async () => {
  await avecVue(() => {
    const trouver = texte => {
      etat.filtreSessions = { texte, projet: '', modele: '' };
      return lireSessions(ctx).totalFiltre;
    };
    const affichee = ctx.dateHeureParis(new Date('2026-12-10T09:00:00Z'), true);
    assert.match(affichee, /10:00/);
    const saisies = [affichee, affichee.replace(/\s/g, ' '), '10 déc', '10:00', '2026-12-10', '09:00'];
    assert.deepEqual(saisies.map(trouver), [3, 3, 3, 3, 3, 0]);
  });
});

test('dates : « 1er » du mois en français seulement, sans toucher aux autres nombres', () => {
  assert.deepEqual(['2026-12-01', '2026-12-11', '2026-12-21'].map(j => jourCourt(j, 'fr')),
    ['1er déc.', '11 déc.', '21 déc.']);
  assert.equal(jourLong('2026-12-01', 'fr', true), 'mardi 1er décembre 2026');
  assert.equal(jourCourt('2026-12-01', 'en'), 'Dec 1');
});

test('CSV : fichiers à part, null en toutes lettres, détail des jetons, réserves dans la colonne Tarif', async () => {
  const JETONS = '10,non fourni,80,10,non fourni';
  await avecVue(() => {
    const { nomFichier, contenu, nbLignes } = construireCsvSessions(ctx);
    assert.equal(nomFichier, 'conso-tokens-sessions-antigravity.csv');
    assert.equal(nbLignes, 3);
    assert.deepEqual(contenu.split('\r\n').slice(1), [
      `c3,(sans dossier),2026-12-10 09:00,Gemini 4 Carbon,prix supposé,1,0,90,1,100,${JETONS}`,
      `a1,commun,2026-12-10 09:00,Gemini 4 Carbon,coût partiel,1,non fourni,non fourni,0.123456,100,${JETONS}`,
      `b2,anti-secret,2026-12-10 09:00,Gemini 9 Inconnu,sans tarif,3,0,90,inconnu,non fourni,${JETONS}`,
    ]);
    assert.deepEqual(construireCsvJours(ctx).contenu.split('\r\n').slice(1), [
      `2026-12-10,Claude Opus 5.5,1,0.1,100,${JETONS}`, `2026-12-10,Gemini 4 Hydrogen Tiered,1,0.3,100,${JETONS}`,
      `2026-12-13,Gemini 9 Inconnu,3,inconnu,100,${JETONS}`,
    ]);
    filtrer('gemini-4-carbon');
    etat.periode = '2026-12-10..2026-12-10';
    assert.deepEqual(construireCsvHeures(ctx).contenu.split('\r\n').slice(1),
      [`2026-12-10,9,Gemini 4 Carbon,1,0.4,100,${JETONS}`]);
  });
  await avecVue(() => {
    const { nomFichier, contenu } = construireCsvSessions(ctx);
    assert.equal(nomFichier, 'conso-tokens-antigravity-sessions.csv');
    assert.match(contenu, /a1,commun,.*,partial cost,1,not provided,not provided,/);
  }, { langue: 'en' });
  assert.deepEqual(mentionsSession({ cout: 1, partiel: false, coutSuppose: 0, appelsSansTarif: 0 }), []);
});

test('filtres : recherche et tri sur le nom affiché du modèle, valeur du filtre sur son code', () => {
  const lignes = antigravity().sessions_antigravity.data;
  const chercher = filtre => filtrerSessions(lignes, { periode: 'tout', filtre, nomModele }).correspondantes
    .map(r => r.session);
  assert.deepEqual(chercher({ texte: '4 carbon' }), ['c3', 'a1']);
  assert.deepEqual(chercher({ modele: 'gemini-9-inconnu' }), ['b2']);
});

test('page : blocs communs aux deux sources, « Propre à Claude » en bas ; teintes de chaque source', () => {
  const html = readFileSync(new URL('../../plugin/dashboard/page/index.html', import.meta.url), 'utf8');
  assert.match(html, /<h1 id="titre">conso-tokens<\/h1>/);
  const contenu = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  const communs = ['synthese', 'modeles', 'tendances', 'heures', 'repartition', 'dossiers', 'sessions', 'qualite'];
  // Enfants directs de <main> : 8 espaces. Une carte propre à une source n'est permise parmi les communes qu'en tête :
  // forfait (Claude), puis quotas (Antigravity).
  const blocs = [...contenu.matchAll(/^ {8}<(?:section|div|header)\b[^>]*>/gm)].map(m => m[0]);
  const deClaude = blocs.map(b => b.includes('data-pour="claude"'));
  const ids = blocs.map(b => /\bid="([\w-]+)"/.exec(b)?.[1]);
  assert.deepEqual(ids.filter((id, i) => id && !blocs[i].includes('data-pour=')), communs);
  assert.deepEqual(ids.slice(0, 3), [undefined, 'forfait', 'quotas']);
  assert.ok(blocs[2].includes('data-pour="antigravity"'));
  const premierPropre = ids.lastIndexOf('qualite') + 1;
  assert.ok(deClaude[1] && deClaude.slice(premierPropre).every(Boolean));
  assert.ok(ids.slice(premierPropre).includes('plafond') && ids.slice(premierPropre).includes('reconstructions'));
  // Chaque lien mène à une carte montrée dans les mêmes vues que lui
  for (const [, cible, pour] of html.matchAll(/<a href="#([\w-]+)"(?: data-pour="(\w+)")?>/g)) {
    const bloc = blocs[ids.indexOf(cible)];
    assert.ok(bloc, cible);
    if (cible !== 'plafond') assert.equal(bloc.includes('data-pour="claude"'), pour === 'claude', cible);
  }
  const css = readFileSync(new URL('../../plugin/dashboard/page/theme.css', import.meta.url), 'utf8');
  assert.match(css, /\.cc:not\(\.cc-source-antigravity\) \[data-pour="antigravity"\],\s*\.cc\.cc-source-antigravity/);
});
