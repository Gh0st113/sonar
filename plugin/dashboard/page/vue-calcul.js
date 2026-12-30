// Calculs de la page commune aux deux sources (#152) : étendue de la période, chiffres clés, modèles, tendances,
// heures, types de jetons, contexte, dossiers, semaine de forfait et qualité des données, plus ses exports CSV. Purs :
// ni DOM ni D3. Une seule source est lue à la fois (etat.tables) : rien ici ne peut les additionner.
// Partout, null veut dire « non fourni » (compteur) ou « inconnu » (coût), jamais 0.
import { tr } from './dico.js';
import { libelles } from './libelles.js';
import {
  bornesPeriode, dansPeriode, moisDansPeriode, semainesDansPeriode, sessionsDansPeriode,
} from './donnees.js';
import {
  JOUR_MS, SEMAINE_MS, ajouterConnu, encoderCsv, filtrerSessions, nombreOuNul,
} from './graphiques-calcul.js';
import { SANS_DOSSIER } from './antigravity.js';
import { comparerModeles } from './modeles.js';

const instant = jour => Date.parse(jour + 'T12:00:00Z');
const jourPlus = (jour, delta) => new Date(instant(jour) + delta * JOUR_MS).toISOString().slice(0, 10);
const ecartJours = (debut, fin) => Math.round((instant(fin) - instant(debut)) / JOUR_MS);
// 0 = lundi
const jourSemaine = jour => (new Date(instant(jour)).getUTCDay() + 6) % 7;

// Une somme sans aucune réponse est un vrai 0 ; avec des réponses dont aucune n'a la valeur, elle est inconnue
const sommer = (lignes, champ) => (
  lignes.reduce((somme, r) => ajouterConnu(somme, r[champ]), lignes.length ? null : 0)
);
const rapport = (a, b) => (a === null || !b ? null : a / b);

// Jours affichés : la période demandée, sans les jours d'avant la première donnée ni d'après la dernière, qui
// passeraient pour des jours sans activité. null : rien à afficher.
export function etendue(ctx) {
  const premier = ctx.premierJour(), dernier = ctx.dernierJour();
  if (!premier || !dernier) return null;
  const [debutVoulu, finVoulue] = bornesPeriode(ctx.periode, dernier) ?? [premier, dernier];
  const debut = debutVoulu > premier ? debutVoulu : premier;
  const fin = finVoulue < dernier ? finVoulue : dernier;
  return debut > fin ? null : { debut, fin, n: ecartJours(debut, fin) + 1, entiere: debut === debutVoulu };
}

export const modeleFiltre = ctx => String(ctx.filtreSessions?.modele ?? '');
const duModele = (lignes, modele) => (modele ? lignes.filter(r => r.modele === modele) : lignes);

function lignesPeriode(ctx, nom) {
  const table = ctx.table(nom);
  return table.status === 'ok' ? dansPeriode(table.data, ctx.periode, 'jour', ctx.dernierJour()) : [];
}
function sessionsPeriode(ctx) {
  const table = ctx.table('sessions');
  return table.status === 'ok' ? sessionsDansPeriode(table.data, ctx.periode, ctx.dernierJour()) : [];
}
// L'unité que le bouton dollars / jetons n'affiche pas : montrée en second dans les infobulles
const autreChamp = ctx => (ctx.enJetons() ? 'cout' : 'jetons');

const EVOLUTION_MAX = 999; // en % ; au-delà, les deux montants parlent mieux
// Évolution en % entier entre deux périodes ; null si l'un des totaux est inconnu, nul au départ ou incomplet
function evolution(lignesAvant, lignes, champ) {
  const avant = sommer(lignesAvant, champ), total = sommer(lignes, champ);
  // En jetons, une réponse sans prix compte ; appelsIncomplets (compteur manquant ou écriture sans tarif) masque
  // prudemment le % d'évolution dans les deux unités
  const incomplet = r => r[champ] === null || r.appelsIncomplets > 0 || (champ === 'cout' && r.appelsSansTarif > 0);
  if (!avant || total === null || [...lignesAvant, ...lignes].some(incomplet)) return null;
  const pct = Math.round((total / avant - 1) * 100);
  if (pct === 0 || pct > EVOLUTION_MAX) return null;
  return total > 0 ? Math.max(-99, pct) : pct; // -100 % : plus rien du tout
}

// « Du … au … », et la même durée juste avant, seulement si les données la couvrent en entier
export function calculerResume(ctx) {
  const e = etendue(ctx);
  if (!e || ctx.table('modeles').status !== 'ok') return null;
  const modele = modeleFiltre(ctx);
  const debutAvant = jourPlus(e.debut, -e.n), champ = ctx.champ();
  const lignesEntre = (debut, fin) => (
    duModele(ctx.table('modeles').data, modele).filter(r => r.jour >= debut && r.jour <= fin)
  );
  const lignes = lignesEntre(e.debut, e.fin), resume = { ...e, modele, total: sommer(lignes, champ) };
  if (!e.entiere || debutAvant < ctx.premierJour()) return { ...resume, avant: null, evolution: null };
  const lignesAvant = lignesEntre(debutAvant, jourPlus(e.debut, -1));
  return { ...resume, avant: sommer(lignesAvant, champ), evolution: evolution(lignesAvant, lignes, champ) };
}

// Dépense d'aujourd'hui si les données en sont, sinon celle du dernier jour où le modèle choisi a répondu. null : ce
// jour n'est pas dans la période demandée, ou il n'y en a aucun.
export function calculerJour(ctx, maintenant = Date.now()) {
  const table = ctx.table('modeles');
  if (table.status !== 'ok') return null;
  const lignes = duModele(table.data, modeleFiltre(ctx)), dernier = ctx.dernierJour(), genereLe = ctx.genereLe();
  const aujourdhui = ctx.jourParis(new Date(maintenant));
  const enCours = dernier === aujourdhui || (genereLe !== null && ctx.jourParis(new Date(genereLe)) === aujourdhui);
  const jour = enCours ? aujourdhui
    : lignes.reduce((max, r) => (r.appels > 0 && r.jour > max ? r.jour : max), '');
  // « 7 j » se compte depuis aujourd'hui quand les données en sont, même sans réponse encore
  const bornes = bornesPeriode(ctx.periode, enCours ? aujourdhui : dernier);
  if (!jour || (bornes && (jour < bornes[0] || jour > bornes[1]))) return null;
  return { jour, enCours, valeur: sommer(lignes.filter(r => r.jour === jour), ctx.champ()) };
}

const MINUTE_MS = 6e4, HEURE_MS = 60 * MINUTE_MS;

// Âge des données affichées, d'après l'heure où les journaux ont été lus. ancien : plus d'un jour, la journée en cours
// n'y est donc pas. Une horloge en retard sur l'export donne 0, pas un âge négatif. null : heure non fournie.
export function calculerAge(ctx, maintenant = Date.now()) {
  const genereLe = ctx.genereLe();
  if (genereLe === null) return null;
  const minutes = Math.floor(Math.max(0, maintenant - genereLe) / MINUTE_MS);
  return { genereLe, minutes, ancien: minutes > JOUR_MS / MINUTE_MS };
}

// Coût rapporté aux seules réponses et aux seuls jetons dont le prix est connu : sinon la moyenne serait trop basse
const chiffrees = lignes => lignes.filter(r => r.cout !== null);
const coutParMillion = lignes => (
  rapport(sommer(chiffrees(lignes), 'cout'), sommer(chiffrees(lignes), 'jetons') / 1e6)
);
// Dans l'unité affichée ; en jetons, les réponses sans prix comptent, celles sans compteur non
function parReponse(lignes, ctx) {
  if (ctx.enJetons()) {
    const comptees = lignes.filter(r => r.jetons !== null);
    return rapport(sommer(comptees, 'jetons'), sommer(comptees, 'appels'));
  }
  const connues = chiffrees(lignes);
  return rapport(sommer(connues, 'cout'), sommer(connues, 'appels') - sommer(connues, 'appelsSansTarif'));
}

// Contexte relu dans le cache, sur tout ce qui est envoyé au modèle ; lignes sans l'un des deux compteurs écartées
function partRelue(lignes) {
  const completes = lignes.filter(r => r.lectureCache !== null && r.entree !== null);
  const relu = sommer(completes, 'lectureCache');
  return rapport(relu, relu + sommer(completes, 'entree') + (sommer(completes, 'ecritureCache') ?? 0));
}

export function calculerChiffresCles(ctx) {
  const e = etendue(ctx);
  if (!e || ctx.table('modeles').status !== 'ok') return null;
  const modele = modeleFiltre(ctx);
  const toutes = lignesPeriode(ctx, 'modeles');
  const lignes = duModele(toutes, modele);
  const sessions = duModele(sessionsPeriode(ctx), modele);
  const total = sommer(lignes, ctx.champ());
  const joursActifs = new Set(lignes.filter(r => r.appels > 0).map(r => r.jour)).size;
  return {
    modele, cout: sommer(lignes, 'cout'), jetons: sommer(lignes, 'jetons'), appels: sommer(lignes, 'appels'),
    parMillion: coutParMillion(lignes),
    parReponse: parReponse(lignes, ctx),
    parReponseTous: parReponse(toutes, ctx),
    // Une session mêle plusieurs modèles : le total d'un seul modèle divisé par ses sessions ne voudrait rien dire
    parSession: modele ? null : rapport(total, sessions.length),
    sessionsLues: ctx.table('sessions').status === 'ok',
    sessions: sessions.length,
    sessionsAvecSousAgents: sessions.filter(r => r.sousAgents === null || r.sousAgents > 0).length,
    partRelue: partRelue(lignes),
    joursActifs, jours: e.n,
    parJourActif: rapport(total, joursActifs),
    partiel: lignes.some(r => r.appelsSansTarif > 0 || r.appelsIncomplets > 0),
  };
}

const TRANCHES_ETINCELLE = 30;

// Une entrée par modèle de la période, tous affichés même quand l'un d'eux est choisi
export function calculerModeles(ctx) {
  const e = etendue(ctx);
  if (!e) return [];
  const champ = ctx.champ(), choisi = modeleFiltre(ctx);
  const toutes = lignesPeriode(ctx, 'modeles');
  const total = sommer(toutes, champ);
  const parModele = Map.groupBy(toutes, r => r.modele);
  // Modèle choisi mais absent de la période : sa case reste, pour pouvoir le désélectionner
  if (choisi && !parModele.has(choisi)) parModele.set(choisi, []);
  const nbTranches = Math.min(e.n, TRANCHES_ETINCELLE);
  return [...parModele].sort((a, b) => comparerModeles(a[0], b[0])).map(([modele, lignes]) => {
    const etincelle = Array(nbTranches).fill(0);
    for (const r of lignes) etincelle[Math.floor(ecartJours(e.debut, r.jour) * nbTranches / e.n)] += r[champ] ?? 0;
    const valeur = sommer(lignes, champ);
    return {
      modele, valeur, etincelle, part: rapport(valeur, total),
      cout: sommer(lignes, 'cout'), jetons: sommer(lignes, 'jetons'), appels: sommer(lignes, 'appels'),
      sortie: sommer(lignes, 'sortie'), parReponse: parReponse(lignes, ctx),
      suppose: lignes.some(r => r.coutSuppose > 0), sansTarif: lignes.some(r => r.appelsSansTarif > 0),
    };
  });
}

// Part d'une famille de modèles (« Opus », toutes versions) dans le total affiché ; null si elle n'est pas connue
export function partFamille(ctx, famille) {
  const lignes = lignesPeriode(ctx, 'modeles');
  const siennes = lignes.filter(r => ctx.nomModele(r.modele).split(' ').includes(famille));
  return siennes.length ? rapport(sommer(siennes, ctx.champ()), sommer(lignes, ctx.champ())) : null;
}

// Clé de colonne d'une réponse. Semaine de forfait (Claude Code) ou du calendrier (Antigravity) : selon la source.
const CLES_GRAIN = { jours: r => r.jour, semaines: r => r.semaine, mois: r => r.jour.slice(0, 7) };

// Colonnes de la période, vides comprises : sans elles, l'axe rapprocherait deux dates éloignées. Une semaine ou un
// mois à cheval sur le bord de la période y est entier, comme son total. manque : raison des journaux absents.
function colonnesGrain(ctx, grain) {
  const lire = nom => { const table = ctx.table(nom); return table.status === 'ok' ? table.data : []; };
  const dernier = ctx.dernierJour();
  if (grain === 'semaines') {
    return semainesDansPeriode(lire('semaines'), ctx.periode, 'debut', dernier)
      .map(r => ({ cle: r.debut, manque: r.manque }));
  }
  if (grain === 'mois') {
    return moisDansPeriode(lire('mois'), ctx.periode, dernier).map(r => ({ cle: r.mois, manque: r.manque }));
  }
  const e = etendue(ctx), manques = new Map(lire('jours').map(r => [r.jour, r.manque]));
  return Array.from({ length: e?.n ?? 0 }, (_, i) => {
    const cle = jourPlus(e.debut, i);
    return { cle, manque: manques.get(cle) };
  });
}

// Le même modèle peut avoir deux lignes un même jour : celui de la remise à zéro est dans deux semaines
const partsParModele = (lignes, champ) => [...Map.groupBy(lignes, r => r.modele)]
  .sort(([a], [b]) => comparerModeles(a, b))
  .map(([modele, siennes]) => ({ modele, v: sommer(siennes, champ) }));

export function calculerTendances(ctx, grain = ctx.grain) {
  const table = ctx.table('modeles'), vide = { grain, modeles: [], colonnes: [] };
  if (table.status !== 'ok') return vide;
  const cleDe = CLES_GRAIN[grain];
  const parCle = Map.groupBy(duModele(table.data, modeleFiltre(ctx)), cleDe);
  const modeles = new Set();
  const colonnes = colonnesGrain(ctx, grain).map(({ cle, manque }) => {
    const lignes = parCle.get(cle) ?? [];
    for (const r of lignes) modeles.add(r.modele);
    return {
      cle, manque: manque || '', total: sommer(lignes, ctx.champ()), autre: sommer(lignes, autreChamp(ctx)),
      appels: sommer(lignes, 'appels'), parts: partsParModele(lignes, ctx.champ()),
    };
  });
  if (!colonnes.some(c => c.appels || c.manque)) return vide;
  return { grain, modeles: [...modeles].sort(comparerModeles), colonnes };
}

export const HEURES_PAR_TRANCHE = 2;
const NB_TRANCHES = 24 / HEURES_PAR_TRANCHE;
const TRANCHES_PAR_MOMENT = NB_TRANCHES / 4;
const GRAINS_HEURES = ['jours', 'semaines', 'mois'];
const colonneVide = () => Array.from({ length: NB_TRANCHES }, () => ({ v: 0, autre: 0, appels: 0 }));

function ajouterCase(cellule, r, champs, diviseur = 1) {
  const vierge = !cellule.appels;
  for (const [cle, champ] of Object.entries(champs)) {
    const valeur = r[champ] === null ? null : r[champ] / diviseur;
    cellule[cle] = ajouterConnu(vierge ? null : cellule[cle], valeur);
  }
  cellule.appels += r.appels / diviseur;
}

function colonnesMoisHeures(debut, fin) {
  const [anFin, moisFin] = fin.slice(0, 7).split('-').map(Number);
  let [an, mois] = debut.slice(0, 7).split('-').map(Number);
  const colonnes = [], rangs = new Map();
  while (an < anFin || (an === anFin && mois <= moisFin)) {
    const cle = `${an}-${String(mois).padStart(2, '0')}`;
    const premier = `${cle}-01`;
    const suivant = mois === 12 ? `${an + 1}-01-01` : `${an}-${String(mois + 1).padStart(2, '0')}-01`;
    const dernier = jourPlus(suivant, -1);
    rangs.set(cle, colonnes.length);
    colonnes.push({
      debut: premier < debut ? debut : premier, fin: dernier > fin ? fin : dernier, cases: colonneVide(),
    });
    if (mois === 12) { an++; mois = 1; } else { mois++; }
  }
  return { colonnes, rang: jour => rangs.get(jour.slice(0, 7)) };
}

function colonnesHeures(e, grain) {
  if (grain === 'mois') return colonnesMoisHeures(e.debut, e.fin);
  if (grain === 'semaines') {
    const decalage = jourSemaine(e.debut); // première semaine entamée
    const rang = jour => Math.floor((ecartJours(e.debut, jour) + decalage) / 7);
    const colonnes = Array.from({ length: rang(e.fin) + 1 }, (_, i) => {
      const lundi = jourPlus(e.debut, i * 7 - decalage), dimanche = jourPlus(lundi, 6);
      return {
        debut: lundi < e.debut ? e.debut : lundi, fin: dimanche > e.fin ? e.fin : dimanche, cases: colonneVide(),
      };
    });
    return { colonnes, rang };
  }
  const colonnes = Array.from({ length: e.n }, (_, i) => {
    const jour = jourPlus(e.debut, i);
    return { debut: jour, fin: jour, cases: colonneVide() };
  });
  return { colonnes, rang: jour => ecartJours(e.debut, jour) };
}

// Cases de deux heures : selon le grain choisi (jours, semaines du calendrier ou mois, bornés à la période), en
// moyenne par jour de semaine, et réparties sur les quatre moments de 6 h. v null : coût inconnu ; autre : l'autre
// unité.
export function calculerHeures(ctx, grainChoisi = ctx.grainHeures) {
  const e = etendue(ctx);
  const lignes = duModele(lignesPeriode(ctx, 'heures'), modeleFiltre(ctx));
  if (!e || !lignes.length) return null;
  const grain = GRAINS_HEURES.includes(grainChoisi) ? grainChoisi : 'jours';
  const champ = ctx.champ(), champs = { v: champ, autre: autreChamp(ctx) };
  const { colonnes, rang } = colonnesHeures(e, grain);
  const decalage = jourSemaine(e.debut), occurrences = Array(7).fill(0);
  for (let i = 0; i < e.n; i++) occurrences[(decalage + i) % 7]++;
  const semaine = Array.from({ length: 7 }, colonneVide);
  const sommesMoments = [0, 0, 0, 0], appelsMoments = [0, 0, 0, 0];
  for (const r of lignes) {
    const tranche = Math.floor(r.heure / HEURES_PAR_TRANCHE), js = jourSemaine(r.jour);
    const m = Math.floor(tranche / TRANCHES_PAR_MOMENT);
    ajouterCase(colonnes[rang(r.jour)].cases[tranche], r, champs);
    ajouterCase(semaine[js][tranche], r, champs, occurrences[js]);
    sommesMoments[m] = ajouterConnu(!appelsMoments[m] ? null : sommesMoments[m], r[champ]);
    appelsMoments[m] += r.appels;
  }
  const total = sommesMoments.reduce((a, b) => a + (b ?? 0), 0);
  const plus = Math.max(...sommesMoments.map(v => v ?? 0));
  const momentPic = total > 0 ? sommesMoments.findIndex(v => v === plus) : -1;
  const moments = sommesMoments.map((v, moment) => ({
    moment, v, appels: appelsMoments[moment],
    part: total > 0 && v !== null ? v / total : null,
    pic: moment === momentPic,
  }));
  let picSemaine = null, maxSemaine = null;
  for (let jour = 0; jour < 7; jour++) {
    for (let rangee = 0; rangee < NB_TRANCHES; rangee++) {
      const { v, appels } = semaine[jour][rangee];
      if (appels > 0 && v !== null && (maxSemaine === null || v > maxSemaine)) maxSemaine = v;
      if (v !== null && v > (picSemaine?.v ?? 0)) picSemaine = { jour, rangee, v };
    }
  }
  return {
    grain, debut: e.debut, fin: e.fin, jours: e.n, colonnes, semaine, moments,
    charge: total > 0 ? { moment: momentPic, part: plus / total } : null,
    picSemaine, maxSemaine,
  };
}

// Réflexion hors du total : dans les transcripts d'Antigravity, rien ne dit si la sortie la contient déjà. Dans ceux de
// Claude Code elle y est comprise, et n'a pas sa colonne.
const COUT_DU_TYPE = {
  lectureCache: 'coutLecture', ecritureCache: 'coutEcriture', sortie: 'coutSortie', entree: 'coutEntree',
};
const TYPES = [...Object.keys(COUT_DU_TYPE), 'reflexion'];
const aColonne = (lignes, champ) => lignes.some(r => champ in r);
export function calculerTypes(ctx, modele = modeleFiltre(ctx)) {
  const lignes = duModele(lignesPeriode(ctx, 'modeles'), modele);
  if (!lignes.length) return [];
  const total = sommer(lignes, 'jetons'), totalCout = sommer(lignes, 'cout');
  return TYPES.filter(code => aColonne(lignes, code)).map(code => {
    const jetons = sommer(lignes, code), horsTotal = code === 'reflexion';
    const type = { code, jetons, horsTotal, part: horsTotal ? null : rapport(jetons, total) };
    if (!aColonne(lignes, COUT_DU_TYPE[code])) return type;
    const cout = sommer(lignes, COUT_DU_TYPE[code]);
    return { ...type, cout, partCout: rapport(cout, totalCout) };
  });
}

// Réponses de la période sans prix connu : leurs jetons sont dans les types, pas leur coût
export const compterSansPrix = ctx => (
  sommer(duModele(lignesPeriode(ctx, 'modeles'), modeleFiltre(ctx)), 'appelsSansTarif') ?? 0
);

// Réponses par taille du contexte envoyé, et part de celles au-delà de 150k ; null sans réponse ou sans ces compteurs.
// inconnus : réponses sans taille (Antigravity), hors de la part, qui est null s'il n'y a qu'elles
export function calculerContexte(ctx) {
  const lignes = duModele(lignesPeriode(ctx, 'modeles'), modeleFiltre(ctx));
  const { TRANCHES, GROS } = libelles;
  if (!aColonne(lignes, TRANCHES[0])) return null;
  const tranches = TRANCHES.map(code => ({ code, gros: GROS.includes(code), appels: sommer(lignes, code) }));
  const total = tranches.reduce((n, t) => n + t.appels, 0);
  const gros = tranches.reduce((n, t) => n + (t.gros ? t.appels : 0), 0);
  const inconnus = sommer(lignes, 'sansContexte') ?? 0;
  return total || inconnus ? { tranches, partGros: rapport(gros, total), inconnus } : null;
}

// Plafond à écrire sous une jauge calculée en dollars. En jetons de sortie, même mélange de modèles supposé jusqu'à
// 100 %, comme plafondDepuisSortie dans l'export ; null : rien à convertir.
function plafondEcrit(ctx, sortie, plafondUsd, consoUsd) {
  if (!ctx.enJetons()) return plafondUsd;
  return plafondUsd && consoUsd > 0 && sortie > 0 ? Math.round(sortie * plafondUsd / consoUsd) : null;
}

// Compteur reparti de 0 au dernier reset. pctDepuis (dernier % officiel, avancé du coût depuis) comprend l'usage hors
// de ce PC ; 100 = plafond atteint, jamais une estimation. Export plus ancien, sans cette colonne : consommé ÷ plafond
// en dollars, celui du segment retenu, parfois mesuré avant le reset.
function lireDepuisReset(ctx, ligne) {
  const conso = Number(ligne[ctx.enJetons() ? 'sortieDepuis' : 'consommeDepuis']);
  const plafondUsd = nombreOuNul(ligne.plafondDepuis), consoUsd = Number(ligne.consommeDepuis);
  const pct = nombreOuNul(ligne.pctDepuis), commun = { instant: ligne.depuisReset, conso };
  if (pct !== null) {
    const horsPC = (nombreOuNul(ligne.horsDepuis) ?? 0) / 100;
    const plafond = ctx.enJetons() ? nombreOuNul(ligne.plafondDepuisSortie) : plafondUsd;
    return { ...commun, plafond, prise: pct / 100, horsPC, mesureAvant: false, atteint: pct === 100 };
  }
  return {
    ...commun, plafond: plafondEcrit(ctx, conso, plafondUsd, consoUsd),
    prise: plafondUsd ? consoUsd / plafondUsd : null, horsPC: 0,
    mesureAvant: ligne.coupeeDepuis !== ligne.depuisReset, atteint: libelles.atteint(ligne),
  };
}

// Consommé d'une semaine sans les crédits Fable, que la jauge ne compte pas ; au centime, jamais sous 0
function horsCredits(ligne, enJetons) {
  const net = enJetons ? ligne.consommeSortie - (ligne.sortieCredits ?? 0) : ligne.consomme - (ligne.coutCredits ?? 0);
  return Math.max(0, Math.round(net * 100) / 100);
}

// Semaine de forfait la plus récente : consommé, plafond et part prise. L'unité ne change que les montants écrits (en
// jetons, la sortie seule). Sans % officiel, la part vient des dollars : un jeton de Haiku pèse moins qu'un d'Opus.
export function calculerForfait(ctx, maintenant = Date.now()) {
  const table = ctx.table('plafondsHebdo');
  const ligne = table.status === 'ok' ? table.data.at(-1) : null;
  if (!ligne) return null;
  const enJetons = ctx.enJetons(), absent = libelles.vide, avant = table.data.at(-2);
  const conso = horsCredits(ligne, enJetons), comptee = horsCredits(ligne, false);
  // Coupée par un reset : le plafond est celui d'un seul des segments, le consommé celui de toute la semaine
  const coupee = !absent(ligne.coupeeDepuis) || ligne.etat === 'reset';
  // Semaine finie depuis l'export : son compteur n'existe plus
  const enCours = ctx.resetDu(ligne.semaine).getTime() + SEMAINE_MS > maintenant;
  // Dernier % officiel, avancé du coût depuis : il voit l'usage hors de ce PC et les promotions, qu'un coût ÷ plafond
  // peut manquer. Absent d'un export plus ancien, ou sans prix connu du point : la jauge revient au plafond.
  const officiel = coupee || !enCours ? null : nombreOuNul(ligne.pctDepuis);
  let plafondUsd = coupee ? null : nombreOuNul(ligne.plafond), reference = null;
  if (officiel !== null) plafondUsd ??= nombreOuNul(ligne.plafondDepuis);
  else if (plafondUsd === null && !coupee && absent(ligne.promo) && absent(ligne.indicatifA)) {
    const forfait = r => String(r.forfait ?? '').toLowerCase();
    const mesuree = table.data.slice(0, -1).findLast(r => (
      !absent(r.plafond) && absent(r.indicatifA) && forfait(r) === forfait(ligne)
    ));
    // Hors promotion : celle d'une semaine passée ne vaut pas pour celle-ci
    const estime = mesuree ? Number(mesuree.plafondBase ?? mesuree.plafond) : 0;
    // Déjà dépassé : ce n'est plus le plafond de cette semaine
    if (mesuree && estime > comptee) { plafondUsd = estime; reference = mesuree.semaine; }
  }
  const plafond = officiel !== null && ctx.enJetons()
    ? nombreOuNul(ligne.sortie) ?? nombreOuNul(ligne.plafondDepuisSortie)
    : plafondEcrit(ctx, conso, plafondUsd, comptee);
  // Coupée et en cours : la jauge suit le compteur reparti de 0 au reset. Colonnes absentes d'un export plus ancien.
  const depuis = !enCours || absent(ligne.depuisReset) ? null : lireDepuisReset(ctx, ligne);
  const partDepuis = depuis?.prise == null ? null : Math.max(0, Math.min(1, depuis.prise) - depuis.horsPC);
  const atteint = !coupee && libelles.atteint(ligne);
  const horsSemaine = absent(ligne.horsEstime) || coupee ? 0 : Number(ligne.horsEstime) / 100;
  const horsPC = depuis ? depuis.horsPC : horsSemaine;
  // Pour le rythme : ici et hors de ce PC réunis, sans l'arrêt à 100 % de la jauge
  let prise = depuis?.prise ?? null, part = partDepuis;
  if (officiel !== null) {
    // Promotion qui commence ou finit dans la semaine : le % change d'allure en route, pas les dollars
    prise = ligne.promo === 'mixte' && plafondUsd ? comptee / plafondUsd + horsPC : officiel / 100;
    part = Math.max(0, officiel / 100 - horsPC);
  } else if (plafondUsd) {
    prise = comptee / plafondUsd + horsPC;
    part = Math.min(1, comptee / plafondUsd);
  }
  return {
    semaine: ligne.semaine, enCours, conso, plafond, reference, atteint, coupee, horsPC, depuis, part, prise,
    credits: Number((enJetons ? ligne.sortieCredits : ligne.coutCredits) ?? 0),
    avant: avant ? horsCredits(avant, enJetons) : null,
  };
}

// Au rythme tenu depuis le début du compteur (remise à zéro, ou dernier reset déclaré), où en sera le forfait à la
// prochaine remise à zéro ? Mesuré à l'heure des données : à celle de l'horloge, la prévision baisserait toute seule
// tant que la page n'est pas actualisée. null : trop vieux, ou rien à prévoir.
export function calculerRythme(ctx, forfait, maintenant = Date.now()) {
  if (!forfait?.enCours) return null;
  const { depuis, prise } = forfait;
  // Plafond atteint avant le reset : le compteur est bien reparti de 0
  if (forfait.atteint || (depuis?.atteint && !depuis.mesureAvant)) return null;
  const ouverture = ctx.resetDu(forfait.semaine).getTime();
  return rythmeCompteur({
    prise, debut: depuis ? Date.parse(`${depuis.instant}:00Z`) : ouverture, fin: ouverture + SEMAINE_MS,
    vuLe: ctx.genereLe(), depuisReset: depuis !== null,
  }, maintenant);
}

// Compteur parti de 0 à debut, à prise (de 0 à 1) quand il a été lu (vuLe), et remis à zéro à fin. Le premier jour, le
// temps écoulé est déjà un fait, mais il est trop court pour prévoir : prevision null.
function rythmeCompteur({ prise, debut, fin, vuLe, depuisReset }, maintenant) {
  if (prise === null || prise >= 1 || debut === null || fin === null) return null;
  if (vuLe === null || maintenant - vuLe > JOUR_MS || vuLe < debut || vuLe >= fin) return null;
  const ecoule = (vuLe - debut) / (fin - debut), prevision = vuLe - debut < JOUR_MS ? null : prise / ecoule;
  const plafondLe = prevision !== null && prevision >= 1 ? debut + (vuLe - debut) / prise : null;
  return {
    ecoule, prevision, plafondLe, fin, depuisReset,
    depasse: plafondLe !== null && plafondLe <= maintenant, decale: maintenant - vuLe > HEURE_MS,
  };
}

// Un quota d'Antigravity n'ouvre sa semaine qu'à la première utilisation. D'ici là, sa date de remise à zéro manque ou
// recule à chaque relevé : toujours 7 jours après lui, à la marge près (horloges différentes).
const MARGE_ATTENTE_MS = 5 * MINUTE_MS;

// Quota hebdo d'Antigravity : le dernier % officiel tel que relevé. null : jamais relevé. fini : la remise à zéro est
// passée depuis, donc part inconnue (null) jusqu'au prochain relevé. depuisReset sans resetLe : heure inconnue.
export function calculerQuota(ctx, quota, maintenant = Date.now()) {
  const table = ctx.table('quotas');
  const ligne = table.status === 'ok' ? table.data.find(r => r.quota === quota) : null;
  if (!ligne) return null;
  const instant = v => (v == null ? null : Date.parse(v));
  const fin = instant(ligne.remise), debut = instant(ligne.debut), vuLe = instant(ligne.vuLe);
  const lu = nombreOuNul(ligne.pct);
  if (lu === 0 && vuLe !== null && (fin === null || fin - vuLe > SEMAINE_MS - MARGE_ATTENTE_MS)) {
    return {
      part: 0, fin: null, fini: false, vuLe, ouverture: null, pasCommencee: true, depuisReset: false, resetLe: null,
      rythme: null,
    };
  }
  const ouverture = fin === null ? null : fin - SEMAINE_MS, fini = fin !== null && fin <= maintenant;
  const pct = fini ? null : lu, part = pct === null ? null : pct / 100;
  // debut inconnu ou bien après l'ouverture : le compteur est reparti de 0 avant la date prévue
  const depuisReset = !fini && ouverture !== null && (debut === null || debut - ouverture > HEURE_MS);
  return {
    part, fin, fini, vuLe, ouverture, pasCommencee: false, depuisReset, resetLe: depuisReset ? debut : null,
    rythme: rythmeCompteur({ prise: part, debut, fin, vuLe, depuisReset }, maintenant),
  };
}

// Tous modèles confondus : la table des dossiers ne connaît pas le modèle. Une réponse sans tarif y est comptée à 0 $
// (Claude Code) : un total de 0 $ n'est sûr que si tout a un prix, sur la période entière et non jour par jour.
export function calculerDossiers(ctx) {
  const parProjet = Map.groupBy(lignesPeriode(ctx, 'projets'), r => r.projet);
  return [...parProjet].map(([projet, lignes]) => {
    const total = sommer(lignes, ctx.champ());
    if (ctx.enJetons()) return { projet, v: total, mentions: [] };
    const appelsSansTarif = sommer(lignes, 'appelsSansTarif'); // null : export d'avant cette colonne
    const incomplet = appelsSansTarif > 0 || sommer(lignes, 'appelsIncomplets') > 0;
    const v = total || (appelsSansTarif === 0 && !incomplet) ? total : null;
    return { projet, v, mentions: mentionsSession({ cout: v, appelsSansTarif, partiel: v !== null && incomplet }) };
  }).sort((a, b) => (b.v ?? -1) - (a.v ?? -1));
}

// Claude Code : ce que les journaux ou les relevés ne disent pas, tous modèles confondus
export function calculerQualiteClaude(ctx) {
  const modeles = lignesPeriode(ctx, 'modeles');
  const lire = nom => { const table = ctx.table(nom); return table.status === 'ok' ? table.data : null; };
  const hebdo = lire('plafondsHebdo');
  const semaines = hebdo && semainesDansPeriode(hebdo, ctx.periode, 'semaine', ctx.dernierJour());
  return {
    sansTarif: sommer(modeles, 'appelsSansTarif') ?? 0,
    modelesSansTarif: [...new Set(modeles.filter(r => r.appelsSansTarif > 0).map(r => r.modele))].sort(comparerModeles),
    joursSansJournaux: lire('jours') && lignesPeriode(ctx, 'jours').filter(r => r.manque).length,
    compactages: lire('reconstructions') && lignesPeriode(ctx, 'reconstructions')
      .reduce((n, r) => n + (r.cause === 'compactage' ? Number(r.nombre) : 0), 0),
    semaines: semaines && semaines.length,
    semainesAvecPlafond: semaines && semaines.filter(r => !libelles.vide(r.plafond)).length,
    pointsHorsPC: semaines && semaines.reduce((n, r) => n + Number(r.horsEstime ?? 0), 0),
  };
}

// Antigravity : ce qui est compté à part, supposé ou absent, tous modèles confondus
export function calculerQualite(ctx) {
  const jours = lignesPeriode(ctx, 'jours'), modeles = lignesPeriode(ctx, 'modeles');
  const compactages = lignesPeriode(ctx, 'compactages');
  const lu = nom => ctx.table(nom).status === 'ok';
  const nomsDe = champ => [...new Set(modeles.filter(r => r[champ] > 0).map(r => r.modele))].sort(comparerModeles);
  return {
    compactages: lu('compactages') ? sommer(compactages, 'appels') : null,
    jetonsCompactages: lu('compactages') ? sommer(compactages, 'jetons') : null,
    coutSuppose: lu('jours') ? sommer(jours, 'coutSuppose') : null, modelesSupposes: nomsDe('coutSuppose'),
    sansTarif: lu('jours') ? sommer(jours, 'appelsSansTarif') : null, modelesSansTarif: nomsDe('appelsSansTarif'),
    incomplets: lu('jours') ? sommer(jours, 'appelsIncomplets') : null,
    sansDossier: lu('sessions')
      ? sessionsPeriode(ctx).filter(r => r.projet === SANS_DOSSIER).length : null,
  };
}

// Date de début dans le fuseau des données, telle qu'elle est affichée
export function dateSession(r, ctx) {
  const debut = new Date(`${String(r.debut).replace(' ', 'T')}Z`);
  return Number.isNaN(debut.getTime()) ? String(r.debut ?? '') : ctx.dateHeureParis(debut, ctx.annees().length > 1);
}

export function lireSessions(ctx) {
  const table = ctx.table('sessions');
  if (table.status !== 'ok') return null;
  const { texte = '', projet = '', modele = '' } = ctx.filtreSessions ?? {};
  return filtrerSessions(table.data, {
    periode: ctx.periode, dernierJour: ctx.dernierJour(), filtre: { texte, projet, modele }, tri: ctx.tri,
    // Coût et jetons ont chacun leur colonne : c'est choisirUnite (app.js) qui passe le tri de l'une à l'autre
    retenir: ctx.champ(), locale: ctx.locale(), nomDossier: ctx.nomDossier, nomModele: ctx.nomModele,
    // Ce qui est à l'écran, plus la date au format AAAA-MM-JJ ; jamais l'heure UTC du fichier, qui n'est pas affichée
    dateAffichee: r => `${dateSession(r, ctx)} ${r.jour ?? ''}`,
  });
}

// Ce qui rend le coût d'une session ou d'un dossier incertain : [texte, grave]
export function mentionsSession(r) {
  const mentions = [];
  if (r.cout === null && r.appelsSansTarif > 0) mentions.push([tr('modele.sansTarif'), true]);
  if (r.partiel) mentions.push([tr('cout.partiel'), true]);
  if (r.coutSuppose > 0) mentions.push([tr('prix.suppose'), false]);
  return mentions;
}

// Dans un tableur, une case vide se lirait comme un zéro : null est écrit en toutes lettres
const compteurCsv = v => (v == null ? tr('valeur.nonFournie') : Number(v));
const coutCsv = v => (v == null ? tr('valeur.inconnue') : Number(v));
// Seulement les compteurs que la source donne à cette table : une colonne toujours vide passerait pour un oubli
const colonnesJetons = lignes => [
  [tr('csv.col.entree'), 'entree'], [tr('csv.col.ecritureCache'), 'ecritureCache'],
  [tr('csv.col.lectureCache'), 'lectureCache'], [tr('csv.col.sortie'), 'sortie'],
  [tr('csv.col.reflexion'), 'reflexion'],
].filter(([, champ]) => aColonne(lignes, champ));
const nomCsv = (ctx, claude, antigravity) => (ctx.source === 'antigravity' ? antigravity : claude);

export function construireCsvSessions(ctx) {
  const sessions = lireSessions(ctx)?.correspondantes ?? [], detail = colonnesJetons(sessions);
  const entetes = [
    tr('csv.col.session'), tr('dossier.anonyme'), tr('csv.col.debut'), tr('csv.col.modele'), tr('csv.col.tarif'),
    tr('tip.reponses'), tr('csv.col.sousAgents'), tr('csv.col.ctxMax'), tr('csv.col.cout'), tr('tip.jetons'),
    ...detail.map(([entete]) => entete),
  ];
  const lignes = sessions.map(r => [
    r.session, ctx.nomDossier(r.projet), r.debut, ctx.nomModele(r.modele),
    mentionsSession(r).map(([texte]) => texte).join(' ; '),
    compteurCsv(r.appels), compteurCsv(r.sousAgents), compteurCsv(r.ctxMax), coutCsv(r.cout), compteurCsv(r.jetons),
    ...detail.map(([, champ]) => compteurCsv(r[champ])),
  ]);
  const nomFichier = nomCsv(ctx, tr('csv.fichier.sessions'), tr('csv.fichier.sessions.antigravity'));
  return { nomFichier, contenu: encoderCsv(entetes, lignes), nbLignes: lignes.length };
}

// Détail montré au survol des graphiques des tendances et des heures, avec le même filtre de modèle
function construireCsvDetail(ctx, nomTable, nomFichier, avecHeure) {
  const table = duModele(lignesPeriode(ctx, nomTable), modeleFiltre(ctx)), detail = colonnesJetons(table);
  const entetes = [
    tr('csv.col.jour'), ...(avecHeure ? [tr('csv.col.heure')] : []), tr('csv.col.modele'), tr('tip.reponses'),
    tr('csv.col.cout'), tr('tip.jetons'), ...detail.map(([entete]) => entete),
  ];
  const groupes = Map.groupBy(table, r => `${r.jour} ${r.heure} ${r.modele}`);
  const lignes = [...groupes.values()].map(groupe => {
    const [r] = groupe, somme = champ => sommer(groupe, champ);
    return [
      r.jour, ...(avecHeure ? [r.heure] : []), ctx.nomModele(r.modele), compteurCsv(somme('appels')),
      coutCsv(somme('cout')), compteurCsv(somme('jetons')), ...detail.map(([, champ]) => compteurCsv(somme(champ))),
    ];
  });
  return { nomFichier, contenu: encoderCsv(entetes, lignes), nbLignes: lignes.length };
}
export const construireCsvJours = ctx => construireCsvDetail(
  ctx, 'modeles', nomCsv(ctx, tr('csv.fichier.jours'), tr('csv.fichier.jours.antigravity')), false,
);
export const construireCsvHeures = ctx => construireCsvDetail(
  ctx, 'heures', nomCsv(ctx, tr('csv.fichier.heures'), tr('csv.fichier.heures.antigravity')), true,
);
