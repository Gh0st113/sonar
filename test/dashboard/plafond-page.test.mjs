// Plafonds du forfait sur la page : tableau des semaines (états, tri, détail, lien avec le graphique) et nuages de
// points (dates de l'axe, défilement et vue d'ensemble), dessinés avec le vrai D3 dans un DOM minimal.
// Lancer : node --test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ctx as ctxPage, etat } from '../../plugin/dashboard/page/contexte.js';
import { LANGUES } from '../../plugin/dashboard/page/dico.js';
import {
  dessinerPentes, dessinerPlafond, dessinerPlafond5h, dessinerPlafondFable,
} from '../../plugin/dashboard/page/graphiques-plafonds.js';
import { libelles } from '../../plugin/dashboard/page/libelles.js';
import {
  dessinerTablePlafond, dessinerTablePlafondFable, trierPlafonds,
} from '../../plugin/dashboard/page/tableaux.js';
import { Noeud, chargerD3, creerDocument, sousLaDate } from './tests-dom.mjs';

let avant;
const regler = code => { etat.langue = libelles.langue = code; libelles.formats = LANGUES[code]; };
before(() => {
  avant = {
    document: globalThis.document, d3: globalThis.d3, requestAnimationFrame: globalThis.requestAnimationFrame,
  };
  globalThis.document = creerDocument();
  globalThis.d3 = chargerD3();
  globalThis.requestAnimationFrame = f => f();
});
beforeEach(() => { regler('fr'); etat.unite = 'usd'; });
after(() => Object.assign(globalThis, avant));

const ok = data => ({ status: 'ok', data });
const ligne = (semaine, champs) => ({
  semaine, etat: 'pasAtteint', pct: null, enCours: false, consomme: 100, consommeSortie: 1000, plafond: null,
  sortie: null, fourchetteMin: null, fourchetteMax: null, horsEstime: null, pctFin: null, coupeePremier: null,
  coupeeDepuis: null, borneBasse: null, borneBasseSortie: null, coutCredits: 0, forfait: 'Pro', promo: null, ...champs,
});
const LIGNES = [
  ligne('2026-11-15', { consomme: 220 }),
  ligne('2026-11-22', { etat: 'depasse', pct: 40, consomme: 100, borneBasse: 100 }),
  ligne('2026-11-29', { pct: 80, consomme: 320, plafond: 250, sortie: 3_000_000, horsEstime: 8.5, pctFin: 80 }),
  ligne('2026-12-20', {
    etat: 'atteint', enCours: true, consomme: 450, plafond: 500, sortie: 6_000_000, fourchetteMin: 480,
    fourchetteMax: 520, horsEstime: 15.5, pctFin: 100,
    coupeePremier: '2026-12-23T23:20', coupeeDepuis: '2026-12-20T10:00',
  }),
];
const RESETS = [
  { quand: '2026-12-23T23:20', type: 'all', note: 'bouton', semaine: '2026-12-20' },
  { quand: '2026-12-21T12:00', type: 'fable', note: '', semaine: '2026-12-20' },
];
const contexte = (tables, champs = {}) => Object.create(ctxPage, Object.getOwnPropertyDescriptors({
  source: 'claude', periode: 'tout', dernierJour: () => '2026-12-24', triPlafond: { champ: 'semaine', sens: -1 },
  table: nom => tables[nom] ?? { status: 'error', data: [] }, ...champs,
}));

function tableau(champs) {
  const carte = new Noeud('section'), graphe = new Noeud('div'), corps = new Noeud('tbody');
  carte.className = 'cc-card';
  carte.append(graphe, corps);
  const ctx = contexte({
    plafondsHebdo: ok(LIGNES), resets: ok(RESETS), forfaits: ok([]), promotions: ok([]),
  }, champs);
  dessinerPlafond(graphe, ctx);
  dessinerTablePlafond(corps, ctx);
  const lignes = corps.enfants.filter(n => n.className === 'cc-plafond-ligne');
  return { carte, corps, lignes, detail: i => corps.enfants[corps.enfants.indexOf(lignes[i]) + 1] };
}
const textes = noeud => noeud.enfants.map(n => n.textContent);

test('tableau : la semaine la plus récente en haut, état en deux mots, reset daté dans le fuseau de la page', () => {
  const { lignes } = tableau();
  assert.deepEqual(lignes.map(l => l.dataset.key), ['2026-12-20', '2026-11-29', '2026-11-22', '2026-11-15']);
  assert.deepEqual(lignes.map(l => l.querySelector('.cc-pastille').textContent),
    ['atteint', 'fini à 80 %', 'non mesurable', 'sans relevé']);
  // 23:20 UTC le 23 : le 24 à Paris
  assert.deepEqual(textes(lignes[0]).map(t => t.replace(/\s/g, ' ')),
    ['20 déc.en cours', 'atteint↺ reset le 24 déc.', '', '450 $', '500 $480 $ à 520 $', '≈ 15,5 pts']);
  assert.deepEqual(textes(lignes[3]).slice(3).map(t => t.replace(/\s/g, ' ')), ['220 $', '—', '—']);
  assert.equal(lignes[0].enfants.at(-1).className, 'cc-num cc-hide-narrow'); // hors PC, masqué sous 520 px
});

test('tableau : barre et trait du plafond à la même échelle pour toutes les lignes', () => {
  const { lignes } = tableau();
  const parts = lignes.map(l => ['conso', 'trait'].map(nom => {
    const n = l.querySelector(`.cc-plafond-${nom}`);
    return n && Math.round(Number.parseFloat(nom === 'trait' ? n.style.left : n.style.width));
  }));
  // Maximum : le plafond de 500 $
  assert.deepEqual(parts, [[90, 100], [64, 50], [20, null], [44, null]]);
});

test('tableau : tri par colonne dans les deux sens, valeurs inconnues toujours en bas', () => {
  const ctx = contexte({}), ordre = (champ, sens) => trierPlafonds(LIGNES, { champ, sens }, ctx)
    .map(r => r.semaine.slice(5));
  assert.deepEqual(ordre('consomme', -1), ['12-20', '11-29', '11-15', '11-22']);
  assert.deepEqual(ordre('consomme', 1), ['11-22', '11-15', '11-29', '12-20']);
  assert.deepEqual(ordre('plafond', 1), ['11-29', '12-20', '11-22', '11-15']);
  assert.deepEqual(ordre('plafond', -1), ['12-20', '11-29', '11-22', '11-15']);
  assert.deepEqual(ordre('etat', 1), ['11-29', '12-20', '11-22', '11-15']);
  assert.deepEqual(ordre('horsPC', -1), ['12-20', '11-29', '11-22', '11-15']);
  assert.deepEqual(ordre('semaine', 1), ['11-15', '11-22', '11-29', '12-20']);
});

test('tableau : la ligne ouvre son détail, encore ouvert après un nouveau dessin', () => {
  let { lignes, detail } = tableau();
  const bouton = lignes[0].querySelector('button');
  assert.deepEqual([detail(0).hidden, bouton.getAttribute('aria-expanded')], [true, 'false']);
  assert.equal(bouton.getAttribute('aria-controls'), detail(0).id);
  lignes[0].ecouteurs.click({ detail: 1 });
  assert.deepEqual([detail(0).hidden, bouton.getAttribute('aria-expanded')], [false, 'true']);
  const lu = detail(0).textContent.replace(/\s/g, ' ');
  assert.match(lu, /reset complet déclaré.*24 décembre à 0 h 20 \(bouton\)/);
  assert.doesNotMatch(lu, /Fable/);
  assert.match(lu, /Segment retenu depuis20 déc\., 11:00/);
  assert.match(lu, /Fourchette du plafond480 \$ à 520 \$/);
  assert.match(lu, /Plafond en jetons de sortie6 M/);
  assert.match(lu, /≈ 15,5 pts sur 100 %/);
  ({ lignes, detail } = tableau());
  assert.equal(detail(0).hidden, false);
  lignes[0].ecouteurs.click({ detail: 1 });
  assert.equal(detail(0).hidden, true);
  assert.match(detail(2).textContent.replace(/\s/g, ' '),
    /100 % hebdopas atteint \(projection à 40 % dépassée\).*Plafondau moins 100 \$/);
});

test('tableau : une sélection de texte bloque le clic de souris, pas le clavier', t => {
  const { lignes, detail } = tableau();
  globalThis.getSelection = () => 'texte copié';
  t.after(() => { delete globalThis.getSelection; });
  lignes[1].ecouteurs.click({ detail: 1 });
  assert.equal(detail(1).hidden, true);
  lignes[1].ecouteurs.click({ detail: 0 });
  assert.equal(detail(1).hidden, false);
  lignes[1].ecouteurs.click({ detail: 0 });
});

test('pastille d\'état : chaque état a la sienne, dans les deux langues', () => {
  const cas = [
    [{ etat: 'plein' }, 'atteint', 'reached'], [{ etat: 'projete', pct: 40 }, 'à 40 %', 'at 40 %'],
    [{ etat: 'enCours', pct: null }, 'en cours', 'in progress'], [{ etat: 'enCours', pct: 8 }, 'à 8 %', 'at 8 %'],
    [{ etat: 'pasAtteint', pct: null }, 'sans relevé', 'no reading'],
    [{ etat: 'pasAtteint', pct: 56 }, 'fini à 56 %', 'ended at 56 %'],
    [{ etat: 'depasse', pct: 62 }, 'non mesurable', 'not measurable'], [{ etat: 'reset' }, 'reset', 'reset'],
    [{ statut: 'atteint (ancien export)' }, 'atteint (ancien export)', 'atteint (ancien export)'],
  ];
  for (const [r, fr, en] of cas) {
    regler('fr');
    assert.equal(libelles.etatHebdo(r).texte, fr);
    regler('en');
    assert.equal(libelles.etatHebdo(r).texte, en);
  }
});

test('tableau en jetons : jetons de sortie dans les colonnes, dollars dans le détail', () => {
  etat.unite = 'jetons';
  const { lignes, detail } = tableau();
  assert.deepEqual(textes(lignes[0]).slice(3, 5).map(t => t.replace(/\s/g, ' ')),
    ['1 k', '6 M5,8 M à 6,2 M']); // semaine coupée par un reset : 480 et 520 × 6 M ÷ 500
  assert.match(detail(0).textContent.replace(/\s/g, ' '), /Plafond en \$500 \$.*Consommé en \$450 \$/);
});

test('fourchette sous le plafond : convertie en jetons comme lui, absente si elle ne dit rien de plus', () => {
  const lire = (champs, unite, langue = 'fr') => {
    regler(langue);
    etat.unite = unite;
    const corps = new Noeud('tbody');
    dessinerTablePlafond(corps, contexte({ plafondsHebdo: ok([ligne('2026-11-29', champs)]) }));
    const [rangee, detail] = corps.enfants;
    return [textes(rangee)[4], detail.textContent].map(t => t.replace(/\s/g, ' '));
  };
  const base = { plafond: 200, sortie: 1_000_000, fourchetteMin: 190, fourchetteMax: 220 };
  const cas = [
    ['190 et 220 × 1 M ÷ 200', {}, '200 $190 $ à 220 $', '1 M950 k à 1,1 M'],
    ['promotion', { plafond: 300, sortie: 1_500_000, fourchetteMin: 285, fourchetteMax: 315, promo: 1.5 },
      '300 $285 $ à 315 $', '1,5 M1,4 M à 1,6 M'],
    ['borne haute inconnue', { fourchetteMax: null }, '200 $190 $ à ?', '1 M950 k à ?'],
    ['bornes écrites pareil en jetons', { sortie: 1_200_000, fourchetteMin: 199, fourchetteMax: 201 },
      '200 $199 $ à 201 $', '1,2 M'],
    ['bornes écrites pareil en dollars', { sortie: 1_100_000, fourchetteMin: 199.8, fourchetteMax: 200.2 },
      '200 $', '1,1 M'],
    ['jetons entiers : 80 × 1 000 ÷ 95 = 842,1', { plafond: 95, sortie: 1000, fourchetteMin: 80, fourchetteMax: 99 },
      '95 $80 $ à 99 $', '1 k842 à 1 k'],
    ['plafond en jetons absent', { sortie: null }, '200 $190 $ à 220 $', '—'],
    ['plafond de 0 jeton', { sortie: 0 }, '200 $190 $ à 220 $', '0'],
    ['plafond en dollars absent', { plafond: null }, '—', '1 M'],
    ['plafond à 0 $', { plafond: 0 }, '0 $', '1 M'],
    ['sans fourchette', { fourchetteMin: null, fourchetteMax: null }, '200 $', '1 M'],
  ];
  for (const [nom, champs, usd, jetons] of cas) {
    assert.equal(lire({ ...base, ...champs }, 'usd')[0], usd, nom);
    assert.equal(lire({ ...base, ...champs }, 'jetons')[0], jetons, nom);
  }
  assert.equal(lire(base, 'jetons', 'en')[0], '1M950K to 1.1M');
  // Le détail garde les dollars, même quand la ligne se tait
  assert.match(lire({ ...base, ...cas[3][1] }, 'jetons')[1], /Fourchette du plafond199 \$ à 201 \$/);
});

// Semaine du 20 décembre coupée le 23 à 16 h 10, heure de Paris : 90 $ sur 120 $ atteints, puis 60 $ sur 200 $
const partie = (debutPartie, champs) => ligne('2026-12-20', { debutPartie, etat: 'pasAtteint', ...champs });
const PARTIES = [
  partie('2026-12-20T10:00', {
    etat: 'atteint', consomme: 90, consommeSortie: 900_000, plafond: 120, sortie: 1_200_000, horsEstime: 25,
    pctFin: 100, fourchetteMin: 118, fourchetteMax: 122, promo: 'mixte',
  }),
  partie('2026-12-23T15:10', {
    etat: 'projete', enCours: true, pct: 30, consomme: 60, consommeSortie: 600_000, plafond: 200, sortie: 2_000_000,
    promo: 'pure', multiplicateur: 2,
  }),
];
const COUPEE = ligne('2026-12-20', {
  etat: 'atteint', enCours: true, consomme: 150, consommeSortie: 1_500_000, plafond: 120, sortie: 1_200_000,
  horsEstime: 25, pctFin: 100, coupeePremier: '2026-12-23T15:10', coupeeDepuis: '2026-12-20T10:00', parties: PARTIES,
});
const RESETS_COUPEE = [{ ...RESETS[0], quand: '2026-12-23T15:10' }];
const propre = t => t.replace(/\s/g, ' ');
function lireCoupee(r = COUPEE, autres = [], champs = {}) {
  const corps = new Noeud('tbody');
  dessinerTablePlafond(corps, contexte({ plafondsHebdo: ok([...autres, r]), resets: ok(RESETS_COUPEE) }, champs));
  return corps.enfants;
}

test('semaine coupée : total en tête, puis une jauge par compteur, dans les deux unités et les deux langues', () => {
  const lire = () => lireCoupee().slice(0, 3).map(l => textes(l).map(propre));
  assert.deepEqual(lire(), [
    ['20 déc.en cours', '2 compteurs', '', '150 $au total', '', ''],
    ['avant le reset du 23 déc.', 'atteint', '', '90 $', '120 $118 $ à 122 $', '≈ 25 pts'],
    ['depuis le reset du 23 déc.', 'à 30 %', '', '60 $', '200 $', '—'],
  ]);
  // Échelle : le plus haut plafond, 200 $, pas le total ; la tête n'a pas de jauge
  const rangees = lireCoupee(), jauge = l => l.querySelector('.cc-plafond-conso')?.style.width;
  assert.deepEqual(rangees.slice(0, 3).map(jauge), [undefined, '45%', '30%']);
  etat.unite = 'jetons';
  regler('en');
  assert.deepEqual(lire().map(l => [l[0], l[1], l[3], l[4]]), [
    ['Dec 20in progress', '2 counters', '1.5Min total', ''],
    ['before the reset on Dec 23', 'reached', '900K', '1.2M'],
    ['since the reset on Dec 23', 'at 30 %', '600K', '2M'],
  ]);
});

test('semaine coupée : un clic sur une partie ouvre le détail, la semaine d\'abord, puis chaque compteur', () => {
  const rangees = lireCoupee(), detail = rangees[3];
  assert.equal(rangees.length, 4);
  assert.equal(detail.hidden, true);
  rangees[2].ecouteurs.click({ detail: 1 });
  assert.equal(detail.hidden, false);
  rangees[0].ecouteurs.click({ detail: 1 });
  assert.equal(detail.hidden, true);
  const lu = propre(detail.textContent);
  assert.match(lu, new RegExp('^reset complet déclaré.*23 décembre à 16 h 10.*Consommé \\(sortie\\)1,5 M.*ForfaitPro'
    + 'avant le reset du 23 déc\\..*atteint.*118 \\$ à 122 \\$.*≈ 25 pts sur 100 %.*promo partielle'
    + 'depuis le reset du 23 déc\\..*projeté \\(30 %\\).*promo ×2$'));
  assert.doesNotMatch(lu, /Segment retenu/);
  assert.equal(lu.split('Forfait').length, 2, 'le forfait une seule fois');
});

test('semaine coupée : crédits Fable en tête, noms de trois parties, année, export d\'avant les parties', () => {
  const credits = { ...COUPEE, consomme: 190, coutCredits: 40, sortieCredits: 400_000 };
  assert.equal(propre(textes(lireCoupee(credits)[0])[3]), '190 $au totaldont Fable sur crédits 40 $');
  const noms = parties => lireCoupee({ ...COUPEE, parties }).slice(1, -1).map(l => propre(textes(l)[0]));
  // Deux resets le même jour : l'heure les distingue
  const troisieme = { ...PARTIES[1], debutPartie: '2026-12-23T20:00' };
  const [un, deux, trois] = noms([PARTIES[0], { ...PARTIES[1], enCours: false }, troisieme]);
  assert.match(un, /^avant le reset du 23 déc\..*16:10$/);
  assert.match(deux, /^du 23 déc\..*16:10 au 23 déc\..*21:00$/);
  assert.match(trois, /^depuis le reset du 23 déc\..*21:00$/);
  const janvier = noms([PARTIES[0], { ...PARTIES[1], enCours: false, debutPartie: '2027-01-02T09:00' }]);
  assert.match(janvier[1], /^après le reset du 2 janv\. 2027$/);
  // 23:30 UTC le 31 décembre : déjà 2027 à Paris
  const minuit = [{ ...PARTIES[0], debutPartie: '2026-12-27T10:00' },
    { ...PARTIES[1], enCours: false, debutPartie: '2026-12-31T23:30' }];
  assert.match(noms(minuit)[0], /^avant le reset du 1.* janv\. 2027$/);
  regler('en');
  assert.match(noms([PARTIES[0], { ...PARTIES[1], enCours: false }, troisieme])[1], /^from Dec 23.* to Dec 23/);
  assert.equal(noms([PARTIES[0], { ...PARTIES[1], enCours: false }])[1], 'after the reset on Dec 23');
  regler('fr');
  const { parties: _, ...ancienne } = COUPEE;
  const [seule, detail, ...reste] = lireCoupee(ancienne);
  assert.deepEqual([textes(seule).map(propre).slice(1, 5), reste.length],
    [['atteint↺ reset le 23 déc.', '', '150 $', '120 $'], 0]);
  assert.match(propre(detail.textContent), /Segment retenu depuis/);
});

test('semaine coupée : l\'infobulle du graphique donne chaque compteur, puis le total de la semaine', () => {
  const lire = r => {
    const el = new Noeud('div');
    dessinerPlafond(el, contexte({
      plafondsHebdo: ok([r]), resets: ok(RESETS_COUPEE), forfaits: ok([]), promotions: ok([]),
    }));
    const zone = el.querySelectorAll('[data-semaine]').at(-1);
    zone.ecouteurs.pointermove.call(zone, {});
    return el.querySelector('.cc-tip').enfants.map(n => propre(n.textContent));
  };
  assert.deepEqual(lire(COUPEE).slice(1), [
    'avant le reset du 23 déc. : atteint · 90 $ / 120 $ · plafond indicatif : promo partielle',
    'Hors PC (repéré) : ≈ 25 pts sur 100 %',
    'depuis le reset du 23 déc. : à 30 % · 60 $ / 200 $ · promo ×2',
    'Forfait : Pro', 'Consommé : 150 $',
  ]);
  etat.unite = 'jetons';
  assert.match(lire(COUPEE)[1], /900 k \/ 1,2 M/);
});

test('fourchette incertaine sans bornes : aucune ligne dans le détail', () => {
  const detail = lireCoupee(ligne('2026-12-20', { fourchetteIncertaine: true }))[1];
  assert.doesNotMatch(detail.textContent, /Fourchette|incertaine/);
});

test('semaine coupée : triée sur la plus haute valeur écrite dans ses lignes', () => {
  const autre = ligne('2026-12-13', { pct: 50, plafond: 150, horsEstime: 10, pctFin: 50 });
  // La ligne de la semaine passerait derrière l'autre : seules ses parties la mettent devant
  const coupee = { ...COUPEE, plafond: null, horsEstime: 5, etat: 'projete', pct: 10, pctFin: 10 };
  for (const champ of ['plafond', 'horsPC', 'etat', 'consomme']) {
    const ctx = contexte({}), trier = sens => trierPlafonds([autre, coupee], { champ, sens }, ctx);
    assert.deepEqual(trier(-1).map(r => r.semaine), ['2026-12-20', '2026-12-13'], champ);
    assert.deepEqual(trier(1).map(r => r.semaine), ['2026-12-13', '2026-12-20'], champ);
  }
});

// Fenêtre Fable du 20 décembre, inventée : 50 $ atteints, puis 30 $ à 40 % (75 $ projetés)
const compteurFable = champs => ({
  semaine: '2026-12-20', debutFenetre: '2026-12-20T10:00', etat: 'atteint', pct: null, enCours: false, plafond: 50,
  sortie: 500_000, promo: null, multiplicateur: null, consomme: 50, consommeSortie: 500_000, borneBasse: null,
  borneBasseSortie: null, ...champs,
});
const FENETRE = compteurFable({
  enCours: true, consomme: 80, consommeSortie: 800_000, coupeePremier: '2026-12-23T15:10',
  coupeeDepuis: '2026-12-20T10:00', parties: [
    compteurFable({ debutPartie: '2026-12-20T10:00' }),
    compteurFable({
      debutPartie: '2026-12-23T15:10', etat: 'projete', pct: 40, enCours: true, consomme: 30, consommeSortie: 300_000,
      plafond: 75, sortie: 750_000,
    }),
  ],
});
const SEULE = compteurFable({ semaine: '2026-12-13', debutFenetre: '2026-12-13T10:00', parties: [] });

test('tableau Fable, fenêtre coupée : total en tête, puis une ligne par compteur', () => {
  const lire = (...fenetres) => {
    const corps = new Noeud('tbody');
    dessinerTablePlafondFable(corps, contexte({ plafondsFable: ok(fenetres) }));
    return corps.enfants.map(l => textes(l).map(propre));
  };
  const attendu = [
    ['2026-12-20', '2 compteurs', '80 $au total', '', ''],
    ['avant le reset du 23 déc.', 'atteint', '50 $', '50 $', '500 k'],
    ['depuis le reset du 23 déc.', 'à 40 %', '30 $', '75 $', '750 k'],
  ];
  const seule = ['2026-12-13', 'atteint', '50 $', '50 $', '500 k'];
  assert.deepEqual(lire(SEULE, FENETRE), [seule, ...attendu]);
  etat.unite = 'jetons';
  assert.deepEqual(lire(FENETRE), attendu, 'le consommé du tableau reste en dollars');
  regler('en');
  const [, muette] = FENETRE.parties;
  const sansPlafond = {
    ...muette, etat: 'pasAtteint', pct: null, enCours: false, plafond: null, sortie: null, promo: 'pure',
    multiplicateur: 2,
  };
  assert.deepEqual(lire({ ...FENETRE, parties: [FENETRE.parties[0], sansPlafond] }), [
    ['2026-12-20', '2 counters', '$80in total', '', ''],
    ['before the reset on Dec 23', 'reached', '$50', '$50', '500K'],
    ['after the reset on Dec 23', 'no readingpromo ×2', '$30', '', ''],
  ]);
  regler('fr');
  const { parties: _, ...ancienne } = FENETRE;
  assert.match(lire(ancienne)[0][1], /coupée par un reset le 23 déc.*segment retenu/, 'export d\'avant les parties');
});

test('graphique Fable, fenêtre coupée : une barre et un plafond par compteur dans l\'unité choisie, et ↺', () => {
  globalThis.document.getElementById = () => null; // sans la carte, que ce dessin affiche ou masque
  const lire = (...fenetres) => {
    const carte = new Noeud('section'), el = new Noeud('div'), legende = new Noeud('span');
    carte.className = 'cc-card';
    legende.setAttribute('data-reset-legende', '');
    carte.append(legende, el);
    dessinerPlafondFable(el, contexte({ plafondsFable: ok(fenetres), promotions: ok([]) }));
    const noeuds = el.tous(), zone = noeuds.filter(n => n.ecouteurs?.pointermove).at(-1);
    zone.ecouteurs.pointermove.call(zone, {});
    const reperes = noeuds.filter(n => n.tagName === 'text' && n.textContent.startsWith('↺'));
    sousLaDate(noeuds, reperes);
    return {
      hauteurs: noeuds.filter(n => n.tagName === 'rect' && n.getAttribute('fill') === 'var(--cc-serie-0)')
        .map(n => Number(n.getAttribute('height'))),
      points: noeuds.filter(n => n.tagName === 'circle').length,
      courbes: noeuds.filter(n => n.tagName === 'path' && n.getAttribute('stroke') === 'var(--cc-serie-0)')
        .map(n => n.getAttribute('d').split('L').map(p => Number.parseFloat(p.replace('M', '')))),
      reperes: reperes.length,
      legende: !legende.hidden, bulle: el.querySelector('.cc-tip').enfants.slice(1).map(n => propre(n.textContent)),
    };
  };
  const { hauteurs, bulle, courbes, ...reste } = lire(SEULE, FENETRE);
  assert.equal(courbes.length, 1);
  assert.equal(courbes[0].length, 3, 'la courbe passe par chaque compteur');
  assert.deepEqual(courbes[0], courbes[0].toSorted((a, b) => a - b), 'dans l\'ordre');
  assert.deepEqual(reste, { points: 3, reperes: 1, legende: true });
  assert.equal(hauteurs.length, 3);
  assert.ok(Math.abs(hauteurs[1] / hauteurs[2] - 50 / 30) < 0.01, 'barres de 50 $ et 30 $');
  assert.deepEqual(bulle, [
    'avant le reset du 23 déc. : atteint · 50 $ / 50 $', 'depuis le reset du 23 déc. : à 40 % · 30 $ / 75 $',
    'Consommé : 80 $',
  ]);
  etat.unite = 'jetons';
  assert.deepEqual(lire(FENETRE).bulle, [
    'avant le reset du 23 déc. : atteint · 500 k / 500 k', 'depuis le reset du 23 déc. : à 40 % · 300 k / 750 k',
    'Consommé (sortie) : 800 k', 'Consommé en $ : 80 $',
  ]);
  etat.unite = 'usd';
  // Plafond inconnu : pas de point ; « au moins » le compteur le plus coûteux, sauf 0 $, qui ne dirait rien
  const inconnu = champs => compteurFable({ plafond: null, sortie: null, etat: 'pasAtteint', pct: 40, ...champs });
  const ailleurs = lire({ ...FENETRE, parties: [
    inconnu({ debutPartie: '2026-12-20T10:00', consomme: 0, borneBasse: 30 }), FENETRE.parties[1],
  ] });
  assert.equal(ailleurs.points, 1);
  assert.equal(ailleurs.bulle[0], 'avant le reset du 23 déc. : fini à 40 % · 0 $ / au moins 30 $');
  for (const [borneBasse, attendu] of [[0, false], [0.4, true]]) {
    const { bulle: lue } = lire(inconnu({ consomme: borneBasse, borneBasse, parties: [] }));
    assert.equal(lue.some(l => l.includes('au moins')), attendu, lue.join(' | '));
    const detail = lireCoupee(ligne('2026-12-20', { borneBasse }))[1];
    assert.equal(detail.textContent.includes('au moins'), attendu);
  }
  const entiere = lire(SEULE);
  assert.deepEqual([entiere.hauteurs.length, entiere.points, entiere.reperes, entiere.legende], [1, 1, 0, false]);
  assert.deepEqual(entiere.bulle, ['100 % Fable : atteint', 'Consommé : 50 $', 'Plafond : 50 $']);
  const { parties: _, ...ancienne } = FENETRE;
  const vieille = lire(ancienne);
  assert.match(vieille.bulle[0], /coupée par un reset le/);
  assert.deepEqual([vieille.hauteurs.length, vieille.points], [1, 1]);
});

test('crédits Fable : dans l\'unité du consommé juste au-dessus, tableau et infobulle', () => {
  const lire = (champs, unite, langue = 'fr') => {
    regler(langue);
    etat.unite = unite;
    const graphe = new Noeud('div'), corps = new Noeud('tbody');
    const ctx = contexte({
      plafondsHebdo: ok([ligne('2026-12-13', champs)]), resets: ok([]), forfaits: ok([]), promotions: ok([]),
    });
    dessinerPlafond(graphe, ctx);
    dessinerTablePlafond(corps, ctx);
    const zone = graphe.querySelectorAll('[data-semaine]').at(-1);
    zone.ecouteurs.pointermove.call(zone, {});
    const lignes = noeuds => noeuds.map(n => n.textContent.replace(/\s/g, ' '))
      .filter(l => /Fable|Consommé|Used/.test(l));
    return {
      bulle: lignes(graphe.querySelector('.cc-tip').enfants),
      detail: lignes(corps.enfants[1].querySelector('dl').enfants),
    };
  };
  const avec = { coutCredits: 40, sortieCredits: 500 };
  assert.deepEqual(lire(avec, 'usd'), {
    bulle: ['Consommé : 100 $', 'dont Fable sur crédits : 40 $'],
    detail: ['Consommé (sortie)1 k', 'dont Fable sur crédits40 $ (500 jetons de sortie)'],
  });
  assert.deepEqual(lire(avec, 'jetons'), {
    bulle: ['Consommé (sortie) : 1 k', 'dont Fable sur crédits : 500', 'Consommé en $ : 100 $'],
    detail: ['Consommé en $100 $', 'dont Fable sur crédits40 $ (500 jetons de sortie)'],
  });
  const un = lire({ ...avec, sortieCredits: 1 }, 'usd', 'en');
  assert.equal(un.detail[1], 'incl. Fable on credits$40 (1 output token)');
  // Crédits sans jeton de sortie, export sans ces jetons, aucun crédit
  assert.equal(lire({ ...avec, sortieCredits: 0 }, 'usd').detail[1], 'dont Fable sur crédits40 $ (0 jeton de sortie)');
  assert.equal(lire({ ...avec, sortieCredits: 0 }, 'jetons').bulle.length, 2);
  assert.equal(lire({ coutCredits: 40 }, 'usd').detail[1], 'dont Fable sur crédits40 $');
  assert.deepEqual([lire({}, 'usd').bulle.length, lire({}, 'usd').detail.length], [1, 1]);
});

test('tableau : survoler une ligne surligne la même semaine sur le graphique, et elle seule', () => {
  const { carte, lignes } = tableau();
  const surlignees = () => carte.querySelectorAll('[data-semaine]')
    .filter(n => n.className.includes('cc-semaine-survolee')).map(n => n.dataset.semaine);
  lignes[1].ecouteurs.pointerenter();
  assert.deepEqual(surlignees(), ['2026-11-29']);
  lignes[1].ecouteurs.pointerleave();
  assert.deepEqual(surlignees(), []);
});

test('infobulle du plafond : le reset porte l\'année quand la période en couvre deux', () => {
  const el = new Noeud('div');
  const coupee = { coupeePremier: '2027-01-05T12:00', coupeeDepuis: '2027-01-05T12:00' };
  dessinerPlafond(el, contexte({
    plafondsHebdo: ok([ligne('2026-12-27'), ligne('2027-01-03', coupee)]), forfaits: ok([]), promotions: ok([]),
  }, { dernierJour: () => '2027-01-08' }));
  const zone = el.querySelectorAll('[data-semaine]').at(-1);
  zone.ecouteurs.pointermove.call(zone, {});
  assert.match(el.querySelector('.cc-tip').textContent, /coupée par un reset le 5 janv\. 2027/);
});

const jourPlus = (debut, n) => new Date(Date.parse(`${debut}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
function nuage(dessiner, nbJours, largeur = 1000, puis = () => {}) {
  const carte = new Noeud('section'), el = new Noeud('div'), apercu = new Noeud('div');
  carte.className = 'cc-card';
  apercu.setAttribute('data-apercu-nuage', '');
  el.clientWidth = largeur;
  carte.racine = true; // affichée : la vue d'ensemble ne suit pas un dessin retiré de la page
  carte.append(el, apercu);
  const jours = Array.from({ length: nbJours }, (_, i) => jourPlus('2026-08-25', i));
  dessiner(el, contexte({
    pentes: ok(jours.map(j => ({
      debut: `${j}T08:00`, fin: `${j}T14:00`, plafond: 200, heures: 6, ecart: 10, promo: null, silence: false,
    }))),
    plafonds5h: ok(jours.map(j => ({ moment: `${j}T14:00`, etat: 'atteint', plafond: 40, sortie: 1000, promo: null }))),
    promotions: ok([]),
  }, { dernierJour: () => jours.at(-1) }));
  const svg = el.querySelector('.cc-defil').enfants[0];
  puis({ el, apercu });
  const dates = svg.enfants[2].querySelectorAll('.tick').map(n => (
    { x: Number(/\(([\d.]+)/.exec(n.getAttribute('transform'))[1]), texte: n.textContent }));
  const cadre = el.querySelector('.cc-defil');
  return { apercu, dates, cadre, largeurSvg: Number(svg.getAttribute('viewBox').split(' ')[2]) };
}

for (const [nom, dessiner] of [['pentes', dessinerPentes], ['fenêtres de 5 h', dessinerPlafond5h]]) {
  test(`${nom} : dates ni coupées ni collées, la plus récente toujours écrite`, () => {
    for (const [nbJours, largeur] of [[1, 1000], [7, 1000], [30, 1000], [7, 320], [120, 320], [120, 1000]]) {
      const { dates, largeurSvg } = nuage(dessiner, nbJours, largeur), cas = `${nbJours} j, ${largeur} px`;
      assert.ok(dates.length > 0, cas);
      assert.equal(new Set(dates.map(d => d.texte)).size, dates.length, `${cas} : date répétée`);
      const dernier = new Date(`${jourPlus('2026-08-25', nbJours - 1)}T00:00:00Z`);
      assert.equal(dates.at(-1).texte, ctxPage.dateCourteUTC(dernier), cas);
      assert.ok(dates.at(-1).x + 26 <= largeurSvg, `${cas} : dernière date coupée`);
      assert.ok(dates[0].x - 26 >= 48, `${cas} : première date sur l'axe`);
      dates.slice(1).forEach((d, i) => assert.ok(d.x - dates[i].x >= 60, `${cas} : dates collées`));
    }
  });

  test(`${nom} : vue d'ensemble seulement si le graphique défile`, () => {
    assert.equal(nuage(dessiner, 7).apercu.hidden, true);
    const { apercu, largeurSvg } = nuage(dessiner, 120);
    assert.equal(apercu.hidden, false);
    assert.ok(largeurSvg > 2600);
    assert.match(apercu.textContent, /Vue d’ensemble · 120 jours/);
    assert.equal(apercu.querySelectorAll('circle').length, 120);
    assert.ok(Number.parseFloat(apercu.querySelector('.cc-heures-apercu-cadre').style.width) < 40);
  });

  test(`${nom} : table devenue illisible, la vue d'ensemble disparaît avec le graphique`, () => {
    const { apercu } = nuage(dessiner, 120, 1000, ({ el }) => dessiner(el, contexte({})));
    assert.deepEqual([apercu.hidden, apercu.enfants.length], [true, 0]);
  });

  test(`${nom} : la piste ne suit que le bouton principal`, () => {
    const { apercu, cadre } = nuage(dessiner, 120);
    const piste = apercu.querySelector('.cc-heures-apercu-piste');
    cadre.scrollWidth = 2700;
    piste.ecouteurs.pointerdown({ button: 2, clientX: 900 });
    assert.equal(cadre.scrollLeft, 1000); // position d'ouverture
    piste.getBoundingClientRect = () => ({ left: 0, width: 1000 });
    piste.ecouteurs.pointerdown({ button: 0, clientX: 0 });
    assert.equal(cadre.scrollLeft, 0);
  });
}
