#!/usr/bin/env node
// Zero-dependency MCP App stdio server for Antigravity Sonar (SEP-1865 + Antigravity UI extensions).
// Exposes one model-visible tool (`sonar_open`) mounted in both the Side Pane (`aux_pane`) and Global Sidebar (`global`),
// plus two app-only tools (`sonar_snapshot`, `sonar_set_config`) for zero-token live polling and eager config writes.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import {
  formatTokensCompact, gaugeColor, parseAgyCommand, TEINTES,
} from '../lib/agy-data.mjs';
import {
  buildLiveSnapshot, detectHostLocale, getDataDir, isMainModule, loadUserConfig, saveUserConfig,
} from '../lib/runtime.mjs';
import { lireConfig, textes } from '../lib/logique.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.resolve(__dirname, '../ui');
const APP_URI = 'ui://sonar/app.html';
const SERVER_INFO = { name: 'sonar', version: '0.10.0' };
const DEFAULT_PROTOCOL = '2025-03-26';

export const TOOLS = [
  {
    name: 'sonar_open',
    title: 'Sonar',
    description: 'Open or update the Sonar telemetry panel (5h & weekly usage pace, prompt cache state, git branch, session tokens/cost) and optionally apply /sonar commands (banner, banner off, ttl 5m|1h|auto, hide, show, lang en|fr|auto, clock 12h|24h|auto, log on|off, refresh).',
    inputSchema: {
      type: 'object',
      properties: {
        args: { type: 'string', description: 'Optional /sonar command arguments (e.g. "banner", "banner off", "ttl 1h", "ttl auto", "hide", "show", "lang fr", "log on", "refresh").' },
        conversationId: { type: 'string', description: 'Optional Antigravity conversation ID to inspect.' },
        cwd: { type: 'string', description: 'Optional workspace directory for git status.' },
        transcriptPath: { type: 'string', description: 'Optional path to transcript.jsonl.' },
        forceRefresh: { type: 'boolean', description: 'Force a fresh zero-token `agy usage --json` fetch.' },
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
    description: 'Fetch live Sonar telemetry snapshot for the UI (app-only, zero model tokens).',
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
        ttlForced: { type: ['string', 'null'] },
        segments: { type: 'string' },
        paceWarn: { type: 'number' },
        paceAlert: { type: 'number' },
        quotaWarn: { type: 'number' },
        quotaAlert: { type: 'number' },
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
];

export const RESOURCES = [
  {
    uri: APP_URI,
    name: 'Sonar Dashboard',
    description: 'Interactive Sonar usage pace, prompt cache, git branch, and cost dashboard.',
    mimeType: 'text/html;profile=mcp-app',
    _meta: { ui: { prefersBorder: false } },
  },
];

function serializeGauge(el) {
  return {
    cle: el.cle,
    etiquette: el.etiquette,
    valeur: el.valeur,
    detail: el.detail ?? '',
    niveau: el.niveau,
    part: el.part,
    repere: el.repere,
    releve: Boolean(el.releve),
    color: gaugeColor(el) ?? null,
  };
}

function formatStructuredSnapshot(snap, message) {
  const { view } = snap;
  return {
    now: snap.now,
    locale: snap.locale,
    lang: view.cfg.langue,
    clock: view.cfg.horloge,
    bannerOn: view.bannerOn,
    hidden: view.hidden,
    ttlKey: view.ttlKey ?? null,
    ttlForced: view.ttlForced,
    stateLine: view.stateLine,
    missLine: view.missLine ?? null,
    summaryText: view.summaryText,
    message: message ?? null,
    activeGroup: view.activeGroup ?? null,
    footer: view.footer.map((el) => ({
      cle: el.cle,
      etiquette: el.etiquette,
      valeur: el.valeur,
      niveau: el.niveau,
    })),
    gauges: view.allGauges.map(serializeGauge),
    secondaryGroups: view.secondaryGroups.map((g) => ({
      id: g.id,
      name: g.name,
      description: g.description ?? '',
      gauges: g.gauges.map(serializeGauge),
    })),
    session: {
      conversationId: snap.session.conversationId ?? null,
      cwd: snap.session.cwd ?? null,
      model: snap.session.model ?? null,
      totals: snap.session.totals ?? null,
      costUsd: snap.session.costUsd ?? null,
      costEstimated: snap.session.costEstimated,
    },
    usage: snap.usage,
    quotaLog: snap.quotaLog,
    sessions: snap.sessions,
    config: {
      language: snap.config.language ?? 'auto',
      clock: snap.config.clock ?? 'auto',
      banner: typeof snap.config.banner === 'boolean' ? snap.config.banner : false,
      hidden: Boolean(snap.config.hidden),
      ttlForced: snap.config.ttlForced ?? 'auto',
      // As logique.mjs resolved them (French names and aliases included), under the ids the panel's checkboxes use.
      segments: view.cfg.segments.map((seg) => ({ depot: 'repo', cout: 'cost' })[seg] ?? seg).join(','),
      paceWarn: snap.config.paceWarn ?? view.cfg.rythme.attention,
      paceAlert: snap.config.paceAlert ?? view.cfg.rythme.alerte,
      quotaWarn: snap.config.quotaWarn ?? view.cfg.quota.attention,
      quotaAlert: snap.config.quotaAlert ?? view.cfg.quota.alerte,
      protectedBranches: snap.config.protectedBranches ?? view.cfg.branches.join(','),
      quotaLog: Boolean(snap.config.quotaLog),
      quotaLogPath: snap.config.quotaLogPath ?? '',
    },
    palette: TEINTES,
  };
}

function buildTextSummary(snap, commandMsg) {
  const { view, session, quotaLog } = snap;
  const lines = [];
  if (commandMsg) lines.push(commandMsg);
  lines.push(view.summaryText);
  if (session.totals && session.totals.turns > 0) {
    const t = session.totals;
    const hitPct = t.cacheHitPct;
    const tokLine = view.cfg.langue === 'fr'
      ? `jetons : ${formatTokensCompact(t.inputTokens)} neufs · ${formatTokensCompact(t.cacheReadTokens)} cache (${hitPct} %) · ${formatTokensCompact(t.outputTokens)} sortie (${t.turns} tours)`
      : `tokens: ${formatTokensCompact(t.inputTokens)} new · ${formatTokensCompact(t.cacheReadTokens)} cached (${hitPct}%) · ${formatTokensCompact(t.outputTokens)} out (${t.turns} turns)`;
    lines.push(tokLine);
  }
  if (view.missLine) lines.push(view.missLine);
  lines.push(view.stateLine);
  if (quotaLog.enabled) lines.push(view.txt.journal(quotaLog.path));
  return lines.filter(Boolean).join('\n');
}

const AGY_HELP = {
  fr: [
    '/sonar — ouvre ou actualise le panneau Sonar',
    '/sonar bandeau | bandeau off — active ou retire le bandeau dans la statusLine CLI',
    '/sonar ttl 5m | 1h | auto — durée de vie du cache (auto : déduite des réponses)',
    '/sonar masquer | afficher — masque ou affiche la statusLine CLI',
    '/sonar lang auto|en|fr · /sonar clock auto|24h|12h',
    '/sonar journal on|off · /sonar actualiser',
    'Autres réglages (seuils, segments, branches) : bouton Réglages du panneau Sonar.',
  ].join('\n'),
  en: [
    '/sonar — open or refresh the Sonar panel',
    '/sonar banner | banner off — toggle the pace-gauge banner in CLI statusLine',
    '/sonar ttl 5m | 1h | auto — prompt cache lifetime (auto: inferred from responses)',
    '/sonar hide | show — hide or show CLI statusLine',
    '/sonar lang auto|en|fr · /sonar clock auto|24h|12h',
    '/sonar log on|off · /sonar refresh',
    'Other options (thresholds, segments, branches): Settings button in the Sonar panel.',
  ].join('\n'),
};

function applyCommand(argsStr, dataDir) {
  const raw = String(argsStr ?? '').trim();
  if (!raw) return { forceRefresh: false };

  const curCfg = lireConfig(loadUserConfig(dataDir), detectHostLocale());
  const txt = textes(curCfg.langue);
  const cmd = parseAgyCommand(raw);

  if (cmd.erreur !== undefined) {
    return { message: `${txt.inconnu(cmd.erreur)}\n${AGY_HELP[curCfg.langue] ?? AGY_HELP.en}`, forceRefresh: false };
  }
  if (cmd.aide) return { forceRefresh: false };
  if (cmd.refresh) return { forceRefresh: true, message: curCfg.langue === 'fr' ? 'Mesures actualisées.' : 'Readings refreshed.' };
  if (cmd.bandeau !== undefined) {
    saveUserConfig({ banner: cmd.bandeau, hidden: false }, dataDir);
    return { message: cmd.bandeau ? txt.bandeauOui : txt.bandeauNon, forceRefresh: false };
  }
  if (cmd.ttl) {
    if (cmd.ttl === 'auto') {
      saveUserConfig({ ttlForced: null }, dataDir);
      return { message: txt.ttlAuto, forceRefresh: false };
    }
    saveUserConfig({ ttlForced: cmd.ttl }, dataDir);
    return { message: txt.ttlForce(cmd.ttl), forceRefresh: false };
  }
  if (cmd.masque !== undefined) {
    saveUserConfig({ hidden: Boolean(cmd.masque) }, dataDir);
    return { message: cmd.masque ? txt.masquee : txt.remise, forceRefresh: false };
  }
  if (cmd.language) {
    saveUserConfig({ language: cmd.language }, dataDir);
    return { message: `Language: ${cmd.language}`, forceRefresh: false };
  }
  if (cmd.clock) {
    saveUserConfig({ clock: cmd.clock }, dataDir);
    return { message: `Clock: ${cmd.clock}`, forceRefresh: false };
  }
  if (cmd.quotaLog !== undefined) {
    saveUserConfig({ quotaLog: cmd.quotaLog }, dataDir);
    return {
      message: curCfg.langue === 'fr'
        ? (cmd.quotaLog ? 'Journal des quotas activé.' : 'Journal des quotas désactivé.')
        : (cmd.quotaLog ? 'Usage limit log enabled.' : 'Usage limit log disabled.'),
      forceRefresh: false,
    };
  }
  return { forceRefresh: false };
}

// One self-contained page built from the plain sources on each read: Antigravity's `default-src 'none'` CSP
// allows no external script or style, and reading the sources each time needs no build step.
function readUiHtml() {
  const css = fs.readFileSync(path.join(UI_DIR, 'styles.css'), 'utf8');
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
<script>(() => {
${js}
})();</script>
</body>
</html>
`;
}

// homeDir: where transcripts are looked up; tests pass a temp dir so they never read real conversations.
export async function handleRpcMessage(msg, { dataDir = getDataDir(), homeDir, skipUsageFetch = false } = {}) {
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
      const args = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};

      if (name === 'sonar_open') {
        const applied = applyCommand(args.args, dataDir);
        const snap = await buildLiveSnapshot({
          conversationId: args.conversationId,
          cwd: args.cwd,
          transcriptPath: args.transcriptPath,
          forceRefresh: Boolean(args.forceRefresh || applied.forceRefresh),
          skipUsageFetch,
          dataDir,
          homeDir,
        });
        const structured = formatStructuredSnapshot(snap, applied.message);
        const text = buildTextSummary(snap, applied.message);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text }],
            structuredContent: structured,
          },
        };
      }

      if (name === 'sonar_snapshot') {
        const snap = await buildLiveSnapshot({
          conversationId: args.conversationId,
          cwd: args.cwd,
          forceRefresh: Boolean(args.forceRefresh),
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

      if (name === 'sonar_set_config') {
        const { conversationId, ...patch } = args;
        if (patch.ttlForced === 'auto' || patch.ttlForced === '') patch.ttlForced = null;
        saveUserConfig(patch, dataDir);
        const snap = await buildLiveSnapshot({ conversationId, skipUsageFetch, dataDir, homeDir });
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
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: String(err?.message ?? err) },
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
