// Folder and parent conversation for each Antigravity conversation (#130): its transcripts do not include them.
// Sources: Antigravity's conversation_summaries.db, then what the archive knows, then the sonar plugin index.
// The database also holds titles and previews: only three columns are queried, and it is never copied (that would
// duplicate that text). Nothing is ever written under ~/.gemini.
import { existsSync, readFileSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APPS } from './antigravity.mjs';
import { sonarDir } from './antigravity-quotas.mjs';
import { recordEntry } from './scan.mjs';

const QUERY = 'SELECT conversation_id, parent_conversation_id, workspace_uris FROM conversation_summaries';
const UNKNOWN = { dossiers: [], parent: null };

// Stands in as folder key. Never null, which means "Cowork" in aggregates.
export const NO_FOLDER = 'Antigravity (sans dossier)';

const WINDOWS_DRIVE = /^[a-z]:[\\/]/i;
const ABSOLUTE_PATH = /^(?:[a-z]:)?[\\/]/i;
const WINDOWS_URI = /^file:\/\/(?:\/[a-z](?::|%3A)(?:\/|$)|[^/])/i;

const nonEmptyText = v => (typeof v === 'string' && v ? v : null);

// Single spelling per folder: Antigravity writes the same drive as "c%3A" or "C:" depending on the app
function normalizePath(filePath) {
  const clean = WINDOWS_DRIVE.test(filePath) ? win32.normalize(filePath) : filePath;
  return clean.replace(/(?<=[^\\/:])[\\/]+$/, '').replace(/^[a-z]:/, drive => drive.toUpperCase());
}

// file: URI -> path, or null. Windows vs POSIX is decided from the URI, not the host OS: fileURLToPath would
// otherwise produce "/c:/..." on Linux.
export function folderFromUri(uri) {
  if (!nonEmptyText(uri) || !/^file:/i.test(uri)) return null;
  try {
    const { href } = new URL(uri); // removes "localhost": it is not a network share
    return normalizePath(fileURLToPath(href, { windows: WINDOWS_URI.test(href) }));
  } catch { // malformed URI: counted by the caller, never printed
    return null;
  }
}

// workspace_uris column: JSON array of URIs, or empty text when no folder -> { folders, unreadable }
export function foldersFromUris(raw) {
  if (raw === null || raw === '') return { folders: [], unreadable: 0 };
  let uris;
  try {
    uris = JSON.parse(raw);
  } catch { // JSON.parse error message quotes the raw text: never printed
    uris = null;
  }
  if (!Array.isArray(uris)) return { folders: [], unreadable: 1 };
  const paths = uris.map(folderFromUri);
  const parsed = paths.filter(p => p !== null);
  return { folders: [...new Set(parsed)], unreadable: paths.length - parsed.length };
}

// Open parameters that neither create nor modify any file next to the database, or null if no safe mode exists
// (tested on 2026-12-22):
// - both -wal and -shm present (app open, or crashed): read-only, otherwise recent conversations are missing. Without
//   readonly_shm, SQLite would write to -shm even in read-only mode;
// - neither present (app closed): immutable, otherwise SQLite creates them;
// - only one present: no mode can read everything without creating the other.
function openMode(dbPath) {
  const wal = existsSync(`${dbPath}-wal`);
  if (wal !== existsSync(`${dbPath}-shm`)) return null;
  return wal ? 'mode=ro&readonly_shm=1' : 'mode=ro&immutable=1';
}

function readRows(dbPath, DatabaseSync) {
  const mode = openMode(dbPath);
  if (!mode) throw new Error('only one of the -wal and -shm files is present');
  const db = new DatabaseSync(`${pathToFileURL(dbPath).href}?${mode}`, { readOnly: true });
  try {
    return db.prepare(QUERY).all();
  } finally {
    db.close();
  }
}

// Databases of the three apps -> { read: Map<id, { dossiers, parent }>, databases: count read }. Desktop comes first:
// it also knows CLI conversations. An unreadable database is reported and skipped.
async function readDatabases(home) {
  const read = new Map();
  const present = APPS.map(app => join(home, '.gemini', app, 'conversation_summaries.db')).filter(existsSync);
  if (!present.length) return { read, databases: 0 };
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    console.error('WARNING: Antigravity: node:sqlite missing from this Node.js, conversations database not read '
      + '(update Node.js)');
    return { read, databases: 0 };
  }
  let databases = 0;
  let unreadable = 0;
  for (const dbPath of present) {
    try {
      for (const row of readRows(dbPath, DatabaseSync)) {
        const id = nonEmptyText(row.conversation_id);
        if (!id) continue;
        const previous = read.get(id) ?? UNKNOWN;
        const column = foldersFromUris(row.workspace_uris);
        const parent = nonEmptyText(row.parent_conversation_id);
        unreadable += column.unreadable;
        read.set(id, {
          dossiers: previous.dossiers.length ? previous.dossiers : column.folders,
          parent: previous.parent ?? (parent === id ? null : parent),
        });
      }
      databases++;
    } catch (e) {
      console.error(`WARNING: Antigravity conversations database not read: ${dbPath} (${e.message})`);
    }
  }
  if (unreadable) {
    console.error(`WARNING: Antigravity: ${unreadable} unreadable folder URI(s) in database, skipped`);
  }
  return { read, databases };
}

// Sonar plugin index (one line per folder change) -> Map<conversation, last recorded folder>. Missing: empty.
function readSonarIndex(home) {
  const file = join(sonarDir(home), 'sessions-index.jsonl');
  const index = new Map();
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') {
      console.error(`WARNING: unreadable sonar conversations index, skipped: ${file} (${e.message})`);
    }
    return index;
  }
  let unreadable = 0;
  for (const line of content.split('\n')) {
    if (!line.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      obj = null;
    }
    const id = nonEmptyText(obj?.conversationId), folder = nonEmptyText(obj?.cwd);
    if (id && folder && ABSOLUTE_PATH.test(folder)) index.set(id, normalizePath(folder));
    else unreadable++;
  }
  if (unreadable) {
    console.error(`WARNING: sonar conversations index: ${unreadable} unreadable line(s) skipped`);
  }
  return index;
}

// An already-known folder beats the index: it usually came from the database, which is more reliable, and a run where
// the database is unreadable must not overwrite it.
function chooseFolders(fromDb, fromIndex, known) {
  if (fromDb.length) return fromDb;
  if (known.length) return known;
  return fromIndex ? [fromIndex] : [];
}

// Updates the archive's conversations Map: conversation -> { dossiers, parent }. A known folder or parent is never
// erased, only replaced by the database's value. Returns { modified, databases }.
export async function refreshConversations(conversations, home) {
  const { read, databases } = await readDatabases(home);
  const index = readSonarIndex(home);
  let modified = false;
  for (const id of new Set([...read.keys(), ...index.keys()])) {
    const fromDb = read.get(id) ?? UNKNOWN;
    const known = conversations.get(id) ?? UNKNOWN;
    const value = {
      dossiers: chooseFolders(fromDb.dossiers, index.get(id), known.dossiers),
      parent: fromDb.parent ?? known.parent,
    };
    if (recordEntry(conversations, id, value)) modified = true;
  }
  return { modified, databases };
}

// Same key as Claude Code uses for its log folders ("C--Users-me-project"): the same folder gets the same name in
// both tools, so renameProjects and projectPattern apply without extra configuration.
const folderKey = folder => folder.replace(/[^A-Za-z0-9]/g, '-');

// Root conversation by walking parent links; a cycle in the database is traversed only once
function rootConversation(id, conversations) {
  const seen = new Set([id]);
  let current = id;
  for (;;) {
    const parent = conversations.get(current)?.parent;
    if (!parent || seen.has(parent)) return current;
    seen.add(parent);
    current = parent;
  }
}

// Archive responses -> copies with session, sousAgent, agent, cleProjet and projet (same fields as Claude Code).
// Recomputed on every run and never archived: the folder may arrive after a transcript that won't be re-read, and
// naming rules stay retroactive. Multiple folders: the first one wins so the answer is never double-counted.
export function attachConversations(responses, conversations, projectName) {
  return [...responses].map(response => {
    const id = response.conversation;
    const { dossiers, parent } = conversations.get(id) ?? UNKNOWN;
    const cleProjet = dossiers.length ? folderKey(dossiers[0]) : NO_FOLDER;
    return {
      ...response, session: rootConversation(id, conversations), sousAgent: parent !== null,
      agent: parent === null ? null : id, cleProjet, projet: projectName(cleProjet),
    };
  });
}
