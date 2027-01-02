// Pure dashboard path and browser-opener helpers shared by Claude and Antigravity. No I/O.

/**
 * Ms a background refresh waits before reading anything, so the last answer's transcript lines are flushed to disk
 * and included in that run. Passed to `cli.mjs` as `--auto-delay` by both launchers.
 */
export const DASHBOARD_FLUSH_MS = 10_000;

function toWinPath(p) {
  const s = String(p).replace(/\//g, '\\');
  return s.startsWith('\\\\') ? `\\\\${s.slice(2).replace(/\\+/g, '\\')}` : s.replace(/\\+/g, '\\');
}

function normalizeBase(p, sep) {
  const trimmed = p.replace(/[\\/]+$/, '');
  return sep === '\\' ? toWinPath(trimmed) : trimmed;
}

/**
 * Extracts the generated dashboard.html path from exporter stdout, falling back to CONSO_TOKENS_DIR or ~/.conso-tokens.
 * @param {string} stdout stdout emitted by `cli.mjs update`
 * @param {string | undefined} home user home directory, if known
 * @param {string | undefined} [consoDir] custom CONSO_TOKENS_DIR override, if set
 * @param {string} [sep] path separator used when building the fallback path
 * @returns {string | undefined} resolved path to dashboard.html, undefined if neither stdout nor home/consoDir is set
 */
export function parseDashboardPath(stdout, home, consoDir, sep = '/') {
  const match = /^dashboard -> (.+)$/m.exec(String(stdout ?? ''));
  if (match?.[1]?.trim()) return match[1].trim();
  const cleanHome = typeof home === 'string' && home ? normalizeBase(home, sep) : undefined;
  const custom = typeof consoDir === 'string' ? consoDir.trim() : '';
  if (custom) {
    let base = custom;
    if (custom === '~' && cleanHome) {
      base = cleanHome;
    } else if (/^~[\\/]/.test(custom) && cleanHome) {
      base = `${cleanHome}${sep}${custom.slice(2).replace(/[\\/]+/g, sep)}`;
    }
    return [normalizeBase(base, sep), 'data', 'dashboard.html'].join(sep);
  }
  return cleanHome ? [cleanHome, '.conso-tokens', 'data', 'dashboard.html'].join(sep) : undefined;
}

/**
 * Builds the OS-specific opener command list without invoking cmd.exe on Windows or `open` (`openvt`) on Linux.
 * @param {string} filePath absolute path to dashboard.html
 * @param {object} [env] host platform details
 * @param {string} [env.platform] platform name ('win32', 'darwin', 'linux', …)
 * @param {string} [env.systemRoot] Windows SystemRoot directory
 * @param {boolean} [env.isWsl] true when running inside Windows Subsystem for Linux
 * @returns {Array<[string, string[]]>} ordered `[binary, args]` candidates
 */
export function browserOpenCommands(
  filePath,
  { platform = 'linux', systemRoot = 'C:\\Windows', isWsl = false } = {},
) {
  if (platform === 'win32') {
    const cleanRoot = String(systemRoot || 'C:\\Windows').replace(/[\\/]+$/, '');
    const rundll = `${cleanRoot}\\System32\\rundll32.exe`;
    return [[rundll, ['url.dll,FileProtocolHandler', toWinPath(filePath)]]];
  }
  if (platform === 'darwin') {
    return [['open', [filePath]]];
  }
  return isWsl ? [['wslview', [filePath]], ['xdg-open', [filePath]]] : [['xdg-open', [filePath]]];
}
