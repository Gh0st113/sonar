// Prix des réponses d'Antigravity (#130), aux tarifs publics de l'API : un équivalent, pas une facture. Pur.
// Les prix Gemini sont saisis à la main, à part de tarifs.json : maj-tarifs.mjs le réécrit depuis la page d'Anthropic
// et y perdrait la mention « supposé ». Les modèles Claude servis par Antigravity prennent les tarifs d'Anthropic.
import { famille } from './sources/claude-code.mjs';
import { couts } from './tarifs.mjs';

// Page officielle de Google, colonne « Paid Tier » standard : un seul prix quelle que soit la taille du contexte ;
// la sortie y est facturée réflexion comprise
export const SOURCE_GEMINI = { adresse: 'https://aistudio.google.com/docs/pricing', releveLe: '2026-12-22' };
// $ par million de jetons : [entrée, sortie, lecture du cache]. suppose : prix absent de la page, repris d'un modèle
// voisin, signalé à chaque passage.
export const GEMINI = {
  'gemini-4-carbon': { tarif: [4, 20, 0.20] },
  'gemini-4-neon': { tarif: [3, 15, 0.15] },
  'gemini-helium': { tarif: [1.50, 7.50, 0.075] },
  'gemini-4-hydrogen': { tarif: [1.50, 7.50, 0.075] },
  'gemini-4-hydrogen-tiered': { tarif: [1.50, 7.50, 0.075], suppose: true },
};
// Google facture l'écriture du cache des modèles Gemini 4 à partir de cette date, 1,25 fois l'entrée. La page ne dit
// rien de Helium : son écriture devient alors de prix inconnu.
const ECRITURE_FACTUREE_DEPUIS = Date.parse('2027-01-12T00:00:00Z');

// Antigravity colle l'effort de réflexion au nom du modèle ; le prix n'en dépend pas
export const sansEffort = modele => modele?.replace(/-(?:minimal|low|medium|high|xhigh)$/, '') ?? null;

// { nom, tarif, suppose } d'un modèle sans son effort, ou null : un prix inconnu n'est jamais deviné
function prixDe(modele, tarifs) {
  if (modele === null) return null;
  if (Object.hasOwn(GEMINI, modele)) return { nom: modele, suppose: false, ...GEMINI[modele] };
  const nom = famille(modele);
  return modele.startsWith('claude-') && Object.hasOwn(tarifs, nom)
    ? { nom, tarif: tarifs[nom], suppose: false } : null;
}

// Jetons d'écriture à facturer : 0 si elle est gratuite, null si elle n'est pas fournie ou si son prix est inconnu
function ecritureFacturee({ ts, ecritureCache }, modele) {
  if (ecritureCache == null || modele.startsWith('claude-')) return ecritureCache;
  if (Date.parse(ts) < ECRITURE_FACTUREE_DEPUIS) return 0;
  return modele.startsWith('gemini-4-') ? ecritureCache : null;
}

const SANS_COUT = { cout: null, coutEntree: null, coutEcriture: null, coutLecture: null, coutSortie: null };

// Réponse → copie avec le modèle sans son effort, ses coûts et la mention « supposé ». tarifs, paliers : ceux de Claude
// Code (chargerTarifs). Modèle sans tarif, ou compteur non fourni : coût null (inconnu), jamais 0.
export function chiffrer(reponse, { tarifs, paliers }) {
  const modele = sansEffort(reponse.modele);
  const prix = prixDe(modele, tarifs);
  if (!prix) return { ...reponse, modele, ...SANS_COUT, sansTarif: true, suppose: false };
  const { entree, ecritureCache, lectureCache, sortie } = reponse;
  const ecriture = ecritureFacturee(reponse, modele);
  const calcules = couts({
    modele: prix.nom, entree: entree ?? 0, ecritureCache: ecritureCache ?? 0, lectureCache: lectureCache ?? 0,
    sortie: sortie ?? 0,
    // Sans détail 5 min / 1 h, écriture comptée à 5 min (1,25 fois l'entrée), comme pour Claude Code
    ecriture5m: ecriture ?? 0, ecriture1h: 0,
  }, { tarifs: { [prix.nom]: prix.tarif }, paliers });
  const siFourni = (compteur, cout) => (compteur == null ? null : cout);
  return {
    ...reponse, modele, sansTarif: false, suppose: prix.suppose,
    cout: [entree, ecritureCache, lectureCache, sortie].every(v => v == null) ? null : calcules.cout,
    coutEntree: siFourni(entree, calcules.coutEntree), coutEcriture: siFourni(ecriture, calcules.coutEcriture),
    coutLecture: siFourni(lectureCache, calcules.coutLecture), coutSortie: siFourni(sortie, calcules.coutSortie),
  };
}
