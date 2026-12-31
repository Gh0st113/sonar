// Builds the page behind the Antigravity panel picture of the README: the real panel (plugin/antigravity/ui) fed with sample
// figures, no host needed. Usage: docs/details.md, "README pictures". node docs/captures/antigravity.mjs <fr|en> <output.html>
import { readFileSync, writeFileSync } from 'node:fs';
import { PALETTE as P } from '../../plugin/core/gauge.mjs';

const [, , lang, output] = process.argv;
if (!['fr', 'en'].includes(lang) || !output) throw new Error('usage: node docs/captures/antigravity.mjs <fr|en> <output.html>');
const read = (file) => readFileSync(new URL(`../../plugin/${file}`, import.meta.url), 'utf8');
const { version } = JSON.parse(read('.antigravity-plugin/plugin.json'));

const T = {
  fr: { clock: '24h', limit: 'Limite 5 h', week: 'Semaine', warm: 'chaud', branch: 'branche', cost: 'Coût', price: '2,40 $', pct: (n) => `${n} %`,
    limitNote: 'reset 20:31', weekNote: '21 %/j, reset dim. 19:28', cacheNote: "99 % relu, au moins jusqu'à 15:36", repo: 'mon-projet', changed: '1 modifié',
    miss: 'dernier défaut de cache 15:29 · cache expiré · 48.2k hors cache', state: 'Bandeau du CLI activé, durée du cache inconnue.' },
  en: { clock: '12h', limit: '5h limit', week: 'Week', warm: 'warm', branch: 'branch', cost: 'Cost', price: '$2.40', pct: (n) => `${n}%`,
    limitNote: 'resets 8:31 PM', weekNote: '21%/d, resets Sun 7:28 PM', cacheNote: '99% reused, at least until 3:36 PM', repo: 'my-project', changed: '1 modified',
    miss: 'last cache miss 3:29 PM · cache expired · 48.2k uncached', state: 'CLI banner on, cache lifetime unknown.' },
};
const t = T[lang];
const now = new Date(2026, 11, 31, 15, 33).getTime();
const gauge = (key, label, value, detail, color, bars, level = 'ok') => ({ key, label, value, detail, color, bars, level, kept: false });
// Same shape as the answer of `sonar_snapshot` (plugin/antigravity/lib/snapshot.mjs).
const snapshot = {
  now, lang, clock: t.clock, palette: P, message: null, activeGroup: { name: 'Gemini Models' }, missLine: t.miss, stateLine: t.state, usage: {},
  footer: [{ key: 'cost', label: '', value: t.price, level: 'ok' }, { key: 'repo', label: '', value: '⎇ main', level: 'warn' }],
  gauges: [
    gauge('q', t.limit, t.pct(24), t.limitNote, P.spare, [[41, P.spare], [24, P.time]]),
    gauge('w', t.week, t.pct(32), t.weekNote, P.spare, [[55, P.spare], [32, P.time]]),
    gauge('cache', 'Cache', t.warm, t.cacheNote, P.cache, [[66, P.cache]]),
    gauge('repo', t.branch, 'main', `${t.repo}, ${t.changed}`, null, null, 'warn'),
    gauge('cost', t.cost, t.price, '', null, null),
  ],
  secondaryGroups: [{ id: '3p', name: 'Claude and GPT Models', gauges: [] }],
  session: { repoName: t.repo, updatedAt: now - 60000, model: 'gemini-4-carbon-medium', costEstimated: true, costPartial: false,
    totals: { turns: 18, inputTokens: 210000, cacheReadTokens: 2400000, outputTokens: 38200, cacheHitPct: 92 } },
  sessions: [{ conversationId: 'x', repoName: t.repo, updatedAt: now }],
  quotaLog: { enabled: true, path: '~/.gemini/sonar/quota-log.jsonl',
    entries: Array.from({ length: 30 }, (_, i) => ({ five_hour: { pct: i > 14 ? (i - 14) * 1.6 : 20 + i * 3 }, seven_day: { pct: 24 + i * 0.28 } })) },
  config: { language: lang, clock: t.clock, ttlForced: 'auto', segments: 'quotas,cache,repo,cost', paceWarn: 5, paceAlert: 15, quotaWarn: 70, quotaAlert: 90,
    protectedBranches: 'main,master', banner: true, quotaLog: true, quotaLogPath: '', otherPools: true, quotaHistory: true },
};

const css = `:root{${Object.entries(P).map(([name, color]) => `--${name}:${color};`).join('')}}${read('antigravity/ui/styles.css')}`;
const panel = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div id="root"></div><div id="settings" class="wrap"></div><script>(()=>{const SONAR_VERSION=${JSON.stringify(version)};${read('antigravity/ui/app.js')}})();</script></body></html>`;
const json = (value) => JSON.stringify(value).replaceAll('<', '\\u003c');
// The outer page plays Antigravity: it answers the panel's MCP Apps requests.
writeFileSync(output, `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#1f1e1d}iframe{border:0;width:640px;height:567px;display:block}</style><iframe></iframe>
<script>const frame = document.querySelector('iframe'), snapshot = ${json(snapshot)};
addEventListener('message', ({ data }) => {
  if (data.id === undefined) return;
  const result = data.method === 'ui/initialize' ? { hostContext: { theme: 'dark' } } : { structuredContent: snapshot };
  frame.contentWindow.postMessage({ jsonrpc: '2.0', id: data.id, result }, '*');
});
frame.srcdoc = ${json(panel)};</script>
`);
