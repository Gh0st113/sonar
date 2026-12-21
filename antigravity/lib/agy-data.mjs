// Pure Antigravity data mappers, transcript parser, cost estimator, SVG/ANSI gauge helpers.
// Zero I/O, zero external dependencies — directly unit-tested by antigravity/test/antigravity.test.mjs.
import {
  DANS_LE_PIED, DEFAUTS, SEP, SEP_PIED, TAILLE_MAX_JOURNAL, TTL,
  besoinMaison, cheminJournal, cleReleve, deduireTtl, echeance, elementsPied, jauges, ligne, lireCommande, lireConfig,
  montant, pct, quotasFrais, quotasGardes, releve, textes,
} from './logique.mjs';
import { isSafeLogPath } from './settings.mjs';

const H = 3_600_000;

// Same iconic sonar palette as claude/hooks/register.tsx & docs/captures/captures.html.
export const TEINTES = {
  temps: '#5b8def',
  marge: '#3fa66b',
  avance: '#e0913a',
  alerte: '#e5484d',
  cache: '#d9480f',
};
export const BIENTOT_FROID = 0.2;

// Default list-price table ($ per 1M tokens) for optional local cost estimation when the host
// does not report cost.total_usd directly. Unknown models are intentionally omitted (no guessing).
// First match wins, so specific versions come before general ones (Antigravity slugs: `claude-opus-5-5-medium`).
// Claude rates: platform.claude.com/docs/en/about-claude/pricing (cacheWrite = 5-minute write). Users can override
// via config.modelPricing.
const claude = (family, version) => new RegExp(`claude[-_ ]?${family}[-_ ]?${version}`, 'i');
export const DEFAULT_PRICING = [
  { match: claude('opus', '5[-_.]5'), input: 4, cacheRead: 0.2, cacheWrite: 5, output: 20 },
  { match: claude('opus', '(?:5|4[-_.][5-8])'), input: 5, cacheRead: 0.5, cacheWrite: 6.25, output: 25 },
  { match: claude('opus', '4'), input: 15, cacheRead: 1.5, cacheWrite: 18.75, output: 75 },
  { match: claude('sonnet', '5[-_.]5'), input: 2, cacheRead: 0.1, cacheWrite: 2.5, output: 10 },
  { match: claude('sonnet', '5'), input: 2, cacheRead: 0.2, cacheWrite: 2.5, output: 10 },
  { match: claude('sonnet', '4'), input: 3, cacheRead: 0.3, cacheWrite: 3.75, output: 15 },
  // shortcut: Haiku 5.5 prompts over 100k tokens cost 5x; totals are per model, not per prompt, so the base rate is used.
  { match: claude('haiku', '5[-_.]5'), input: 0.1, cacheRead: 0.01, cacheWrite: 0.125, output: 0.5 },
  { match: claude('haiku', '4[-_.]5'), input: 1, cacheRead: 0.1, cacheWrite: 1.25, output: 5 },
  { match: /gemini.*flash[-_ ]?lite/i, input: 0.1, cacheRead: 0.025, cacheWrite: 0.1, output: 0.4 },
  { match: /gemini.*flash/i, input: 0.3, cacheRead: 0.075, cacheWrite: 0.3, output: 2.5 },
  { match: /gemini.*pro/i, input: 1.25, cacheRead: 0.3125, cacheWrite: 1.25, output: 10 },
];

const fini = (x) => typeof x === 'number' && Number.isFinite(x);
// Lookup by a name that comes from outside (model, pool): never an inherited property such as `constructor`.
export const own = (obj, key) => (obj && typeof obj === 'object' && Object.hasOwn(obj, key) ? obj[key] : undefined);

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

function normalizeBucket(bucket, fallbackId, fetchedAt = Date.now()) {
  if (!bucket || typeof bucket !== 'object') return undefined;
  const id = String(bucket.id ?? fallbackId ?? '').trim();
  const rem = bucket.remaining_fraction ?? bucket.remainingFraction;
  const resetsAt = normalizeResetTime(bucket.reset_time ?? bucket.resetTime ?? bucket.resetsAt);
  let percentUsed;
  if (fini(rem)) {
    percentUsed = Math.round(Math.max(0, Math.min(100, (1 - rem) * 100)) * 100) / 100;
  } else if (fini(bucket.percentUsed)) {
    percentUsed = Math.max(0, Math.min(100, bucket.percentUsed));
  } else if (fini(bucket.used_percentage)) {
    percentUsed = Math.max(0, Math.min(100, bucket.used_percentage));
  } else if (bucket.disabled === true || (resetsAt && Date.parse(resetsAt) > fetchedAt)) {
    // Proto3 omits a 0.0 remaining_fraction on the wire: an exhausted window keeps only its future reset_time.
    percentUsed = 100;
  } else {
    return undefined;
  }
  const kind = normalizeWindowKind(bucket.window || id);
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
      .map((b) => normalizeBucket(b, undefined, fetchedAt))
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
    const q = normalizeBucket({ ...entry, id }, id, fetchedAt);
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

// A cache miss: the previous prompt was at least this large and the next turn read back less than half of it.
const MISS_MIN_PROMPT = 10_000;

// Words for the "last cache miss" line (kept here: logique.mjs stays identical to the Claude Desktop mod's copy).
const MISS_TEXT = {
  en: { label: 'last cache miss', compact: 'compaction', model: 'model switch', ttl: 'cache expired', unexplained: 'unexplained', paid: 'uncached' },
  fr: { label: 'dernier défaut de cache', compact: 'compaction', model: 'changement de modèle', ttl: 'cache expiré', unexplained: 'inexpliqué', paid: 'hors cache' },
};

// Parses Antigravity `transcript.jsonl` into sonar cache state, session totals, model, inferred TTL, and the latest cache miss.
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
  let compacted = false;
  let lastMiss;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line[0] !== '{') continue;
    if (!line.includes('PLANNER_RESPONSE') && !line.includes('CHECKPOINT') && !/compact/i.test(line)) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (!o || typeof o !== 'object') continue;
    const ts = Date.parse(o.created_at ?? o.timestamp ?? '');

    // Antigravity records a trajectory compaction as a CHECKPOINT step.
    if (o.type === 'CHECKPOINT' || (typeof o.type === 'string' && /compact/i.test(o.type)) || o.subtype === 'compact_boundary') {
      lastCompactIdx = responses.length;
      compacted = true;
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
      const prev = responses[responses.length - 1];
      if (prev && prev.lu + prev.ecrit + prev.neuf >= MISS_MIN_PROMPT && lu < (prev.lu + prev.ecrit + prev.neuf) / 2) {
        // Causes the transcript proves; expiry needs the TTL and is decided in buildSonarView().
        const cause = compacted ? 'compact' : model && prev.modele && model !== prev.modele ? 'model' : undefined;
        lastMiss = { a: ts, gapMs: ts - prev.a, tokens: neuf + ecrit, ...(cause ? { cause } : {}) };
      }
      compacted = false;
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

  // Same denominator as etatCache(): Claude cache writes are prompt tokens too.
  const totIn = totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens;
  totals.cacheHitPct = totIn > 0 ? Math.round((totals.cacheReadTokens / totIn) * 100) : 0;

  const lastAny = responses.length > 0 ? responses[responses.length - 1] : undefined;
  return {
    lastResponse,
    inferredTtl,
    model: lastAny?.modele,
    lastMiss,
    totals,
    totalsByModel: Object.fromEntries(totalsByModel),
  };
}

// Estimates session USD cost from per-model token totals when a model matches pricing rules.
// Returns undefined if no tokens matched any known rate (honest: never guesses unknown models).
export function estimateSessionCost(totalsByModel, customPricing = {}) {
  if (!totalsByModel || typeof totalsByModel !== 'object') return undefined;
  let totalUsd = 0;
  let matchedAny = false;

  for (const [model, t] of Object.entries(totalsByModel)) {
    if (!t) continue;
    const rate = own(customPricing, model) ?? DEFAULT_PRICING.find((p) => p.match.test(model));
    if (!rate) continue;
    matchedAny = true;
    totalUsd += ((t.input ?? 0) / 1e6) * (rate.input ?? 0);
    totalUsd += ((t.cacheRead ?? 0) / 1e6) * (rate.cacheRead ?? 0);
    totalUsd += ((t.cacheWrite ?? 0) / 1e6) * (rate.cacheWrite ?? rate.input ?? 0);
    totalUsd += ((t.output ?? 0) / 1e6) * (rate.output ?? 0);
  }
  if (!matchedAny || totalUsd <= 0) return undefined;
  return { usd: totalUsd, estimated: true };
}

// Resolves the default Antigravity quota log path (~/.gemini/sonar/quota-log.jsonl),
// while honoring an explicit custom quotaLogPath via logique.mjs cheminJournal(). An unsafe path left in config.json
// (older version, hand edit) falls back to the default.
export function resolveAgyQuotaLogPath(option, homeDir) {
  const o = String(option ?? '').trim();
  if (!o || !isSafeLogPath(o)) {
    if (!homeDir) return undefined;
    const m = String(homeDir).replace(/\\/g, '/').replace(/\/+$/, '');
    return `${m}/.gemini/sonar/quota-log.jsonl`;
  }
  return cheminJournal(o, besoinMaison(o) ? homeDir : undefined);
}

// One reading per quota pool (`gemini`, `3p`, …), tagged `source` + `pool` so a consumer (conso-tokens) never mixes two
// independent pools into one weekly series: { ts, source: 'antigravity', pool, five_hour?, seven_day? }.
export function poolReadings(groups, now) {
  return (Array.isArray(groups) ? groups : []).flatMap((g) => {
    const r = releve(g?.quotas, now);
    return r && g.id ? [{ ts: r.ts, source: 'antigravity', pool: g.id, ...r }] : [];
  });
}

// True for an empty text or a quota log (Antigravity's or Claude's): its first or last line is a reading. Anything else
// belongs to another program. A line cut by an interrupted write is known by its start.
export function isQuotaLogText(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const isReading = (l) => {
    try {
      const o = JSON.parse(l);
      return Boolean(o?.ts && (o.five_hour || o.seven_day));
    } catch {
      return l.startsWith('{"ts":"');
    }
  };
  return lines.length === 0 || isReading(lines[0]) || isReading(lines.at(-1));
}

// Like logique.mjs majJournal(), deduplicated per pool: a reading is appended only when its own pool's windows changed
// since that pool's last line. Past TAILLE_MAX_JOURNAL the old text goes to `archive` and the log restarts with every
// current reading, so each pool keeps a baseline. undefined when nothing changed.
export function majJournalPools(texte, readings) {
  const t = String(texte ?? '');
  const wanted = new Set(readings.map((r) => r.pool));
  const last = new Map();
  const lines = t.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0 && last.size < wanted.size; i--) {
    if (!lines[i].trim()) continue;
    try {
      const o = JSON.parse(lines[i]);
      if (o?.source === 'antigravity' && wanted.has(o.pool) && !last.has(o.pool)) last.set(o.pool, o);
    } catch { /* damaged line: keep scanning up */ }
  }
  const added = readings.filter((r) => cleReleve(last.get(r.pool)) !== cleReleve(r));
  if (added.length === 0) return undefined;
  const join = (rs) => rs.map((r) => `${JSON.stringify(r)}\n`).join('');
  const ajout = `${t && !t.endsWith('\n') ? '\n' : ''}${join(added)}`;
  const nouveau = `${t}${ajout}`;
  return nouveau.length > TAILLE_MAX_JOURNAL && t
    ? { archive: t, texte: join(readings) }
    : { texte: nouveau, ajout };
}

// Exact port of teinte() from claude/hooks/register.tsx.
export function gaugeColor(el) {
  if (!el || el.part === undefined) return undefined;
  const seuil = el.niveau === 'alerte' ? TEINTES.alerte : el.niveau === 'attention' ? TEINTES.avance : undefined;
  if (el.releve) return seuil ?? TEINTES.temps;
  if (el.repere !== undefined) return seuil ?? (el.part > el.repere ? TEINTES.avance : TEINTES.marge);
  if (el.cle === 'cache' && el.niveau === 'ok') return el.part <= BIENTOT_FROID ? TEINTES.temps : TEINTES.cache;
  return undefined;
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
  // Only the active pool's own kept reading: another pool's figures must never stand in for it.
  const cachedReading = own(input?.cachedReadings, activeGroup?.id ?? detectModelGroup(input?.model));
  const quotas = liveQuotas.length > 0
    ? quotasFrais(liveQuotas, input?.quotasFetchedAt, cachedReading, now, undefined)
    : quotasGardes(cachedReading, now, undefined);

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

  // The session's latest cache miss stays shown: the turn after a miss replaces the cache state within seconds.
  const miss = cfg.segments.includes('cache') ? input?.lastMiss : undefined;
  const missTxt = MISS_TEXT[cfg.langue] ?? MISS_TEXT.en;
  // With no known TTL, only a gap over one hour proves expiry: no cache lives longer.
  const missCause = miss && (miss.cause ?? (miss.gapMs > (ttlMs ?? TTL['1h']) ? 'ttl' : 'unexplained'));
  // shortcut: echeance() gives only the weekday for another day, ambiguous past six days; use a date if old sessions get browsed.
  const missLine = miss
    ? [`${missTxt.label} ${echeance(miss.a, now, cfg)}`, missTxt[missCause], `${formatTokensCompact(miss.tokens)} ${missTxt.paid}`].join(SEP_PIED)
    : undefined;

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
    missLine,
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
  // Names come from outside (pool, branch, folder): no control character may reach the terminal.
  const clean = (s) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, '');
  const paint = (code, s) => (color && code ? `${code}${clean(s)}${ANSI.reset}` : clean(s));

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
