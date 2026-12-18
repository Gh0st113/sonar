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
  cheminArchive, cleReleve, langueHote, lireConfig, lireStatut, localeSysteme, majJournal, nomDepot, releve,
} from './logique.mjs';
import {
  buildSonarView, estimateSessionCost, parseAgyTranscript, parseAgyUsage,
  resolveAgyQuotaLogPath, selectActiveGroup,
} from './agy-data.mjs';

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 3_000;
const GIT_CACHE_MS = 5_000;
const USAGE_TIMEOUT_MS = 10_000;
const USAGE_CACHE_MS = 60_000;
const MAX_FULL_TRANSCRIPT = 16 * 1024 * 1024;
const TAIL_BYTES = 3 * 1024 * 1024;
const MAX_SESSIONS = 20;

const POINTER_FILE = () => path.join(os.homedir(), '.gemini', 'sonar', '.data-dir');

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
      if (path.resolve(chosen) !== path.resolve(path.dirname(ptr))) {
        ensureDir(path.dirname(ptr));
        fs.writeFileSync(ptr, chosen + '\n', { mode: 0o600 });
      }
    } catch { /* sandbox or read-only home: ignore */ }
    return chosen;
  }
  try {
    const saved = fs.readFileSync(POINTER_FILE(), 'utf8').trim();
    if (saved) return saved;
  } catch { /* ignore */ }
  return path.join(os.homedir(), '.gemini', 'sonar');
}

function ensureDir(dirPath) {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
  } catch { /* ignore */ }
}

function readJsonFile(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath, obj) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, filePath);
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

export function loadState(dataDir = getDataDir()) {
  const file = path.join(dataDir, 'state.json');
  const raw = readJsonFile(file, {});
  return raw && typeof raw === 'object' ? raw : {};
}

export function saveState(updater, dataDir = getDataDir()) {
  const file = path.join(dataDir, 'state.json');
  const cur = loadState(dataDir);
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
    try {
      fs.readSync(fd, buf, 0, len, offset);
    } finally {
      fs.closeSync(fd);
    }
    const raw = buf.toString('utf8');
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
    const st = loadState(dataDir);
    const cached = st.gitCache?.[key];
    if (cached && now - cached.at < GIT_CACHE_MS) {
      memGitCache.set(key, cached);
      return cached.value;
    }
  }

  try {
    const opts = { cwd: key, timeout: GIT_TIMEOUT_MS, windowsHide: true, maxBuffer: 2 * 1024 * 1024 };
    const [statusRes, rootRes, remoteRes] = await Promise.all([
      execFileAsync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '--branch'], opts),
      execFileAsync('git', ['--no-optional-locks', 'rev-parse', '--show-toplevel'], opts).catch(() => ({ stdout: '' })),
      execFileAsync('git', ['--no-optional-locks', 'config', '--get', 'remote.origin.url'], opts).catch(() => ({ stdout: '' })),
    ]);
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
      saveState((s) => ({ ...s, gitCache: { ...(s.gitCache ?? {}), [key]: record } }), dataDir);
    }
    return value;
  } catch {
    return mem?.value;
  }
}

function findAgyBinary() {
  if (process.env.SONAR_AGY_BIN) return process.env.SONAR_AGY_BIN;
  const localBin = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'agy.exe' : 'agy');
  try {
    if (fs.statSync(localBin).isFile()) return localBin;
  } catch { /* fall back to PATH */ }
  return 'agy';
}

let inFlightUsage = null;

export async function fetchAgyUsage({ force = false, maxAgeMs = USAGE_CACHE_MS, dataDir = getDataDir(), now = Date.now() } = {}) {
  const st = loadState(dataDir);
  if (!force && st.usage?.groups?.length && now - (st.usage.fetchedAt ?? 0) < maxAgeMs) {
    return { ...st.usage, fromCache: true };
  }
  if (inFlightUsage && !force) return inFlightUsage;

  const run = (async () => {
    try {
      const bin = findAgyBinary();
      const { stdout } = await execFileAsync(bin, ['usage', '--json'], {
        timeout: USAGE_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
      });
      const parsed = parseAgyUsage(stdout, now);
      if (parsed) {
        saveState((cur) => ({ ...cur, usage: parsed, lastUsageError: undefined }), dataDir);
        return { ...parsed, fromCache: false };
      }
      return st.usage ? { ...st.usage, fromCache: true } : undefined;
    } catch (err) {
      const msg = err?.code === 'ENOENT' ? 'agy CLI not found' : String(err?.message ?? err).slice(0, 160);
      saveState((cur) => ({ ...cur, lastUsageError: msg }), dataDir);
      return st.usage ? { ...st.usage, fromCache: true, error: msg } : { groups: [], fetchedAt: undefined, error: msg };
    } finally {
      inFlightUsage = null;
    }
  })();

  inFlightUsage = run;
  return run;
}

// Appends a quota reading to `quota-log.jsonl` when `quotaLog: true`, rotating past 3 MiB.
// Also updates `cachedReading` in state.json for cold-session fallback (`≥`).
export function persistQuotaReading(quotas, now, rawConfig, dataDir = getDataDir(), homeDir = os.homedir()) {
  const r = releve(quotas, now);
  if (!r) return undefined;

  saveState((cur) => ({ ...cur, cachedReading: r }), dataDir);

  const cfg = lireConfig(rawConfig, detectHostLocale());
  if (cfg.journal === null) return { reading: r };

  const logPath = resolveAgyQuotaLogPath(cfg.journal, homeDir);
  if (!logPath) return { reading: r };

  try {
    const existing = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
    const updated = majJournal(existing, r);
    if (!updated) return { reading: r, logPath, written: false };
    ensureDir(path.dirname(logPath));
    if (updated.archive !== undefined) {
      fs.writeFileSync(cheminArchive(logPath, now), updated.archive, 'utf8');
    }
    fs.writeFileSync(logPath, updated.texte, 'utf8');
    return { reading: r, logPath, written: true, key: cleReleve(r) };
  } catch {
    return { reading: r, logPath, written: false };
  }
}

// Reads the last N entries from quota-log.jsonl for sparkline/history display in the UI.
export function readQuotaLogHistory(rawConfig, limit = 40, homeDir = os.homedir()) {
  const cfg = lireConfig(rawConfig, detectHostLocale());
  if (cfg.journal === null) return { enabled: false, path: undefined, entries: [] };
  const logPath = resolveAgyQuotaLogPath(cfg.journal, homeDir);
  if (!logPath) return { enabled: true, path: undefined, entries: [] };
  try {
    const raw = fs.readFileSync(logPath, 'utf8');
    const lines = raw.split(/\r?\n/).filter(Boolean);
    const entries = [];
    for (let i = Math.max(0, lines.length - limit); i < lines.length; i++) {
      try {
        const o = JSON.parse(lines[i]);
        if (o?.ts) entries.push(o);
      } catch { /* skip */ }
    }
    return { enabled: true, path: logPath, entries };
  } catch {
    return { enabled: true, path: logPath, entries: [] };
  }
}

// Builds a full telemetry snapshot for the MCP App UI and /sonar command.
export async function buildLiveSnapshot({
  conversationId,
  cwd,
  transcriptPath,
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
  let session = conversationId
    ? sessions.find((s) => s.conversationId === conversationId)
    : sessions[0];
  if (!session && !transcriptPath) {
    const discovered = discoverLatestTranscript(homeDir);
    if (discovered) session = discovered;
  }

  const resolvedTranscript = transcriptPath || session?.transcriptPath || (conversationId ? findTranscriptBySessionId(conversationId, homeDir) : undefined);
  const resolvedCwd = cwd || session?.cwd || session?.workspacePaths?.[0];

  const [usage, repo] = await Promise.all([
    skipUsageFetch
      ? Promise.resolve(loadState(dataDir).usage)
      : fetchAgyUsage({ force: forceRefresh, dataDir, now }),
    getGitRepoInfo(resolvedCwd, { dataDir, now }),
  ]);

  const txFile = readTranscriptFile(resolvedTranscript);
  const tx = txFile ? parseAgyTranscript(txFile.text) : undefined;
  const model = tx?.model || session?.modelName;

  const groups = usage?.groups ?? [];
  const activeGroup = selectActiveGroup(groups, model);
  const stateBefore = loadState(dataDir);
  if (activeGroup?.quotas?.length && usage?.fetchedAt && (!usage.fromCache || stateBefore.cachedReading?.ts !== new Date(usage.fetchedAt).toISOString())) {
    persistQuotaReading(activeGroup.quotas, usage.fetchedAt, rawConfig, dataDir, homeDir);
  }

  const state = loadState(dataDir);
  const costEst = tx ? estimateSessionCost(tx.totalsByModel, rawConfig.modelPricing) : undefined;
  const cliCost = state.lastCliCost?.sessionId && state.lastCliCost.sessionId === (session?.conversationId || conversationId)
    ? state.lastCliCost.usd : undefined;
  const costUsd = cliCost ?? costEst?.usd;
  const costEstimated = cliCost === undefined && costEst !== undefined;

  const view = buildSonarView({
    groups,
    quotasFetchedAt: usage?.fetchedAt,
    cachedReading: state.cachedReading,
    cache: tx?.lastResponse,
    inferredTtl: tx?.inferredTtl,
    ttlForced: rawConfig.ttlForced === '5m' || rawConfig.ttlForced === '1h' ? rawConfig.ttlForced : undefined,
    model,
    repo,
    costUsd,
    bannerOverride: typeof rawConfig.banner === 'boolean' ? rawConfig.banner : undefined,
    hidden: Boolean(rawConfig.hidden),
  }, now, rawConfig, locale);

  const history = readQuotaLogHistory(rawConfig, 30, homeDir);

  return {
    now,
    locale,
    config: rawConfig,
    view,
    session: {
      conversationId: session?.conversationId ?? conversationId,
      cwd: resolvedCwd,
      transcriptPath: resolvedTranscript,
      model,
      totals: tx?.totals,
      totalsTruncated: Boolean(txFile?.truncated),
      costUsd,
      costEstimated,
      lastActivityAt: tx?.lastActivityAt ?? session?.updatedAt,
    },
    usage: {
      fetchedAt: usage?.fetchedAt,
      fromCache: Boolean(usage?.fromCache),
      error: usage?.error ?? state.lastUsageError,
    },
    quotaLog: history,
    sessions: sessions.slice(0, 8).map((s) => ({
      conversationId: s.conversationId,
      cwd: s.cwd,
      repoName: s.cwd ? path.basename(s.cwd) : undefined,
      modelName: s.modelName,
      updatedAt: s.updatedAt,
    })),
  };
}
