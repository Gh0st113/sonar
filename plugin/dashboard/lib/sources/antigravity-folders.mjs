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

/** Stands in as folder key; never null, which means "Cowork" in aggregates. */
export const NO_FOLDER = 'Antigravity (sans dossier)';

const WINDOWS_DRIVE = /^[a-z]:[\\/]/i;
const ABSOLUTE_PATH = /^(?:[a-z]:)?[\\/]/i;
const WINDOWS_URI = /^file:\/\/(?:\/[a-z](?::|%3A)(?:\/|$)|[^/])/i;

const nonEmptyText = v => (typeof v === 'string' && v ? v : null);

/**
 * Normalizes a folder path to a single spelling: Antigravity writes the same drive as `c%3A` or `C:` depending on the
 * app.
 * @param {string} filePath raw folder path
 * @returns {string} normalized path
 */
function normalizePath(filePath) {
  const clean = WINDOWS_DRIVE.test(filePath) ? win32.normalize(filePath) : filePath;
  return clean.replace(/(?<=[^\\/:])[\\/]+$/, '').replace(/^[a-z]:/, drive => drive.toUpperCase());
}

/**
 * Converts a `file:` URI to a normalized path, or null. Windows vs POSIX is decided from the URI rather than the host
 * OS so `fileURLToPath` does not produce `/c:/...` on Linux.
 * @param {string} uri candidate `file:` URI
 * @returns {string | null} normalized folder path, or null if invalid
 */
export function folderFromUri(uri) {
  if (!nonEmptyText(uri) || !/^file:/i.test(uri)) return null;
  try {
    const { href } = new URL(uri); // removes "localhost": it is not a network share
    return normalizePath(fileURLToPath(href, { windows: WINDOWS_URI.test(href) }));
  } catch { // malformed URI: counted by the caller, never printed
    return null;
  }
}

/**
 * Parses a `workspace_uris` database column (JSON array of URIs, or empty text when no folder).
 * @param {string | null} raw raw `workspace_uris` value
 * @returns {{ folders: string[], unreadable: number }} unique parsed folder paths and count of unreadable entries
 */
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

/**
 * Picks SQLite open parameters that neither create nor modify any file next to the database, or null if no safe mode
 * exists (tested on 2026-12-22):
 * - both `-wal` and `-shm` present (app open or crashed): read-only with `readonly_shm=1`, otherwise recent
 *   conversations are missing or SQLite writes to `-shm`;
 * - neither present (app closed): `immutable=1`, otherwise SQLite creates them;
 * - only one present: no mode can read everything without creating the other.
 * @param {string} dbPath path to `conversation_summaries.db`
 * @returns {string | null} query string for SQLite URI open mode, or null if unsafe
 */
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

/**
 * Reads `conversation_summaries.db` across the three Antigravity apps (desktop first, as it also knows CLI
 * conversations). Unreadable databases are reported and skipped.
 * @param {string} home user home directory
 * @returns {Promise<{ read: Map<string, { dossiers: string[], parent: string | null }>, databases: number }>}
 *   discovered conversation metadata and count of readable databases
 */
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

/**
 * Reads the sonar plugin sessions index (one line per folder change); returns an empty Map if missing.
 * @param {string} home user home directory
 * @returns {Map<string, string>} conversation id to last recorded folder path
 */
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

/**
 * Picks folder list with precedence: database > already-known archive > sonar index, so a run where the database is
 * unreadable never overwrites a previously known database folder.
 * @param {string[]} fromDb folders from the database
 * @param {string | undefined} fromIndex folder from the sonar index
 * @param {string[]} known folders already stored in the archive
 * @returns {string[]} chosen folder paths
 */
function chooseFolders(fromDb, fromIndex, known) {
  if (fromDb.length) return fromDb;
  if (known.length) return known;
  return fromIndex ? [fromIndex] : [];
}

/**
 * Updates the archive's `conversations` Map (`conversation -> { dossiers, parent }`). A known folder or parent is
 * never erased, only replaced by the database's value.
 * @param {Map} conversations archive conversations Map updated in place
 * @param {string} home user home directory
 * @returns {Promise<{ modified: boolean, databases: number }>} whether the Map changed and how many DBs were read
 */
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

/**
 * Converts a folder path to the same key format Claude Code uses for its log folders (`C--Users-me-project`), so
 * `renameProjects` and `projectPattern` apply without extra configuration.
 * @param {string} folder normalized folder path
 * @returns {string} folder key
 */
const folderKey = folder => folder.replace(/[^A-Za-z0-9]/g, '-');

/**
 * Walks parent links to find the root conversation; a cycle in the database is traversed only once.
 * @param {string} id starting conversation identifier
 * @param {Map} conversations archive conversations Map
 * @returns {string} root conversation identifier
 */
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

/**
 * Enriches archived responses with `session`, `sousAgent`, `agent`, `cleProjet`, and `projet` (same fields as Claude
 * Code). Recomputed on every run and never archived so late-arriving folders and naming rules stay retroactive. When a
 * conversation has multiple folders, the first wins so answers are never double-counted.
 * @param {Iterable<Object>} responses archived Antigravity responses
 * @param {Map} conversations archive conversations Map
 * @param {(key: string) => string} projectName maps a folder key to a display project name
 * @returns {Object[]} enriched response copies
 */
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
