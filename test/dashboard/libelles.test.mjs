// Tests du formateur (page/libelles.js), du dictionnaire (page/dico.js) et des invariants de la page autonome.
// Phrases attendues en français = celles qu'écrivait exporter.mjs avant le lot 2a, recopiées telles quelles.
// Ajouter une langue : voir README, « Ajouter une langue ». Ces tests disent ce qui manque.
// Lancer : node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { ETATS_HEBDO } from '../../plugin/dashboard/lib/controles.mjs';
import { agreger, CAUSES, FILS } from '../../plugin/dashboard/lib/agregats.mjs';
import { CYCLE_DEFAUT } from '../../plugin/dashboard/lib/semaine.mjs';
import { construireTables } from '../../plugin/dashboard/lib/tables.mjs';
import { TABLES_DEFAUT } from '../../plugin/dashboard/page/donnees.js';
import { libelles as L, PHRASES } from '../../plugin/dashboard/page/libelles.js';
import {
  LANGUES, LANGUE_PAR_DEFAUT, DICO, tr,
  multiAnnees, jourCourt, jourLong, jourSemaine, moisCourt, moisLong, dateCourteUTC, dateHeureParis,
  formaterPlageCourte, formaterPlagePhrase,
} from '../../plugin/dashboard/page/dico.js';
import {
  horsPC, libelleFois, causesPertes, forfaitLigne, suitesEtPontsPlafond, formaterPartReconstructions,
  construireAnonymatDossiers, filtrerSessions, formaterCompteSessions, neutraliserFormuleCsv, celluleCsv, encoderCsv,
  construireCsvPlafond, construireCsvPlafondFable,
} from '../../plugin/dashboard/page/graphiques-calcul.js';
import {
  dessinerTablePlafond, dessinerTablePlafondFable, dessinerPlafond, dessinerPlafondFable, dessinerPentes,
  dessinerPlafond5h, dessinerReconstructions,
} from '../../plugin/dashboard/page/graphiques.js';
import { construireCsvSessions } from '../../plugin/dashboard/page/vue-calcul.js';
import { vueClaude } from '../../plugin/dashboard/page/claude.js';
import {
  etat as etatApp, ctx as ctxApp, DESSINS_PERIODE, aErreurLot, dessinerUn, appliquerLibelles,
  appliquerLangue, choisirPeriode, chargerDonnees, brancherBoutonMaj, brancherPanneauDates,
  brancherFiltresSessions, choisirProjetSessions, reinitialiserFiltreSessions,
  choisirAnonyme, exporterCsv,
} from '../../plugin/dashboard/page/app.js';

const lirePage = nom => readFileSync(new URL(`../../plugin/dashboard/page/${nom}`, import.meta.url), 'utf8');
const html = lirePage('index.html');
const css = lirePage('theme.css');
const FICHIERS_JS = [
  'theme-init.js', 'dico.js', 'libelles.js', 'donnees.js', 'contexte.js', 'maj.js', 'reglages-page.js',
  'antigravity.js', 'claude.js',
  'modeles.js', 'vue-calcul.js', 'vue-outils.js', 'apercu.js', 'graphiques-vue.js',
  'lecture-antigravity.js',
  'graphiques-calcul.js', 'graphiques-socle.js', 'graphiques-plafonds.js',
  'graphiques-tendances.js', 'graphiques-repartition.js', 'tableaux.js',
  'graphiques.js', 'app.js',
];
const SOURCES_JS = Object.fromEntries(FICHIERS_JS.map(nom => [nom, lirePage(nom)]));
const TOUS_JS = Object.values(SOURCES_JS).join('\n');
const TOUS_JS_CODE = TOUS_JS.replace(/^\s*\/\/.*$/gm, '');
const HORS_LIBELLES = [
  html,
  ...FICHIERS_JS.filter(n => n !== 'libelles.js').map(n => SOURCES_JS[n]),
].join('\n');

// La page règle la langue (code de LANGUES) et ses formats ; le test fait pareil.
const regler = code => { L.langue = code; L.formats = LANGUES[code]; };
regler('fr');

// Ligne de plafondsHebdo telle que lib/hebdo.mjs l'écrit (valeurs par défaut de VIDE_HEBDO).
const h = champs => ({
  semaine: '2026-10-18', etat: null, pct: null, enCours: false, projete100: false,
  fourchetteMin: null, fourchetteMax: null, fourchetteIncertaine: false, resetNote: null,
  coupeePremier: null, coupeeDepuis: null, indicatifDe: null, indicatifA: null, forfait: null,
  pctFin: null, horsEstime: null, ...champs,
});
// Valeurs parfois relues en texte (« true », « null », « 42 »).
const enTexte = r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === null ? 'null' : String(v)]));

const CAS = [
  ['atteint', h({ etat: 'atteint' }), 'atteint'],
  [
    'atteint, hors PC et fourchette',
    h({ etat: 'atteint', horsEstime: 10.9, pctFin: 100, fourchetteMin: 174, fourchetteMax: 190 }),
    'atteint, dont 10,9 pts hors de ce PC ; plafond entre 174 $ et 190 $',
  ],
  ['plein', h({ etat: 'plein' }), 'atteint (relevé à 100 %)'],
  [
    'plein, hors PC',
    h({ etat: 'plein', horsEstime: 4, pctFin: 100 }),
    'atteint (relevé à 100 %, dont 4 pts hors de ce PC)',
  ],
  ['dépassée, semaine finie', h({ etat: 'depasse', pct: 80 }), 'pas atteint (projection à 80 % dépassée)'],
  ['dépassée, en cours', h({ etat: 'depasse', pct: 62, enCours: true }), 'en cours (projection à 62 % dépassée)'],
  ['projeté', h({ etat: 'projete', pct: 30 }), 'projeté (30 %)'],
  ['en cours, relevé sans plafond', h({ etat: 'enCours', pct: 8 }), 'en cours (8 %)'],
  ['en cours, sans relevé', h({ etat: 'enCours' }), 'en cours'],
  ['pas atteint, sans relevé', h({ etat: 'pasAtteint' }), 'pas atteint'],
  ['pas atteint, sans plafond', h({ etat: 'pasAtteint', pct: 40 }), 'pas atteint (fini à 40 %)'],
  [
    'pas atteint, 100 % projeté',
    h({ etat: 'pasAtteint', pct: 56, projete100: true }),
    'pas atteint (fini à 56 %, 100 % projeté)',
  ],
  [
    'fourchette incertaine, borne haute inconnue',
    h({
      etat: 'enCours', pct: 20, horsEstime: 12.5, pctFin: 20,
      fourchetteMin: 150.4, fourchetteMax: null, fourchetteIncertaine: true,
    }),
    'en cours (20 %, dont 12,5 pts hors de ce PC ; plafond incertain : entre 150 $ et ?)',
  ],
  ['reset (ancienne forme)', h({ etat: 'reset', resetNote: 'reset du mardi' }), 'reset utilisé (reset du mardi)'],
  [
    'coupée puis indicatif',
    h({
      etat: 'atteint', coupeePremier: '2026-10-20T12:00', coupeeDepuis: '2026-10-22T08:30',
      indicatifDe: 'Pro', indicatifA: 'Max 5x',
    }),
    'atteint ; coupée par un reset le 20/10 12:00 UTC (segment retenu : depuis le 22/10 08:30 UTC) ; '
      + 'plafond indicatif : mêle deux forfaits (Pro → Max 5x)',
  ],
  [
    'indicatif, forfait d\'avant inconnu',
    h({ etat: 'projete', pct: 50, indicatifDe: 'inconnu', indicatifA: 'Pro' }),
    'projeté (50 %) ; plafond indicatif : mêle deux forfaits (inconnu → Pro)',
  ],
];

// Mêmes cas en anglais, écrits en dur (la seule langue hors fr dont le texte attendu est fixé ici).
const EN = [
  'reached',
  'reached, of which 10.9 pts off this PC; cap between $174 and $190',
  'reached (100 % reading)',
  'reached (100 % reading, of which 4 pts off this PC)',
  'not reached (projection of 80 % exceeded)',
  'in progress (projection of 62 % exceeded)',
  'projected (30 %)',
  'in progress (8 %)',
  'in progress',
  'not reached',
  'not reached (ended at 40 %)',
  'not reached (ended at 56 %, 100 % projected)',
  'in progress (20 %, of which 12.5 pts off this PC; cap uncertain: between $150 and ?)',
  'reset used (reset du mardi)',
  'reached; cut by a reset on 10/20 12:00 UTC (segment kept: from 10/22 08:30 UTC); '
    + 'indicative cap: mixes two plans (Pro → Max 5x)',
  'projected (50 %); indicative cap: mixes two plans (inconnu → Pro)',
];

// Clés lues dans la page : aria-label du HTML (data-t-aria), appels tr('…') littéraux dans les modules JS.
const cles = (re, texte) => [...texte.matchAll(re)].map(m => m[1]);
const clesHtml = [...new Set(cles(/data-t-aria="([^"]+)"/g, html))];
const clesJs = [...new Set(cles(/\btr\('([^']+)'\)/g, TOUS_JS_CODE))];

// Textes fixes du HTML (#34) : suite de <span lang="…"> dans <body> (variantes dollars / jetons : cc-usd / cc-jet).
const corps = html.slice(html.indexOf('<body'));
const UN = /<span(?: class="cc-(usd|jet)")? lang="(\w+)">([^<]*)<\/span>/g;
const textesFixes = [...corps.matchAll(/>((?:<span(?: class="cc-(?:usd|jet)")? lang="\w+">[^<]*<\/span>)+)</g)]
  // Texte tel qu'affiché : un retour à la ligne dans le HTML (règle des 120 caractères) vaut une espace
  .map(m => [...m[1].matchAll(UN)].map(s => ({ variante: s[1] ?? '', code: s[2], texte: s[3].replace(/\s+/g, ' ') })));

const textesManquants = code => textesFixes.flatMap(t => [...new Set(t.map(s => s.variante))]
  .filter(v => !t.some(s => s.variante === v && s.code === code))
  .map(v => `${code} : texte fixe « ${t.find(s => s.variante === v)?.texte} »${v ? ' (' + v + ')' : ''}`));

// Ce qui manque à une langue : phrases du formateur, tables, textes fixes du HTML, aria-label et tr() (DICO).
function manquants(langues, phrases, dico) {
  const probs = [];
  const ref = Object.keys(phrases.fr);
  for (const code of Object.keys(langues)) {
    const p = phrases[code];
    if (!p) { probs.push(`${code} : aucune phrase dans PHRASES`); continue; }
    const fmt = langues[code];
    for (const f of ['nom', 'locale', 'decimal', 'sep']) {
      if (typeof fmt[f] !== 'string') probs.push(`${code} : ${f} absent de LANGUES`);
    }
    for (const f of ['monnaie', 'heureInfo', 'heureUTC', 'plagePhrase', 'ordinal']) {
      if (typeof fmt[f] !== 'function') probs.push(`${code} : ${f} absent de LANGUES`);
    }
    for (const k of ref) if (p[k] === undefined) probs.push(`${code} : phrase « ${k} »`);
    const tablesFr = ref.filter(t => phrases.fr[t] !== null && typeof phrases.fr[t] === 'object');
    for (const t of tablesFr) {
      for (const k of Object.keys(phrases.fr[t])) {
        if (p[t]?.[k] === undefined) probs.push(`${code} : ${t}.${k}`);
      }
    }
    if (code !== 'fr') {
      for (const k of clesHtml) if (dico[k]?.[code] === undefined) probs.push(`${code} : « ${k} » (DICO)`);
    }
    probs.push(...textesManquants(code));
    for (const k of clesJs) if (dico[k]?.[code] === undefined) probs.push(`${code} : tr « ${k} » (DICO)`);
  }
  return probs;
}

test('statutHebdo : même phrase qu\'avant le lot 2a, valeurs natives ou relues en texte', () => {
  regler('fr');
  for (const [nom, r, attendu] of CAS) {
    assert.equal(L.statutHebdo(r), attendu, nom);
    assert.equal(L.statutHebdo(enTexte(r)), attendu, `${nom} (texte)`);
  }
});

test('chaque état de controles.mjs a sa phrase dans la page (mêmes listes)', () => {
  regler('fr');
  assert.deepEqual([...L.ETATS], ETATS_HEBDO);
  for (const etat of ETATS_HEBDO) {
    assert.doesNotMatch(L.statutHebdo(h({ etat, pct: 10, resetNote: 'x' })), /inconnu/, etat);
  }
});

test('atteint : limite vue ou relevé à 100 %, rien d\'autre', () => {
  regler('fr');
  for (const etat of ETATS_HEBDO) {
    assert.equal(L.atteint(h({ etat })), etat === 'atteint' || etat === 'plein', etat);
  }
  assert.equal(L.atteint({ etat: 'atteint' }), true);
  assert.equal(L.atteint({ etat: 'projete', pct: 72 }), false);
});

test('plafonds5h, types, tranches (français)', () => {
  regler('fr');
  assert.equal(L.statut5h({ etat: 'atteint', pct: null }), 'atteint');
  assert.equal(L.statut5h({ etat: 'projete', pct: 72 }), 'projeté (72 %)');
  assert.deepEqual(
    ['cacheRead', 'cacheWrite', 'output', 'input'].map(L.type),
    ['Lecture du cache', 'Écriture en cache', 'Sortie (réponses + réflexion)', 'Entrée neuve'],
  );
  assert.deepEqual(
    [...L.TRANCHES].map(L.tranche),
    ['moins de 50k', '50k à 100k', '100k à 150k', '150k à 250k', 'plus de 250k'],
  );
  assert.deepEqual([...L.GROS], ['150-250k', '250k+']);
});

test('promotion (#134) : pure avec son multiplicateur, mixte indicative, rien sinon ; légendes masquées', () => {
  const pure = { etat: 'projete', pct: 40, promo: 'pure', multiplicateur: 1.5 };
  const mixte = { etat: 'projete', pct: 40, promo: 'mixte', multiplicateur: null };
  regler('fr');
  for (const statut of [L.statutHebdo, L.statutFable, L.statut5h]) {
    assert.equal(statut(pure), 'projeté (40 %) ; promo ×1,5');
    assert.equal(statut(mixte), 'projeté (40 %) ; plafond indicatif : promo partielle');
    assert.equal(statut({ etat: 'projete', pct: 40, promo: null }), 'projeté (40 %)');
  }
  assert.deepEqual([pure, mixte, {}].map(L.promo), ['promo ×1,5', 'plafond indicatif : promo partielle', '']);
  assert.deepEqual([L.promoMixte(mixte), L.promoMixte(pure)], [true, false]);
  regler('en');
  try {
    assert.equal(L.statutHebdo(pure), 'projected (40 %); promo ×1.5');
    assert.equal(L.statut5h(mixte), 'projected (40 %); indicative cap: partial promo');
  } finally {
    regler('fr');
  }
  assert.equal(html.split('<span data-promo-legende hidden>').length - 1, 4);
});

test('repli : la page neuve sur un ancien export affiche la même chose (français)', () => {
  regler('fr');
  assert.equal(L.statutHebdo({ statut: 'atteint, dont 3 pts hors de ce PC' }), 'atteint, dont 3 pts hors de ce PC');
  assert.equal(L.statut5h({ statut: 'projeté (60 %)' }), 'projeté (60 %)');
  assert.equal(L.atteint({ statut: 'atteint (relevé à 100 %)' }), true);
  assert.equal(L.atteint({ statut: 'projeté (60 %)' }), false);
  assert.equal(L.type('Lecture du cache'), 'Lecture du cache');
  assert.equal(L.codeTranche('150k à 250k'), '150-250k');
  // Regroupement de la carte des types (#15) : le code reste le code, un libellé remonte au code.
  assert.equal(L.codeType('cacheRead'), 'cacheRead');
  assert.equal(L.codeType('Lecture du cache'), 'cacheRead');
  assert.equal(L.tranche('plus de 250k'), 'plus de 250k');
});

test('anglais : mêmes cas, phrases anglaises (valeurs natives et relues en texte)', () => {
  regler('en');
  try {
    CAS.forEach(([nom, r], i) => {
      assert.equal(L.statutHebdo(r), EN[i], nom);
      assert.equal(L.statutHebdo(enTexte(r)), EN[i], `${nom} (texte)`);
    });
    assert.equal(L.statut5h({ etat: 'projete', pct: 72 }), 'projected (72 %)');
    assert.deepEqual(
      ['cacheRead', 'cacheWrite', 'output', 'input'].map(L.type),
      ['Cache read', 'Cache write', 'Output (replies + reasoning)', 'Fresh input'],
    );
    assert.deepEqual(
      [...L.TRANCHES].map(L.tranche),
      ['under 50k', '50k to 100k', '100k to 150k', '150k to 250k', 'over 250k'],
    );
    assert.equal(L.statutHebdo({ statut: 'atteint, dont 3 pts hors de ce PC' }), 'atteint, dont 3 pts hors de ce PC');
    assert.equal(L.codeTranche('150k to 250k'), '150-250k');
    assert.equal(L.codeType('Cache read'), 'cacheRead');
  } finally {
    regler('fr');
  }
});

test('toutes les langues de LANGUES : chaque état a sa phrase, types et tranches traduits', () => {
  for (const code of Object.keys(LANGUES)) {
    regler(code);
    for (const etat of ETATS_HEBDO) {
      assert.doesNotMatch(
        L.statutHebdo(h({ etat, pct: 10, resetNote: 'x', horsEstime: 2, pctFin: 50 })),
        /inconnu|unknown state/,
        `${code} ${etat}`,
      );
    }
    for (const t of ['cacheRead', 'cacheWrite', 'output', 'input']) {
      assert.notEqual(L.type(t), t, `${code} type ${t}`);
    }
    for (const t of L.TRANCHES) assert.notEqual(L.tranche(t), t, `${code} tranche ${t}`);
  }
  regler('fr');
});

test('formateur : les codes qu\'il sait écrire sont exactement ceux de LANGUES', () => {
  assert.deepEqual([...L.CODES].sort(), Object.keys(LANGUES).sort());
});

test('complétude : chaque langue de LANGUES a ses phrases, ses textes du HTML et ses tr()', () => {
  assert.deepEqual(manquants(LANGUES, PHRASES, DICO), []);
});

test('complétude : une fausse langue xx (copie, jamais dans la page) est signalée comme incomplète', () => {
  const faux = {
    ...LANGUES,
    xx: {
      locale: 'xx-XX', decimal: '.', monnaie: n => n, sep: ': ',
      heureInfo: s => s, heureUTC: (hh, m) => `${hh}:${m}`,
      plagePhrase: (a, b) => (b ? `${a} - ${b}` : a),
    },
  };
  const probs = manquants(faux, PHRASES, DICO);
  assert.ok(probs.length > 0, 'la langue incomplète doit être signalée');
  assert.ok(probs.every(p => p.startsWith('xx :')), probs.slice(0, 3).join(' | '));
  assert.ok(probs.some(p => p.includes('aucune phrase')), 'xx sans PHRASES');
  const variantes = textesFixes.reduce((n, t) => n + new Set(t.map(s => s.variante)).size, 0);
  const sansXx = textesManquants('xx');
  assert.equal(sansXx.length, variantes);
  const attendus = [
    'xx : texte fixe « Plafond hebdo Fable »',
    'xx : texte fixe « Équivalent API en dollars » (usd)',
    'xx : texte fixe « Jetons consommés » (jet)',
  ];
  for (const m of attendus) assert.ok(sansXx.includes(m), m);
});

test('complétude : une sous-clé manquante d\'une table de PHRASES (ex. causes.pause) est signalée', () => {
  const sansPause = { ...PHRASES.en, causes: { ...PHRASES.en.causes } };
  delete sansPause.causes.pause;
  const probs = manquants({ en: LANGUES.en }, { fr: PHRASES.fr, en: sansPause }, DICO);
  assert.ok(probs.includes('en : causes.pause'), probs.slice(0, 3).join(' | '));
});

test('complétude : une fonction manquante de LANGUES (ex. ordinal) est signalée', () => {
  const sansOrdinal = { ...LANGUES.en };
  delete sansOrdinal.ordinal;
  const probs = manquants({ en: sansOrdinal }, { fr: PHRASES.fr, en: PHRASES.en }, DICO);
  assert.ok(probs.includes('en : ordinal absent de LANGUES'), probs.slice(0, 3).join(' | '));
});

test('documentation : l\'exemple LANGUES des deux README contient chaque clé requise', () => {
  const attendues = Object.keys(LANGUES.en);
  const readmes = [
    ['plugin/dashboard/README.md', '../../plugin/dashboard/README.md'],
    ['docs/dashboard/README.fr.md', '../../docs/dashboard/README.fr.md'],
  ];
  for (const [nom, chemin] of readmes) {
    const texte = readFileSync(new URL(chemin, import.meta.url), 'utf8');
    const bloc = texte.match(/```js\r?\n\s*zh:\s*\{([\s\S]*?)\r?\n\s*\}\r?\n\s*```/)?.[1];
    assert.ok(bloc, `${nom} : exemple zh de LANGUES introuvable`);
    for (const cle of attendues) {
      assert.match(
        bloc,
        new RegExp(`(?:^|[,\\s])${cle}\\s*:`),
        `${nom} : clé « ${cle} » absente de l'exemple LANGUES`,
      );
    }
  }
});

test('défaut : la langue de repli est une langue de LANGUES', () => {
  assert.ok(Object.hasOwn(LANGUES, LANGUE_PAR_DEFAUT));
});

test('page : aucune langue en dur hors des tables (LANGUES, PHRASES, DICO) ; seulement fr et en', () => {
  const dicoSansTables = SOURCES_JS['dico.js']
    .replace(/export const LANGUES = \{[\s\S]*?\n\};/, '')
    .replace(/export const DICO = \{[\s\S]*?\n\};/, '');
  const libSansTables = SOURCES_JS['libelles.js'].replace(/export const PHRASES = \{[\s\S]*?\n\};/, '');
  const sansTables = [
    html,
    dicoSansTables,
    libSansTables,
    ...FICHIERS_JS.filter(n => n !== 'dico.js' && n !== 'libelles.js').map(n => SOURCES_JS[n]),
  ].join('\n');
  assert.doesNotMatch(sansTables, /=== 'en'|=== 'fr'|'en-US'|'fr-FR'|\? 'en'|\? 'fr'/);
  assert.doesNotMatch(sansTables, /data-langue="(fr|en)"/, 'boutons de langue en dur');
  assert.deepEqual(Object.keys(LANGUES).sort(), ['en', 'fr']);
});

test('page : plus aucune lecture directe de statut, type ou tranche hors du formateur', () => {
  const lectures = [...HORS_LIBELLES.matchAll(/(?<!libelles\.\w+\()\b\w+\.(statut|type|tranche)\b/g)]
    .map(m => m[0])
    // libelles.type / libelles.tranche : le formateur ; x.type : Intl.DateTimeFormat.formatToParts, hors export.
    .filter(s => !s.startsWith('libelles.') && s !== 'x.type');
  assert.deepEqual(lectures, []);
  const anciens = [
    'moins de 50k', '150k à 250k', 'plus de 250k', 'Lecture du cache', "startsWith('atteint')", 'data-field="statut"',
  ];
  for (const lib of anciens) assert.ok(!HORS_LIBELLES.includes(lib), lib);
});

test('dictionnaire : aria-label du HTML sans fr, chaque langue hors fr présente, tr() avec fr et en', () => {
  for (const k of clesHtml) assert.equal(DICO[k]?.fr, undefined, `${k} : une entrée du HTML n'a pas de fr`);
  for (const k of clesHtml) {
    assert.ok(DICO[k], `${k} : pas d'entrée`);
    for (const code of Object.keys(LANGUES)) {
      if (code !== 'fr') assert.ok(DICO[k][code] !== undefined, `${k} : pas de ${code}`);
    }
  }
  for (const k of clesJs) {
    assert.ok(DICO[k]?.fr !== undefined && DICO[k]?.en !== undefined, `tr('${k}') : fr et en requis`);
  }
  // tr() ne reçoit que des clés écrites en dur (on ignore la déclaration « export const tr = ( » dans dico.js).
  const appelsNonLitteraux = [...TOUS_JS_CODE.matchAll(/(?<!const )\btr\(([^')][^)]*)\)/g)];
  assert.equal(appelsNonLitteraux.length, 0, 'tr() avec une clé non littérale');
});

test('dictionnaire : aucune clé morte (chaque entrée est utilisée)', () => {
  const usees = new Set([...clesHtml, ...clesJs]);
  assert.deepEqual(Object.keys(DICO).filter(k => !usees.has(k)), [], 'entrées mortes');
});

test('anglais : aucune lettre accentuée française ni guillemets français', () => {
  for (const [k, v] of Object.entries(DICO)) {
    if (v.en === undefined) continue;
    assert.doesNotMatch(v.en, /[éèàùçêôî«»]/, k);
  }
  for (const [k, v] of Object.entries(PHRASES.en.types)) assert.doesNotMatch(v, /[éèàùçêôî«»]/, k);
  for (const t of textesFixes) {
    for (const s of t) if (s.code === 'en') assert.doesNotMatch(s.texte, /[éèàùçêôî«»]/, s.texte);
  }
});

test('textes fixes (#34) : chaque texte a chaque langue une fois par variante, et theme.css cache les autres', () => {
  assert.ok(textesFixes.length > 100, `${textesFixes.length} textes fixes trouvés`);
  const codes = Object.keys(LANGUES).sort();
  for (const t of textesFixes) {
    const variantes = [...new Set(t.map(s => s.variante))].sort();
    assert.ok(['', 'jet,usd'].includes(variantes.join()), `variantes ${variantes} : ${t[0].texte}`);
    for (const v of variantes) {
      assert.deepEqual(t.filter(s => s.variante === v).map(s => s.code).sort(), codes, t[0].texte);
    }
    for (const s of t) assert.notEqual(s.texte.trim(), '', `texte vide (${s.code}) à côté de « ${t[0].texte} »`);
  }
  for (const code of codes) {
    assert.ok(css.includes(`.cc:not(.cc-lang-${code}) [lang="${code}"]`), `CSS : ${code} jamais caché`);
  }
  assert.ok(css.includes('.cc:not(.cc-jetons) .cc-jet, .cc.cc-jetons .cc-usd { display: none; }'), 'CSS des variantes');
  assert.doesNotMatch(corps, / data-t="| data-jet="|data-draw="t"/, 'ancienne forme (data-t, data-jet, dessin « t »)');
  // Aucun lang= ailleurs dans <body> que sur ces spans : la règle CSS cacherait l'élément entier.
  assert.equal((corps.match(/ lang="/g) ?? []).length, textesFixes.flat().length, 'lang= hors des textes fixes');
});

test('CSP stricte : page/index.html sans script/style inline, sans on*=, sans style=, sans balise du serveur', () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 2, 'au moins un script externe attendu');
  for (const [, attrs, contenu] of scripts) {
    assert.match(attrs, /\bsrc="/i, `script sans src= : <script${attrs}>`);
    assert.equal(contenu.trim(), '', `script inline interdit : <script${attrs}>`);
  }
  assert.doesNotMatch(html, /<style\b/i, 'balise <style> inline interdite');
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'attribut on*= interdit');
  assert.doesNotMatch(html, /\sstyle\s*=/i, 'attribut style= interdit');
  assert.doesNotMatch(html, /conso-local-api|conso-version/i, 'balises du serveur : jamais sur disque');
});

// Montant FR du plafond : milliers groupés (espace fine insécable U+202F), montant < 1000 inchangé.
test('monnaie FR : 1000 $ groupé ; 174 $ inchangé', () => {
  assert.equal(LANGUES.fr.monnaie(1000), '1 000 $');
  assert.equal(LANGUES.fr.monnaie(12345), '12 345 $');
  assert.equal(LANGUES.fr.monnaie(174), '174 $');
});

// Infobulle du graphe par semaine : le jour se calcule depuis le début de la semaine (cycle variable).
test('jour de semaine : dimanche et mardi, en fr et en', () => {
  assert.equal(jourSemaine('2026-11-15', 'fr'), 'dim. 15 nov.');
  assert.equal(jourSemaine('2026-11-17', 'fr'), 'mar. 17 nov.');
  assert.equal(jourSemaine('2026-11-15', 'en'), 'Sun, Nov 15');
});

test('infobulle semaine : « Semaine du » / « Week of » (le jour vient du cycle, pas du texte)', () => {
  assert.equal(DICO['tip.semaine'].fr, 'Semaine du');
  assert.equal(DICO['tip.semaine'].en, 'Week of');
});

// #32 : horsEstime / pctFin relus en texte (« null ») ne doivent plus donner « ≈ null pts sur null % ».
test('vide : null, « », « null » ; 0 et « 0 » ne sont pas vides', () => {
  for (const v of [null, undefined, '', 'null']) assert.equal(L.vide(v), true, String(v));
  for (const v of [0, '0', 4, '10.9']) assert.equal(L.vide(v), false, String(v));
});

test('horsPC (#32) : vide en texte ou en null → rien ; sinon « ≈ N pts sur P % »', () => {
  const ctxDec = { dec: s => String(s).replace('.', LANGUES[L.langue].decimal) };
  regler('fr');
  assert.equal(horsPC(enTexte(h({})), ctxDec), '');
  assert.equal(horsPC(h({}), ctxDec), '');
  assert.equal(horsPC(enTexte(h({ horsEstime: 10.9, pctFin: 100 })), ctxDec), '≈ 10,9 pts sur 100 %');
  assert.equal(horsPC(h({ horsEstime: 4, pctFin: 98 }), ctxDec), '≈ 4 pts sur 98 %');
  assert.equal(horsPC(enTexte(h({ horsEstime: 4 })), ctxDec), '');
  assert.equal(horsPC({ ...h({ pctFin: 100 }), horsEstime: 'null' }, ctxDec), '');
  assert.equal(horsPC({ ...h({ horsEstime: 4 }), pctFin: '' }, ctxDec), '');
  regler('en');
  try {
    assert.equal(horsPC(h({ horsEstime: 10.9, pctFin: 100 }), ctxDec), '≈ 10.9 pts of 100 %');
  } finally {
    regler('fr');
  }
  assert.ok(!TOUS_JS.includes('r.horsEstime == null'), 'plus de test « == null » sur horsEstime dans la page');
});

test('reconstructions : chaque cause de lib/agregats.mjs a son libellé dans chaque langue', () => {
  assert.deepEqual([...L.CAUSES], CAUSES);
  assert.deepEqual([...L.FILS], FILS);
  for (const code of Object.keys(LANGUES)) {
    regler(code);
    for (const c of CAUSES) assert.notEqual(L.cause(c), c, `${code} cause ${c}`);
    for (const f of FILS) assert.notEqual(L.fil(f), f, `${code} fil ${f}`);
  }
  regler('fr');
  assert.equal(L.cause('compactage'), 'après un compactage (résumé écrit)');
  assert.equal(L.cause('outils'), 'consignes ou outils changés');
  // Pertes affichées sans le compactage, compté à part (24/11).
  assert.equal(causesPertes().includes('compactage'), false);
  const rec = [
    { jour: '2026-11-20', fil: 'principal', cause: 'total', cout: 10, jetons: 1000, nombre: 3 },
    { jour: '2026-11-20', fil: 'principal', cause: 'pause', cout: 3, jetons: 300, nombre: 1 },
    { jour: '2026-11-20', fil: 'principal', cause: 'compactage', cout: 2, jetons: 200, nombre: 1 },
  ];
  const ctxRec = {
    langue: 'fr', periode: 'tout', dernierJour: () => '2026-11-20', champ: () => 'cout',
    fmt: v => `${v} $`, pct: v => `${Math.round(v * 100)} %`,
    table: () => ({ status: 'ok', data: rec }),
  };
  assert.equal(
    formaterPartReconstructions(ctxRec),
    'conversation principale : 3 $ perdus (30 % de l’écriture en cache) '
      + '+ 2 $ de compactages (inévitables) · sous-agents : —',
  );
  assert.deepEqual([DICO['rec.perdus'].fr, DICO['rec.compact'].en], ['perdus', 'of compactions (unavoidable)']);

  // En jetons, le montant n'a pas de signe comme le $ : le mot est écrit et accordé
  const enJetons = (langue, perdu, compact) => {
    regler(langue);
    const ligne = (cause, jetons) => ({ jour: '2026-11-20', fil: 'principal', cause, cout: 1, jetons, nombre: 1 });
    const data = [ligne('total', 1000), ligne('pause', perdu), ligne('compactage', compact)];
    const texte = formaterPartReconstructions({
      ...ctxRec, langue, champ: () => 'jetons', fmt: String, table: () => ({ status: 'ok', data }),
    });
    regler('fr');
    return texte.split(' · ')[0];
  };
  assert.equal(enJetons('fr', 0, 0), 'conversation principale : 0 jeton perdu (0 % de l’écriture en cache)');
  assert.match(enJetons('fr', 1, 1), / : 1 jeton perdu .* \+ 1 jeton de compactages \(inévitables\)$/);
  assert.match(enJetons('fr', 300, 200), / : 300 jetons perdus .* \+ 200 jetons de compactages \(inévitables\)$/);
  assert.match(enJetons('en', 0, 0), /: 0 tokens lost \(0 % of cache writes\)$/);
  assert.match(enJetons('en', 1, 1), /: 1 token lost .* \+ 1 token of compactions \(unavoidable\)$/);
  assert.match(enJetons('en', 300, 200), /: 300 tokens lost .* \+ 200 tokens of compactions \(unavoidable\)$/);
});

test('unité (#191) : rien dans le bandeau fixe, et des textes vrais en dollars comme en jetons', () => {
  const plat = html.replace(/\s+/g, ' ');
  // Texte affiché dans une langue et une unité, entre deux repères du HTML
  const lire = (debut, fin, langue, variante) => {
    const i = plat.indexOf(debut);
    assert.ok(i >= 0, debut);
    const spans = [...plat.slice(i, plat.indexOf(fin, i)).matchAll(UN)];
    return spans.filter(s => s[2] === langue && (!s[1] || s[1] === variante)).map(s => s[3]).join('');
  };
  // Le bandeau reste à l'écran : un texte propre à une unité le ferait changer de hauteur
  const [, bandeau] = plat.match(/<div class="cc-topbar-resume">(.*?)<div class="cc-topbar-ctrl">/);
  assert.match(bandeau, /data-draw="vueResume"/);
  assert.doesNotMatch(bandeau, /cc-jet|cc-usd/);

  const cas = [
    ['id="plafond5h"', '</p>', {
      fr: [/Coût cumulé .* ou projeté depuis/, /Jetons de sortie cumulés .* projetés depuis .* garde les dollars\.$/],
      en: [/Cost accumulated/, /Output tokens accumulated .* keeps dollars\.$/],
    }],
    ['<span class="cc-usd" lang="fr">Projection', '</dd>', {
      fr: [/^Projection : coût ÷ %/, /^Projection : jetons de sortie ÷ %/],
      en: [/^Projection: cost ÷ %/, /^Projection: output tokens ÷ %/],
    }],
  ];
  for (const [debut, fin, attendus] of cas) {
    for (const [langue, [usd, jet]] of Object.entries(attendus)) {
      assert.match(lire(debut, fin, langue, 'usd'), usd);
      assert.doesNotMatch(lire(debut, fin, langue, 'usd'), /[Jj]etons|tokens/);
      assert.match(lire(debut, fin, langue, 'jet'), jet);
      assert.doesNotMatch(lire(debut, fin, langue, 'jet'), /[Cc]oût|[Cc]ost/);
    }
  }
  // Le tableau Fable n'a le consommé qu'en dollars
  const fable = plat.slice(plat.indexOf('id="plafondFable"')).match(/<p class="cc-muted">(.*?)<\/p>/)[1];
  const [, enJetons, commun] = fable.match(/^<span class="cc-jet">(.*?<\/span>) ?<\/span>(.*)$/);
  assert.match(enJetons, /dans le tableau, le consommé reste en dollars\. .*in the table, usage stays in dollars\. /);
  assert.match(commun, /Barre : consommé Fable sur ce PC .*Bar: Fable usage on this PC /);
  assert.doesNotMatch(plat, /garde les deux unités|keeps both units/);
});

test('reconstructions : « 1 time » au singulier en anglais, « fois » invariable en français', () => {
  assert.deepEqual(
    [DICO['rec.fois1'].en, DICO['rec.fois'].en, DICO['rec.fois1'].fr, DICO['rec.fois'].fr],
    ['time', 'times', 'fois', 'fois'],
  );
  regler('fr');
  assert.deepEqual([libelleFois(0), libelleFois(1), libelleFois(2)], ['fois', 'fois', 'fois']);
  regler('en');
  try {
    assert.deepEqual([libelleFois(0), libelleFois(1), libelleFois(2)], ['times', 'time', 'times']);
  } finally {
    regler('fr');
  }
});

test('page (#102) : FICHIERS_JS couvre tous les page/*.js et TABLES_DEFAUT correspond à lib/tables.mjs', () => {
  const surDisque = readdirSync(new URL('../../plugin/dashboard/page', import.meta.url))
    .filter(f => f.endsWith('.js'))
    .sort();
  assert.deepEqual([...FICHIERS_JS].sort(), surDisque);

  const donneesMin = agreger({
    appels: [], limites: [], releves: [], tarifs: {}, paliers: {},
    cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis: [],
  });
  const { tables } = construireTables(donneesMin, {
    cycle: CYCLE_DEFAUT, resets: {}, resetsPrecis: [], forfaits: [], trous: [],
    maintenant: Date.parse('2026-11-18T12:00:00Z'),
  });
  const clesReelles = Object.keys(tables).sort();
  assert.equal(TABLES_DEFAUT.length, clesReelles.length);
  assert.deepEqual([...TABLES_DEFAUT].sort(), clesReelles);
});

test('plafond (#102) : forfaitLigne et suitesEtPontsPlafond sans recalcul côté page', () => {
  assert.ok(!TOUS_JS_CODE.includes('forfaitDe'), 'plus de doublon forfaitDe côté page');
  assert.equal(forfaitLigne({ forfait: 'Max 5x' }), 'Max 5x');
  assert.equal(forfaitLigne({ forfait: null }), '');
  assert.equal(forfaitLigne({ forfait: 'null' }), '');
  const { suites, ponts } = suitesEtPontsPlafond([
    { semaine: '2026-11-01', forfait: 'Pro', plafond: 100, changement: false },
    { semaine: '2026-11-08', forfait: 'pro', plafond: 110, changement: false },
    { semaine: '2026-11-15', forfait: 'Max 5x', plafond: 180, changement: true },
    { semaine: '2026-11-22', forfait: 'Max 5x', plafond: 240, changement: false },
  ]);
  assert.deepEqual(suites.map(s => s.points.map(p => p.semaine)), [
    ['2026-11-01', '2026-11-08'],
    ['2026-11-22'],
  ]);
  assert.deepEqual(ponts.map(([a, b]) => [a.semaine, b.semaine]), [
    ['2026-11-08', '2026-11-15'],
    ['2026-11-15', '2026-11-22'],
  ]);
});

test('tr() : repli sur le français par défaut et sélection explicite', () => {
  regler('fr');
  assert.equal(tr('tip.total'), 'Total');
  assert.equal(tr('tip.semaine', 'en'), 'Week of');
});

test('Fable (#6) : statutFable bilingue, estResetFable et masquage par défaut sur la page', () => {
  assert.equal(L.estResetFable({ type: 'fable' }), true);
  assert.equal(L.estResetFable({ type: 'hebdo' }), false);
  assert.equal(L.estResetFable(null), false);
  assert.deepEqual([L.estResetComplet({ type: 'all' }), L.estResetComplet({ type: 'fable' })], [true, false]);

  const coupee = h({
    etat: 'projete', pct: 40, coupeePremier: '2026-11-17T12:00', coupeeDepuis: '2026-11-17T12:00',
  });
  regler('fr');
  assert.equal(
    L.statutFable(coupee),
    'projeté (40 %) ; coupée par un reset le 17/11 12:00 UTC (segment retenu : depuis le 17/11 12:00 UTC)',
  );
  regler('en');
  try {
    assert.equal(
      L.statutFable(coupee),
      'projected (40 %); cut by a reset on 11/17 12:00 UTC (segment kept: from 11/17 12:00 UTC)',
    );
  } finally {
    regler('fr');
  }

  // La carte Fable et la légende de reset Fable démarrent masquées sur disque (aucun bruit sans données Fable)
  assert.match(html, /<section class="cc-card" id="plafondFable" hidden data-pour="claude">/);
  assert.match(html, /<span class="cc-reset-fable" hidden>/);
  assert.match(html, /<span class="cc-reset-complet" hidden>/);
  assert.deepEqual(
    [DICO['reset.fable.decl'].fr, DICO['reset.fable.decl'].en],
    ['reset Fable déclaré', 'declared Fable reset'],
  );
});

test('période globale unique en barre haute et bascule Jours | Semaines | Mois (#68)', () => {
  // Un seul groupe [data-periode], dans .cc-topbar-ctrl, défaut sur 90 j ; plus aucun doublon dans les cartes
  const boutonsPeriode = [...corps.matchAll(/data-periode="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(boutonsPeriode, ['7', '30', '90', '365', 'tout']);
  assert.match(corps, /data-periode="90" aria-pressed="true"/);
  assert.match(corps, /<select class="cc-select" data-periode-annee\b[^>]*\bhidden>/);

  const zoneTopbar = corps.slice(corps.indexOf('<div class="cc-topbar-ctrl">'), corps.indexOf('</header>'));
  assert.equal([...zoneTopbar.matchAll(/data-periode="/g)].length, 5);
  assert.ok(zoneTopbar.includes('data-periode-annee'));

  const zoneContenu = corps.slice(corps.indexOf('<main class="cc-contenu">'));
  assert.doesNotMatch(zoneContenu, /data-periode="/);

  // Bascule Jours | Semaines | Mois dans #tendances (défaut semaines) et dans #heures (défaut jours)
  const boutonsGrain = [...corps.matchAll(/data-grain="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(boutonsGrain, ['jours', 'semaines', 'mois']);
  assert.match(corps, /data-grain="semaines"\s+aria-pressed="true"/);
  assert.ok(SOURCES_JS['app.js'].includes("'cc-grain'"));
  const boutonsGrainHeures = [...corps.matchAll(/data-grain-heures="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(boutonsGrainHeures, ['jours', 'semaines', 'mois']);
  assert.match(corps, /data-grain-heures="jours"\s+aria-pressed="true"/);
  assert.ok(SOURCES_JS['app.js'].includes("'cc-grain-heures'"));
});

test('axes X et infobulles multi-années (#68) : année ajoutée automatiquement dès 2 années calendaires', () => {
  assert.equal(multiAnnees(['2026-01-01', '2026-12-31']), false);
  assert.equal(multiAnnees(['2026-11']), false);
  assert.equal(multiAnnees(['2025-12-31', '2026-01-01']), true);
  assert.equal(multiAnnees(['2025-11', '2026-02', '2027-01']), true);

  assert.equal(jourCourt('2026-11-15', 'fr', false), '15 nov.');
  assert.equal(jourCourt('2026-11-15', 'fr', true), '15 nov. 2026');
  assert.equal(jourCourt('2026-11-15', 'en', false), 'Nov 15');
  assert.equal(jourCourt('2026-11-15', 'en', true), 'Nov 15, 2026');

  assert.doesNotMatch(jourLong('2026-11-15', 'fr', false), /2026/);
  assert.match(jourLong('2026-11-15', 'fr', true), /15 novembre 2026/);
  assert.match(jourLong('2026-11-15', 'en', true), /November 15, 2026/);

  assert.equal(jourSemaine('2026-11-15', 'fr', true), 'dim. 15 nov. 2026');
  assert.equal(jourSemaine('2026-11-15', 'en', true), 'Sun, Nov 15, 2026');

  assert.equal(moisCourt('2026-11', 'fr', false), 'nov.');
  assert.equal(moisCourt('2026-11', 'fr', true), 'nov. 2026');
  assert.equal(moisCourt('2026-11', 'en', false), 'Nov');
  assert.equal(moisCourt('2026-11', 'en', true), 'Nov 2026');
  assert.equal(moisLong('2026-11', 'fr'), 'Novembre 2026');
  assert.equal(moisLong('2026-11', 'en'), 'November 2026');

  const instant = new Date('2026-11-15T13:30:00Z');
  assert.doesNotMatch(dateCourteUTC(instant, 'fr', false), /2026/);
  assert.equal(dateCourteUTC(instant, 'fr', true), '15 nov. 2026');
  assert.equal(dateCourteUTC(instant, 'en', true), 'Nov 15, 2026');
  assert.doesNotMatch(dateHeureParis(instant, 'en', false), /2026/);
  assert.match(dateHeureParis(instant, 'fr', true), /2026/);
  assert.match(dateHeureParis(instant, 'en', true), /2026/);
});

test('dessinerTablePlafondFable (#6 + #68) : suit le filtre de période global comme #plafond', () => {
  const creerNoeud = tag => ({
    tag, className: '', textContent: '', dataset: {}, enfants: [],
    replaceChildren(...n) { this.enfants = [...n]; },
    append(...n) { this.enfants.push(...n); },
  });
  const docAvant = globalThis.document;
  globalThis.document = { createElement: creerNoeud };
  try {
    // Deux fenêtres Fable : une fin 2025, une à la fin des données (dernier jour de Paris : 20/11/2026)
    const fenetres = [
      { semaine: '2025-12-28', debutFenetre: '2025-12-28T10:00', statut: '', consomme: 4, plafond: null, sortie: null },
      { semaine: '2026-11-15', debutFenetre: '2026-11-15T10:00', statut: '', consomme: 6, plafond: 30, sortie: 9000 },
    ];
    const semainesAffichees = periode => {
      const corps = creerNoeud('tbody');
      dessinerTablePlafondFable(corps, {
        periode,
        dernierJour: () => '2026-11-20',
        table: () => ({ status: 'ok', data: fenetres }),
        usd: v => `${v} $`,
        compact: v => String(v),
      });
      return corps.enfants.map(ligne => ligne.dataset.key);
    };
    assert.deepEqual(semainesAffichees('7'), ['2026-11-15T10:00']);
    assert.deepEqual(semainesAffichees('2025'), ['2025-12-28T10:00']);
    assert.deepEqual(semainesAffichees('tout'), ['2025-12-28T10:00', '2026-11-15T10:00']);
  } finally {
    globalThis.document = docAvant;
  }
});

test('graphiques : dash-skeleton retiré dès status === "ok", même sur une période filtrée vide', () => {
  const creerZone = () => {
    const classes = new Set(['cc-chart', 'dash-skeleton']);
    return {
      enfants: [],
      replaceChildren(...n) { this.enfants = [...n]; },
      classList: {
        remove: c => classes.delete(c),
        contains: c => classes.has(c),
      },
    };
  };
  const carteFable = { hidden: true };
  const legende = { hidden: false };
  const docAvant = globalThis.document;
  globalThis.document = {
    getElementById: id => (id === 'plafondFable' ? carteFable : null),
    querySelectorAll: () => [legende],
  };
  try {
    // Tant que la table charge, le squelette reste en place
    const fonctions = [
      dessinerPlafond, dessinerPlafondFable, dessinerPentes, dessinerPlafond5h, dessinerReconstructions,
    ];
    for (const fn of fonctions) {
      const enChargement = creerZone();
      fn(enChargement, {
        periode: '7', dernierJour: () => '2026-11-20',
        table: () => ({ status: 'loading', data: [] }),
      });
      assert.equal(enChargement.classList.contains('dash-skeleton'), true, `${fn.name} (loading)`);
    }

    // Tables chargées avec des lignes anciennes (hors fenêtre « 7 j » ancrée au 2026-11-20)
    const tablesAnciennes = {
      plafondsHebdo: [{ semaine: '2025-12-28', consomme: 10, plafond: 50, sortie: 1000 }],
      plafondsFable: [{ semaine: '2025-12-28', debutFenetre: '2025-12-28T10:00', consomme: 4, plafond: 30 }],
      jours: [{ jour: '2025-12-28', cout: 5, jetons: 500, appels: 2 }],
      semaines: [{ debut: '2025-12-28', cout: 5, jetons: 500, appels: 2, opus55: 5, jopus55: 500 }],
      pentes: [{ debut: '2025-12-28T10:00', fin: '2025-12-28T18:00', plafond: 100, ecart: 10, heures: 8 }],
      plafonds5h: [{ moment: '2025-12-28T12:00', plafond: 20, sortie: 5000, etat: 'projete', pct: 50 }],
      contexte: [{ jour: '2025-12-28', tranche: '0-50k', appels: 4 }],
      projets: [{ jour: '2025-12-28', projet: 'conso-tokens', cout: 5, jetons: 500 }],
      modeles: [{ jour: '2025-12-28', modele: 'Opus 5.5', cout: 5, jetons: 500 }],
      reconstructions: [{ jour: '2025-12-28', fil: 'principal', cause: 'total', cout: 1, jetons: 100, nombre: 1 }],
    };
    const ctxVide = {
      periode: '7',
      dernierJour: () => '2026-11-20',
      enJetons: () => false,
      champ: () => 'cout',
      table: nom => ({ status: 'ok', data: tablesAnciennes[nom] ?? [] }),
    };
    for (const fn of fonctions) {
      const zone = creerZone();
      fn(zone, ctxVide);
      assert.equal(zone.classList.contains('dash-skeleton'), false, fn.name);
    }
    assert.equal(carteFable.hidden, false);
    assert.equal(legende.hidden, true);

    // Table Fable vide mais chargée : carte masquée et squelette retiré
    const zoneSansFable = creerZone();
    dessinerPlafondFable(zoneSansFable, { ...ctxVide, table: () => ({ status: 'ok', data: [] }) });
    assert.equal(zoneSansFable.classList.contains('dash-skeleton'), false);
    assert.equal(carteFable.hidden, true);
  } finally {
    globalThis.document = docAvant;
  }
});

test('fuseau dynamique (#98) : dateHeureParis paramétré et 2 repères data-fuseau dans index.html', () => {
  const instant = new Date('2026-01-01T03:30:00Z');
  assert.match(dateHeureParis(instant, 'fr', true, 'Europe/Paris'), /2026/);
  assert.match(dateHeureParis(instant, 'fr', true, 'America/New_York'), /2025/);
  assert.match(dateHeureParis(instant, 'en', true, 'America/New_York'), /Dec 31, 2025/);

  // 2 repères <span data-fuseau>Europe/Paris</span>, aucune mention statique résiduelle de Paris
  const reperes = [...html.matchAll(/<span\s+data-fuseau>Europe\/Paris<\/span>/g)];
  assert.equal(reperes.length, 2);
  assert.doesNotMatch(html, /heure de Paris|Paris time|Paris calendar|Paris daylight/);
  assert.equal(DICO.paris, undefined);
  assert.equal(DICO['prochain.heure'], undefined);
});

test('CSS et HTML (#101) : #plafondFable, bannière bilingue et clés etat.erreur / etat.absent', () => {
  // Une seule règle scroll-margin-top dynamique (--sticky-h) pour toutes les ancres de la page
  assert.match(css, /\.cc-contenu \[id\] \{ scroll-margin-top: calc\(var\(--sticky-h\) \+ 12px\); \}/);
  const debutMedia = css.indexOf('@media (max-width: 960px)');
  assert.ok(debutMedia >= 0, 'règle @media (max-width: 960px) introuvable');
  const blocMedia = css.slice(debutMedia, css.indexOf('@media (max-width: 520px)', debutMedia));
  assert.doesNotMatch(blocMedia, /scroll-margin-top:\s*150px;/);
  assert.match(css, /\.cc-erreur-lot\s*\{/);
  assert.match(css, /\[data-absent\]\[data-erreur="1"\]::before/);

  // Bannière d'erreur en tête de .cc-contenu, masquée par défaut, avec bouton Réessayer bilingue
  const contenu = corps.slice(corps.indexOf('<main class="cc-contenu">'));
  assert.match(contenu, /<div class="cc-erreur-lot" role="alert" data-erreur-lot hidden>/);
  assert.match(contenu, /<span lang="fr">Impossible de charger les données exportées\.<\/span>/);
  assert.match(contenu, /<span lang="en">Unable to load exported\s+data\.<\/span>/);
  assert.match(contenu, /data-reessayer><span lang="fr">Réessayer<\/span><span lang="en">Retry<\/span><\/button>/);

  assert.deepEqual(DICO['etat.erreur'], {
    fr: 'Impossible de charger les données',
    en: 'Unable to load data',
  });
  assert.deepEqual(DICO['etat.absent'], {
    fr: 'Aucune donnée à afficher',
    en: 'No data to display',
  });
});

test('cache Intl (#101) : formateurs dico.js et app.js mis en cache par langue/fuseau avec sorties identiques', () => {
  const instant = new Date('2026-11-15T13:30:00Z');
  const langueAvant = etatApp.langue;
  const NfOrig = Intl.NumberFormat;
  const DtfOrig = Intl.DateTimeFormat;
  let nbNf = 0;
  let nbDtf = 0;

  // Vérification des sorties et préchauffage autonome de chaque clé avant espionnage (test exécutable isolément)
  assert.equal(LANGUES.fr.monnaie(12345), Number(12345).toLocaleString('fr-FR') + ' $');
  assert.equal(LANGUES.en.monnaie(12345), '$' + Number(12345).toLocaleString('en-US'));
  assert.equal(jourCourt('2026-11-15', 'fr', false), '15 nov.');
  assert.equal(jourCourt('2026-11-15', 'en', true), 'Nov 15, 2026');
  assert.match(jourLong('2026-11-15', 'fr', true), /15 novembre 2026/);
  assert.equal(jourSemaine('2026-11-15', 'fr', true), 'dim. 15 nov. 2026');
  assert.equal(moisCourt('2026-11', 'en', true), 'Nov 2026');
  assert.equal(moisLong('2026-11', 'fr'), 'Novembre 2026');
  assert.equal(moisLong('2026-11', 'en'), 'November 2026');
  assert.equal(dateCourteUTC(instant, 'fr', true), '15 nov. 2026');
  assert.equal(dateCourteUTC(instant, 'en', false), 'Nov 15');
  assert.equal(
    dateHeureParis(instant, 'fr', true, 'Europe/Paris'),
    instant.toLocaleString('fr-FR', {
      timeZone: 'Europe/Paris', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    }),
  );

  const verifierCtx = code => {
    etatApp.langue = code;
    const loc = LANGUES[code].locale;
    assert.equal(
      ctxApp.usd(1234),
      new NfOrig(loc, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 })
        .format(1234),
    );
    assert.equal(
      ctxApp.compact(1500),
      new NfOrig(loc, { notation: 'compact', maximumFractionDigits: 1 }).format(1500),
    );
    assert.equal(ctxApp.int(12345), new NfOrig(loc).format(12345));
    assert.equal(ctxApp.pct(0.42), new NfOrig(loc, { style: 'percent', maximumFractionDigits: 0 }).format(0.42));
  };

  try {
    verifierCtx('fr');
    verifierCtx('en');

    Intl.NumberFormat = function NumberFormatEspion(...args) {
      nbNf++;
      return new NfOrig(...args);
    };
    Intl.DateTimeFormat = function DateTimeFormatEspion(...args) {
      nbDtf++;
      return new DtfOrig(...args);
    };

    // Appels répétés sur les langues déjà en cache : zéro nouvelle instanciation
    for (let i = 0; i < 3; i++) {
      LANGUES.fr.monnaie(1000 + i);
      LANGUES.en.monnaie(1000 + i);
      jourCourt('2026-11-15', 'fr', false);
      jourCourt('2026-11-15', 'en', true);
      jourLong('2026-11-15', 'fr', true);
      jourSemaine('2026-11-15', 'fr', true);
      moisCourt('2026-11', 'en', true);
      moisLong('2026-11', 'fr');
      dateCourteUTC(instant, 'fr', true);
      dateHeureParis(instant, 'fr', true, 'Europe/Paris');
      etatApp.langue = 'fr';
      ctxApp.usd(500 + i);
      ctxApp.compact(2500 + i);
      ctxApp.int(99 + i);
      ctxApp.pct(0.25);
      etatApp.langue = 'en';
      ctxApp.usd(500 + i);
      ctxApp.compact(2500 + i);
      ctxApp.int(99 + i);
      ctxApp.pct(0.25);
    }
    assert.equal(nbNf, 0, 'Intl.NumberFormat ne doit pas être recréé sur appels répétés');
    assert.equal(nbDtf, 0, 'Intl.DateTimeFormat ne doit pas être recréé sur appels répétés');

    // Nouveau fuseau jamais vu : exactement 1 instanciation, puis 0 au second appel
    const tokyo1 = dateHeureParis(instant, 'en', true, 'Asia/Tokyo');
    const tokyo2 = dateHeureParis(instant, 'en', true, 'Asia/Tokyo');
    assert.equal(tokyo1, tokyo2);
    assert.equal(nbDtf, 1);
  } finally {
    Intl.NumberFormat = NfOrig;
    Intl.DateTimeFormat = DtfOrig;
    etatApp.langue = langueAvant;
  }
});

test('app.js (#101) : distinction erreur vs vide, bannière Réessayer, traduction et anti-course', async () => {
  const creerEl = (tag = 'div', attrs = {}) => {
    const classes = new Set();
    const ecouteurs = new Map();
    return {
      tag,
      hidden: Boolean(attrs.hidden),
      disabled: false,
      textContent: '',
      value: '',
      dataset: { ...(attrs.dataset ?? {}) },
      enfants: [],
      attrs: { ...attrs },
      classList: {
        add: c => classes.add(c),
        remove: c => classes.delete(c),
        toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
        contains: c => classes.has(c),
      },
      hasChildNodes() { return this.enfants.length > 0; },
      replaceChildren(...n) { this.enfants = [...n]; },
      append(...n) { this.enfants.push(...n); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      addEventListener(type, fn) {
        const liste = ecouteurs.get(type) ?? [];
        liste.push(fn);
        ecouteurs.set(type, liste);
      },
      async cliquer() {
        for (const fn of ecouteurs.get('click') ?? []) await fn();
      },
      querySelector(sel) {
        if (sel === '[data-maj]') return this._boutonMaj ?? null;
        return null;
      },
      querySelectorAll() { return []; },
    };
  };

  const docAvant = globalThis.document;
  const d3Avant = globalThis.d3;
  const langueAvant = etatApp.langue;
  const grainAvant = etatApp.grain;
  const chargeAvant = etatApp.charge;
  const tablesAvant = etatApp.tables;
  const dernierAvant = etatApp.dernierJour;
  const anneesAvant = etatApp.annees;
  const consoleErrAvant = console.error;

  const racine = creerEl('div');
  const banniere = creerEl('div', { hidden: true });
  const btnReessayer = creerEl('button');
  const zoneHeures = creerEl('div', { dataset: { draw: 'vueHeures' } });
  zoneHeures.classList.add('dash-skeleton');
  const zoneTypes = creerEl('div', { dataset: { draw: 'vueTypes' } });
  zoneTypes.classList.add('dash-skeleton');
  const btnMaj = creerEl('button');
  const etatMajErreur = creerEl('span', { hidden: true, dataset: { majEtat: 'erreur' } });
  const etatMajOk = creerEl('span', { hidden: true, dataset: { majEtat: 'ok' } });
  const blocMaj = creerEl('div', { hidden: true });
  blocMaj._boutonMaj = btnMaj;
  blocMaj.querySelectorAll = sel => (sel === '[data-maj-etat]' ? [etatMajErreur, etatMajOk] : []);

  const docFake = {
    documentElement: { lang: 'fr' },
    head: { querySelector: sel => (sel.includes('conso-local-api') ? {} : null) },
    createElement: tag => creerEl(tag),
    getElementById: () => null,
    querySelector(sel) {
      if (sel === '.cc') return racine;
      if (sel === '.cc-maj') return blocMaj;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '[data-erreur-lot]') return [banniere];
      if (sel === '[data-reessayer]') return [btnReessayer];
      if (sel === '[data-draw="vueHeures"]') return [zoneHeures];
      if (sel === '[data-draw="vueTypes"]') return [zoneTypes];
      if (sel === '[data-draw]') return [zoneHeures, zoneTypes];
      if (sel === '[data-absent]') {
        return [zoneHeures, zoneTypes].filter(el => el.dataset.absent !== undefined);
      }
      return [];
    },
  };

  globalThis.document = docFake;
  globalThis.d3 = { sum: (arr, fn) => arr.reduce((s, r) => s + fn(r), 0) };
  console.error = () => {};
  try {
    regler('fr');
    etatApp.langue = 'fr';
    etatApp.charge = false;

    // 1) aErreurLot : lot vide ou une table en erreur → true ; toutes ok même vides → false
    assert.equal(aErreurLot({}), true);
    assert.equal(aErreurLot({ jours: { status: 'error', data: [] } }), true);
    assert.equal(aErreurLot({ jours: { status: 'ok', data: [] }, types: { status: 'error', data: [] } }), true);
    assert.equal(aErreurLot({ jours: { status: 'ok', data: [] }, types: { status: 'ok', data: [] } }), false);

    // 2) Tables en status 'error' (ex. export/ absent → HTTP 404) : bannière visible, etat.erreur, bouton désactivé
    let resoudreErreur;
    const promErreur = chargerDonnees({
      rechargement: false,
      chargerLotFn: () => new Promise(r => { resoudreErreur = r; }),
    });
    assert.equal(btnReessayer.disabled, true, 'Réessayer doit être désactivé pendant le chargement');
    resoudreErreur({
      heures: { status: 'error', data: [] },
      details: { status: 'ok', data: [] },
      sessions: { status: 'ok', data: [] },
    });
    await promErreur;
    assert.equal(btnReessayer.disabled, false);
    assert.equal(banniere.hidden, false, 'la bannière doit apparaître si au moins une table est en erreur');
    assert.equal(zoneHeures.classList.contains('dash-skeleton'), false);
    assert.equal(zoneHeures.dataset.erreur, '1');
    assert.equal(zoneHeures.dataset.absent, 'Impossible de charger les données');
    assert.equal(zoneTypes.dataset.erreur, undefined);
    assert.equal(zoneTypes.dataset.absent, 'Aucune donnée à afficher');

    // 3) Changement de langue : appliquerLibelles met à jour etat.erreur ET etat.absent sans les confondre
    regler('en');
    etatApp.langue = 'en';
    appliquerLibelles();
    assert.equal(zoneHeures.dataset.absent, 'Unable to load data');
    assert.equal(zoneHeures.dataset.erreur, '1');
    assert.equal(zoneTypes.dataset.absent, 'No data to display');
    assert.equal(zoneTypes.dataset.erreur, undefined);
    regler('fr');
    etatApp.langue = 'fr';

    // 4) Rechargement réussi avec tables ok mais vides : bannière masquée et plus aucun data-erreur
    await chargerDonnees({
      rechargement: false,
      chargerLotFn: async () => ({
        jours: { status: 'ok', data: [] },
        details: { status: 'ok', data: [] },
        sessions: { status: 'ok', data: [] },
      }),
    });
    assert.equal(banniere.hidden, true, 'la bannière doit se fermer quand toutes les tables sont ok');
    assert.equal(zoneHeures.dataset.erreur, undefined);
    assert.equal(zoneHeures.dataset.absent, 'Aucune donnée à afficher');

    // 5) Anti-course : réponse #1 lente ne doit ni écraser etat ni effacer refreshing de #2
    let resoudreLent;
    let resoudreRapide;
    const p1 = chargerDonnees({
      rechargement: false,
      chargerLotFn: () => new Promise(r => { resoudreLent = r; }),
    });
    const p2 = chargerDonnees({
      rechargement: true,
      chargerLotFn: () => new Promise(r => { resoudreRapide = r; }),
    });
    assert.equal(zoneHeures.dataset.dashSourceState, 'refreshing');

    // #1 arrive alors que #2 est encore en vol : ignorée, refreshing intact
    resoudreLent({ jours: { status: 'ok', data: [{ jour: '2025-01-01', cout: 1 }] } });
    await p1;
    assert.equal(zoneHeures.dataset.dashSourceState, 'refreshing');
    assert.notEqual(etatApp.dernierJour, '2025-01-01');
    assert.equal(btnReessayer.disabled, true);

    // #2 arrive avec les données récentes : état mis à jour et refreshing retiré
    resoudreRapide({ jours: { status: 'ok', data: [{ jour: '2026-11-20', cout: 5 }] } });
    await p2;
    assert.equal(etatApp.dernierJour, '2026-11-20');
    assert.equal(zoneHeures.dataset.dashSourceState, undefined);
    assert.equal(btnReessayer.disabled, false);

    // 6) Anti-course Actualiser : clic Actualiser invalide un chargement initial encore en vol avant lancerMaj
    let resoudreInit;
    let resoudreMaj;
    const pInit = chargerDonnees({
      rechargement: false,
      chargerLotFn: () => new Promise(r => { resoudreInit = r; }),
    });
    brancherBoutonMaj({
      lancerMajFn: () => new Promise(r => { resoudreMaj = r; }),
      chargerLotFn: async () => ({
        jours: { status: 'ok', data: [{ jour: '2026-12-01', cout: 9 }] },
        details: { status: 'ok', data: [] },
        sessions: { status: 'ok', data: [] },
      }),
    });
    const pClicMaj = btnMaj.cliquer();
    assert.equal(btnReessayer.disabled, true);

    // Le chargement initial arrive pendant /api/update : il est périmé et ne doit rien écraser
    resoudreInit({ jours: { status: 'ok', data: [{ jour: '2024-05-05', cout: 2 }] } });
    await pInit;
    assert.equal(etatApp.dernierJour, '2026-11-20');

    resoudreMaj({ ok: true, codeHttp: 200, corps: { ok: true, controles: 'OK' } });
    await pClicMaj;
    assert.equal(etatApp.dernierJour, '2026-12-01');
    assert.equal(banniere.hidden, true);
    assert.equal(btnReessayer.disabled, false);

    // 7) Exception pendant un dessin : dessinerUn affiche etat.erreur
    const reponse = { jour: '2026-12-01', heure: 9, appels: 1, cout: 1, jetons: 9 };
    etatApp.tables = { heures: { status: 'ok', data: [reponse] } };
    globalThis.d3 = {
      sum: (arr, fn) => arr.reduce((s, r) => s + fn(r), 0),
      scaleBand() { throw new Error('panne D3 simulée'); },
    };
    dessinerUn('vueHeures');
    assert.equal(zoneHeures.dataset.erreur, '1');
    assert.equal(zoneHeures.dataset.absent, 'Impossible de charger les données');

    // 8) Rejet de chargerLotFn() au 1er chargement : bannière visible, etat.erreur et squelette retiré
    etatApp.charge = false;
    zoneHeures.classList.add('dash-skeleton');
    delete zoneHeures.dataset.absent;
    delete zoneHeures.dataset.erreur;
    await chargerDonnees({
      rechargement: false,
      chargerLotFn: async () => { throw new Error('réseau coupé'); },
    });
    assert.equal(etatApp.charge, true);
    assert.equal(banniere.hidden, false);
    assert.equal(btnReessayer.disabled, false);
    assert.equal(zoneHeures.classList.contains('dash-skeleton'), false);
    assert.equal(zoneHeures.dataset.erreur, '1');
    assert.equal(zoneHeures.dataset.absent, 'Impossible de charger les données');

    // 9) Échec de lancerMajFn() pendant chargement initial en vol : pas de blocage sur dash-skeleton
    const btnMajEchec = creerEl('button');
    blocMaj._boutonMaj = btnMajEchec;
    etatApp.charge = false;
    etatApp.dernierJour = '';
    etatApp.tables = {};
    banniere.hidden = true;
    zoneHeures.classList.add('dash-skeleton');
    zoneHeures.dataset.dashSourceState = 'refreshing';
    let resoudreInitEchec;
    const pInitEchec = chargerDonnees({
      rechargement: false,
      chargerLotFn: () => new Promise(r => { resoudreInitEchec = r; }),
    });
    brancherBoutonMaj({
      lancerMajFn: async () => ({ ok: false, codeHttp: 500, corps: { message: 'panne serveur' } }),
      chargerLotFn: async () => ({
        heures: { status: 'error', data: [] },
        details: { status: 'error', data: [] },
        sessions: { status: 'error', data: [] },
      }),
    });
    const pMajEchec = btnMajEchec.cliquer();
    // Le chargement initial arrive en retard : ignoré
    resoudreInitEchec({ jours: { status: 'ok', data: [{ jour: '2024-01-01', cout: 1 }] } });
    await pInitEchec;
    await pMajEchec;
    assert.equal(etatApp.charge, true);
    assert.equal(etatApp.dernierJour, '');
    assert.equal(zoneHeures.classList.contains('dash-skeleton'), false);
    assert.equal(zoneHeures.dataset.dashSourceState, undefined);
    assert.equal(banniere.hidden, false);
    assert.equal(zoneHeures.dataset.erreur, '1');
    assert.equal(etatMajErreur.hidden, false);
    assert.equal(btnReessayer.disabled, false);

    // 9b) Rejet de lancerMajFn() pendant chargement initial en vol : sort également du squelette
    const btnMajRejet = creerEl('button');
    blocMaj._boutonMaj = btnMajRejet;
    etatApp.charge = false;
    banniere.hidden = true;
    zoneHeures.classList.add('dash-skeleton');
    brancherBoutonMaj({
      lancerMajFn: async () => { throw new Error('réseau coupé'); },
      chargerLotFn: async () => ({
        jours: { status: 'ok', data: [] },
        details: { status: 'ok', data: [] },
        sessions: { status: 'ok', data: [] },
      }),
    });
    await btnMajRejet.cliquer();
    assert.equal(etatApp.charge, true);
    assert.equal(zoneHeures.classList.contains('dash-skeleton'), false);
    assert.equal(banniere.hidden, true);
    assert.equal(zoneHeures.dataset.erreur, undefined);
    assert.equal(zoneHeures.dataset.absent, 'Aucune donnée à afficher');

    // 10) Cas jumeau : lancerMajFn() ok mais rechargement tout en erreur alors que !etat.charge
    const btnMajReloadKo = creerEl('button');
    blocMaj._boutonMaj = btnMajReloadKo;
    etatApp.charge = false;
    banniere.hidden = true;
    zoneHeures.classList.add('dash-skeleton');
    brancherBoutonMaj({
      lancerMajFn: async () => ({ ok: true, codeHttp: 200, corps: { ok: true, controles: 'OK' } }),
      chargerLotFn: async () => ({
        heures: { status: 'error', data: [] },
        details: { status: 'error', data: [] },
        sessions: { status: 'error', data: [] },
      }),
    });
    await btnMajReloadKo.cliquer();
    assert.equal(etatApp.charge, true);
    assert.equal(zoneHeures.classList.contains('dash-skeleton'), false);
    assert.equal(banniere.hidden, false);
    assert.equal(zoneHeures.dataset.erreur, '1');
    assert.equal(etatMajErreur.hidden, false);
    assert.equal(etatMajOk.hidden, true);
  } finally {
    console.error = consoleErrAvant;
    globalThis.d3 = d3Avant;
    globalThis.document = docAvant;
    etatApp.langue = langueAvant;
    etatApp.grain = grainAvant;
    etatApp.charge = chargeAvant;
    etatApp.tables = tablesAvant;
    etatApp.dernierJour = dernierAvant;
    etatApp.annees = anneesAvant;
    regler('fr');
  }
});

test('#121 : barre sticky compacte, bascule unité globale unique et deux boutons Actualiser', async () => {
  // 1) Un seul groupe [data-unite] (dollars | jetons) dans toute la page, dans .cc-topbar-ctrl (0 dans main/aside)
  const boutonsUnite = [...corps.matchAll(/data-unite="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(boutonsUnite, ['usd', 'jetons']);
  const zoneContenu = corps.slice(corps.indexOf('<main class="cc-contenu">'));
  assert.doesNotMatch(zoneContenu, /data-unite="/, 'aucune bascule data-unite dans <main class="cc-contenu">');
  assert.match(zoneContenu, /en dollars\s+seulement/);
  assert.match(zoneContenu, /in dollars\s+only/);

  // 2) Réglages (#langues + thème) dans .cc-sidebar-entete/.cc-prefs ; filtres + bouton compact [data-maj] en topbar
  const zoneSidebar = corps.slice(corps.indexOf('<aside class="cc-sidebar">'), corps.indexOf('</aside>'));
  const zoneTopbarCtrl = corps.slice(corps.indexOf('<div class="cc-topbar-ctrl">'), corps.indexOf('</header>'));
  assert.match(zoneSidebar, /<div class="cc-sidebar-entete">/);
  assert.match(zoneSidebar, /<div class="cc-prefs">/);
  assert.ok(zoneSidebar.includes('id="langues"'));
  assert.equal([...zoneSidebar.matchAll(/data-theme-choix="/g)].length, 3);
  assert.doesNotMatch(corps, /data-(theme|anonyme)-toggle/, 'un seul endroit pour ces réglages');
  assert.doesNotMatch(zoneSidebar, /data-unite="/);
  assert.equal([...zoneTopbarCtrl.matchAll(/data-unite="/g)].length, 2);
  assert.ok(!zoneTopbarCtrl.includes('id="langues"'));
  assert.ok(!zoneTopbarCtrl.includes('data-theme-choix'));
  assert.match(zoneTopbarCtrl, /class="cc-btn cc-btn-accent cc-maj-compact"[^>]*data-maj[^>]*data-t-aria="maj\.aria"/);
  assert.equal([...corps.matchAll(/\bdata-maj(?![-\w])/g)].length, 2);
  assert.equal(DICO['maj.aria']?.en, 'Refresh');
  assert.match(zoneContenu, /class="cc-num cc-hide-narrow"><span lang="fr">Hors PC<\/span>/);

  // 3) CSS : --sticky-h, --ctrl-h, flexbox/contents sous 960 px, z-index: 1 sur th, prefers-reduced-motion
  assert.match(css, /--sticky-h:\s*76px;/);
  assert.match(css, /--ctrl-h:\s*45px;/);
  assert.match(css, /\.cc-sidebar-entete\s*\{\s*display:\s*contents;\s*\}/);
  assert.match(css, /\.cc-prefs\s*\{[^}]*order:\s*3;/s);
  assert.match(css, /\.cc th\s*\{[^}]*z-index:\s*1;/s);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*html\s*\{\s*scroll-behavior:\s*auto;\s*\}/s);
  const bloc960 = css.slice(css.indexOf('@media (max-width: 960px)'), css.indexOf('@media (max-width: 520px)'));
  assert.match(bloc960, /\.cc\s*\{\s*display:\s*flex;\s*flex-direction:\s*column;\s*\}/);
  assert.match(bloc960, /\.cc-sidebar,\s*\.cc-main,\s*\.cc-topbar\s*\{\s*display:\s*contents;\s*\}/);
  assert.match(bloc960, /\.cc-topbar-ctrl\s*\{[^}]*position:\s*sticky;\s*top:\s*0;/s);
  assert.match(bloc960, /\.cc-nav\s*\{[^}]*position:\s*sticky;\s*top:\s*var\(--ctrl-h\);/s);
  assert.match(bloc960, /\.cc-maj \.cc-maj-btn\s*\{\s*display:\s*none;\s*\}/);
  assert.match(bloc960, /\.cc-maj:not\(\[data-maj-actif\]\)\s*\{\s*display:\s*none;\s*\}/);

  // 4) Changer de période redessine toute la partie commune et les blocs propres à Claude
  for (const nom of ['vueCles', 'vueTendances', 'vueSessions', 'chPlafond', 'chReconstr']) {
    assert.ok(DESSINS_PERIODE.includes(nom), `${nom} doit être dans DESSINS_PERIODE`);
  }

  const creerNoeud = (attrs = {}) => {
    const ecouteurs = new Map();
    return {
      hidden: Boolean(attrs.hidden),
      disabled: false,
      className: '',
      textContent: '',
      value: '',
      dataset: { ...(attrs.dataset ?? {}) },
      enfants: [],
      attrs: { ...attrs },
      replaceChildren(...n) { this.enfants = [...n]; },
      append(...n) { this.enfants.push(...n); },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      addEventListener(type, fn) {
        const liste = ecouteurs.get(type) ?? [];
        liste.push(fn);
        ecouteurs.set(type, liste);
      },
      async cliquer() {
        for (const fn of ecouteurs.get('click') ?? []) await fn();
      },
      querySelector(sel) {
        if (sel === '[data-maj]') return this._boutonMaj ?? null;
        return null;
      },
      querySelectorAll() { return []; },
    };
  };

  const docAvant = globalThis.document;
  const langueAvant = etatApp.langue;
  const uniteAvant = etatApp.unite;
  const periodeAvant = etatApp.periode;
  const chargeAvant = etatApp.charge;
  const tablesAvant = etatApp.tables;
  const dernierAvant = etatApp.dernierJour;
  const anneesAvant = etatApp.annees;

  const btnMajComplet = creerNoeud({ hidden: true });
  const btnMajCompact = creerNoeud({ hidden: true });
  const blocMaj = creerNoeud({ hidden: true });
  blocMaj._boutonMaj = btnMajComplet;

  globalThis.document = {
    documentElement: { lang: 'fr' },
    head: { querySelector: sel => (sel.includes('conso-local-api') ? {} : null) },
    createElement: () => creerNoeud(),
    querySelector: sel => (sel === '.cc-maj' ? blocMaj : null),
    querySelectorAll(sel) {
      if (sel === '[data-maj]') return [btnMajCompact, btnMajComplet];
      return [];
    },
  };

  try {
    regler('en');
    etatApp.langue = 'en';
    etatApp.unite = 'usd';
    etatApp.charge = true;
    etatApp.dernierJour = '2026-11-20';
    etatApp.annees = ['2025', '2026'];
    etatApp.tables = {};

    // Synchronisation des deux boutons [data-maj] (complet + compact)
    let resoudre;
    brancherBoutonMaj({
      lancerMajFn: () => new Promise(r => { resoudre = r; }),
      chargerLotFn: async () => etatApp.tables,
    });
    assert.equal(blocMaj.hidden, false);
    assert.equal(blocMaj.dataset.majActif, undefined);
    assert.equal(btnMajCompact.hidden, false);
    assert.equal(btnMajComplet.hidden, false);
    const pMaj = btnMajCompact.cliquer();
    assert.equal(blocMaj.dataset.majActif, '1');
    assert.equal(btnMajCompact.disabled, true);
    assert.equal(btnMajComplet.disabled, true);
    assert.equal(btnMajCompact.dataset.chargement, 'true');
    assert.equal(btnMajComplet.dataset.chargement, 'true');
    resoudre({ ok: true, codeHttp: 200, corps: { ok: true, controles: 'OK' } });
    await pMaj;
    assert.equal(btnMajCompact.disabled, false);
    assert.equal(btnMajComplet.disabled, false);
    assert.equal(btnMajCompact.dataset.chargement, undefined);
    assert.equal(btnMajComplet.dataset.chargement, undefined);
  } finally {
    globalThis.document = docAvant;
    etatApp.langue = langueAvant;
    etatApp.unite = uniteAvant;
    etatApp.periode = periodeAvant;
    etatApp.charge = chargeAvant;
    etatApp.tables = tablesAvant;
    etatApp.dernierJour = dernierAvant;
    etatApp.annees = anneesAvant;
    regler('fr');
  }
});

test('#104 : plage personnalisée Dates…, panneau repliable, repère perso, FR ↔ EN', () => {
  // 1) Structure HTML : bouton [data-periode-dates] dans .cc-topbar-ctrl, panneau en enfant direct de .cc-topbar
  const finCtrl = corps.indexOf('</div>', corps.indexOf('<div class="cc-topbar-ctrl">'));
  const finHeader = corps.indexOf('</header>');
  const zoneCtrl = corps.slice(corps.indexOf('<div class="cc-topbar-ctrl">'), finCtrl);
  const apresCtrl = corps.slice(finCtrl, finHeader);
  assert.match(zoneCtrl, /data-periode-dates\s+aria-pressed="false"\s+aria-expanded="false"/);
  assert.match(zoneCtrl, /<span lang="fr">Dates…<\/span><span lang="en">Dates…<\/span>/);
  assert.match(zoneCtrl, /data-dates-libelle hidden/);
  assert.match(apresCtrl, /<div class="cc-dates-panneau" data-dates-panneau role="group" data-t-aria="dates\.aria"/);
  assert.match(apresCtrl, /type="date" class="cc-date-input" data-date-debut data-t-aria="date\.debut\.aria"/);
  assert.match(apresCtrl, /type="date" class="cc-date-input" data-date-fin data-t-aria="date\.fin\.aria"/);
  assert.match(apresCtrl, /data-dates-ok><span lang="fr">OK<\/span><span lang="en">OK<\/span><\/button>/);
  assert.doesNotMatch(apresCtrl, /\bmin=|\bmax=/, 'aucun min/max bloquant sur les champs date');

  // Un seul emplacement [data-per="perso"] : la phrase des reconstructions ; ailleurs, le résumé donne les dates
  assert.equal([...corps.matchAll(/data-per="perso"/g)].length, 1);
  assert.equal([...corps.matchAll(/data-per-perso-long/g)].length, 1);

  // CSS : --barre-ctrl-h, nowrap sur le bouton et panneau sticky sous 960 px
  assert.match(css, /--barre-ctrl-h:\s*45px;/);
  assert.match(css, /\.cc-seg button\[data-periode-dates\]\s*\{\s*white-space:\s*nowrap;\s*\}/);
  const bloc960 = css.slice(css.indexOf('@media (max-width: 960px)'), css.indexOf('@media (max-width: 520px)'));
  assert.match(
    bloc960,
    /\.cc-dates-panneau\s*\{[^}]*order:\s*4;[^}]*position:\s*sticky;[^}]*top:\s*var\(--barre-ctrl-h\);/s,
  );

  // 2) Formateurs court et phrase (sans point abréviatif final devant le point de phrase)
  assert.equal(formaterPlageCourte('2026-11-10', '2026-11-18', 'fr', '2026-11-20'), '10 nov. → 18 nov.');
  assert.equal(formaterPlageCourte('2026-11-10', '2026-11-18', 'en', '2026-11-20'), 'Nov 10 → Nov 18');
  assert.equal(formaterPlageCourte('2026-11-15', '2026-11-15', 'fr', '2026-11-20'), '15 nov.');
  assert.equal(formaterPlageCourte('2026-11-15', '2026-11-15', 'en', '2026-11-20'), 'Nov 15');
  assert.equal(formaterPlageCourte('2025-12-28', '2026-01-03', 'fr', '2026-11-20'), '28 déc. 2025 → 3 janv. 2026');
  assert.equal(formaterPlageCourte('2025-11-15', '2025-11-15', 'en', '2026-11-20'), 'Nov 15, 2025');

  assert.equal(formaterPlagePhrase('2026-11-10', '2026-11-18', 'fr', '2026-11-20'), 'du 10 novembre au 18 novembre');
  assert.equal(formaterPlagePhrase('2026-11-10', '2026-11-18', 'en', '2026-11-20'), 'from November 10 to November 18');
  assert.equal(formaterPlagePhrase('2026-11-15', '2026-11-15', 'fr', '2026-11-20'), 'le 15 novembre');
  assert.equal(formaterPlagePhrase('2026-11-15', '2026-11-15', 'en', '2026-11-20'), 'on November 15');
  assert.equal(
    formaterPlagePhrase('2025-12-28', '2026-01-03', 'fr', '2026-11-20'),
    'du 28 décembre 2025 au 3 janvier 2026',
  );
  assert.equal(
    formaterPlagePhrase('2025-12-28', '2026-01-03', 'en', '2026-11-20'),
    'from December 28, 2025 to January 3, 2026',
  );
  assert.doesNotMatch(formaterPlagePhrase('2026-11-10', '2026-11-18', 'fr', '2026-11-20'), /\.$/);

  // 3) Interactions panneau, bascule FR ↔ EN sur plage personnalisée
  const creerEl = (attrs = {}) => {
    const ecouteurs = new Map();
    const el = {
      hidden: Boolean(attrs.hidden),
      value: attrs.value ?? '',
      textContent: '',
      focusCount: 0,
      dataset: { ...(attrs.dataset ?? {}) },
      attrs: { ...attrs },
      enfants: [],
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      focus() { this.focusCount++; },
      contains(cible) { return cible === this || this.enfants.includes(cible); },
      addEventListener(type, fn) {
        const liste = ecouteurs.get(type) ?? [];
        liste.push(fn);
        ecouteurs.set(type, liste);
      },
      declencher(type, ev = {}) {
        for (const fn of ecouteurs.get(type) ?? []) fn({ preventDefault() {}, ...ev });
      },
      querySelector(sel) { return this._sous?.[sel] ?? null; },
      querySelectorAll() { return []; },
    };
    return el;
  };

  const docAvant = globalThis.document;
  const langueAvant = etatApp.langue;
  const periodeAvant = etatApp.periode;
  const chargeAvant = etatApp.charge;
  const tablesAvant = etatApp.tables;
  const premierAvant = etatApp.premierJour;
  const dernierAvant = etatApp.dernierJour;

  const spanDefaut = creerEl();
  const spanLibelle = creerEl({ hidden: true });
  const btnDates = creerEl({ 'aria-pressed': 'false', 'aria-expanded': 'false' });
  btnDates._sous = { '[data-dates-defaut]': spanDefaut, '[data-dates-libelle]': spanLibelle };
  btnDates.enfants = [spanDefaut, spanLibelle];

  const inputDebut = creerEl();
  const inputFin = creerEl();
  const btnOk = creerEl();
  const panneau = creerEl({ hidden: true });
  panneau._sous = { '[data-date-debut]': inputDebut, '[data-date-fin]': inputFin, '[data-dates-ok]': btnOk };
  panneau.enfants = [inputDebut, inputFin, btnOk];

  const per90 = creerEl({ dataset: { per: '90' } });
  const perPerso = creerEl({ hidden: true, dataset: { per: 'perso' } });
  const spanPersoCourt = creerEl();
  const spanPersoLong = creerEl();
  const elCtxPart = creerEl();
  const elObjOk = creerEl({ hidden: true, dataset: { obj: 'ok' } });
  const elObjKo = creerEl({ hidden: true, dataset: { obj: 'ko' } });
  const elCtxObj = creerEl();
  elCtxObj.parentElement = { querySelectorAll: () => [elObjOk, elObjKo] };
  const docEcouteurs = new Map();

  globalThis.document = {
    documentElement: { lang: 'fr' },
    querySelector(sel) {
      if (sel === '[data-periode-dates]') return btnDates;
      if (sel === '[data-dates-panneau]') return panneau;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '[data-periode-dates]') return [btnDates];
      if (sel === '[data-per]') return [per90, perPerso];
      if (sel === '[data-per-perso]') return [spanPersoCourt];
      if (sel === '[data-per-perso-long]') return [spanPersoLong];
      return [];
    },
    addEventListener(type, fn) {
      const liste = docEcouteurs.get(type) ?? [];
      liste.push(fn);
      docEcouteurs.set(type, liste);
    },
  };

  try {
    regler('fr');
    etatApp.langue = 'fr';
    etatApp.charge = true;
    etatApp.premierJour = '2026-10-01';
    etatApp.dernierJour = '2026-11-20';
    etatApp.periode = 'tout';
    etatApp.tables = {};

    brancherPanneauDates();

    // Ouverture sur 'tout' : préremplit [premierJour, dernierJour] et met le focus sur début
    btnDates.declencher('click');
    assert.equal(panneau.hidden, false);
    assert.equal(btnDates.getAttribute('aria-expanded'), 'true');
    assert.equal(inputDebut.value, '2026-10-01');
    assert.equal(inputFin.value, '2026-11-20');
    assert.equal(inputDebut.focusCount, 1);

    // Changement de début au-delà de fin : avance fin et applique en direct sans fermer le panneau
    inputFin.value = '2026-11-10';
    inputDebut.value = '2026-11-12';
    inputDebut.declencher('change');
    assert.equal(inputFin.value, '2026-11-12');
    assert.equal(etatApp.periode, '2026-11-12..2026-11-12');
    assert.equal(panneau.hidden, false);

    // Ajustement de fin avant début : recule début et applique en direct sans fermer
    inputFin.value = '2026-11-11';
    inputFin.declencher('change');
    assert.equal(inputDebut.value, '2026-11-11');
    assert.equal(etatApp.periode, '2026-11-11..2026-11-11');
    assert.equal(panneau.hidden, false);

    // Ajustement de début puis fin : applique la plage complète
    inputDebut.value = '2026-11-12';
    inputDebut.declencher('change');
    inputFin.value = '2026-11-15';
    inputFin.declencher('change');
    assert.equal(etatApp.periode, '2026-11-12..2026-11-15');

    // Clic OK : replie le panneau, garde le bouton actif avec libellé court et repères perso visibles
    btnOk.declencher('click');
    assert.equal(panneau.hidden, true);
    assert.equal(btnDates.getAttribute('aria-expanded'), 'false');
    assert.equal(btnDates.getAttribute('aria-pressed'), 'true');
    assert.equal(spanDefaut.hidden, true);
    assert.equal(spanLibelle.hidden, false);
    assert.equal(spanLibelle.textContent, '12 nov. → 15 nov.');
    assert.equal(per90.hidden, true);
    assert.equal(perPerso.hidden, false);
    assert.equal(spanPersoCourt.textContent, '12 nov. → 15 nov.');
    assert.equal(spanPersoLong.textContent, 'du 12 novembre au 15 novembre');

    // Changement de langue FR → EN : libellé bouton + tuiles + phrases mis à jour immédiatement
    appliquerLangue('en');
    assert.equal(spanLibelle.textContent, 'Nov 12 → Nov 15');
    assert.equal(spanPersoCourt.textContent, 'Nov 12 → Nov 15');
    assert.equal(spanPersoLong.textContent, 'from November 12 to November 15');

    // Réouverture puis Enter dans fin : applique la nouvelle plage et replie
    btnDates.declencher('click');
    assert.equal(panneau.hidden, false);
    inputFin.value = '2026-11-16';
    inputFin.declencher('keydown', { key: 'Enter' });
    assert.equal(etatApp.periode, '2026-11-12..2026-11-16');
    assert.equal(panneau.hidden, true);

    // Réouverture puis Escape : replie et rend le focus au bouton sans changer la période
    btnDates.declencher('click');
    assert.equal(panneau.hidden, false);
    for (const fn of docEcouteurs.get('keydown') ?? []) fn({ key: 'Escape' });
    assert.equal(panneau.hidden, true);
    assert.equal(btnDates.focusCount, 1);

    // Réouverture puis clic extérieur : replie le panneau
    btnDates.declencher('click');
    assert.equal(panneau.hidden, false);
    for (const fn of docEcouteurs.get('click') ?? []) fn({ target: per90 });
    assert.equal(panneau.hidden, true);

    // Réouverture puis choix d'un préréglage fixe : replie le panneau et désactive Dates…
    btnDates.declencher('click');
    choisirPeriode('90', { sauver: false });
    assert.equal(panneau.hidden, true);
    assert.equal(btnDates.getAttribute('aria-pressed'), 'false');
    assert.equal(spanDefaut.hidden, false);
    assert.equal(spanLibelle.hidden, true);
    assert.equal(per90.hidden, false);
    assert.equal(perPerso.hidden, true);
  } finally {
    globalThis.document = docAvant;
    etatApp.langue = langueAvant;
    etatApp.periode = periodeAvant;
    etatApp.charge = chargeAvant;
    etatApp.tables = tablesAvant;
    etatApp.premierJour = premierAvant;
    etatApp.dernierJour = dernierAvant;
    regler('fr');
  }
});

test('#103 : filtrerSessions, colonne Sous-agents et outils #sessions', () => {
  // 1) Structure HTML et CSS : colonne sousAgents, barre d'outils sans placeholder figé, classes narrow et barres
  const zoneSessions = corps.slice(corps.indexOf('<section class="cc-card" id="sessions"'));
  assert.match(zoneSessions, /data-field="appels"[\s\S]*data-field="partSousAgents"[^>]*class="cc-num cc-vue-large"/);
  assert.match(zoneSessions, /class="cc-sessions-outils"/);
  assert.match(zoneSessions, /data-sessions-recherche[^>]*data-t-aria="sessions\.recherche\.aria"/);
  assert.doesNotMatch(zoneSessions, /\bplaceholder="/, 'le placeholder doit être renseigné par appliquerLibelles()');
  assert.match(zoneSessions, /data-sessions-projet[^>]*data-t-aria="sessions\.projet\.aria"/);
  assert.match(zoneSessions, /data-sessions-modele[^>]*data-t-aria="sessions\.modele\.aria"/);
  assert.match(zoneSessions, /data-sessions-compte/);
  assert.match(
    zoneSessions,
    /data-sessions-reset\s+hidden><span lang="fr">Effacer<\/span><span lang="en">Clear<\/span>/,
  );

  // Le titre dit lesquelles sont gardées, dans chaque unité et chaque langue
  const titre = zoneSessions.slice(0, zoneSessions.indexOf('</h2>')).replace(/\s+/g, ' ');
  for (const [classe, langue, texte] of [
    ['cc-usd', 'fr', 'Les 30 sessions les plus coûteuses'], ['cc-usd', 'en', 'The 30 costliest sessions'],
    ['cc-jet', 'fr', 'Les 30 sessions avec le plus de jetons'],
    ['cc-jet', 'en', 'The 30 sessions with the most tokens'],
  ]) assert.ok(titre.includes(`<span class="${classe}" lang="${langue}">${texte}</span>`), texte);
  assert.doesNotMatch(zoneSessions, /30 retenues|30 kept/);

  // 2) filtrerSessions : filtre AVANT la coupe aux 30, tri sousAgents, conservation de sélection absente
  const trenteCinq = Array.from({ length: 35 }, (_, i) => ({
    session: `sess-${String(i).padStart(2, '0')}`,
    projet: i === 34 ? 'projet-cible' : 'projet-commun',
    jourFin: '2026-11-20',
    debut: `2026-11-20 ${String(i % 24).padStart(2, '0')}:00`,
    modele: i === 34 ? 'Haiku 5.5' : 'Opus 5.5',
    appels: 10 + i,
    sousAgents: i === 34 ? 42000 : i * 100,
    ctxMax: 50000,
    cout: 100 - i,
    jetons: 100000 - i * 1000,
  }));
  const sansFiltre = filtrerSessions(trenteCinq, {
    periode: 'tout', dernierJour: '2026-11-20',
    filtre: { texte: '', projet: '', modele: '' }, tri: { champ: 'cout', sens: -1 },
  });
  assert.equal(sansFiltre.affichees.length, 30);
  assert.equal(sansFiltre.totalFiltre, 35);
  assert.equal(sansFiltre.totalPeriode, 35);
  assert.equal(sansFiltre.filtreActif, false);
  assert.deepEqual(sansFiltre.projets, ['projet-cible', 'projet-commun']);
  assert.deepEqual(sansFiltre.modeles, ['Haiku 5.5', 'Opus 5.5']);
  assert.ok(!sansFiltre.affichees.some(s => s.session === 'sess-34'));

  // En jetons : les 30 plus grosses en jetons, l'autre unité départage ; le tri suit toujours la colonne cliquée
  const inverses = trenteCinq.map((s, i) => ({ ...s, jetons: i < 10 ? 5000 : 1000 * i }));
  const garder = (retenir, champ, filtre = {}) => filtrerSessions(inverses, {
    periode: 'tout', dernierJour: '2026-11-20', filtre, tri: { champ, sens: -1 }, retenir,
  }).affichees.map(s => Number(s.session.slice(5)));
  const suite = (debut, n) => Array.from({ length: n }, (_, i) => debut + i);
  assert.deepEqual(garder('cout', 'cout'), suite(0, 30));
  assert.deepEqual(garder('jetons', 'jetons'), [...suite(10, 25).reverse(), ...suite(0, 5)]);
  assert.deepEqual(garder('jetons', 'cout'), [...suite(0, 5), ...suite(10, 25)]);
  assert.deepEqual(garder('jetons', 'jetons', { modele: 'Haiku 5.5' }), [34]);
  // Jetons inconnus : hors des 30 tant que 30 sessions en ont un nombre connu, même si elles coûtent plus cher
  const inconnus = trenteCinq.map((s, i) => ({ ...s, jetons: i < 5 ? null : 10 }));
  const gardees = filtrerSessions(inconnus, { periode: 'tout', dernierJour: '2026-11-20', retenir: 'jetons' });
  assert.deepEqual(gardees.affichees.map(s => Number(s.session.slice(5))), suite(5, 30));

  // Session 34 hors top 30 global mais trouvée quand on filtre par dossier ou texte
  const parProjet = filtrerSessions(trenteCinq, {
    periode: 'tout', dernierJour: '2026-11-20',
    filtre: { texte: '', projet: 'projet-cible', modele: '' }, tri: { champ: 'cout', sens: -1 },
  });
  assert.deepEqual(parProjet.affichees.map(s => s.session), ['sess-34']);
  assert.equal(parProjet.totalFiltre, 1);
  assert.equal(parProjet.filtreActif, true);

  const parTexte = filtrerSessions(trenteCinq, {
    periode: 'tout', dernierJour: '2026-11-20',
    filtre: { texte: 'HAIKU', projet: '', modele: '' }, tri: { champ: 'cout', sens: -1 },
  });
  assert.deepEqual(parTexte.affichees.map(s => s.session), ['sess-34']);

  // Tri numérique sur sousAgents (descendant)
  const triSa = filtrerSessions(trenteCinq.slice(32), {
    periode: 'tout', dernierJour: '2026-11-20',
    filtre: { texte: '', projet: '', modele: '' }, tri: { champ: 'sousAgents', sens: -1 },
  });
  assert.deepEqual(triSa.affichees.map(s => s.session), ['sess-34', 'sess-33', 'sess-32']);

  // Sélection absente de la période conservée dans projets/modeles pour afficher 0 et pouvoir effacer
  const selectionAbsente = filtrerSessions(trenteCinq.slice(0, 2), {
    periode: 'tout', dernierJour: '2026-11-20',
    filtre: { texte: '', projet: 'ancien-dossier', modele: 'Ancien Modèle' },
  });
  assert.equal(selectionAbsente.affichees.length, 0);
  assert.ok(selectionAbsente.projets.includes('ancien-dossier'));
  assert.ok(selectionAbsente.modeles.includes('Ancien Modèle'));

  // formaterCompteSessions FR / EN
  const ctxInt = { int: v => String(v) };
  regler('fr');
  assert.equal(formaterCompteSessions(sansFiltre, ctxInt), '30 / 35 sessions');
  assert.equal(formaterCompteSessions(parProjet, ctxInt), '1 / 35 sessions');
  assert.equal(formaterCompteSessions(selectionAbsente, ctxInt), '0 / 2 sessions');
  regler('en');
  assert.equal(formaterCompteSessions({
    affichees: [{}], totalFiltre: 1, totalPeriode: 1, filtreActif: false,
  }, ctxInt), '1 session');
  regler('fr');
});

test('#65 : mode anonyme déterministe (numéros, tri et recherche)', () => {
  // 1) Structure HTML & CSS des boutons #65
  const zonePrefs = corps.slice(corps.indexOf('<div class="cc-prefs">'), corps.indexOf('<nav'));
  assert.deepEqual([...zonePrefs.matchAll(/data-anonyme="(\d)"/g)].map(m => m[1]), ['0', '1']);
  assert.match(zonePrefs, /data-t-aria="anonyme\.aria"/);
  for (const cible of ['plafond', 'plafondFable', 'sessions']) {
    assert.match(corps, new RegExp(`data-csv="${cible}"`), `bouton CSV ${cible}`);
  }

  // 2) construireAnonymatDossiers : tri coût ↓, jetons ↓, nom binaire ; Cowork/scratch inclus ; repli sessions
  const rangs = construireAnonymatDossiers({
    projets: {
      status: 'ok',
      data: [
        { jour: '2026-10-01', projet: 'Cowork', cout: 50, jetons: 1000 },
        { jour: '2026-11-20', projet: 'client-secret-b', cout: 20, jetons: 5000 },
        { jour: '2026-11-20', projet: 'client-secret-a', cout: 20, jetons: 5000 },
        { jour: '2026-11-20', projet: 'Claude Desktop (scratch)', cout: 20, jetons: 9000 },
        { jour: '2026-11-19', projet: 'Cowork', cout: 10, jetons: 200 },
      ],
    },
    sessions: {
      status: 'ok',
      data: [
        // Déjà dans projets : ne doit pas être compté deux fois (sinon client-secret-b passerait devant Cowork)
        { session: 's1', projet: 'client-secret-b', cout: 999, jetons: 999999 },
        // Présent uniquement dans sessions : pris en repli
        { session: 's2', projet: 'uniquement-sessions', cout: 5, jetons: 100 },
      ],
    },
  });
  assert.deepEqual([...rangs.entries()], [
    ['Cowork', 1],
    ['Claude Desktop (scratch)', 2],
    ['client-secret-a', 3],
    ['client-secret-b', 4],
    ['uniquement-sessions', 5],
  ]);

  // 3) Tri naturel numérique (Dossier 1..11) + recherche sans fuite en mode anonyme
  const douzeDossiers = Array.from({ length: 11 }, (_, i) => ({
    session: `s-${i + 1}`,
    projet: `secret-nom-${String(i + 1).padStart(2, '0')}`,
    jourFin: '2026-11-20',
    debut: '2026-11-20 10:00',
    modele: 'Opus 5.5',
    appels: 2,
    sousAgents: 0,
    ctxMax: 10000,
    cout: 100 - i,
    jetons: 1000,
  }));
  const carteDouze = construireAnonymatDossiers({ sessions: { status: 'ok', data: douzeDossiers } });
  const nomAnonyme = p => `Dossier ${carteDouze.get(p)}`;
  const triNum = filtrerSessions(douzeDossiers, {
    periode: 'tout', dernierJour: '2026-11-20',
    tri: { champ: 'projet', sens: 1 }, locale: 'fr-FR', nomDossier: nomAnonyme,
  });
  assert.deepEqual(
    triNum.projets.map(nomAnonyme),
    ['Dossier 1', 'Dossier 2', 'Dossier 3', 'Dossier 4', 'Dossier 5', 'Dossier 6',
      'Dossier 7', 'Dossier 8', 'Dossier 9', 'Dossier 10', 'Dossier 11'],
  );
  assert.deepEqual(
    triNum.affichees.slice(0, 3).map(r => nomAnonyme(r.projet)),
    ['Dossier 1', 'Dossier 2', 'Dossier 3'],
  );
  assert.equal(nomAnonyme(triNum.affichees[9].projet), 'Dossier 10');

  // Recherche sur le nom réel masqué → 0 résultat ; recherche sur « dossier 2 » → trouve uniquement Dossier 2
  const fuiteRecherche = filtrerSessions(douzeDossiers, {
    periode: 'tout', dernierJour: '2026-11-20',
    filtre: { texte: 'secret-nom-02' }, locale: 'fr-FR', nomDossier: nomAnonyme,
  });
  assert.equal(fuiteRecherche.affichees.length, 0);
  const rechercheAnonyme = filtrerSessions(douzeDossiers, {
    periode: 'tout', dernierJour: '2026-11-20',
    filtre: { texte: 'dossier 2' }, locale: 'fr-FR', nomDossier: nomAnonyme,
  });
  assert.deepEqual(rechercheAnonyme.affichees.map(r => r.session), ['s-2']);
});

test('#65 : neutralisation injection CSV, encodage RFC 4180, constructeurs CSV complets et téléchargement', () => {
  // 1) neutraliserFormuleCsv : préfixes dangereux (avec ou sans espaces/NBSP) + préservation des nombres finis
  assert.equal(neutraliserFormuleCsv('=CMD()'), "'=CMD()");
  assert.equal(neutraliserFormuleCsv('+1+1'), "'+1+1");
  assert.equal(neutraliserFormuleCsv('-2+3'), "'-2+3");
  assert.equal(neutraliserFormuleCsv('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(neutraliserFormuleCsv('  =1+1'), "'  =1+1");
  assert.equal(neutraliserFormuleCsv('\u00A0@A1'), "'\u00A0@A1");
  assert.equal(neutraliserFormuleCsv('\t=1'), "'\t=1");
  assert.equal(neutraliserFormuleCsv('\r=1'), "'\r=1");
  assert.equal(neutraliserFormuleCsv('\ttexte'), "'\ttexte");
  assert.equal(neutraliserFormuleCsv(-5), '-5');
  assert.equal(neutraliserFormuleCsv(0), '0');
  assert.equal(neutraliserFormuleCsv(182.45), '182.45');
  assert.equal(neutraliserFormuleCsv(null), '');
  assert.equal(neutraliserFormuleCsv(undefined), '');
  assert.equal(neutraliserFormuleCsv(NaN), '');
  assert.equal(neutraliserFormuleCsv(Infinity), '');
  assert.equal(neutraliserFormuleCsv('conso-tokens'), 'conso-tokens');

  // 2) celluleCsv & encoderCsv : RFC 4180 (virgule, point-virgule, guillemets doublés, retours ligne, CRLF)
  assert.equal(celluleCsv('a,b'), '"a,b"');
  assert.equal(celluleCsv('a;b'), '"a;b"');
  assert.equal(celluleCsv('a"b'), '"a""b"');
  assert.equal(celluleCsv('ligne1\nligne2'), '"ligne1\nligne2"');
  assert.equal(celluleCsv('\r=1'), '"\'\r=1"');
  assert.equal(celluleCsv('=SUM(A1;B1)'), '"\'=SUM(A1;B1)"');
  assert.equal(celluleCsv(-12.5), '-12.5');
  assert.equal(
    encoderCsv(['Col A', 'Col B'], [['=1+1', -5], ['a;b', 'c"d']]),
    'Col A,Col B\r\n\'=1+1,-5\r\n"a;b","c""d"',
  );

  // 3) construireCsvPlafond & construireCsvPlafondFable (FR et EN, période respectée)
  const plafondsHebdo = [
    {
      semaine: '2026-10-04', forfait: 'Pro', etat: 'atteint', consomme: 95.5,
      horsEstime: null, pctFin: 100, plafond: 95.5, sortie: 200000,
    },
    {
      semaine: '2026-11-15', forfait: 'Max 5x', etat: 'projete', pct: 50, consomme: 120.25,
      horsEstime: 4.5, pctFin: 55, plafond: 240, sortie: 500000, consommeSortie: 250000,
    },
  ];
  const plafondsFable = [
    { semaine: '2026-11-15', etat: 'atteint', consomme: 18.4, plafond: 18.4, sortie: 42000 },
  ];
  const faireCtx = (langue, periode = '7') => ({
    langue,
    periode,
    dernierJour: () => '2026-11-20',
    table: nom => {
      if (nom === 'plafondsHebdo') return { status: 'ok', data: plafondsHebdo };
      if (nom === 'plafondsFable') return { status: 'ok', data: plafondsFable };
      return { status: 'ok', data: [] };
    },
  });

  const csvPlafFr = construireCsvPlafond(faireCtx('fr', '7'));
  assert.equal(csvPlafFr.nomFichier, 'conso-tokens-plafond.csv');
  assert.equal(csvPlafFr.nbLignes, 1);
  assert.deepEqual(csvPlafFr.contenu.split('\r\n'), [
    'Semaine,Forfait,100 % hebdo,Consommé ($),Hors PC (pts),% fin,Plafond ($),Plafond sortie (jetons),'
      + 'Consommé sortie (jetons)',
    '2026-11-15,Max 5x,"projeté (50 %, dont 4,5 pts hors de ce PC)",120.25,4.5,55,240,500000,250000',
  ]);

  const csvPlafEn = construireCsvPlafond(faireCtx('en', 'tout'));
  assert.equal(csvPlafEn.nomFichier, 'conso-tokens-weekly-cap.csv');
  assert.equal(csvPlafEn.nbLignes, 2);
  assert.equal(
    csvPlafEn.contenu.split('\r\n')[0],
    'Week,Plan,100 % weekly,Used ($),Off PC (pts),End %,Cap ($),Output cap (tokens),Output used (tokens)',
  );
  assert.match(csvPlafEn.contenu.split('\r\n')[1], /,95\.5,200000,$/, 'consommé absent : case vide, jamais 0');

  const csvFableFr = construireCsvPlafondFable(faireCtx('fr', '7'));
  assert.equal(csvFableFr.nomFichier, 'conso-tokens-plafond-fable.csv');
  assert.deepEqual(csvFableFr.contenu.split('\r\n'), [
    'Fenêtre,100 % Fable,Consommé ($),Plafond ($),Plafond sortie (jetons)',
    '2026-11-15,atteint,18.4,18.4,42000',
  ]);
  const csvFableEn = construireCsvPlafondFable(faireCtx('en', '7'));
  assert.equal(csvFableEn.nomFichier, 'conso-tokens-fable-cap.csv');
  assert.equal(
    csvFableEn.contenu.split('\r\n')[0],
    'Window,100 % Fable,Used ($),Cap ($),Output cap (tokens)',
  );

  // 4) construireCsvSessions : export complet (> 30 sessions filtrées, non tronqué) + formule neutralisée + tarif
  const trenteCinq = Array.from({ length: 35 }, (_, i) => ({
    session: `sess-${String(i).padStart(2, '0')}`,
    projet: i === 34 ? '=HYPERLINK("http://evil")' : 'app-web',
    jourFin: '2026-11-20',
    debut: '2026-11-20 10:00',
    modele: i === 34 ? 'Claude Futur' : 'Opus 5.5',
    appels: i + 1,
    sousAgents: i * 100,
    ctxMax: 30000,
    cout: 50 - i,
    jetons: 10000 + i,
    sansTarif: i === 34,
  }));
  const sessionsPreparees = vueClaude({ sessions: { status: 'ok', data: trenteCinq } }).sessions;
  const ctxSess = {
    langue: 'fr',
    periode: 'tout',
    dernierJour: () => '2026-11-20',
    tri: { champ: 'cout', sens: -1 },
    filtreSessions: { texte: '', projet: '', modele: '' },
    champ: () => 'cout',
    locale: () => 'fr-FR',
    nomDossier: d => String(d ?? ''),
    nomModele: m => m,
    annees: () => ['2026'],
    dateHeureParis: d => d.toISOString(),
    table: nom => (nom === 'sessions' ? sessionsPreparees : { status: 'ok', data: [] }),
  };
  const csvSess = construireCsvSessions(ctxSess);
  assert.equal(csvSess.nomFichier, 'conso-tokens-sessions.csv');
  assert.equal(csvSess.nbLignes, 35);
  const lignesSess = csvSess.contenu.split('\r\n');
  assert.equal(lignesSess.length, 36);
  assert.equal(
    lignesSess[0],
    'Session,Dossier,Début (UTC),Modèle,Tarif,Réponses,Sous-agents (jetons),Contexte max,Coût ($),Jetons',
  );
  // Dernière ligne (rang 35, hors top 30) présente, formule neutralisée, et réserve sur un coût partiel
  assert.equal(
    lignesSess[35],
    'sess-34,"\'=HYPERLINK(""http://evil"")",2026-11-20 10:00,Claude Futur,coût partiel,35,3400,30000,16,10034',
  );

  // 5) Synchronisation disabled des boutons [data-csv] et téléchargement hors-ligne avec BOM UTF-8
  const docAvant = globalThis.document;
  const blobAvant = globalThis.Blob;
  const urlAvant = globalThis.URL;
  const tablesAvant = etatApp.tables;
  const periodeAvant = etatApp.periode;
  const dernierAvant = etatApp.dernierJour;
  const filtreAvant = etatApp.filtreSessions;
  const langueAvant = etatApp.langue;

  const btnPlaf = { disabled: false };
  const btnFable = { disabled: false };
  const telechargements = [];
  const blobs = [];
  const creerElem = tag => ({
    tag, className: '', title: '', textContent: '', value: '', href: '', download: '',
    dataset: {}, style: {}, attrs: {}, enfants: [],
    setAttribute(k, v) { this.attrs[k] = String(v); },
    replaceChildren(...n) { this.enfants = [...n]; },
    append(...n) { this.enfants.push(...n); },
    addEventListener() {},
    click() { telechargements.push({ href: this.href, download: this.download }); },
    remove() { this.retire = true; },
  });
  globalThis.Blob = class FakeBlob {
    constructor(parties, opts) {
      this.parties = parties;
      this.opts = opts;
      blobs.push(this);
    }
  };
  globalThis.URL = {
    createObjectURL: () => 'blob:test-csv',
    revokeObjectURL: () => {},
  };
  globalThis.document = {
    body: { append() {} },
    createElement: creerElem,
    createTextNode: texte => ({ texte }),
    querySelectorAll(sel) {
      if (sel === '[data-csv="plafond"]') return [btnPlaf];
      if (sel === '[data-csv="plafondFable"]') return [btnFable];
      return [];
    },
  };
  try {
    regler('fr');
    etatApp.langue = 'fr';
    etatApp.periode = '7';
    etatApp.dernierJour = '2026-11-20';
    etatApp.filtreSessions = { texte: '', projet: '', modele: '' };
    etatApp.tables = {
      plafondsHebdo: { status: 'ok', data: plafondsHebdo },
      plafondsFable: { status: 'ok', data: [] },
    };
    dessinerTablePlafond(creerElem('tbody'), ctxApp);
    dessinerTablePlafondFable(creerElem('tbody'), ctxApp);
    assert.equal(btnPlaf.disabled, false);
    assert.equal(btnFable.disabled, true);

    // Export Fable vide → aucun téléchargement ; export plafond → BOM UTF-8 + nom de fichier FR
    exporterCsv('plafondFable');
    assert.equal(telechargements.length, 0);
    exporterCsv('plafond');
    assert.equal(telechargements.length, 1);
    assert.equal(telechargements[0].download, 'conso-tokens-plafond.csv');
    assert.equal(blobs[0].opts.type, 'text/csv;charset=utf-8');
    assert.ok(blobs[0].parties[0].startsWith('\uFEFFSemaine,Forfait,'));
  } finally {
    globalThis.document = docAvant;
    globalThis.Blob = blobAvant;
    globalThis.URL = urlAvant;
    etatApp.tables = tablesAvant;
    etatApp.periode = periodeAvant;
    etatApp.dernierJour = dernierAvant;
    etatApp.filtreSessions = filtreAvant;
    etatApp.langue = langueAvant;
    regler('fr');
  }
});
