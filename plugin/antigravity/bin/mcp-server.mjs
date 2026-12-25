#!/usr/bin/env node
// Zero-dependency MCP App stdio server for Antigravity Sonar (SEP-1865 + Antigravity UI extensions).
// Exposes one model-visible tool (`sonar_open`) mounted in both the Side Pane (`aux_pane`) and Global Sidebar (`global`),
// plus two app-only tools (`sonar_snapshot`, `sonar_set_config`) for zero-token live polling and eager config writes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import {
  agyTexts, formatTokensCompact, parseAgyCommand, resolveAgyQuotaLogPath,
} from '../lib/agy-data.mjs';
import {
  buildLiveSnapshot, detectHostLocale, getDataDir, isMainModule, loadUserConfig, readJsonFile, readQuotaLogText, saveUserConfig,
} from '../lib/runtime.mjs';
import { readConfig } from '../../core/config.mjs';
import { PALETTE, bars, gaugeColor } from '../../core/gauge.mjs';
import { checkArguments } from '../lib/settings.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.resolve(__dirname, '../ui');
const APP_URI = 'ui://sonar/app.html';
// A label only: a manifest that cannot be read does not stop the panel.
const version = String(readJsonFile(path.join(__dirname, '../../.antigravity-plugin/plugin.json'), {})?.version ?? '0');
const SERVER_INFO = { name: 'sonar', version };
const DEFAULT_PROTOCOL = '2025-03-26';

const PERCENT = { type: ['number', 'null'], minimum: 0, maximum: 100 };
// The model reads the texts of `sonar_open` with every request: keep them short. SKILL.md, read only when it is needed,
// lists the commands, and an unknown one is answered with that list.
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
        ttlForced: { type: ['string', 'null'], enum: ['auto', '5m', '1h'] },
        segments: { type: 'string' },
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
    key: el.key,
    label: el.label,
    value: el.value,
    detail: el.detail ?? '',
    level: el.level,
    kept: Boolean(el.kept),
    color: gaugeColor(el) ?? null,
    // [width in %, colour] of each bar over the track; null: no gauge to draw.
    bars: el.part === undefined ? null : bars(el),
  };
}

function formatStructuredSnapshot(snap, message) {
  const { view } = snap;
  const oneOf = (list, v) => (list.includes(v) ? v : 'auto');
  // A threshold the panel could have saved, else (hand-edited file) the value really in use.
  const percent = (v, used) => (typeof v === 'number' && v >= PERCENT.minimum && v <= PERCENT.maximum ? v : used);
  return {
    now: snap.now,
    locale: snap.locale,
    lang: view.cfg.language,
    clock: view.cfg.clock,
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
      key: el.key,
      label: el.label,
      value: el.value,
      level: el.level,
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
      repoName: snap.session.repoName ?? null,
      updatedAt: snap.session.updatedAt ?? null,
      model: snap.session.model ?? null,
      totals: snap.session.totals ?? null,
      costUsd: snap.session.costUsd ?? null,
      costEstimated: snap.session.costEstimated,
      costPartial: snap.session.costPartial,
    },
    usage: snap.usage,
    quotaLog: snap.quotaLog,
    sessions: snap.sessions,
    config: {
      language: oneOf(['en', 'fr'], snap.config.language),
      clock: oneOf(['24h', '12h'], snap.config.clock),
      banner: typeof snap.config.banner === 'boolean' ? snap.config.banner : false,
      hidden: Boolean(snap.config.hidden),
      ttlForced: oneOf(['5m', '1h'], snap.config.ttlForced),
      // As config.mjs resolved them (French names and aliases included), under the ids the panel's checkboxes use.
      segments: view.cfg.segments.join(','),
      paceWarn: percent(snap.config.paceWarn, view.cfg.pace.warn),
      paceAlert: percent(snap.config.paceAlert, view.cfg.pace.alert),
      quotaWarn: percent(snap.config.quotaWarn, view.cfg.quota.warn),
      quotaAlert: percent(snap.config.quotaAlert, view.cfg.quota.alert),
      protectedBranches: view.cfg.branches.join(','),
      quotaLog: Boolean(snap.config.quotaLog),
      quotaLogPath: snap.config.quotaLogPath ?? '',
    },
    palette: PALETTE,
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
    const min = t.partial ? '≥ ' : '';
    const n = (x) => min + formatTokensCompact(x);
    const tokLine = view.cfg.language === 'fr'
      ? `jetons : ${n(t.inputTokens)} neufs · ${n(t.cacheReadTokens)} cache (${hitPct} %) · ${n(t.outputTokens)} sortie (${min}${t.turns} tours)`
      : `tokens: ${n(t.inputTokens)} new · ${n(t.cacheReadTokens)} cached (${hitPct}%) · ${n(t.outputTokens)} out (${min}${t.turns} turns)`;
    lines.push(tokLine);
  }
  if (view.missLine) lines.push(view.missLine);
  lines.push(view.stateLine);
  if (quotaLog.enabled) lines.push(view.txt.log(quotaLog.path));
  return lines.filter(Boolean).join('\n');
}

const AGY_HELP = {
  fr: [
    '/sonar — ouvre ou actualise le panneau Sonar',
    '/sonar bandeau | bandeau off — active ou retire le bandeau dans la statusLine CLI',
    '/sonar ttl | ttl 5m | 1h | auto — dit ou règle la durée de vie du cache (auto : déduite des réponses, sauf pour Gemini)',
    '/sonar masquer | afficher — masque ou affiche la statusLine CLI',
    '/sonar lang auto|en|fr · /sonar clock auto|24h|12h',
    '/sonar journal on|off · /sonar actualiser',
    'Autres réglages (seuils, segments, branches) : bouton Réglages du panneau Sonar.',
  ].join('\n'),
  en: [
    '/sonar — open or refresh the Sonar panel',
    '/sonar banner | banner off — toggle the pace-gauge banner in CLI statusLine',
    '/sonar ttl | ttl 5m | 1h | auto — say or set the prompt cache lifetime (auto: inferred from responses, except for Gemini)',
    '/sonar hide | show — hide or show CLI statusLine',
    '/sonar lang auto|en|fr · /sonar clock auto|24h|12h',
    '/sonar log on|off · /sonar refresh',
    'Other options (thresholds, segments, branches): Settings button in the Sonar panel.',
  ].join('\n'),
};

function refusal(name, dataDir) {
  const fr = readConfig(loadUserConfig(dataDir), detectHostLocale()).language === 'fr';
  const hint = name === 'quotaLogPath' ? (fr
    ? ' : chemin absolu ou ~/…, terminé par .jsonl, pas le fichier d\'un autre programme'
    : ': absolute path or ~/…, ending in .jsonl, not another program\'s file') : '';
  return fr ? `Valeur refusée pour ${name}${hint}. Rien n'est changé.` : `Invalid value for ${name}${hint}. Nothing was changed.`;
}

function applyCommand(argsStr, dataDir, homeDir = os.homedir()) {
  const raw = String(argsStr ?? '').trim().replace(/^\/sonar(\s+|$)/i, '');
  if (!raw) return { forceRefresh: false };

  const curCfg = readConfig(loadUserConfig(dataDir), detectHostLocale());
  const txt = agyTexts(curCfg.language);
  const cmd = parseAgyCommand(raw);

  if (cmd.error !== undefined) {
    return { message: `${txt.unknown(cmd.error)}\n${AGY_HELP[curCfg.language] ?? AGY_HELP.en}`, forceRefresh: false };
  }
  if (cmd.help) return { forceRefresh: false };
  const [done, failed] = curCfg.language === 'fr' ? ['Mesures actualisées.', 'Quotas non actualisés :'] : ['Readings refreshed.', 'Limits not refreshed:'];
  if (cmd.refresh) return { forceRefresh: true, message: ({ usage }) => (usage?.error ? `${failed} ${usage.error}.` : done) };
  if (cmd.showTtl) return { forceRefresh: false, message: ({ view }) => view.ttlLine };
  if (cmd.banner !== undefined) {
    saveUserConfig({ banner: cmd.banner, hidden: false }, dataDir);
    return { message: cmd.banner ? txt.bannerAdded : txt.bannerRemoved, forceRefresh: false };
  }
  if (cmd.ttl) {
    if (cmd.ttl === 'auto') {
      saveUserConfig({ ttlForced: null }, dataDir);
      return { message: curCfg.language === 'fr' ? 'Durée du cache : déduite des réponses, sauf pour Gemini.' : 'Cache lifetime: inferred from responses, except for Gemini.', forceRefresh: false };
    }
    saveUserConfig({ ttlForced: cmd.ttl }, dataDir);
    return { message: txt.ttlForced(cmd.ttl), forceRefresh: false };
  }
  if (cmd.hidden !== undefined) {
    saveUserConfig({ hidden: Boolean(cmd.hidden) }, dataDir);
    return { message: cmd.hidden ? txt.nowHidden : txt.nowShown, forceRefresh: false };
  }
  if (cmd.language || cmd.clock) {
    saveUserConfig(cmd, dataDir);
    // In the language now in use, which this command may just have changed.
    const fr = readConfig(loadUserConfig(dataDir), detectHostLocale()).language === 'fr';
    const value = { auto: fr ? 'automatique' : 'automatic', fr: 'français', en: 'English' }[cmd.language ?? cmd.clock] ?? cmd.clock;
    const name = cmd.language ? (fr ? 'Langue :' : 'Language:') : (fr ? 'Horloge :' : 'Clock:');
    return { message: `${name} ${value}.`, forceRefresh: false };
  }
  if (cmd.quotaLog !== undefined) {
    if (cmd.quotaLog && readQuotaLogText(resolveAgyQuotaLogPath(loadUserConfig(dataDir).quotaLogPath, homeDir, dataDir)) === undefined) {
      return { message: refusal('quotaLogPath', dataDir), forceRefresh: false };
    }
    saveUserConfig({ quotaLog: cmd.quotaLog }, dataDir);
    return {
      message: curCfg.language === 'fr'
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
      const tool = TOOLS.find((t) => t.name === name);
      const { values: args, bad } = tool ? checkArguments(tool.inputSchema, params?.arguments) : {};
      const refuse = (field) => ({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: refusal(field, dataDir) }] } });
      if (bad) return refuse(bad);

      if (name === 'sonar_open') {
        const applied = applyCommand(args.args, dataDir, homeDir);
        const snap = await buildLiveSnapshot({
          conversationId: args.conversationId,
          cwd: args.cwd,
          forceRefresh: args.forceRefresh || applied.forceRefresh,
          skipUsageFetch,
          dataDir,
          homeDir,
        });
        const message = typeof applied.message === 'function' ? applied.message(snap) : applied.message;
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

      if (name === 'sonar_snapshot') {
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

      if (name === 'sonar_set_config') {
        const { conversationId, ...patch } = args;
        if (patch.ttlForced === 'auto') patch.ttlForced = null;
        if (patch.quotaLogPath?.trim() && readQuotaLogText(resolveAgyQuotaLogPath(patch.quotaLogPath, homeDir ?? os.homedir(), dataDir)) === undefined) return refuse('quotaLogPath');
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
