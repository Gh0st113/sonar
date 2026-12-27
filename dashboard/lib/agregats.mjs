// Calcul de donnees.json à partir des réponses, limites et relevés déjà lus (lecture.mjs). Pur : aucun accès disque.
import { resetCoupeFable, resetCoupeHebdo } from './reglages.mjs';
import { multiplicateurA } from './promotions.mjs';
import { fabriquer } from './semaine.mjs';
import { couts } from './tarifs.mjs';
import {
  HEURE_MS, MINUTE_MS, SEMAINE_MS, iso, heureParis, jourParis, parisVersUtc, dateHeureParisVersUtc,
} from './temps.mjs';

const r2 = n => Math.round(n * 100) / 100;
export const jetons = v => v.entree + v.ecritureCache + v.lectureCache + v.sortie;
const CUMULS = ['entree', 'ecritureCache', 'lectureCache', 'sortie', 'reflexion',
  'cout', 'coutEntree', 'coutEcriture', 'coutLecture', 'coutSortie'];
const vide = () => ({ ...Object.fromEntries(CUMULS.map(k => [k, 0])), appels: 0 });
const ajouter = (total, appel) => {
  for (const k of CUMULS) total[k] += appel[k];
  total.appels++;
};
// Taille du contexte d'une réponse : < 50k, 50-100k, 100-150k, 150-250k, > 250k
const SEUILS_CONTEXTE = [50e3, 100e3, 150e3, 250e3];
// Leurs codes dans l'export ; le libellé est fabriqué par page/libelles.js
export const TRANCHES = ['0-50k', '50-100k', '100-150k', '150-250k', '250k+'];
export const trancheDe = contexte => {
  const i = SEUILS_CONTEXTE.findIndex(s => contexte < s);
  return i === -1 ? SEUILS_CONTEXTE.length : i;
};
// Le % sous 10 rend la division coût ÷ % trop bruitée : un tel relevé ne sert pas aux plafonds
const PCT_MIN = 10;
const comparerTexte = (a, b) => {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
};
const comparerDates = (a, b) => {
  const ta = Date.parse(a), tb = Date.parse(b);
  if (Number.isNaN(ta) && Number.isNaN(tb)) return 0;
  if (Number.isNaN(ta)) return 1;
  if (Number.isNaN(tb)) return -1;
  return ta - tb;
};
// Ordres totaux déterministes : la sortie de donnees.json ne dépend jamais de l'ordre d'itération des Map d'archive.
const comparerAppels = (a, b) => comparerDates(a.ts, b.ts)
  || comparerTexte(String(a.ts ?? ''), String(b.ts ?? ''))
  || comparerTexte(String(a.session ?? ''), String(b.session ?? ''))
  || comparerTexte(String(a.agent ?? ''), String(b.agent ?? ''))
  || (a.sousAgent ? 1 : 0) - (b.sousAgent ? 1 : 0)
  || comparerTexte(String(a.modele ?? ''), String(b.modele ?? ''))
  || comparerTexte(String(a.projet ?? ''), String(b.projet ?? ''))
  || (a.entree ?? 0) - (b.entree ?? 0)
  || (a.ecritureCache ?? 0) - (b.ecritureCache ?? 0)
  || (a.ecriture1h ?? 0) - (b.ecriture1h ?? 0)
  || (a.ecriture5m ?? 0) - (b.ecriture5m ?? 0)
  || (a.lectureCache ?? 0) - (b.lectureCache ?? 0)
  || (a.sortie ?? 0) - (b.sortie ?? 0)
  || (a.reflexion ?? 0) - (b.reflexion ?? 0);
const comparerLimites = (a, b) => comparerDates(a.ts, b.ts)
  || comparerTexte(String(a.ts ?? ''), String(b.ts ?? ''))
  || comparerTexte(String(a.type ?? ''), String(b.type ?? ''))
  || (a.h ?? 0) - (b.h ?? 0)
  || (a.min ?? 0) - (b.min ?? 0)
  || (a.mois ?? 0) - (b.mois ?? 0)
  || (a.jour ?? 0) - (b.jour ?? 0);
const comparerReleves = (a, b) => comparerDates(a.ts, b.ts)
  || comparerTexte(String(a.ts ?? ''), String(b.ts ?? ''))
  || comparerTexte(String(a.source ?? ''), String(b.source ?? ''))
  || (a.hebdo ?? -1) - (b.hebdo ?? -1)
  || comparerTexte(String(a.hebdoReset ?? ''), String(b.hebdoReset ?? ''))
  || (a.cinqH ?? -1) - (b.cinqH ?? -1)
  || comparerTexte(String(a.cinqHReset ?? ''), String(b.cinqHReset ?? ''))
  || (a.fable ?? -1) - (b.fable ?? -1)
  || comparerTexte(String(a.fableReset ?? ''), String(b.fableReset ?? ''));
const comparerFormes = (a, b) => comparerDates(a.ts, b.ts)
  || comparerTexte(String(a.ts ?? ''), String(b.ts ?? ''))
  || comparerTexte(String(a.empreinte ?? ''), String(b.empreinte ?? ''));

// Sommes préfixées de coût en picodollars entiers (10^12) : évite toute dérive flottante IEEE-754 quand un grand
// préfixe précède une petite fenêtre, afin que r2() retombe exactement sur les mêmes centimes.
const ECHELLE_COUT = 1e12;
const ECHELLE_COUT_BIG = 1_000_000_000_000n;
function versPicodollars(x) {
  const entier = Math.trunc(x);
  const frac = Math.round((x - entier) * ECHELLE_COUT);
  return BigInt(entier) * ECHELLE_COUT_BIG + BigInt(frac);
}
function depuisPicodollars(p) {
  return Number(p / ECHELLE_COUT_BIG) + Number(p % ECHELLE_COUT_BIG) / ECHELLE_COUT;
}

// Chaque relevé sonar additionne les réponses de sa fenêtre : parcourir toutes les réponses (et relire leur date) à
// chaque relevé coûtait relevés × réponses, soit ~100 s pour 2 800 relevés et 35 000 réponses (au-delà du délai de
// 120 s du bouton Actualiser). Les dates sont lues une fois, les bornes trouvées par dichotomie et les sommes en O(1)
// via des sommes préfixées. Si une date illisible casse l'ordre numérique, on garde le parcours complet.
export function indexer(liste) {
  const temps = liste.map(a => Date.parse(a.ts));
  const croissant = temps.every((t, i) => !Number.isNaN(t) && (i === 0 || t >= temps[i - 1]));
  let prefCout = null;
  let prefSortie = null;
  if (croissant) {
    prefCout = new Array(liste.length + 1);
    prefSortie = new Float64Array(liste.length + 1);
    prefCout[0] = 0n;
    for (let i = 0; i < liste.length; i++) {
      const a = liste[i];
      prefCout[i + 1] = prefCout[i] + (Number.isFinite(a.cout) ? versPicodollars(a.cout) : 0n);
      prefSortie[i + 1] = prefSortie[i] + (Number.isFinite(a.sortie) ? a.sortie : 0);
    }
  }
  return { liste, temps, croissant, prefCout, prefSortie };
}

// Premier rang dont l'instant est ≥ borne (ou > borne si strict)
function rangDe(temps, borne, strict) {
  let bas = 0, haut = temps.length;
  while (bas < haut) {
    const milieu = (bas + haut) >>> 1;
    const avant = strict ? temps[milieu] <= borne : temps[milieu] < borne;
    if (avant) bas = milieu + 1;
    else haut = milieu;
  }
  return bas;
}

// Réponses de [debut, fin] (finIncluse) ou [debut, fin[, dans l'ordre de la liste : même somme, au bit près, que filter
export function entre({ liste, temps, croissant }, debut, fin, finIncluse) {
  if (!croissant) {
    return liste.filter((_, i) => temps[i] >= debut && (finIncluse ? temps[i] <= fin : temps[i] < fin));
  }
  // Comme filter, une borne illisible (NaN, undefined, Date invalide…) ne retient rien ; la dichotomie, elle, la
  // prendrait pour -∞. Number() ramène une Date valide ou null à la comparaison que ferait filter.
  const d = Number(debut), f = Number(fin);
  if (Number.isNaN(d) || Number.isNaN(f)) return [];
  return liste.slice(rangDe(temps, d, false), rangDe(temps, f, finIncluse));
}

// Cumul { appels, cout, sortie } sur [debut, fin] (finIncluse) ou [debut, fin[ en O(log N) sans slice.
export function cumulEntre({ liste, temps, croissant, prefCout, prefSortie }, debut, fin, finIncluse = true) {
  const d = Number(debut), f = Number(fin);
  if (Number.isNaN(d) || Number.isNaN(f)) return { appels: 0, cout: 0, sortie: 0 };
  if (!croissant) {
    let appels = 0, cout = 0n, sortie = 0;
    for (let i = 0; i < liste.length; i++) {
      const t = temps[i];
      const dansFin = finIncluse ? t <= f : t < f;
      if (t >= d && dansFin) {
        appels++;
        const a = liste[i];
        if (Number.isFinite(a.cout)) cout += versPicodollars(a.cout);
        if (Number.isFinite(a.sortie)) sortie += a.sortie;
      }
    }
    return { appels, cout: depuisPicodollars(cout), sortie };
  }
  const i = rangDe(temps, d, false);
  const j = rangDe(temps, f, finIncluse);
  if (j <= i) return { appels: 0, cout: 0, sortie: 0 };
  return {
    appels: j - i,
    cout: depuisPicodollars(prefCout[j] - prefCout[i]),
    sortie: prefSortie[j] - prefSortie[i],
  };
}
// La limite hebdo Fable ne compte que les appels aux modèles Fable (réponse principale ou étape du conseiller)
export const estFable = modele => /^Fable(?:\s|$)|^claude-(?:\d+(?:-\d)?-)?fable\b/i.test(String(modele ?? ''));

// Reconstruction du cache (24/11) : réponse qui relit en cache moins de la moitié du contexte de la réponse précédente
// de son fil, et qui écrit au moins ecritureMin (clé cache) : le cache a été perdu et le contexte réécrit, au prix de
// l'écriture. Un fil = la conversation principale d'une session, ou un sous-agent (champ agent) : chacun a son propre
// cache. Cause, dans cet ordre : compactage du fil entre les deux réponses (le résumé est écrit : coût normal du
// compactage, pas une perte) ; pause plus longue que la durée du cache ; changement de modèle ; forme de la requête
// changée (consignes ou outils, ligne api-request-shape d'empreinte différente de la précédente du fil : outils
// chargés en cours de session, le plus souvent) ; autre. Durée du cache (ttl « auto ») : celle de la dernière écriture
// du fil, 5 min si elle mêle 5 min et 1 h, 5 min si le fil n'a encore rien écrit ; « 5m » ou « 1h » la forcent.
// Sous-agent sans champ agent (journal disparu avant le 24/11) : compté au total, pas analysé. Limite connue : sous
// ~2 fois le socle (consignes + outils, ~47k), relire le seul socle dépasse déjà la moitié : une perte n'y est pas vue.
export const PART_LUE = 0.5;
export const CAUSES = ['compactage', 'pause', 'modele', 'outils', 'autre'];
export const FILS = ['principal', 'sousAgent'];
const CACHE_PAR_DEFAUT = {
  principal: { ttl: 'auto', ecritureMin: 20000 },
  sousAgent: { ttl: 'auto', ecritureMin: 10000 },
};
const CINQ_MIN = 5 * MINUTE_MS;
const TTL_FORCE = { '5m': CINQ_MIN, '1h': HEURE_MS };
const contexteDe = a => a.entree + a.ecritureCache + a.lectureCache;
const grouper = (liste, cle) => {
  const m = new Map();
  for (const x of liste) {
    const k = cle(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
};
// reponses : avec leurs coûts (couts) ; compactages : { ts, session, agent, … } (agent absent : conversation
// principale) ; cache : clé cache lue (lireCache) ; formes : { ts, session, agent, empreinte }. Rend { jour de Paris:
// { principal | sousAgent: { total, compactage, pause, modele, outils, autre } } }, chacun { nombre, jetons (écrits en
// cache), cout (de cette écriture) } ; total = toutes les réponses du jour de ce type de fil.
const cleFil = (session, agent) => agent ? `${session}/${agent}` : session;
function causeReconstruction({ instants, formesChangees, t0, t1, dureeMax, modele, modelePrec }) {
  const dansIntervalle = liste => liste.some(t => t > t0 && t <= t1);
  if (dansIntervalle(instants)) return 'compactage';
  if (t1 - t0 > dureeMax) return 'pause';
  if (modele !== modelePrec) return 'modele';
  if (dansIntervalle(formesChangees)) return 'outils';
  return 'autre';
}
export function reconstructions(reponses, compactages, cache = CACHE_PAR_DEFAUT, formes = [], fuseau = 'Europe/Paris') {
  const parJour = {};
  const vide = () => Object.fromEntries(['total', ...CAUSES].map(c => [c, { nombre: 0, jetons: 0, cout: 0 }]));
  const compter = (jour, type, cle, a) => {
    const l = ((parJour[jour] ??= {})[type] ??= vide())[cle];
    l.nombre++;
    l.jetons += a.ecritureCache;
    l.cout += a.coutEcriture;
  };
  const compacts = grouper(compactages, c => cleFil(c.session, c.agent));
  // Changements de forme par fil : chaque ligne dont l'empreinte diffère de la précédente du même fil (la première
  // d'un fil n'est pas un changement)
  const changements = new Map();
  for (const [k, liste] of grouper(formes, f => cleFil(f.session, f.agent))) {
    const triees = [...liste].sort(comparerFormes);
    changements.set(
      k,
      triees.filter((f, i) => i > 0 && f.empreinte !== triees[i - 1].empreinte).map(f => Date.parse(f.ts)),
    );
  }
  const ordonnees = [...reponses].sort(comparerAppels);
  for (const a of ordonnees) compter(jourParis(a.ts, fuseau), a.sousAgent ? 'sousAgent' : 'principal', 'total', a);
  const analysables = ordonnees.filter(a => !a.sousAgent || a.agent);
  const fils = grouper(analysables, a => cleFil(a.session, a.sousAgent ? a.agent : null));
  for (const [cle, liste] of fils) {
    const type = liste[0].sousAgent ? 'sousAgent' : 'principal';
    const { ttl, ecritureMin } = cache[type];
    // Étape du conseiller : même heure que sa réponse ; seule celle au plus grand contexte suit le fil
    const parHeure = new Map();
    for (const a of liste) {
      const cleTs = Number.isFinite(Date.parse(a.ts)) ? Date.parse(a.ts) : a.ts;
      const p = parHeure.get(cleTs);
      if (!p || contexteDe(a) > contexteDe(p)) parHeure.set(cleTs, a);
    }
    const fil = [...parHeure.values()].sort(comparerAppels);
    const instants = (compacts.get(cle) ?? []).map(c => Date.parse(c.ts));
    const formesChangees = changements.get(cle) ?? [];
    let duree = CINQ_MIN; // durée de la dernière écriture du fil (ttl « auto »)
    fil.forEach((a, i) => {
      const prec = fil[i - 1];
      if (prec && a.ecritureCache >= ecritureMin && a.lectureCache < PART_LUE * contexteDe(prec)) {
        const t0 = Date.parse(prec.ts), t1 = Date.parse(a.ts);
        const cause = causeReconstruction({
          instants, formesChangees, t0, t1, dureeMax: TTL_FORCE[ttl] ?? duree,
          modele: a.modele, modelePrec: prec.modele,
        });
        compter(jourParis(a.ts, fuseau), type, cause, a);
      }
      if (a.ecriture5m > 0) duree = CINQ_MIN;
      else if (a.ecriture1h > 0) duree = HEURE_MS;
    });
  }
  return parJour;
}

// appels, limites, compactages, formes : valeurs des Map de l'archive ; releves : relevés de toutes les sources, au
// format de releves.json. cycle : remise à zéro hebdo ; resets, resetsPrecis : clé resets de config.local.json (deux
// formes) ; promotions : clé promotions (lirePromotions) ; creditsFable : clé fableCredits (lireCreditsFable) ;
// cache : clé cache (lireCache), défaut si absente ; nomProjet : renommage rétroactif (#69), identité par défaut pour
// les tests purs.
// Rend les champs de donnees.json à partir de total, et sansTarif (modèles comptés à 0 $).
export function agreger({
  appels, limites, compactages = [], formes = [], releves, tarifs, paliers, cycle, resets, resetsPrecis, cache,
  nomProjet = x => x, fuseau = 'Europe/Paris', promotions = [], creditsFable = [],
}) {
  const { debutSemaine, instantDebut } = fabriquer(cycle);
  // Un reset « hebdo » ne coupe que la fenêtre hebdo tous modèles ; un reset « fable » coupe les fenêtres de 5 h et
  // la fenêtre hebdo Fable sans toucher à l'hebdo tous modèles ; « all » coupe les trois. Un reset à l'instant exact
  // d'ouverture ne coupe rien.
  const resetsHebdo = resetsPrecis.filter(p => resetCoupeHebdo(p.type));
  const instantsHebdo = resetsHebdo.map(p => p.quand);
  const instantsFable = resetsPrecis.filter(p => resetCoupeFable(p.type)).map(p => p.quand);
  const coupuresDans = (instants, debutFenetre, duree) =>
    instants.filter(q => q > debutFenetre && q < debutFenetre + duree);
  // Début du segment à l'instant t : dernier reset applicable dans ]debutFenetre, t], sinon le début de la fenêtre
  const segmentDe = (type, t, debutFenetre, duree) => {
    if (type === 'hebdo') {
      return Math.max(debutFenetre, ...coupuresDans(instantsHebdo, debutFenetre, duree).filter(q => q <= t));
    }
    const plafondTemps = Math.min(t, debutFenetre + duree);
    return Math.max(debutFenetre, ...instantsFable.filter(q => q > debutFenetre && q <= plafondTemps));
  };

  // Les appels Cowork gardent toujours « Cowork » ; les autres repassent par nomProjet à l'agrégation (#69), sur
  // cleProjet (archive récente) ou sur projet (archive d'avant #69), sans modifier l'archive sur disque.
  const estCowork = a => a.cleProjet === null || (a.cleProjet === undefined && a.projet === 'Cowork');
  const projetDe = a => (estCowork(a) ? 'Cowork' : nomProjet(a.cleProjet ?? a.projet));
  const reponses = [...appels]
    .map(a => ({ ...a, projet: projetDe(a), ...couts(a, { tarifs, paliers }) }))
    .sort(comparerAppels);
  const sansTarif = [...new Set(reponses.filter(a => !tarifs[a.modele]).map(a => a.modele))];

  // Coût pondéré (lib/promotions.mjs), écrit à côté du coût réel. Sans promotion déclarée, il lui est égal : le champ
  // est absent et donnees.json ne change pas.
  const peser = a => a.cout / multiplicateurA(promotions, Date.parse(a.ts), estFable(a.modele));

  // Réponse Fable payée en crédits d'usage (#135) : elle ne fait bouger aucun compteur du forfait. Elle reste dans tous
  // les coûts affichés et ne sort que des calculs de plafond (comptees, plus bas).
  const surCredits = a => {
    const t = Date.parse(a.ts);
    return creditsFable.some(p => t >= p.debut && t < (p.fin ?? Infinity)) && estFable(a.modele);
  };

  const total = vide();
  const parSemaine = {}, parJour = {}, parModele = {}, parSession = {};
  // Par jour calendaire (fuseau configuré) : la page additionne sur la période choisie
  const jourProjet = {}, jourModeleTotal = {}, jourTailles = {};
  // Une ligne par jour, semaine de forfait et modèle : le jour de la remise à zéro est dans deux semaines (#152)
  const details = new Map(), heures = new Map();
  const ligneDe = (lignes, identite, vierge) => {
    const cle = JSON.stringify(Object.values(identite));
    if (!lignes.has(cle)) lignes.set(cle, { ...identite, ...vierge() });
    return lignes.get(cle);
  };
  for (const a of reponses) {
    const jour = jourParis(a.ts, fuseau);
    const contexte = a.entree + a.ecritureCache + a.lectureCache;
    ajouter(total, a);
    const debut = debutSemaine(a.ts), modele = a.modele;
    const semaine = (parSemaine[debut] ??= { ...vide(), modeles: {}, jetonsModeles: {} });
    ajouter(semaine, a);
    if (surCredits(a)) {
      semaine.coutCredits = (semaine.coutCredits ?? 0) + a.cout;
      semaine.sortieCredits = (semaine.sortieCredits ?? 0) + a.sortie;
    } else if (promotions.length) semaine.coutPondere = (semaine.coutPondere ?? 0) + peser(a);
    semaine.modeles[a.modele] = (semaine.modeles[a.modele] || 0) + a.cout;
    semaine.jetonsModeles[a.modele] = (semaine.jetonsModeles[a.modele] || 0) + jetons(a);
    ajouter(parJour[jour] ??= vide(), a);
    const dossier = ((jourProjet[jour] ??= {})[a.projet] ??= { ...vide(), appelsSansTarif: 0 });
    ajouter(dossier, a);
    if (!tarifs[a.modele]) dossier.appelsSansTarif++; // comptée à 0 $ : la page doit pouvoir le dire
    ajouter((jourModeleTotal[jour] ??= {})[a.modele] ??= vide(), a);
    ajouter(parModele[a.modele] ??= vide(), a);
    (jourTailles[jour] ??= [0, 0, 0, 0, 0])[trancheDe(contexte)]++;
    const detail = ligneDe(details, { jour, semaine: debut, modele }, () => ({ ...vide(), tailles: [0, 0, 0, 0, 0] }));
    ajouter(detail, a);
    detail.tailles[trancheDe(contexte)]++;
    ajouter(ligneDe(heures, { jour, heure: heureParis(a.ts, fuseau), modele }, vide), a);
    const s = (parSession[a.session] ??=
      { ...vide(), projet: a.projet, debut: a.ts, fin: a.ts, ctxMax: 0, sousAgents: 0, modeles: {} });
    ajouter(s, a);
    if (comparerDates(a.ts, s.debut) < 0) s.debut = a.ts;
    if (comparerDates(a.ts, s.fin) > 0) s.fin = a.ts;
    // Le contexte d'un sous-agent ne dit rien de celui de la session principale
    if (!a.sousAgent && contexte > s.ctxMax) s.ctxMax = contexte;
    if (a.sousAgent) s.sousAgents += jetons(a);
    s.modeles[a.modele] = (s.modeles[a.modele] || 0) + 1;
  }

  const comptees = creditsFable.length ? reponses.filter(a => !surCredits(a)) : reponses;
  const tri = indexer(comptees);
  const triFable = indexer(comptees.filter(a => estFable(a.modele)));
  const pondere = promotions.length ? comptees.map(a => ({ ...a, cout: peser(a) })) : [];
  const indexPondere = new Map([
    [tri, indexer(pondere)], [triFable, indexer(pondere.filter(a => estFable(a.modele)))],
  ]);
  const champPondere = (index, debut, fin, finIncluse) => promotions.length
    ? { coutPondere: r2(cumulEntre(indexPondere.get(index), debut, fin, finIncluse).cout) } : {};

  // Plafond observé : coût consommé depuis l'ouverture du segment jusqu'au message de limite. Ouverture = remise à zéro
  // annoncée moins la durée de la fenêtre (5 h, ou 7 jours pour l'hebdo tous modèles et l'hebdo Fable).
  // Une fenêtre hebdo Fable peut suivre son propre cycle (différent de weeklyReset) : on privilégie la date du bandeau
  // <synthetic>, sinon la fenêtre fableReset des relevés qui couvre l'atteinte, avant de replier sur le cycle hebdo.
  const finsFableReleves = [...new Set(
    releves.map(r => Date.parse(r.fableReset)).filter(Number.isFinite),
  )].sort((a, b) => a - b);
  const resetLimiteFable = (l, atteinte) => {
    if (l.mois && l.jour) {
      const exact = dateHeureParisVersUtc(atteinte, l.mois, l.jour, l.h, l.min, fuseau);
      if (exact !== null) return exact;
    }
    const depuisReleve = finsFableReleves.find(fin => atteinte >= fin - SEMAINE_MS && atteinte <= fin);
    if (depuisReleve !== undefined) return depuisReleve;
    return instantDebut(debutSemaine(atteinte + SEMAINE_MS));
  };
  const vus = new Set();
  const plafonds = [...limites].sort(comparerLimites).map(l => {
    const atteinte = Date.parse(l.ts);
    const estFenetreHebdo = l.type === 'hebdo' || l.type === 'fable';
    const duree = estFenetreHebdo ? SEMAINE_MS : 5 * HEURE_MS;
    let reset = null;
    if (l.type === 'hebdo') reset = instantDebut(debutSemaine(atteinte + SEMAINE_MS));
    else if (l.type === 'fable') reset = resetLimiteFable(l, atteinte);
    else reset = parisVersUtc(atteinte, l.h, l.min, fuseau);
    if (reset === null) return null;
    const debut = reset - duree;
    const debutSeg = segmentDe(l.type, atteinte, debut, duree);
    // Même segment déjà compté : message répété. Un second message après un reset précis compte, lui.
    if (vus.has(l.type + debutSeg)) return null;
    vus.add(l.type + debutSeg);
    const liste = l.type === 'fable' ? triFable : tri;
    const { appels: nbAppels, cout, sortie } = cumulEntre(liste, debutSeg, atteinte, true);
    return {
      type: l.type, atteinte: l.ts, debutFenetre: iso(debut), debutSegment: iso(debutSeg), reset: iso(reset),
      cout: r2(cout), ...champPondere(liste, debutSeg, atteinte, true), appels: nbAppels, jetonsSortie: sortie,
    };
  }).filter(Boolean);

  // Relevé du % affiché par l'appli : plafond projeté = coût depuis le début du segment ÷ %
  const utiles = releves
    .filter(r => r.hebdo >= PCT_MIN || r.cinqH >= PCT_MIN || r.fable >= PCT_MIN)
    .sort(comparerReleves);
  const projections = utiles.flatMap(r => {
    const t = Date.parse(r.ts), out = [];
    const fenetres = [
      ['hebdo', r.hebdo, r.hebdoReset, SEMAINE_MS, tri],
      ['5h', r.cinqH, r.cinqHReset, 5 * HEURE_MS, tri],
      ['fable', r.fable, r.fableReset, SEMAINE_MS, triFable],
    ];
    for (const [type, pct, reset, duree, liste] of fenetres) {
      if (!(pct >= PCT_MIN) || !Number.isFinite(Date.parse(reset))) continue; // métrique trop basse ou reset illisible
      const debut = Date.parse(reset) - duree;
      const debutSeg = segmentDe(type, t, debut, duree);
      const { cout, sortie } = cumulEntre(liste, debutSeg, t, true);
      out.push({
        type, releve: r.ts, pct, debutFenetre: iso(debut), debutSegment: iso(debutSeg), coutAuReleve: r2(cout),
        ...champPondere(liste, debutSeg, t, true),
        plafondProjete: r2(cout / (pct / 100)), sortieProjetee: Math.round(sortie / (pct / 100)),
      });
    }
    return out;
  });
  // Dernier % hebdo officiel, même sous PCT_MIN : trop bas pour mesurer un plafond, il dit quand même où en est la
  // jauge de la semaine en cours. Sans lui, elle serait estimée de zéro tout le début de la semaine.
  const lisible = r => Number.isFinite(r.hebdo) && Number.isFinite(Date.parse(r.hebdoReset));
  const compteurHebdo = releves.filter(lisible).sort(comparerReleves).slice(-1).map(r => {
    const t = Date.parse(r.ts), debut = Date.parse(r.hebdoReset) - SEMAINE_MS;
    const debutSeg = segmentDe('hebdo', t, debut, SEMAINE_MS);
    return {
      releve: r.ts, pct: r.hebdo, debutSegment: iso(debutSeg),
      coutAuReleve: r2(cumulEntre(tri, debutSeg, t, true).cout), ...champPondere(tri, debutSeg, t, true),
    };
  })[0] ?? null;

  // jour / jourFin : jours calendaires de la première et de la dernière réponse (filtre par période de la page)
  const sessions = Object.entries(parSession)
    .sort(([idA, a], [idB, b]) => comparerDates(a.debut, b.debut) || comparerTexte(idA, idB))
    .map(([id, s]) => ({
      id: id.slice(0, 8), jour: jourParis(s.debut, fuseau), jourFin: jourParis(s.fin, fuseau), ...s,
    }));
  // Semaines tous modèles coupées par un reset « hebdo » ou « all » : coût et jetons de sortie de chaque segment
  const semainesCoupees = [
    ...new Set(resetsHebdo.filter(p => p.quand > instantDebut(p.semaine)).map(p => p.semaine)),
  ];
  const segmentsHebdo = semainesCoupees.sort().flatMap(semaine => {
    const debutFenetre = instantDebut(semaine);
    const coupures = coupuresDans(instantsHebdo, debutFenetre, SEMAINE_MS).sort((a, b) => a - b);
    const bornes = [debutFenetre, ...coupures, debutFenetre + SEMAINE_MS];
    return bornes.slice(0, -1).map((debut, i) => {
      const fin = bornes[i + 1];
      const { cout, sortie } = cumulEntre(tri, debut, fin, false);
      return {
        semaine, debut: iso(debut), fin: iso(fin), cout: r2(cout),
        ...champPondere(tri, debut, fin, false), sortie,
      };
    });
  });
  // Fenêtres hebdo Fable observées (relevés ≥ 10 % ou limite Fable atteinte), découpées par les resets « fable » ou
  // « all »
  const debutsFable = [...new Set([
    ...plafonds.filter(p => p.type === 'fable').map(p => p.debutFenetre),
    ...projections.filter(p => p.type === 'fable').map(p => p.debutFenetre),
  ])].sort(comparerDates);
  const segmentsFable = debutsFable.flatMap(debutIso => {
    const debutFenetre = Date.parse(debutIso);
    const coupures = coupuresDans(instantsFable, debutFenetre, SEMAINE_MS).sort((a, b) => a - b);
    const bornes = [debutFenetre, ...coupures, debutFenetre + SEMAINE_MS];
    return bornes.slice(0, -1).map((debut, i) => {
      const fin = bornes[i + 1];
      const { cout, sortie } = cumulEntre(triFable, debut, fin, false);
      return {
        debutFenetre: debutIso, debut: iso(debut), fin: iso(fin), cout: r2(cout),
        ...champPondere(triFable, debut, fin, false), sortie,
      };
    });
  });
  // controles.mjs lit precis (instants en ISO) ; exporter.mjs reconstruit la table resets depuis la config
  const resetsDeclares = {
    semaines: resets,
    precis: resetsPrecis.map(p => ({ quand: iso(p.quand), type: p.type, note: p.note, semaine: p.semaine })),
  };

  return {
    sansTarif, total, plafonds, projections, compteurHebdo, segmentsHebdo, segmentsFable, resetsDeclares, promotions,
    // Champ absent sans la clé : donnees.json reste alors identique
    ...(creditsFable.length ? { creditsFable } : {}),
    parSemaine, parJour, jourProjet, jourModeleTotal, jourTailles, parModele, sessions,
    details: [...details.values()], heures: [...heures.values()],
    jourReconstructions: reconstructions(reponses, [...compactages], cache, [...formes], fuseau),
  };
}
