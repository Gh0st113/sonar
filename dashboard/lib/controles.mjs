// Contrôles de cohérence des tables exportées (13/11) : appelés en fin d'exporter.mjs, testés par controles.test.mjs.
// But : donner à la session Haiku de mise à jour un signal net (« CONTRÔLES : OK » ou une liste précise) au lieu de lui
// laisser juger des chiffres, et rendre une session de correction courte (l'anomalie arrive déjà décrite).
// Deux niveaux :
//   anomalie   = incohérence certaine (un calcul ou une donnée est faux) → à corriger dans agreger/exporter ;
//   aVerifier  = valeur peu plausible ou relevés manquants → peut être vraie, à regarder avant de s'y fier.
// Fonction pure : aucune écriture, aucun accès disque ; `maintenant` en paramètre pour les tests.
import {
  COMPTEURS as COMPTEURS_ANTIGRAVITY, COUTS_TYPES, jetonsDe, SUFFIXE as SUFFIXE_ANTIGRAVITY, TAILLES,
} from './agregats-antigravity.mjs';
import { TRANCHES } from './agregats.mjs';
import { resetCoupeFable, resetCoupeHebdo } from './reglages.mjs';
import { fabriquer, CYCLE_DEFAUT } from './semaine.mjs';
import { HEURE_MS, SEMAINE_MS, iso, jourParis } from './temps.mjs';

// Champs qui ont le droit d'être null (estimation impossible, heure absente d'un ancien donnees.json) ; tout autre
// nombre doit être fini
// (plafondsHebdo / plafonds5h, lot 2a de #17 : champs d'un état qui ne s'appliquent pas à tous les états)
const NULLS_PERMIS = new Set(['genereLe',
  'plafond', 'sortie', 'pctFin', 'horsEstime', 'pct', 'fourchetteMin', 'fourchetteMax',
  'resetNote', 'coupeePremier', 'coupeeDepuis', 'indicatifDe', 'indicatifA', 'forfait',
  'promo', 'multiplicateur', 'plafondBase', 'borneBasse', 'borneBasseSortie',
  'depuisReset', 'consommeDepuis', 'sortieDepuis', 'pctDepuis', 'horsDepuis', 'plafondDepuis',
  'plafondDepuisSortie']);
// Plafond comparable d'une semaine ou d'une pente à l'autre : hors promotion (lib/promotions.mjs), sinon une promotion
// ×2 toucherait le haut de la bande de plausibilité et ferait monter la médiane du forfait
const horsPromo = r => r.plafondBase ?? r.plafond;
// États de plafondsHebdo (lib/hebdo.mjs) ; la page en fait la phrase (page/libelles.js, même liste : ETATS)
export const ETATS_HEBDO = ['atteint', 'plein', 'depasse', 'projete', 'enCours', 'pasAtteint', 'reset'];
// « Atteint » à l'écran : limite vue, ou relevé à 100 % (même prédicat que libelles.atteint dans la page)
const atteintOuPlein = r => r.etat === 'atteint' || r.etat === 'plein';
// Plausibilité d'un plafond hebdo ou d'une pente ($ pour 100 %) : entre la moitié et le double de la médiane des pentes
// sans silence ; seulement sur les 2 dernières semaines (l'historique peut avoir des cas connus et expliqués)
const BANDE = [0.5, 2];
const SONAR_MUET_H = 24; // dernier relevé hebdo plus vieux que ça alors que ce PC a consommé aujourd'hui

const somme = (rows, k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
// Somme de n valeurs arrondies au centime : marche aléatoire de pas ≤ 0,5 c (écart en √n), plus 2 c pour petits n
export const tol = n => Math.ceil(Math.sqrt(n)) * 0.005 + 0.02;
// Demi-centime : couvre les imprécisions flottantes IEEE-754 et un éventuel total.cout déjà arrondi en test
const TOL_EXACTE = 0.005;
const estObjet = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const fr = n => String(Math.round(n * 100) / 100).replace('.', ',');
const medianne = xs => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null;
};
// « AAAA-MM-JJTHH:MM » de l'export = UTC sans « Z » ; une date déjà complète est lue telle quelle
const dateUTC = s => {
  if (typeof s !== 'string') return NaN;
  return Date.parse(/T\d\d:\d\d$/.test(s) ? s + ':00Z' : s);
};
const comparerDates = (a, b) => {
  const ta = Date.parse(a), tb = Date.parse(b);
  if (Number.isNaN(ta) && Number.isNaN(tb)) return 0;
  if (Number.isNaN(ta)) return 1;
  if (Number.isNaN(tb)) return -1;
  return ta - tb;
};
// « JJ/MM HH:MM » UTC d'un instant ISO (normalisé en UTC si la chaîne porte un décalage)
const jjmm = s => {
  const ms = Date.parse(s);
  const u = Number.isFinite(ms) ? iso(ms) : s;
  return `${u.slice(8, 10)}/${u.slice(5, 7)} ${u.slice(11, 16)}`;
};
// Segment retenu d'une semaine coupée (champ coupeeDepuis, ISO UTC à la minute) : entrée de segmentsHebdo, ou null
const segmentRetenu = (d, r) =>
  (d.segmentsHebdo ?? []).find(s => s.semaine === r.semaine && s.debut.slice(0, 16) === r.coupeeDepuis) ?? null;
const segmentFableRetenu = (d, r) => (d.segmentsFable ?? [])
  .find(s => s.debutFenetre.slice(0, 16) === r.debutFenetre && s.debut.slice(0, 16) === r.coupeeDepuis) ?? null;

// Forfait d'une semaine (clé forfaits, 15/11) : libellé de la dernière entrée dont la semaine est ≤ celle-ci, « » si
// aucune (inconnu). entrees = table « forfaits » (triée par date). Utilisé par hebdo.mjs (colonne forfait de
// plafondsHebdo) et controles.mjs : la page lit directement plafondsHebdo.forfait sans dupliquer cette règle.
export const forfaitDe = (entrees, semaine) => entrees.reduce((f, e) => e.semaine <= semaine ? e.forfait : f, '');

// Tables dont les coûts sont arrondis au millionième (tables.mjs) : leur somme retombe sur le total
const AU_MILLIONIEME = new Set(['details', 'heures']);

// Coûts bruts non arrondis d'une table depuis donnees.json, ou null si absents / incomplets (repli sur tol(n))
function coutsBrutsTable(d, nom) {
  if (nom === 'jours') return estObjet(d.parJour) ? Object.values(d.parJour).map(r => r?.cout) : null;
  if (nom === 'semaines') return estObjet(d.parSemaine) ? Object.values(d.parSemaine).map(r => r?.cout) : null;
  if (nom === 'mois') {
    if (!estObjet(d.parJour)) return null;
    const parMois = new Map();
    for (const [jour, r] of Object.entries(d.parJour)) {
      if (!Number.isFinite(r?.cout)) return null;
      const m = jour.slice(0, 7);
      parMois.set(m, (parMois.get(m) ?? 0) + r.cout);
    }
    return [...parMois.values()];
  }
  if (nom === 'projets' || nom === 'modeles') {
    const src = nom === 'projets' ? d.jourProjet : d.jourModeleTotal;
    if (!estObjet(src)) return null;
    const jours = Object.values(src);
    return jours.every(estObjet) ? jours.flatMap(j => Object.values(j).map(r => r?.cout)) : null;
  }
  if (nom === 'sessions') return Array.isArray(d.sessions) ? d.sessions.map(r => r?.cout) : null;
  if (nom === 'types') {
    if (!estObjet(d.parJour)) return null;
    return Object.values(d.parJour).flatMap(r => [r?.coutLecture, r?.coutEcriture, r?.coutSortie, r?.coutEntree]);
  }
  return null;
}

// Quand les coûts bruts existent dans d, ajuste total.cout de l'écart d'arrondi signé exact des lignes sources
// afin d'éviter les faux positifs sur arrondis biaisés tout en resserrant la tolérance à 0,005 $.
function referenceCout(d, nom, totalBrut, nbLignes) {
  if (AU_MILLIONIEME.has(nom)) return { attendu: totalBrut, limite: TOL_EXACTE + nbLignes * 5e-7 };
  const couts = coutsBrutsTable(d, nom);
  if (!couts || !couts.every(Number.isFinite)) return { attendu: totalBrut, limite: tol(nbLignes) };
  const ecartArrondi = couts.reduce((s, c) => s + (Math.round(100 * c) / 100 - c), 0);
  return { attendu: totalBrut + ecartArrondi, limite: TOL_EXACTE };
}

// `debutSemaine` : même fonction que celle de l'export (exporter.mjs) ; par défaut, cycle de config par défaut
export function controler(d, tables, {
  maintenant = Date.now(), groupes = [], debutSemaine = fabriquer(CYCLE_DEFAUT).debutSemaine,
  fuseau = 'Europe/Paris',
} = {}) {
  const anomalies = [], aVerifier = [];
  const t = d.total ?? {}, total = t.cout;
  // Sans total valide, toutes les comparaisons de sommes seraient silencieuses (NaN > x vaut faux)
  if (!Number.isFinite(total))
    return { anomalies: [`total.cout de donnees.json = ${total} : contrôles des sommes impossibles`], aVerifier };
  for (const k of ['appels', 'entree', 'ecritureCache', 'lectureCache', 'sortie'])
    if (!Number.isFinite(t[k]))
      anomalies.push(`total.${k} de donnees.json = ${t[k]} : contrôles des appels et jetons faussés`);

  // 1. Valeurs : ni NaN, ni Infinity, ni null hors des champs d'estimation ; compteurs jamais négatifs
  const verifierValeurs = (nom, r) => {
    for (const [k, v] of Object.entries(r)) {
      if (typeof v === 'number' && !Number.isFinite(v)) anomalies.push(`${nom}.${k} = ${v} (pas un nombre)`);
      if (v === null && !NULLS_PERMIS.has(k)) anomalies.push(`${nom}.${k} = null (champ non estimé)`);
      if (['cout', 'appels', 'jetons', 'consomme', 'sousAgents'].includes(k) && typeof v === 'number' && v < 0)
        anomalies.push(`${nom}.${k} = ${v} (négatif)`);
    }
  };
  for (const [nom, rows] of Object.entries(tables)) rows.forEach((r, i) => verifierValeurs(`${nom}[${i}]`, r));
  for (const r of tables.sessions ?? []) {
    if (typeof r.sousAgents === 'number' && typeof r.jetons === 'number' && r.sousAgents > r.jetons) {
      anomalies.push(`session ${r.session} : sousAgents (${r.sousAgents}) > jetons (${r.jetons})`);
    }
  }

  // 2. Chaque table qui découpe le total doit retomber sur le même total : coût, appels, jetons
  const tTotal = { cout: total, appels: t.appels, jetons: t.entree + t.ecritureCache + t.lectureCache + t.sortie };
  const DECOUPES = {
    jours: ['cout', 'appels', 'jetons'], semaines: ['cout', 'appels', 'jetons'], mois: ['cout', 'appels', 'jetons'],
    projets: ['cout', 'appels', 'jetons'], modeles: ['cout', 'appels', 'jetons'],
    sessions: ['cout', 'appels', 'jetons'], types: ['cout', 'jetons'], contexte: ['appels'],
    details: ['cout', 'appels', 'jetons'], heures: ['cout', 'appels', 'jetons'],
  };
  for (const [nom, champs] of Object.entries(DECOUPES)) {
    // Ajoutées après les autres (#152) : contrôlées seulement si l'export les a
    if (AU_MILLIONIEME.has(nom) && !tables[nom]) continue;
    const rows = tables[nom] ?? [];
    for (const k of champs) {
      const manquants = rows.filter(r => typeof r[k] !== 'number').length;
      if (manquants) { anomalies.push(`« ${nom} » : ${manquants} ligne(s) sans ${k} numérique`); continue; }
      const s = somme(rows, k);
      // Coûts arrondis au centime : référence ajustée par les coûts bruts si présents, sinon marche en √n ;
      // appels et jetons sont des entiers exacts
      const { attendu, limite } = k === 'cout'
        ? referenceCout(d, nom, tTotal.cout, rows.length)
        : { attendu: tTotal[k], limite: 0 };
      if (Math.abs(s - attendu) > limite) {
        const lu = k === 'cout' ? `${fr(s)} $` : s;
        const ref = k === 'cout' ? `${fr(attendu)} $` : attendu;
        anomalies.push(`somme ${k} de « ${nom} » = ${lu} ≠ total ${ref}`);
      }
    }
  }

  // 2 bis. Détail par modèle : ses parts (types de jetons, tailles de contexte) retombent sur la ligne
  for (const r of tables.details ?? []) {
    const ligne = `détail ${r.jour}, ${r.modele}`;
    const parts = r.coutEntree + r.coutEcriture + r.coutLecture + r.coutSortie;
    // Écrit à l'envers : une colonne absente donne NaN, qui ne doit pas passer pour un accord
    if (!(Math.abs(parts - r.cout) <= 1e-5)) anomalies.push(`${ligne} : types = ${fr(parts)} $ ≠ coût ${fr(r.cout)} $`);
    const tailles = TRANCHES.reduce((s, tranche) => s + r[tranche], 0);
    if (tailles !== r.appels) anomalies.push(`${ligne} : tailles de contexte = ${tailles} ≠ ${r.appels} appels`);
  }

  // 3. Par semaine et par mois : les colonnes de groupes de modèles (coût et jetons) retombent sur la ligne
  for (const r of tables.semaines ?? []) {
    const sc = groupes.reduce((s, g) => s + (r[g] ?? 0), 0), sj = groupes.reduce((s, g) => s + (r['j' + g] ?? 0), 0);
    if (Math.abs(sc - r.cout) > tol(groupes.length))
      anomalies.push(`semaine ${r.debut} : groupes = ${fr(sc)} $ ≠ coût ${fr(r.cout)} $`);
    if (Math.abs(sj - r.jetons) > groupes.length)
      anomalies.push(`semaine ${r.debut} : jetons des groupes = ${sj} ≠ ${r.jetons}`);
  }
  for (const r of tables.mois ?? []) {
    const sc = groupes.reduce((s, g) => s + (r[g] ?? 0), 0), sj = groupes.reduce((s, g) => s + (r['j' + g] ?? 0), 0);
    if (Math.abs(sc - r.cout) > tol(groupes.length))
      anomalies.push(`mois ${r.mois} : groupes = ${fr(sc)} $ ≠ coût ${fr(r.cout)} $`);
    if (Math.abs(sj - r.jetons) > groupes.length)
      anomalies.push(`mois ${r.mois} : jetons des groupes = ${sj} ≠ ${r.jetons}`);
  }

  // 4. Modèles : sans tarif (coût compté 0 $). Un modèle sans groupe a sa propre série depuis le 13/11 :
  // plus une anomalie
  for (const [m, v] of Object.entries(d.parModele ?? {})) {
    if (!d.tarifs?.[m])
      anomalies.push(`modèle « ${m} » sans tarif dans tarifs.json ni lib/tarifs.mjs (coût compté 0 $)`);
    else if (v.appels > 0 && !(v.cout > 0))
      anomalies.push(`modèle « ${m} » : ${v.appels} appels pour ${v.cout} $ (tarif nul ou mal lu)`);
  }

  // 5. Comparatif hebdo : mêmes semaines que « semaines », même consommé, état d'accord avec ses colonnes
  // Semaines de changement de forfait (table « forfaits », 15/11) : leur plafond est indicatif, leurs pentes sont
  // exclues du contrôle 6
  const entrees = tables.forfaits ?? [], chg = new Set(entrees.filter(e => e.changement === true).map(e => e.semaine));
  const hebdo = tables.plafondsHebdo ?? [], parDebut = new Map((tables.semaines ?? []).map(s => [s.debut, s]));
  const sH = hebdo.map(r => r.semaine).join(), sS = [...parDebut.keys()].join();
  if (sH !== sS)
    anomalies.push(`semaines du comparatif hebdo (${hebdo.length}) ≠ semaines de « semaines » (${parDebut.size})`);
  // Un compteur, celui d'une semaine ou d'une partie de semaine ; coutRef : ce qu'il a compté
  const verifierCompteur = (nom, r, coutRef) => {
    if (r.horsEstime != null && r.pctFin != null && r.horsEstime > r.pctFin)
      anomalies.push(`${nom} : ${fr(r.horsEstime)} pts hors PC > ${r.pctFin} % atteints`);
    if (r.pct != null && r.pctFin != null && Number(r.pct) !== Number(r.pctFin))
      anomalies.push(`${nom} : pct = ${r.pct}, pctFin = ${r.pctFin}`);
    // Un plafond affiché doit couvrir ce qui a déjà été dépensé (sinon la projection est contredite)
    if (r.plafond != null && !atteintOuPlein(r) && coutRef > r.plafond + 0.01)
      anomalies.push(`${nom} : consommé ${fr(coutRef)} $ > plafond ${fr(r.plafond)} $ sans état « depasse »`);
  };
  // Parties d'une semaine ou d'une fenêtre Fable coupée : chacune est un compteur, et leur somme est le tout, sans les
  // crédits Fable (déjà hors du consommé d'une fenêtre Fable). Absentes d'un export d'avant ce champ.
  const verifierParties = (tout, r) => {
    if (!r.parties) return;
    if ((r.coupeeDepuis != null) !== (r.parties.length > 0))
      anomalies.push(`${tout} : coupeeDepuis = ${r.coupeeDepuis}, ${r.parties.length} partie(s)`);
    if (!r.parties.length) return;
    r.parties.forEach((p, i) => {
      const nom = `${tout}, partie ${i + 1}`;
      verifierValeurs(nom, p);
      if (!ETATS_HEBDO.includes(p.etat)) anomalies.push(`${nom} : état « ${p.etat} » inconnu`);
      verifierCompteur(nom, p, p.consomme);
    });
    const cout = somme(r.parties, 'consomme'), attendu = r.consomme - (r.coutCredits ?? 0);
    if (Math.abs(cout - attendu) > tol(r.parties.length))
      anomalies.push(`${tout} : somme des parties ${fr(cout)} $ ≠ consommé ${fr(attendu)} $`);
    const sortie = somme(r.parties, 'consommeSortie'), jetonsAttendus = r.consommeSortie - (r.sortieCredits ?? 0);
    if (sortie !== jetonsAttendus)
      anomalies.push(`${tout} : somme des parties ${sortie} jetons de sortie ≠ ${jetonsAttendus}`);
  };
  for (const r of hebdo) {
    // Champs lus tels quels depuis le lot 2a de #17 : plus de phrase à analyser (les contrôles « le statut dit N pts »
    // et « le statut dit N % » n'ont plus d'objet : une seule source, le formateur de la page fabrique la phrase
    // depuis ces champs)
    if (!ETATS_HEBDO.includes(r.etat)) {
      anomalies.push(`semaine ${r.semaine} : état « ${r.etat} » inconnu (attendu : ${ETATS_HEBDO.join(', ')})`);
      continue;
    }
    if ((r.etat === 'reset') !== (r.resetNote != null))
      anomalies.push(`semaine ${r.semaine} : état ${r.etat} et resetNote = ${r.resetNote}`);
    // Mention « indicatif » : celle des semaines de changement de forfait, et seulement celles-là (15/11)
    const indicatif = r.indicatifA != null;
    if (chg.has(r.semaine) && !indicatif)
      anomalies.push(
        `semaine ${r.semaine} : changement de forfait sans mention « plafond indicatif » (indicatifA vide)`);
    if (!chg.has(r.semaine) && indicatif)
      anomalies.push(`semaine ${r.semaine} : mention « plafond indicatif » hors d'une semaine de changement`);
    // Compatibilité avec un ancien export sur disque sans colonne forfait : vérifié uniquement quand le champ existe
    if (r.forfait !== undefined && (r.forfait || null) !== (forfaitDe(entrees, r.semaine) || null))
      anomalies.push(
        `semaine ${r.semaine} : forfait « ${r.forfait} » ≠ « ${forfaitDe(entrees, r.semaine) || null} »`);
    const s = parDebut.get(r.semaine);
    if (s && Math.abs(s.cout - r.consomme) > 0.01)
      anomalies.push(`semaine ${r.semaine} : consommé ${fr(r.consomme)} $ ≠ coût de la semaine ${fr(s.cout)} $`);
    // Semaine coupée par un reset précis (15/11) : on compare au coût du segment retenu (segmentsHebdo),
    // pas à la semaine
    const coupee = r.coupeeDepuis != null, seg = coupee ? segmentRetenu(d, r) : null;
    if (coupee && !seg)
      anomalies.push(`semaine ${r.semaine} : segment retenu (${r.coupeeDepuis}) absent de segmentsHebdo`);
    // Crédits Fable (#135) : dans le consommé, mais hors du plafond
    verifierCompteur(`semaine ${r.semaine}`, r, coupee && seg ? seg.cout : r.consomme - (r.coutCredits ?? 0));
    verifierParties(`semaine ${r.semaine}`, r);
  }
  // Jauge de la semaine en cours, depuis son début ou le dernier reset : un % entre 0 et 100, qui comprend les points
  // hors PC, et un plafond, s'il est connu, au moins égal au déjà dépensé
  for (const r of hebdo) {
    if (r.pctDepuis == null) continue;
    if (!(r.pctDepuis >= 0 && r.pctDepuis <= 100))
      anomalies.push(`semaine ${r.semaine} : ${r.pctDepuis} % depuis le reset, hors de 0 à 100`);
    if (r.horsDepuis != null && r.horsDepuis > r.pctDepuis)
      anomalies.push(
        `semaine ${r.semaine} : ${fr(r.horsDepuis)} pts hors PC > ${fr(r.pctDepuis)} % depuis le reset`);
    const depense = r.consommeDepuis ?? r.consomme - (r.coutCredits ?? 0);
    if (r.plafondDepuis != null && depense > r.plafondDepuis + 0.01) {
      const consomme = fr(depense), plafond = fr(r.plafondDepuis);
      anomalies.push(`semaine ${r.semaine} : depuis le reset, consommé ${consomme} $ > plafond ${plafond} $`);
    }
  }
  const debutCourante = debutSemaine(maintenant);
  // Export vide (installation neuve) : rien à comparer
  if (hebdo.length && hebdo.at(-1).semaine !== debutCourante)
    anomalies.push(`dernière semaine du comparatif = ${hebdo.at(-1).semaine}, semaine en cours = ${debutCourante}`);

  // 5b. Plafonds hebdo Fable (quand la source en fournit) : états connus et cohérence consommé ≤ plafond
  for (const r of tables.plafondsFable ?? []) {
    if (!ETATS_HEBDO.includes(r.etat)) {
      anomalies.push(`fenêtre Fable ${r.semaine} : état « ${r.etat} » inconnu (attendu : ${ETATS_HEBDO.join(', ')})`);
      continue;
    }
    const coupee = r.coupeeDepuis != null;
    const seg = coupee ? segmentFableRetenu(d, r) : null;
    if (coupee && Array.isArray(d.segmentsFable) && !seg)
      anomalies.push(`fenêtre Fable ${r.semaine} : segment retenu (${r.coupeeDepuis}) absent de segmentsFable`);
    verifierCompteur(`fenêtre Fable ${r.semaine}`, r, coupee && seg ? seg.cout : r.consomme);
    verifierParties(`fenêtre Fable ${r.semaine}`, r);
  }

  // 6. Plausibilité (2 dernières semaines seulement) : plafonds et pentes dans la bande autour de la médiane des pentes
  const pentes = tables.pentes ?? [];
  pentes.forEach((p, i) => {
    if (!Number.isFinite(dateUTC(p.debut)))
      anomalies.push(`pentes[${i}] : date de début invalide (${p.debut})`);
    if (!(p.ecart >= 8) || !(p.heures > 0) || !(p.plafond > 0))
      anomalies.push(
        `pentes[${i}] (${p.debut}) : écart ${p.ecart}, ${p.heures} h, ${p.plafond} $`
        + ' (attendu : écart ≥ 8, durée et plafond > 0)',
      );
  });
  // Médiane PAR FORFAIT (15/11) : pentes sans silence, hors semaines de changement. Sans table « forfaits », un seul
  // groupe (« ») : comme avant
  const parForfait = new Map();
  for (const p of pentes) {
    const debutMs = dateUTC(p.debut);
    if (!Number.isFinite(debutMs)) continue;
    const sem = debutSemaine(debutMs), f = forfaitDe(entrees, sem);
    // Clé sans casse : « Pro » puis « pro » (même forfait, pas de changement) forment un seul groupe
    // (relecture DeepSeek, 16/11)
    const cle = f.toLowerCase();
    if (!p.silence && !chg.has(sem)) parForfait.set(cle, [...(parForfait.get(cle) ?? []), horsPromo(p)]);
  }
  const recent = Date.parse(debutCourante) - SEMAINE_MS;
  const hors = (v, quoi, f) => {
    const med = medianne(parForfait.get(f.toLowerCase()) ?? []);
    if (!med) return; // aucune pente de ce forfait : pas de contrôle pour lui
    const [bas, haut] = BANDE.map(k => k * med), nom = f ? ` du forfait « ${f} »` : '';
    if (v < bas || v > haut)
      aVerifier.push(`${quoi} = ${Math.round(v)} $, loin de la médiane des pentes${nom}`
        + ` (${Math.round(med)} $ ; plage plausible ${Math.round(bas)} à ${Math.round(haut)} $)`);
  };
  for (const r of hebdo)
    if (Date.parse(r.semaine) >= recent && r.plafond != null && !chg.has(r.semaine))
      hors(horsPromo(r), `plafond de la semaine ${r.semaine}`, forfaitDe(entrees, r.semaine));
  for (const p of pentes) {
    const debutMs = dateUTC(p.debut);
    if (!Number.isFinite(debutMs)) continue;
    const sem = debutSemaine(debutMs);
    if (debutMs >= recent && !chg.has(sem))
      hors(horsPromo(p), `pente ${p.debut} → ${p.fin}${p.silence ? ' (silence)' : ''}`, forfaitDe(entrees, sem));
  }

  // 7. Fraîcheur : relevé hebdo (sonar) récent si ce PC a consommé aujourd'hui. Pas d'alerte « jour sans données » :
  // un jour sans usage est normal et ferait du bruit (relecture du 13/11).
  const jours = tables.jours ?? [], dernier = jours.at(-1), auj = jourParis(maintenant, fuseau);
  const releves = (d.projections ?? [])
    .filter(p => p.type === 'hebdo').map(p => Date.parse(p.releve)).filter(Number.isFinite).sort((a, b) => a - b);
  // Aucun relevé du tout (pas de sonar ni d'événement de limite) : rien à surveiller, pas d'alerte
  const age = releves.length ? (maintenant - releves.at(-1)) / HEURE_MS : null;
  if (age != null && dernier?.jour === auj && dernier.cout > 0 && age > SONAR_MUET_H)
    aVerifier.push(
      `dernier relevé du % hebdo il y a ${Math.round(age)} h alors que ce PC a consommé aujourd'hui : sonar muet ?`);

  // 8. Reset non déclaré (15/11, étendu à « fable ») : par fenêtre hebdo (« hebdo » ou « fable »), relevés triés par
  // heure. Une baisse est probable entre a et b quand b ≤ plus haut des relevés précédents du segment − 3 points ET le
  // relevé suivant c aussi (baisse confirmée). Les fenêtres « 5h » sont exclues : deux sources entrelacées (sonar et
  // rate_limit_event) y oscillent parfois de 3 à 4 points en quelques minutes sans aucun reset.
  const declares = d.resetsDeclares ?? { semaines: {}, precis: [] };
  const precisDeclares = declares.precis ?? [];
  const parFenetre = {};
  for (const p of (d.projections ?? []).filter(p => p.type === 'hebdo' || p.type === 'fable')) {
    (parFenetre[`${p.type}|${p.debutFenetre}`] ??= []).push(p);
  }
  for (const v of Object.values(parFenetre)) {
    v.sort((x, y) => comparerDates(x.releve, y.releve));
    const type = v[0].type;
    const debutFenMs = Date.parse(v[0].debutFenetre);
    const semaine = v[0].debutFenetre.slice(0, 10);
    const jourFen = Number.isFinite(debutFenMs) ? jourParis(debutFenMs, fuseau) : semaine;
    // Semaine de changement de forfait (ou hebdo à l'ancienne forme) sautée : la baisse vient du changement
    if (type === 'hebdo' && (declares.semaines?.[semaine] !== undefined || chg.has(semaine))) continue;
    if (type === 'fable' && (chg.has(semaine) || (Number.isFinite(debutFenMs) && chg.has(debutSemaine(debutFenMs)))))
      continue;
    const coupe = type === 'hebdo' ? resetCoupeHebdo : resetCoupeFable;
    const resetsDuType = precisDeclares.filter(p => coupe(p.type ?? 'hebdo'));
    const valides = v.filter(p => Number.isFinite(Date.parse(p.releve)));
    const tempsResets = resetsDuType.map(p => Date.parse(p.quand)).filter(Number.isFinite).sort((x, y) => x - y);
    const resetsFen = tempsResets.filter(t => t >= debutFenMs);
    let max = -Infinity, r = 0;
    for (let i = 0; i < valides.length - 1; i++) {
      const b = valides[i], tb = Date.parse(b.releve);
      if (!Number.isFinite(tb)) continue;
      // Un reset déclaré du bon type remet le maximum courant à zéro après lui
      let resetSegment = false;
      while (r < resetsFen.length && resetsFen[r] <= tb) {
        r++;
        resetSegment = true;
      }
      if (resetSegment) max = -Infinity;
      if (!Number.isFinite(b.pct)) continue;
      if (i >= 1 && max > -Infinity) {
        const a = valides[i - 1], c = valides[i + 1];
        const ta = Date.parse(a.releve), tc = Date.parse(c.releve);
        if (b.pct <= max - 3 && c.pct <= max - 3 && !tempsResets.some(t => t > ta && t <= tc)) {
          if (type === 'hebdo') {
            aVerifier.push(`reset probable entre le ${jjmm(a.releve)} et le ${jjmm(b.releve)} UTC`
              + ` (semaine du ${semaine}), non déclaré dans « resets »`);
          } else {
            aVerifier.push(`reset probable (Fable) entre le ${jjmm(a.releve)} et le ${jjmm(b.releve)} UTC`
              + ` (fenêtre du ${jourFen}), non déclaré dans « resets »`);
          }
          break;
        }
      }
      max = Math.max(max, b.pct);
    }
  }

  return { anomalies, aVerifier };
}

// Tables d'Antigravity (#130), jugées à part : null y veut dire « non fourni », et leur total n'est pas celui de Claude
// Code. d : donnees-antigravity.json ; sessionsClaude : identifiants courts des sessions de donnees.json.
const NULLS_ANTIGRAVITY = new Set([
  ...COMPTEURS_ANTIGRAVITY, ...COUTS_TYPES, 'jetons', 'cout', 'modele', 'ctxMax', 'sousAgents', 'genereLe',
  'remise', 'debut',
]);
export function controlerAntigravity(d, tables, sessionsClaude = []) {
  const anomalies = [], aVerifier = [];
  const table = nom => tables[nom + SUFFIXE_ANTIGRAVITY] ?? [];
  for (const [nom, lignes] of Object.entries(tables)) {
    lignes.forEach((ligne, i) => {
      for (const [champ, v] of Object.entries(ligne)) {
        const nombreFaux = typeof v === 'number' && !(Number.isFinite(v) && v >= 0);
        if (nombreFaux || v === undefined || (v === null && !NULLS_ANTIGRAVITY.has(champ)))
          anomalies.push(`${nom}[${i}].${champ} = ${v}`);
      }
    });
  }

  // Chaque table redonne le total. Une somme sans aucune valeur connue est null, comme le total, et non 0
  const sommeConnue = (lignes, champ) => {
    const connues = lignes.map(ligne => ligne[champ]).filter(v => v !== null);
    return connues.length ? connues.reduce((s, v) => s + v, 0) : null;
  };
  const differe = (lignes, champ, lu, ref) => {
    // Coûts des lignes arrondis au millionième ; appels et jetons exacts
    const marge = champ.startsWith('cout') ? (lignes.length + 1) * 1e-6 : 0;
    return (lu === null) !== (ref === null) || !(Math.abs(lu - ref) <= marge);
  };
  const comparer = (nom, attendu, champs) => champs.forEach(champ => {
    const lignes = table(nom), lu = sommeConnue(lignes, champ);
    const ref = champ === 'jetons' ? jetonsDe(attendu) : attendu[champ];
    const vide = !lignes.length && !attendu.appels;
    if (!vide && differe(lignes, champ, lu, ref))
      anomalies.push(`somme ${champ} de « ${nom}${SUFFIXE_ANTIGRAVITY} » = ${lu} ≠ total ${ref}`);
  });
  const champs = ['appels', 'jetons', ...COMPTEURS_ANTIGRAVITY];
  const champsChiffres = [...champs, 'cout', 'coutSuppose', 'appelsSansTarif', 'appelsIncomplets'];
  for (const nom of ['jours', 'projets', 'modeles', 'heures', 'sessions']) comparer(nom, d.total, champsChiffres);
  comparer('modeles', d.total, [...COUTS_TYPES, ...TAILLES]);
  comparer('compactages', d.compactages, champs);

  // Détail par modèle : ses parts (types de jetons, tailles de contexte) retombent sur la ligne
  for (const r of table('modeles')) {
    const ligne = `détail ${r.jour}, ${r.modele ?? 'modèle non fourni'}`;
    const parts = COUTS_TYPES.map(champ => r[champ]).filter(v => v !== null);
    const somme = parts.reduce((s, v) => s + v, 0);
    // Cinq arrondis au millionième. Coût connu : au moins une part l'est ; inconnu : aucune ne peut l'être
    const juste = r.cout === null ? !parts.length : parts.length > 0 && Math.abs(somme - r.cout) <= 3e-6;
    if (!juste) anomalies.push(`${ligne} : types = ${somme} $ ≠ coût ${r.cout} $`);
    const tailles = TAILLES.reduce((s, taille) => s + r[taille], 0);
    if (tailles !== r.appels) anomalies.push(`${ligne} : tailles de contexte = ${tailles} ≠ ${r.appels} appels`);
  }

  // Heures d'un jour et d'un modèle = sa ligne de « modeles » : une réponse rangée au mauvais jour garde le total juste
  table('heures').forEach(({ heure }, i) => {
    if (!Number.isInteger(heure) || heure > 23)
      anomalies.push(`heures${SUFFIXE_ANTIGRAVITY}[${i}].heure = ${heure} (attendu : entier de 0 à 23)`);
  });
  const cleDe = ({ jour, modele }) => JSON.stringify([jour, modele]);
  const parModele = Map.groupBy(table('modeles'), cleDe), parHeure = Map.groupBy(table('heures'), cleDe);
  for (const cle of new Set([...parModele.keys(), ...parHeure.keys()])) {
    const heures = parHeure.get(cle) ?? [], modeles = parModele.get(cle) ?? [];
    const [jour, modele] = JSON.parse(cle), ou = `${jour}, ${modele ?? 'modèle non fourni'}`;
    if (!heures.length || !modeles.length) {
      const absente = heures.length ? 'modeles' : 'heures';
      anomalies.push(`${ou} : aucune ligne dans « ${absente}${SUFFIXE_ANTIGRAVITY} »`);
      continue;
    }
    for (const champ of champsChiffres) {
      const lu = sommeConnue(heures, champ), ref = sommeConnue(modeles, champ);
      if (differe(heures, champ, lu, ref)) anomalies.push(`${ou} : somme ${champ} des heures = ${lu} ≠ ${ref}`);
    }
  }

  // Quotas : une ligne par quota, dont le compteur a commencé avant d'être relevé
  const quotas = table('quotas');
  if (new Set(quotas.map(q => q.quota)).size !== quotas.length) {
    anomalies.push(`quotas${SUFFIXE_ANTIGRAVITY} : un quota y est deux fois`);
  }
  for (const { quota, pct, debut, vuLe } of quotas) {
    if (pct > 100) anomalies.push(`quota ${quota} : ${pct} % (attendu : 100 au plus)`);
    // Une heure de marge : la fenêtre est datée par Google, le relevé par l'horloge de ce PC
    if (debut !== null && Date.parse(debut) > Date.parse(vuLe) + HEURE_MS) {
      anomalies.push(`quota ${quota} : compteur commencé (${debut}) après son relevé (${vuLe})`);
    }
  }

  // Sources mélangées : une session d'un outil comptée aussi dans l'autre
  const claude = new Set(sessionsClaude);
  const communes = table('sessions').filter(s => claude.has(s.session)).length;
  if (communes) anomalies.push(`${communes} session(s) comptée(s) à la fois dans Claude Code et dans Antigravity`);
  // Pas une anomalie, contrairement à Claude Code : aucune mise à jour des tarifs ne la ferait disparaître
  if (d.total.appelsSansTarif) {
    aVerifier.push(`Antigravity : ${d.total.appelsSansTarif} réponse(s) sans tarif, coût inconnu : `
      + (d.sansTarif.join(', ') || 'modèle non fourni'));
  }
  return { anomalies, aVerifier };
}

// Texte à afficher, une ligne d'en-tête lisible telle quelle par la session Haiku
export function rapport({ anomalies, aVerifier }) {
  if (!anomalies.length && !aVerifier.length) return 'CONTRÔLES : OK';
  return [`CONTRÔLES : ${anomalies.length} anomalie(s), ${aVerifier.length} à vérifier`,
    ...anomalies.map(a => `  ANOMALIE : ${a}`), ...aVerifier.map(a => `  À VÉRIFIER : ${a}`)].join('\n');
}
