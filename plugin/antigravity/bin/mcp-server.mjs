#!/usr/bin/env node
// Zero-dependency MCP App stdio server for Antigravity Sonar (SEP-1865 + Antigravity UI extensions).
// Exposes one model-visible tool (`sonar_open`) mounted in both the Side Pane (`aux_pane`) and Global Sidebar (`global`),
// plus three app-only tools (`sonar_snapshot`, `sonar_set_config`, `sonar_dashboard`) for zero-token live polling, eager config writes, and dashboard launch.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import { readConfig } from '../../core/config.mjs';
import { PALETTE } from '../../core/gauge.mjs';
import { textsFor } from '../../core/texts.mjs';
import { applyCommand, refusal } from '../lib/commands.mjs';
import { buildAndOpenDashboard } from '../lib/dashboard.mjs';
import { isMainModule, readJsonFile } from '../lib/io.mjs';
import { readQuotaLogText, resolveAgyQuotaLogPath } from '../lib/quota-log.mjs';
import { checkArguments } from '../lib/settings.mjs';
import {
  PERCENT, buildLiveSnapshot, buildTextSummary, formatStructuredSnapshot,
} from '../lib/snapshot.mjs';
import { detectHostLocale, getDataDir, loadUserConfig, saveUserConfig } from '../lib/store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.resolve(__dirname, '../ui');
const APP_URI = 'ui://sonar/app.html';
/** A label only: a manifest that cannot be read does not stop the panel. */
const version = String(readJsonFile(path.join(__dirname, '../../.antigravity-plugin/plugin.json'), {})?.version ?? '0');
const SERVER_INFO = { name: 'sonar', version };
const DEFAULT_PROTOCOL = '2025-03-26';

/**
 * The model reads the texts of `sonar_open` with every request: keep them short. SKILL.md, read only when it is needed,
 * lists the commands, and an unknown one is answered with that list.
 */
export const TOOLS = [
  {
    name: 'sonar_open',
    title: 'Sonar',
    description: 'Open the Sonar panel (usage limits, cache, git branch, cost) or apply a /sonar command.',
    inputSchema: {
      type: 'object',
      properties: {
        args: { type: 'string', description: 'Text typed after /sonar, if any.' },
        conversationId: { type: 'string', description: 'Conversation to show.' },
        cwd: { type: 'string', description: 'Open workspace folder, for git status.' },
        forceRefresh: { type: 'boolean', description: 'Measure the quotas again now.' },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Sonar' },
          { type: 'global', title: 'Sonar' },
        ],
      },
    },
  },
  {
    name: 'sonar_snapshot',
    title: 'Sonar Snapshot',
    description: 'Fetch live Sonar snapshot for the UI (app-only, zero model tokens).',
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: { type: 'string' },
        cwd: { type: 'string' },
        forceRefresh: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  {
    name: 'sonar_set_config',
    title: 'Save Sonar Settings',
    description: 'Persist Sonar user settings immediately and return a refreshed snapshot (app-only).',
    inputSchema: {
      type: 'object',
      properties: {
        language: { type: 'string', enum: ['auto', 'en', 'fr'] },
        clock: { type: 'string', enum: ['auto', '24h', '12h'] },
        banner: { type: 'boolean' },
        hidden: { type: 'boolean' },
        ttlForced: { type: ['string', 'null'], enum: ['auto', '5m', '1h', null] },
        segments: { type: 'string' },
        otherPools: { type: 'boolean' },
        quotaHistory: { type: 'boolean' },
        paceWarn: PERCENT,
        paceAlert: PERCENT,
        quotaWarn: PERCENT,
        quotaAlert: PERCENT,
        protectedBranches: { type: 'string' },
        quotaLog: { type: 'boolean' },
        quotaLogPath: { type: 'string' },
        conversationId: { type: 'string' },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  {
    name: 'sonar_dashboard',
    title: 'Open Usage Dashboard',
    description: 'Update and open the bundled self-contained usage dashboard HTML in the browser (app-only).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
];

/** The single UI resource: the Sonar dashboard page. */
export const RESOURCES = [
  {
    uri: APP_URI,
    name: 'Sonar Dashboard',
    description: 'Interactive Sonar usage pace, prompt cache, git branch, and cost dashboard.',
    mimeType: 'text/html;profile=mcp-app',
    _meta: { ui: { prefersBorder: false } },
  },
];

/**
 * One self-contained page built from the plain sources on each read: Antigravity's `default-src 'none'` CSP
 * allows no external script or style, and reading the sources each time needs no build step.
 * @returns {string} the HTML page sent for resources/read
 */
function readUiHtml() {
  const palette = Object.entries(PALETTE).map(([name, hex]) => `--${name}: ${hex};`).join(' ');
  const css = `:root { ${palette} }\n${fs.readFileSync(path.join(UI_DIR, 'styles.css'), 'utf8')}`;
  const js = fs.readFileSync(path.join(UI_DIR, 'app.js'), 'utf8').replace(/<\/script>/gi, '<\\/script>');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sonar</title>
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<div id="settings" class="wrap"></div>
<script>(() => {
const SONAR_VERSION = ${JSON.stringify(version)};
${js}
})();</script>
</body>
</html>
`;
}

function refusalReply(id, field, dataDir) {
  return { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: refusal(field, dataDir) }] } };
}

function shortHomePath(filePath, homeDir) {
  if (typeof filePath !== 'string') return filePath;
  const home = `${homeDir.split(path.sep).join('/').replace(/\/+$/, '')}/`;
  const full = filePath.trim().split(path.sep).join('/');
  const same = process.platform === 'win32' ? full.toLowerCase().startsWith(home.toLowerCase()) : full.startsWith(home);
  return same ? `~/${full.slice(home.length)}` : filePath;
}

function formatDashboardReply(res, language, homeDir) {
  const txt = textsFor(language);
  if (!res.ok) return { ok: false, opened: false, path: null, message: res.noNode ? txt.dashboardNoNode : txt.dashboardFailed };
  const displayPath = shortHomePath(res.path, homeDir);
  return {
    ok: true,
    opened: res.opened,
    path: displayPath,
    message: res.opened ? txt.dashboardOpened(displayPath) : txt.dashboardWritten(displayPath),
  };
}

async function sonarOpen(id, args, { dataDir, homeDir, skipUsageFetch, openFile, runUpdate, nodeVersion }) {
  const applied = applyCommand(args.args, dataDir, homeDir);
  const snap = await buildLiveSnapshot({
    conversationId: args.conversationId,
    cwd: args.cwd,
    forceRefresh: args.forceRefresh || applied.forceRefresh,
    skipUsageFetch,
    dataDir,
    homeDir,
  });
  let message = typeof applied.message === 'function' ? applied.message(snap) : applied.message;
  if (applied.openDashboard) {
    const home = homeDir ?? os.homedir();
    const rawCfg = loadUserConfig(dataDir);
    const quotaLogPath = resolveAgyQuotaLogPath(snap.view.cfg.log ?? rawCfg?.quotaLogPath, home, dataDir);
    const res = await buildAndOpenDashboard({ homeDir: home, dataDir, quotaLogPath, openFile, runUpdate, nodeVersion });
    message = formatDashboardReply(res, snap.view.cfg.language, home).message;
  }
  const structured = formatStructuredSnapshot(snap, message);
  const text = buildTextSummary(snap, message);
  return {
    jsonrpc: '2.0',
    id,
    result: {
      content: [{ type: 'text', text }],
      structuredContent: structured,
    },
  };
}

async function sonarDashboard(id, { dataDir, homeDir, openFile, runUpdate, nodeVersion }) {
  const home = homeDir ?? os.homedir();
  const rawCfg = loadUserConfig(dataDir);
  const cfg = readConfig(rawCfg, detectHostLocale());
  const quotaLogPath = resolveAgyQuotaLogPath(cfg.log ?? rawCfg?.quotaLogPath, home, dataDir);
  const res = await buildAndOpenDashboard({ homeDir: home, dataDir, quotaLogPath, openFile, runUpdate, nodeVersion });
  const reply = formatDashboardReply(res, cfg.language, home);
  return {
    jsonrpc: '2.0',
    id,
    result: {
      ...(reply.ok ? {} : { isError: true }),
      content: [{ type: 'text', text: reply.message }],
      structuredContent: reply,
    },
  };
}

async function sonarSnapshot(id, args, { dataDir, homeDir, skipUsageFetch }) {
  const snap = await buildLiveSnapshot({
    conversationId: args.conversationId,
    cwd: args.cwd,
    panel: true,
    forceRefresh: args.forceRefresh,
    skipUsageFetch,
    dataDir,
    homeDir,
  });
  const structured = formatStructuredSnapshot(snap);
  return {
    jsonrpc: '2.0',
    id,
    result: {
      content: [{ type: 'text', text: structured.summaryText }],
      structuredContent: structured,
    },
  };
}

async function sonarSetConfig(id, args, { dataDir, homeDir, skipUsageFetch }) {
  const { conversationId, ...patch } = args;
  if (patch.ttlForced === 'auto') patch.ttlForced = null;
  // Check log changes against the settings that would be saved, including a blank path while logging stays on.
  const current = loadUserConfig(dataDir);
  const touchesLog = patch.quotaLog !== undefined || patch.quotaLogPath !== undefined;
  const logEnabled = patch.quotaLog ?? current.quotaLog === true;
  const logPath = patch.quotaLogPath ?? current.quotaLogPath;
  if (touchesLog && (logEnabled || patch.quotaLogPath?.trim()) && readQuotaLogText(resolveAgyQuotaLogPath(logPath, homeDir ?? os.homedir(), dataDir)) === undefined) return refusalReply(id, 'quotaLogPath', dataDir);
  // As /sonar banner does: a banner turned on while the status line is hidden would not show.
  saveUserConfig(patch.banner ? { hidden: null, ...patch } : patch, dataDir);
  const snap = await buildLiveSnapshot({ conversationId, panel: true, skipUsageFetch, dataDir, homeDir });
  const structured = formatStructuredSnapshot(snap);
  return {
    jsonrpc: '2.0',
    id,
    result: {
      content: [{ type: 'text', text: structured.stateLine }],
      structuredContent: structured,
    },
  };
}

/**
 * Dispatches one JSON-RPC message (initialize, ping, tools/list, resources/*, tools/call) and returns the reply.
 * @param {Object} msg parsed JSON-RPC message
 * @param {Object} [options] server options
 * @param {string} [options.dataDir] Sonar data folder
 * @param {string} [options.homeDir] where transcripts are looked up; tests pass a temp dir so they never read real conversations
 * @param {boolean} [options.skipUsageFetch] reuse the cached measurement instead of running `agy usage`
 * @returns {Promise<Object | null>} the JSON-RPC reply, null for notifications
 */
export async function handleRpcMessage(
  msg,
  { dataDir = getDataDir(), homeDir, skipUsageFetch = false, openFile, runUpdate, nodeVersion } = {},
) {
  if (!msg || typeof msg !== 'object') return null;
  const { id, method, params } = msg;

  // Notifications have no id and expect no reply.
  if (id === undefined || id === null) return null;

  try {
    if (method === 'initialize') {
      const protocolVersion = typeof params?.protocolVersion === 'string' ? params.protocolVersion : DEFAULT_PROTOCOL;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: SERVER_INFO,
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    }

    if (method === 'resources/list') {
      return { jsonrpc: '2.0', id, result: { resources: RESOURCES } };
    }

    if (method === 'resources/read') {
      const uri = params?.uri;
      if (uri !== APP_URI) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32002, message: `Unknown resource: ${uri}` },
        };
      }
      const html = readUiHtml();
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri: APP_URI,
              mimeType: 'text/html;profile=mcp-app',
              text: html,
              _meta: { ui: { prefersBorder: false } },
            },
          ],
        },
      };
    }

    if (method === 'tools/call') {
      const name = params?.name;
      const tool = TOOLS.find((t) => t.name === name);
      const { values: args, bad } = tool ? checkArguments(tool.inputSchema, params?.arguments) : {};
      if (bad) return refusalReply(id, bad, dataDir);

      const opts = { dataDir, homeDir, skipUsageFetch, openFile, runUpdate, nodeVersion };
      // Await inside the try: tool errors become JSON-RPC responses.
      if (name === 'sonar_open') return await sonarOpen(id, args, opts);
      if (name === 'sonar_snapshot') return await sonarSnapshot(id, args, opts);
      if (name === 'sonar_set_config') return await sonarSetConfig(id, args, opts);
      if (name === 'sonar_dashboard') return await sonarDashboard(id, opts);

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown tool: ${name}` },
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    if (method === 'tools/call' && ['EBUSY', 'EOLDDATA', 'EPERM', 'EACCES', 'EROFS'].includes(err?.code)) {
      const fr = readConfig(loadUserConfig(dataDir), detectHostLocale()).language === 'fr';
      const old = '~/.gemini/antigravity*/plugin_data/sonar';
      const text = err.code === 'EOLDDATA' ? (fr ? `Réglage non enregistré : les anciens réglages (${old}) sont illisibles. Vérifiez ou supprimez ce dossier.`
        : `Setting not saved: the old settings (${old}) cannot be read. Check or delete that folder.`)
        : fr ? 'Réglage non enregistré : le dossier de Sonar est occupé ou protégé en écriture. Réessayez.'
        : 'Setting not saved: Sonar\'s folder is busy or write-protected. Try again.';
      return { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text }] } };
    }
    return {
      jsonrpc: '2.0',
      id,
      // The raw message often holds a local path.
      error: { code: -32603, message: `Sonar internal error (${err?.code ?? err?.name ?? 'unknown'})` },
    };
  }
}

// Run stdio server only when executed directly as a script (supports symlinked plugin installs).
if (isMainModule(import.meta.url)) {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
      return;
    }
    void handleRpcMessage(msg).then((reply) => {
      if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
    });
  });
}
