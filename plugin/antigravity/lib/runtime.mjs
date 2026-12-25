// Node.js runtime I/O for Antigravity sonar: config/state persistence, cross-platform transcript tail,
// cached git status, cached `agy usage --json`, and optional `quota-log.jsonl` rotation.
// Zero external dependencies; never throws on missing tools or I/O errors.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(metaUrl));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(metaUrl);
  }
}

import { hostLanguage, readConfig, systemLocale } from '../../core/config.mjs';
import { parseGitStatus, repoNameOf } from '../../core/git.mjs';
import { archivePathOf } from '../../core/quota-log.mjs';
import {
  buildSonarView, detectModelGroup, estimateSessionCost, isQuotaLogText, updateLogPools, own, parseAgyTranscript, parseAgyUsage, poolReadings,
  resolveAgyQuotaLogPath, selectActiveGroup, settleUsage,
} from './agy-data.mjs';
import { isSafeLogPath } from './settings.mjs';

const execFileAsync = promisify(execFile);

// Windows looks for `git` in the working folder before PATH: a repository holding its own git.exe would get it run.
// This variable, read by Windows when a program is started, turns that off (no effect elsewhere).
process.env.NoDefaultCurrentDirectoryInExePath = '1';

const GIT_TIMEOUT_MS = 3_000;
const GIT_CACHE_MS = 5_000;
const USAGE_TIMEOUT_MS = 10_000;
const USAGE_CACHE_MS = 60_000;
const MAX_FULL_TRANSCRIPT = 16 * 1024 * 1024;
const TAIL_BYTES = 3 * 1024 * 1024;
const HEAD_BYTES = 256 * 1024;
const MAX_SESSIONS = 50;
const LOCK_STALE_MS = 10_000;

// One folder for Antigravity Desktop and the `agy` CLI: settings, sessions, caches and logs. Up to 0.10.0 each app had its
// own (`plugin_data`), so one did not see the other's settings.
const SHARED_DIR = () => path.join(os.homedir(), '.gemini', 'sonar');
const APPS = ['antigravity', 'antigravity-cli', 'antigravity-ide'];
const TERMINAL = 'antigravity-cli';
const DESKTOP = APPS.filter((app) => app !== TERMINAL);
// Independent caches live in their own small files so concurrent writers (hook, refresh, MCP server, statusLine)
// do not overwrite each other's read-modify-write. state.json keeps cachedReadings and lastCliCost.
export const USAGE_FILE = 'usage-cache.json';
const GIT_FILE = 'git-cache.json';

export function resolveDataDirArg(argv = process.argv) {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--data-dir=')) return a.slice('--data-dir='.length) || undefined;
    if (a === '--data-dir' && argv[i + 1]) return argv[i + 1];
  }
  return undefined;
}

// SONAR_DATA_DIR or --data-dir replace the shared folder (tests). A relative path, an unexpanded ${PLUGIN_DATA} or an app's
// own plugin_data folder is ignored: it would split the data again.
export function getDataDir() {
  const chosen = resolveDataDirArg() || process.env.SONAR_DATA_DIR;
  if (chosen && path.isAbsolute(chosen) && !/[\\/]plugin_data([\\/]|$)/.test(chosen)) return chosen;
  adoptOldData();
  return SHARED_DIR();
}

// Once, while the shared folder has no config.json: takes over what 0.10.0 kept per app. Settings are merged from the
// oldest file to the newest, so a small CLI file does not erase the Desktop ones. The old folders are left as they are.
// If it fails, this process sees default settings and the next one tries again.
function adoptOldData() {
  const dir = SHARED_DIR();
  const config = path.join(dir, 'config.json');
  if (fs.existsSync(config)) return;
  withLock(dir, () => {
    try {
      if (!fs.existsSync(config)) takeOver(dir, config);
    } catch { /* reported when a setting is saved */ }
  }, 1_000);
}

function takeOver(dir, config) {
  const olds = APPS.map((app) => path.join(os.homedir(), '.gemini', app, 'plugin_data', 'sonar'));
  const settings = olds.map((d) => path.join(d, 'config.json'))
    .map((file) => ({ file, at: fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0 })).sort((a, b) => a.at - b.at)
    .reduce((all, { file }) => ({ ...all, ...readOldJson(file, (v) => v && !Array.isArray(v)) }), {});
  // One entry per conversation, the newest. The shared folder may already hold some: 0.10.0 sometimes wrote there.
  const sessions = [...[dir, ...olds].flatMap((d) => readOldJson(path.join(d, 'sessions.json'), Array.isArray) ?? [])
    .filter((s) => s && (s.conversationId || s.transcriptPath) && Math.abs(s.updatedAt) <= 8.64e15) // the last date JavaScript knows
    .sort((a, b) => a.updatedAt - b.updatedAt)
    .reduce((byId, s) => { const id = s.conversationId || s.transcriptPath; byId.delete(id); return byId.set(id, s); }, new Map()).values()];
  if (sessions.length) writeJsonFile(path.join(dir, 'sessions.json'), sessions.toReversed().slice(0, MAX_SESSIONS));
  // The CLI did not see `quotaLog: true`: its conversations are missing from the index.
  if (settings.quotaLog === true) for (const s of sessions) appendSessionIndex(s, dir, s.updatedAt);
  fs.rmSync(path.join(dir, '.data-dir'), { force: true });
  // Last: this file marks the takeover as done.
  writeJsonFile(config, settings);
}

// Missing or damaged: undefined. A file that is there but cannot be read right now throws: its content is not lost.
function readOldJson(file, isValid) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return undefined;
    throw Object.assign(new Error('old data cannot be read'), { code: 'EOLDDATA' });
  }
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, ''));
    return typeof value === 'object' && isValid(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

let lockedDir;
let lockWaitMs = 200;
let hurryUntil = 0;

// How long this process waits for the lock by default: short for the status line and the panel, longer for a hook or a
// detached refresh, which have one chance to write.
export function setLockWait(ms) {
  lockWaitMs = ms;
}

// Runs `fn` alone among sonar's processes (panel server, hooks, status line) sharing `dir`, and returns its result.
// Returns undefined without running it when the lock stays taken: nothing is written unprotected. After one such failure
// the process stops waiting for a while, so a prompt is delayed only once. `fn` is synchronous.
export function withLock(dir, fn, waitMs) {
  if (lockedDir !== undefined) return fn();
  const file = path.join(dir, '.lock');
  const token = `${process.pid} ${Math.random()}`;
  ensureDir(dir);
  const end = Date.now() + (waitMs ?? (Date.now() < hurryUntil ? 0 : lockWaitMs));
  for (let denied = 0; ;) {
    try {
      fs.writeFileSync(file, token, { flag: 'wx', mode: 0o600 });
      break;
    } catch (err) {
      // Windows answers EPERM or EACCES for a file being deleted; repeated with no lock there, the folder is read-only.
      if (['EPERM', 'EACCES'].includes(err?.code) && !fs.existsSync(file)) denied += 1;
      else if (err?.code !== 'EEXIST' && !['EPERM', 'EACCES'].includes(err?.code)) return undefined;
      if (dropStaleLock(file)) continue;
      if (denied > 3 || Date.now() >= end) {
        hurryUntil = Date.now() + 2_000;
        return undefined;
      }
      pause(5 + Math.random() * 15);
    }
  }
  lockedDir = dir;
  try {
    return fn();
  } finally {
    lockedDir = undefined;
    // Only its own: a lock held too long may have been dropped and taken by another process.
    if (readTextFile(file) === token) remove(file, 3);
  }
}

// A lock older than LOCK_STALE_MS was left by a killed process. Dropping it is itself exclusive, or a second process
// that saw the same old lock could remove the new one of the first. Returns true when it is gone.
function dropStaleLock(file) {
  const guard = `${file}.stale`;
  if (!isStale(file)) return false;
  try {
    fs.writeFileSync(guard, '', { flag: 'wx', mode: 0o600 });
  } catch {
    if (isStale(guard)) remove(guard);
    return false;
  }
  if (isStale(file)) remove(file);
  remove(guard);
  return !fs.existsSync(file);
}

function isStale(file) {
  try {
    // Either way: the clock may have been set back.
    return Math.abs(Date.now() - fs.statSync(file).mtimeMs) > LOCK_STALE_MS;
  } catch {
    return false;
  }
}

function remove(file, maxRetries = 0) {
  try {
    fs.rmSync(file, { force: true, maxRetries });
  } catch { /* it goes stale */ }
}

function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function ensureDir(dirPath) {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
  } catch { /* ignore */ }
}

export function readTextFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return undefined;
  }
}

export function readJsonFile(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

export function writeFileAtomic(filePath, content) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  // On Windows, renaming over a file another process is reading fails briefly with EPERM/EACCES: retry a few times.
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, filePath);
      return;
    } catch (err) {
      if (i >= 4 || (err?.code !== 'EPERM' && err?.code !== 'EACCES')) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
      pause(25);
    }
  }
}

function writeJsonFile(filePath, obj) {
  writeFileAtomic(filePath, JSON.stringify(obj, null, 2) + '\n');
}

export function detectHostLocale() {
  let intl = '';
  try {
    intl = Intl.DateTimeFormat().resolvedOptions().locale ?? '';
  } catch { /* ignore */ }
  const sys = systemLocale(process.env.LC_ALL, process.env.LC_MESSAGES, process.env.LANG);
  return hostLanguage(intl, sys);
}

export function loadUserConfig(dataDir = getDataDir()) {
  const file = path.join(dataDir, 'config.json');
  const raw = readJsonFile(file, {});
  return raw && typeof raw === 'object' ? raw : {};
}

export function saveUserConfig(patch, dataDir = getDataDir()) {
  const saved = withLock(dataDir, () => {
    // A first setting saved before the takeover would hide the old ones for good.
    const file = path.join(dataDir, 'config.json');
    if (dataDir === SHARED_DIR() && !fs.existsSync(file)) takeOver(dataDir, file);
    const next = { ...loadUserConfig(dataDir) };
    for (const [k, v] of Object.entries(patch ?? {})) {
      if (v === undefined || v === null) delete next[k];
      else next[k] = v;
    }
    writeJsonFile(file, next);
    return next;
  }, 1_000);
  // The user asked for this change: say it was not saved.
  if (!saved) throw Object.assign(new Error('settings are locked'), { code: 'EBUSY' });
  return saved;
}

export function loadState(dataDir = getDataDir(), name = 'state.json') {
  const file = path.join(dataDir, name);
  const raw = readJsonFile(file, {});
  if (!raw || typeof raw !== 'object') return {};
  // A damaged measurement is left out: every reader would fail until the file is deleted by hand.
  const isSound = (u) => Array.isArray(u?.groups) && u.groups.every((g) => Array.isArray(g?.quotas)) && typeof u.fetchedAt === 'number' && Math.abs(u.fetchedAt) <= 8.64e15;
  for (const k of name === USAGE_FILE ? ['usage', 'cliUsage'] : []) if (!isSound(raw[k])) delete raw[k];
  return raw;
}

export function saveState(updater, dataDir = getDataDir(), name = 'state.json') {
  withLock(dataDir, () => {
    const cur = loadState(dataDir, name);
    try {
      writeJsonFile(path.join(dataDir, name), typeof updater === 'function' ? updater(cur) : { ...cur, ...updater });
    } catch { /* disk error ignored */ }
  });
}

export function loadSessions(dataDir = getDataDir()) {
  const file = path.join(dataDir, 'sessions.json');
  const raw = readJsonFile(file, []);
  return Array.isArray(raw) ? raw : [];
}

export function recordSession(entry, dataDir = getDataDir()) {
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

// Append-only `~/.gemini/sonar/sessions-index.jsonl` for conso-tokens project attribution (conversationId -> cwd):
// { ts, source: 'antigravity', app?, conversationId, cwd, transcriptPath? }. Metadata only, never conversation content.
// A line is added only when that conversation's cwd or transcript differs from its last line. Returns true if written.
export function appendSessionIndex(entry, dataDir = getDataDir(), now = Date.now()) {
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
    for (let i = lines.length - 1; i >= 0; i--) {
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

// Cross-platform transcript reader: reads full file up to 16 MiB, else last 3 MiB (dropping truncated first line).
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

// A sub-agent has its own transcript: it starts with a system message and holds none from the user.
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

// The conversation written last in these apps, sub-agents left out.
export function discoverLatestTranscript(homeDir = os.homedir(), apps = APPS) {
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

// The conversation looked at last in Antigravity Desktop, which notes that date for each one, without the archived ones.
// Undocumented file, so its absence is normal. It also holds the conversation's title: quoted text is dropped unread.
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

// The panel lives in Desktop and follows it. /sonar can also be typed in a terminal: the one in the folder it names, else the latest.
function activeConversation(homeDir, panel, isInFolder) {
  const desktop = lastViewedConversation(homeDir) ?? discoverLatestTranscript(homeDir, DESKTOP);
  if (desktop && panel) return desktop;
  const terminal = discoverLatestTranscript(homeDir, [TERMINAL]);
  const here = [desktop, terminal].filter((c) => c && isInFolder(c));
  if (here.length === 1) return here[0];
  return desktop && !(terminal?.mtimeMs > desktop.mtimeMs) ? desktop : terminal;
}

// Finds a specific conversation's transcript across known Antigravity app directories.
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

const memGitCache = new Map();

export async function getGitRepoInfo(cwd, { useDiskCache = false, dataDir = getDataDir(), now = Date.now() } = {}) {
  if (!cwd) return undefined;
  const key = path.resolve(cwd);
  const mem = memGitCache.get(key);
  if (mem && now - mem.at < GIT_CACHE_MS) return mem.value;

  if (useDiskCache) {
    const cached = loadState(dataDir, GIT_FILE)[key];
    if (cached && now - cached.at < GIT_CACHE_MS) {
      memGitCache.set(key, cached);
      return cached.value;
    }
  }

  try {
    const opts = { cwd: key, timeout: GIT_TIMEOUT_MS, windowsHide: true, maxBuffer: 2 * 1024 * 1024 };
    // A failed status is rethrown only once all three have exited: no git child outlives this call (on Windows a
    // running child keeps its working directory locked).
    const [statusRes, rootRes, remoteRes] = await Promise.all([
      execFileAsync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '--branch'], opts).catch((err) => ({ err })),
      execFileAsync('git', ['--no-optional-locks', 'rev-parse', '--show-toplevel'], opts).catch(() => ({ stdout: '' })),
      execFileAsync('git', ['--no-optional-locks', 'config', '--get', 'remote.origin.url'], opts).catch(() => ({ stdout: '' })),
    ]);
    if (statusRes.err) throw statusRes.err;
    const st = parseGitStatus(statusRes.stdout);
    if (!st) return undefined;
    const root = rootRes.stdout.trim() || key;
    const remote = remoteRes.stdout.trim() || undefined;
    const value = {
      name: repoNameOf(remote, root) ?? path.basename(root) ?? 'repo',
      branch: st.branch,
      detached: st.detached,
      changed: st.changed,
      root,
    };
    const record = { at: now, value };
    memGitCache.set(key, record);
    if (useDiskCache) {
      saveState((s) => ({ ...s, [key]: record }), dataDir, GIT_FILE);
    }
    return value;
  } catch (err) {
    // Exit code 128: not a git repository. Remember it too, or every CLI prompt outside a repo spawns git again.
    if (err?.code === 128) {
      const record = { at: now, value: undefined };
      memGitCache.set(key, record);
      if (useDiskCache) saveState((s) => ({ ...s, [key]: record }), dataDir, GIT_FILE);
      return undefined;
    }
    return mem?.value;
  }
}

function findAgyBinary() {
  if (process.env.SONAR_AGY_BIN) return process.env.SONAR_AGY_BIN;
  const win = process.platform === 'win32';
  // GUI child processes do not always inherit the installer's directory in PATH: try the known install paths first.
  const candidates = [
    path.join(os.homedir(), '.local', 'bin', win ? 'agy.exe' : 'agy'),
    ...(win && process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe')] : []),
  ];
  for (const bin of candidates) {
    try {
      if (fs.statSync(bin).isFile()) return bin;
    } catch { /* next candidate */ }
  }
  return 'agy';
}

let inFlightUsage = null;

const DISABLE_AUTO_UPDATE_ENV = 'AGY_CLI_DISABLE_AUTO_UPDATE';

// Avoid waking agy's detached auto-updater every 15 min (which flashes Windows Terminal on Windows
// despite windowsHide: true). Filter case-insensitively so Windows env objects never hold duplicate keys.
function usageChildEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.toUpperCase() !== DISABLE_AUTO_UPDATE_ENV) env[k] = v;
  }
  env[DISABLE_AUTO_UPDATE_ENV] = 'true';
  return env;
}

// Dates ahead of the clock (it was set back since) are never recent, nor newer than a measurement made now.
const isRecent = (at, now, maxAgeMs) => at <= Date.now() && now - at < maxAgeMs;
const isSince = (at, now) => at >= now && at <= Date.now();

export async function fetchAgyUsage({
  force = false, maxAgeMs = USAGE_CACHE_MS, dataDir = getDataDir(), now = Date.now(), runExec = execFileAsync,
} = {}) {
  const st = loadState(dataDir, USAGE_FILE);
  if (!force && st.usage?.groups?.length && isRecent(st.usage.fetchedAt, now, maxAgeMs)) {
    return { ...st.usage, fromCache: true };
  }
  // The panel asks every 10 s: a failing `agy` is not started again at once.
  if (!force && isRecent(st.failedAt, now, maxAgeMs)) return { groups: [], ...st.usage, fromCache: true, error: st.lastUsageError };
  // A forced one too: it has just started.
  if (inFlightUsage) return inFlightUsage;

  const run = (async () => {
    try {
      const bin = findAgyBinary();
      const { stdout } = await runExec(bin, ['usage', '--json'], {
        timeout: USAGE_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
        env: usageChildEnv(),
      });
      const parsed = parseAgyUsage(stdout, now);
      if (!parsed?.groups?.length) throw Object.assign(new Error(), { code: 'unreadable answer' });
      let usage = settleUsage(parsed, st.usage);
      saveState((cur) => {
        // Another process may have measured in the meantime: the later figures win.
        const late = isSince(cur.usage?.fetchedAt, now + 1);
        usage = late ? cur.usage : settleUsage(parsed, cur.usage);
        return late ? cur : { ...cur, usage, lastUsageError: undefined };
      }, dataDir, USAGE_FILE);
      return { ...usage, fromCache: false };
    } catch (err) {
      // The panel shows this and the model may read it: no command line, which holds the user's folder.
      // Node starts no .cmd or .bat file without a shell. The panel only shows a message that starts with "agy ".
      const script = err?.code === 'EINVAL' && /\.(cmd|bat)$/i.test(process.env.SONAR_AGY_BIN ?? '');
      const msg = script ? 'agy not started: SONAR_AGY_BIN must name agy.exe, not a .cmd or .bat file'
        : err?.code === 'ENOENT' ? 'agy CLI not found' : err?.killed ? 'agy usage timed out' : `agy usage failed (${err?.code ?? err?.name ?? 'error'})`;
      saveState((cur) => ({ ...cur, lastUsageError: msg, failedAt: now }), dataDir, USAGE_FILE);
      return st.usage ? { ...st.usage, fromCache: true, error: msg } : { groups: [], fetchedAt: undefined, error: msg };
    }
  })();

  // Cleared from outside: `agy` can fail before any wait, that is before this line.
  inFlightUsage = run.finally(() => { inFlightUsage = null; });
  return inFlightUsage;
}

// Starts a measurement of every pool in the background, unless one was made or tried less than `minAgeMs` ago. The attempt
// is written down first, under the lock: one process starts it, and a failing `agy` is not started again at once.
export function measureInBackground(dataDir, now, minAgeMs = USAGE_CACHE_MS, start = spawn) {
  try {
    const due = withLock(dataDir, () => {
      const st = loadState(dataDir, USAGE_FILE);
      if ([st.usage?.fetchedAt, st.lastAttemptAt].some((at) => isRecent(at, now, minAgeMs))) return false;
      writeJsonFile(path.join(dataDir, USAGE_FILE), { ...st, lastAttemptAt: now });
      return true;
    });
    if (!due) return;
    const script = fileURLToPath(new URL('../bin/refresh-usage.mjs', import.meta.url));
    start(process.execPath, [script, `--data-dir=${dataDir}`], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch { /* never fail the host */ }
}

// The text of the quota log ('' when the file does not exist yet), or undefined when sonar must not write there:
// unreadable, or another program's file.
export function readQuotaLogText(logPath) {
  const text = readTextFile(logPath);
  if (text === undefined) return fs.existsSync(logPath) ? undefined : '';
  return isQuotaLogText(text) ? text : undefined;
}

// Keeps one reading per quota pool in state.json (`cachedReadings[pool]`): the fallback of a cold session (`≥`), and the way
// the CLI status line shares its figures with the panel. A newer one is never replaced.
export function keepReadings(groups, now, dataDir = getDataDir()) {
  const readings = poolReadings(groups, now);
  const newer = (st) => readings.filter((r) => !isSince(Date.parse(own(st.cachedReadings, r.pool)?.ts ?? ''), now));
  if (newer(loadState(dataDir)).length === 0) return readings;
  saveState((cur) => ({
    ...cur,
    cachedReadings: { ...(cur.cachedReadings ?? {}), ...Object.fromEntries(newer(cur).map((r) => [r.pool, r])) },
  }), dataDir);
  return readings;
}

// Records a measurement made at `now` (`agy usage`, never the status line, which does not say when its figures were
// measured): the readings kept above and, when `quotaLog: true`, `quota-log.jsonl` (see updateLogPools).
export function persistQuotaReadings(groups, now, rawConfig, dataDir = getDataDir(), homeDir = os.homedir()) {
  const readings = poolReadings(groups, now);
  if (readings.length === 0) return undefined;

  const cfg = readConfig(rawConfig, detectHostLocale());
  if (cfg.log === null) return { readings: keepReadings(groups, now, dataDir) };

  const logPath = resolveAgyQuotaLogPath(cfg.log, homeDir, dataDir);

  // The log first, under the same lock: a kept reading is not offered to the log again.
  return withLock(dataDir, () => {
    const result = appendReadings(logPath, readings, now);
    keepReadings(groups, now, dataDir);
    return result;
  }) ?? { readings, logPath, written: false };
}

function appendReadings(logPath, readings, now) {
  let archive;
  try {
    const text = readQuotaLogText(logPath);
    if (text === undefined) return { readings, logPath, written: false };
    const updated = updateLogPools(text, readings);
    if (!updated) return { readings, logPath, written: false };
    ensureDir(path.dirname(logPath));
    if (updated.archive !== undefined) {
      archive = archivePathOf(logPath, now);
      fs.writeFileSync(archive, updated.archive, { mode: 0o600 });
      writeFileAtomic(logPath, updated.text);
    } else {
      fs.appendFileSync(logPath, updated.appended, { mode: 0o600 });
    }
    return { readings, logPath, written: true };
  } catch {
    // The log still holds everything: one more copy at each measurement would fill the disk.
    if (archive) remove(archive);
    return { readings, logPath, written: false };
  }
}

// Reads the last N entries of one pool from quota-log.jsonl for sparkline/history display in the UI.
export function readQuotaLogHistory(rawConfig, limit = 40, homeDir = os.homedir(), pool = undefined, dataDir = getDataDir()) {
  const cfg = readConfig(rawConfig, detectHostLocale());
  if (cfg.log === null) return { enabled: false, path: undefined, entries: [] };
  const logPath = resolveAgyQuotaLogPath(cfg.log, homeDir, dataDir);
  try {
    const raw = fs.readFileSync(logPath, 'utf8');
    const lines = raw.split(/\r?\n/).filter(Boolean);
    const entries = [];
    for (let i = lines.length - 1; i >= 0 && entries.length < limit; i--) {
      try {
        const o = JSON.parse(lines[i]);
        if (o?.ts && !o.presence && (!pool || o.pool === pool)) entries.unshift(o);
      } catch { /* skip */ }
    }
    return { enabled: true, path: logPath, entries };
  } catch {
    return { enabled: true, path: logPath, entries: [] };
  }
}

// The recorded workspace equal to `cwd`, else undefined. The model may name a folder, but `git status` runs the filter
// programs set in a repository's own config: only folders the user opened in Antigravity (seen by the hooks) are used.
function knownWorkspace(cwd, sessions) {
  if (!cwd) return undefined;
  const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  const wanted = norm(cwd);
  return sessions.flatMap((s) => [s.cwd, ...(Array.isArray(s.workspacePaths) ? s.workspacePaths : [])])
    .find((p) => typeof p === 'string' && p && norm(p) === wanted);
}

// Builds a full telemetry snapshot for the MCP App UI and /sonar command.
export async function buildLiveSnapshot({
  conversationId,
  cwd,
  panel = false,
  forceRefresh = false,
  skipUsageFetch = false,
  dataDir = getDataDir(),
  homeDir = os.homedir(),
  now = Date.now(),
} = {}) {
  const rawConfig = loadUserConfig(dataDir);
  const locale = detectHostLocale();
  const sessions = loadSessions(dataDir);

  // Pick the requested conversation, else the active one, else the last one from the hooks.
  // A requested conversation the hooks never recorded is looked up by id below, never swapped for another one.
  const recorded = (id) => sessions.find((s) => s.conversationId === id);
  const active = conversationId ? undefined
    : activeConversation(homeDir, panel, (c) => knownWorkspace(cwd, [recorded(c.conversationId) ?? {}]));
  const id = conversationId || active?.conversationId;
  const session = { ...(id ? recorded(id) : sessions[0]), ...active };

  const resolvedTranscript = session.transcriptPath || findTranscriptBySessionId(conversationId, homeDir);
  // A folder that is not a known workspace shows no branch at all, unless the conversation is named: the latest session's
  // folder could be another repository.
  const resolvedCwd = knownWorkspace(cwd, sessions) || (cwd && !conversationId ? undefined : session?.cwd || session?.workspacePaths?.[0]);

  const [measured, repo] = await Promise.all([
    skipUsageFetch
      ? Promise.resolve(loadState(dataDir, USAGE_FILE).usage)
      : fetchAgyUsage({ force: forceRefresh, dataDir, now }),
    getGitRepoInfo(resolvedCwd, { dataDir, now }),
  ]);

  // Without a single measurement (`agy usage` fails), what the CLI status line last showed.
  const usage = measured?.groups?.length ? measured : { ...measured, ...loadState(dataDir, USAGE_FILE).cliUsage };

  const txFile = readTranscriptFile(resolvedTranscript);
  const tx = txFile ? parseAgyTranscript(txFile.text, txFile.truncated) : undefined;
  const model = tx?.model || session?.modelName;

  const groups = usage?.groups ?? [];
  const pool = selectActiveGroup(groups, model)?.id ?? detectModelGroup(model);
  // Also from the cache: it may hold a measurement that missed the lock. One already recorded changes nothing.
  if (measured?.fetchedAt) persistQuotaReadings(measured.groups, measured.fetchedAt, rawConfig, dataDir, homeDir);

  const state = loadState(dataDir);
  const costEst = tx ? estimateSessionCost(tx.totalsByModel, rawConfig.modelPricing, tx.totals.partial) : undefined;
  const cliCost = state.lastCliCost?.sessionId && state.lastCliCost.sessionId === (session?.conversationId || conversationId)
    ? state.lastCliCost.usd : undefined;
  const costUsd = cliCost ?? costEst?.usd;
  const costEstimated = cliCost === undefined && costEst !== undefined;
  const costPartial = costEstimated && costEst.partial;

  const view = buildSonarView({
    groups,
    quotasFetchedAt: usage?.fetchedAt,
    cachedReadings: state.cachedReadings,
    cache: tx?.lastResponse,
    inferredTtl: tx?.inferredTtl,
    reusedAfterMs: tx?.reusedAfterMs,
    lastMiss: tx?.lastMiss,
    ttlForced: rawConfig.ttlForced === '5m' || rawConfig.ttlForced === '1h' ? rawConfig.ttlForced : undefined,
    model,
    repo,
    costUsd,
    costPartial,
    bannerOverride: typeof rawConfig.banner === 'boolean' ? rawConfig.banner : undefined,
    hidden: Boolean(rawConfig.hidden),
  }, now, rawConfig, locale);

  const history = readQuotaLogHistory(rawConfig, 30, homeDir, pool, dataDir);
  // Shown in the panel and in the answer to the model: `~` instead of the user's folder.
  const short = (p) => {
    if (typeof p !== 'string') return p;
    const home = `${homeDir.split(path.sep).join('/').replace(/\/+$/, '')}/`;
    const full = p.trim().split(path.sep).join('/');
    const same = process.platform === 'win32' ? full.toLowerCase().startsWith(home.toLowerCase()) : full.startsWith(home);
    return same ? `~/${full.slice(home.length)}` : p;
  };
  const usageError = measured?.fromCache === false ? undefined : usage?.error ?? loadState(dataDir, USAGE_FILE).lastUsageError;

  // An iterator: no transcript is opened once there are enough.
  const recent = (terminal, max) => sessions.values()
    .filter((s) => (appOf(s.transcriptPath) === TERMINAL) === terminal && !isSubAgent(s.transcriptPath)).take(max)
    .map((s) => ({
      conversationId: s.conversationId,
      repoName: s.cwd ? path.basename(s.cwd) : undefined,
      modelName: s.modelName,
      updatedAt: s.updatedAt,
      terminal,
    }));

  return {
    now,
    locale,
    config: { ...rawConfig, quotaLogPath: isSafeLogPath(rawConfig.quotaLogPath) ? short(rawConfig.quotaLogPath) : '' },
    view,
    session: {
      conversationId: session?.conversationId ?? conversationId,
      cwd: resolvedCwd,
      repoName: resolvedCwd ? path.basename(resolvedCwd) : undefined,
      updatedAt: txFile?.mtimeMs,
      transcriptPath: resolvedTranscript,
      model,
      totals: tx?.totals,
      costUsd,
      costEstimated,
      costPartial,
    },
    usage: {
      fetchedAt: usage?.fetchedAt,
      fromCache: Boolean(usage?.fromCache),
      // 0.10.0 stored the full command line, with the user's folder.
      error: usageError && !/^agy /.test(usageError) ? 'agy usage failed' : usageError,
    },
    quotaLog: { ...history, path: short(history.path) },
    sessions: [...recent(false, 8), ...recent(true, 3)],
  };
}
