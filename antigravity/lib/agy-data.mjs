// Pure Antigravity data mappers, transcript parser, cost estimator, SVG/ANSI gauge helpers.
// Zero I/O, zero external dependencies — directly unit-tested by antigravity/test/antigravity.test.mjs.
import {
  DANS_LE_PIED, DEFAUTS, SEP, SEP_PIED, TTL,
  besoinMaison, cheminJournal, deduireTtl, elementsPied, jauges, ligne, lireCommande, lireConfig,
  montant, pct, quotasFrais, quotasGardes, releve, textes,
} from './logique.mjs';

const H = 3_600_000;
const TTL_MIN = TTL['5m'];

// Same iconic sonar palette as mod/hooks/register.tsx & docs/captures/captures.html.
export const TEINTES = {
  temps: '#5b8def',
  marge: '#3fa66b',
  avance: '#e0913a',
  alerte: '#e5484d',
  cache: '#d9480f',
};
export const BIENTOT_FROID = 0.2;
const GRIS = '#888';

// Default list-price table ($ per 1M tokens) for optional local cost estimation when the host
// does not report cost.total_usd directly. Unknown models are intentionally omitted (no guessing).
// Matches by prefix/substring in order; users can override via config.modelPricing.
export const DEFAULT_PRICING = [
  { match: /claude[-_ ]?opus/i, input: 15, cacheRead: 1.5, cacheWrite: 18.75, output: 75 },
  { match: /claude[-_ ]?sonnet/i, input: 3, cacheRead: 0.3, cacheWrite: 3.75, output: 15 },
  { match: /claude[-_ ]?haiku/i, input: 0.8, cacheRead: 0.08, cacheWrite: 1, output: 4 },
  { match: /gemini.*flash[-_ ]?lite/i, input: 0.1, cacheRead: 0.025, cacheWrite: 0.1, output: 0.4 },
  { match: /gemini.*flash/i, input: 0.3, cacheRead: 0.075, cacheWrite: 0.3, output: 2.5 },
  { match: /gemini.*pro/i, input: 1.25, cacheRead: 0.3125, cacheWrite: 1.25, output: 10 },
];

const fini = (x) => typeof x === 'number' && Number.isFinite(x);

export function detectModelGroup(modelName) {
  const s = String(modelName ?? '').trim();
  if (!s) return 'gemini';
  if (/claude|opus|sonnet|haiku|\bgpt\b|gpt-|o1\b|o3\b|o4\b/i.test(s)) return '3p';
  return 'gemini';
}

function normalizeWindowKind(windowOrId) {
  const s = String(windowOrId ?? '').trim().toLowerCase();
  if (s === '5h' || s === 'five_hour' || /(?:^|[-_])5h$/.test(s)) return 'five_hour';
  if (s === 'weekly' || s === '7d' || s === 'seven_day' || /(?:^|[-_])(weekly|7d)$/.test(s)) return 'seven_day';
  return s || 'unknown';
}

function normalizeResetTime(raw) {
  if (!raw) return undefined;
  const ms = typeof raw === 'number' ? raw : Date.parse(String(raw));
  // Antigravity emits 1970-01-01T00:00:00Z for an unused 5h window: omit resetsAt so rythme() does not mark it "reset".
  if (!fini(ms) || ms <= 0) return undefined;
  return new Date(ms).toISOString();
}

function normalizeBucket(bucket, fallbackId) {
  if (!bucket || typeof bucket !== 'object') return undefined;
  const id = String(bucket.id ?? fallbackId ?? '').trim();
  const rem = bucket.remaining_fraction ?? bucket.remainingFraction;
  let percentUsed;
  if (fini(rem)) {
    percentUsed = Math.max(0, Math.min(100, (1 - rem) * 100));
  } else if (fini(bucket.percentUsed)) {
    percentUsed = Math.max(0, Math.min(100, bucket.percentUsed));
  } else if (fini(bucket.used_percentage)) {
    percentUsed = Math.max(0, Math.min(100, bucket.used_percentage));
  } else {
    return undefined;
  }
  const kind = normalizeWindowKind(bucket.window || id);
  const resetsAt = normalizeResetTime(bucket.reset_time ?? bucket.resetTime ?? bucket.resetsAt);
  return {
    id: id || kind,
    kind,
    percentUsed,
    ...(resetsAt ? { resetsAt } : {}),
    ...(bucket.name ? { label: String(bucket.name) } : {}),
  };
}

function inferGroupId(name, buckets) {
  const ids = (buckets ?? []).map((b) => String(b?.id ?? '').toLowerCase());
  const n = String(name ?? '').toLowerCase();
  if (ids.some((id) => id.startsWith('gemini')) || n.includes('gemini')) return 'gemini';
  if (ids.some((id) => id.startsWith('3p')) || n.includes('claude') || n.includes('gpt')) return '3p';
  return n.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'other';
}

// Parses output of `agy usage --json` (full wrapper or inner `data` object).
export function parseAgyUsage(raw, fetchedAt = Date.now()) {
  let obj = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  if (!obj || typeof obj !== 'object') return undefined;
  const data = obj.command?.data ?? obj.data ?? obj;
  const rawGroups = Array.isArray(data?.groups) ? data.groups : undefined;
  if (!rawGroups) return undefined;

  const groups = [];
  for (const g of rawGroups) {
    if (!g || typeof g !== 'object') continue;
    const quotas = (Array.isArray(g.buckets) ? g.buckets : [])
      .map((b) => normalizeBucket(b))
      .filter(Boolean);
    if (quotas.length === 0) continue;
    groups.push({
      id: inferGroupId(g.name, g.buckets),
      name: String(g.name ?? ''),
      description: g.description ? String(g.description) : undefined,
      quotas,
    });
  }
  if (groups.length === 0) return undefined;
  return { groups, fetchedAt };
}

// Parses `quota` map from `agy` CLI statusLine stdin JSON:
// { "gemini-weekly": { remaining_fraction: 0.93, reset_time: "..." }, "gemini-5h": { ... } }
export function parseStatusLineQuota(quotaObj, fetchedAt = Date.now()) {
  if (!quotaObj || typeof quotaObj !== 'object' || Array.isArray(quotaObj)) return undefined;
  const byGroup = new Map();
  for (const [id, entry] of Object.entries(quotaObj)) {
    const q = normalizeBucket({ ...entry, id }, id);
    if (!q) continue;
    const lower = id.toLowerCase();
    const gid = lower.startsWith('3p') || lower.includes('claude') || lower.includes('gpt') ? '3p'
      : lower.startsWith('gemini') ? 'gemini' : 'default';
    if (!byGroup.has(gid)) {
      const name = gid === 'gemini' ? 'Gemini Models' : gid === '3p' ? 'Claude and GPT models' : 'Quota';
      byGroup.set(gid, { id: gid, name, quotas: [] });
    }
    byGroup.get(gid).quotas.push(q);
  }
  const groups = [...byGroup.values()].filter((g) => g.quotas.length > 0);
  if (groups.length === 0) return undefined;
  return { groups, fetchedAt };
}

export function selectActiveGroup(groups, modelName) {
  if (!Array.isArray(groups) || groups.length === 0) return undefined;
  const target = detectModelGroup(modelName);
  return groups.find((g) => g.id === target) ?? groups[0];
}

// Deduces prompt cache TTL across two Antigravity PLANNER_RESPONSE steps.
// Extends logique.mjs deduireTtl() so Gemini implicit caching (no cache_creation_tokens field)
// also infers '5m' when a complete cache miss occurs between 6 min and 1 h after a cached turn.
export function inferAgyTtl(prev, next) {
  const std = deduireTtl(prev, next);
  if (std) return std;
  if (!prev || !next || !fini(prev.a) || !fini(next.a) || prev.approx || next.approx) return undefined;
  if (prev.modele && next.modele && prev.modele !== next.modele) return undefined;
  const gap = next.a - prev.a;
  if (gap <= 6 * 60_000 || gap >= H) return undefined;
  if ((next.lu ?? 0) === 0 && (next.neuf ?? 0) > 0 && (prev.lu ?? 0) + (prev.ecrit ?? 0) > 0) return '5m';
  return undefined;
}

// Parses Antigravity `transcript.jsonl` into sonar cache state, session totals, model, and inferred TTL.
// In Antigravity transcripts, each PLANNER_RESPONSE records:
//   { type: "PLANNER_RESPONSE", created_at, model, input_tokens (uncached), cache_read_tokens, output_tokens }
export function parseAgyTranscript(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const responses = [];
  const totals = {
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    turns: 0,
  };
  const totalsByModel = new Map();
  let lastCompactIdx = -1;
  let lastActivityAt;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line[0] !== '{') continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (!o || typeof o !== 'object') continue;
    const ts = Date.parse(o.created_at ?? o.timestamp ?? '');
    if (fini(ts) && (lastActivityAt === undefined || ts > lastActivityAt)) lastActivityAt = ts;

    if ((typeof o.type === 'string' && /compact/i.test(o.type)) || o.subtype === 'compact_boundary') {
      lastCompactIdx = responses.length;
      continue;
    }
    if (o.type !== 'PLANNER_RESPONSE' || o.isSidechain) continue;
    const model = typeof o.model === 'string' ? o.model : undefined;
    if (model === '<synthetic>') continue;

    const neuf = fini(o.input_tokens) ? Math.max(0, o.input_tokens) : 0;
    const lu = fini(o.cache_read_tokens) ? Math.max(0, o.cache_read_tokens) : 0;
    const ecrit = fini(o.cache_creation_tokens) ? Math.max(0, o.cache_creation_tokens) : 0;
    const out = fini(o.output_tokens) ? Math.max(0, o.output_tokens) : 0;
    if (neuf + lu + ecrit + out === 0 && !model) continue;

    totals.inputTokens += neuf;
    totals.cacheReadTokens += lu;
    totals.cacheWriteTokens += ecrit;
    totals.outputTokens += out;
    totals.turns += 1;

    const mKey = model ?? 'unknown';
    const cur = totalsByModel.get(mKey) ?? { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
    cur.input += neuf;
    cur.cacheRead += lu;
    cur.cacheWrite += ecrit;
    cur.output += out;
    totalsByModel.set(mKey, cur);

    if (fini(ts)) {
      responses.push({ a: ts, lu, ecrit, neuf, ...(model ? { modele: model } : {}) });
    }
  }

  // Only consider cache state after the latest compaction boundary.
  const active = lastCompactIdx >= 0 ? responses.slice(lastCompactIdx) : responses;
  const lastResponse = active.length > 0 ? active[active.length - 1] : undefined;

  let inferredTtl;
  for (let i = 1; i < active.length; i++) {
    const t = inferAgyTtl(active[i - 1], active[i]);
    if (t) inferredTtl = t;
  }

  const lastAny = responses.length > 0 ? responses[responses.length - 1] : undefined;
  return {
    lastResponse,
    inferredTtl,
    model: lastAny?.modele,
    totals,
    totalsByModel: Object.fromEntries(totalsByModel),
    lastActivityAt,
  };
}

// Estimates session USD cost from per-model token totals when a model matches pricing rules.
// Returns undefined if no tokens matched any known rate (honest: never guesses unknown models).
export function estimateSessionCost(totalsByModel, customPricing = {}) {
  if (!totalsByModel || typeof totalsByModel !== 'object') return undefined;
  let totalUsd = 0;
  let matchedAny = false;
  let partial = false;

  for (const [model, t] of Object.entries(totalsByModel)) {
    if (!t) continue;
    const custom = customPricing && typeof customPricing === 'object' ? customPricing[model] : undefined;
    const rate = custom ?? DEFAULT_PRICING.find((p) => p.match.test(model));
    if (!rate) {
      if ((t.input ?? 0) + (t.cacheRead ?? 0) + (t.output ?? 0) > 0) partial = true;
      continue;
    }
    matchedAny = true;
    totalUsd += ((t.input ?? 0) / 1e6) * (rate.input ?? 0);
    totalUsd += ((t.cacheRead ?? 0) / 1e6) * (rate.cacheRead ?? 0);
    totalUsd += ((t.cacheWrite ?? 0) / 1e6) * (rate.cacheWrite ?? rate.input ?? 0);
    totalUsd += ((t.output ?? 0) / 1e6) * (rate.output ?? 0);
  }
  if (!matchedAny || totalUsd <= 0) return undefined;
  return { usd: totalUsd, estimated: true, partial };
}

// Resolves the default Antigravity quota log path (~/.gemini/sonar/quota-log.jsonl),
// while honoring an explicit custom quotaLogPath via logique.mjs cheminJournal().
export function resolveAgyQuotaLogPath(option, homeDir) {
  const o = String(option ?? '').trim();
  if (!o) {
    if (!homeDir) return undefined;
    const m = String(homeDir).replace(/\\/g, '/').replace(/\/+$/, '');
    return `${m}/.gemini/sonar/quota-log.jsonl`;
  }
  return cheminJournal(o, besoinMaison(o) ? homeDir : undefined);
}

// Exact port of teinte() & svgJauge() from mod/hooks/register.tsx.
export function gaugeColor(el) {
  if (!el || el.part === undefined) return undefined;
  const seuil = el.niveau === 'alerte' ? TEINTES.alerte : el.niveau === 'attention' ? TEINTES.avance : undefined;
  if (el.releve) return seuil ?? TEINTES.temps;
  if (el.repere !== undefined) return seuil ?? (el.part > el.repere ? TEINTES.avance : TEINTES.marge);
  if (el.cle === 'cache' && el.niveau === 'ok') return el.part <= BIENTOT_FROID ? TEINTES.temps : TEINTES.cache;
  return undefined;
}

export function svgGauge(el, height = 8) {
  const wPct = (x) => Math.round(1000 * Math.min(1, Math.max(0, x))) / 10;
  const rect = (w, fill, extra = '') => `<rect y="1" width="${w}%" height="${height - 2}" rx="3" fill="${fill}"${extra}/>`;
  const usage = wPct(el.part ?? 0);
  const c = gaugeColor(el);
  let bars = [];
  if (c && el.repere !== undefined && !el.releve) {
    const time = wPct(el.repere);
    bars = [[Math.max(usage, time), c], [Math.min(usage, time), TEINTES.temps]];
  } else if (c) {
    bars = [[usage, c]];
  }
  const inner = rect(100, GRIS, ' fill-opacity="0.25"') + bars.filter(([w]) => w > 0).map(([w, col]) => rect(w, col)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="${height}" role="img" aria-label="${escapeAttr(`${el.etiquette} ${el.valeur}`)}">${el.releve ? `<g opacity="0.5">${inner}</g>` : inner}</svg>`;
}

function escapeAttr(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Extended /sonar command parser: supports 100% of Claude sonar EN/FR commands plus Antigravity extras.
export function parseAgyCommand(args) {
  const raw = String(args ?? '').trim();
  const base = lireCommande(raw);
  if (base.erreur === undefined) return base;
  const words = raw.toLowerCase().split(/\s+/).filter(Boolean);
  if ((words[0] === 'lang' || words[0] === 'language' || words[0] === 'langue') && words.length === 2 && ['auto', 'en', 'fr'].includes(words[1])) {
    return { language: words[1] };
  }
  if ((words[0] === 'clock' || words[0] === 'horloge') && words.length === 2 && ['auto', '12h', '24h'].includes(words[1])) {
    return { clock: words[1] };
  }
  if ((words[0] === 'log' || words[0] === 'journal') && words.length === 2 && ['on', 'off', 'true', 'false'].includes(words[1])) {
    return { quotaLog: words[1] === 'on' || words[1] === 'true' };
  }
  if (words.length === 1 && (words[0] === 'refresh' || words[0] === 'actualiser')) {
    return { refresh: true };
  }
  return base;
}

// Builds sonar's structured display model for a snapshot using logique.mjs directly.
export function buildSonarView(input, now, rawConfig = {}, locale = '') {
  const cfg = lireConfig(rawConfig, locale);
  const txt = textes(cfg.langue);
  const groups = Array.isArray(input?.groups) ? input.groups : [];
  const activeGroup = selectActiveGroup(groups, input?.model);
  const liveQuotas = activeGroup?.quotas ?? [];
  const quotas = liveQuotas.length > 0
    ? quotasFrais(liveQuotas, input?.quotasFetchedAt, input?.cachedReading, now, undefined)
    : quotasGardes(input?.cachedReading, now, undefined);

  const ttlKey = input?.ttlForced ?? input?.inferredTtl;
  const ttlMs = ttlKey ? TTL[ttlKey] : undefined;

  const data = {
    quotas,
    cout: input?.costUsd,
    cache: input?.cache,
    ttlMs,
    modele: input?.model,
    depot: input?.repo,
  };

  const bannerOn = typeof input?.bannerOverride === 'boolean' ? input.bannerOverride : cfg.bandeau;
  const hidden = Boolean(input?.hidden);
  const footer = hidden ? [] : elementsPied(data, now, cfg, { sansCache: bannerOn });
  const allGauges = jauges(data, now, cfg);
  const bannerGauges = hidden || !bannerOn ? [] : allGauges.filter((el) => !DANS_LE_PIED.includes(el.cle));

  // Secondary model groups (e.g. Claude/GPT while using Gemini, or vice-versa) for the Desktop Side Pane.
  const secondaryGroups = groups
    .filter((g) => g !== activeGroup)
    .map((g) => ({
      id: g.id,
      name: g.name,
      description: g.description,
      gauges: jauges({ quotas: g.quotas }, now, cfg),
    }))
    .filter((g) => g.gauges.length > 0);

  const summaryText = ligne(allGauges, '\n') || txt.vide;
  const stateLine = txt.etat(bannerOn, ttlKey, Boolean(input?.ttlForced));

  return {
    cfg,
    txt,
    bannerOn,
    hidden,
    ttlKey,
    ttlForced: Boolean(input?.ttlForced),
    activeGroup: activeGroup ? { id: activeGroup.id, name: activeGroup.name, description: activeGroup.description } : undefined,
    footer,
    bannerGauges,
    allGauges,
    secondaryGroups,
    summaryText,
    stateLine,
    reading: releve(liveQuotas, now),
    data,
  };
}

// ANSI truecolor/256-safe helpers for `agy` CLI statusLine.
const ANSI = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  bold: '\x1b[1m',
  [TEINTES.temps]: '\x1b[38;2;91;141;239m',
  [TEINTES.marge]: '\x1b[38;2;63;166;107m',
  [TEINTES.avance]: '\x1b[38;2;224;145;58m',
  [TEINTES.alerte]: '\x1b[38;2;229;72;77m',
  [TEINTES.cache]: '\x1b[38;2;217;72;15m',
  track: '\x1b[38;2;110;110;110m',
};

function ansiColorFor(el) {
  const c = gaugeColor(el);
  if (c && ANSI[c]) return ANSI[c];
  if (el.niveau === 'alerte') return ANSI[TEINTES.alerte];
  if (el.niveau === 'attention') return ANSI[TEINTES.avance];
  return '';
}

export function renderAnsiBar(el, width = 10) {
  if (!el || el.part === undefined) return '';
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const c = gaugeColor(el);
  const cAnsi = (c && ANSI[c]) || ANSI[TEINTES.temps];
  const usage = Math.round(clamp(el.part) * width);
  if (el.repere !== undefined && !el.releve) {
    const time = Math.round(clamp(el.repere) * width);
    const common = Math.min(usage, time);
    const lead = Math.max(usage, time) - common;
    const rest = Math.max(0, width - common - lead);
    return `${ANSI[TEINTES.temps]}${'█'.repeat(common)}${cAnsi}${'█'.repeat(lead)}${ANSI.track}${'░'.repeat(rest)}${ANSI.reset}`;
  }
  const filled = el.releve ? `${ANSI.dim}${cAnsi}${'█'.repeat(usage)}` : `${cAnsi}${'█'.repeat(usage)}`;
  const rest = Math.max(0, width - usage);
  return `${filled}${ANSI.track}${'░'.repeat(rest)}${ANSI.reset}`;
}

// Renders ANSI statusLine output for `agy` CLI (footer line, plus optional banner line above it).
export function renderAnsiStatusLine(view, { color = true, barWidth = 10 } = {}) {
  if (!view || view.hidden) return '';
  const paint = (code, s) => (color && code ? `${code}${s}${ANSI.reset}` : s);

  const lines = [];
  if (view.bannerOn && view.bannerGauges.length > 0) {
    const parts = view.bannerGauges.map((el) => {
      const label = el.etiquette ? paint(ANSI.dim, `${el.etiquette} `) : '';
      const val = paint(ansiColorFor(el) + (el.releve ? ANSI.dim : ANSI.bold), el.valeur);
      const bar = el.part !== undefined ? ` ${color ? renderAnsiBar(el, barWidth) : renderPlainBar(el, barWidth)}` : '';
      const det = el.detail ? paint(ANSI.dim, ` (${el.detail})`) : '';
      return `${label}${val}${bar}${det}`;
    });
    lines.push(parts.join(paint(ANSI.dim, '  ·  ')));
  }

  if (view.footer.length > 0) {
    const footerParts = view.footer.map((el) => {
      const prefix = el.etiquette ? paint(ANSI.dim, `${el.etiquette} `) : '';
      const val = paint(ansiColorFor(el), el.valeur);
      return `${prefix}${val}`;
    });
    lines.push(footerParts.join(paint(ANSI.dim, SEP_PIED)));
  }

  return lines.join('\n');
}

function renderPlainBar(el, width = 10) {
  const filled = Math.round(Math.max(0, Math.min(1, el.part ?? 0)) * width);
  return `[${'#'.repeat(filled)}${'-'.repeat(Math.max(0, width - filled))}]`;
}

export function formatTokensCompact(n) {
  if (!fini(n) || n < 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

export { DEFAUTS, SEP, SEP_PIED, TTL, montant, pct };
