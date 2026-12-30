// Réglages propres à chaque utilisateur : config.local.json dans le dossier de base (ignoré par git ;
// modèle : config.exemple.json).
// Dossier de base (issue #19, choisirBase dans reglages.mjs) : celui des scripts pour un clone, ~/.conso-tokens pour le
// paquet npm, ou CONSO_TOKENS_DIR. Sans config.local.json, tout marche avec les valeurs par défaut ci-dessous.
import { readFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  lireCycle, lireResets, lireForfaits, lireCache, lireObjectifContexte, lireTrous, lireFuseau, choisirBase, nomsAnciens,
  choisirDossierDonnees, fabriquerNomProjet, lireDelaiMaj, lirePromotions, lireCreditsFable,
  choisirAntigravity, DOSSIERS_DONNEES, racineSonar, refusDansDepot,
} from './reglages.mjs';
import { lireChoixPage } from './choix-page.mjs';
import { relatifReel } from './fichiers.mjs';
import { fabriquer } from './semaine.mjs';

// Dossier du code = racine du paquet (ce fichier est dans lib/) : clone ou paquet, tarifs livrés, garde-fous
export const ici = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const choix = choisirBase({ ici, existe: existsSync, env: process.env, maison: homedir(), joindre: join });
export const MODE = choix.mode;
export const BASE = resolve(choix.base);
export const BASE_CHOISIE = choix.force; // par CONSO_TOKENS_DIR
// Dépôt sonar autour du code, même lancé par sonar (mode « paquet ») : le garde-fou dépend de l'endroit, pas du mode
const depot = racineSonar({ ici, existe: existsSync, joindre: join });
if (depot !== null) {
  const refus = refusDansDepot({
    racine: depot, ici, chemin: BASE, relatif: relatifReel, reglages: true,
    origine: choix.force ? 'CONSO_TOKENS_DIR' : 'dossier des réglages',
  });
  if (refus) throw new Error(`conso-tokens : ${refus}`);
}
// Tarifs : celui livré avec le code (lecture seule en mode paquet) et celui que maj-tarifs.mjs écrit (prioritaire)
export const TARIFS_LIVRES = join(ici, 'tarifs.json');
export const TARIFS_ECRITS = join(BASE, 'tarifs.json');
const erreur = m => { throw new Error(`config.local.json : ${m}`); };
function lireConfig() {
  let lue = {};
  try { lue = JSON.parse(readFileSync(join(BASE, 'config.local.json'), 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') erreur(`illisible (${e.message})`); }
  if (lue === null || typeof lue !== 'object' || Array.isArray(lue)) erreur('doit contenir un objet { … }');
  // Noms anglais (lot 1, 17/11) ramenés aux anciens noms : tout le reste du fichier lit les mêmes clés qu'avant
  try { return nomsAnciens(lue); } catch (e) { return erreur(e.message); }
}
const c = lireConfig();
const texte = (k, v) => { if (typeof v !== 'string' || !v) erreur(`« ${k} » doit être un texte non vide`); return v; };
const regex = (k, v) => {
  try { return new RegExp(texte(k, v), 'i'); }
  catch (e) { erreur(`« ${k} » n'est pas une expression régulière valide (${e.message})`); }
};
// « ~ » seul ou « ~/… » = dossier personnel ; « ~autre » refusé (sens ambigu)
const chemin = (k, p) => {
  texte(k, p);
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) return join(homedir(), p.slice(1));
  if (p.startsWith('~')) erreur(`« ${k} » : seuls « ~ » et « ~/… » sont acceptés`);
  return resolve(BASE, p);
};

// Dossier des données (donnees.json, archive-appels.json, releves.json, export/) : hors du dépôt de préférence.
// Sans chemin explicite (dataDir ou dossierDonnees) : data/, ou donnees/
// s'il est seul à exister (choisirDossierDonnees).
export const DONNEES = c.dossierDonnees === undefined
  ? join(BASE, (() => {
    try {
      return choisirDossierDonnees({
        base: BASE, existe: p => statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false, joindre: join });
    }
    catch (e) { throw new Error(`conso-tokens : ${e.message}`); }
  })())
  : chemin('dossierDonnees', c.dossierDonnees);
// Garde-fou, dans tous les modes : dans le dossier du code, et dans tout le dépôt sonar s'il est dedans, les données ne
// vont QUE dans data/ ou donnees/ (ignorés par git) ; ailleurs, elles pourraient être commitées et publiées, ou
// écrasées par une mise à jour du paquet → refus
if (depot !== null) {
  const refus = refusDansDepot({
    racine: depot, ici, chemin: DONNEES, relatif: relatifReel, origine: 'dataDir (ou dossierDonnees)',
  });
  if (refus) erreur(`${refus} Un chemin relatif part de ${BASE}.`);
}
const dansCode = p => {
  const r = relative(ici, p);
  return !(isAbsolute(r) || r === '..' || r.startsWith('..' + sep) || r.startsWith('../'));
};
const rel = relative(ici, DONNEES);
if (dansCode(DONNEES) && !DOSSIERS_DONNEES.includes(rel.split(/[\\/]/)[0]))
  erreur(`dataDir (ou dossierDonnees) (${DONNEES}) est dans le dépôt hors de data/ ou donnees/ : les données pourraient être publiées. Choisir un dossier hors du dépôt, ou data/ (donnees/ aussi accepté).`);
// Paquet installé : rien n'est écrit dans son dossier, même donnees/ (une mise à jour l'effacerait)
if (depot === null && MODE === 'paquet' && (dansCode(BASE) || dansCode(DONNEES)))
  throw new Error(`conso-tokens : ${dansCode(BASE) ? `CONSO_TOKENS_DIR (${BASE})` : `dataDir (ou dossierDonnees) (${DONNEES})`} est dans le dossier du paquet installé (${ici}) : une mise à jour l'effacerait. Choisir un autre dossier.`);
try { mkdirSync(DONNEES, { recursive: true }); }
catch (e) { erreur(`dossier des données impossible à créer : ${DONNEES} (${e.code})`); }

// Nom d'un dossier de travail à partir de la clé des journaux (ex. « C--Users-moi-Documents-Code-projet »).
// motifProjet : expression régulière dont le groupe 1 est le nom ; sans motif (ou s'il ne correspond pas), la clé
// sans le préfixe du dossier personnel.
// renommer : [[expression, nom affiché], …] testés d'abord (ex. masquer un dossier sensible).
const motif = c.motifProjet === undefined ? null : regex('motifProjet', c.motifProjet);
if (c.renommerProjets !== undefined && !Array.isArray(c.renommerProjets))
  erreur('« renommerProjets » doit être une liste [[expression, nom], …]');
const renommer = (c.renommerProjets ?? []).map((p, i) => {
  if (!Array.isArray(p) || p.length !== 2) erreur(`renommerProjets[${i}] doit être une paire [expression, nom]`);
  return [regex(`renommerProjets[${i}]`, p[0]), texte(`renommerProjets[${i}]`, p[1])];
});
export const nomProjet = fabriquerNomProjet({ maison: homedir(), motif, renommer });

// Remise à zéro hebdo (jour et heure UTC) : clé remiseAZero, défaut dimanche 10:00 UTC. Seul endroit qui lit cette clé
let cycle;
try { cycle = lireCycle(c.remiseAZero); } catch (e) { erreur(`remiseAZero ${e.message}`); }
export const REMISE_A_ZERO = cycle;
// Resets de limite utilisés, deux formes (validation dans reglages.mjs) :
//  - ancienne { "AAAA-MM-JJ (premier jour de la semaine)": "quand" } → RESETS (semaine entière perdue, comme avant) ;
//  - nouvelle [{ "quand": "AAAA-MM-JJTHH:MMZ", "type": "hebdo" | "fable" | "all", "note": "…" }]
//    → RESETS_PRECIS (découpe la semaine tous modèles pour « hebdo », les fenêtres 5 h et hebdo Fable pour « fable »,
//    les trois pour « all »).
let resets;
try { resets = lireResets(c.resets ?? undefined, fabriquer(REMISE_A_ZERO).debutSemaine); }
catch (e) { erreur(`resets ${e.message}`); }
export const RESETS = resets.semaines;
export const RESETS_PRECIS = resets.precis;
// Promotions temporaires déclarées (clé promotions, #134), défaut : aucune (validation dans reglages.mjs)
let promotions;
try { promotions = lirePromotions(c.promotions); } catch (e) { erreur(`promotions ${e.message}`); }
export const PROMOTIONS = promotions;
// Périodes où Fable passe par des crédits d'usage (clé fableCredits, #135), défaut : aucune (validation reglages.mjs)
let creditsFable;
try { creditsFable = lireCreditsFable(c.fableCredits); } catch (e) { erreur(`fableCredits ${e.message}`); }
export const CREDITS_FABLE = creditsFable;
// Forfaits déclarés à la main (clé forfaits, 15/11) : [{ date, semaine, forfait, changement }] triée par date
// (validation dans reglages.mjs)
let forfaits;
try { forfaits = lireForfaits(c.forfaits, REMISE_A_ZERO, fabriquer(REMISE_A_ZERO).debutSemaine); }
catch (e) { erreur(`forfaits ${e.message}`); }
export const FORFAITS = forfaits;
// Cache des reconstructions (clé cache, 24/11) : { principal, sousAgent }, chacun { ttl, ecritureMin }
// (validation dans reglages.mjs)
let cache;
try { cache = lireCache(c.cache); } catch (e) { erreur(`cache ${e.message}`); }
export const CACHE = cache;
// Objectif de contexte (clé contextGoal, issue #16) : { partMax }, défaut 0.5 (validation dans reglages.mjs)
let objectifContexte;
try { objectifContexte = lireObjectifContexte(c.contextGoal); } catch (e) { erreur(`contextGoal ${e.message}`); }
export const OBJECTIF_CONTEXTE = objectifContexte;
// Périodes où l'on SAIT que les journaux manquent : [[premier jour, dernier jour, raison], …]
// (bande orange sur la page ; validation dans reglages.mjs)
let trous;
try { trous = lireTrous(c.trous); } catch (e) { erreur(`trous ${e.message}`); }
export const TROUS = trous;
// Fuseau horaire des jours calendaires (clé timeZone, issue #98) : défaut Europe/Paris (validation dans reglages.mjs)
let fuseau;
try { fuseau = lireFuseau(c.timeZone); } catch (e) { erreur(`timeZone ${e.message}`); }
export const FUSEAU = fuseau;
// Délai maximal par étape d'Actualiser (clé updateTimeoutSeconds, issue #92) : défaut 120 s (validation reglages.mjs)
let delaiMaj;
try { delaiMaj = lireDelaiMaj(c.updateTimeoutSeconds); } catch (e) { erreur(`updateTimeoutSeconds ${e.message}`); }
export const DELAI_MAJ_S = delaiMaj;
// Source Antigravity (#130) : clé antigravity, sinon choix fait dans la page, sinon CONSO_TOKENS_ANTIGRAVITY=1
// (quand lancé depuis Sonar dans Antigravity), sinon éteinte (règle dans reglages.mjs).
// Avec la clé, page-settings.json n'est pas lu : abîmé, il ne doit alors rien bloquer.
function deciderAntigravity({ antigravity }) {
  if (antigravity === undefined) {
    const choixPage = lireChoixPage(DONNEES);
    if (choixPage !== undefined) return choisirAntigravity(undefined, choixPage);
    return choisirAntigravity(undefined, process.env.CONSO_TOKENS_ANTIGRAVITY === '1' ? { enabled: true } : undefined);
  }
  try { return choisirAntigravity(antigravity); } catch (e) { return erreur(`antigravity ${e.message}`); }
}
// Une clé fausse arrête tout, comme les autres réglages. page-settings.json, lui, n'est lu que par agreger et exporter,
// quand ils demandent `active` : abîmé, il ne doit pas empêcher le serveur de démarrer, seule la page peut le réparer.
if (c.antigravity !== undefined) deciderAntigravity(c);
export const ANTIGRAVITY = {
  get active() { return deciderAntigravity(c).active; },
  get verrouille() { return deciderAntigravity(c).verrouille; },
};

// État pour la page, relu à chaque appel : le serveur reste ouvert pendant que les fichiers changent. `active: null` et
// verrouillé si config.local.json est illisible (on ne sait pas ce qu'il décide) ; éteint si page-settings.json l'est,
// pour que l'interrupteur puisse le réparer.
export function relireAntigravity() {
  const inconnu = { active: null, verrouille: true };
  let config;
  try { config = lireConfig(); } catch { return inconnu; }
  try { return deciderAntigravity(config); }
  catch { return config.antigravity === undefined ? { active: false, verrouille: false } : inconnu; }
}
