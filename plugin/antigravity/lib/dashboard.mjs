// Runs the bundled conso-tokens pipeline (plugin/dashboard/cli.mjs update) and opens dashboard.html in the browser.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { execFileAsync } from './io.mjs';

/** Absolute path to the bundled conso-tokens CLI entry point. */
const CLI_PATH = fileURLToPath(new URL('../../dashboard/cli.mjs', import.meta.url));
/** Maximum time (ms) allowed for `cli.mjs update` before aborting. */
const UPDATE_TIMEOUT_MS = 120_000;
/** Maximum time (ms) allowed for the OS browser opener command. */
const OPEN_TIMEOUT_MS = 5_000;

/** Shared promise for deduplicating concurrent dashboard update requests. */
let activeRun = null;

/**
 * Extracts the generated dashboard.html path from exporter stdout, falling back to CONSO_TOKENS_DIR or ~/.conso-tokens.
 * @param {string} stdout stdout emitted by `cli.mjs update`
 * @param {string} homeDir user home directory
 * @param {string} [consoDir] custom CONSO_TOKENS_DIR override, if set
 * @returns {string} resolved path to dashboard.html
 */
export function parseDashboardPath(stdout, homeDir, consoDir = process.env.CONSO_TOKENS_DIR) {
  const match = /^dashboard -> (.+)$/m.exec(String(stdout ?? ''));
  if (match?.[1]?.trim()) return match[1].trim();
  const custom = typeof consoDir === 'string' ? consoDir.trim() : '';
  if (custom) {
    const base = custom === '~' || /^~[\\/]/.test(custom)
      ? path.join(homeDir, custom.slice(2))
      : custom;
    return path.join(base, 'data', 'dashboard.html');
  }
  return path.join(homeDir, '.conso-tokens', 'data', 'dashboard.html');
}

/**
 * Builds the OS-specific opener command list without invoking cmd.exe on Windows or `open` (`openvt`) on Linux.
 * @param {string} filePath absolute path to dashboard.html
 * @param {string} [platform] target platform (defaults to process.platform)
 * @param {string} [systemRoot] Windows SystemRoot directory
 * @returns {Array<[string, string[]]>} ordered `[binary, args]` candidates
 */
export function browserOpenCommands(
  filePath,
  platform = process.platform,
  systemRoot = process.env.SystemRoot || 'C:\\Windows',
  isWsl = Boolean(process.env.WSL_DISTRO_NAME),
) {
  if (platform === 'win32') {
    const rundll = path.win32.join(systemRoot, 'System32', 'rundll32.exe');
    return [[rundll, ['url.dll,FileProtocolHandler', path.win32.normalize(filePath)]]];
  }
  if (platform === 'darwin') {
    return [['open', [filePath]]];
  }
  return isWsl ? [['wslview', [filePath]], ['xdg-open', [filePath]]] : [['xdg-open', [filePath]]];
}

/**
 * Opens a local file path in the user's default browser.
 * @param {string} filePath absolute path to dashboard.html
 * @returns {Promise<boolean>} true when an OS opener exited cleanly
 */
export async function openInBrowser(filePath) {
  for (const [bin, args] of browserOpenCommands(filePath)) {
    try {
      await execFileAsync(bin, args, { timeout: OPEN_TIMEOUT_MS, windowsHide: true });
      return true;
    } catch { /* try next opener */ }
  }
  return false;
}

/**
 * Spawns `node plugin/dashboard/cli.mjs update` with Sonar's data and quota-log paths forwarded in the environment.
 * @param {string} homeDir user home directory
 * @param {Object} [env] extra environment variables
 * @returns {Promise<string>} path to the generated dashboard.html
 */
async function runBundledUpdate(homeDir, env) {
  const mergedEnv = {
    ...process.env,
    HOME: homeDir,
    USERPROFILE: homeDir,
    CONSO_TOKENS_ANTIGRAVITY: '1',
    ...env,
  };
  const { stdout } = await execFileAsync(process.execPath, [CLI_PATH, 'update'], {
    timeout: UPDATE_TIMEOUT_MS,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    env: mergedEnv,
  });
  return parseDashboardPath(stdout, homeDir, mergedEnv.CONSO_TOKENS_DIR);
}

/**
 * Updates the bundled conso-tokens dashboard (emitting self-contained dashboard.html) and opens it in the browser.
 * @param {Object} [options] options
 * @param {string} [options.homeDir] user home directory
 * @param {string} [options.dataDir] Sonar data directory (`SONAR_DATA_DIR`)
 * @param {string} [options.quotaLogPath] resolved Antigravity quota-log path
 * @param {Object} [options.env] extra environment variables for the update process
 * @param {(filePath: string) => Promise<boolean>} [options.openFile] browser opener override (for tests)
 * @param {(homeDir: string, env?: Object) => Promise<string>} [options.runUpdate] update runner override (for tests)
 * @returns {Promise<{ ok: true, opened: boolean, path: string } | { ok: false }>} outcome
 */
export function buildAndOpenDashboard({
  homeDir = os.homedir(),
  dataDir,
  quotaLogPath,
  env,
  openFile = openInBrowser,
  runUpdate = runBundledUpdate,
} = {}) {
  if (activeRun && runUpdate === runBundledUpdate) return activeRun;
  const forwardedEnv = {
    ...(dataDir ? { SONAR_DATA_DIR: dataDir } : {}),
    ...(quotaLogPath ? { SONAR_AGY_QUOTA_LOG: quotaLogPath } : {}),
    ...env,
  };
  const job = (async () => {
    let htmlPath;
    try {
      htmlPath = await runUpdate(homeDir, forwardedEnv);
    } catch {
      return { ok: false };
    }
    let opened = false;
    try {
      opened = Boolean(await openFile(htmlPath));
    } catch {
      opened = false;
    }
    return { ok: true, opened, path: htmlPath };
  })().finally(() => {
    if (activeRun === job) activeRun = null;
  });
  if (runUpdate === runBundledUpdate) activeRun = job;
  return job;
}
