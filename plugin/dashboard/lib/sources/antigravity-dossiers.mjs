// Dossier et conversation parente de chaque conversation Antigravity (#130) : ses transcripts ne les donnent pas.
// Source : la base conversation_summaries.db d'Antigravity, puis ce que l'archive sait, puis l'index du mod sonar.
// La base contient aussi les titres et des extraits des conversations : trois colonnes seulement sont demandées, et
// elle n'est jamais copiée (ce serait dupliquer ce texte). Rien n'est écrit sous ~/.gemini.
import { existsSync, readFileSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APPLIS } from './antigravity.mjs';
import { enregistrer } from './parcours.mjs';

const REQUETE = 'SELECT conversation_id, parent_conversation_id, workspace_uris FROM conversation_summaries';
const INCONNUE = { dossiers: [], parent: null };

// Tient lieu de clé de dossier. Jamais null, qui veut dire « Cowork » dans agregats.mjs
export const SANS_DOSSIER = 'Antigravity (sans dossier)';

const LECTEUR_WINDOWS = /^[a-z]:[\\/]/i;
const CHEMIN_ABSOLU = /^(?:[a-z]:)?[\\/]/i;
const URI_WINDOWS = /^file:\/\/(?:\/[a-z](?::|%3A)(?:\/|$)|[^/])/i;

const texte = v => (typeof v === 'string' && v ? v : null);

// Une seule écriture par dossier : Antigravity note le même disque « c%3A » ou « C: » selon l'appli
function normaliser(chemin) {
  const net = LECTEUR_WINDOWS.test(chemin) ? win32.normalize(chemin) : chemin;
  return net.replace(/(?<=[^\\/:])[\\/]+$/, '').replace(/^[a-z]:/, lecteur => lecteur.toUpperCase());
}

// URI file: → chemin, ou null. Windows ou non se décide sur l'URI, pas sur le système qui la lit : fileURLToPath
// donnerait sinon « /c:/… » sous Linux.
export function dossierDeLUri(uri) {
  if (!texte(uri) || !/^file:/i.test(uri)) return null;
  try {
    const { href } = new URL(uri); // « localhost » y est retiré : ce n'est pas un partage réseau
    return normaliser(fileURLToPath(href, { windows: URI_WINDOWS.test(href) }));
  } catch { // URI mal formée : comptée par l'appelant, jamais affichée
    return null;
  }
}

// Colonne workspace_uris : tableau JSON d'URI, ou texte vide sans dossier → { dossiers, illisibles }
export function dossiersDesUris(brut) {
  if (brut === null || brut === '') return { dossiers: [], illisibles: 0 };
  let uris;
  try {
    uris = JSON.parse(brut);
  } catch { // le message de JSON.parse cite le texte lu : jamais affiché
    uris = null;
  }
  if (!Array.isArray(uris)) return { dossiers: [], illisibles: 1 };
  const chemins = uris.map(dossierDeLUri);
  const lus = chemins.filter(chemin => chemin !== null);
  return { dossiers: [...new Set(lus)], illisibles: chemins.length - lus.length };
}

// Paramètres d'ouverture qui ne créent ni ne modifient aucun fichier à côté de la base, ou null s'il n'y en a pas de
// sûrs (essayé le 22/12/2026) :
// - -wal et -shm présents (appli ouverte, ou arrêtée brutalement) : lecture seule, sinon les conversations récentes
//   manquent. Sans readonly_shm, SQLite écrirait dans -shm même en lecture seule ;
// - aucun des deux (appli fermée) : immutable, sinon SQLite les crée ;
// - un seul : aucun mode ne lit tout sans créer l'autre.
function modeOuverture(base) {
  const wal = existsSync(`${base}-wal`);
  if (wal !== existsSync(`${base}-shm`)) return null;
  return wal ? 'mode=ro&readonly_shm=1' : 'mode=ro&immutable=1';
}

function lireLignes(base, DatabaseSync) {
  const mode = modeOuverture(base);
  if (!mode) throw new Error('un seul des fichiers -wal et -shm est présent');
  const db = new DatabaseSync(`${pathToFileURL(base).href}?${mode}`, { readOnly: true });
  try {
    return db.prepare(REQUETE).all();
  } finally {
    db.close();
  }
}

// Bases des trois applis → { lues: Map conversation → { dossiers, parent }, bases: nombre de bases lues }. Celle du
// bureau passe d'abord : elle connaît aussi les conversations du CLI. Une base illisible est signalée et sautée.
async function lireBases(maison) {
  const lues = new Map();
  const presentes = APPLIS.map(appli => join(maison, '.gemini', appli, 'conversation_summaries.db')).filter(existsSync);
  if (!presentes.length) return { lues, bases: 0 };
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    console.error('ATTENTION : Antigravity : node:sqlite absent de ce Node.js, base des conversations non lue '
      + '(mettre Node.js à jour)');
    return { lues, bases: 0 };
  }
  let bases = 0;
  let illisibles = 0;
  for (const base of presentes) {
    try {
      for (const ligne of lireLignes(base, DatabaseSync)) {
        const id = texte(ligne.conversation_id);
        if (!id) continue;
        const precedente = lues.get(id) ?? INCONNUE;
        const colonne = dossiersDesUris(ligne.workspace_uris);
        const parent = texte(ligne.parent_conversation_id);
        illisibles += colonne.illisibles;
        lues.set(id, {
          dossiers: precedente.dossiers.length ? precedente.dossiers : colonne.dossiers,
          parent: precedente.parent ?? (parent === id ? null : parent),
        });
      }
      bases++;
    } catch (e) {
      console.error(`ATTENTION : base des conversations Antigravity non lue : ${base} (${e.message})`);
    }
  }
  if (illisibles) {
    console.error(`ATTENTION : Antigravity : ${illisibles} adresse(s) de dossier illisible(s) dans la base, `
      + 'ignorée(s)');
  }
  return { lues, bases };
}

// Index du mod sonar (une ligne par changement de dossier) → Map conversation → dernier dossier noté. Absent : aucun.
function lireIndexSonar(maison) {
  const dossierSonar = process.env.SONAR_DATA_DIR?.trim();
  const fichier = join(dossierSonar || join(maison, '.gemini', 'sonar'), 'sessions-index.jsonl');
  const index = new Map();
  let contenu;
  try {
    contenu = readFileSync(fichier, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') {
      console.error(`ATTENTION : index sonar des conversations illisible, ignoré : ${fichier} (${e.message})`);
    }
    return index;
  }
  let illisibles = 0;
  for (const ligne of contenu.split('\n')) {
    if (!ligne.trim()) continue;
    let o;
    try {
      o = JSON.parse(ligne);
    } catch {
      o = null;
    }
    const id = texte(o?.conversationId), dossier = texte(o?.cwd);
    if (id && dossier && CHEMIN_ABSOLU.test(dossier)) index.set(id, normaliser(dossier));
    else illisibles++;
  }
  if (illisibles) {
    console.error(`ATTENTION : index sonar des conversations : ${illisibles} ligne(s) illisible(s) ignorée(s)`);
  }
  return index;
}

// Un dossier déjà connu passe avant l'index : il vient en général de la base, plus sûre, et un passage où elle est
// illisible ne doit pas le changer
function choisirDossiers(deLaBase, deLIndex, connus) {
  if (deLaBase.length) return deLaBase;
  if (connus.length) return connus;
  return deLIndex ? [deLIndex] : [];
}

// Complète la table conversations de l'archive : Map conversation → { dossiers, parent }. Un dossier ou un parent connu
// n'est jamais effacé, seulement remplacé par celui de la base. Rend { modifiee, bases }.
export async function actualiserConversations(conversations, maison) {
  const { lues, bases } = await lireBases(maison);
  const index = lireIndexSonar(maison);
  let modifiee = false;
  for (const id of new Set([...lues.keys(), ...index.keys()])) {
    const lue = lues.get(id) ?? INCONNUE;
    const connue = conversations.get(id) ?? INCONNUE;
    const valeur = {
      dossiers: choisirDossiers(lue.dossiers, index.get(id), connue.dossiers), parent: lue.parent ?? connue.parent,
    };
    if (enregistrer(conversations, id, valeur)) modifiee = true;
  }
  return { modifiee, bases };
}

// Même clé que Claude Code pour ses dossiers de journaux (« C--Users-moi-projet ») : un même dossier porte le même nom
// dans les deux outils, et renameProjects comme projectPattern s'appliquent sans réglage de plus.
const cleDuDossier = dossier => dossier.replace(/[^A-Za-z0-9]/g, '-');

// Conversation d'origine, en remontant les parents ; une boucle dans la base n'est parcourue qu'une fois
function conversationPrincipale(id, conversations) {
  const vues = new Set([id]);
  let courante = id;
  for (;;) {
    const parent = conversations.get(courante)?.parent;
    if (!parent || vues.has(parent)) return courante;
    vues.add(parent);
    courante = parent;
  }
}

// Réponses de l'archive → copies avec session, sousAgent, agent, cleProjet et projet (mêmes champs que Claude Code).
// Refait à chaque passage et jamais archivé : le dossier peut arriver après un transcript qui ne sera plus relu, et les
// règles de nommage restent rétroactives. Plusieurs dossiers : le premier compte, sinon la réponse serait comptée deux
// fois.
export function rattacher(reponses, conversations, nomProjet) {
  return [...reponses].map(reponse => {
    const id = reponse.conversation;
    const { dossiers, parent } = conversations.get(id) ?? INCONNUE;
    const cleProjet = dossiers.length ? cleDuDossier(dossiers[0]) : SANS_DOSSIER;
    return {
      ...reponse, session: conversationPrincipale(id, conversations), sousAgent: parent !== null,
      agent: parent === null ? null : id, cleProjet, projet: nomProjet(cleProjet),
    };
  });
}
