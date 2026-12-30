// Menu « Réglages » : thème Auto / Clair / Sombre, ouverture et fermeture du panneau, version, noms de dossiers.
// Lancer : node --test
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { choisirAnonyme } from '../../plugin/dashboard/page/app.js';
import { etat } from '../../plugin/dashboard/page/contexte.js';
import { ecrireOutils, lireOutils } from '../../plugin/dashboard/page/antigravity.js';
import { libelles } from '../../plugin/dashboard/page/libelles.js';
import {
  brancherReglages, choisirTheme, synchroniserOutils, themeChoisi,
} from '../../plugin/dashboard/page/reglages-page.js';
import { Noeud, creerDocument } from './tests-dom.mjs';

const html = readFileSync(new URL('../../plugin/dashboard/page/index.html', import.meta.url), 'utf8');

const GLOBALES = ['document', 'window', 'localStorage'];
let avant, page;

// Bouton Réglages à 700 px du haut dans une fenêtre de 900, panneau de 200 px
function creerPage({ version = null, hauteur = 900 } = {}) {
  const creer = (parent, attributs) => {
    const n = new Noeud('button');
    for (const [nom, v] of Object.entries(attributs)) n.setAttribute(nom, v);
    n.focus = () => { page.focus = n; };
    n.contains = cible => cible === n || n.tous().includes(cible);
    parent.append(n);
    return n;
  };
  const racine = new Noeud('body'), ecouteurs = {}, fenetre = {}, balise = new Noeud('meta');
  balise.setAttribute('content', version);
  globalThis.document = {
    ...creerDocument(s => racine.querySelectorAll(s)),
    querySelector: s => racine.querySelector(s),
    head: { querySelector: s => (version && s === 'meta[name="conso-version"]' ? balise : null) },
    addEventListener: (type, f) => { ecouteurs[type] = f; },
  };
  const bouton = creer(racine, { 'data-reglages-bouton': '' });
  bouton.append(new Noeud('span'));
  bouton.getBoundingClientRect = () => ({ top: 700 });
  const panneau = creer(racine, { 'data-reglages': '' });
  Object.assign(panneau, { hidden: true, offsetHeight: 200 });
  const themes = ['auto', 'light', 'dark'].map(choix => creer(panneau, { 'data-theme-choix': choix }));
  const dossiers = ['0', '1'].map(v => creer(panneau, { 'data-anonyme': v }));
  const ligneVersion = creer(panneau, { 'data-version': '' });
  const ailleurs = creer(racine, {});
  globalThis.window = { innerHeight: hauteur, addEventListener: (type, f) => { fenetre[type] = f; } };
  page = { bouton, panneau, themes, dossiers, ligneVersion, ailleurs, ecouteurs, fenetre, focus: null };
  for (const b of [...themes, ...dossiers]) b.append(new Noeud('span'));
  return page;
}
const enfonces = boutons => boutons.map(b => b.getAttribute('aria-pressed') === 'true');
// Comme dans la page : le clic tombe sur le texte ou l'icône du bouton, pas sur le bouton lui-même
const cliquer = n => {
  const target = n.enfants[0] ?? n;
  n.ecouteurs.click?.({ target });
  page.ecouteurs.click({ target });
};

function installerStockage(bloque = false) {
  const valeurs = new Map();
  const acces = f => (...args) => { if (bloque) throw new Error('stockage bloqué'); return f(...args); };
  globalThis.localStorage = {
    getItem: acces(k => valeurs.get(k) ?? null), setItem: acces((k, v) => valeurs.set(k, v)),
    removeItem: acces(k => valeurs.delete(k)),
  };
  return valeurs;
}

beforeEach(() => {
  avant = Object.fromEntries(GLOBALES.map(nom => [nom, Object.getOwnPropertyDescriptor(globalThis, nom)]));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: null });
});
afterEach(() => {
  for (const nom of GLOBALES) {
    if (avant[nom]) Object.defineProperty(globalThis, nom, avant[nom]);
    else delete globalThis[nom];
  }
});

test('thème : Auto efface le choix, et la page suit de nouveau le système', () => {
  const stockage = installerStockage(), { themes } = creerPage();
  const { dataset } = document.documentElement;
  brancherReglages();
  assert.deepEqual(enfonces(themes), [true, false, false], 'Auto tant que rien n\'est choisi');
  cliquer(themes[2]);
  assert.deepEqual([stockage.get('cc-theme'), dataset.theme], ['dark', 'dark']);
  assert.deepEqual(enfonces(themes), [false, false, true]);
  cliquer(themes[1]);
  assert.deepEqual([stockage.get('cc-theme'), dataset.theme], ['light', 'light']);
  cliquer(themes[0]);
  assert.equal(stockage.has('cc-theme'), false);
  assert.equal('theme' in dataset, false, 'theme.css ne suit le système que sans data-theme');
  assert.deepEqual(enfonces(themes), [true, false, false]);
});

test('thème : stockage bloqué, le choix vaut quand même et le bon bouton est enfoncé', () => {
  installerStockage(true);
  const { themes } = creerPage();
  brancherReglages();
  cliquer(themes[2]);
  assert.equal(themeChoisi(), 'dark');
  assert.deepEqual(enfonces(themes), [false, false, true]);
  choisirTheme('auto');
  assert.deepEqual(enfonces(themes), [true, false, false]);
});

test('panneau : bouton, Échap et clic à côté ; un choix dedans le laisse ouvert', () => {
  installerStockage();
  const { bouton, panneau, themes, ailleurs, ecouteurs } = creerPage();
  brancherReglages();
  const etatPanneau = () => [!panneau.hidden, bouton.getAttribute('aria-expanded')];
  const ouvrir = () => { page.focus = null; cliquer(bouton); assert.deepEqual(etatPanneau(), [true, 'true']); };
  ouvrir();
  cliquer(themes[1]);
  assert.deepEqual(etatPanneau(), [true, 'true']);
  cliquer(bouton);
  assert.deepEqual(etatPanneau(), [false, 'false']);
  ouvrir();
  ecouteurs.keydown({ key: 'Escape' });
  assert.deepEqual([...etatPanneau(), page.focus], [false, 'false', bouton]);
  // Le focus reste où l'on vient de cliquer
  ouvrir();
  cliquer(ailleurs);
  assert.deepEqual([...etatPanneau(), page.focus], [false, 'false', null]);
  // Au clavier : de bouton en bouton il reste ouvert, il se ferme quand le focus en sort
  ouvrir();
  for (const [relatedTarget, ouvert] of [[themes[2], true], [bouton, true], [null, true], [ailleurs, false]]) {
    panneau.ecouteurs.focusout({ relatedTarget });
    assert.equal(!panneau.hidden, ouvert);
  }
  // Fermé : Échap sert à autre chose dans la page, le focus ne bouge pas
  ecouteurs.keydown({ key: 'Escape' });
  assert.equal(page.focus, null);
});

test('panneau : Maj+Tab depuis le bouton le ferme aussi', () => {
  installerStockage();
  const { bouton, panneau, themes, ailleurs } = creerPage();
  brancherReglages();
  cliquer(bouton);
  // Tab vers le panneau, ou une autre fenêtre au premier plan : il reste ouvert
  for (const [relatedTarget, ouvert] of [[themes[0], true], [null, true], [ailleurs, false]]) {
    bouton.ecouteurs.focusout({ relatedTarget });
    assert.equal(!panneau.hidden, ouvert);
  }
  assert.equal(bouton.getAttribute('aria-expanded'), 'false');
});

test('ordre de Tab : le bloc Réglages suit sa place à l\'écran, et garde le focus en changeant de place', () => {
  installerStockage();
  const { bouton, ailleurs } = creerPage(), corps = bouton.parentNode, focus = [];
  const bloc = classe => {
    const n = new Noeud('div');
    n.className = classe;
    n.contains = cible => n.tous().includes(cible);
    return n;
  };
  const classes = ['cc-sidebar', 'cc-sidebar-entete', 'cc-prefs', 'cc-nav', 'cc-sidebar-pied'];
  const [barre, entete, prefs, menu, pied] = classes.map(bloc);
  corps.append(barre);
  barre.append(entete, menu, pied);
  entete.append(prefs);
  prefs.append(bouton);
  bouton.focus = options => focus.push(options);
  const ecran = { matches: false, addEventListener: (type, f) => { ecran[type] = f; } };
  let requete;
  window.matchMedia = r => { requete = r; return ecran; };
  document.activeElement = ailleurs;

  brancherReglages();
  assert.deepEqual(barre.enfants, [entete, menu, prefs, pied], 'grand écran : après les liens du menu');
  assert.deepEqual(focus, [], 'le focus est ailleurs : il n\'est pas volé');
  const css = readFileSync(new URL('../../plugin/dashboard/page/theme.css', import.meta.url), 'utf8');
  const repli = css.split(`@media ${requete} {`)[1] ?? '';
  assert.ok(repli.trimStart().startsWith('/* Flexbox colonne'), 'même largeur de repli que theme.css');

  document.activeElement = bouton;
  ecran.matches = true;
  ecran.change();
  assert.deepEqual([barre.enfants, entete.enfants], [[entete, menu, pied], [prefs]], 'téléphone : dans l\'en-tête');
  ecran.matches = false;
  ecran.change();
  assert.deepEqual(barre.enfants, [entete, menu, prefs, pied]);
  assert.deepEqual(focus, [{ preventScroll: true }, { preventScroll: true }]);
});

test('panneau : posé au-dessus du bouton, sans jamais sortir de la fenêtre', () => {
  installerStockage();
  const bas = hauteur => {
    const { bouton, panneau, fenetre } = creerPage({ hauteur });
    brancherReglages();
    cliquer(bouton);
    const lu = panneau.styles.get('--reglages-bas');
    window.innerHeight = 1000;
    fenetre.resize();
    assert.equal(panneau.styles.get('--reglages-bas'), '306px', 'replacé quand la fenêtre change');
    return lu;
  };
  assert.equal(bas(900), '206px'); // 900 - 700 + 6
  assert.equal(bas(710), '16px');
  assert.equal(bas(690), '8px', 'bouton sous le bas de la fenêtre');
});

test('version : dite par le serveur local, ligne cachée sans lui', () => {
  installerStockage();
  const servie = creerPage({ version: '1.2.3' }).ligneVersion;
  brancherReglages();
  assert.deepEqual([servie.hidden, servie.textContent], [false, 'v1.2.3']);
  const statique = creerPage().ligneVersion;
  brancherReglages();
  assert.deepEqual([statique.hidden, statique.textContent], [true, '']);
});

test('noms des dossiers : le bouton enfoncé suit le choix, qui est mémorisé', () => {
  const stockage = installerStockage(), { dossiers } = creerPage(), anonymeAvant = { ...etat };
  try {
    etat.charge = false;
    for (const masques of [true, true, false]) {
      choisirAnonyme(masques);
      assert.equal(etat.anonyme, masques);
      assert.equal(stockage.get('cc-anonyme'), masques ? '1' : '0');
      assert.deepEqual(enfonces(dossiers), [!masques, masques]);
    }
  } finally {
    Object.assign(etat, anonymeAvant);
  }
});

// Bloc « Outils affichés » : export des deux outils, ou de Claude Code seul
function creerBlocOutils(texte, { seul = false } = {}) {
  const { panneau } = creerPage();
  const ajouter = nom => { const n = new Noeud('div'); n.setAttribute(nom, ''); panneau.append(n); return n; };
  const [bloc, liste, ligne, nom] = ['data-outils', 'data-outils-liste', 'data-ouverture-ligne', 'data-ouverture-nom']
    .map(ajouter);
  const tables = suffixe => ['jours', 'projets', 'modeles', 'sessions', 'compactages'].map(t => [t + suffixe, {}]);
  etat.brutes = Object.fromEntries([...tables(''), ...(seul ? [] : tables('_antigravity'))]);
  etat.outils = lireOutils(texte);
  const dessiner = () => synchroniserOutils({
    choisirSource() {}, choisirOutils: outils => { etat.outils = outils; dessiner(); },
  });
  dessiner();
  const lire = () => liste.children.map(li => {
    const coche = li.querySelector('[data-outil-coche]');
    return [li.dataset.outil, coche.checked, coche.disabled];
  });
  const fleches = i => liste.children[i].querySelectorAll('[data-outil-sens]');
  return { bloc, liste, ligne, nom, lire, fleches, dessiner };
}

test('outils affichés : cases, dernière case verrouillée, et « Toujours … » nomme le premier coché', () => {
  const avantEtat = { ...etat };
  try {
    const { bloc, liste, ligne, nom, lire } = creerBlocOutils('antigravity,claude');
    assert.deepEqual([bloc.hidden, ligne.hidden, nom.textContent], [false, false, 'Antigravity']);
    assert.deepEqual(lire(), [['antigravity', true, false], ['claude', true, false]]);
    const coche = liste.children[0].querySelector('[data-outil-coche]');
    coche.checked = false;
    coche.ecouteurs.change();
    assert.equal(ecrireOutils(etat.outils), '-antigravity,claude');
    assert.deepEqual(lire(), [['antigravity', false, false], ['claude', true, true]]);
    assert.deepEqual([ligne.hidden, nom.textContent], [true, 'Claude Code'], 'un seul outil : rien à choisir');
    assert.equal(creerBlocOutils('-claude', { seul: true }).bloc.hidden, true);
  } finally {
    Object.assign(etat, avantEtat);
  }
});

test('outils affichés : au clavier, la flèche garde le focus, et sa ligne ne quitte pas la page', () => {
  const avantEtat = { ...etat }, langueAvant = libelles.langue;
  try {
    const { liste, fleches, lire, dessiner } = creerBlocOutils('claude,antigravity');
    const [monter] = fleches(1), ligne = liste.children[1];
    // Fixée ici : sans choix, la page prend la langue du système, donc celle de la machine qui lance les tests
    for (const [langue, nom] of [['en', 'Antigravity, move up'], ['fr', 'Antigravity, monter']]) {
      libelles.langue = langue;
      dessiner();
      assert.equal(monter.getAttribute('aria-label'), nom, 'le nom suit la langue, sur le même bouton');
    }
    document.activeElement = monter;
    const deplacees = [];
    const inserer = liste.insertBefore.bind(liste);
    liste.insertBefore = (n, suivant) => { deplacees.push(n); return inserer(n, suivant); };
    monter.ecouteurs.click();
    assert.deepEqual(lire().map(([id]) => id), ['antigravity', 'claude']);
    assert.equal(liste.children[0], ligne, 'même élément');
    assert.equal(deplacees.includes(ligne), false, 'déplacer l\'élément lui retirerait le focus');
    // Au bout de la liste, la flèche est dite inactive mais garde le focus, et ne fait plus rien
    assert.deepEqual(fleches(0).map(b => b.getAttribute('aria-disabled')), ['true', 'false']);
    monter.ecouteurs.click();
    assert.equal(ecrireOutils(etat.outils), 'antigravity,claude');
  } finally {
    libelles.langue = langueAvant;
    Object.assign(etat, avantEtat);
  }
});

test('icône GitHub : seule adresse extérieure de la page, un lien nommé, dans un nouvel onglet', () => {
  const externes = html.match(/<[a-z]+\s[^>]*https?:[^>]*>/g).filter(balise => !balise.includes('data:image/svg+xml'));
  assert.equal(externes.length, 1);
  for (const attribut of ['<a ', 'href="https://github.com/Gh0st113/sonar/tree/main/plugin/dashboard"',
    'target="_blank"', 'rel="noopener noreferrer"', 'data-t-aria="github.aria"',
    'aria-label="Code source sur GitHub (nouvel onglet)"']) {
    assert.ok(externes[0].includes(attribut), attribut);
  }
});
