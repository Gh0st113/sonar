// Vue d'ensemble d'un graphique plus large que sa carte : une piste montre toute la période, un cadre la partie
// affichée. Elle sert de barre de défilement (clic, glisser, flèches du clavier). Partagée par la carte des heures et
// les nuages de plafonds.
import { tr } from './dico.js';
import { noeud } from './vue-outils.js';

const HAUTEUR_PISTE = 12;

// marge : largeur de l'axe vertical fixe, qui recouvre le début du cadre
export const largeurVisible = (cadre, el, marge) => Math.max(1, (cadre.clientWidth || el.clientWidth || 600) - marge);

// Glisser le graphique lui-même. En dessous de 4 px, c'est un clic qui a tremblé.
function brancherGlisser(cadre) {
  let departX = null, scrollDepart = 0;
  cadre.addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return;
    departX = ev.clientX;
    scrollDepart = cadre.scrollLeft;
  });
  cadre.addEventListener('pointermove', ev => {
    if (departX === null) return;
    const dx = ev.clientX - departX;
    if (Math.abs(dx) > 4) cadre.scrollLeft = scrollDepart - dx;
  });
  const lacher = () => { departX = null; };
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) cadre.addEventListener(type, lacher);
}

function brancherPiste(piste, { cadre, proportion, saut }) {
  const allerA = clientX => {
    const zone = piste.getBoundingClientRect();
    if (!zone.width) return;
    const ratio = proportion(), libre = Math.max(1e-6, 1 - ratio);
    const fraction = Math.min(1, Math.max(0, ((clientX - zone.left) / zone.width - ratio / 2) / libre));
    cadre.scrollLeft = fraction * (cadre.scrollWidth - cadre.clientWidth);
  };
  let glisse = false;
  piste.addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return;
    glisse = true;
    piste.setPointerCapture?.(ev.pointerId);
    allerA(ev.clientX);
  });
  piste.addEventListener('pointermove', ev => { if (glisse) allerA(ev.clientX); });
  const stopper = () => { glisse = false; };
  piste.addEventListener('pointerup', stopper);
  piste.addEventListener('pointercancel', stopper);
  piste.addEventListener('keydown', ev => {
    const maxScroll = Math.max(0, cadre.scrollWidth - cadre.clientWidth);
    const cibles = {
      ArrowLeft: cadre.scrollLeft - saut(), ArrowRight: cadre.scrollLeft + saut(), Home: 0, End: maxScroll,
    };
    if (!Object.hasOwn(cibles, ev.key)) return;
    ev.preventDefault();
    cadre.scrollLeft = Math.min(maxScroll, Math.max(0, cibles[ev.key]));
  });
}

export function viderApercu(elApercu) {
  if (!elApercu) return;
  elApercu.hidden = true;
  elApercu.replaceChildren();
}

// large : le graphique défile ; sinon la piste est montrée entière, sans action. pas : largeur d'une colonne.
// dessinerFond(svg, largeurPiste, hauteur) : résumé des données. auDefilement(position, largeur visible) : à chaque
// déplacement.
export function brancherApercu(elApercu, el, {
  cadre, large, marge, largeur, pas, titre, dessinerFond, auDefilement = () => {},
}) {
  if (large) brancherGlisser(cadre);
  const proportion = () => {
    const visible = largeurVisible(cadre, el, marge);
    return Math.min(1, visible / Math.max(visible, largeur - marge));
  };
  let cadreApercu = null;
  if (elApercu) {
    elApercu.hidden = false;
    const action = large ? [noeud('span', '', tr('vue.apercuAction'))] : [];
    const piste = noeud('div', 'cc-heures-apercu-piste');
    elApercu.replaceChildren(noeud('div', 'cc-heures-apercu-tete', noeud('span', '', titre), ...action), piste);
    const largeurPiste = piste.clientWidth || el.clientWidth || 600;
    const svg = globalThis.d3.select(piste).append('svg')
      .attr('viewBox', `0 0 ${largeurPiste} ${HAUTEUR_PISTE}`).attr('preserveAspectRatio', 'none')
      .attr('aria-hidden', 'true');
    dessinerFond(svg, largeurPiste, HAUTEUR_PISTE);
    cadreApercu = noeud('div', 'cc-heures-apercu-cadre');
    cadreApercu.style.width = '100%';
    cadreApercu.style.left = '0%';
    piste.append(cadreApercu);
    if (large) {
      piste.tabIndex = 0;
      const saut = () => Math.max(pas, largeurVisible(cadre, el, marge) * 0.25);
      brancherPiste(piste, { cadre, proportion, saut });
    }
  }
  if (!large) return;
  const synchroniser = () => {
    // Dessin déjà remplacé (source puis période changées dans la même image) : il réécrirait ses anciennes dates
    if (cadre.isConnected === false) return;
    const visible = largeurVisible(cadre, el, marge), ratio = proportion();
    const maxScroll = Math.max(1, Math.max(visible, largeur - marge) - visible);
    const fraction = Math.min(1, Math.max(0, cadre.scrollLeft / maxScroll));
    if (cadreApercu) {
      cadreApercu.style.width = `${ratio * 100}%`;
      cadreApercu.style.left = `${fraction * (1 - ratio) * 100}%`;
    }
    auDefilement(cadre.scrollLeft, visible);
  };
  cadre.addEventListener('scroll', synchroniser, { passive: true });
  requestAnimationFrame(synchroniser);
}
