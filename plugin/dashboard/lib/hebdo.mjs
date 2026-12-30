// Plafond hebdo du forfait, en dollars : usage hors de ce PC, pentes entre relevés, ligne du comparatif par semaine.
// Les lignes ne portent que des codes et des nombres : la page en fait les phrases (page/libelles.js).
// Pur : aucun accès disque ; `maintenant` en paramètre.
import { forfaitDe } from './controles.mjs';
import { plafondReel, promoFenetre } from './promotions.mjs';
import { HEURE_MS, SEMAINE_MS, iso, jourParis, jourUTC, midi } from './temps.mjs';

const r2 = n => Math.round(n * 100) / 100;
const r1 = n => Math.round(n * 10) / 10;
const comparerDates = (a, b) => {
  const ta = Date.parse(a), tb = Date.parse(b);
  if (Number.isNaN(ta) && Number.isNaN(tb)) return 0;
  if (Number.isNaN(ta)) return 1;
  if (Number.isNaN(tb)) return -1;
  return ta - tb;
};
const dateUTC = s => (/T\d\d:\d\d$/.test(s) ? `${s}:00Z` : s);
const isoMinuteUTC = s => (Number.isFinite(Date.parse(s)) ? iso(Date.parse(s)).slice(0, 16) : s.slice(0, 16));

// Usage hors de ce PC (Cowork distant, claude.ai, téléphone), repéré entre deux relevés hebdo consécutifs du même
// segment, et aussi depuis le dernier reset (début du segment, à 0 % et 0 $) jusqu'au premier relevé : plus d'une
// heure d'écart, et au moins 1 point de hausse pour moins de 0,5 $ par point dans les journaux (un point coûte en
// général bien plus). Ces points sont retirés du % des relevés suivants (pctLocal) et une pente ne les enjambe jamais.
// Les sauts d'une minute (arrondi du %) restent sous le seuil de durée.
// Début du segment = reset précis déclaré (forme liste de la clé resets de la config), sinon reset annoncé par l'appli
// − 7 j (lib/agregats.mjs). Un compteur remis à zéro sans déclaration, le reset annoncé restant le même, fait partir le
// segment trop tôt : le coût d'avant le reset compte comme local (plafond gonflé) et des points hors PC peuvent être
// manqués (plafond baissé) ; le plafond est faussé dans un sens ou dans l'autre. Le contrôle « reset probable » signale
// un tel reset si le % baisse.
// Points retirés = hausse − part payée en local (coût local ÷ prix de référence d'un point).
// Seuil de 1 point : le % est arrondi à l'entier inférieur, donc une hausse lue de N points vaut entre N − 1 et N + 1
// points réels ; un seuil de 2 ratait les hausses de 1 point à coût nul. Chaque période compte donc ±1 point
// d'incertitude (voir fourchette).
// Silence : plus d'une heure sans relevé alors que plus de 5 $ (≈ 2 points) ont été consommés en local = le relevé ne
// tournait pas. Un usage hors PC pendant ce silence est invisible : la pente qui l'enjambe est gardée, marquée silence.
// Ces montants valent hors promotion : ils se comparent au coût pondéré (lib/promotions.mjs).
export const HORS = { duree: HEURE_MS, points: 1, dollarsParPoint: 0.5, prixPoint: 2.44, silenceDollars: 5 };
// Fourchette plus large que 25 % du plafond central → pas de plafond, la fourchette seule (fourchetteMin /
// fourchetteMax, fourchetteIncertaine) : ex. semaine où l'essentiel du % a été pris hors de ce PC
const LARGEUR_MAX = 0.25;
// Écart de % minimal d'une pente : en dessous, l'arrondi du % pèse trop
const ECART_MIN = 8;
// Sous 10 % local, la division coût ÷ % est trop bruitée
const LOCAL_MIN = 10;
// Prix d'un point du forfait : pentes les plus récentes retenues
const PENTES_PRIX = 40;
// Une jauge estimée ne dit jamais « plafond atteint » : seuls le message de limite ou un relevé à 100 % le disent
const PCT_ESTIME_MAX = 99.9;
// Champs d'une ligne de plafondsHebdo : mêmes colonnes dans chaque ligne, un champ sans objet pour cet état vaut null
const VIDE_HEBDO = {
  etat: null, pct: null, enCours: false, projete100: false,
  fourchetteMin: null, fourchetteMax: null, fourchetteIncertaine: false,
  resetNote: null, coupeePremier: null, coupeeDepuis: null, indicatifDe: null, indicatifA: null,
  forfait: null, promo: null, multiplicateur: null, plafondBase: null,
  borneBasse: null, borneBasseSortie: null,
  depuisReset: null, consommeDepuis: null, sortieDepuis: null, pctDepuis: null, horsDepuis: null, plafondDepuis: null,
  plafondDepuisSortie: null, parties: [],
};
// Coût pondéré par les promotions ; sans promotion déclarée, le champ est absent : c'est le coût réel
const ponderer = (objet, cout) => objet.coutPondere ?? cout;

// Plafond si la part locale est entre local − n et local + n points ; sous 10 % local, borne haute inconnue
const fourchette = (cout, local, n) => ({
  min: r2(cout * 100 / (local + n)),
  max: local - n >= LOCAL_MIN ? r2(cout * 100 / (local - n)) : null,
});

// Médiane des prix pondérée par le coût (> 0) de chaque pente ; null sans pente. C'est le prix qui prédit le mieux les
// hausses de % en écart absolu. L'usage hors de ce PC ne peut que baisser le prix apparent d'un point, mais une pente
// faite surtout ailleurs n'a presque rien coûté ici : elle ne pèse presque rien.
function medianePonderee(prix) {
  const tries = [...prix].sort((a, b) => a.point - b.point);
  const moitie = tries.reduce((somme, p) => somme + p.cout, 0) / 2;
  let cumul = 0;
  for (const p of tries) {
    cumul += p.cout;
    if (cumul >= moitie) return p.point;
  }
  return null;
}

// Borne basse du plafond (« au moins X $ »), quand la semaine n'en a pas. Le compteur repart de 0 % à chaque segment et
// chacun a tenu dans 100 % : le plafond vaut au moins le plus coûteux des segments, retenu ou non, mais pas leur somme.
// Comparés en coût pondéré, puis ramenés aux dollars réels du segment retenu, comme le plafond affiché. Les jetons
// viennent du même segment : le plafond est en dollars, un maximum de jetons à part mélangerait deux segments.
// segments, retenu : { debut, fin (ms), cout, pondere, sortie }, sans les crédits Fable
function borneBasse(segments, retenu, promotions, fable = false) {
  let preuve = retenu;
  for (const segment of segments) if (segment.pondere > preuve.pondere) preuve = segment;
  if (preuve === retenu) return { borneBasse: r2(retenu.cout), borneBasseSortie: retenu.sortie };
  const borne = plafondReel(preuve.pondere, retenu, promoFenetre(promotions, retenu.debut, retenu.fin, fable));
  return { borneBasse: borne, borneBasseSortie: Math.round(preuve.sortie * borne / preuve.cout) };
}

// Reset déclaré à une date à venir (saisi en avance, ou faute de frappe) : il n'a encore rien coupé, et le dernier
// segment commencé va jusqu'au bout de la semaine. segments : ceux d'une semaine ou d'une fenêtre Fable, dans l'ordre.
function segmentsCommences(segments, maintenant) {
  const commences = segments.filter(s => Date.parse(s.debut) <= maintenant);
  return commences.map((s, i) => (i < commences.length - 1 ? s : { ...s, fin: segments.at(-1).fin }));
}

// État d'une semaine (liste : ETATS_HEBDO de controles.mjs)
function etatHebdo({ atteint, plein, contredit, enCours, proj, plafond }) {
  if (atteint) return 'atteint';
  if (plein) return 'plein';
  if (contredit) return 'depasse';
  if (!proj) return enCours ? 'enCours' : 'pasAtteint';
  if (enCours) return plafond != null ? 'projete' : 'enCours';
  // Semaine finie sans message de blocage ni relevé à 100 % : le plafond reste une projection
  return 'pasAtteint';
}

// donnees : contenu de donnees.json (lu, jamais modifié). resets : semaines entières perdues (ancienne forme de la clé
// resets) ; forfaits : clé forfaits ; instantDebut : semaine.mjs.
// Avec une promotion (donnees.promotions), tout se juge en coût pondéré ; seuls les montants affichés sont réels.
// Rend plafondSemaine(debut, totalSemaine) → ligne du comparatif hebdo, et les pentes.
export function analyserHebdo(donnees, { resets, forfaits, instantDebut, maintenant }) {
  // Copies : les relevés hebdo reçoivent pctLocal, apresCoupure et apresSilence
  const projections = donnees.projections.map(p => ({ ...p, pondere: ponderer(p, p.coutAuReleve) }));
  const promotions = donnees.promotions ?? [];
  // Part de la semaine payée en crédits Fable (#135) : comprise dans le consommé, hors du plafond. Colonnes absentes
  // sans la clé fableCredits.
  const colonnesCredits = total => donnees.creditsFable?.length
    ? { coutCredits: r2(total.coutCredits ?? 0), sortieCredits: total.sortieCredits ?? 0 } : {};
  const hebdo = projections.filter(p => p.type === 'hebdo');

  // Relevés hebdo par segment (début de fenêtre, ou reset précis de la semaine) : une pente ne relie jamais deux
  // segments
  const parSegment = {};
  for (const p of hebdo) (parSegment[p.debutSegment] ??= []).push(p);
  const horsJournaux = [];
  for (const releves of Object.values(parSegment)) {
    releves.sort((a, b) => comparerDates(a.releve, b.releve));
    let retire = 0;
    for (const [i, apres] of releves.entries()) {
      // Premier relevé : comparé au début du segment (dernier reset, à 0 % et 0 $ : coutAuReleve est compté depuis
      // là). Ses drapeaux apresCoupure / apresSilence ne servent pas : une pente part toujours du premier relevé.
      const avant = releves[i - 1] ?? { pct: 0, pondere: 0, releve: apres.debutSegment };
      const hausse = apres.pct - avant.pct;
      const coutLocal = apres.pondere - avant.pondere;
      const long = Date.parse(apres.releve) - Date.parse(avant.releve) > HORS.duree;
      if (long && hausse >= HORS.points && coutLocal < hausse * HORS.dollarsParPoint) {
        const points = r1(hausse - coutLocal / HORS.prixPoint);
        retire += points;
        apres.apresCoupure = true;
        horsJournaux.push({ semaine: apres.debutSegment, debut: avant.releve, fin: apres.releve, points });
      } else if (long && coutLocal > HORS.silenceDollars) {
        apres.apresSilence = true;
      }
      apres.pctLocal = Math.max(0, apres.pct - retire);
    }
  }
  // Périodes hors PC du segment commencé à debutSegment, commencées avant l'instant ts
  const periodesHorsAvant = (debutSegment, ts) =>
    horsJournaux.filter(h => h.semaine === debutSegment && Date.parse(h.debut) < Date.parse(ts));
  const horsAvant = (debutSegment, ts) => periodesHorsAvant(debutSegment, ts).reduce((s, h) => s + h.points, 0);

  // Semaine coupée par des resets précis : un segment par reset, chacun avec son coût (segmentsHebdo) et ses relevés.
  // La ligne suit le segment retenu : celui de plus grand % local (à égalité, le plus récent).
  const segmentsDe = debut => {
    const segments = segmentsCommences(donnees.segmentsHebdo.filter(s => s.semaine === debut), maintenant);
    return segments.length > 1 ? segments : [];
  };
  // Ce qui mesure un segment : la limite atteinte (message de blocage), sinon son dernier relevé hebdo
  const etatSegment = debutSegment => ({
    atteint: donnees.plafonds.find(p => p.type === 'hebdo' && p.debutSegment === debutSegment),
    proj: (parSegment[debutSegment] ?? []).at(-1),
  });
  // Points pris hors de ce PC, et % local (100 si la limite est atteinte, sinon % du dernier relevé, moins ces points).
  // Au dixième : le choix du segment retenu et la ligne affichée doivent voir les mêmes valeurs.
  const partLocale = ({ atteint, proj }) => {
    let horsBrut = 0;
    let pctTotal = 0;
    if (atteint) {
      horsBrut = horsAvant(atteint.debutSegment, atteint.atteinte);
      pctTotal = 100;
    } else if (proj) {
      horsBrut = proj.pct - proj.pctLocal;
      pctTotal = proj.pct ?? 0;
    }
    const hors = r1(horsBrut);
    return { hors, local: Math.max(0, pctTotal - hors) };
  };
  // % local d'un segment ; null sans limite ni relevé
  const localDe = etat => etat.atteint || etat.proj ? partLocale(etat).local : null;
  // Mesure de fin d'un segment : la limite atteinte, sinon le dernier relevé ; rien des deux : 0
  const mesureDe = ({ atteint, proj }) => {
    if (atteint) {
      return { pct: 100, cout: atteint.cout, pondere: ponderer(atteint, atteint.cout), instant: atteint.atteinte };
    }
    if (proj) {
      return { pct: Math.min(100, proj.pct), cout: proj.coutAuReleve, pondere: proj.pondere, instant: proj.releve };
    }
    return { pct: 0, cout: 0, pondere: 0, instant: null };
  };
  // Semaine coupée : premier reset qui coupe vraiment (début du 2e segment : le 1er part du début de semaine) et début
  // du segment retenu, en ISO UTC à la minute
  const coupeeDe = (debut, debutSegment) => ({
    coupeePremier: (segmentsDe(debut)[1]?.debut ?? debutSegment).slice(0, 16),
    coupeeDepuis: debutSegment.slice(0, 16),
  });

  // Une ligne du comparatif hebdo, pour le segment retenu (segment : ses bornes et ses coûts ; totalSemaine : agrégat
  // de toute la semaine)
  const ligneHebdo = (debut, segment, { atteint, proj }, totalSemaine, enCours) => {
    const { debutSegment } = segment;
    // Relevé à 100 % sans message de blocage (sonar, ou relevé noté à la main quand le blocage a eu lieu hors de ce PC)
    const plein = !atteint && proj?.pct >= 100;
    // La part prise hors de ce PC est retirée avant de ramener le coût local à 100 %
    const { hors, local } = partLocale({ atteint, proj });
    const echelle = local >= LOCAL_MIN ? 100 / local : null;
    const mesure = mesureDe({ atteint, proj });
    const nbHors = mesure.instant ? periodesHorsAvant(debutSegment, mesure.instant).length : 0;
    const bornes = nbHors && local >= LOCAL_MIN ? fourchette(mesure.pondere, local, nbHors) : null;
    const plafondBase = echelle != null ? r2(mesure.pondere * echelle) : null;
    const tropLarge = bornes != null && plafondBase != null
      && (bornes.max == null || bornes.max - bornes.min > LARGEUR_MAX * plafondBase);
    // Limite atteinte : ce qui suit (début de promotion, dépense) ne change plus le plafond mesuré
    const fige = !!atteint || plein;
    const promo = promoFenetre(promotions, Date.parse(debutSegment), fige ? Date.parse(mesure.instant) : segment.fin);
    const enReel = base => promo.promo && base != null ? plafondReel(base, fige ? mesure : segment, promo) : base;
    const plafondCentral = enReel(plafondBase);
    const plafond = tropLarge ? null : plafondCentral;
    // Colonne « Hors PC » : les points repérés période par période, au dixième comme la note « dont N pts » de la page
    // (un arrondi à l'entier afficherait « ≈ 0 pts » pour 0,4 pt). Un usage hors PC simultané à Claude Code reste
    // invisible : il se fond dans le prix du point de la pente.
    const horsEstime = hors > 0 ? hors : null;
    // Projection contredite : le segment a consommé plus que le 100 % projeté sans l'atteindre → pas de plafond,
    // seulement « au moins le consommé ». Comparé au plafond central même s'il n'est pas affiché : un dépassement reste
    // un dépassement.
    const contredit = !fige && plafondBase != null && segment.pondere > plafondBase;
    // Jetons de sortie ramenés à 100 %, avec les mêmes refus que le plafond
    const sortieA100 = () => {
      if (contredit || tropLarge || echelle == null) return null;
      // En promotion, les jetons suivent les dollars réels (même mélange de modèles supposé jusqu'à 100 %)
      const facteur = promo.promo && mesure.cout > 0 ? plafondCentral / mesure.cout : echelle;
      if (atteint) return Math.round(atteint.jetonsSortie * facteur);
      return Math.round(proj.sortieProjetee * proj.pct / 100 * facteur);
    };
    return {
      semaine: debut,
      ...VIDE_HEBDO,
      forfait: forfaitDe(forfaits, debut) || null,
      etat: etatHebdo({ atteint, plein, contredit, enCours, proj, plafond }),
      pct: atteint || plein || !proj ? null : proj.pct,
      enCours,
      projete100: !!proj && plafond != null,
      // Fourchette seulement avec des points hors de ce PC : la page la montre dans la note « dont N pts »
      ...(bornes && horsEstime != null
        ? {
          fourchetteMin: enReel(bornes.min), fourchetteMax: enReel(bornes.max), fourchetteIncertaine: tropLarge,
        } : {}),
      pctFin: horsEstime == null ? null : mesure.pct,
      horsEstime,
      plafond: contredit ? null : plafond,
      promo: promo.promo,
      multiplicateur: promo.multiplicateur,
      plafondBase: promo.promo && plafond != null && !contredit ? plafondBase : null,
      sortie: sortieA100(),
      consomme: r2(totalSemaine.cout),
      consommeSortie: totalSemaine.sortie, // jetons de sortie de la semaine, pour la vue « jetons » de la page
      ...colonnesCredits(totalSemaine),
    };
  };

  // Semaine de changement de forfait : indicatifDe → indicatifA (forfait de la semaine d'avant, « inconnu » si aucun).
  // Ni comparée aux autres semaines ni contrôlée côté plafond (controles.mjs et la page le savent).
  const changementsSemaines = new Set(forfaits.filter(f => f.changement).map(f => f.semaine));
  const indicatif = (debut, ligne) => {
    if (!changementsSemaines.has(debut)) return ligne;
    const avant = forfaitDe(forfaits, jourUTC(midi(debut) - SEMAINE_MS)) || 'inconnu';
    return { ...ligne, indicatifDe: avant, indicatifA: forfaitDe(forfaits, debut) };
  };

  // Partie d'une semaine coupée par des resets : la même ligne, pour ce seul compteur. Il a son consommé, son plafond
  // et son état, et il est fini dès le reset suivant, même si la semaine continue.
  const partieHebdo = (debut, segments, segment) => {
    const etat = etatSegment(segment.debutSegment);
    const partie = ligneHebdo(debut, segment, etat, segment, segment.fin > maintenant);
    if (partie.plafond == null) Object.assign(partie, borneBasse(segments, segment, promotions));
    return indicatif(debut, { ...partie, debutPartie: segment.debutSegment.slice(0, 16) });
  };

  // Prix d'un point, en coût pondéré (hors promotion) : pentes récentes du même forfait. Aucune : plafond du segment
  // retenu ÷ 100, s'il est mesuré ; il vaut 0 $ quand tout a été pris hors de ce PC, et ne dit alors rien du prix.
  // Semaine à reset déclaré sans heure : une pente peut l'enjamber, elle ne compte pas.
  const prixPoint = ligne => {
    // « Pro » et « pro » : même forfait, comme dans lireForfaits
    const nomForfait = semaine => forfaitDe(forfaits, semaine).toLowerCase();
    const forfait = nomForfait(ligne.semaine);
    const comparables = prixPentes.filter(p => (
      !changementsSemaines.has(p.semaine) && !resets[p.semaine] && nomForfait(p.semaine) === forfait
    ));
    const plafond = ligne.plafondBase ?? ligne.plafond;
    return medianePonderee(comparables.slice(-PENTES_PRIX)) ?? (plafond > 0 ? plafond / 100 : null);
  };

  // Semaine en cours : où en est le compteur, reparti de 0 au dernier reset déclaré ou au début de la semaine. Le %
  // part du dernier relevé de ce segment (0 % s'il n'y en a pas) et avance avec le coût local depuis. Ce relevé
  // contient déjà l'usage fait ailleurs, repéré ou non, et une promotion, déclarée ou non. Diviser le coût par un
  // plafond estimé décalerait toute la jauge si ce plafond est faux, ou date d'avant. plafondDepuis : déjà dépensé +
  // points restants, au tarif de fin de fenêtre. Sans prix du point, ou si la semaine mêle deux forfaits : le %
  // relevé seul, qui n'avance pas, et aucun plafond.
  const compteurEnCours = (ligne, dernier) => {
    if (!ligne.enCours) return {};
    const etat = etatSegment(dernier.debutSegment), mesure = mesureDe(etat), { hors, local } = partLocale(etat);
    const plein = mesure.pct >= 100;
    // Prix d'un point mesuré depuis le début du compteur : il suit une promotion même non déclarée. Trop tôt, ou trop
    // de points pris hors de ce PC pour s'y fier : celui des pentes.
    const mesurable = local >= LOCAL_MIN && local >= 2 * hors && mesure.pondere > 0;
    let point = null;
    if (!changementsSemaines.has(ligne.semaine)) point = mesurable ? mesure.pondere / local : prixPoint(ligne);
    // Sous 10 %, le dernier relevé n'est pas dans les projections : seulement ici
    const bas = donnees.compteurHebdo;
    const suitBas = !plein && bas?.debutSegment === dernier.debutSegment
      && (mesure.instant === null || Date.parse(bas.releve) > Date.parse(mesure.instant));
    const releve = suitBas ? { pct: bas.pct, pondere: ponderer(bas, bas.coutAuReleve) } : mesure;
    const horsDepuis = hors > 0 && !suitBas ? hors : null;
    if (!plein && point == null) return suitBas || mesure.instant ? { pctDepuis: r1(releve.pct), horsDepuis } : {};
    const coutDepuis = Math.max(0, dernier.pondere - releve.pondere);
    const estime = plein ? 100 : Math.min(PCT_ESTIME_MAX, releve.pct + coutDepuis / point);
    const reste = plein ? 0 : (100 - estime) * point;
    const promo = promoFenetre(promotions, dernier.debut, dernier.fin);
    const plafondDepuis = plafondReel(dernier.pondere + reste, dernier, promo);
    return {
      pctDepuis: r1(estime), horsDepuis, plafondDepuis,
      // Même mélange de modèles supposé jusqu'à 100 %
      plafondDepuisSortie: dernier.cout > 0 ? Math.round(dernier.sortie * plafondDepuis / dernier.cout) : null,
    };
  };

  // Comparatif hebdo, une ligne par semaine : plafond atteint, projeté depuis un relevé, ou seulement borne basse
  const plafondSemaine = (debut, totalSemaine) => {
    // Reset déclaré pour toute la semaine (ancienne forme) : le compteur repart de zéro sans que la fin bouge, coût ÷ %
    // n'a plus de sens → pas de plafond, ni de borne basse (sans l'heure du reset, le consommé ne se découpe pas)
    const reset = resets[debut];
    if (reset) {
      return indicatif(debut, {
        semaine: debut, ...VIDE_HEBDO, forfait: forfaitDe(forfaits, debut) || null,
        etat: 'reset', resetNote: String(reset), pctFin: null, horsEstime: null,
        plafond: null, sortie: null, consomme: r2(totalSemaine.cout), consommeSortie: totalSemaine.sortie,
        ...colonnesCredits(totalSemaine),
      });
    }
    // Semaine coupée par des resets précis : une ligne quand même, sur le segment retenu (coupeePremier, coupeeDepuis)
    const coupees = segmentsDe(debut);
    const coutForfait = totalSemaine.cout - (totalSemaine.coutCredits ?? 0);
    const segments = coupees.length
      ? coupees.map(s => ({
        debutSegment: s.debut, debut: Date.parse(s.debut), fin: Date.parse(s.fin),
        cout: s.cout, pondere: ponderer(s, s.cout), sortie: s.sortie,
      }))
      : [{
        debutSegment: iso(instantDebut(debut)), debut: instantDebut(debut), fin: instantDebut(debut) + SEMAINE_MS,
        cout: coutForfait, pondere: ponderer(totalSemaine, coutForfait),
        sortie: totalSemaine.sortie - (totalSemaine.sortieCredits ?? 0),
      }];
    // Segment retenu : plus grand % local ; à égalité, le plus récent. Sans relevé ni limite : le dernier, sans plafond
    let choisi = null;
    for (const segment of segments) {
      const etat = etatSegment(segment.debutSegment);
      const loc = localDe(etat);
      if (loc != null && (!choisi || loc >= choisi.loc)) choisi = { ...segment, etat, loc };
    }
    choisi ??= { ...segments.at(-1), etat: {} };
    const enCours = instantDebut(debut) + SEMAINE_MS > maintenant;
    const ligne = ligneHebdo(debut, choisi, choisi.etat, totalSemaine, enCours);
    if (coupees.length) {
      ligne.parties = segments.map(s => partieHebdo(debut, segments, s));
      Object.assign(ligne, coupeeDe(debut, choisi.debutSegment));
      const { debutSegment, cout, sortie } = segments.at(-1);
      if (ligne.enCours) {
        Object.assign(ligne, {
          depuisReset: debutSegment.slice(0, 16), consommeDepuis: r2(cout), sortieDepuis: sortie,
        });
      }
    }
    Object.assign(ligne, compteurEnCours(ligne, segments.at(-1)));
    if (ligne.plafond == null) Object.assign(ligne, borneBasse(segments, choisi, promotions));
    return indicatif(debut, ligne);
  };

  // Pente : coût consommé entre deux relevés hebdo du même segment ÷ écart de % local. Elle part du premier relevé :
  // ce qui a été pris hors PC avant lui ne la change pas (pctLocal de tout le segment décalé d'autant, l'écart reste).
  // Une période hors PC coupe la pente : on repart du relevé qui suit.
  const pentes = [];
  const prixPentes = [];
  for (const releves of Object.values(parSegment)) {
    let avant = releves[0];
    let silence = false;
    for (const apres of releves.slice(1)) {
      if (apres.apresCoupure) {
        avant = apres;
        silence = false;
        continue;
      }
      silence ||= !!apres.apresSilence;
      const ecart = apres.pctLocal - avant.pctLocal;
      if (ecart < ECART_MIN) continue;
      const promo = promoFenetre(promotions, Date.parse(avant.releve), Date.parse(apres.releve));
      const cout = apres.pondere - avant.pondere;
      // Hausse sans coût local : elle ne dit rien du prix d'un point
      if (cout > 0) {
        prixPentes.push({
          semaine: jourUTC(Date.parse(apres.debutFenetre)), fin: apres.releve, cout, point: cout / ecart,
        });
      }
      pentes.push({
        debut: isoMinuteUTC(avant.releve),
        fin: isoMinuteUTC(apres.releve),
        ecart: r1(ecart),
        heures: r2((Date.parse(apres.releve) - Date.parse(avant.releve)) / HEURE_MS),
        plafond: Math.round((apres.coutAuReleve - avant.coutAuReleve) / ecart * 100),
        silence,
        promo: promo.promo,
        multiplicateur: promo.multiplicateur,
        plafondBase: promo.promo ? Math.round(cout / ecart * 100) : null,
      });
      avant = apres;
      silence = false;
    }
  }
  pentes.sort((a, b) => comparerDates(dateUTC(a.debut), dateUTC(b.debut)));
  prixPentes.sort((a, b) => comparerDates(a.fin, b.fin));

  return { plafondSemaine, pentes };
}

// Plafond hebdo Fable par fenêtre observée (vide si la source ne remonte aucun relevé ni blocage Fable).
// Le seuil HORS (calibré sur un plafond tous modèles ~240 $) ne s'applique pas ici : un plafond Fable plus bas ferait
// passer l'usage local de Fable pour du hors PC. Chaque fenêtre suit son segment de plus grand % (à égalité, le
// dernier), découpé par les resets déclarés de type « fable » ou « all » ; parties : un compteur par segment.
export function analyserFable(donnees, { maintenant, fuseau = 'Europe/Paris' }) {
  const plafonds = (donnees.plafonds ?? []).filter(p => p.type === 'fable');
  const projections = (donnees.projections ?? []).filter(p => p.type === 'fable');
  const segmentsTous = donnees.segmentsFable ?? [];
  const promotions = donnees.promotions ?? [];
  const debuts = [...new Set([
    ...segmentsTous.map(s => s.debutFenetre),
    ...plafonds.map(p => p.debutFenetre),
    ...projections.map(p => p.debutFenetre),
  ])].sort(comparerDates);
  if (!debuts.length) return [];

  const etatSegment = debutSegment => ({
    atteint: plafonds.find(p => p.debutSegment === debutSegment),
    proj: projections.filter(p => p.debutSegment === debutSegment)
      .sort((a, b) => comparerDates(a.releve, b.releve)).at(-1),
  });
  const pctSegment = ({ atteint, proj }) => {
    if (atteint) return 100;
    return proj ? proj.pct : null;
  };

  const pourBorne = seg => ({
    debut: Date.parse(seg.debut), fin: Date.parse(seg.fin),
    cout: seg.cout, pondere: ponderer(seg, seg.cout), sortie: seg.sortie,
  });

  // Un compteur : le consommé, le plafond et l'état d'un seul segment ; segments : tous ceux de la fenêtre
  const compteurFable = (seg, segments, enCours) => {
    const { atteint, proj } = etatSegment(seg.debut);
    const plein = !atteint && proj?.pct >= 100;
    let plafondCentral = null;
    let sortieCentrale = null;
    if (atteint) {
      plafondCentral = atteint.cout;
      sortieCentrale = atteint.jetonsSortie;
    } else if (proj) {
      plafondCentral = proj.plafondProjete;
      sortieCentrale = proj.sortieProjetee;
    }
    // Rien de dépensé sur ce PC à cet instant : tout le % vient d'ailleurs, et 0 $ ne dit rien du plafond
    if (plafondCentral === 0) plafondCentral = sortieCentrale = null;
    // Plafond de base jugé en coût pondéré, puis ramené en dollars réels : comme la semaine tous modèles
    const fige = atteint?.atteinte ?? (plein ? proj.releve : null);
    const promo = promoFenetre(promotions, Date.parse(seg.debut), Date.parse(fige ?? seg.fin), true);
    const segment = { cout: seg.cout, pondere: ponderer(seg, seg.cout) };
    let plafondBase = plafondCentral;
    if (promo.promo && plafondCentral != null) {
      const mesure = atteint
        ? { cout: atteint.cout, pondere: ponderer(atteint, atteint.cout) }
        : { cout: proj.coutAuReleve, pondere: ponderer(proj, proj.coutAuReleve) };
      plafondBase = atteint ? mesure.pondere : r2(mesure.pondere * 100 / proj.pct);
      const reel = plafondReel(plafondBase, fige ? mesure : segment, promo);
      if (plafondCentral > 0) sortieCentrale = Math.round(sortieCentrale * reel / plafondCentral);
      plafondCentral = reel;
    }
    const contredit = !atteint && !plein && plafondBase != null && segment.pondere > plafondBase;
    const plafond = contredit ? null : plafondCentral;
    return {
      etat: etatHebdo({ atteint, plein, contredit, enCours, proj, plafond: plafondCentral }),
      pct: atteint || plein || !proj ? null : proj.pct,
      enCours,
      projete100: !!proj && !contredit && plafondCentral != null,
      plafond,
      sortie: contredit ? null : sortieCentrale,
      promo: promo.promo,
      multiplicateur: promo.multiplicateur,
      consomme: r2(seg.cout),
      consommeSortie: seg.sortie,
      ...(plafond == null
        ? borneBasse(segments.filter(s => s !== seg).map(pourBorne), pourBorne(seg), promotions, true)
        : { borneBasse: null, borneBasseSortie: null }),
    };
  };

  return debuts.map(debutIso => {
    let segments = segmentsCommences(segmentsTous.filter(s => s.debutFenetre === debutIso), maintenant);
    if (!segments.length) {
      const etat = etatSegment(debutIso);
      const coutRepli = etat.atteint ? etat.atteint.cout : (etat.proj?.coutAuReleve ?? 0);
      let sortieRepli = 0;
      if (etat.atteint) sortieRepli = etat.atteint.jetonsSortie;
      else if (etat.proj) sortieRepli = Math.round(etat.proj.sortieProjetee * etat.proj.pct / 100);
      segments = [{
        debutFenetre: debutIso, debut: debutIso, fin: iso(Date.parse(debutIso) + SEMAINE_MS),
        cout: r2(coutRepli), sortie: sortieRepli,
        coutPondere: ponderer(etat.atteint ?? etat.proj ?? {}, r2(coutRepli)),
      }];
    }

    let choisi = null;
    for (const seg of segments) {
      const niveau = pctSegment(etatSegment(seg.debut));
      if (niveau != null && (!choisi || niveau >= choisi.niveau)) choisi = { seg, niveau };
    }
    const retenu = choisi?.seg ?? segments.at(-1), coupee = segments.length > 1;
    const fenetre = {
      // Jour calendaire de l'ouverture dans le fuseau configuré, comme le reste de la page : une fenêtre Fable peut
      // s'ouvrir tard le soir UTC, et la date UTC afficherait alors un autre jour. debutFenetre reste en UTC.
      semaine: jourParis(Date.parse(debutIso), fuseau),
      debutFenetre: debutIso.slice(0, 16),
    };
    return {
      ...fenetre,
      ...compteurFable(retenu, segments, Date.parse(debutIso) + SEMAINE_MS > maintenant),
      coupeePremier: coupee ? segments[1].debut.slice(0, 16) : null,
      coupeeDepuis: coupee ? retenu.debut.slice(0, 16) : null,
      // Toute la fenêtre, alors que le plafond et l'état sont ceux du segment retenu
      consomme: r2(segments.reduce((s, seg) => s + seg.cout, 0)),
      consommeSortie: segments.reduce((s, seg) => s + seg.sortie, 0),
      parties: coupee ? segments.map(seg => ({
        ...fenetre, ...compteurFable(seg, segments, Date.parse(seg.fin) > maintenant),
        debutPartie: seg.debut.slice(0, 16),
      })) : [],
    };
  });
}
