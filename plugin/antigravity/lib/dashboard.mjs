// Runs the bundled conso-tokens pipeline (plugin/dashboard/cli.mjs update) and opens dashboard.html in the browser.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { execFileAsync } from './io.mjs';

const CLI_PATH = fileURLToPath(new URL('../../dashboard/cli.mjs', import.meta.url));
const UPDATE_TIMEOUT_MS = 120_000;
const OPEN_TIMEOUT_MS = 5_000;

/**
 * Extracts the generated dashboard.html path from exporter stdout, falling back to ~/.conso-tokens/data/dashboard.html.
 * @param {string} stdout stdout emitted by `cli.mjs update`
 * @param {string} homeDir user home directory
 * @returns {string} resolved path to dashboard.html
 */
export function parseDashboardPath(stdout, homeDir) {
  const match = /^dashboard -> (.+)$/m.exec(String(stdout ?? ''));
  if (match?.[1]?.trim()) return match[1].trim();
  return path.join(homeDir, '.conso-tokens', 'data', 'dashboard.html');
}

/**
 * Opens a local file path in the user's default browser.
 * @param {string} filePath absolute path to dashboard.html
 * @returns {Promise<boolean>} true when the OS opener exited cleanly
 */
export async function openInBrowser(filePath) {
  const commands = process.platform === 'win32'
    ? [['cmd.exe', ['/c', 'start', '', filePath]]]
    : process.platform === 'darwin'
      ? [['open', [filePath]], ['xdg-open', [filePath]]]
      : [['xdg-open', [filePath]], ['open', [filePath]]];

  for (const [bin, args] of commands) {
    try {
      await execFileAsync(bin, args, { timeout: OPEN_TIMEOUT_MS, windowsHide: true });
      return true;
    } catch { /* try next opener */ }
  }
  return false;
}

async function runBundledUpdate(homeDir, env) {
  const { stdout } = await execFileAsync(process.execPath, [CLI_PATH, 'update'], {
    timeout: UPDATE_TIMEOUT_MS,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    env: {
      ...process.env,
      HOME: homeDir,
      USERPROFILE: homeDir,
      CONSO_TOKENS_ANTIGRAVITY: '1',
      ...env,
    },
  });
  return parseDashboardPath(stdout, homeDir);
}

/**
 * Updates the bundled conso-tokens dashboard (emitting self-contained dashboard.html) and opens it in the browser.
 * @param {Object} [options] options
 * @param {string} [options.homeDir] user home directory
 * @param {Object} [options.env] extra environment variables for the update process
 * @param {(filePath: string) => Promise<boolean>} [options.openFile] browser opener override (for tests)
 * @param {(homeDir: string, env?: Object) => Promise<string>} [options.runUpdate] update runner override (for tests)
 * @returns {Promise<{ ok: true, opened: boolean, path: string } | { ok: false }>} outcome
 */
export async function buildAndOpenDashboard({
  homeDir = os.homedir(),
  env,
  openFile = openInBrowser,
  runUpdate = runBundledUpdate,
} = {}) {
  try {
    const htmlPath = await runUpdate(homeDir, env);
    const opened = await openFile(htmlPath);
    return { ok: true, opened: Boolean(opened), path: htmlPath };
  } catch {
    return { ok: false };
  }
}
