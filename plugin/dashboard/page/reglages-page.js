// Menu « Réglages » de la page : panneau repliable, thème, outils affichés (et leur sélecteur) et version. La langue,
// les noms de dossiers et l'outil ouvert, dont dépendent les dessins, sont appliqués par app.js. Tout reste dans ce
// navigateur : config.local.json n'est pas touché, et décocher un outil n'arrête pas la lecture de ses journaux.
import { ecrireStockage, effacerStockage, etat } from './contexte.js';
import { NOMS_SOURCES, cocherOutil, deplacerOutil, outilsAffiches, sourcesPresentes } from './antigravity.js';
import { tr } from './dico.js';

const THEMES = ['light', 'dark'];

// Lu sur la page et non dans le stockage : si celui-ci est bloqué, le bouton enfoncé reste celui du thème affiché
export const themeChoisi = () => {
  const { theme } = document.documentElement.dataset;
  return THEMES.includes(theme) ? theme : 'auto';
};

export function synchroniserTheme() {
  const choisi = themeChoisi();
  document.querySelectorAll('[data-theme-choix]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.themeChoix === choisi));
  });
}

// « auto » n'est pas un thème enregistré mais l'absence de choix : theme-init.js et theme.css suivent alors le système
export function choisirTheme(choix) {
  if (THEMES.includes(choix)) {
    document.documentElement.dataset.theme = choix;
    ecrireStockage('cc-theme', choix);
  } else {
    delete document.documentElement.dataset.theme;
    effacerStockage('cc-theme');
  }
  synchroniserTheme();
}

function creer(balise, attributs, ...contenu) {
  const noeud = document.createElement(balise);
  for (const [nom, valeur] of Object.entries(attributs)) noeud.setAttribute(nom, valeur);
  noeud.append(...contenu);
  return noeud;
}

// Un élément par outil, dans l'ordre. Recréer ou déplacer celui qui a le focus le lui ferait perdre : il reste en place
// et ce sont les autres qui bougent autour.
function ranger(conteneur, ids, fabriquer) {
  const anciens = [...conteneur.children];
  const noeuds = ids.map(id => anciens.find(n => n.dataset.outil === id) ?? fabriquer(id));
  anciens.filter(n => !noeuds.includes(n)).forEach(n => conteneur.removeChild(n));
  const fixe = noeuds.find(n => n.contains(document.activeElement));
  const rang = noeuds.indexOf(fixe);
  noeuds.forEach((n, i) => {
    if (i < rang) conteneur.insertBefore(n, fixe);
    else if (n !== fixe) conteneur.append(n);
  });
  return noeuds;
}

// Les écouteurs relisent `etat` : une ligne sert pour toute la vie de la page
function creerLigneOutil(id, choisirOutils) {
  const coche = creer('input', { type: 'checkbox', 'data-outil-coche': '' });
  coche.addEventListener('change', () => {
    const affiches = outilsAffiches(etat.outils, sourcesPresentes(etat.brutes));
    choisirOutils(cocherOutil(etat.outils, affiches, id, coche.checked));
  });
  const fleche = (sens, signe) => {
    const bouton = creer('button', { type: 'button', 'data-outil-sens': String(sens) }, signe);
    bouton.addEventListener('click', () => {
      choisirOutils(deplacerOutil(etat.outils, sourcesPresentes(etat.brutes), id, sens));
    });
    return bouton;
  };
  const nom = creer('label', {}, coche, NOMS_SOURCES[id]);
  return creer('li', { 'data-outil': id }, nom, fleche(-1, '↑'), fleche(1, '↓'));
}

function synchroniserLigneOutil(ligne, rang, { affiches, presents }) {
  const { outil } = ligne.dataset, nom = NOMS_SOURCES[outil];
  const coche = ligne.querySelector('[data-outil-coche]');
  coche.checked = affiches.includes(outil);
  coche.disabled = coche.checked && affiches.length === 1; // il doit rester un outil à montrer
  ligne.querySelectorAll('[data-outil-sens]').forEach(bouton => {
    const monter = bouton.dataset.outilSens === '-1';
    bouton.setAttribute('aria-label', `${nom}, ${monter ? tr('outils.monter') : tr('outils.descendre')}`);
    // aria-disabled et non disabled : arrivé au bout de la liste, le bouton garde le focus du clavier
    bouton.setAttribute('aria-disabled', String(rang === (monter ? 0 : presents.length - 1)));
  });
}

// Sélecteur et bloc « Outils affichés » : cachés quand il n'y a rien à choisir
export function synchroniserOutils({ choisirSource, choisirOutils }) {
  const presents = sourcesPresentes(etat.brutes), affiches = outilsAffiches(etat.outils, presents);
  document.querySelectorAll('[data-sources]').forEach(el => {
    el.hidden = affiches.length < 2;
    el.classList.toggle('cc-sources-grille', affiches.length > 2);
    ranger(el, affiches, id => {
      const bouton = creer('button', { type: 'button', 'data-outil': id }, NOMS_SOURCES[id]);
      bouton.addEventListener('click', () => choisirSource(id));
      return bouton;
    }).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.outil === etat.source)));
  });
  document.querySelectorAll('[data-outils]').forEach(el => { el.hidden = presents.length < 2; });
  document.querySelectorAll('[data-outils-liste]').forEach(liste => {
    const ids = etat.outils.map(o => o.id).filter(id => presents.includes(id));
    ranger(liste, ids, id => creerLigneOutil(id, choisirOutils))
      .forEach((ligne, rang) => synchroniserLigneOutil(ligne, rang, { affiches, presents }));
  });
  document.querySelectorAll('[data-ouverture-ligne]').forEach(el => { el.hidden = affiches.length < 2; });
  document.querySelectorAll('[data-ouverture-nom]').forEach(el => { el.textContent = NOMS_SOURCES[affiches[0]]; });
  document.querySelectorAll('[data-ouverture]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.ouverture === etat.ouverture));
  });
}

// Balise ajoutée par le serveur local ; absente en hébergement statique, où la ligne reste cachée
function afficherVersion() {
  const version = document.head?.querySelector('meta[name="conso-version"]')?.getAttribute('content');
  document.querySelectorAll('[data-version]').forEach(el => {
    el.hidden = !version;
    el.textContent = version ? `v${version}` : '';
  });
}

// Tab suit l'ordre du HTML, pas celui de l'affichage. Le bloc Réglages est dans l'en-tête sur téléphone, mais sous les
// liens du menu sur grand écran : il change donc aussi de place dans la page, à la même largeur que dans theme.css.
const REPLI = '(max-width: 960px)';

function suivreOrdreAffiche() {
  const [entete, bloc, pied] = ['.cc-sidebar-entete', '.cc-prefs', '.cc-sidebar-pied']
    .map(s => document.querySelector(s));
  const etroit = window.matchMedia?.(REPLI);
  if (!entete || !bloc || !pied || !etroit) return;
  const deplacer = () => {
    const actif = document.activeElement;
    const avaitFocus = bloc.contains(actif); // déplacer un élément lui retire le focus
    if (etroit.matches) entete.append(bloc);
    else pied.parentNode.insertBefore(bloc, pied);
    if (avaitFocus) actif.focus({ preventScroll: true });
  };
  deplacer();
  etroit.addEventListener('change', deplacer);
}

const ECART = 6, BORD = 8; // px entre le bouton et le panneau, et entre le panneau et les bords de la fenêtre

export function brancherReglages() {
  afficherVersion();
  synchroniserTheme();
  suivreOrdreAffiche();
  document.querySelectorAll('[data-theme-choix]').forEach(b => {
    b.addEventListener('click', () => choisirTheme(b.dataset.themeChoix));
  });
  const bouton = document.querySelector('[data-reglages-bouton]');
  const panneau = document.querySelector('[data-reglages]');
  if (!bouton || !panneau) return;

  // Le menu de gauche défile et rognerait un panneau posé dedans : il est fixe dans la fenêtre, au-dessus du bouton.
  // Sous 960 px, theme.css l'accroche sous l'en-tête et n'utilise pas cette mesure.
  const placer = () => {
    if (panneau.hidden) return;
    const { innerHeight } = window;
    const auDessus = innerHeight - bouton.getBoundingClientRect().top + ECART;
    const bas = Math.max(BORD, Math.min(auDessus, innerHeight - panneau.offsetHeight - BORD));
    panneau.style.setProperty('--reglages-bas', `${Math.round(bas)}px`);
  };
  const basculer = (ouvert, { rendreFocus = false } = {}) => {
    panneau.hidden = !ouvert;
    bouton.setAttribute('aria-expanded', String(ouvert));
    placer();
    if (rendreFocus) bouton.focus();
  };
  bouton.addEventListener('click', () => basculer(panneau.hidden));
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && !panneau.hidden) basculer(false, { rendreFocus: true });
  });
  document.addEventListener('click', ev => {
    if (!panneau.hidden && !panneau.contains(ev.target) && !bouton.contains(ev.target)) basculer(false);
  });
  // Sortie au clavier : le panneau couvrirait le lien du menu qui reçoit le focus. Avec Maj+Tab, on sort par le bouton.
  const fermerEnSortant = ev => {
    const vers = ev.relatedTarget;
    if (vers && !panneau.contains(vers) && !bouton.contains(vers)) basculer(false);
  };
  for (const zone of [bouton, panneau]) zone.addEventListener('focusout', fermerEnSortant);
  window.addEventListener('resize', placer, { passive: true });
  // Une ligne ou une confirmation de plus change sa hauteur : sans cela, son haut pourrait sortir de l'écran
  if (typeof ResizeObserver === 'function') new ResizeObserver(placer).observe(panneau);
  // En capture : le défilement du menu de gauche ne remonte pas jusqu'à la fenêtre
  window.addEventListener('scroll', placer, { passive: true, capture: true });
}
