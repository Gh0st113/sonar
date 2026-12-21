// Node.js runtime I/O for Antigravity sonar: config/state persistence, cross-platform transcript tail,
// cached git status, cached `agy usage --json`, and optional `quota-log.jsonl` rotation.
// Zero external dependencies; never throws on missing tools or I/O errors.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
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

import {
  cheminArchive, langueHote, lireConfig, lireStatut, localeSysteme, nomDepot,
} from './logique.mjs';
import {
  buildSonarView, detectModelGroup, estimateSessionCost, isQuotaLogText, majJournalPools, own, parseAgyTranscript, parseAgyUsage, poolReadings,
  resolveAgyQuotaLogPath, selectActiveGroup,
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
const MAX_SESSIONS = 20;

const POINTER_FILE = () => path.join(os.homedir(), '.gemini', 'sonar', '.data-dir');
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

export function getDataDir(explicitDir) {
  if (explicitDir) return explicitDir;
  const fromArg = resolveDataDirArg();
  const fromEnv = process.env.SONAR_DATA_DIR || process.env.PLUGIN_DATA;
  const chosen = fromArg || fromEnv;
  if (chosen) {
    // Remember the plugin's data dir so `agy` CLI statusLine shares the same config & quota cache.
    try {
      const ptr = POINTER_FILE();
      if (path.resolve(chosen) !== path.resolve(path.dirname(ptr)) && readTextFile(ptr)?.trim() !== chosen) {
        ensureDir(path.dirname(ptr));
        fs.writeFileSync(ptr, chosen + '\n', { mode: 0o600 });
      }
    } catch { /* sandbox or read-only home: ignore */ }
    return chosen;
  }
  try {
    const saved = fs.readFileSync(POINTER_FILE(), 'utf8').trim();
    if (saved && fs.existsSync(saved)) return saved;
  } catch { /* ignore */ }
  return path.join(os.homedir(), '.gemini', 'sonar');
}

function ensureDir(dirPath) {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
  } catch { /* ignore */ }
}

function readTextFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return undefined;
  }
}

function readJsonFile(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeFileAtomic(filePath, content) {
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
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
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
  const sys = localeSysteme(process.env.LC_ALL, process.env.LC_MESSAGES, process.env.LANG);
  return langueHote(intl, sys);
}

export function loadUserConfig(dataDir = getDataDir()) {
  const file = path.join(dataDir, 'config.json');
  const raw = readJsonFile(file, {});
  return raw && typeof raw === 'object' ? raw : {};
}

export function saveUserConfig(patch, dataDir = getDataDir()) {
  const file = path.join(dataDir, 'config.json');
  const cur = loadUserConfig(dataDir);
  const next = { ...cur };
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (v === undefined || v === null) delete next[k];
    else next[k] = v;
  }
  writeJsonFile(file, next);
  return next;
}

export function loadState(dataDir = getDataDir(), name = 'state.json') {
  const file = path.join(dataDir, name);
  const raw = readJsonFile(file, {});
  return raw && typeof raw === 'object' ? raw : {};
}

export function saveState(updater, dataDir = getDataDir(), name = 'state.json') {
  const file = path.join(dataDir, name);
  const cur = loadState(dataDir, name);
  const next = typeof updater === 'function' ? updater(cur) : { ...cur, ...updater };
  try {
    writeJsonFile(file, next);
  } catch { /* disk error ignored */ }
  return next;
}

export function loadSessions(dataDir = getDataDir()) {
  const file = path.join(dataDir, 'sessions.json');
  const raw = readJsonFile(file, []);
  return Array.isArray(raw) ? raw : [];
}

export function recordSession(entry, dataDir = getDataDir()) {
  if (!entry || (!entry.conversationId && !entry.transcriptPath)) return loadSessions(dataDir);
  const file = path.join(dataDir, 'sessions.json');
  const cur = loadSessions(dataDir);
  const id = entry.conversationId || entry.transcriptPath;
  const now = entry.updatedAt ?? Date.now();
  const existing = cur.find((s) => (s.conversationId || s.transcriptPath) === id) ?? {};
  const merged = {
    ...existing,
    ...Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== undefined && v !== '')),
    updatedAt: now,
  };
  const rest = cur.filter((s) => (s.conversationId || s.transcriptPath) !== id);
  const next = [merged, ...rest].slice(0, MAX_SESSIONS);
  try {
    writeJsonFile(file, next);
  } catch { /* ignore */ }
  return next;
}

// Append-only `~/.gemini/sonar/sessions-index.jsonl` for conso-tokens project attribution (conversationId -> cwd):
// { ts, source: 'antigravity', app?, conversationId, cwd, transcriptPath? }. Metadata only, never conversation content.
// A line is added only when that conversation's cwd or transcript differs from its last line. Returns true if written.
export function appendSessionIndex(entry, homeDir = os.homedir(), now = Date.now()) {
  if (!entry?.conversationId || !entry.cwd) return false;
  const file = path.join(homeDir, '.gemini', 'sonar', 'sessions-index.jsonl');
  const app = /[\\/]\.gemini[\\/]([^\\/]+)[\\/]brain[\\/]/.exec(entry.transcriptPath ?? '')?.[1];
  const line = {
    ts: new Date(now).toISOString(),
    source: 'antigravity',
    ...(app ? { app } : {}),
    conversationId: entry.conversationId,
    cwd: entry.cwd,
    ...(entry.transcriptPath ? { transcriptPath: entry.transcriptPath } : {}),
  };
  const lines = (readTextFile(file) ?? '').split(/\r?\n/);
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
    ensureDir(path.dirname(file));
    fs.appendFileSync(file, JSON.stringify(line) + '\n', { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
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

// Discovers the most recently updated Antigravity transcript on disk when no session hook has run yet.
export function discoverLatestTranscript(homeDir = os.homedir()) {
  const candidates = [];
  const roots = [
    path.join(homeDir, '.gemini', 'antigravity', 'brain'),
    path.join(homeDir, '.gemini', 'antigravity-cli', 'brain'),
    path.join(homeDir, '.gemini', 'antigravity-ide', 'brain'),
  ];
  for (const root of roots) {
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
  return candidates[0];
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
    const st = lireStatut(statusRes.stdout);
    if (!st) return undefined;
    const root = rootRes.stdout.trim() || key;
    const remote = remoteRes.stdout.trim() || undefined;
    const value = {
      nom: nomDepot(remote, root) ?? path.basename(root) ?? 'repo',
      branche: st.branche,
      detachee: st.detachee,
      modifies: st.modifies,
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

export async function fetchAgyUsage({
  force = false, maxAgeMs = USAGE_CACHE_MS, dataDir = getDataDir(), now = Date.now(), runExec = execFileAsync,
} = {}) {
  const st = loadState(dataDir, USAGE_FILE);
  if (!force && st.usage?.groups?.length && now - (st.usage.fetchedAt ?? 0) < maxAgeMs) {
    return { ...st.usage, fromCache: true };
  }
  if (inFlightUsage && !force) return inFlightUsage;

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
      if (parsed) {
        saveState((cur) => ({ ...cur, usage: parsed, lastUsageError: undefined }), dataDir, USAGE_FILE);
        return { ...parsed, fromCache: false };
      }
      return st.usage ? { ...st.usage, fromCache: true } : undefined;
    } catch (err) {
      // The panel shows this and the model may read it: no command line, which holds the user's folder.
      const msg = err?.code === 'ENOENT' ? 'agy CLI not found' : err?.killed ? 'agy usage timed out' : `agy usage failed (${err?.code ?? err?.name ?? 'error'})`;
      saveState((cur) => ({ ...cur, lastUsageError: msg }), dataDir, USAGE_FILE);
      return st.usage ? { ...st.usage, fromCache: true, error: msg } : { groups: [], fetchedAt: undefined, error: msg };
    } finally {
      inFlightUsage = null;
    }
  })();

  inFlightUsage = run;
  return run;
}

// The text of the quota log ('' when the file does not exist yet), or undefined when sonar must not write there:
// unreadable, or another program's file.
export function readQuotaLogText(logPath) {
  const text = readTextFile(logPath);
  if (text === undefined) return fs.existsSync(logPath) ? undefined : '';
  return isQuotaLogText(text) ? text : undefined;
}

// Records one reading per quota pool: `cachedReadings[pool]` in state.json for cold-session fallback (`≥`), and, when
// `quotaLog: true`, the pools whose figures changed in `quota-log.jsonl` (tagged `source` + `pool`, rotating past 3 MiB).
export function persistQuotaReadings(groups, now, rawConfig, dataDir = getDataDir(), homeDir = os.homedir()) {
  const readings = poolReadings(groups, now);
  if (readings.length === 0) return undefined;

  saveState((cur) => ({
    ...cur,
    cachedReadings: { ...(cur.cachedReadings ?? {}), ...Object.fromEntries(readings.map((r) => [r.pool, r])) },
  }), dataDir);

  const cfg = lireConfig(rawConfig, detectHostLocale());
  if (cfg.journal === null) return { readings };

  const logPath = resolveAgyQuotaLogPath(cfg.journal, homeDir);
  if (!logPath) return { readings };

  try {
    const text = readQuotaLogText(logPath);
    if (text === undefined) return { readings, logPath, written: false };
    const updated = majJournalPools(text, readings);
    if (!updated) return { readings, logPath, written: false };
    ensureDir(path.dirname(logPath));
    if (updated.archive !== undefined) {
      fs.writeFileSync(cheminArchive(logPath, now), updated.archive, { mode: 0o600 });
      writeFileAtomic(logPath, updated.texte);
    } else {
      fs.appendFileSync(logPath, updated.ajout, { mode: 0o600 });
    }
    return { readings, logPath, written: true };
  } catch {
    return { readings, logPath, written: false };
  }
}

// Reads the last N entries of one pool from quota-log.jsonl for sparkline/history display in the UI.
export function readQuotaLogHistory(rawConfig, limit = 40, homeDir = os.homedir(), pool = undefined) {
  const cfg = lireConfig(rawConfig, detectHostLocale());
  if (cfg.journal === null) return { enabled: false, path: undefined, entries: [] };
  const logPath = resolveAgyQuotaLogPath(cfg.journal, homeDir);
  if (!logPath) return { enabled: true, path: undefined, entries: [] };
  try {
    const raw = fs.readFileSync(logPath, 'utf8');
    const lines = raw.split(/\r?\n/).filter(Boolean);
    const entries = [];
    for (let i = lines.length - 1; i >= 0 && entries.length < limit; i--) {
      try {
        const o = JSON.parse(lines[i]);
        if (o?.ts && (!pool || o.pool === pool)) entries.unshift(o);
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
  forceRefresh = false,
  skipUsageFetch = false,
  dataDir = getDataDir(),
  homeDir = os.homedir(),
  now = Date.now(),
} = {}) {
  const rawConfig = loadUserConfig(dataDir);
  const locale = detectHostLocale();
  const sessions = loadSessions(dataDir);

  // Pick requested session, else active session from hooks, else most recently modified transcript on disk.
  // A requested conversation the hooks never recorded is looked up by id below, never swapped for another one.
  let session = conversationId
    ? sessions.find((s) => s.conversationId === conversationId)
    : sessions[0];
  if (!session && !conversationId) {
    const discovered = discoverLatestTranscript(homeDir);
    if (discovered) session = discovered;
  }

  const resolvedTranscript = session?.transcriptPath || (conversationId ? findTranscriptBySessionId(conversationId, homeDir) : undefined);
  // A folder that is not a known workspace shows no branch at all, unless the conversation is named: the latest session's
  // folder could be another repository.
  const resolvedCwd = knownWorkspace(cwd, sessions) || (cwd && !conversationId ? undefined : session?.cwd || session?.workspacePaths?.[0]);

  const [usage, repo] = await Promise.all([
    skipUsageFetch
      ? Promise.resolve(loadState(dataDir, USAGE_FILE).usage)
      : fetchAgyUsage({ force: forceRefresh, dataDir, now }),
    getGitRepoInfo(resolvedCwd, { dataDir, now }),
  ]);

  const txFile = readTranscriptFile(resolvedTranscript);
  const tx = txFile ? parseAgyTranscript(txFile.text) : undefined;
  const model = tx?.model || session?.modelName;

  const groups = usage?.groups ?? [];
  const pool = selectActiveGroup(groups, model)?.id ?? detectModelGroup(model);
  // Save only the pools whose kept reading is older than this fetch: the CLI status line saves its own readings, and a
  // cached fetch must not put older figures back over them.
  const kept = loadState(dataDir).cachedReadings ?? {};
  const older = usage?.fetchedAt ? groups.filter((g) => !(Date.parse(own(kept, g.id)?.ts ?? '') >= usage.fetchedAt)) : [];
  if (older.length) persistQuotaReadings(older, usage.fetchedAt, rawConfig, dataDir, homeDir);

  const state = loadState(dataDir);
  const costEst = tx ? estimateSessionCost(tx.totalsByModel, rawConfig.modelPricing) : undefined;
  const cliCost = state.lastCliCost?.sessionId && state.lastCliCost.sessionId === (session?.conversationId || conversationId)
    ? state.lastCliCost.usd : undefined;
  const costUsd = cliCost ?? costEst?.usd;
  const costEstimated = cliCost === undefined && costEst !== undefined;

  const view = buildSonarView({
    groups,
    quotasFetchedAt: usage?.fetchedAt,
    cachedReadings: state.cachedReadings,
    cache: tx?.lastResponse,
    inferredTtl: tx?.inferredTtl,
    lastMiss: tx?.lastMiss,
    ttlForced: rawConfig.ttlForced === '5m' || rawConfig.ttlForced === '1h' ? rawConfig.ttlForced : undefined,
    model,
    repo,
    costUsd,
    bannerOverride: typeof rawConfig.banner === 'boolean' ? rawConfig.banner : undefined,
    hidden: Boolean(rawConfig.hidden),
  }, now, rawConfig, locale);

  const history = readQuotaLogHistory(rawConfig, 30, homeDir, pool);
  // Shown in the panel and in the answer to the model: `~` instead of the user's folder.
  const short = (p) => {
    if (typeof p !== 'string') return p;
    const home = `${homeDir.split(path.sep).join('/').replace(/\/+$/, '')}/`;
    const full = p.trim().split(path.sep).join('/');
    const same = process.platform === 'win32' ? full.toLowerCase().startsWith(home.toLowerCase()) : full.startsWith(home);
    return same ? `~/${full.slice(home.length)}` : p;
  };
  const usageError = usage?.error ?? loadState(dataDir, USAGE_FILE).lastUsageError;

  return {
    now,
    locale,
    config: { ...rawConfig, quotaLogPath: isSafeLogPath(rawConfig.quotaLogPath) ? short(rawConfig.quotaLogPath) : '' },
    view,
    session: {
      conversationId: session?.conversationId ?? conversationId,
      cwd: resolvedCwd,
      transcriptPath: resolvedTranscript,
      model,
      totals: tx?.totals,
      costUsd,
      costEstimated,
    },
    usage: {
      fetchedAt: usage?.fetchedAt,
      fromCache: Boolean(usage?.fromCache),
      // 0.10.0 stored the full command line, with the user's folder.
      error: usageError && !/^agy /.test(usageError) ? 'agy usage failed' : usageError,
    },
    quotaLog: { ...history, path: short(history.path) },
    sessions: sessions.slice(0, 8).map((s) => ({
      conversationId: s.conversationId,
      repoName: s.cwd ? path.basename(s.cwd) : undefined,
      modelName: s.modelName,
      updatedAt: s.updatedAt,
    })),
  };
}
