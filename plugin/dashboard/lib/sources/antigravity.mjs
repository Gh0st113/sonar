// Source Antigravity (#130) : lit les transcripts de Google Antigravity (bureau, IDE et CLI agy) et range leurs
// compteurs dans les Map de archive-antigravity.json, à côté de Claude Code et jamais mélangés avec lui.
// Des transcripts, seuls le type, le numéro et l'heure de l'étape, le modèle et les compteurs de jetons sont gardés,
// jamais le contenu des conversations (content, thinking, tool_calls, error). Rien n'est écrit sous ~/.gemini.
import { lstatSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { enregistrer, memeObjet } from './parcours.mjs';

export const APPLIS = ['antigravity', 'antigravity-cli', 'antigravity-ide'];
// Au même endroit, transcript_full.jsonl et chunks/ répètent les mêmes réponses : les lire compterait tout deux fois
const TRANSCRIPT = ['.system_generated', 'logs', 'transcript.jsonl'];

// Compteur de l'archive → champ du transcript. input_tokens ne contient pas les jetons lus en cache (constaté le
// 22/12/2026 : la lecture du cache le dépasse souvent). Les deux derniers champs sont facultatifs, jamais vus à cette
// date : lus s'ils apparaissent un jour.
const CHAMPS = {
  entree: 'input_tokens', lectureCache: 'cache_read_tokens', sortie: 'output_tokens',
  ecritureCache: 'cache_creation_tokens', reflexion: 'thinking_tokens',
};
// Sans équivalent dans un transcript : toujours « non fournis »
const SANS_CHAMP = { ecriture5m: null, ecriture1h: null };
const COMPTEURS = [...Object.keys(CHAMPS), ...Object.keys(SANS_CHAMP)];

// Type d'étape → Map de l'archive. CHECKPOINT (compactage) porte souvent des jetons mais aucun modèle, donc aucun prix
// sûr : rangé à part, il ne peut pas entrer dans les totaux des réponses.
const TABLES = new Map([['PLANNER_RESPONSE', 'reponses'], ['CHECKPOINT', 'compactages']]);
// Tri avant JSON.parse : les autres lignes (messages, outils) ne sont pas décodées. Dans un texte cité, les guillemets
// sont échappés et ne correspondent pas.
const LIGNE_UTILE = /"(?:PLANNER_RESPONSE|CHECKPOINT|\w+_tokens)"/;
const HORODATAGE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
const ILLISIBLE = { illisible: true };

const horodate = ts => typeof ts === 'string' && HORODATAGE.test(ts) && Number.isFinite(Date.parse(ts));
// Compteur absent ou invalide : null (« non fourni »), jamais 0, qui voudrait dire « aucun jeton »
const compteur = v => (Number.isInteger(v) && v >= 0 ? v : null);

// Une ligne de transcript → { table, cle, valeur }, { illisible: true }, ou null si elle ne porte aucun compteur.
// Clé : conversation, numéro et heure de l'étape. Le numéro seul ne suffit pas : Antigravity le réemploie parfois pour
// une autre réponse, à une autre heure.
export function etapeDeLaLigne(ligne, conversation) {
  if (!LIGNE_UTILE.test(ligne)) return null;
  let o;
  try {
    o = JSON.parse(ligne);
  } catch { // le message de JSON.parse cite la ligne : jamais affiché
    return ILLISIBLE;
  }
  const table = TABLES.get(o?.type);
  if (!table) {
    // Des jetons sur un autre type d'étape : format modifié ? Compté illisible plutôt que perdu en silence
    return Object.values(CHAMPS).some(champ => compteur(o?.[champ]) !== null) ? ILLISIBLE : null;
  }
  if (!Number.isInteger(o.step_index) || !horodate(o.created_at)) return ILLISIBLE;
  return {
    table,
    cle: `${conversation}:${o.step_index}:${o.created_at}`,
    valeur: {
      ts: o.created_at, conversation, modele: typeof o.model === 'string' && o.model ? o.model : null,
      ...Object.fromEntries(Object.entries(CHAMPS).map(([nom, champ]) => [nom, compteur(o[champ])])), ...SANS_CHAMP,
    },
  };
}

// Deux lectures de la même clé : la plus grande sortie gagne (une réponse réécrite grandit), à égalité la plus récente
function plusLongue(precedente, valeur) {
  const garde = (valeur.sortie ?? -1) >= (precedente.sortie ?? -1) ? valeur : precedente;
  return precedente.ambigue || valeur.ambigue ? { ...garde, ambigue: true } : garde;
}

// Même numéro, même seconde et compteurs différents dans un transcript : réponse réécrite ou deux réponses, rien ne le
// dit. Une seule est comptée, marquée « ambigue » pour que chaque passage le signale.
function ajouterLue(lues, cle, valeur) {
  const precedente = lues.get(cle);
  if (!precedente) {
    lues.set(cle, valeur);
    return;
  }
  const { ambigue, ...compteurs } = precedente;
  lues.set(cle, plusLongue({ ...compteurs, ambigue: ambigue || !memeObjet(compteurs, valeur) }, valeur));
}

// Transcripts présents sous ~/.gemini : [{ f, conversation }]. Une appli absente n'est pas une erreur.
function lister(maison) {
  const present = f => {
    try {
      return lstatSync(f).isFile();
    } catch (e) { // autre erreur (droits…) : gardé, parcourir la signalera
      return e.code !== 'ENOENT' && e.code !== 'ENOTDIR';
    }
  };
  return APPLIS.flatMap(appli => {
    const dossier = join(maison, '.gemini', appli, 'brain');
    try {
      return readdirSync(dossier, { withFileTypes: true })
        .filter(e => !e.isSymbolicLink())
        .map(e => ({ f: join(dossier, e.name, ...TRANSCRIPT), conversation: e.name }))
        .filter(({ f }) => present(f));
    } catch (e) {
      if (e.code !== 'ENOENT') {
        console.error(`ATTENTION : dossier Antigravity illisible, ignoré : ${dossier} (${e.message})`);
      }
      return [];
    }
  });
}

// Lit un transcript et complète les Map reponses et compactages de l'archive. Le fichier est d'abord lu en entier à
// part : relu sans changement, il redonne exactement ce qui est déjà archivé.
async function lireFichier({ f, conversation }, tables) {
  const lues = { reponses: new Map(), compactages: new Map() };
  let lignes = 0;
  let illisibles = 0;
  for (const ligne of (await readFile(f, 'utf8')).split('\n')) {
    const etape = etapeDeLaLigne(ligne, conversation);
    if (!etape) continue;
    lignes++;
    if (etape.illisible) illisibles++;
    else ajouterLue(lues[etape.table], etape.cle, etape.valeur);
  }
  let modifiee = false;
  for (const [table, etapes] of Object.entries(lues)) {
    for (const [cle, valeur] of etapes) {
      const archivee = tables[table].get(cle);
      if (enregistrer(tables[table], cle, archivee ? plusLongue(archivee, valeur) : valeur)) modifiee = true;
    }
  }
  return { lignes, illisibles, modifiee };
}

// Compteurs qu'aucune réponse ne porte : à présenter « non fourni », jamais 0. Déduits des réponses et non écrits en
// dur : la liste reste vraie si Antigravity se met à en fournir un.
const champsAbsents = reponses => COMPTEURS.filter(nom => reponses.every(r => r[nom] === null));

// Contrat d'une source (#130). costKind « equivalent » : coût au prix de l'API d'un usage compris dans un abonnement.
export const antigravity = { id: 'antigravity', costKind: 'equivalent', champsAbsents, lister, lireFichier };
