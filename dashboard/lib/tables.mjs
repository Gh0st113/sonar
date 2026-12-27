// Tables du tableau de bord (une par jeu de données de la page) à partir de donnees.json : des codes et des nombres,
// jamais de phrase (la page les fabrique, page/libelles.js). Pur : aucun accès disque ; `maintenant` en paramètre.
import { fabriquer } from './semaine.mjs';
import { analyserHebdo, analyserFable } from './hebdo.mjs';
import { jetons, CAUSES, FILS, TRANCHES } from './agregats.mjs';
import { plafondReel, promoFenetre } from './promotions.mjs';
import { HEURE_MS, JOUR_MS, SEMAINE_MS, iso, jourParis, jourUTC, midi } from './temps.mjs';

const r2 = n => Math.round(n * 100) / 100;
// Au millionième dans les tables par modèle : la page y divise des coûts de moins d'un centime par réponse
const r6 = n => Math.round(n * 1e6) / 1e6;
function comparer(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

// Série du graphe de chaque modèle connu. Un modèle absent d'ici (ex. « Opus 4.6 ») a sa propre série, de clé
// automatique « m_opus_4-6 », que la page affiche « Opus 4.6 » : rien à changer dans la page. Fable et Mythos n'y sont
// pas : une série par version (choix de l'utilisateur, 18/11).
export const GROUPES = {
  'Opus 5.6': 'opus56', 'Opus 5.5': 'opus55', 'Opus 4.8': 'opus48',
  'Sonnet 5.6': 'sonnet', 'Sonnet 5.5': 'sonnet', 'Sonnet 5': 'sonnet',
  'Haiku 5.5': 'haiku', 'Haiku 4.5': 'haiku',
};
export const cleAuto = modele => 'm_' + modele.toLowerCase()
  .replace(/(\d)\.(\d)/g, '$1-$2')
  .replace(/[^a-z0-9-]+/g, '_')
  .replace(/^_|_$/g, '');
const SEMAINE_VIDE = { cout: 0, appels: 0, entree: 0, ecritureCache: 0, lectureCache: 0, sortie: 0, modeles: {} };

// donnees.json d'une ancienne version d'agreger.mjs : un des champs ajoutés depuis est absent
export const formatAncien = donnees => !donnees.jourProjet || !donnees.jourModeleTotal || !donnees.jourTailles
  || Object.values(donnees.jourProjet).some(jour => Object.values(jour).some(v => v.appelsSansTarif === undefined))
  || donnees.sessions.some(s => !s.jour || !s.jourFin)
  || !donnees.segmentsHebdo || !donnees.resetsDeclares || !donnees.jourReconstructions
  || !donnees.details || !donnees.heures
  || [...donnees.projections, ...donnees.plafonds].some(p => !p.debutSegment);

// Réglages : cycle (remiseAZero), resets / resetsPrecis (clé resets, deux formes), forfaits, trous,
// objectifContexte (clé contextGoal, défaut { partMax: 0.5 }) (config.mjs).
// Rend les tables, les clés de série (mêmes colonnes dans chaque ligne) et les modèles hors de GROUPES.
export function construireTables(donnees, {
  cycle, resets, resetsPrecis, forfaits, trous, maintenant,
  objectifContexte = { partMax: 0.5 }, fuseau = 'Europe/Paris',
}) {
  const { debutSemaine, instantDebut } = fabriquer(cycle);
  const inconnus = new Set();
  const groupeDe = modele => {
    const groupe = GROUPES[modele];
    if (groupe) return groupe;
    inconnus.add(modele);
    return cleAuto(modele);
  };
  // Toutes les clés de série, connues et automatiques : un modèle absent d'une ligne y vaut 0
  const series = [...new Set([...Object.values(GROUPES), ...Object.keys(donnees.parModele ?? {}).map(groupeDe)])];
  // Modèles sans tarif : compatible avec la sortie directe d'agreger() et avec un donnees.json relu sur disque
  const ensembleSansTarif = new Set(
    Array.isArray(donnees.sansTarif)
      ? donnees.sansTarif
      : Object.keys(donnees.parModele ?? {}).filter(m => donnees.tarifs && !donnees.tarifs[m]),
  );
  // { modèle: valeur } → { préfixe + série: somme arrondie }, avec toutes les colonnes de series
  const parGroupe = (parModele, prefixe = '', arrondi = r2) => {
    const somme = Object.fromEntries(series.map(k => [k, 0]));
    for (const [modele, valeur] of Object.entries(parModele)) {
      const groupe = groupeDe(modele);
      somme[groupe] = (somme[groupe] ?? 0) + valeur;
    }
    return Object.fromEntries(Object.entries(somme).map(([k, v]) => [prefixe + k, arrondi(v)]));
  };

  // Raison du trou déclaré (clé trous) qui contient ce jour, '' sinon
  const trou = jour => trous.find(([debut, fin]) => jour >= debut && jour <= fin)?.[2] ?? '';
  // Jours calendaires (fuseau configuré) d'une semaine du forfait, d'une remise à zéro à la suivante (inclus)
  const joursParis = debut => {
    const premier = midi(jourParis(instantDebut(debut), fuseau));
    const dernier = midi(jourParis(instantDebut(debut) + SEMAINE_MS, fuseau));
    const nombre = Math.round((dernier - premier) / JOUR_MS) + 1;
    return Array.from({ length: nombre }, (_, i) => jourUTC(premier + i * JOUR_MS));
  };
  // Tous les jours du premier au dernier, même sans appel : sinon le graphe les fait disparaître. Les trous déclarés
  // comptent dans les bornes : un trou au début ou à la fin doit apparaître aussi.
  const joursContinus = () => {
    const bornes = [...Object.keys(donnees.parJour), ...trous.flatMap(([debut, fin]) => [debut, fin])].sort();
    if (!bornes.length) return [];
    const out = [];
    for (let t = midi(bornes[0]); t <= midi(bornes.at(-1)); t += JOUR_MS) {
      const jour = jourUTC(t);
      const compte = donnees.parJour[jour];
      out.push(compte
        ? { jour, cout: r2(compte.cout), appels: compte.appels, jetons: jetons(compte), manque: trou(jour) }
        : { jour, cout: 0, appels: 0, jetons: 0, manque: trou(jour) });
    }
    return out;
  };
  // Toutes les semaines de la première à celle en cours, même sans réponse encore (juste après la remise à zéro) :
  // une semaine sans réponse vaut 0 au lieu de disparaître
  const semainesContinues = () => {
    const cles = Object.keys(donnees.parSemaine).sort();
    if (!cles.length) return [];
    const fin = Math.max(midi(cles.at(-1)), midi(debutSemaine(maintenant)));
    const out = [];
    for (let t = midi(cles[0]); t <= fin; t += SEMAINE_MS) {
      const debut = jourUTC(t);
      out.push([debut, donnees.parSemaine[debut] ?? SEMAINE_VIDE]);
    }
    return out;
  };

  const jours = joursContinus();
  // Tous les mois calendaires de Paris du premier au dernier jour continu, même sans appel : une ligne à 0 évite de
  // sauter un mois creux sur l'axe temporel. Sommes non arrondies depuis parJour et jourModeleTotal, comme semaines.
  const moisContinus = () => {
    if (!jours.length) return [];
    const [anDebut, mDebut] = jours[0].jour.slice(0, 7).split('-').map(Number);
    const [anFin, mFin] = jours.at(-1).jour.slice(0, 7).split('-').map(Number);
    const parMois = new Map();
    let an = anDebut, m = mDebut;
    while (an < anFin || (an === anFin && m <= mFin)) {
      const cle = `${an}-${String(m).padStart(2, '0')}`;
      parMois.set(cle, { cout: 0, appels: 0, jetons: 0, modeles: {}, jetonsModeles: {}, manque: '' });
      if (m === 12) { an++; m = 1; } else m++;
    }
    for (const [jour, compte] of Object.entries(donnees.parJour)) {
      const cible = parMois.get(jour.slice(0, 7));
      if (!cible) continue;
      cible.cout += compte.cout;
      cible.appels += compte.appels;
      cible.jetons += jetons(compte);
    }
    for (const [jour, modelesJour] of Object.entries(donnees.jourModeleTotal)) {
      const cible = parMois.get(jour.slice(0, 7));
      if (!cible) continue;
      for (const [modele, v] of Object.entries(modelesJour)) {
        cible.modeles[modele] = (cible.modeles[modele] ?? 0) + v.cout;
        cible.jetonsModeles[modele] = (cible.jetonsModeles[modele] ?? 0) + jetons(v);
      }
    }
    for (const j of jours) {
      if (!j.manque) continue;
      const cible = parMois.get(j.jour.slice(0, 7));
      if (cible && !cible.manque) cible.manque = j.manque;
    }
    return [...parMois.entries()].map(([mois, v]) => ({
      mois, cout: r2(v.cout), appels: v.appels, jetons: v.jetons,
      ...parGroupe(v.modeles), ...parGroupe(v.jetonsModeles, 'j', Math.round), manque: v.manque,
    }));
  };
  const semaines = semainesContinues();
  // Promotions de donnees.json et non de la config : celles qui ont servi à pondérer les coûts (exporter.mjs refuse un
  // écart entre les deux)
  const promotions = donnees.promotions ?? [];
  const atteinte5h = p => {
    const { promo, multiplicateur } = promoFenetre(promotions, Date.parse(p.debutSegment), Date.parse(p.atteinte));
    return {
      moment: p.atteinte.slice(0, 16), etat: 'atteint', pct: null, plafond: p.cout, sortie: p.jetonsSortie,
      promo, multiplicateur,
    };
  };
  const projection5h = p => {
    // Relevé à 100 % : fenêtre arrêtée là, comme pour une limite atteinte (une promotion qui suit n'y change rien)
    const fin = p.pct >= 100 ? Date.parse(p.releve) : Date.parse(p.debutFenetre) + 5 * HEURE_MS;
    const fenetre = promoFenetre(promotions, Date.parse(p.debutSegment), fin);
    const mesure = { cout: p.coutAuReleve, pondere: p.coutPondere ?? p.coutAuReleve };
    const plafond = fenetre.promo ? plafondReel(mesure.pondere * 100 / p.pct, mesure, fenetre) : p.plafondProjete;
    // Les jetons suivent les dollars : même mélange de modèles supposé jusqu'à 100 %
    const facteur = fenetre.promo && p.plafondProjete > 0 ? plafond / p.plafondProjete : 1;
    return {
      moment: p.releve.slice(0, 16), etat: 'projete', pct: p.pct, plafond,
      sortie: Math.round(p.sortieProjetee * facteur), promo: fenetre.promo, multiplicateur: fenetre.multiplicateur,
    };
  };
  const compteursDe = v => ({
    cout: r6(v.cout), appels: v.appels, jetons: jetons(v),
    entree: v.entree, ecritureCache: v.ecritureCache, lectureCache: v.lectureCache, sortie: v.sortie,
    sansTarif: ensembleSansTarif.has(v.modele),
  });
  const { plafondSemaine, pentes } = analyserHebdo(donnees, { resets, forfaits, instantDebut, maintenant });
  // Coût par groupe = somme des coûts calculés appel par appel (agreger.mjs) ; colonnes j… = jetons, jamais un coût.
  // Les tables par jour (heure de Paris) laissent la page additionner sur la période choisie (7 j, 30 j, 90 j, …).
  const tables = {
    semaines: semaines.map(([debut, v]) => ({
      debut, cout: r2(v.cout), appels: v.appels, jetons: jetons(v), ...parGroupe(v.modeles),
      ...parGroupe(v.jetonsModeles ?? {}, 'j', Math.round),
      // Semaine touchée par un trou : un jour de Paris de la fenêtre (d'une remise à zéro à la suivante) dans trous
      manque: joursParis(debut).map(trou).find(Boolean) ?? '',
    })),
    mois: moisContinus(),
    jours,
    projets: Object.entries(donnees.jourProjet).sort().flatMap(([jour, parDossier]) => Object.entries(parDossier)
      .map(([projet, v]) => ({
        jour, projet, cout: r2(v.cout), appels: v.appels, jetons: jetons(v), appelsSansTarif: v.appelsSansTarif,
      }))),
    // Une ligne par jour et par type (issue #15) : la carte « Où partent les jetons » suit la période choisie
    types: Object.entries(donnees.parJour).sort().flatMap(([jour, v]) => [
      ['cacheRead', v.lectureCache, v.coutLecture],
      ['cacheWrite', v.ecritureCache, v.coutEcriture],
      ['output', v.sortie, v.coutSortie],
      ['input', v.entree, v.coutEntree],
    ].map(([type, nbJetons, cout]) => ({ jour, type, jetons: nbJetons, cout: r2(cout) }))),
    modeles: Object.entries(donnees.jourModeleTotal).sort().flatMap(([jour, parModele]) => Object.entries(parModele)
      .map(([modele, v]) => ({
        jour, modele, cout: r2(v.cout), appels: v.appels, jetons: jetons(v),
        sansTarif: ensembleSansTarif.has(modele),
      }))),
    // Tout ce que la page filtre par modèle (#152) : jours, semaines et mois, types de jetons, tailles de contexte
    details: donnees.details.map(v => ({
      jour: v.jour, semaine: v.semaine, modele: v.modele, ...compteursDe(v),
      coutEntree: r6(v.coutEntree), coutEcriture: r6(v.coutEcriture),
      coutLecture: r6(v.coutLecture), coutSortie: r6(v.coutSortie),
      ...Object.fromEntries(TRANCHES.map((tranche, i) => [tranche, v.tailles[i]])),
    })),
    // Heure d'horloge (0 à 23) dans le fuseau des jours
    heures: donnees.heures.map(v => ({ jour: v.jour, heure: v.heure, modele: v.modele, ...compteursDe(v) })),
    contexte: Object.entries(donnees.jourTailles).sort()
      .flatMap(([jour, t]) => TRANCHES.map((tranche, i) => ({ jour, tranche, appels: t[i] }))),
    plafondsHebdo: semaines.map(([debut, v]) => plafondSemaine(debut, v)),
    plafondsFable: analyserFable(donnees, { maintenant, fuseau }),
    plafonds5h: [
      ...donnees.plafonds.filter(p => p.type === '5h').map(atteinte5h),
      // Relevés à 50 % et plus seulement : en dessous, la projection coût ÷ % est trop bruitée
      ...donnees.projections.filter(p => p.type === '5h' && p.pct >= 50).map(projection5h),
    ].sort((a, b) => a.moment < b.moment ? -1 : 1),
    pentes,
    // Toutes les sessions : la page filtre par période (jour de début, heure de Paris) puis garde les 30 plus chères
    sessions: [...donnees.sessions].sort((a, b) => b.cout - a.cout).map(s => {
      // Modèle principal : celui qui a donné le plus de réponses
      const modele = Object.entries(s.modeles).sort((a, b) => b[1] - a[1])[0][0];
      // Les autres modèles comptent aussi : une seule réponse sans tarif rend le coût partiel
      const appelsSansTarif = Object.entries(s.modeles)
        .reduce((n, [nom, appels]) => n + (ensembleSansTarif.has(nom) ? appels : 0), 0);
      return {
        session: s.id, projet: s.projet, jour: s.jour, jourFin: s.jourFin,
        debut: s.debut.slice(0, 16).replace('T', ' '), appels: s.appels, sousAgents: s.sousAgents ?? 0,
        ctxMax: s.ctxMax, cout: r2(s.cout), jetons: jetons(s),
        entree: s.entree, ecritureCache: s.ecritureCache, lectureCache: s.lectureCache, sortie: s.sortie,
        modele, sansTarif: ensembleSansTarif.has(modele), appelsSansTarif,
      };
    }),
    // Une seule ligne, valable pour tout le tableau : jour et heure UTC de la remise à zéro (fuseau: 'UTC'),
    // fuseau calendaire (timeZone), objectif de contexte (part maximale des appels au-delà de 150k, #16) et heure où
    // les journaux ont été lus (genereLe, ISO), pour que la page dise l'âge des données
    reglages: [{
      jour: cycle.jour, jourNum: cycle.jourNum, heureUTC: cycle.heureUTC, fuseau: 'UTC',
      timeZone: fuseau, partMaxContexte: objectifContexte.partMax, genereLe: donnees.genereLe ?? null,
    }],
    // Resets déclarés, des deux formes. Ancienne forme : quand vide. Nouvelle : « AAAA-MM-JJTHH:MM » UTC sans Z, comme
    // les autres tables.
    resets: [
      ...Object.entries(resets).map(([semaine, note]) => ({ quand: '', type: 'hebdo', note: String(note), semaine })),
      ...resetsPrecis.map(p => ({ quand: iso(p.quand).slice(0, 16), type: p.type, note: p.note, semaine: p.semaine })),
    ].sort((a, b) => comparer(a.semaine, b.semaine) || comparer(a.quand, b.quand)),
    // Reconstructions du cache (agregats.mjs) par jour de Paris et par fil (principal, sousAgent) : une ligne « total »
    // (toute l'écriture cache de ce fil ce jour-là, le dénominateur de la part), puis une par cause présente
    reconstructions: Object.entries(donnees.jourReconstructions).sort().flatMap(([jour, parFil]) => FILS
      .filter(fil => parFil[fil]).flatMap(fil => ['total', ...CAUSES]
        .filter(cause => cause === 'total' || parFil[fil][cause].nombre)
        .map(cause => ({ jour, fil, cause, nombre: parFil[fil][cause].nombre, jetons: parFil[fil][cause].jetons,
          cout: r2(parFil[fil][cause].cout) })))),
    // Promotions déclarées, instants UTC sans Z comme les autres tables ; sans clé promotions : liste vide
    promotions: promotions.map(p => ({
      debut: iso(p.debut).slice(0, 16), fin: iso(p.fin).slice(0, 16),
      multiplicateur: p.multiplicateur, fable: p.fable, note: p.note,
    })),
    // Forfaits déclarés, triés par date ; sans clé forfaits : liste vide
    forfaits: forfaits.map(f => ({ date: f.date, semaine: f.semaine, forfait: f.forfait, changement: f.changement })),
  };
  return { tables, series, inconnus: [...inconnus] };
}
