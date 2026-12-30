// Resets déclarés sur le graphique des tendances : chaque échelle (jours, semaines, mois) doit les montrer, au
// dessin, en légende ou au survol. La refonte de la 0.10.0 les avait fait disparaître de la vue par défaut sans
// qu'aucun test échoue : ici le vrai D3 dessine dans un DOM réduit au strict nécessaire.
// Lancer : node --test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { vueClaude } from '../../plugin/dashboard/page/claude.js';
import { ctx as ctxPage, etat } from '../../plugin/dashboard/page/contexte.js';
import { LANGUES } from '../../plugin/dashboard/page/dico.js';
import { dernierJourDonnees, premierJourDonnees } from '../../plugin/dashboard/page/donnees.js';
import { dessinerPlafond } from '../../plugin/dashboard/page/graphiques-plafonds.js';
import { dessinerTendances } from '../../plugin/dashboard/page/graphiques-tendances.js';
import { libelles } from '../../plugin/dashboard/page/libelles.js';
import { Noeud, chargerD3, creerDocument, sousLaDate } from './tests-dom.mjs';

const LEGENDES = ['cycle', 'precis', 'fable', 'complet', 'semaine'].map(nom => `cc-reset-${nom}`);
let avant, legende;
before(() => {
  // La page suit la langue du système, anglais sur GitHub : les phrases attendues ici sont en français
  etat.langue = libelles.langue = 'fr';
  libelles.formats = LANGUES.fr;
  avant = {
    document: globalThis.document, d3: globalThis.d3, requestAnimationFrame: globalThis.requestAnimationFrame,
  };
  globalThis.requestAnimationFrame = () => {}; // défilement des longues périodes : rien à en vérifier ici
  legende = new Noeud('div');
  globalThis.document = creerDocument(s => (
    s.startsWith('#legJours ') ? legende.querySelectorAll(s.slice(10)) : []));
  globalThis.d3 = chargerD3();
});
after(() => Object.assign(globalThis, avant));

const ok = data => ({ status: 'ok', data });
const detail = (jour, semaine) => ({
  jour, semaine, modele: 'Opus 5.6', appels: 1, cout: 10, jetons: 100, entree: 5, ecritureCache: 5, lectureCache: 80,
  sortie: 10, sansTarif: false,
});
// Cycle par défaut (dimanche 10 h UTC). 23:30 UTC le 30 novembre = 00:30 à Paris le 1er décembre.
const RESETS = [
  { quand: '2026-11-18T17:20', type: 'all', note: 'bouton', semaine: '2026-11-15' },
  { quand: '2026-11-19T12:00', type: 'fable', note: '', semaine: '2026-11-15' },
  { quand: '2026-11-30T23:30', type: 'hebdo', note: 'nuit', semaine: '2026-11-29' },
];
// Abscisse attendue dans un cadre de 1000 px, marges de 54 et 22 : rang de la colonne, plus une fraction de colonne
const abscisse = (rang, fraction, nb) => 54 + (rang + fraction) * (1000 - 54 - 22) / nb;
const proche = (noeud, nom, attendu) => {
  const lu = Number(noeud.getAttribute(nom));
  assert.ok(Math.abs(lu - attendu) < 1e-6, `${nom} : ${lu} au lieu de ${attendu}`);
};
function dessiner(grain, {
  resets = RESETS, source = 'claude', anciens = [], largeur = 1000, modele = '', jours = [],
} = {}) {
  legende.replaceChildren(...LEGENDES.map(classe => {
    const n = new Noeud('span');
    n.className = classe;
    n.hidden = true;
    return n;
  }));
  const tables = vueClaude({
    details: ok([...anciens, detail('2026-11-16', '2026-11-15'), detail('2026-11-18', '2026-11-15'),
      detail('2026-11-24', '2026-11-22'), detail('2026-12-02', '2026-11-29')]),
    jours: ok(jours), sessions: ok([]), resets: ok(resets),
    semaines: ok(['2026-11-15', '2026-11-22', '2026-11-29'].map(debut => (
      { debut, manque: debut === '2026-11-29' ? 'journaux absents' : '' }))),
    mois: ok(['2026-11', '2026-12'].map(mois => ({ mois, manque: '' }))),
  });
  const ctx = Object.create(ctxPage, Object.getOwnPropertyDescriptors({
    source, grain, periode: 'tout', filtreSessions: { modele },
    premierJour: () => premierJourDonnees(tables), dernierJour: () => dernierJourDonnees(tables),
    table: nom => tables[nom] ?? { status: 'error', data: [] },
  }));
  const el = new Noeud('div');
  el.clientWidth = largeur;
  dessinerTendances(el, ctx);
  const noeuds = el.tous();
  const survoler = i => {
    const zones = noeuds.filter(n => n.ecouteurs.pointermove);
    zones[i].ecouteurs.pointermove.call(zones[i], {});
    return el.querySelector('.cc-tip').textContent;
  };
  return {
    noeuds, survoler, marques: noeuds.filter(n => n.tagName === 'text' && n.textContent.startsWith('↺')),
    traits: noeuds.filter(n => n.tagName === 'line' && n.getAttribute('stroke') === 'var(--color-fg)'),
    legendes: legende.enfants.filter(n => !n.hidden).map(n => n.className),
  };
}

test('jours : un trait par reset déclaré, devant les barres et dans la couleur du texte', () => {
  const { noeuds, traits, marques, legendes, survoler } = dessiner('jours');
  assert.deepEqual(traits.map(t => [t.getAttribute('stroke-width'), t.getAttribute('stroke-dasharray')]).sort(),
    [['1.5', '6 3'], ['1.5', null], ['3', null]].sort());
  const derniereBarre = noeuds.findLastIndex(n => n.tagName === 'path' && /^M.*Q.*Z$/.test(n.getAttribute('d') ?? ''));
  assert.ok(derniereBarre > 0);
  for (const trait of traits) assert.ok(noeuds.indexOf(trait) > derniereBarre, 'trait caché par une barre');
  // Du 16 novembre au 2 décembre : 17 jours. À Paris : 18 novembre 18:20, et 1er décembre 00:30 (la veille en UTC)
  const trait = (epaisseur, pointille) => traits.find(t => (
    t.getAttribute('stroke-width') === epaisseur && t.getAttribute('stroke-dasharray') === pointille));
  proche(trait('3', null), 'x1', abscisse(2, (18 + 20 / 60) / 24, 17));
  proche(trait('1.5', null), 'x1', abscisse(15, 0.5 / 24, 17));
  assert.equal(marques.length, 0);
  assert.deepEqual(legendes, ['cc-reset-cycle', 'cc-reset-precis', 'cc-reset-fable', 'cc-reset-complet']);
  assert.match(survoler(2), /reset complet déclaré à 18.*20.*\(bouton\)/);
});

test('jours : aujourd\'hui a son contour et sa mention, au-dessus des traits et dans le cadre', t => {
  const enCours = noeuds => ({
    contour: noeuds.filter(n => n.getAttribute('class') === 'cc-en-cours'),
    mention: noeuds.filter(n => n.tagName === 'text' && n.textContent === 'en cours'),
  });
  // Dernier jour des données : le 2 décembre
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-02T15:00:00Z') });
  for (const source of ['claude', 'antigravity']) {
    const { noeuds } = dessiner('jours', { source }), { contour, mention } = enCours(noeuds);
    assert.deepEqual([contour.length, mention.length], [1, 1], source);
    proche(contour[0], 'x', abscisse(16, 0.5, 17) - 16);
    proche(mention[0], 'x', abscisse(16, 0.5, 17));
    const hautTraits = Math.min(...noeuds.filter(n => n.tagName === 'line' && n.getAttribute('stroke-width'))
      .map(n => Number(n.getAttribute('y1'))));
    const y = Number(mention[0].getAttribute('y'));
    assert.ok(y >= 12 && y <= Number(contour[0].getAttribute('y')) - 4, `${source} : mention à ${y}`);
    if (source === 'claude') assert.ok(y <= hautTraits - 8, `mention à ${y}, traits à partir de ${hautTraits}`);
    // « incomplète » reste réservée aux semaines et aux mois
    assert.ok(!noeuds.some(n => n.tagName === 'text' && n.textContent === 'incomplète'));
  }
  // 91 jours : colonnes de 10 px, contour sans toucher la voisine ; centré sur la barre, le mot sortirait du cadre
  const trimestre = enCours(dessiner('jours', { anciens: [detail('2026-09-03', '2026-08-30')] }).noeuds);
  assert.ok(Number(trimestre.contour[0].getAttribute('x')) >= abscisse(90, 0, 91));
  proche(trimestre.mention[0], 'x', 1000);
  assert.equal(trimestre.mention[0].getAttribute('text-anchor'), 'end');
  // Téléphone, puis deux ans : barres de 5 px, contour et mot toujours là
  for (const options of [{ largeur: 316, anciens: [detail('2026-11-03', '2026-11-01')] },
    { anciens: [detail('2024-12-02', '2024-12-01')] }]) {
    const { contour, mention } = enCours(dessiner('jours', options).noeuds);
    assert.deepEqual([contour.length, mention.length], [1, 1]);
  }
  // Modèle sans prix aujourd'hui, au sommet de l'échelle : son repère relève le contour, le mot reste au-dessus
  const inconnu = { ...detail('2026-12-02', '2026-11-29'), modele: 'Inconnu 1', cout: 0, sansTarif: true };
  const { noeuds } = dessiner('jours', { anciens: [inconnu] }), sansPrix = enCours(noeuds);
  assert.equal(noeuds.filter(n => n.getAttribute('class') === 'cc-vue-inconnu').length, 1);
  assert.ok(Number(sansPrix.mention[0].getAttribute('y')) <= Number(sansPrix.contour[0].getAttribute('y')) - 4);
  // Modèle choisi sans réponse aujourd'hui : ni contour vide ni mention
  const haiku = { ...detail('2026-11-17', '2026-11-15'), modele: 'Haiku 5.5' };
  const filtre = enCours(dessiner('jours', { anciens: [haiku], modele: 'Haiku 5.5' }).noeuds);
  assert.deepEqual([filtre.contour.length, filtre.mention.length], [0, 0], 'aucune réponse aujourd\'hui');
  t.mock.timers.setTime(Date.parse('2026-12-03T15:00:00Z'));
  const { contour, mention } = enCours(dessiner('jours').noeuds);
  assert.deepEqual([contour.length, mention.length], [0, 0], 'données arrêtées la veille');
});

test('jours sans journaux : bande orange, sans le mot « incomplète » des semaines et des mois', () => {
  const { noeuds } = dessiner('jours', { jours: [{ jour: '2026-11-17', manque: 'journaux absents' }] });
  const bandes = noeuds.filter(n => n.tagName === 'rect' && n.getAttribute('fill') === 'var(--color-warn)');
  assert.equal(bandes.length, 1);
  proche(bandes[0], 'x', abscisse(1, 0, 17));
  assert.ok(!noeuds.some(n => n.tagName === 'text' && n.textContent === 'incomplète'));
});

test('semaines : un repère ↺ par semaine coupée, légende et détail au survol', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-02T15:00:00Z'));
  const { noeuds, traits, marques, legendes, survoler } = dessiner('semaines');
  assert.deepEqual(marques.map(m => m.textContent), ['↺×2', '↺'], 'deux resets la même semaine : un seul repère');
  proche(marques[0], 'x', abscisse(0, 0.5, 3));
  proche(marques[1], 'x', abscisse(2, 0.5, 3));
  sousLaDate(noeuds, marques);
  assert.equal(traits.length, 0);
  assert.deepEqual(legendes, ['cc-reset-semaine']);
  assert.match(survoler(0), /reset complet déclaré.*18 novembre à 18.*20.*\(bouton\)/);
  assert.match(survoler(0), /reset Fable déclaré.*19 novembre/);
  assert.doesNotMatch(survoler(1), /déclaré/);
  assert.match(survoler(2), /reset hebdo déclaré.*1er décembre.*\(nuit\)/);
});

test('un reset déclaré à l\'avance ne se montre pas avant son heure : ni repère, ni nombre, ni infobulle', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-18T20:00:00Z'));
  const { marques, survoler } = dessiner('semaines');
  assert.deepEqual(marques.map(m => m.textContent), ['↺']);
  assert.match(survoler(0), /reset complet déclaré/);
  assert.doesNotMatch(survoler(0), /reset Fable déclaré/);
  assert.doesNotMatch(survoler(2), /déclaré/);
  assert.equal(dessiner('jours').traits.length, 1);
});

test('mois : pas de repère, le reset est dit au survol du mois de Paris où il tombe', () => {
  const { traits, marques, legendes, survoler } = dessiner('mois');
  assert.deepEqual([traits.length, marques.length, legendes], [0, 0, []]);
  assert.match(survoler(0), /reset complet déclaré.*reset Fable déclaré/);
  assert.doesNotMatch(survoler(0), /reset hebdo déclaré/);
  assert.match(survoler(1), /reset hebdo déclaré/);
});

test('ancienne forme sans heure : montrée sur sa semaine, seule date connue ; rien pour Antigravity', () => {
  const resets = [{ quand: '', type: 'hebdo', note: 'mardi soir', semaine: '2026-11-22' }];
  const semaines = dessiner('semaines', { resets });
  assert.equal(semaines.marques.length, 1);
  assert.match(semaines.survoler(1), /reset hebdo déclaré.*mardi soir/);
  assert.equal(dessiner('jours', { resets }).traits.length, 0);
  assert.doesNotMatch(dessiner('mois', { resets }).survoler(0), /déclaré/);
  const antigravity = dessiner('semaines', { source: 'antigravity' });
  assert.deepEqual([antigravity.marques.length, antigravity.legendes], [0, []]);
});

test('plafond hebdo, semaine coupée : une barre et un plafond par compteur, dans la bande de la semaine', () => {
  const compteur = champs => ({
    semaine: '2026-11-22', etat: 'pasAtteint', pct: 50, enCours: false, promo: null, consomme: 90, plafond: 180,
    horsEstime: null, pctFin: 50, borneBasse: null, forfait: 'Pro', indicatifA: null, coutCredits: 0, ...champs,
  });
  const partie = (debutPartie, champs) => compteur({ debutPartie, ...champs });
  const parties = [
    partie('2026-11-22T10:00', { etat: 'atteint', plafond: 120, horsEstime: 25, pctFin: 100 }),
    partie('2026-11-25T12:00', { consomme: 60, plafond: 200, promo: 'pure', multiplicateur: 2 }),
    partie('2026-11-27T12:00', { consomme: 10, plafond: null, borneBasse: 90, pct: null, pctFin: null }),
  ];
  const tracer = (n, clientWidth) => {
    const coupee = compteur({
      consomme: 160, plafond: 120, coupeePremier: parties[1].debutPartie, coupeeDepuis: '2026-11-22T10:00',
      parties: parties.slice(0, n),
    });
    const tables = {
      plafondsHebdo: ok([compteur({ semaine: '2026-11-15' }), coupee]), forfaits: ok([]), promotions: ok([]),
    };
    const ctx = Object.create(ctxPage, Object.getOwnPropertyDescriptors({
      periode: 'tout', dernierJour: () => '2026-12-05', table: nom => tables[nom] ?? { status: 'error', data: [] },
    }));
    const el = new Noeud('div');
    if (clientWidth) Object.defineProperty(el, 'clientWidth', { value: clientWidth });
    dessinerPlafond(el, ctx);
    const noeuds = el.tous(), lire = (tag, test) => noeuds.filter(x => x.tagName === tag && test(x));
    const nombre = (x, nom) => Number(x.getAttribute(nom));
    return {
      barres: lire('rect', x => x.getAttribute('fill') === 'var(--cc-serie-0)'), points: lire('circle', () => true),
      montants: lire('text', x => x.getAttribute('text-anchor') === 'middle' && /\$/.test(x.textContent))
        .map(x => x.textContent.replace(/\s/g, ' ')),
      promos: lire('rect', x => x.getAttribute('fill-opacity') === '0.14').length,
      bande: lire('rect', x => x.getAttribute('data-semaine') === '2026-11-22')[0],
      marque: lire('text', x => x.textContent.startsWith('↺'))[0], nombre,
    };
  };
  const { barres, points, montants, promos, bande, marque, nombre } = tracer(2);
  assert.equal(barres.length, 3);
  assert.deepEqual(montants, ['180 $', '120 $', '200 $']);
  // Deux moitiés de la bande, un point au milieu de chacune
  const debut = nombre(bande, 'x'), largeur = nombre(bande, 'width');
  for (const [i, part] of [[1, 0.25], [2, 0.75]]) {
    assert.ok(Math.abs(nombre(points[i], 'cx') - (debut + largeur * part)) < 0.01);
    assert.ok(Math.abs(nombre(barres[i], 'x') + nombre(barres[i], 'width') / 2 - nombre(points[i], 'cx')) < 0.01);
  }
  assert.equal(promos, 1, 'promotion de la seconde partie seulement');
  // ↺ au milieu de la semaine, avec le nombre de resets à partir de deux
  assert.deepEqual([marque, tracer(3).marque].map(m => m.textContent), ['↺', '↺×2']);
  assert.ok(Math.abs(nombre(marque, 'x') - (debut + largeur / 2)) < 0.01);
  // Trois compteurs, le dernier sans plafond ; bande étroite : seulement le dernier plafond connu
  const etroite = tracer(3, 150);
  assert.deepEqual([etroite.barres.length, etroite.points.length, etroite.montants], [4, 3, ['180 $', '200 $']]);
  assert.ok(etroite.barres.every(b => etroite.nombre(b, 'width') >= 1));
});

test('plafond hebdo : ↺ sous la date des seules semaines avec un reset', () => {
  const ligne = (semaine, champs) => ({
    semaine, etat: 'pasAtteint', consomme: 100, plafond: 200, pct: 50, coupeePremier: null, coupeeDepuis: null,
    ...champs,
  });
  const tables = {
    plafondsHebdo: ok([
      ligne('2026-11-15', { consomme: 300, coupeePremier: '2026-11-18T17:20', coupeeDepuis: '2026-11-15T10:00' }),
      ligne('2026-11-22'), ligne('2026-11-29', { etat: 'reset', plafond: null, resetNote: 'nuit' }),
    ]),
    forfaits: ok([]), promotions: ok([]),
  };
  const ctx = Object.create(ctxPage, Object.getOwnPropertyDescriptors({
    periode: 'tout', dernierJour: () => '2026-12-05', table: nom => tables[nom] ?? { status: 'error', data: [] },
  }));
  const el = new Noeud('div');
  dessinerPlafond(el, ctx);
  const noeuds = el.tous(), marques = noeuds.filter(n => n.textContent === '↺' && n.tagName === 'text');
  assert.equal(marques.length, 2);
  const cercle = noeuds.find(n => n.tagName === 'circle');
  assert.equal(marques[0].getAttribute('x'), cercle.getAttribute('cx'));
  sousLaDate(noeuds, marques);
});
