// État global de la page, persistance localStorage, cache des formateurs Intl et contexte partagé (`ctx`).
import { libelles } from './libelles.js';
import {
  LANGUES, LANGUE_PAR_DEFAUT, tr,
  jourCourt, jourLong, moisCourt, moisLong, dateCourteUTC, dateHeureParis,
} from './dico.js';
import { PERIODE_DEFAUT, periodeValide, fuseauDonnees } from './donnees.js';
import { construireAnonymatDossiers } from './graphiques-calcul.js';
import { SANS_DOSSIER, SOURCE_DEFAUT, lireOutils, sourceAOuvrir, tablesClaude } from './antigravity.js';
import { nomModele } from './modeles.js';

const JOUR_MS = 86_400_000;
const GRAINS = ['jours', 'semaines', 'mois'];
const cacheFormateurs = new Map();

export function formateurCache(cle, fabrique) {
  let f = cacheFormateurs.get(cle);
  if (!f) {
    f = fabrique();
    cacheFormateurs.set(cle, f);
  }
  return f;
}

export function lireStockage(cle) {
  if (typeof document === 'undefined') return null;
  try { return localStorage.getItem(cle); } catch { return null; }
}

export function ecrireStockage(cle, valeur) {
  if (typeof document === 'undefined') return;
  try { localStorage.setItem(cle, valeur); } catch {}
}

export function effacerStockage(cle) {
  if (typeof document === 'undefined') return;
  try { localStorage.removeItem(cle); } catch {}
}

export const etat = {
  langue: LANGUE_PAR_DEFAUT,
  // Outils cochés et leur ordre, puis lequel ouvrir : le dernier consulté, ou toujours le premier de la liste
  outils: lireOutils(),
  ouverture: 'dernier',
  // Source choisie (null : aucune), puis source affichée : la première peut être éteinte (installerTables dans app.js)
  sourceVoulue: null,
  source: SOURCE_DEFAUT,
  unite: 'usd',
  periode: PERIODE_DEFAUT,
  grain: 'semaines',
  grainHeures: 'jours',
  anonyme: false,
  annees: [],
  premierJour: '',
  dernierJour: '',
  tri: { champ: 'cout', sens: -1 },
  triPlafond: { champ: 'semaine', sens: -1 },
  // Filtres de #sessions non persistés pour ne jamais masquer silencieusement des sessions au rechargement.
  filtreSessions: { texte: '', projet: '', modele: '' },
  // Tables de l'export, toutes sources ; `tables` ne contient que celles de la source affichée
  brutes: {},
  tables: {},
  charge: false,
};

// Un choix enregistré l’emporte sur la langue du navigateur ; une valeur inconnue (ancienne version, langue
// retirée) est ignorée plutôt que de casser la page.
const codeNav = (globalThis.navigator?.language || '').toLowerCase().split('-')[0];
if (Object.hasOwn(LANGUES, codeNav)) etat.langue = codeNav;
const langueSauvee = lireStockage('cc-langue');
if (langueSauvee && Object.hasOwn(LANGUES, langueSauvee)) etat.langue = langueSauvee;
etat.outils = lireOutils(lireStockage('cc-outils'));
if (lireStockage('cc-ouverture') === 'premier') etat.ouverture = 'premier';
etat.sourceVoulue = sourceAOuvrir({ ...etat, derniere: lireStockage('cc-source') });
// Affichée d'emblée pour ne pas montrer les titres de l'autre source pendant le chargement
etat.source = etat.sourceVoulue ?? etat.outils.find(o => o.coche)?.id ?? SOURCE_DEFAUT;
if (lireStockage('cc-unite') === 'jetons') etat.unite = 'jetons';
const periodeSauvee = lireStockage('cc-periode');
if (periodeSauvee && periodeValide(periodeSauvee)) etat.periode = periodeSauvee;
const grainSauve = lireStockage('cc-grain');
if (grainSauve && GRAINS.includes(grainSauve)) etat.grain = grainSauve;
const grainHeuresSauve = lireStockage('cc-grain-heures');
if (grainHeuresSauve && GRAINS.includes(grainHeuresSauve)) etat.grainHeures = grainHeuresSauve;
if (lireStockage('cc-anonyme') === '1') etat.anonyme = true;

// Numéros d'Antigravity à la suite de ceux de Claude Code : un dossier commun aux deux garde le même, et ceux de Claude
// Code ne dépendent pas de l'autre source.
function rangsDossiers() {
  if (etat.source !== 'antigravity') return construireAnonymatDossiers(etat.tables);
  const rangs = construireAnonymatDossiers(tablesClaude(etat.brutes));
  for (const nom of construireAnonymatDossiers(etat.tables).keys()) {
    if (nom !== SANS_DOSSIER && !rangs.has(nom)) rangs.set(nom, rangs.size + 1);
  }
  return rangs;
}

let tablesAnonymat = null;
let rangsAnonymat = new Map();
let nomsParRang = new Map();

function tableAnonymat() {
  if (tablesAnonymat !== etat.tables) {
    tablesAnonymat = etat.tables;
    rangsAnonymat = rangsDossiers();
    nomsParRang = new Map();
    for (const [nom, rang] of rangsAnonymat) nomsParRang.set(rang, nom);
  }
  return rangsAnonymat;
}

function rangDossier(cle) {
  const rangs = tableAnonymat();
  let rang = rangs.get(cle);
  if (rang === undefined) {
    rang = rangs.size + 1;
    rangs.set(cle, rang);
    nomsParRang.set(rang, cle);
  }
  return rang;
}

libelles.langue = etat.langue;
libelles.formats = LANGUES[etat.langue];

// Accesseurs plutôt que valeurs copiées : les fonctions de dessin lisent toujours la langue, l’unité et la période
// du moment, même quand elles sont rappelées plus tard (redimensionnement, infobulle).
const estAntigravity = () => etat.source === 'antigravity';

// Sous 10 $, au centime : un arrondi au dollar afficherait 0 pour un petit coût connu
function usdFin(v) {
  const format = formateurCache(`usdFin:${etat.langue}`, () => new Intl.NumberFormat(LANGUES[etat.langue].locale, {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'narrowSymbol',
  }));
  return v < 0.005 ? `< ${format.format(0.01)}` : format.format(v);
}

export const ctx = {
  get source() { return etat.source; },
  get langue() { return etat.langue; },
  get periode() { return etat.periode; },
  get grain() { return etat.grain; },
  get grainHeures() { return etat.grainHeures; },
  get anonyme() { return etat.anonyme; },
  get tri() { return etat.tri; },
  get triPlafond() { return etat.triPlafond; },
  get filtreSessions() { return etat.filtreSessions; },
  choisirProjetSessions: null,
  nomDossier(nom) {
    if (nom == null || String(nom) === '') return '';
    const cle = String(nom);
    // Ne révèle aucun nom : lisible aussi en mode anonyme
    if (estAntigravity() && cle === SANS_DOSSIER) return tr('dossier.sans');
    if (!etat.anonyme) return cle;
    return `${tr('dossier.anonyme')} ${rangDossier(cle)}`;
  },
  // Clé DOM opaque (#1, #2…) en mode anonyme pour ne jamais exposer le vrai nom dans <option value="…">.
  cleDossier(nom) {
    if (nom == null || String(nom) === '') return '';
    const cle = String(nom);
    if (!etat.anonyme) return cle;
    return `#${rangDossier(cle)}`;
  },
  resoudreDossier(cle) {
    if (cle == null || String(cle) === '') return '';
    const texte = String(cle);
    if (!etat.anonyme) return texte;
    tableAnonymat();
    const m = /^#(\d+)$/.exec(texte);
    return m ? (nomsParRang.get(Number(m[1])) ?? '') : '';
  },
  nomModele,
  choisirModele: null,
  premierJour: () => etat.premierJour,
  annees: () => etat.annees,
  dernierJour: () => etat.dernierJour,
  table(nom) {
    if (Object.hasOwn(etat.tables, nom)) return etat.tables[nom];
    return { status: etat.charge ? 'error' : 'loading', data: [] };
  },
  enJetons: () => etat.unite === 'jetons',
  champ: () => (etat.unite === 'jetons' ? 'jetons' : 'cout'),
  locale: () => LANGUES[etat.langue].locale,
  usd: v => {
    if (v > 0 && v < 10 && !Number.isInteger(v)) return usdFin(v);
    return formateurCache(`usd:${etat.langue}`, () => new Intl.NumberFormat(LANGUES[etat.langue].locale, {
      style: 'currency',
      currency: 'USD',
      currencyDisplay: 'narrowSymbol',
      maximumFractionDigits: 0,
    })).format(v);
  },
  compact: v => formateurCache(`compact:${etat.langue}`, () => new Intl.NumberFormat(LANGUES[etat.langue].locale, {
    notation: 'compact',
    maximumFractionDigits: 1,
  })).format(v),
  int: v => formateurCache(`int:${etat.langue}`, () => new Intl.NumberFormat(LANGUES[etat.langue].locale)).format(v),
  dec: s => String(s).replace('.', LANGUES[etat.langue].decimal),
  // Une part connue et non nulle ne s'affiche jamais 0 : « < 1 % »
  pct(v) {
    const format = formateurCache(`pct:${etat.langue}`, () => new Intl.NumberFormat(ctx.locale(), {
      style: 'percent',
      maximumFractionDigits: 0,
    }));
    return v > 0 && v < 0.005 ? `< ${format.format(0.01)}` : format.format(v);
  },
  // Évolution en % entier, signe toujours écrit
  evolution: v => formateurCache(`evolution:${etat.langue}`, () => new Intl.NumberFormat(ctx.locale(), {
    style: 'percent',
    maximumFractionDigits: 0,
    signDisplay: 'always',
  })).format(v / 100).replace('-', '−'),
  // Une part de 0,4 % ou un coût de 0,074 $ par réponse disparaîtraient à l'arrondi
  pctFin(v) {
    const format = formateurCache(`pct1:${etat.langue}:${v < 0.0995}`, () => new Intl.NumberFormat(ctx.locale(), {
      style: 'percent',
      maximumFractionDigits: v < 0.0995 ? 1 : 0,
    }));
    return v > 0 && v < 0.0005 ? `< ${format.format(0.001)}` : format.format(v);
  },
  usdMillieme(v) {
    const format = formateurCache(`usd3:${etat.langue}`, () => new Intl.NumberFormat(ctx.locale(), {
      style: 'currency',
      currency: 'USD',
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }));
    return v > 0 && v < 0.0005 ? `< ${format.format(0.001)}` : format.format(v);
  },
  fmt: v => (etat.unite === 'jetons' ? ctx.compact(v) : ctx.usd(v)),
  // Sous le dollar, autant de décimales à chaque graduation : « 0,20 $ » à côté de « 1 $ » se lirait mal
  formatAxe(graduations) {
    const pas = graduations.length > 1 ? graduations[1] - graduations[0] : 1;
    if (etat.unite === 'jetons' || pas >= 1) return ctx.fmt;
    const decimales = Math.max(2, Math.ceil(-Math.log10(pas) - 1e-9));
    const format = formateurCache(`axe:${etat.langue}:${decimales}`, () => new Intl.NumberFormat(ctx.locale(), {
      style: 'currency',
      currency: 'USD',
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: decimales,
      maximumFractionDigits: decimales,
    }));
    return v => format.format(v);
  },
  jourCourt: (s, avecAnnee = false) => jourCourt(s, etat.langue, avecAnnee),
  jourLong: (s, avecAnnee = false) => jourLong(s, etat.langue, avecAnnee),
  moisCourt: (m, avecAnnee = false) => moisCourt(m, etat.langue, avecAnnee),
  moisLong: m => moisLong(m, etat.langue),
  dateCourteUTC: (d, avecAnnee = false) => dateCourteUTC(d, etat.langue, avecAnnee),
  dateHeureParis: (d, avecAnnee = false) => dateHeureParis(d, etat.langue, avecAnnee, ctx.fuseau()),
  fuseau: () => fuseauDonnees(etat.tables),
  // Heure (ms) où les journaux de la source affichée ont été lus ; null : export d'avant ce champ, ou illisible.
  // Lue même si la table est en erreur : l'heure d'Antigravity ne dépend pas de celle de Claude Code.
  genereLe() {
    const lu = Date.parse(etat.tables.reglages?.data?.[0]?.genereLe);
    return Number.isFinite(lu) ? lu : null;
  },
  // Réglage absent ou invalide : repli sur le cycle par défaut (dimanche 10:00 UTC, comme lib/semaine.mjs)
  // plutôt que de laisser la page sans dates de cycle.
  cycle() {
    const tableReglages = ctx.table('reglages');
    const reglages = tableReglages.status === 'ok' && tableReglages.data.length ? tableReglages.data[0] : null;
    if (reglages && reglages.jourNum !== '' && reglages.jourNum != null) {
      const jourNum = Number(reglages.jourNum);
      // Même règle que lireCycle (lib/reglages.mjs) : « 25:00 » donnerait des dates invalides, sans alerte
      const heureOk = typeof reglages.heureUTC === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(reglages.heureUTC);
      if (Number.isInteger(jourNum) && jourNum >= 0 && jourNum <= 6 && heureOk) {
        return { jourNum, heureUTC: reglages.heureUTC, repli: false };
      }
    }
    return { jourNum: 0, heureUTC: '10:00', repli: true };
  },
  jourNom() {
    const jours = [
      tr('jour.dimanche'), tr('jour.lundi'), tr('jour.mardi'), tr('jour.mercredi'),
      tr('jour.jeudi'), tr('jour.vendredi'), tr('jour.samedi'),
    ];
    return jours[ctx.cycle().jourNum];
  },
  heureUTCTexte() {
    const [heures, minutes] = ctx.cycle().heureUTC.split(':');
    return LANGUES[etat.langue].heureUTC(heures, minutes);
  },
  resetDu: jour => new Date(Date.parse(jour + 'T' + ctx.cycle().heureUTC + ':00Z')),
  jourParis: d => formateurCache(`jour:${ctx.fuseau()}`, () => new Intl.DateTimeFormat('sv-SE', {
    timeZone: ctx.fuseau(),
  })).format(d),
  heureParis: d => formateurCache(
    `heure:${etat.langue}:${ctx.fuseau()}`,
    () => new Intl.DateTimeFormat(LANGUES[etat.langue].locale, {
      timeZone: ctx.fuseau(),
      hour: 'numeric',
      minute: '2-digit',
    }),
  ).format(d),
  heureTexte: d => LANGUES[etat.langue].heureInfo(ctx.heureParis(d)),
  // Heure locale en décimal (14,5 pour 14:30) ; hourCycle h23 évite « 24:00 » à minuit.
  heureParisDec(d) {
    const parties = formateurCache(`dec:${ctx.fuseau()}`, () => new Intl.DateTimeFormat('en-GB', {
      timeZone: ctx.fuseau(),
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })).formatToParts(d);
    const champs = Object.fromEntries(parties.map(x => [x.type, +x.value]));
    return champs.hour + champs.minute / 60;
  },
  // Le reset est défini en UTC mais les jours sont ceux de Paris : tard le soir UTC, il tombe le lendemain à
  // Paris. D’où l’essai de la date UTC de la veille ; le lendemain est aussi essayé, par symétrie.
  resetsDuJourParis(jour) {
    const cycle = ctx.cycle();
    const resets = [];
    for (const k of [-1, 0, 1]) {
      const jourDecale = new Date(Date.parse(jour + 'T12:00:00Z') + k * JOUR_MS).toISOString().slice(0, 10);
      const instant = ctx.resetDu(jourDecale);
      if (instant.getUTCDay() === cycle.jourNum && ctx.jourParis(instant) === jour) resets.push(instant);
    }
    return resets;
  },
  prochainReset() {
    const maintenant = Date.now();
    for (let k = 0; k <= 7; k++) {
      const jour = new Date(maintenant + k * JOUR_MS).toISOString().slice(0, 10);
      const instant = ctx.resetDu(jour);
      if (instant.getUTCDay() === ctx.cycle().jourNum && instant > maintenant) return instant;
    }
    return null;
  },
  objectifContexte() {
    const tableReglages = ctx.table('reglages');
    const part = tableReglages.status === 'ok' && tableReglages.data.length
      ? Number(tableReglages.data[0].partMaxContexte)
      : NaN;
    return part > 0 && part <= 1 ? part : 0.5;
  },
};
