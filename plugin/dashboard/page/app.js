// Orchestrateur principal de la page conso-tokens : rendu des tuiles/graphiques/tableaux,
// chargement des données, contrôles (langue, unité, période, dossiers, tri), ResizeObserver et scrollspy.
import { libelles } from './libelles.js';
import { LANGUES, DICO, tr, formaterPlageCourte, formaterPlagePhrase } from './dico.js';
import {
  chargerLot, lancerMaj,
  PERIODE_DEFAUT, periodeValide, jourIsoValide, extrairePlageDates, bornesPeriode,
  premierJourDonnees, dernierJourDonnees, anneesDonnees,
} from './donnees.js';
import { etat, ctx, formateurCache, ecrireStockage, lireStockage } from './contexte.js';
import { marquerAbsence } from './graphiques-socle.js';
import { brancherRechargement, monterCarteMaj } from './maj.js';
import {
  detailAbsentAntigravity, ecrireOutils, lireOutils, outilsAffiches, sourceAOuvrir, sourceAffichable, sourceLisible,
  sourcesPresentes, vueAntigravity,
} from './antigravity.js';
import { detailAbsent, vueClaude } from './claude.js';
import { noterModelesConnus } from './modeles.js';
import { brancherReglages, synchroniserOutils } from './reglages-page.js';
import { bloquerLecture, brancherLecture, synchroniserLecture } from './lecture-antigravity.js';
import { construireCsvHeures, construireCsvJours, construireCsvSessions } from './vue-calcul.js';
import { DESSINS_VUE } from './graphiques-vue.js';
import {
  dessinerReconstructions,
  formaterPartReconstructions,
  dessinerPlafond,
  dessinerPlafondFable,
  dessinerPentes,
  dessinerPlafond5h,
  dessinerTablePlafond,
  dessinerTablePlafondFable,
  construireCsvPlafond,
  construireCsvPlafondFable,
} from './graphiques.js';

const MOTIF_ANNEE = /^\d{4}$/;

// Propres à Claude Code : cycle du forfait, plafonds et cache reconstruit. Le reste de la page est commun aux deux
// sources (DESSINS_VUE), qui n'ont que leurs données de séparées : etat.tables n'en contient jamais qu'une.
const DESSINS_CLAUDE = {
  prochain: el => {
    const reset = ctx.prochainReset();
    el.textContent = reset
      ? `${ctx.jourLong(ctx.jourParis(reset))} ${tr('mot.a')} ${ctx.heureParis(reset)} (${ctx.fuseau()})`
      : '—';
  },
  cycleJour: el => { el.textContent = ctx.jourNom(); },
  heureReset: el => { el.textContent = ctx.heureUTCTexte(); },
  // Table absente, vide, en erreur ou au contenu invalide ; pendant le chargement, rien n'est encore à signaler
  cycleRepli: el => { el.hidden = ctx.table('reglages').status === 'loading' || !ctx.cycle().repli; },
  recPart: el => { el.textContent = formaterPartReconstructions(ctx); },
  chReconstr: el => dessinerReconstructions(el, ctx),
  chPlafond: el => dessinerPlafond(el, ctx),
  chPlafondFable: el => dessinerPlafondFable(el, ctx),
  chPentes: el => dessinerPentes(el, ctx),
  chPlafond5h: el => dessinerPlafond5h(el, ctx),
  tabPlafond: tb => dessinerTablePlafond(tb, ctx),
  tabPlafondFable: tb => dessinerTablePlafondFable(tb, ctx),
};

const NOMS_VUE = Object.keys(DESSINS_VUE);
const TOUS_DESSINS = [...Object.keys(DESSINS_CLAUDE), ...NOMS_VUE];
// Un emplacement propre à Claude Code, caché dans l'autre vue, n'y est pas dessiné
const choisirDessin = nom => DESSINS_VUE[nom] ?? (etat.source === 'claude' ? DESSINS_CLAUDE[nom] : undefined);

const DESSINS_PERIODE = [
  'chPlafond', 'tabPlafond', 'chPlafondFable', 'tabPlafondFable', 'chPentes', 'chPlafond5h', 'chReconstr', 'recPart',
  ...NOMS_VUE,
];

const DESSINS_GRAPHIQUES = [
  'chReconstr', 'chPlafond', 'chPlafondFable', 'chPentes', 'chPlafond5h', 'vueTendances', 'vueHeures', 'vueSemaine',
];

const DESSINS_TENDANCES = ['vueTitreTendances', 'vueSousTitreTendances', 'vueLegende', 'vueTendances'];
const DESSINS_HEURES = ['vueGrainHeures', 'vueHeures'];

const TABLES_DESSINS = {
  chReconstr: () => 'reconstructions',
  chPlafond: () => 'plafondsHebdo',
  chPlafondFable: () => 'plafondsFable',
  chPentes: () => 'pentes',
  chPlafond5h: () => 'plafonds5h',
  vueForfait: () => 'plafondsHebdo',
  vueQuotaGemini: () => 'quotas',
  vueCles: () => 'modeles',
  vueModeles: () => 'modeles',
  vueTendances: () => 'modeles',
  vueHeures: () => 'heures',
  vueSemaine: () => 'heures',
  vueTypes: () => 'modeles',
  vueContexte: () => 'modeles',
  vueDossiers: () => 'projets',
};

// Une table absente (404 en hébergement statique) ou un dessin en erreur laisse un graphique vide : on y écrit
// un état explicite (erreur de chargement ou aucune donnée) au lieu de garder le squelette figé.
const DESSINS_AVEC_ABSENCE = new Set(Object.keys(TABLES_DESSINS));

function tableEnErreur(nom) {
  const nomTable = TABLES_DESSINS[nom]?.();
  return nomTable ? ctx.table(nomTable).status === 'error' : false;
}

function dessinerUn(nom) {
  const dessiner = choisirDessin(nom);
  if (!dessiner) return;
  const avecAbsence = DESSINS_AVEC_ABSENCE.has(nom) && etat.charge;
  for (const el of document.querySelectorAll(`[data-draw="${nom}"]`)) {
    let erreurDessin = false;
    try {
      dessiner(el, ctx);
    } catch (e) {
      erreurDessin = true;
      console.error(nom, e);
      // Un dessin à moitié fait trompe plus qu'un graphique vide
      if (avecAbsence) el.replaceChildren();
    }
    if (avecAbsence) {
      const enErreur = erreurDessin || tableEnErreur(nom);
      marquerAbsence(el, !el.hasChildNodes(), enErreur);
    }
  }
}

function dessinerListe(noms) {
  for (const nom of noms) dessinerUn(nom);
}

function toutRedessiner() {
  repereHoraire = lireRepereHoraire();
  for (const nom of TOUS_DESSINS) dessinerUn(nom);
  if (actualiserScrollspy) actualiserScrollspy();
}

// Page laissée ouverte : ce qui dépend de l'heure vieillit sans aucun clic. À chaque minute, l'âge des données et le
// temps qui reste avant la remise à zéro changent ; au changement de jour ou de semaine de forfait, « en cours » et la
// prochaine remise à zéro changent partout.
const DESSINS_MINUTE = ['vueAge', 'vueForfait', 'vueQuotaGemini', 'vueQuotaTiersVolet', 'vueQuotaTiersResume',
  'vueQuotaTiers'];
const lireRepereHoraire = () => `${ctx.jourParis(new Date())} ${ctx.prochainReset()?.getTime()}`;
let repereHoraire = null;

function suivreHeure() {
  if (!etat.charge) return;
  if (lireRepereHoraire() === repereHoraire) dessinerListe(DESSINS_MINUTE);
  else toutRedessiner();
}

function brancherHorloge() {
  // unref : sous Node, la minuterie empêcherait les tests de se terminer
  setInterval(suivreHeure, 6e4).unref?.();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') suivreHeure();
  });
}

// Les textes fixes portent toutes les langues et theme.css montre la bonne d’après les classes de `.cc`.
// Les aria-label n’ont qu’une valeur : on garde celle d’origine du HTML (français) comme repli si le DICO
// n’a pas la clé.
const ariaOrigine = new WeakMap();

function appliquerLibelles() {
  const racine = document.querySelector('.cc');
  if (racine) {
    for (const code of Object.keys(LANGUES)) {
      racine.classList.toggle(`cc-lang-${code}`, code === etat.langue);
    }
    racine.classList.toggle('cc-jetons', ctx.enJetons());
  }
  if (document.documentElement) document.documentElement.lang = etat.langue;
  document.querySelectorAll('[data-t-aria]').forEach(el => {
    if (!ariaOrigine.has(el)) ariaOrigine.set(el, el.getAttribute('aria-label'));
    el.setAttribute('aria-label', DICO[el.dataset.tAria]?.[etat.langue] ?? ariaOrigine.get(el));
  });
  document.querySelectorAll('[data-absent]').forEach(el => {
    el.dataset.absent = el.dataset.erreur === '1' ? tr('etat.erreur') : tr('etat.absent');
  });
  document.querySelectorAll('[data-sessions-recherche]').forEach(el => {
    el.placeholder = tr('sessions.recherche.placeholder');
  });
}

function construireBoutonsLangues() {
  const conteneur = document.getElementById('langues');
  if (!conteneur || conteneur.querySelector('[data-langue]')) return;
  conteneur.replaceChildren(...Object.keys(LANGUES).map(code => {
    const bouton = document.createElement('button');
    bouton.setAttribute('type', 'button');
    bouton.dataset.langue = code;
    bouton.textContent = LANGUES[code].nom;
    bouton.setAttribute('aria-pressed', String(code === etat.langue));
    bouton.addEventListener('click', () => choisirLangue(code));
    return bouton;
  }));
}

function construireSelectAnnees() {
  const multi = etat.annees.length >= 2;
  document.querySelectorAll('[data-periode-annee]').forEach(sel => {
    sel.hidden = !multi;
    const neutre = document.createElement('option');
    neutre.value = '';
    neutre.disabled = true;
    neutre.textContent = tr('periode.annee');
    const options = etat.annees.map(an => {
      const opt = document.createElement('option');
      opt.value = an;
      opt.textContent = an;
      return opt;
    });
    sel.replaceChildren(neutre, ...options);
  });
}

function synchroniserControlesPeriode() {
  const periode = etat.periode;
  const estAnnee = MOTIF_ANNEE.test(periode);
  const plage = extrairePlageDates(periode);
  let clePer = periode;
  if (estAnnee) clePer = 'annee';
  else if (plage) clePer = 'perso';

  document.querySelectorAll('[data-periode]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.periode === periode));
  });
  document.querySelectorAll('[data-periode-annee]').forEach(sel => {
    const anneeActive = estAnnee && etat.annees.includes(periode);
    sel.value = anneeActive ? periode : '';
    if (anneeActive) sel.dataset.actif = 'true';
    else delete sel.dataset.actif;
  });

  const libelleCourt = plage
    ? formaterPlageCourte(plage[0], plage[1], etat.langue, etat.dernierJour)
    : '';
  const libelleLong = plage
    ? formaterPlagePhrase(plage[0], plage[1], etat.langue, etat.dernierJour)
    : '';

  document.querySelectorAll('[data-periode-dates]').forEach(b => {
    b.setAttribute('aria-pressed', String(Boolean(plage)));
    const defaut = b.querySelector?.('[data-dates-defaut]');
    const libelle = b.querySelector?.('[data-dates-libelle]');
    if (defaut) defaut.hidden = Boolean(plage);
    if (libelle) {
      libelle.hidden = !plage;
      libelle.textContent = libelleCourt;
    }
  });

  document.querySelectorAll('[data-per]').forEach(el => {
    el.hidden = el.dataset.per !== clePer;
  });
  if (estAnnee) {
    document.querySelectorAll('[data-per-annee]').forEach(el => {
      el.textContent = periode;
    });
  }
  if (plage) {
    document.querySelectorAll('[data-per-perso]').forEach(el => {
      el.textContent = libelleCourt;
    });
    document.querySelectorAll('[data-per-perso-long]').forEach(el => {
      el.textContent = libelleLong;
    });
  }
}

let rafraichirDetailsMaj = null;
let actualiserScrollspy = null;
let actualiserHauteurSticky = null;

function plageInitialeDates() {
  return extrairePlageDates(etat.periode)
    ?? bornesPeriode(etat.periode, etat.dernierJour)
    ?? [etat.premierJour || etat.dernierJour, etat.dernierJour];
}

function fermerPanneauDates({ rendreFocus = false } = {}) {
  const panneau = document.querySelector('[data-dates-panneau]');
  if (!panneau || panneau.hidden) return;
  panneau.hidden = true;
  const bouton = document.querySelector('[data-periode-dates]');
  if (bouton) {
    bouton.setAttribute('aria-expanded', 'false');
    if (rendreFocus) bouton.focus?.();
  }
  if (actualiserHauteurSticky) actualiserHauteurSticky();
}

function ouvrirPanneauDates() {
  const panneau = document.querySelector('[data-dates-panneau]');
  if (!panneau) return;
  const [debut, fin] = plageInitialeDates();
  const inputDebut = panneau.querySelector('[data-date-debut]');
  const inputFin = panneau.querySelector('[data-date-fin]');
  if (inputDebut) inputDebut.value = debut || '';
  if (inputFin) inputFin.value = fin || '';
  panneau.hidden = false;
  const bouton = document.querySelector('[data-periode-dates]');
  if (bouton) bouton.setAttribute('aria-expanded', 'true');
  if (actualiserHauteurSticky) actualiserHauteurSticky();
  inputDebut?.focus?.();
}

function brancherPanneauDates() {
  const bouton = document.querySelector('[data-periode-dates]');
  const panneau = document.querySelector('[data-dates-panneau]');
  if (!bouton || !panneau) return;
  const inputDebut = panneau.querySelector('[data-date-debut]');
  const inputFin = panneau.querySelector('[data-date-fin]');
  const btnOk = panneau.querySelector('[data-dates-ok]');

  const appliquer = (source, fermer) => {
    let debut = inputDebut?.value ?? '';
    let fin = inputFin?.value ?? '';
    if (source === 'debut' && jourIsoValide(debut) && (!jourIsoValide(fin) || debut > fin)) {
      fin = debut;
      if (inputFin) inputFin.value = debut;
    } else if (source === 'fin' && jourIsoValide(fin) && (!jourIsoValide(debut) || fin < debut)) {
      debut = fin;
      if (inputDebut) inputDebut.value = fin;
    }
    if (jourIsoValide(debut) && jourIsoValide(fin) && debut <= fin) {
      choisirPeriode(`${debut}..${fin}`);
    }
    if (fermer) fermerPanneauDates();
  };

  bouton.addEventListener('click', () => {
    if (panneau.hidden) ouvrirPanneauDates();
    else fermerPanneauDates();
  });
  inputDebut?.addEventListener('change', () => appliquer('debut', false));
  inputFin?.addEventListener('change', () => appliquer('fin', false));
  btnOk?.addEventListener('click', () => appliquer(null, true));

  for (const [input, source] of [[inputDebut, 'debut'], [inputFin, 'fin']]) {
    input?.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        appliquer(source, true);
      }
    });
  }

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && !panneau.hidden) fermerPanneauDates({ rendreFocus: true });
  });
  document.addEventListener('click', ev => {
    if (panneau.hidden) return;
    const cible = ev.target;
    if (panneau.contains?.(cible) || bouton.contains?.(cible)) return;
    fermerPanneauDates();
  });
}

function appliquerLangue(code) {
  etat.langue = code;
  libelles.langue = code;
  libelles.formats = LANGUES[code];
  document.querySelectorAll('[data-langue]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.langue === code));
  });
  document.querySelectorAll('[data-periode-annee] option[value=""]').forEach(opt => {
    opt.textContent = tr('periode.annee');
  });
  appliquerLibelles();
  synchroniserControlesPeriode();
  synchroniserSource(); // noms des flèches de « Outils affichés »
  if (rafraichirDetailsMaj) rafraichirDetailsMaj();
  if (etat.charge) toutRedessiner();
}

function choisirLangue(code) {
  ecrireStockage('cc-langue', code);
  appliquerLangue(code);
}

// Coût et jetons ont chacun leur colonne ; la liste suit d'abord l'unité affichée
const champTotal = () => (etat.unite === 'jetons' ? 'totalJetons' : 'cout');
const triParDefaut = () => ({ champ: champTotal(), sens: -1 });

function choisirUnite(unite) {
  const change = unite !== etat.unite;
  etat.unite = unite;
  // Un tri sur l'autre total suit l'unité ; un tri choisi sur une autre colonne reste
  if (change && ['cout', 'totalJetons'].includes(etat.tri.champ)) etat.tri = { ...etat.tri, champ: champTotal() };
  synchroniserTri();
  ecrireStockage('cc-unite', unite);
  document.querySelectorAll('[data-unite]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.unite === unite));
  });
  appliquerLibelles();
  if (rafraichirDetailsMaj) rafraichirDetailsMaj();
  if (etat.charge) toutRedessiner();
}

function choisirPeriode(periode, { sauver = true } = {}) {
  etat.periode = periode;
  if (sauver) ecrireStockage('cc-periode', periode);
  // Choisir un préréglage fixe ou une année replie aussitôt le panneau de dates personnalisées.
  if (!extrairePlageDates(periode)) fermerPanneauDates();
  synchroniserControlesPeriode();
  if (etat.charge) dessinerListe(DESSINS_PERIODE);
}

function choisirGrain(grain, { sauver = true } = {}) {
  etat.grain = grain;
  if (sauver) ecrireStockage('cc-grain', grain);
  document.querySelectorAll('[data-grain]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.grain === grain));
  });
  if (etat.charge) dessinerListe(DESSINS_TENDANCES);
}

function choisirGrainHeures(grain, { sauver = true } = {}) {
  etat.grainHeures = grain;
  if (sauver) ecrireStockage('cc-grain-heures', grain);
  document.querySelectorAll('[data-grain-heures]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.grainHeures === grain));
  });
  if (etat.charge) dessinerListe(DESSINS_HEURES);
}

const estBoutonAnonyme = bouton => bouton.dataset.anonyme === '1';

function synchroniserAnonyme() {
  document.querySelectorAll('[data-anonyme]').forEach(b => {
    b.setAttribute('aria-pressed', String(estBoutonAnonyme(b) === etat.anonyme));
  });
}

// Noms de dossiers masqués (captures d'écran à partager) ou visibles
function choisirAnonyme(anonyme) {
  etat.anonyme = anonyme;
  ecrireStockage('cc-anonyme', etat.anonyme ? '1' : '0');
  synchroniserAnonyme();
  // Le texte tapé peut être un vrai nom de dossier : il resterait lisible dans le champ de recherche
  if (etat.anonyme) etat.filtreSessions = { ...etat.filtreSessions, texte: '' };
  if (etat.charge) dessinerListe(['vueDossiers', 'vueSessions']);
}

// Export CSV 100 % hors ligne avec BOM UTF-8 (lecture directe sous Excel Windows).
function telechargerCsv(nomFichier, contenu) {
  if (typeof document === 'undefined' || typeof Blob !== 'function' || typeof URL?.createObjectURL !== 'function') {
    return;
  }
  const blob = new Blob(['\uFEFF' + contenu], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const lien = document.createElement('a');
  lien.href = url;
  lien.download = nomFichier;
  document.body?.append?.(lien);
  lien.click?.();
  lien.remove?.();
  const minuteur = setTimeout(() => URL.revokeObjectURL(url), 1000);
  minuteur?.unref?.();
}

const CONSTRUCTEURS_CSV = {
  plafond: construireCsvPlafond,
  plafondFable: construireCsvPlafondFable,
  sessions: construireCsvSessions,
  vueJours: construireCsvJours,
  vueHeures: construireCsvHeures,
};

function exporterCsv(cible) {
  const construire = CONSTRUCTEURS_CSV[cible];
  if (!construire) return;
  const { nomFichier, contenu, nbLignes } = construire(ctx);
  if (!nbLignes) return;
  telechargerCsv(nomFichier, contenu);
}

// Même colonne : ordre inverse ; autre colonne : son ordre de départ (attribut data-tri… de l'en-tête)
function triSuivant(tri, champ, depart) {
  if (tri.champ === champ) return { champ, sens: -tri.sens };
  return { champ, sens: depart === 'asc' ? 1 : -1 };
}

function trierPlafonds(th) {
  etat.triPlafond = triSuivant(etat.triPlafond, th.dataset.field, th.dataset.triPlafond);
  document.querySelectorAll('[data-tri-plafond]').forEach(el => {
    const sens = etat.triPlafond.sens > 0 ? 'ascending' : 'descending';
    el.setAttribute('aria-sort', el.dataset.field === etat.triPlafond.champ ? sens : 'none');
  });
  if (etat.charge) dessinerListe(['tabPlafond']);
}

function brancherTri(selecteur, trier) {
  document.querySelectorAll(selecteur).forEach(th => {
    th.addEventListener('click', () => trier(th));
    th.addEventListener('keydown', ev => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        trier(th);
      }
    });
  });
}

// Colonne entière (th), ou l'un des boutons de la première : dossier, modèle et début y partagent la même cellule
function trierSessions(el) {
  const champ = el.dataset.field;
  etat.tri = triSuivant(etat.tri, champ, el.dataset.tri);
  synchroniserTri();
  if (etat.charge) dessinerListe(['vueSessions']);
}

function synchroniserTri() {
  const sens = etat.tri.sens > 0 ? 'ascending' : 'descending';
  document.querySelectorAll('[data-tri]').forEach(el => {
    const ordre = el.dataset.field === etat.tri.champ ? sens : 'none';
    // aria-sort n'existe que sur un en-tête : un bouton le reporte sur le sien
    if (el.tagName !== 'BUTTON') { el.setAttribute('aria-sort', ordre); return; }
    el.dataset.ordre = ordre;
  });
  document.querySelectorAll('th[data-tris]').forEach(th => {
    const actif = [...th.querySelectorAll('[data-tri]')].some(el => el.dataset.field === etat.tri.champ);
    th.setAttribute('aria-sort', actif ? sens : 'none');
  });
}

function majFiltreSessions(modif) {
  etat.filtreSessions = { ...etat.filtreSessions, ...modif };
  if (!etat.charge) return;
  // Le modèle choisi filtre presque toute la page, le dossier et la recherche les seules sessions
  dessinerListe(Object.hasOwn(modif, 'modele') ? NOMS_VUE : ['vueTout', 'vueDossiers', 'vueSessions']);
}

function reinitialiserFiltreSessions() {
  majFiltreSessions({ texte: '', projet: '', modele: '' });
}

function choisirProjetSessions(projet) {
  const cible = String(projet ?? '');
  const suivant = etat.filtreSessions.projet === cible ? '' : cible;
  majFiltreSessions({ projet: suivant });
  if (suivant) {
    const section = document.getElementById?.('sessions');
    if (section?.scrollIntoView) {
      const reduit = globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
      section.scrollIntoView({ behavior: reduit ? 'auto' : 'smooth', block: 'start' });
    }
  }
}

ctx.choisirProjetSessions = choisirProjetSessions;
// Un second clic sur le même modèle le désélectionne
ctx.choisirModele = modele => majFiltreSessions({ modele: etat.filtreSessions.modele === modele ? '' : modele });

function brancherFiltresSessions() {
  document.querySelectorAll('[data-sessions-recherche]').forEach(input => {
    input.addEventListener('input', () => majFiltreSessions({ texte: input.value }));
  });
  document.querySelectorAll('[data-sessions-projet]').forEach(sel => {
    sel.addEventListener('change', () => majFiltreSessions({ projet: ctx.resoudreDossier(sel.value) }));
  });
  document.querySelectorAll('[data-sessions-modele]').forEach(sel => {
    sel.addEventListener('change', () => majFiltreSessions({ modele: sel.value }));
  });
  document.querySelectorAll('[data-sessions-reset]').forEach(btn => {
    btn.addEventListener('click', reinitialiserFiltreSessions);
  });
}

function etatSourcesDOM(valeur) {
  for (const el of document.querySelectorAll('[data-draw]')) {
    if (valeur) el.dataset.dashSourceState = valeur;
    else delete el.dataset.dashSourceState;
  }
}

function synchroniserFuseau() {
  const fuseau = ctx.fuseau();
  document.querySelectorAll('[data-fuseau]').forEach(el => {
    el.textContent = fuseau;
  });
}

let seqChargement = 0;
let majEnCours = false;

function aErreurLot(brutes) {
  const entrees = Object.values(brutes ?? {});
  return !entrees.length || entrees.some(t => t?.status === 'error');
}

function synchroniserBanniereErreur(visible) {
  document.querySelectorAll('[data-erreur-lot]').forEach(el => {
    el.hidden = !visible;
  });
}

function synchroniserBoutonReessayer(desactive) {
  document.querySelectorAll('[data-reessayer]').forEach(b => {
    b.disabled = Boolean(desactive);
  });
}

function viderDonnees() {
  etat.premierJour = '';
  etat.dernierJour = '';
  etat.annees = [];
  etat.brutes = {};
  etat.tables = {};
  noterModelesConnus(null);
  etat.source = sourceAffichable(etat.sourceVoulue, etat.brutes, etat.outils);
  synchroniserSource();
}

// La classe de `.cc` montre les textes et les cartes de la source affichée (theme.css)
function synchroniserSource() {
  document.querySelector('.cc')?.classList.toggle('cc-source-antigravity', etat.source === 'antigravity');
  synchroniserOutils({ choisirSource, choisirOutils });
  synchroniserLecture();
}

// Met dans `etat` les tables de la source affichée et ses dates : chaque source a ses jours et ses années.
// Rend vrai si l'une de ses tables est en erreur.
function installerTables() {
  const precedente = etat.source;
  etat.source = sourceAffichable(etat.sourceVoulue, etat.brutes, etat.outils);
  // Sans choix, celui du premier chargement est gardé : Actualiser ne doit pas changer d'outil
  etat.sourceVoulue ??= etat.source;
  const antigravity = etat.source === 'antigravity';
  const lues = antigravity ? vueAntigravity(etat.brutes) : vueClaude(etat.brutes);
  noterModelesConnus(lues);
  etat.premierJour = premierJourDonnees(lues);
  etat.dernierJour = dernierJourDonnees(lues);
  etat.annees = anneesDonnees(lues);
  etat.tables = lues;
  document.querySelectorAll('[data-detail-absent]').forEach(el => {
    el.hidden = !(antigravity ? detailAbsentAntigravity : detailAbsent)(etat.brutes);
  });
  // Un dossier, un modèle ou un tri de l'autre source fausserait le tableau des sessions sans raison visible
  if (etat.source !== precedente) {
    etat.filtreSessions = { texte: '', projet: '', modele: '' };
    etat.tri = triParDefaut();
    synchroniserTri();
  }
  // Une année mémorisée qui n'existe plus (ou un jeu sur une seule année où le sélecteur est masqué) revient à 90 j.
  if (MOTIF_ANNEE.test(etat.periode) && (etat.annees.length < 2 || !etat.annees.includes(etat.periode))) {
    etat.periode = PERIODE_DEFAUT;
  }
  synchroniserSource();
  return aErreurLot(lues);
}

function afficherDonnees() {
  synchroniserFuseau();
  construireSelectAnnees();
  synchroniserControlesPeriode();
  etat.charge = true;
  toutRedessiner();
}

function choisirSource(source) {
  etat.sourceVoulue = source;
  ecrireStockage('cc-source', source);
  if (!etat.charge || source === etat.source) return;
  // Une année absente de l'autre source a pu être remplacée par 90 j : le choix mémorisé reprend la main au retour
  const periode = lireStockage('cc-periode');
  if (periode && periodeValide(periode)) etat.periode = periode;
  synchroniserBanniereErreur(installerTables());
  afficherDonnees();
}

// Cases et ordre. Décocher l'outil affiché ouvre le premier qui reste ; sinon la vue ne bouge pas.
function choisirOutils(outils) {
  etat.outils = outils;
  ecrireStockage('cc-outils', ecrireOutils(outils));
  const affiches = outilsAffiches(outils, sourcesPresentes(etat.brutes));
  if (affiches.includes(etat.source)) synchroniserSource();
  else choisirSource(affiches[0]);
}

function choisirOuverture(ouverture) {
  etat.ouverture = ouverture;
  ecrireStockage('cc-ouverture', ouverture);
  // La page a pu s'ouvrir sur un autre outil que le dernier cliqué : « dernier consulté » doit rendre celui-ci
  if (ouverture === 'dernier') ecrireStockage('cc-source', etat.source);
  synchroniserSource();
}

function afficherEchecInitial() {
  viderDonnees();
  synchroniserBanniereErreur(true);
  afficherDonnees();
}

async function chargerDonnees({ rechargement = false, chargerLotFn = chargerLot } = {}) {
  const monSeq = ++seqChargement;
  synchroniserBoutonReessayer(true);
  if (rechargement) etatSourcesDOM('refreshing');
  let erreurLot = false;
  try {
    const brutes = await chargerLotFn();
    if (monSeq !== seqChargement) return;
    if (rechargement && !sourceLisible(etat.sourceVoulue, brutes, etat.outils)) {
      throw new Error(tr('etat.erreur'));
    }
    etat.brutes = brutes ?? {};
    erreurLot = installerTables();
  } catch (e) {
    if (monSeq !== seqChargement) return;
    // Rechargement avec données déjà affichées : garder les tables et laisser Actualiser montrer l'erreur.
    // Sans données encore affichées : sortir des squelettes et afficher la bannière avant de remonter l'erreur.
    if (rechargement) {
      if (!etat.charge) afficherEchecInitial();
      throw e;
    }
    console.error('chargement des tables', e);
    erreurLot = true;
    viderDonnees();
  } finally {
    if (monSeq === seqChargement) {
      etatSourcesDOM(null);
      synchroniserBoutonReessayer(majEnCours);
    }
  }
  if (monSeq !== seqChargement) return;
  synchroniserBanniereErreur(erreurLot);
  afficherDonnees();
}

function brancherBoutonMaj({ lancerMajFn = lancerMaj, chargerLotFn = chargerLot } = {}) {
  const carte = monterCarteMaj({
    etat,
    ctx,
    formateurCache,
    chargerDonnees,
    synchroniserBoutonReessayer,
    surDebutMaj: () => {
      majEnCours = true;
      bloquerLecture(true);
      return ++seqChargement;
    },
    surFinMaj: (seqMaj, antigravity) => {
      majEnCours = false;
      bloquerLecture(false, antigravity);
      if (seqMaj === seqChargement) etatSourcesDOM(null);
      synchroniserBoutonReessayer(false);
    },
    estMajEnCours: () => majEnCours,
    lancerMajFn,
    chargerLotFn,
  });
  if (!carte) return;
  rafraichirDetailsMaj = carte.afficherDetail;
  brancherLecture(carte.lancer);
}

// Reconstitue l'état minimal des sources du nouvel export (dashboard-date.js) pour prévoir quel outil rouvrirait.
function brutesDepuisSources(sources) {
  if (!sources || typeof sources !== 'object') return etat.brutes;
  const brutes = { jours: { status: 'ok', data: sources.claude ? [{}] : [] } };
  if (Object.hasOwn(sources, 'antigravity')) {
    for (const nom of ['projets', 'modeles', 'sessions', 'compactages']) {
      brutes[`${nom}_antigravity`] = { status: 'ok', data: [] };
    }
    brutes.jours_antigravity = { status: 'ok', data: sources.antigravity ? [{}] : [] };
  }
  return brutes;
}

// Ce qu'un rechargement effacerait : filtre, tri, plage de dates en cours de saisie, texte sélectionné, ou outil
// différent de celui de l'ouverture. La page ne se recharge alors pas toute seule.
function rechargementAPerdre() {
  const depart = triParDefaut();
  const autreTri = (tri, champ, sens) => tri.champ !== champ || tri.sens !== sens;
  // Relus dans le stockage, comme à l'ouverture : un autre onglet ou un refus du navigateur changerait sinon d'outil
  const outilsStockes = lireStockage('cc-outils');
  const outils = outilsStockes === null ? etat.outils : lireOutils(outilsStockes);
  const ouvertureStockee = lireStockage('cc-ouverture');
  let ouverture = etat.ouverture;
  if (ouvertureStockee !== null) ouverture = ouvertureStockee === 'premier' ? 'premier' : 'dernier';
  const voulue = sourceAOuvrir({ outils, ouverture, derniere: lireStockage('cc-source') });
  const brutesCibles = brutesDepuisSources(globalThis.consoSourcesDonnees);
  return Object.values(etat.filtreSessions).some(Boolean)
    || autreTri(etat.tri, depart.champ, depart.sens)
    // Tableau absent de la vue Antigravity : son tri, gardé en mémoire, y bloquerait la page sans raison visible
    || (etat.source === 'claude' && autreTri(etat.triPlafond, 'semaine', -1))
    || sourceAffichable(voulue, brutesCibles, outils) !== etat.source
    || document.querySelector('[data-dates-panneau]')?.hidden === false
    || Boolean(globalThis.getSelection?.()?.toString());
}

// Un redimensionnement envoie des dizaines d’événements : on attend 150 ms de calme pour ne redessiner qu’une
// fois, et seulement si la largeur arrondie a changé (une variation de hauteur ne change rien aux graphiques).
function brancherRedimensionnement() {
  const cible = document.querySelector('.cc-contenu') ?? document.body;
  let derniereLargeur = Math.round(cible.getBoundingClientRect().width);
  let minuteur = null;
  const planifier = largeur => {
    const arrondie = Math.round(largeur);
    if (arrondie === derniereLargeur) return;
    derniereLargeur = arrondie;
    clearTimeout(minuteur);
    minuteur = setTimeout(() => {
      if (etat.charge) dessinerListe(DESSINS_GRAPHIQUES);
    }, 150);
  };
  if (typeof ResizeObserver === 'function') {
    const observateur = new ResizeObserver(entrees => {
      const entree = entrees[0];
      if (entree) planifier(entree.contentRect.width);
    });
    observateur.observe(cible);
  } else {
    window.addEventListener('resize', () => planifier(window.innerWidth));
  }
}

// Hauteur réelle de la zone collante (.cc-topbar sur desktop ; .cc-topbar-ctrl + .cc-dates-panneau + .cc-nav sous
// 960 px) pour caler --barre-ctrl-h, --ctrl-h, scroll-margin-top (--sticky-h) et la ligne de lecture du scrollspy.
function mesurerBarresSticky() {
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') {
    return { barreCtrlH: 0, ctrlH: 0, stickyH: 76 };
  }
  const ctrl = document.querySelector('.cc-topbar-ctrl');
  if (ctrl && getComputedStyle(ctrl).position === 'sticky') {
    const barreCtrlH = ctrl.getBoundingClientRect().height;
    const panneau = document.querySelector('.cc-dates-panneau');
    const datesH = panneau && !panneau.hidden && getComputedStyle(panneau).position === 'sticky'
      ? panneau.getBoundingClientRect().height
      : 0;
    const ctrlH = barreCtrlH + datesH;
    const nav = document.querySelector('.cc-nav');
    const navH = nav && getComputedStyle(nav).position === 'sticky'
      ? nav.getBoundingClientRect().height
      : 0;
    return { barreCtrlH, ctrlH, stickyH: Math.ceil(ctrlH + navH) };
  }
  const topbar = document.querySelector('.cc-topbar');
  if (topbar && getComputedStyle(topbar).position === 'sticky') {
    return { barreCtrlH: 0, ctrlH: 0, stickyH: Math.ceil(topbar.getBoundingClientRect().height) };
  }
  return { barreCtrlH: 0, ctrlH: 0, stickyH: 0 };
}

function hauteurBarreSticky() {
  return mesurerBarresSticky().stickyH;
}

function brancherHauteurSticky() {
  if (typeof window === 'undefined' || !document.documentElement?.style) return;
  const maj = () => {
    const { barreCtrlH, ctrlH, stickyH } = mesurerBarresSticky();
    if (barreCtrlH > 0) document.documentElement.style.setProperty('--barre-ctrl-h', `${Math.round(barreCtrlH)}px`);
    if (ctrlH > 0) document.documentElement.style.setProperty('--ctrl-h', `${Math.round(ctrlH)}px`);
    if (stickyH > 0) document.documentElement.style.setProperty('--sticky-h', `${stickyH}px`);
  };
  actualiserHauteurSticky = maj;
  maj();
  const cibles = [
    document.querySelector('.cc-topbar'),
    document.querySelector('.cc-topbar-ctrl'),
    document.querySelector('.cc-dates-panneau'),
    document.querySelector('.cc-nav'),
  ].filter(Boolean);
  if (typeof ResizeObserver === 'function' && cibles.length) {
    const observateur = new ResizeObserver(maj);
    for (const el of cibles) observateur.observe(el);
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('resize', maj, { passive: true });
  }
}

// Cartes sans lien à elles, dans la rubrique d'une autre
const ALIAS_SCROLLSPY = { dossiers: 'repartition' };

// Mise en évidence déterministe de la section visible dans la barre de navigation.
function brancherScrollspy() {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  const liens = [...document.querySelectorAll('.cc-nav a[href^="#"]')];
  if (!liens.length) return;
  const parId = new Map(liens.map(a => [a.getAttribute('href').slice(1), a]));
  const cibles = [];
  for (const id of parId.keys()) {
    const el = document.getElementById(id);
    // Lien propre à une source : ignoré, comme sa section, quand l'autre est affichée
    const pour = parId.get(id).dataset?.pour;
    if (el) cibles.push({ el, navId: id, pour });
    for (const [aliasId, cibleNav] of Object.entries(ALIAS_SCROLLSPY)) {
      if (cibleNav !== id) continue;
      const aliasEl = document.getElementById(aliasId);
      if (aliasEl) cibles.push({ el: aliasEl, navId: id, pour });
    }
  }
  if (!cibles.length) return;

  let actifCourant = '';
  const activer = id => {
    if (id === actifCourant) return;
    actifCourant = id;
    for (const [idSection, lien] of parId) {
      const actif = idSection === id;
      lien.classList.toggle('cc-nav-actif', actif);
      if (actif) lien.setAttribute('aria-current', 'location');
      else lien.removeAttribute('aria-current');
    }
  };

  // Celles de l'autre source, cachées, ne comptent pas : ni en haut, ni en bas de page
  const ciblesVisibles = () => cibles.filter(({ el, pour }) => !el.hidden && (!pour || pour === etat.source));
  const calculer = () => {
    const visibles = ciblesVisibles();
    // En bas de page, la dernière carte peut rester sous la ligne de lecture : on l'active de façon réversible.
    const enBas = window.scrollY > 0
      && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 24;
    if (enBas) {
      activer((visibles.at(-1) ?? cibles.at(-1)).navId);
      return;
    }
    const ligneLecture = hauteurBarreSticky() + Math.min(140, window.innerHeight * 0.22);
    let actif = (visibles[0] ?? cibles[0]).navId;
    for (const { el, navId } of visibles) {
      const rect = el.getBoundingClientRect();
      if (rect.height === 0) continue;
      if (rect.top <= ligneLecture) actif = navId;
    }
    activer(actif);
  };

  let enAttente = false;
  const planifier = () => {
    if (enAttente) return;
    enAttente = true;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : cb => cb();
    raf(() => {
      enAttente = false;
      calculer();
    });
  };

  actualiserScrollspy = planifier;
  calculer();
  window.addEventListener('scroll', planifier, { passive: true });
  window.addEventListener('resize', planifier, { passive: true });
}

function demarrer() {
  construireBoutonsLangues();
  document.querySelectorAll('[data-ouverture]').forEach(b => {
    b.addEventListener('click', () => choisirOuverture(b.dataset.ouverture));
  });
  document.querySelectorAll('[data-unite]').forEach(b => {
    b.addEventListener('click', () => choisirUnite(b.dataset.unite));
  });
  document.querySelectorAll('[data-periode]').forEach(b => {
    b.addEventListener('click', () => choisirPeriode(b.dataset.periode));
  });
  document.querySelectorAll('[data-periode-annee]').forEach(sel => {
    sel.addEventListener('change', () => {
      if (sel.value) choisirPeriode(sel.value);
    });
  });
  document.querySelectorAll('[data-grain]').forEach(b => {
    b.addEventListener('click', () => choisirGrain(b.dataset.grain));
  });
  document.querySelectorAll('[data-grain-heures]').forEach(b => {
    b.addEventListener('click', () => choisirGrainHeures(b.dataset.grainHeures));
  });
  document.querySelectorAll('[data-anonyme]').forEach(b => {
    b.addEventListener('click', () => choisirAnonyme(estBoutonAnonyme(b)));
  });
  document.querySelectorAll('[data-csv]').forEach(b => {
    b.addEventListener('click', () => exporterCsv(b.dataset.csv));
  });
  document.querySelectorAll('[data-vue-tout]').forEach(b => {
    b.addEventListener('click', () => {
      majFiltreSessions({ projet: '', modele: '' });
      // Le bouton vient de se cacher : le focus passe à la première case, sinon il repartirait du haut de la page
      document.querySelector('[data-draw="vueModeles"] button')?.focus({ preventScroll: true });
    });
  });
  document.querySelectorAll('[data-reessayer]').forEach(b => {
    b.addEventListener('click', () => {
      if (b.disabled || majEnCours) return;
      chargerDonnees({ rechargement: false });
    });
  });
  brancherTri('[data-tri]', trierSessions);
  brancherTri('[data-tri-plafond]', trierPlafonds);

  synchroniserSource();
  synchroniserAnonyme();
  construireSelectAnnees();
  etat.tri = triParDefaut(); // unité et source mémorisées : la page peut s'ouvrir déjà en jetons
  choisirUnite(etat.unite);
  choisirGrain(etat.grain, { sauver: false });
  choisirGrainHeures(etat.grainHeures, { sauver: false });
  appliquerLangue(etat.langue);
  choisirPeriode(etat.periode, { sauver: false });

  brancherReglages();
  brancherPanneauDates();
  brancherFiltresSessions();
  brancherBoutonMaj();
  brancherHauteurSticky();
  brancherRedimensionnement();
  brancherScrollspy();
  brancherHorloge();
  brancherRechargement({ etat, aPerdre: rechargementAPerdre });
  chargerDonnees({ rechargement: false });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', demarrer, { once: true });
  } else {
    demarrer();
  }
}

export {
  etat, ctx, DESSINS_PERIODE, aErreurLot, marquerAbsence, dessinerUn, appliquerLibelles,
  appliquerLangue, choisirPeriode, chargerDonnees, brancherBoutonMaj, brancherPanneauDates,
  brancherFiltresSessions, choisirProjetSessions, reinitialiserFiltreSessions,
  choisirAnonyme, telechargerCsv, exporterCsv, choisirSource, choisirOutils, choisirOuverture, choisirUnite,
  choisirGrainHeures, suivreHeure, brancherHorloge, rechargementAPerdre,
};
