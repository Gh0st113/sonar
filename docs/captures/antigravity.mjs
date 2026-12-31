// Builds the page behind the Antigravity panel picture of the README: the plugin's real code (view, snapshot and panel) fed with
// sample figures, no host needed. Usage: node docs/captures/antigravity.mjs <fr|en> <output.html>, then docs/details.md, "README pictures".
import { readFileSync, writeFileSync } from 'node:fs';
import { PALETTE } from '../../plugin/core/gauge.mjs';
import { estimateSessionCost } from '../../plugin/antigravity/lib/pricing.mjs';
import { formatStructuredSnapshot } from '../../plugin/antigravity/lib/snapshot.mjs';
import { buildSonarView } from '../../plugin/antigravity/lib/view.mjs';

const [, , language, output] = process.argv;
if (!['fr', 'en'].includes(language) || !output) throw new Error('usage: node docs/captures/antigravity.mjs <fr|en> <output.html>');

const MINUTE = 60_000;
const at = (day, hour, minute) => new Date(2026, 11, day, hour, minute);
const now = at(31, 15, 33).getTime();
const model = 'gemini-4-carbon-medium';
const repoName = language === 'fr' ? 'mon-projet' : 'my-project';
const config = { language, clock: language === 'fr' ? '24h' : '12h', banner: true, quotaLog: true };
const quotas = (fiveHour, week) => [
  { kind: 'five_hour', percentUsed: fiveHour, resetsAt: at(31, 18, 30).toISOString() },
  { kind: 'seven_day', percentUsed: week, resetsAt: at(34, 19, 28).toISOString() },
];
const { usd: costUsd } = estimateSessionCost({ [model]: { input: 210_000, cacheRead: 2_400_000, output: 38_200 } });

const view = buildSonarView({
  groups: [{ id: 'gemini', name: 'Gemini Models', quotas: quotas(24, 32) }, { id: '3p', name: 'Claude and GPT Models', quotas: quotas(8, 12) }],
  quotasFetchedAt: now,
  cache: { at: now - 2 * MINUTE, read: 97, fresh: 3, model },
  lastMiss: { at: now - 4 * MINUTE, cause: 'ttl', tokens: 48_200 },
  model,
  repo: { name: repoName, branch: 'main', changed: 1 },
  costUsd,
}, now, config);

/** What the panel receives from `sonar_snapshot`. */
const snapshot = formatStructuredSnapshot({
  now,
  view,
  config,
  session: {
    repoName, model, costUsd, updatedAt: now - MINUTE, costEstimated: true, costPartial: false,
    totals: { turns: 18, inputTokens: 210_000, cacheReadTokens: 2_400_000, outputTokens: 38_200, cacheHitPct: 92 },
  },
  usage: {},
  sessions: [{ conversationId: 'x', repoName, updatedAt: now - MINUTE }],
  quotaLog: {
    enabled: true,
    path: '~/.gemini/sonar/quota-log.jsonl',
    entries: Array.from({ length: 30 }, (_, i) => ({
      five_hour: { pct: i > 14 ? (i - 14) * 1.6 : 20 + i * 3 },
      seven_day: { pct: 24 + i * 0.28 },
    })),
  },
});

const read = (file) => readFileSync(new URL(`../../plugin/${file}`, import.meta.url), 'utf8');
const { version } = JSON.parse(read('.antigravity-plugin/plugin.json'));
const colors = Object.entries(PALETTE).map(([name, color]) => `--${name}:${color};`).join('');
const panel = `<!doctype html><html><head><meta charset="utf-8">
<style>:root{${colors}}${read('antigravity/ui/styles.css')}</style></head>
<body><div id="root"></div><div id="settings" class="wrap"></div>
<script>(()=>{const SONAR_VERSION=${JSON.stringify(version)};${read('antigravity/ui/app.js')}})();</script></body></html>`;
const json = (value) => JSON.stringify(value).replaceAll('<', '\\u003c');

// The outer page plays Antigravity: it answers the panel's MCP Apps requests.
writeFileSync(output, `<!doctype html><meta charset="utf-8">
<style>body{margin:0;background:#1f1e1d}iframe{border:0;width:640px;height:567px;display:block}</style><iframe></iframe>
<script>const frame = document.querySelector('iframe'), snapshot = ${json(snapshot)};
addEventListener('message', ({ data }) => {
  if (data.id === undefined) return;
  const result = data.method === 'ui/initialize' ? { hostContext: { theme: 'dark' } } : { structuredContent: snapshot };
  frame.contentWindow.postMessage({ jsonrpc: '2.0', id: data.id, result }, '*');
});
frame.srcdoc = ${json(panel)};</script>
`);
