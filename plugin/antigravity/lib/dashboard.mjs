// Runs the bundled conso-tokens pipeline (plugin/dashboard/cli.mjs update) and opens dashboard.html in the browser.
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { browserOpenCommands, DASHBOARD_FLUSH_MS, parseDashboardPath } from '../../core/dashboard.mjs';
import { DEFAULTS } from '../../core/config.mjs';
import { execFileAsync } from './io.mjs';

/** Absolute path to the bundled conso-tokens CLI entry point. */
const CLI_PATH = fileURLToPath(new URL('../../dashboard/cli.mjs', import.meta.url));
/** Maximum time (ms) allowed for `cli.mjs update` before aborting. */
const UPDATE_TIMEOUT_MS = 120_000;
/** Oldest Node.js major version the dashboard runs on (`engines` in plugin/dashboard/package.json). */
const MIN_NODE_MAJOR = 22;
/** Maximum time (ms) allowed for the OS browser opener command. */
const OPEN_TIMEOUT_MS = 5_000;

/** Shared promise for deduplicating concurrent dashboard update requests. */
let activeRun = null;

/**
 * Opens a local file path in the user's default browser.
 * @param {string} filePath absolute path to dashboard.html
 * @returns {Promise<boolean>} true when an OS opener exited cleanly
 */
export async function openInBrowser(filePath) {
  const commands = browserOpenCommands(filePath, {
    platform: process.platform,
    systemRoot: process.env.SystemRoot || 'C:\\Windows',
    isWsl: Boolean(process.env.WSL_DISTRO_NAME),
  });
  for (const [bin, args] of commands) {
    try {
      await execFileAsync(bin, args, { timeout: OPEN_TIMEOUT_MS, windowsHide: true });
      return true;
    } catch { /* try next opener */ }
  }
  return false;
}

/**
 * Spawns `node plugin/dashboard/cli.mjs update --sonar` with Sonar's data and quota-log paths forwarded in the environment.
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
  const { stdout } = await execFileAsync(process.execPath, [CLI_PATH, 'update', '--sonar'], {
    timeout: UPDATE_TIMEOUT_MS,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    env: mergedEnv,
  });
  return parseDashboardPath(stdout, homeDir, mergedEnv.CONSO_TOKENS_DIR, path.sep);
}

/**
 * Refreshes the dashboard data after an answer, detached and without opening the browser. `cli.mjs --auto` decides
 * whether there is anything to do (last run at least `everyMs` old); it runs even before the first opening, so the
 * data stays fresh while sonar is active. `--auto-delay` lets the last answer's logs flush before anything is read.
 * @param {Object} [options] options
 * @param {function} [options.start] process starter, injectable for tests
 * @param {string} [options.nodeVersion] version of the Node.js running sonar, which also runs the update (for tests)
 * @param {number} [options.everyMs] minimum ms between two background runs (`dashboardEveryMin` setting)
 */
export function refreshInBackground({
  start = spawn, nodeVersion = process.versions.node, everyMs = DEFAULTS.dashboardEveryMs,
} = {}) {
  if (!(Number.parseInt(nodeVersion, 10) >= MIN_NODE_MAJOR)) return;
  try {
    const child = start(process.execPath, [CLI_PATH, 'update', '--sonar', '--auto',
      '--auto-gap', String(everyMs), '--auto-delay', String(DASHBOARD_FLUSH_MS)], {
      detached: true, stdio: 'ignore', windowsHide: true,
    });
    // A failed start is reported by an event, which would stop the hook if nobody listened.
    child.on('error', () => {});
    child.unref();
  } catch { /* never fail the host */ }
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
 * @param {string} [options.nodeVersion] version of the Node.js running sonar, which also runs the update (for tests)
 * @returns {Promise<{ ok: true, opened: boolean, path: string } | { ok: false, noNode?: boolean }>} outcome
 */
export function buildAndOpenDashboard({
  homeDir = os.homedir(),
  dataDir,
  quotaLogPath,
  env,
  openFile = openInBrowser,
  runUpdate = runBundledUpdate,
  nodeVersion = process.versions.node,
} = {}) {
  if (!(Number.parseInt(nodeVersion, 10) >= MIN_NODE_MAJOR)) return Promise.resolve({ ok: false, noNode: true });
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
    // parseDashboardPath can return undefined (empty stdout, no homeDir): report the failure, not an "undefined" path.
    if (!htmlPath) return { ok: false };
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
