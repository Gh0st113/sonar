// Génère tarifs.json depuis la page Pricing officielle (13/11) : node maj-tarifs.mjs [--page fichier.md]
// À lancer à la main quand un modèle sort ou change de prix ; agreger.mjs lit ensuite tarifs.json (pas de réseau à chaque mise à jour).
// Lit le tableau de la section « Model pricing », colonnes repérées par leur en-tête (pas par position).
// Écrit [entrée, sortie, lecture cache] par modèle (même forme que INTEGRES de lib/tarifs.mjs) et les paliers « prompts over N tokens ».
// Au moindre doute (colonne inconnue, prix illisible, doublon, palier non reconnu, écriture cache hors 1,25 × / 2 ×,
// que calcule lib/tarifs.mjs) : erreur, code de retour 1, et l'ancien tarifs.json reste en place (relu par DeepSeek le 13/11).
import { readFileSync, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join, dirname, resolve, relative, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { choisirBase, racineSonar, refusDansDepot } from './lib/reglages.mjs';
import { ecrireAtomique, relatifReel } from './lib/fichiers.mjs';
import { tarifValide, palierValide } from './lib/tarifs.mjs';

const estObjet = v => v !== null && typeof v === 'object' && !Array.isArray(v);

const AIDE = `Usage : conso-tokens prices [--page <fichier>]

  --page <fichier>  lit une copie locale de la page Pricing au lieu du réseau
  --help, -h        affiche cette aide`;

export function lireOptionsTarifs(argv) {
  let page = null;
  let pageVue = false;
  let aide = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { aide = true; continue; }
    if (a === '--page') {
      if (pageVue) throw new Error('--page ne peut être donné qu’une fois');
      const val = argv[++i];
      if (!val || val.startsWith('-')) throw new Error('--page : fichier manquant');
      page = val;
      pageVue = true;
      continue;
    }
    throw new Error(`option inconnue « ${a} »`);
  }
  return { page, aide };
}

const URL_PAGE = 'https://platform.claude.com/docs/en/about-claude/pricing.md';
export const DELAI_TELECHARGEMENT_MS = 15_000;
const COLONNES = { entree: /^base input/i, ec5: /^5m cache write/i, ec1: /^1h cache write/i, lecture: /^cache hits/i, sortie: /^output/i };

const nettoyer = c => c.replace(/<sup>.*?<\/sup>/gi, '').replace(/<[^>]*>/g, '').replace(/\*\*/g, '').trim();
export function lireTarifs(md) {
  const debut = md.indexOf('## Model pricing');
  if (debut < 0) throw new Error('section « Model pricing » introuvable');
  const fin = md.indexOf('\n## ', debut + 5);
  const lignes = md.slice(debut, fin < 0 ? undefined : fin).split('\n').map(l => l.trim()).filter(l => l.startsWith('|'));
  const cellules = l => l.replace(/^\||\|$/g, '').split('|').map(nettoyer);
  if (lignes.length < 3) throw new Error('tableau « Model pricing » introuvable');
  // En-tête : 1re colonne = modèle, puis chaque colonne attendue exactement une fois
  const tete = cellules(lignes[0]), pos = {};
  if (!/^model$/i.test(tete[0])) throw new Error(`1re colonne « ${tete[0]} » au lieu de « Model »`);
  tete.slice(1).forEach((t, i) => {
    const k = Object.keys(COLONNES).find(k => COLONNES[k].test(t));
    if (!k) throw new Error(`colonne inconnue : « ${t} »`);
    if (k in pos) throw new Error(`colonne en double : « ${t} »`);
    pos[k] = i + 1;
  });
  for (const k of Object.keys(COLONNES)) if (!(k in pos)) throw new Error(`colonne manquante : ${k}`);
  const prix = c => { const m = c.match(/^\$\s*([\d.]+)\s*\/\s*MTok/i); return m ? Number(m[1]) : NaN; };
  const tarifs = {}, paliers = {}, bases = new Set();
  for (const l of lignes.slice(2)) { // ligne 1 = séparateur « :--- »
    const cols = cellules(l);
    if (cols.length !== tete.length) throw new Error(`ligne à ${cols.length} colonnes au lieu de ${tete.length} : ${cols[0]}`);
    const p = Object.fromEntries(Object.entries(pos).map(([k, i]) => [k, prix(cols[i])]));
    if (!Object.values(p).every(v => Number.isFinite(v) && v >= 0)) throw new Error(`prix illisible : ${cols[0]}`);
    if (Math.abs(p.ec5 - 1.25 * p.entree) > 1e-9 || Math.abs(p.ec1 - 2 * p.entree) > 1e-9)
      throw new Error(`${cols[0]} : écriture cache ${p.ec5} / ${p.ec1} ≠ 1,25 × / 2 × l'entrée ${p.entree} (lib/tarifs.mjs ne sait pas la calculer)`);
    // « Claude Haiku 5.5 (for prompts over 100,000 tokens) » → palier ; « (retired…) », « ([limited…]) » → retirés du nom
    const nom = cols[0].replace(/^Claude\s+/, '').replace(/\s*\(.*$/, '').trim();
    if (!/^[A-Z][a-z]+ \d+(\.\d+)?$/.test(nom)) throw new Error(`nom de modèle inattendu : « ${cols[0]} »`);
    const parenth = cols[0].match(/\(([^)]*prompts?[^)]*)\)/i)?.[1];
    const tarif = [p.entree, p.sortie, p.lecture];
    if (parenth && /\bover\b/i.test(parenth)) {
      const s = parenth.match(/over ([\d,]+) tokens/i);
      if (!s) throw new Error(`palier non reconnu : « ${cols[0]} »`);
      if (paliers[nom]) throw new Error(`deux paliers pour ${nom}`);
      paliers[nom] = { seuil: Number(s[1].replaceAll(',', '')), tarif };
    } else if (parenth && !/\bup to\b/i.test(parenth)) throw new Error(`mention de prompts non reconnue : « ${cols[0]} »`);
    else {
      if (bases.has(nom)) throw new Error(`modèle en double : ${nom}`);
      bases.add(nom); tarifs[nom] = tarif;
    }
  }
  for (const m of Object.keys(paliers)) if (!tarifs[m]) throw new Error(`palier sans tarif de base : ${m}`);
  if (Object.keys(tarifs).length < 5) throw new Error(`seulement ${Object.keys(tarifs).length} modèles lus : forme de la page changée ?`);
  return { tarifs, paliers };
}

export async function telechargerPage(
  url = URL_PAGE,
  { delaiMs = DELAI_TELECHARGEMENT_MS, recuperer = fetch } = {},
) {
  try {
    const r = await recuperer(url, { signal: AbortSignal.timeout(delaiMs) });
    if (!r.ok) throw new Error(`page Pricing : HTTP ${r.status}`);
    return await r.text();
  } catch (e) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
      throw new Error(`délai de téléchargement dépassé (${delaiMs} ms) pour la page Pricing`);
    }
    throw e;
  }
}

function lirePageLocale(chemin) {
  try { return readFileSync(chemin, 'utf8'); }
  catch (e) {
    if (e?.code === 'ENOENT') throw new Error(`fichier introuvable : ${chemin}`);
    throw e;
  }
}

export async function majTarifs({
  page = null,
  dossier,
  livre = null,
  url = URL_PAGE,
  delaiMs = DELAI_TELECHARGEMENT_MS,
  recuperer = fetch,
} = {}) {
  const sortie = join(dossier, 'tarifs.json');
  const texte = page ? lirePageLocale(page) : await telechargerPage(url, { delaiMs, recuperer });
  const { tarifs, paliers } = lireTarifs(texte);
  // Modèle retiré de la page : tarif de base et palier sont gardés (sinon son historique tomberait à 0 $ ou au tarif
  // bas), depuis le même ancien fichier pour ne pas mélanger tarifs de sortie et paliers du fichier livré.
  let avantTarifs = {};
  let avantPaliers = {};
  for (const f of [...new Set([sortie, livre].filter(Boolean))]) {
    try {
      const lu = JSON.parse(readFileSync(f, 'utf8'));
      if (!estObjet(lu)) continue;
      avantTarifs = estObjet(lu.tarifs) ? lu.tarifs : {};
      avantPaliers = estObjet(lu.paliers) ? lu.paliers : {};
      break;
    } catch {}
  }
  const partis = Object.keys(avantTarifs).filter(m => !tarifs[m] && tarifValide(avantTarifs[m]));
  for (const m of partis) {
    tarifs[m] = [...avantTarifs[m]];
    if (palierValide(avantPaliers[m])) {
      paliers[m] = { seuil: avantPaliers[m].seuil, tarif: [...avantPaliers[m].tarif] };
    }
  }
  mkdirSync(dossier, { recursive: true });
  const contenu = JSON.stringify({ source: url, luLe: new Date().toISOString(), tarifs, paliers }, null, 1);
  ecrireAtomique(sortie, contenu);
  return { sortie, tarifs, paliers, partis };
}

// Lancé directement (pas importé par un test)
function estScriptPrincipal(url) {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url)); }
  catch { return resolve(process.argv[1]) === fileURLToPath(url); }
}

if (estScriptPrincipal(import.meta.url)) {
  let opts;
  try { opts = lireOptionsTarifs(process.argv.slice(2)); }
  catch (e) { console.error(`conso-tokens prices : ${e.message}\n\n${AIDE}`); process.exit(2); }
  if (opts.aide) { console.log(AIDE); process.exit(0); }

  try {
    // Écrit dans le dossier de base (issue #19 : jamais dans le paquet installé). Sans config.mjs :
    // la mise à jour des tarifs ne dépend pas de config.local.json et ne crée pas le dossier des données.
    const ici = dirname(fileURLToPath(import.meta.url));
    const { mode, base, force } = choisirBase({
      ici, existe: existsSync, env: process.env, maison: homedir(), joindre: join,
    });
    const dossier = resolve(base);
    const livre = join(ici, 'tarifs.json');
    const rel = relative(ici, dossier);
    const racine = racineSonar({ ici, existe: existsSync, joindre: join });
    if (racine !== null) {
      const refus = refusDansDepot({
        racine, ici, chemin: dossier, relatif: relatifReel, reglages: true,
        origine: force ? 'CONSO_TOKENS_DIR' : 'dossier des réglages',
      });
      if (refus) throw new Error(refus);
    } else if (mode === 'paquet' && !rel.startsWith('..') && !isAbsolute(rel)) {
      throw new Error(
        `CONSO_TOKENS_DIR (${dossier}) est dans le dossier du paquet installé (${ici}) : `
        + "une mise à jour l'effacerait.",
      );
    }
    const { sortie, tarifs, paliers, partis } = await majTarifs({ page: opts.page, dossier, livre });
    console.log(`${Object.keys(tarifs).length} modèles, ${Object.keys(paliers).length} palier(s) -> ${sortie}`);
    console.log(Object.entries(tarifs).map(([m, [e, s, l]]) => `  ${m} : ${e} / ${s} / ${l}`).join('\n'));
    if (partis.length) console.log(`Info : absents de la page, ancien tarif gardé : ${partis.join(', ')}`);
  } catch (e) {
    console.error(`conso-tokens prices : ${e.message}`);
    process.exit(1);
  }
}
