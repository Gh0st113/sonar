// Antigravity data folder, takeover of the old per-app data, user settings and state persistence.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hostLanguage, systemLocale } from '../../core/config.mjs';
import { readJsonFile, withLock, writeJsonFile } from './io.mjs';
import { APPS, MAX_SESSIONS, appendSessionIndex, mergeSessions } from './conversations.mjs';

// Windows looks for `git` in the working folder before PATH: a repository holding its own git.exe would get it run.
// This variable, read by Windows when a program is started, turns that off (no effect elsewhere).
process.env.NoDefaultCurrentDirectoryInExePath = '1';

/**
 * One folder for Antigravity Desktop and the `agy` CLI: settings, sessions, caches and logs. Each app originally had
 * its own (`plugin_data`), so one did not see the other's settings.
 * @returns {string} the shared Sonar data folder
 */
const SHARED_DIR = () => path.join(os.homedir(), '.gemini', 'sonar');

/**
 * Independent caches live in their own small files so concurrent writers (hook, refresh, MCP server, statusLine)
 * do not overwrite each other's read-modify-write. state.json keeps cachedReadings and lastCliCost.
 */
export const USAGE_FILE = 'usage-cache.json';

function resolveDataDirArg(argv = process.argv) {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--data-dir=')) return a.slice('--data-dir='.length) || undefined;
    if (a === '--data-dir' && argv[i + 1]) return argv[i + 1];
  }
  return undefined;
}

/**
 * SONAR_DATA_DIR or --data-dir replace the shared folder (tests). A relative path, an unexpanded ${PLUGIN_DATA} or an app's
 * own plugin_data folder is ignored: it would split the data again.
 * @returns {string} the Sonar data folder in use
 */
export function getDataDir() {
  const chosen = resolveDataDirArg() || process.env.SONAR_DATA_DIR;
  if (chosen && path.isAbsolute(chosen) && !/[\\/]plugin_data([\\/]|$)/.test(chosen)) return chosen;
  adoptOldData();
  return SHARED_DIR();
}

/**
 * Once, while the shared folder has no config.json: takes over what the old per-app folders kept. Settings are merged from the
 * oldest file to the newest, so a small CLI file does not erase the Desktop ones. The old folders are left as they are.
 * If it fails, this process sees default settings and the next one tries again.
 */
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
  // One entry per conversation, the newest. The shared folder may already hold some: an older version sometimes wrote there.
  const sessions = mergeSessions([dir, ...olds].map((d) => readOldJson(path.join(d, 'sessions.json'), Array.isArray)));
  if (sessions.length) writeJsonFile(path.join(dir, 'sessions.json'), sessions.toReversed().slice(0, MAX_SESSIONS));
  // The CLI did not see `quotaLog: true`: its conversations are missing from the index.
  if (settings.quotaLog === true) for (const s of sessions) appendSessionIndex(s, dir, s.updatedAt);
  fs.rmSync(path.join(dir, '.data-dir'), { force: true });
  // Last: this file marks the takeover as done.
  writeJsonFile(config, settings);
}

/**
 * Missing or damaged: undefined. A file that is there but cannot be read right now throws: its content is not lost.
 * @param {string} file path of the old JSON file
 * @param {function} isValid predicate the parsed value must satisfy
 * @returns {*} the parsed value, undefined when missing or damaged
 */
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

/**
 * Host locale from the Intl API and the system locale environment variables.
 * @returns {string} the host locale, '' when none can be determined
 */
export function detectHostLocale() {
  let intl = '';
  try {
    intl = Intl.DateTimeFormat().resolvedOptions().locale ?? '';
  } catch { /* ignore */ }
  const sys = systemLocale(process.env.LC_ALL, process.env.LC_MESSAGES, process.env.LANG);
  return hostLanguage(intl, sys);
}

/**
 * User settings from config.json.
 * @param {string} [dataDir] Sonar data folder
 * @returns {Object} the raw configuration, {} when missing or not an object
 */
export function loadUserConfig(dataDir = getDataDir()) {
  const file = path.join(dataDir, 'config.json');
  const raw = readJsonFile(file, {});
  return raw && typeof raw === 'object' ? raw : {};
}

/**
 * Merges a patch into config.json under the lock; undefined and null values delete their key.
 * @param {Object} patch settings to merge into the saved configuration
 * @param {string} [dataDir] Sonar data folder
 * @returns {Object} the saved configuration
 * @throws {Error} code EBUSY when the settings stay locked, EOLDDATA when an old per-app file cannot be read during the
 * takeover, or the file system's own error when the file cannot be written
 */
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

/**
 * State file content; unsound usage measurements are dropped so every reader keeps working.
 * @param {string} [dataDir] Sonar data folder
 * @param {string} [name] state file name
 * @returns {Object} the parsed state, {} when missing or damaged
 */
export function loadState(dataDir = getDataDir(), name = 'state.json') {
  const file = path.join(dataDir, name);
  const raw = readJsonFile(file, {});
  if (!raw || typeof raw !== 'object') return {};
  // A damaged measurement is left out: every reader would fail until the file is deleted by hand.
  const isSound = (u) => Array.isArray(u?.groups) && u.groups.every((g) => Array.isArray(g?.quotas)) && typeof u.fetchedAt === 'number' && Math.abs(u.fetchedAt) <= 8.64e15;
  for (const k of name === USAGE_FILE ? ['usage', 'cliUsage'] : []) if (!isSound(raw[k])) delete raw[k];
  return raw;
}

/**
 * Writes a state file under the lock, merging a patch object or applying an updater function; disk errors are ignored.
 * @param {Object | function} updater patch object, or function mapping the current state to the next one
 * @param {string} [dataDir] Sonar data folder
 * @param {string} [name] state file name
 */
export function saveState(updater, dataDir = getDataDir(), name = 'state.json') {
  withLock(dataDir, () => {
    const cur = loadState(dataDir, name);
    try {
      writeJsonFile(path.join(dataDir, name), typeof updater === 'function' ? updater(cur) : { ...cur, ...updater });
    } catch { /* disk error ignored */ }
  });
}
