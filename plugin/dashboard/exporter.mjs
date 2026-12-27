// Transforme donnees.json (sortie d'agreger.mjs) en tables JSON pour le tableau de bord (dossier export/), puis
// affiche la ligne CONTRÔLES et, pour un clone, une ligne DÉPÔT si le dépôt a changé.
// Source Antigravity allumée (#130) : ajoute les tables « …_antigravity », faites de donnees-antigravity.json.
// Usage : node exporter.mjs
import { existsSync, readFileSync, readdirSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fabriquer, lireCycle } from './lib/semaine.mjs';
import { FUSEAU_DEFAUT, lireFuseau } from './lib/reglages.mjs';
import { construireTables, formatAncien } from './lib/tables.mjs';
import { construireTablesAntigravity, SUFFIXE } from './lib/agregats-antigravity.mjs';
import { controler, controlerAntigravity, rapport } from './lib/controles.mjs';
import { etatDepot } from './lib/depot.mjs';
import { ecrireAtomique } from './lib/fichiers.mjs';
import { construireHtmlAutonome } from './lib/bundle.mjs';

export const AIDE = `Usage : conso-tokens export

  Lit donnees.json, écrit les tables JSON dans export/ et génère dashboard.html autonome.
  --help, -h      affiche cette aide`;

export function lireOptionsExporter(argv) {
  let aide = false;
  for (const a of argv) {
    if (a === '--help' || a === '-h') { aide = true; continue; }
    throw new Error(`option inconnue « ${a} »`);
  }
  return { aide };
}

// Retourne le libellé du cycle enregistré dans donnees.json s'il diffère de la config actuelle, null sinon.
export function cycleIncompatible(donnees, cycle) {
  const r = donnees?.reset;
  if (!r) return null;
  let enregistre;
  try {
    enregistre = lireCycle({ jour: r.jour, heureUTC: r.heureUTC });
  } catch {
    return `${r.jour ?? '?'} ${r.heureUTC ?? '?'} UTC`;
  }
  if (enregistre.jourNum === cycle.jourNum && enregistre.heureUTC === cycle.heureUTC) return null;
  return `${enregistre.jour} ${enregistre.heureUTC} UTC`;
}

// Retourne le fuseau enregistré dans donnees.json s'il diffère de la config actuelle, null sinon.
// Un ancien donnees.json sans champ timeZone a été agrégé en Europe/Paris.
export function fuseauIncompatible(donnees, fuseau) {
  const brut = donnees?.timeZone;
  let enregistre;
  try {
    enregistre = lireFuseau(brut === undefined ? FUSEAU_DEFAUT : brut);
  } catch {
    return String(brut).trim() || JSON.stringify(brut);
  }
  const attendu = lireFuseau(fuseau);
  if (enregistre === attendu) return null;
  return enregistre;
}

// Vrai si donnees.json a été pondéré avec d'autres promotions que celles de la config (absentes avant #134 : aucune)
export const promotionsIncompatibles = (donnees, promotions) =>
  JSON.stringify(donnees?.promotions ?? []) !== JSON.stringify(promotions);
// De même pour les périodes de crédits Fable (absentes sans la clé fableCredits)
export const creditsFableIncompatibles = (donnees, creditsFable) =>
  JSON.stringify(donnees?.creditsFable ?? []) !== JSON.stringify(creditsFable);

// Contenu de donnees-antigravity.json, ou null si la source est éteinte
function lireAntigravity(dossier, { active }, fuseau) {
  if (!active) return null;
  const fichier = join(dossier, 'donnees-antigravity.json');
  const lu = existsSync(fichier) ? JSON.parse(readFileSync(fichier, 'utf8')) : null;
  let defaut = 'absent';
  if (lu) {
    // heures : absent des fichiers de la 0.8.0 ; tailles de contexte : absentes jusqu'à la 0.10.3 ; quotas : jusqu'à
    // la 0.12.0
    const complet = lu.heures && lu.quotas && Object.hasOwn(lu.total, 'sansContexte');
    if (!complet) defaut = 'agrégé par une version précédente';
    else if (fuseauIncompatible(lu, fuseau) !== null) defaut = 'agrégé avec un autre fuseau horaire';
    else return lu;
  }
  console.error(`ERREUR : donnees-antigravity.json ${defaut} alors que la source Antigravity est allumée : `
    + 'relancer conso-tokens aggregate ou conso-tokens update');
  process.exit(1);
}

async function main(argv) {
  let opts;
  try {
    opts = lireOptionsExporter(argv);
  } catch (e) {
    console.error(`conso-tokens export : ${e.message}\n\n${AIDE}`);
    process.exit(2);
  }
  if (opts.aide) {
    console.log(AIDE);
    return;
  }

  // Import dynamique après --help : config.mjs crée DONNEES sur le disque dès son chargement
  const {
    DONNEES, RESETS, RESETS_PRECIS, FORFAITS, TROUS, REMISE_A_ZERO, OBJECTIF_CONTEXTE, FUSEAU, ici, MODE,
    PROMOTIONS, CREDITS_FABLE, ANTIGRAVITY,
  } = await import('./lib/config.mjs');

  const donnees = JSON.parse(readFileSync(join(DONNEES, 'donnees.json'), 'utf8'));
  if (formatAncien(donnees)) {
    console.error('ERREUR : donnees.json vient d\'une ancienne version d\'agreger.mjs (champs par jour, '
      + 'compteur des réponses sans tarif par dossier, jour des sessions ou segments de reset absents) : '
      + 'relancer node agreger.mjs');
    process.exit(1);
  }
  const ancienCycle = cycleIncompatible(donnees, REMISE_A_ZERO);
  if (ancienCycle) {
    const nouveauCycle = `${REMISE_A_ZERO.jour} ${REMISE_A_ZERO.heureUTC} UTC`;
    console.error(
      `ERREUR : donnees.json a été agrégé avec un autre cycle de reset (${ancienCycle} ≠ ${nouveauCycle}) : `
      + 'relancer conso-tokens aggregate ou conso-tokens update',
    );
    process.exit(1);
  }
  const ancienFuseau = fuseauIncompatible(donnees, FUSEAU);
  if (ancienFuseau !== null) {
    console.error(
      `ERREUR : donnees.json a été agrégé avec un autre fuseau horaire (${ancienFuseau} ≠ ${FUSEAU}) : `
      + 'relancer conso-tokens aggregate ou conso-tokens update',
    );
    process.exit(1);
  }
  if (promotionsIncompatibles(donnees, PROMOTIONS)) {
    console.error('ERREUR : donnees.json a été agrégé avec d\'autres promotions que config.local.json : '
      + 'relancer conso-tokens aggregate ou conso-tokens update');
    process.exit(1);
  }
  if (creditsFableIncompatibles(donnees, CREDITS_FABLE)) {
    console.error('ERREUR : donnees.json a été agrégé avec d\'autres périodes fableCredits que config.local.json : '
      + 'relancer conso-tokens aggregate ou conso-tokens update');
    process.exit(1);
  }

  const donneesAntigravity = lireAntigravity(DONNEES, ANTIGRAVITY, FUSEAU);

  const sortie = join(DONNEES, 'export');
  mkdirSync(sortie, { recursive: true });
  // Un seul « maintenant » pour l'export et ses contrôles : sinon, autour de la remise à zéro hebdo, ils pourraient
  // voir deux semaines différentes
  const maintenant = Date.now();

  const { tables, series, inconnus } = construireTables(donnees, {
    cycle: REMISE_A_ZERO, resets: RESETS, resetsPrecis: RESETS_PRECIS, forfaits: FORFAITS, trous: TROUS, maintenant,
    objectifContexte: OBJECTIF_CONTEXTE, fuseau: FUSEAU,
  });
  const tablesAntigravity = donneesAntigravity ? construireTablesAntigravity(donneesAntigravity) : {};
  const toutes = { ...tables, ...tablesAntigravity };
  for (const [nom, rows] of Object.entries(toutes)) {
    ecrireAtomique(join(sortie, `${nom}.json`), JSON.stringify(rows));
  }
  // Manifeste : noms des tables écrites à ce passage, triés ; le serveur local et la procédure de maj s'en servent
  ecrireAtomique(join(sortie, '_tables.json'), JSON.stringify(Object.keys(toutes).sort()));
  // Source éteinte depuis : ses anciennes tables ne doivent plus être servies (retirées après le manifeste, qui ne les
  // cite déjà plus)
  for (const f of readdirSync(sortie)) {
    if (f.endsWith(`${SUFFIXE}.json`) && !Object.hasOwn(toutes, f.slice(0, -'.json'.length))) rmSync(join(sortie, f));
  }
  console.log(Object.entries(toutes).map(([nom, rows]) => `${nom}: ${rows.length}`).join(', '), '->', sortie);
  if (inconnus.length) {
    console.log(`Info : modèle(s) hors de GROUPES, chacun en série à part sur la page : ${inconnus.join(', ')}`);
  }

  let version = '';
  try { version = String(JSON.parse(readFileSync(join(ici, 'package.json'), 'utf8')).version ?? ''); } catch {}
  const fichierHtml = join(DONNEES, 'dashboard.html');
  ecrireAtomique(fichierHtml, construireHtmlAutonome({ dossierPage: join(ici, 'page'), tables: toutes, version }));
  console.log('dashboard ->', fichierHtml);

  // Les contrôles n'empêchent pas l'export (code de retour 0) ; la ligne « CONTRÔLES : … » est à citer telle quelle
  const { debutSemaine } = fabriquer(REMISE_A_ZERO);
  const controles = controler(donnees, tables, { maintenant, groupes: series, debutSemaine, fuseau: FUSEAU });
  if (donneesAntigravity) {
    const autres = controlerAntigravity(donneesAntigravity, tablesAntigravity, donnees.sessions.map(s => s.id));
    for (const niveau of ['anomalies', 'aVerifier']) controles[niveau].push(...autres[niveau]);
  }
  console.log(rapport(controles));
  // Paquet installé : pas de dépôt à protéger, et git -C remonterait au dépôt d'un projet hôte
  if (MODE === 'clone') for (const ligne of etatDepot(ici)) console.log(ligne);
}

function estScriptPrincipal(url) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(url);
  }
}

if (estScriptPrincipal(import.meta.url)) await main(process.argv.slice(2));
