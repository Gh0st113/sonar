// Local HTTP server for conso-tokens (node:http, zero dependencies, binds 127.0.0.1 only).
// Serves standalone page/index.html (with conso-local-api and conso-version metas injected), its ES modules,
// theme.css, bundled D3 v7 and <data>/export/*.json, plus protected POST /api/update (strict Host/Origin/Content-Type
// checks, read/write lock).
import { createServer as createHttpServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import {
  UPDATE_TIMEOUT_DEFAULT, UPDATE_TIMEOUT_MAX, UPDATE_TIMEOUT_MIN, parseAntigravity,
} from './settings.mjs';

export const DEFAULT_PORT = 8421;
export const LOCAL_HOST = '127.0.0.1';
const LOCAL_HOSTS = [LOCAL_HOST, 'localhost'];
const BODY_LIMIT = 1024;
const OUTPUT_LIMIT = 1024 * 1024;
const UPDATE_TIMEOUT_MS = UPDATE_TIMEOUT_DEFAULT * 1000;
const EXPORT_NAME = /^(_tables|[a-zA-Z0-9_-]+)\.json$/;
/**
 * Strict HTML CSP: no `'unsafe-inline'` on `script-src` or `style-src`; `style-src-attr` allows D3 `.style()` without
 * opening `<style>`. `default-src 'self'` and `connect-src 'self'` guarantee 100% offline operation.
 */
const CSP_HTML = "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; "
  + "img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; "
  + "form-action 'none'; frame-ancestors 'none'";
const JS_UTF8 = 'text/javascript; charset=utf-8';

/** Explicit allowlist: `page/package.json` and `page/vendor/d3.LICENSE` must never be served. */
export const STATIC_ASSETS = new Map([
  ['/theme.css', { file: 'theme.css', type: 'text/css; charset=utf-8' }],
  ['/theme-init.js', { file: 'theme-init.js', type: JS_UTF8 }],
  ['/app.js', { file: 'app.js', type: JS_UTF8 }],
  ['/context.js', { file: 'context.js', type: JS_UTF8 }],
  ['/update.js', { file: 'update.js', type: JS_UTF8 }],
  ['/antigravity-toggle.js', { file: 'antigravity-toggle.js', type: JS_UTF8 }],
  ['/page-settings.js', { file: 'page-settings.js', type: JS_UTF8 }],
  ['/data.js', { file: 'data.js', type: JS_UTF8 }],
  ['/antigravity.js', { file: 'antigravity.js', type: JS_UTF8 }],
  ['/claude.js', { file: 'claude.js', type: JS_UTF8 }],
  ['/models.js', { file: 'models.js', type: JS_UTF8 }],
  ['/view-utils.js', { file: 'view-utils.js', type: JS_UTF8 }],
  ['/overview.js', { file: 'overview.js', type: JS_UTF8 }],
  ['/view-calc.js', { file: 'view-calc.js', type: JS_UTF8 }],
  ['/charts-view.js', { file: 'charts-view.js', type: JS_UTF8 }],
  ['/charts.js', { file: 'charts.js', type: JS_UTF8 }],
  ['/charts-calc.js', { file: 'charts-calc.js', type: JS_UTF8 }],
  ['/charts-core.js', { file: 'charts-core.js', type: JS_UTF8 }],
  ['/charts-caps.js', { file: 'charts-caps.js', type: JS_UTF8 }],
  ['/charts-trends.js', { file: 'charts-trends.js', type: JS_UTF8 }],
  ['/charts-breakdown.js', { file: 'charts-breakdown.js', type: JS_UTF8 }],
  ['/tables.js', { file: 'tables.js', type: JS_UTF8 }],
  ['/labels.js', { file: 'labels.js', type: JS_UTF8 }],
  ['/glossary.js', { file: 'glossary.js', type: JS_UTF8 }],
  ['/vendor/d3.v7.min.js', { file: join('vendor', 'd3.v7.min.js'), type: JS_UTF8 }],
]);

export const validateHost = (hostHeader, port) => {
  if (typeof hostHeader !== 'string') return false;
  const host = hostHeader.toLowerCase();
  return LOCAL_HOSTS.some(expected => host === `${expected}:${port}`);
};

export const validateOrigin = (origin, port) => {
  if (typeof origin !== 'string') return false;
  const value = origin.toLowerCase();
  return LOCAL_HOSTS.some(expected => value === `http://${expected}:${port}`);
};

export const isValidExportName = segment => typeof segment === 'string' && EXPORT_NAME.test(segment);

export function validateUpdateRequest(req, port) {
  if (req.method !== 'POST') return { status: 405, message: 'Method not allowed (POST required)' };
  if (!validateHost(req.headers.host, port)) {
    return { status: 403, message: `Host header rejected (expected ${LOCAL_HOST}:${port} or localhost:${port})` };
  }
  if (!validateOrigin(req.headers.origin, port)) return { status: 403, message: 'Origin header rejected' };
  const secSite = req.headers['sec-fetch-site'];
  if (secSite !== undefined && secSite !== 'same-origin') {
    return { status: 403, message: 'Cross-site request rejected' };
  }
  const ct = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/json') return { status: 415, message: 'Content-Type application/json required' };
  return null;
}

/**
 * Reads the package version for the Settings menu; returns `''` if `package.json` is unreadable so the page omits it.
 * @param {string | URL} [file] path or URL to `package.json`
 * @returns {string} version string, or `''`
 */
export function readVersion(file = new URL('../package.json', import.meta.url)) {
  try { return String(JSON.parse(readFileSync(file, 'utf8')).version ?? ''); }
  catch { return ''; }
}

/** Written verbatim into HTML, so only a real version string is accepted. */
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/**
 * Builds the `conso-antigravity` meta tag (`"on"`, `"off"`, or `"unknown"` when `config.local.json` is unreadable,
 * followed by `"locked"` when the page cannot change it); returns `''` without a toggle.
 * @param {{ enabled: boolean | null, locked?: boolean } | null | undefined} state Antigravity toggle state
 * @returns {string} `<meta>` tag line, or `''`
 */
function antigravityMeta(state) {
  if (!state) return '';
  const enabled = { true: 'on', false: 'off' }[state.enabled] ?? 'unknown';
  return `  <meta name="conso-antigravity" content="${enabled}${state.locked ? ' locked' : ''}">\n`;
}

/**
 * Injects local-server meta tags (absent on disk) into `page/index.html` to enable the Refresh button, report the
 * server version, and expose the "Read Antigravity" toggle state.
 * @param {string} html raw HTML of `page/index.html`
 * @param {string} [version=''] package version string
 * @param {{ enabled: boolean | null, locked?: boolean } | null} [antigravity=null] toggle state
 * @returns {string} HTML with injected `<meta>` tags
 */
export function injectLocalApi(html, version = '', antigravity = null) {
  const text = String(html ?? '');
  const match = /<\/head\s*>/i.exec(text);
  if (!match) throw new Error('</head> tag not found in page/index.html');
  const idx = match.index;
  const versionTag = VERSION_RE.test(version) ? `  <meta name="conso-version" content="${version}">\n` : '';
  const tags = versionTag + antigravityMeta(antigravity);
  return `${text.slice(0, idx)}${tags}  <meta name="conso-local-api" content="1">\n${text.slice(idx)}`;
}

export function extractChecks(output) {
  const lines = String(output ?? '').split(/\r?\n/);
  const idx = lines.findIndex(l => l.startsWith('CHECKS:'));
  if (idx < 0) return { summary: null, details: [] };
  const details = [];
  for (let i = idx + 1; i < lines.length; i++) {
    if (!lines[i].startsWith('  ')) break;
    const text = lines[i].trim();
    if (text) details.push(text);
  }
  return { summary: lines[idx].slice('CHECKS:'.length).trim(), details };
}

export function parseServerOptions(argv) {
  let port = DEFAULT_PORT;
  let portSeen = false;
  let updateTimeoutS = null;
  let timeoutSeen = false;
  let noOpen = false;
  let sansOuvrir = false;
  let help = false;
  let demo = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { help = true; continue; }
    if (a === '--no-open') { noOpen = true; continue; }
    if (a === '--sans-ouvrir') { sansOuvrir = true; continue; }
    if (a === '--demo') {
      if (demo) throw new Error('--demo can only be specified once');
      demo = true;
      continue;
    }
    if (a === '--port') {
      if (portSeen) throw new Error('--port can only be specified once');
      const raw = argv[++i];
      if (!raw || !/^[0-9]+$/.test(raw)) throw new Error('--port expects an integer between 0 and 65535');
      const n = Number(raw);
      if (n < 0 || n > 65535) throw new Error('--port expects an integer between 0 and 65535');
      port = n;
      portSeen = true;
      continue;
    }
    if (a === '--update-timeout') {
      if (timeoutSeen) throw new Error('--update-timeout can only be specified once');
      const raw = argv[++i];
      const msg = `--update-timeout expects an integer between ${UPDATE_TIMEOUT_MIN} and ${UPDATE_TIMEOUT_MAX}`;
      if (!raw || !/^[0-9]+$/.test(raw)) throw new Error(msg);
      const n = Number(raw);
      if (n < UPDATE_TIMEOUT_MIN || n > UPDATE_TIMEOUT_MAX) throw new Error(msg);
      updateTimeoutS = n;
      timeoutSeen = true;
      continue;
    }
    throw new Error(`unknown option "${a}"`);
  }
  if (noOpen && sansOuvrir) {
    throw new Error('--no-open and --sans-ouvrir: two names for the same option, keep only one');
  }
  return { port, noOpen: noOpen || sansOuvrir, help, updateTimeoutS, demo };
}

/**
 * Maximum wait when sonar is running a background refresh at the same time (~2 s). Capped at half the step timeout so
 * the rest goes to computation and contention reports "busy" instead of "timed out".
 */
const LOCK_WAIT_MS = 4000;

function runScript(scriptPath, { timeoutMs = UPDATE_TIMEOUT_MS, signal, env, args = [] } = {}) {
  return new Promise(resolveProm => {
    if (signal?.aborted) return resolveProm({ code: 1, stdout: '', stderr: 'Server shutting down', timedOut: false });
    // windowsHide: when launched without a console, the server would otherwise flash one per script on Windows
    const child = spawn(process.execPath, [scriptPath, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      env: { ...(env ?? process.env), CONSO_TOKENS_ATTENTE_MS: String(Math.min(LOCK_WAIT_MS, timeoutMs / 2)) },
    });
    const outChunks = [];
    const errChunks = [];
    let outSize = 0;
    let errSize = 0;
    let timedOut = false;
    const collect = (chunks, size, chunk) => {
      if (size >= OUTPUT_LIMIT) return size;
      chunks.push(chunk);
      return size + chunk.length;
    };
    child.stdout.on('data', d => { outSize = collect(outChunks, outSize, d); });
    child.stderr.on('data', d => { errSize = collect(errChunks, errSize, d); });
    const onAbort = () => { child.kill(); };
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    const finish = (code, extraErr) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const stdout = Buffer.concat(outChunks).toString('utf8');
      const stderr = extraErr ?? Buffer.concat(errChunks).toString('utf8');
      resolveProm({ code, stdout, stderr, timedOut });
    };
    child.on('error', e => finish(1, e.message));
    child.on('close', code => finish(code ?? 1));
  });
}

/**
 * Matches an error prefix including optional internal Node error codes (e.g. `Error [ERR_MODULE_NOT_FOUND]: `) so a
 * trailing property block ending in `}` is not selected instead of the real message.
 */
const ERROR_PREFIX = /^[A-Za-z]*Error(?: \[[A-Z0-9_]+\])?: /;
/**
 * Extracts a concise error message from script stderr/stdout. Uncaught exceptions end with a stack trace then
 * `"Node.js vXX"`, so this picks the last `...Error: ...` line, or the last non-stack, non-Node-version line.
 * @param {string} text captured script output
 * @returns {string} extracted message, or `''`
 */
export function errorMessage(text) {
  const lines = String(text ?? '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const errLine = lines.findLast(l => ERROR_PREFIX.test(l));
  if (errLine) return errLine.replace(ERROR_PREFIX, '');
  return lines.findLast(l => !l.startsWith('at ') && !/^Node\.js v[0-9]/.test(l)) ?? '';
}

function timeoutMessage(step, timeoutMs) {
  const duration = timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)} s` : `${timeoutMs} ms`;
  return `Timed out (${step}, limit ${duration}) — `
    + 'increase updateTimeoutSeconds in config.local.json or --update-timeout';
}

export async function runDefaultUpdate(codeDir, { timeoutMs = UPDATE_TIMEOUT_MS, signal, env } = {}) {
  const agg = await runScript(join(codeDir, 'aggregate.mjs'), { timeoutMs, signal, env });
  if (agg.code !== 0) {
    const msg = agg.timedOut
      ? timeoutMessage('aggregate', timeoutMs)
      : errorMessage(agg.stderr || agg.stdout) || 'aggregate failed';
    return { ok: false, step: 'aggregate', ...(agg.code === 3 ? { error: 'busy' } : {}), message: msg };
  }
  const exp = await runScript(join(codeDir, 'export.mjs'), { timeoutMs, signal, env });
  if (exp.code !== 0) {
    const msg = exp.timedOut
      ? timeoutMessage('export', timeoutMs)
      : errorMessage(exp.stderr || exp.stdout) || 'export failed';
    return { ok: false, step: 'export', ...(exp.code === 3 ? { error: 'busy' } : {}), message: msg };
  }
  const { summary, details } = extractChecks(exp.stdout);
  return { ok: true, checks: summary ?? 'unknown', checksDetails: details };
}

/**
 * Prepares an isolated simulated dataset in a temp directory with no access to real logs or `config.local.json`.
 * @param {string} codeDir dashboard package root directory
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options] timeout and abort signal
 * @returns {Promise<{ root: string, dataDir: string, env: Object, cleanup: () => void }>} temp demo environment
 */
export async function prepareDemo(codeDir, { timeoutMs = UPDATE_TIMEOUT_MS, signal } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'conso-tokens-demo-'));
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    try {
      rmSync(root, { recursive: true, force: true });
      cleaned = true;
    } catch { /* already removed or locked: another attempt remains possible */ }
  };

  const home = join(root, 'home');
  // The generator writes the demo config there (Antigravity source enabled)
  const base = join(home, '.conso-tokens');
  // Also redirect APPDATA / LOCALAPPDATA / XDG_CONFIG_HOME to prevent any leak to the real user profile
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'),
    CONSO_TOKENS_DIR: base,
  };

  try {
    const gen = await runScript(
      join(codeDir, 'demo/generate-demo.mjs'),
      { timeoutMs, signal, env, args: [home] },
    );
    if (gen.code !== 0) {
      const msg = gen.timedOut
        ? timeoutMessage('demo', timeoutMs)
        : errorMessage(gen.stderr || gen.stdout) || 'Failed to generate simulated data';
      throw new Error(msg);
    }
    const upd = await runDefaultUpdate(codeDir, { timeoutMs, signal, env });
    if (!upd.ok) {
      throw new Error(upd.message || `${upd.step ?? 'update'} failed`);
    }
    if (signal?.aborted) throw new Error('Server shutting down');
  } catch (e) {
    cleanup();
    throw e;
  }

  return { root, dataDir: join(base, 'data'), env, cleanup };
}

function readLimitedBody(req) {
  return new Promise((resolveProm, rejectProm) => {
    const length = Number(req.headers['content-length']);
    if (Number.isFinite(length) && length > BODY_LIMIT) {
      rejectProm(Object.assign(new Error('Body too large'), { status: 413 }));
      return;
    }
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on('data', chunk => {
      if (settled) return;
      size += chunk.length;
      if (size > BODY_LIMIT) {
        settled = true;
        chunks.length = 0;
        req.pause();
        rejectProm(Object.assign(new Error('Body too large'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolveProm(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('close', () => {
      if (!settled && !req.complete) {
        settled = true;
        rejectProm(Object.assign(new Error('Connection closed before end of request'), { status: 400 }));
      }
    });
    req.on('error', e => { if (!settled) { settled = true; rejectProm(e); } });
  });
}

function buildHeaders(type, extra = {}) {
  return {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    ...extra,
  };
}

function sendText(res, status, text, extra = {}) {
  if (res.writableEnded) return;
  res.writeHead(status, buildHeaders('text/plain; charset=utf-8', extra));
  res.end(text);
}

function sendJson(res, status, value, extra = {}) {
  if (res.writableEnded) return;
  res.writeHead(status, buildHeaders('application/json; charset=utf-8', extra));
  res.end(JSON.stringify(value));
}

/**
 * Creates the local HTTP dashboard server bound to `127.0.0.1` with static asset serving, export reads, and locked
 * `POST /api/update` handling.
 * @param {Object} options server configuration
 * @param {string} options.pageDir path to the `page/` directory
 * @param {string} options.dataDir data directory containing `export/`
 * @param {(opts: { signal: AbortSignal }) => Promise<Object>} options.runUpdate update runner callback
 * @param {{ read: () => Object, write: (enabled: boolean) => void, capture?: () => () => void } | null}
 *   [options.settings=null] hooks for the "Read Antigravity" toggle (absent in demo mode)
 * @param {number} [options.port=DEFAULT_PORT] TCP port to bind
 * @returns {{ server: import('node:http').Server, start: () => Promise<{ host: string, port: number, url: string }>,
 *   stop: () => Promise<void> }} server instance and lifecycle controls
 */
export function createServer({ pageDir, dataDir, runUpdate, settings = null, port = DEFAULT_PORT }) {
  const pageRoot = resolve(pageDir);
  const exportDir = resolve(dataDir, 'export');
  const stopCtrl = new AbortController();
  const version = readVersion();
  let updateInFlight = null;
  let activeReads = 0;
  const readWaiters = [];
  let generation = 0;

  const actualPort = () => {
    const addr = server.address();
    return addr && typeof addr === 'object' ? addr.port : port;
  };

  // Generation token: changes on every POST /api/update AND when _tables.json is rewritten outside the server
  const generationToken = async () => {
    const info = await stat(join(exportDir, '_tables.json')).catch(() => null);
    return `${generation}-${Math.trunc(info?.mtimeMs ?? 0)}`;
  };

  async function waitForUpdateEnd(res) {
    while (updateInFlight) {
      let disconnected = false;
      let wake = null;
      const onClose = () => {
        if (!res.writableFinished) { disconnected = true; wake?.(); }
      };
      res.once('close', onClose);
      try {
        await Promise.race([updateInFlight, new Promise(r => { wake = r; })]);
      } finally {
        res.off('close', onClose);
      }
      if (disconnected) return false;
    }
    return true;
  }

  async function serveExport(req, res, segment) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendText(res, 405, 'Method not allowed', { Allow: 'GET, HEAD', Connection: 'close' });
    }
    const secSite = req.headers['sec-fetch-site'];
    if (secSite !== undefined && secSite !== 'same-origin') {
      return sendText(res, 403, 'Cross-site request rejected', { Connection: 'close' });
    }
    if (!isValidExportName(segment)) return sendText(res, 404, 'Not found');
    const filePath = resolve(exportDir, segment);
    if (!filePath.startsWith(exportDir + sep)) return sendText(res, 404, 'Not found');

    if (!(await waitForUpdateEnd(res))) return;
    activeReads++;
    try {
      const content = await readFile(filePath);
      const gen = await generationToken();
      if (res.writableEnded) return;
      res.writeHead(200, buildHeaders('application/json; charset=utf-8', { 'X-Conso-Gen': gen }));
      res.end(req.method === 'HEAD' ? undefined : content);
    } catch (e) {
      if (e.code === 'ENOENT') sendText(res, 404, 'Table not found');
      else sendText(res, 500, 'Read failed');
    } finally {
      activeReads--;
      if (activeReads === 0) while (readWaiters.length) readWaiters.shift()();
    }
  }

  // Returns { refusal } or { restore } once the choice is saved. The config.local.json lock is checked here too:
  // a tab opened before the key was added would otherwise write a hidden choice that wakes up once the key is removed.
  function saveChoice(value) {
    if (!settings) {
      return { refusal: { status: 400, message: 'Antigravity reading is not configurable on this server' } };
    }
    const state = settings.read();
    if (state.enabled === null) {
      return { refusal: { status: 403, message: 'config.local.json is unreadable: fix it first' } };
    }
    if (state.locked) {
      return {
        refusal: { status: 403, message: 'Antigravity reading is locked by the antigravity key in config.local.json' },
      };
    }
    let choice;
    try { choice = parseAntigravity(value); }
    catch (e) { return { refusal: { status: 400, message: `antigravity ${e.message}` } }; }
    let restore;
    try {
      restore = settings.capture ? settings.capture() : () => settings.write(state.enabled);
      settings.write(choice.enabled);
    } catch (e) {
      return { refusal: { status: 500, message: `Unable to save choice (${e.code ?? e.message})` } };
    }
    return { restore };
  }

  async function handleUpdate(req, res) {
    const refusal = validateUpdateRequest(req, actualPort());
    if (refusal) {
      const extra = refusal.status === 405 ? { Allow: 'POST', Connection: 'close' } : { Connection: 'close' };
      return sendJson(res, refusal.status, { ok: false, message: refusal.message }, extra);
    }
    // Once the body is read and valid, every response returns the actual toggle state, even after a failure
    const reply = (status, body) => (
      sendJson(res, status, settings ? { ...body, antigravity: settings.read() } : body)
    );
    let choice;
    let raw = '';
    try { raw = await readLimitedBody(req); }
    catch (e) {
      const status = e.status === 413 ? 413 : 400;
      const extra = status === 413 ? { Connection: 'close' } : {};
      return sendJson(res, status, { ok: false, message: e.message }, extra);
    }
    if (raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return sendJson(res, 400, { ok: false, message: 'Invalid JSON body' });
        }
        choice = parsed.antigravity;
      } catch {
        return sendJson(res, 400, { ok: false, message: 'Invalid JSON body' });
      }
    }
    // Acquire lock synchronously before any await: two simultaneous POSTs can never run two writes at once
    if (updateInFlight) {
      return reply(409, { ok: false, error: 'busy', message: 'Update already in progress' });
    }
    let releaseUpdate;
    updateInFlight = new Promise(r => { releaseUpdate = r; });
    const startMs = Date.now();
    let restoreChoice = null;
    try {
      // Under the lock: the source must not turn on between aggregate and export
      if (choice !== undefined) {
        const saved = saveChoice(choice);
        if (saved.refusal) return reply(saved.refusal.status, { ok: false, message: saved.refusal.message });
        restoreChoice = saved.restore;
      }
      if (activeReads > 0) await new Promise(r => readWaiters.push(r));
      const result = await runUpdate({ signal: stopCtrl.signal });
      generation++;
      if (!result?.ok) {
        // If aggregate already created or removed donnees-antigravity.json, keep the new choice; otherwise restore
        if (result?.step !== 'export') {
          try { restoreChoice?.(); } catch { /* response reports the actual on-disk state */ }
        }
        const status = result?.error === 'busy' ? 409 : 500;
        return reply(status, {
          ok: false,
          ...(result?.error ? { error: result.error } : {}),
          step: result?.step ?? 'update',
          message: result?.message || 'Update failed',
        });
      }
      return reply(200, {
        ok: true,
        checks: result.checks ?? 'OK',
        checksDetails: Array.isArray(result.checksDetails) ? result.checksDetails : [],
        durationMs: Date.now() - startMs,
        updatedAt: new Date().toISOString(),
      });
    } catch (e) {
      generation++;
      try { restoreChoice?.(); } catch { /* response reports the actual on-disk state */ }
      return reply(500, { ok: false, step: 'update', message: e?.message || 'Internal error' });
    } finally {
      updateInFlight = null;
      releaseUpdate();
    }
  }

  async function handleRequest(req, res) {
    const p = actualPort();
    if (!validateHost(req.headers.host, p)) {
      return sendText(
        res, 403, `Access restricted to http://${LOCAL_HOST}:${p}/ or http://localhost:${p}/`, { Connection: 'close' },
      );
    }
    let pathname;
    try { pathname = new URL(req.url ?? '/', `http://${LOCAL_HOST}:${p}`).pathname; }
    catch { return sendText(res, 400, 'Invalid request', { Connection: 'close' }); }

    if (pathname === '/api/update') { await handleUpdate(req, res); return; }
    if (pathname.startsWith('/export/')) { await serveExport(req, res, pathname.slice('/export/'.length)); return; }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendText(res, 405, 'Method not allowed', { Allow: 'GET, HEAD', Connection: 'close' });
    }
    if (pathname === '/favicon.ico') {
      res.writeHead(204, buildHeaders('image/x-icon'));
      return res.end();
    }
    if (pathname === '/' || pathname === '/index.html') {
      let html;
      try { html = await readFile(join(pageRoot, 'index.html'), 'utf8'); }
      catch { return sendText(res, 500, 'Page not found'); }
      let page;
      try { page = injectLocalApi(html, version, settings?.read()); }
      catch (e) { return sendText(res, 500, e.message); }
      res.writeHead(200, buildHeaders('text/html; charset=utf-8', {
        'Content-Security-Policy': CSP_HTML,
        'Cross-Origin-Opener-Policy': 'same-origin',
      }));
      return res.end(req.method === 'HEAD' ? undefined : page);
    }
    const asset = STATIC_ASSETS.get(pathname);
    if (asset) {
      try {
        const content = await readFile(join(pageRoot, asset.file));
        res.writeHead(200, buildHeaders(asset.type));
        return res.end(req.method === 'HEAD' ? undefined : content);
      } catch {
        return sendText(res, 404, 'Resource not found');
      }
    }
    return sendText(res, 404, 'Not found');
  }

  // Last-resort safety net: an unhandled rejection inside createHttpServer would crash Node
  const server = createHttpServer(async (req, res) => {
    try {
      await handleRequest(req, res);
    } catch (e) {
      console.error('server: unexpected error:', e);
      if (!res.headersSent) {
        try {
          sendText(res, 500, 'Internal error', { Connection: 'close' });
          return;
        } catch { /* socket already closed */ }
      }
      if (!res.writableEnded && !res.destroyed) res.destroy();
    }
  });

  const start = () => new Promise((resolveProm, rejectProm) => {
    server.once('error', rejectProm);
    server.listen(port, LOCAL_HOST, () => {
      server.off('error', rejectProm);
      const p = actualPort();
      resolveProm({ host: LOCAL_HOST, port: p, url: `http://${LOCAL_HOST}:${p}/` });
    });
  });

  const stop = async () => {
    stopCtrl.abort();
    server.closeAllConnections?.();
    await new Promise(resolveProm => server.close(() => resolveProm()));
    if (updateInFlight) await updateInFlight;
  };

  return { server, start, stop };
}
