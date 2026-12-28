// Carte des heures dessinée deux fois dans la même image (source puis période changées) : les dates affichées sont
// celles du second dessin. La synchronisation différée du premier les réécrivait avec les siennes.
// Lancer : node --test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ctx as ctxPage, etat } from '../../plugin/dashboard/page/contexte.js';
import { LANGUES } from '../../plugin/dashboard/page/dico.js';
import { DESSINS_VUE } from '../../plugin/dashboard/page/graphiques-vue.js';
import { libelles } from '../../plugin/dashboard/page/libelles.js';
import { Noeud, chargerD3, creerDocument } from './tests-dom.mjs';

let avant, images;
before(() => {
  etat.langue = libelles.langue = 'fr';
  libelles.formats = LANGUES.fr;
  avant = {
    document: globalThis.document, d3: globalThis.d3, requestAnimationFrame: globalThis.requestAnimationFrame,
  };
  globalThis.document = creerDocument();
  globalThis.d3 = chargerD3();
  globalThis.requestAnimationFrame = f => images.push(f);
});
after(() => Object.assign(globalThis, avant));

test('heures : un dessin remplacé avant sa première image ne réécrit pas les dates du suivant', () => {
  images = [];
  const elFenetre = new Noeud('span'), el = new Noeud('div');
  el.racine = true;
  el.clientWidth = 300;
  el.closest = () => ({ querySelector: s => (s === '[data-fenetre-heures]' ? elFenetre : null) });
  const dessiner = (premier, dernier) => {
    const heures = [premier, dernier].map(jour => (
      { jour, heure: 10, modele: 'Opus 5.6', appels: 1, cout: 1, jetons: 10, sortie: 1 }));
    DESSINS_VUE.vueHeures(el, Object.create(ctxPage, Object.getOwnPropertyDescriptors({
      source: 'claude', periode: 'tout', grainHeures: 'jours', filtreSessions: { modele: '' },
      premierJour: () => premier, dernierJour: () => dernier,
      table: nom => (nom === 'heures' ? { status: 'ok', data: heures } : { status: 'error', data: [] }),
    })));
  };
  dessiner('2026-01-05', '2026-04-20');
  const enAttente = images;
  images = [];
  dessiner('2026-09-01', '2026-12-10');
  // L'ancien dessin en dernier : c'est l'ordre qui montrait les dates périmées
  for (const image of [...images, ...enAttente]) image();
  assert.match(elFenetre.textContent, /déc/);
  assert.doesNotMatch(elFenetre.textContent, /avr/);
});
