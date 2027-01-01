// Antigravity conversations: session records and index, transcript files, active conversation and workspace filter.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJsonFile, readTextFile, withLock, writeJsonFile } from './io.mjs';

const MAX_FULL_TRANSCRIPT = 16 * 1024 * 1024;
const TAIL_BYTES = 3 * 1024 * 1024;
const HEAD_BYTES = 256 * 1024;
/** Most recent sessions kept in sessions.json. */
export const MAX_SESSIONS = 50;

/** Antigravity app names holding transcripts under ~/.gemini. */
export const APPS = ['antigravity', 'antigravity-cli', 'antigravity-ide'];
const TERMINAL = 'antigravity-cli';
const DESKTOP = APPS.filter((app) => app !== TERMINAL);

/**
 * Merge the sessions read when the old per-app folders are taken over, oldest first; store limits only the file it writes.
 * @param {Array<Array<object> | undefined>} groups session lists to merge
 * @returns {object[]} sessions deduplicated by conversationId or transcriptPath, oldest first
 */
export function mergeSessions(groups) {
  return [...groups.flatMap((sessions) => sessions ?? [])
    .filter((s) => s && (s.conversationId || s.transcriptPath) && Math.abs(s.updatedAt) <= 8.64e15) // the last date JavaScript knows
    .sort((a, b) => a.updatedAt - b.updatedAt)
    .reduce((byId, s) => { const id = s.conversationId || s.transcriptPath; byId.delete(id); return byId.set(id, s); }, new Map()).values()];
}

/**
 * Reads the stored session list.
 * @param {string} dataDir sonar data directory
 * @returns {object[]} sessions from sessions.json, [] when absent or not an array
 */
export function loadSessions(dataDir) {
  const file = path.join(dataDir, 'sessions.json');
  const raw = readJsonFile(file, []);
  return Array.isArray(raw) ? raw : [];
}

/**
 * Merges one session into sessions.json under the lock, capped at MAX_SESSIONS.
 * @param {object | undefined} entry session fields; ignored without conversationId or transcriptPath
 * @param {string} dataDir sonar data directory
 */
export function recordSession(entry, dataDir) {
  if (!entry || (!entry.conversationId && !entry.transcriptPath)) return;
  const id = entry.conversationId || entry.transcriptPath;
  const given = Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== undefined && v !== ''));
  withLock(dataDir, () => {
    const cur = loadSessions(dataDir);
    const existing = cur.find((s) => (s.conversationId || s.transcriptPath) === id) ?? {};
    const rest = cur.filter((s) => (s.conversationId || s.transcriptPath) !== id);
    try {
      writeJsonFile(path.join(dataDir, 'sessions.json'), [{ ...existing, ...given, updatedAt: entry.updatedAt ?? Date.now() }, ...rest].slice(0, MAX_SESSIONS));
    } catch { /* ignore */ }
  });
}

const appOf = (transcriptPath) => /[\\/]\.gemini[\\/]([^\\/]+)[\\/]brain[\\/]/.exec(transcriptPath ?? '')?.[1];

/**
 * Append-only `~/.gemini/sonar/sessions-index.jsonl` for conso-tokens project attribution (conversationId -> cwd):
 * { ts, source: 'antigravity', app?, conversationId, cwd, transcriptPath? }. Metadata only, never conversation content.
 * A line is added only when that conversation's cwd or transcript differs from its last line.
 * @param {{ conversationId?: string, cwd?: string, transcriptPath?: string } | undefined} entry index fields
 * @param {string} dataDir sonar data directory
 * @param {number} [now] current time, in ms
 * @returns {boolean} true when a line was written
 */
export function appendSessionIndex(entry, dataDir, now = Date.now()) {
  if (!entry?.conversationId || !entry.cwd) return false;
  const file = path.join(dataDir, 'sessions-index.jsonl');
  const app = appOf(entry.transcriptPath);
  const line = {
    ts: new Date(now).toISOString(),
    source: 'antigravity',
    ...(app ? { app } : {}),
    conversationId: entry.conversationId,
    cwd: entry.cwd,
    ...(entry.transcriptPath ? { transcriptPath: entry.transcriptPath } : {}),
  };
  return withLock(dataDir, () => {
    const text = readTextFile(file) ?? '';
    const lines = text.split(/\r?\n/);
    // Same line, same time: an interrupted takeover starting again.
    if (lines.includes(JSON.stringify(line))) return false;
    // Cheap pre-filter: a line that does not name this conversation cannot match it, and parsing every line
    // of a growing index for each new conversation is the expensive part of the scan.
    const idKey = JSON.stringify(line.conversationId);
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes(idKey)) continue;
      let o;
      try {
        o = JSON.parse(lines[i]);
      } catch {
        continue;
      }
      if (o?.conversationId !== line.conversationId) continue;
      if (o.cwd === line.cwd && o.transcriptPath === line.transcriptPath) return false;
      break;
    }
    try {
      // A line cut by an interrupted write must not swallow this one.
      fs.appendFileSync(file, `${text && !text.endsWith('\n') ? '\n' : ''}${JSON.stringify(line)}\n`, { mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  }) ?? false;
}

/**
 * Cross-platform transcript reader: reads full file up to 16 MiB, else last 3 MiB (dropping truncated first line).
 * @param {string | undefined} filePath transcript path
 * @returns {{ text: string, truncated: boolean, mtimeMs: number } | undefined} text and metadata, undefined when unreadable
 */
export function readTranscriptFile(filePath) {
  if (!filePath) return undefined;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) return undefined;
    if (stat.size <= MAX_FULL_TRANSCRIPT) {
      return { text: fs.readFileSync(filePath, 'utf8'), truncated: false, mtimeMs: stat.mtimeMs };
    }
    const offset = Math.max(0, stat.size - TAIL_BYTES);
    const len = stat.size - offset;
    const buf = Buffer.allocUnsafe(len);
    const fd = fs.openSync(filePath, 'r');
    let read;
    try {
      read = fs.readSync(fd, buf, 0, len, offset);
    } finally {
      fs.closeSync(fd);
    }
    // Only the bytes actually read: the rest of an allocUnsafe buffer is old memory if the file shrank meanwhile.
    const raw = buf.toString('utf8', 0, read);
    const nl = raw.indexOf('\n');
    return { text: nl >= 0 ? raw.slice(nl + 1) : raw, truncated: true, mtimeMs: stat.mtimeMs };
  } catch {
    return undefined;
  }
}

/**
 * A sub-agent has its own transcript: it starts with a system message and holds none from the user.
 * @param {string} transcriptPath transcript file to inspect
 * @returns {boolean} true when the transcript belongs to a sub-agent
 */
function isSubAgent(transcriptPath) {
  let fd;
  try {
    fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.allocUnsafe(HEAD_BYTES);
    const head = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, HEAD_BYTES, 0));
    return JSON.parse(head.split('\n', 1)[0]).source === 'SYSTEM' && !/"type":\s*"USER_INPUT"/.test(head);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * The conversation written last in these apps, sub-agents left out.
 * @param {string} [homeDir] home directory
 * @param {string[]} [apps] app names to scan
 * @returns {{ conversationId: string, transcriptPath: string, mtimeMs: number } | undefined} latest transcript, undefined when none
 */
function discoverLatestTranscript(homeDir = os.homedir(), apps = APPS) {
  const candidates = [];
  for (const root of apps.map((app) => path.join(homeDir, '.gemini', app, 'brain'))) {
    let entries;
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of entries) {
      if (!d.isDirectory()) continue;
      const p = path.join(root, d.name, '.system_generated', 'logs', 'transcript.jsonl');
      try {
        const s = fs.statSync(p);
        if (s.isFile() && s.size > 0) {
          candidates.push({ conversationId: d.name, transcriptPath: p, mtimeMs: s.mtimeMs });
        }
      } catch { /* ignore */ }
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates.find((c) => !isSubAgent(c.transcriptPath));
}

/**
 * The conversation looked at last in Antigravity Desktop, which notes that date for each one, without the archived ones.
 * Undocumented file, so its absence is normal. It also holds the conversation's title: quoted text is dropped unread.
 * @param {string} homeDir home directory
 * @returns {{ conversationId: string, transcriptPath: string, mtimeMs: number } | undefined} last viewed conversation, undefined when none
 */
function lastViewedConversation(homeDir) {
  const viewed = [];
  for (const dir of DESKTOP.map((app) => path.join(homeDir, '.gemini', app, 'annotations'))) {
    try {
      for (const name of fs.readdirSync(dir)) {
        const file = path.join(dir, name);
        const text = (readTextFile(file) ?? '').replace(/"(?:[^"\\]|\\.)*(?:"|\\?$)|'(?:[^'\\]|\\.)*(?:'|\\?$)/gs, '');
        const [, seconds, nanos = 0] = /\blast_user_view_time[\s:]*\{\s*seconds\s*:\s*(\d+)(?:\s+nanos\s*:\s*(\d+))?/.exec(text) ?? [];
        const at = seconds * 1000 + nanos / 1e6;
        // Later than now (clock set back since): it would stay on top until that time comes.
        if (at <= Date.now() && !/\barchived\s*:\s*true/.test(text)) viewed.push({ conversationId: path.parse(name).name, at, file });
      }
    } catch { /* not this app */ }
  }
  // A switch gives the conversation left and the one opened the same date; the one opened is saved last.
  const savedAt = ({ file }) => {
    try {
      return fs.statSync(file).mtimeMs;
    } catch {
      return 0;
    }
  };
  viewed.sort((a, b) => b.at - a.at || savedAt(b) - savedAt(a));
  for (const { conversationId, at } of viewed) {
    const transcriptPath = findTranscriptBySessionId(conversationId, homeDir);
    if (transcriptPath) return { conversationId, transcriptPath, mtimeMs: Math.max(at, fs.statSync(transcriptPath, { throwIfNoEntry: false })?.mtimeMs ?? 0) };
  }
  return undefined;
}

/**
 * The panel lives in Desktop and follows it. /sonar can also be typed in a terminal: the one in the folder it names, else the latest.
 * @param {string} homeDir home directory
 * @param {boolean} panel true when the panel is open in Desktop
 * @param {Function} isInFolder predicate: does this conversation belong to the current folder
 * @returns {{ conversationId: string, transcriptPath: string, mtimeMs: number } | undefined} the active conversation
 */
export function activeConversation(homeDir, panel, isInFolder) {
  const desktop = lastViewedConversation(homeDir) ?? discoverLatestTranscript(homeDir, DESKTOP);
  if (desktop && panel) return desktop;
  const terminal = discoverLatestTranscript(homeDir, [TERMINAL]);
  const here = [desktop, terminal].filter((c) => c && isInFolder(c));
  if (here.length === 1) return here[0];
  return desktop && !(terminal?.mtimeMs > desktop.mtimeMs) ? desktop : terminal;
}

/**
 * Finds a specific conversation's transcript across known Antigravity app directories.
 * @param {string | undefined} sessionId conversation id
 * @param {string} [homeDir] home directory
 * @returns {string | undefined} transcript path, undefined when not found
 */
export function findTranscriptBySessionId(sessionId, homeDir = os.homedir()) {
  if (!sessionId || !/^[\w-]+$/.test(sessionId)) return undefined;
  const bases = ['antigravity-cli', 'antigravity', 'antigravity-ide'];
  for (const app of bases) {
    const p = path.join(homeDir, '.gemini', app, 'brain', sessionId, '.system_generated', 'logs', 'transcript.jsonl');
    try {
      if (fs.statSync(p).isFile()) return p;
    } catch { /* ignore */ }
  }
  return undefined;
}

/**
 * Summaries of the latest sessions, as an iterator: no transcript is opened once there are enough.
 * @param {object[]} sessions recorded sessions, newest first
 * @param {boolean} terminal true for terminal sessions, false for desktop ones
 * @param {number} max maximum number of sessions to return
 * @returns {Iterator<object>} iterator of session summaries
 */
export function recentSessions(sessions, terminal, max) {
  return sessions.values()
    .filter((s) => (appOf(s.transcriptPath) === TERMINAL) === terminal && !isSubAgent(s.transcriptPath)).take(max)
    .map((s) => ({
      conversationId: s.conversationId,
      repoName: s.cwd ? path.basename(s.cwd) : undefined,
      modelName: s.modelName,
      updatedAt: s.updatedAt,
      terminal,
    }));
}
