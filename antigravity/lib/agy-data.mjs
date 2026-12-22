// Pure Antigravity data mappers, transcript parser, cost estimator, SVG/ANSI gauge helpers.
// Zero I/O, zero external dependencies — directly unit-tested by antigravity/test/antigravity.test.mjs.
import {
  DANS_LE_PIED, DEFAUTS, SEP, SEP_PIED, TAILLE_MAX_JOURNAL, TTL,
  besoinMaison, cheminJournal, deduireTtl, echeance, elementsPied, jauges, ligne, lireCommande, lireConfig,
  montant, pct, quotasFrais, quotasGardes, releve, textes,
} from './logique.mjs';
import { isSafeLogPath } from './settings.mjs';

const H = 3_600_000;
const WINDOWS = ['five_hour', 'seven_day'];
// While a quota is in use, `agy usage` answers from two counters in turn, the second one lower by up to 0.95 point
// (367 dips measured over 4 days). A smaller figure within this margin is that, not a drop.
const DIP = 2;
// A quota log with no change gets one line per pool at this interval, to show that sonar was measuring.
const PRESENCE_MS = 15 * 60_000;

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
// Exact versions only, after a provider (`models/`) and before a date or an effort at most (Antigravity slugs: `claude-opus-5-5-medium`): the next version, or
// a variant such as `-tiered`, may have another price.
// Rates read on 2026-12-22: platform.claude.com/docs/en/about-claude/pricing (cacheWrite = 5-minute write) and
// aistudio.google.com/docs/pricing (Gemini 2.5: cloud.google.com/model-garden/pricing). Users can override via config.modelPricing.
const exact = (name) => new RegExp(`(?:^|[/.])${name}(?:[-_@ ]\\d{8})?(?:[-_ ]\\(?thinking\\)?)?(?:[-_ ]\\(?(?:minimal|low|medium|x?high|max)\\)?)?$`, 'i');
const claude = (family, version) => exact(`claude[-_ ]?${family}[-_ ]?${version}`);
const gemini = (name) => exact(`gemini[-_ ]?${name}`);
export const DEFAULT_PRICING = [
  { match: claude('opus', '5[-_.][56]'), input: 4, cacheRead: 0.2, cacheWrite: 5, output: 20 },
  { match: claude('opus', '(?:5|4[-_.][5-8])'), input: 5, cacheRead: 0.5, cacheWrite: 6.25, output: 25 },
  { match: claude('opus', '4(?:[-_.][01])?'), input: 15, cacheRead: 1.5, cacheWrite: 18.75, output: 75 },
  { match: claude('sonnet', '5[-_.][56]'), input: 2, cacheRead: 0.1, cacheWrite: 2.5, output: 10 },
  { match: claude('sonnet', '5'), input: 2, cacheRead: 0.2, cacheWrite: 2.5, output: 10 },
  { match: claude('sonnet', '4(?:[-_.][056])?'), input: 3, cacheRead: 0.3, cacheWrite: 3.75, output: 15 },
  // shortcut: Haiku 5.5 prompts over 100k tokens cost 5x; totals are per model, not per prompt, so the base rate is used.
  { match: claude('haiku', '5[-_.]5'), input: 0.1, cacheRead: 0.01, cacheWrite: 0.125, output: 0.5 },
  { match: claude('haiku', '4[-_.]5'), input: 1, cacheRead: 0.1, cacheWrite: 1.25, output: 5 },
  { match: gemini('4[-_ ]carbon'), input: 4, cacheRead: 0.2, output: 20 },
  { match: gemini('4[-_ ]neon'), input: 3, cacheRead: 0.15, output: 15 },
  { match: gemini('(?:4[-_ ]hydrogen|helium)'), input: 1.5, cacheRead: 0.075, output: 7.5 },
  { match: gemini('2[-_.]5[-_ ]flash[-_ ]lite'), input: 0.1, cacheRead: 0.01, output: 0.4 },
  { match: gemini('2[-_.]5[-_ ]flash'), input: 0.3, cacheRead: 0.03, output: 2.5 },
  { match: gemini('2[-_.]5[-_ ]pro'), input: 1.25, cacheRead: 0.125, output: 10 },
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

// A number, also written as text.
const num = (x) => (typeof x === 'string' && x.trim() ? Number(x) : x);

function normalizeResetTime(raw) {
  if (!raw) return undefined;
  const n = num(raw);
  // A number under 1e12 is in seconds: in milliseconds it would be before 2001.
  const ms = fini(n) ? (n < 1e12 ? n * 1000 : n) : Date.parse(String(raw));
  // Antigravity emits 1970-01-01T00:00:00Z for an unused 5h window: omit resetsAt so rythme() does not mark it "reset".
  // Past 8.64e15 a date does not exist, and toISOString() would throw.
  if (!fini(ms) || ms <= 0 || ms > 8.64e15) return undefined;
  return new Date(ms).toISOString();
}

function normalizeBucket(bucket, fallbackId, fetchedAt = Date.now()) {
  if (!bucket || typeof bucket !== 'object') return undefined;
  const id = String(bucket.id ?? fallbackId ?? '').trim();
  const rem = num(bucket.remaining_fraction ?? bucket.remainingFraction);
  const used = num(bucket.percentUsed ?? bucket.used_percentage);
  const resetsAt = normalizeResetTime(bucket.reset_time ?? bucket.resetTime ?? bucket.resetsAt);
  let percentUsed;
  if (fini(rem)) {
    percentUsed = Math.round(Math.max(0, Math.min(100, (1 - rem) * 100)) * 100) / 100;
  } else if (fini(used)) {
    percentUsed = Math.max(0, Math.min(100, used));
  } else if (bucket.disabled === true || (rem == null && used == null && resetsAt && Date.parse(resetsAt) > fetchedAt)) {
    // Proto3 omits a 0.0 remaining_fraction on the wire: an exhausted window keeps only its future reset_time. An
    // unreadable figure says nothing.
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

// The pool a counter id names, the same for `agy usage` and the status line: `gemini-weekly` → `gemini`,
// `gemini-image-5h` → `gemini-image`. A counter of another window (`gemini-daily`) only tells its family, and nothing when
// `exact` is asked.
function poolOf(id, exact = false) {
  const s = String(id ?? '').trim().toLowerCase();
  const family = /^(gemini|3p)/.exec(s)?.[1];
  const pool = s.replace(/[-_](5h|five_hour|weekly|7d|seven_day)$/, '');
  if (family && pool !== s) return pool.replaceAll('_', '-');
  return exact ? undefined : family;
}

const slug = (name) => String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function inferGroupId(name, buckets) {
  const pick = (exact) => buckets.map((b) => poolOf(b?.id, exact)).filter(Boolean)
    .sort((a, b) => a.length - b.length || (a < b ? -1 : 1))[0];
  const pool = pick(true) ?? pick(false);
  if (pool) return pool;
  const n = String(name ?? '').toLowerCase();
  if (n.includes('gemini')) return 'gemini';
  if (n.includes('claude') || n.includes('gpt')) return '3p';
  return slug(n) || 'other';
}

// Gives each group its own id. When two share one, the group whose 5h or weekly counter names it keeps it, then the first
// by name: never the order of the answer, which would swap two series in the log.
function separateIds(groups) {
  const named = (g) => (g.quotas.some((q) => poolOf(q.id, true) === g.id) ? 0 : 1);
  const taken = new Set();
  for (const g of [...groups].sort((a, b) => named(a) - named(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (taken.has(g.id)) g.id = [g.id, slug(g.name)].filter(Boolean).join('-');
    while (taken.has(g.id)) g.id += '-2';
    taken.add(g.id);
  }
  return groups;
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
    const buckets = Array.isArray(g.buckets) ? g.buckets : [];
    const quotas = buckets
      .map((b) => normalizeBucket(b, undefined, fetchedAt))
      .filter(Boolean);
    if (quotas.length === 0) continue;
    groups.push({
      id: inferGroupId(g.name, buckets),
      name: String(g.name ?? ''),
      description: g.description ? String(g.description) : undefined,
      quotas,
    });
  }
  if (groups.length === 0) return undefined;
  return { groups: separateIds(groups), fetchedAt };
}

// A figure measured at `at` ([used, reset time]), given the one before it. In the same window, one that only dipped (see
// DIP) gives way to it; a larger drop is a reset. The reset time moves by a minute now and then, and one of the two
// counters may leave it out: the window is then the one the other names, if still open.
function steady(used, resetsAt, oldUsed, oldResetsAt, at) {
  const [end, oldEnd] = [Date.parse(resetsAt ?? ''), Date.parse(oldResetsAt ?? '')];
  const same = resetsAt && oldResetsAt ? Math.abs(end - oldEnd) < H : end > at || oldEnd > at;
  if (!same || oldUsed - used >= DIP) return [used, resetsAt];
  return used <= oldUsed ? [oldUsed, oldResetsAt ?? resetsAt] : [used, resetsAt ?? oldResetsAt];
}

// `next` with each figure that only dipped put back to the one measured before, for a steady display.
export function settleUsage(next, prev) {
  const before = Array.isArray(prev?.groups) ? prev.groups : [];
  const settle = (q, old) => {
    const p = Array.isArray(old) ? old.find((x) => x?.kind === q.kind && x.id === q.id) : undefined;
    if (!p) return q;
    const [percentUsed, resetsAt] = steady(q.percentUsed, q.resetsAt, p.percentUsed, p.resetsAt, next.fetchedAt);
    return { ...q, percentUsed, ...(resetsAt ? { resetsAt } : {}) };
  };
  return {
    ...next,
    groups: next.groups.map((g) => {
      const old = before.find((x) => x?.id === g.id)?.quotas;
      return { ...g, quotas: g.quotas.map((q) => settle(q, old)) };
    }),
  };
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
    const gid = poolOf(id) ?? (lower.includes('claude') || lower.includes('gpt') ? '3p' : 'default');
    if (!byGroup.has(gid)) {
      const name = gid === 'gemini' ? 'Gemini Models' : gid === '3p' ? 'Claude and GPT models' : gid === 'default' ? 'Quota' : gid;
      byGroup.set(gid, { id: gid, name, quotas: [] });
    }
    byGroup.get(gid).quotas.push(q);
  }
  const groups = [...byGroup.values()].filter((g) => g.quotas.length > 0);
  if (groups.length === 0) return undefined;
  return { groups, fetchedAt };
}

// The model's own pool, or a generic one from a host that names no family at all. Never another pool beside or instead of
// the family's: its figures would pass for the model's.
export function selectActiveGroup(groups, modelName) {
  if (!Array.isArray(groups) || groups.length === 0) return undefined;
  const target = detectModelGroup(modelName);
  return groups.find((g) => g.id === target) ?? (groups.some((g) => /^(gemini|3p)(-|$)/.test(g.id)) ? undefined : groups[0]);
}

// Gemini's implicit cache has no fixed lifetime: on 252 real logs, a turn still read it back 3 times in 4 after 6 to 20 min,
// 1 time in 2 after 1 to 3 h, and in none of the 3 later cases.
const isGemini = (model) => /gemini/i.test(model ?? '');
const GEMINI_COLD_MS = 3 * H;

// Deduces prompt cache TTL across two Antigravity PLANNER_RESPONSE steps, never for Gemini.
// Extends logique.mjs deduireTtl() (Antigravity records no cache_creation_tokens): '5m' also when a complete cache miss
// occurs between 6 min and 1 h after a cached turn.
export function inferAgyTtl(prev, next) {
  if (isGemini(next?.modele)) return undefined;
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
const REUSED_TEXT = { en: (n) => `already reused after ${n} min`, fr: (n) => `déjà relu après ${n} min` };
// In place of the logique.mjs texts that name Claude's footer: here the banner is in the CLI status line.
const AGY_TEXT = {
  en: {
    etat: (banner, ttl, forced) => `CLI banner ${banner ? 'on' : 'off'}, cache lifetime ${ttl ?? 'unknown'}${forced ? ' (forced)' : ''}.`,
    bandeauOui: 'Banner turned on in the CLI status line.',
    bandeauNon: 'Banner removed from the CLI status line.',
    ttlGemini: (reused) => `Cache lifetime: not fixed for Gemini${reused && ` (${reused})`}. /sonar ttl 5m | 1h to force it.`,
  },
  fr: {
    etat: (banner, ttl, forced) => `Bandeau du CLI ${banner ? 'activé' : 'désactivé'}, durée du cache ${ttl ?? 'inconnue'}${forced ? ' (forcée)' : ''}.`,
    bandeauOui: "Bandeau activé dans la barre d'état du CLI.",
    bandeauNon: "Bandeau retiré de la barre d'état du CLI.",
    ttlGemini: (reused) => `Durée du cache : pas de durée fixe pour Gemini${reused && ` (${reused})`}. /sonar ttl 5m | 1h pour la forcer.`,
  },
};
export const agyTexts = (lang) => ({ ...textes(lang), ...AGY_TEXT[lang] });
const MISS_TEXT = {
  en: { label: 'last cache miss', compact: 'compaction', model: 'model switch', ttl: 'cache expired', unexplained: 'unexplained', paid: 'uncached' },
  fr: { label: 'dernier défaut de cache', compact: 'compaction', model: 'changement de modèle', ttl: 'cache expiré', unexplained: 'inexpliqué', paid: 'hors cache' },
};

// Parses Antigravity `transcript.jsonl` into sonar cache state, session totals, model, inferred TTL, and the latest cache miss.
// In Antigravity transcripts, each PLANNER_RESPONSE records:
//   { type: "PLANNER_RESPONSE", created_at, model, input_tokens (uncached), cache_read_tokens, output_tokens }
// `truncated`: the text is only the end of the transcript, so the totals are a minimum.
export function parseAgyTranscript(text, truncated = false) {
  const lines = String(text ?? '').split(/\r?\n/);
  const responses = [];
  const totals = {
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    turns: 0,
    ...(truncated ? { partial: true } : {}),
  };
  const totalsByModel = new Map();
  // Per model, over the whole session: the TTL last deduced and the longest pause after which the cache was still read back.
  const ttlOf = new Map();
  const reusedOf = new Map();
  let lastCompactIdx = -1;
  let compacted = false;
  let lastMiss;
  let missModel;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line[0] !== '{') continue;
    if (!line.includes('PLANNER_RESPONSE') && !line.includes('CHECKPOINT') && !line.includes('compact_boundary')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (!o || typeof o !== 'object') continue;
    const ts = Date.parse(o.created_at ?? o.timestamp ?? '');

    // Antigravity records a trajectory compaction as a CHECKPOINT step.
    if (o.type === 'CHECKPOINT' || o.type === 'compact_boundary' || o.subtype === 'compact_boundary') {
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
      const response = { a: ts, lu, ecrit, neuf, ...(model ? { modele: model } : {}) };
      const half = prev ? (prev.lu + prev.ecrit + prev.neuf) / 2 : 0;
      if (prev && !compacted && model === prev.modele) {
        const ttl = inferAgyTtl(prev, response);
        if (ttl) ttlOf.set(model, ttl);
        if (lu > 0 && lu >= half) reusedOf.set(model, Math.max(reusedOf.get(model) ?? 0, ts - prev.a));
      }
      if (prev && half >= MISS_MIN_PROMPT / 2 && lu < half) {
        // Causes the transcript proves; expiry needs the TTL and is decided in buildSonarView().
        const cause = compacted ? 'compact' : model && prev.modele && model !== prev.modele ? 'model' : undefined;
        lastMiss = { a: ts, gapMs: ts - prev.a, tokens: neuf + ecrit, ...(cause ? { cause } : {}) };
        missModel = model;
      }
      compacted = false;
      responses.push(response);
    }
  }

  // Only consider cache state after the latest compaction boundary.
  const active = lastCompactIdx >= 0 ? responses.slice(lastCompactIdx) : responses;
  const lastResponse = active.length > 0 ? active[active.length - 1] : undefined;

  // Same denominator as etatCache(): Claude cache writes are prompt tokens too.
  const totIn = totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens;
  totals.cacheHitPct = totIn > 0 ? Math.round((totals.cacheReadTokens / totIn) * 100) : 0;

  const lastAny = responses.length > 0 ? responses[responses.length - 1] : undefined;
  // How long the cache of the model that missed surely lasts: 5 min for Gemini, or the pause it survived in this session.
  // With no known TTL, only a gap over one hour proves expiry: no Claude cache lives longer.
  if (lastMiss) lastMiss.lastsMs = isGemini(missModel) ? Math.max(TTL['5m'], reusedOf.get(missModel) ?? 0) : TTL[ttlOf.get(missModel) ?? '1h'];
  return {
    lastResponse,
    inferredTtl: ttlOf.get(lastAny?.modele),
    reusedAfterMs: reusedOf.get(lastAny?.modele),
    model: lastAny?.modele,
    lastMiss,
    totals,
    totalsByModel: Object.fromEntries(totalsByModel),
  };
}

// Estimates session USD cost from per-model token totals when a model matches pricing rules.
// Returns undefined if no tokens matched any known rate (honest: never guesses unknown models). `partial`: a minimum,
// because some model has no known rate or the totals already miss turns.
export function estimateSessionCost(totalsByModel, customPricing = {}, partial = false) {
  if (!totalsByModel || typeof totalsByModel !== 'object') return undefined;
  let totalUsd = 0;
  let matchedAny = false;

  for (const [model, t] of Object.entries(totalsByModel)) {
    if (!t) continue;
    const rate = own(customPricing, model) ?? DEFAULT_PRICING.find((p) => p.match.test(model));
    if (!rate) {
      if (t.input || t.cacheRead || t.cacheWrite || t.output) partial = true;
      continue;
    }
    matchedAny = true;
    totalUsd += ((t.input ?? 0) / 1e6) * (rate.input ?? 0);
    totalUsd += ((t.cacheRead ?? 0) / 1e6) * (rate.cacheRead ?? 0);
    totalUsd += ((t.cacheWrite ?? 0) / 1e6) * (rate.cacheWrite ?? rate.input ?? 0);
    totalUsd += ((t.output ?? 0) / 1e6) * (rate.output ?? 0);
  }
  if (!matchedAny || totalUsd <= 0) return undefined;
  return { usd: totalUsd, estimated: true, partial: Boolean(partial) };
}

// Resolves the default Antigravity quota log path (quota-log.jsonl in sonar's data folder, ~/.gemini/sonar),
// while honoring an explicit custom quotaLogPath via logique.mjs cheminJournal(). An unsafe path left in config.json
// (older version, hand edit) falls back to the default.
export function resolveAgyQuotaLogPath(option, homeDir, dataDir) {
  const o = String(option ?? '').trim();
  if (!o || !isSafeLogPath(o)) return `${String(dataDir).replace(/\\/g, '/').replace(/\/+$/, '')}/quota-log.jsonl`;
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

// What the log says last of each pool, read from the end: when it was measured (`at`), the last figure of each
// window and the lines that hold them. Presence lines only count for `at`; a line dated after `now` (clock set back) is ignored.
function lastOfPools(lines, now, enough = () => false) {
  const pools = new Map();
  for (let i = lines.length - 1; i >= 0 && !enough(pools); i--) {
    if (!lines[i].trim()) continue;
    try {
      const o = JSON.parse(lines[i]);
      const at = Date.parse(o?.ts);
      if (o?.source !== 'antigravity' || !(at <= now)) continue;
      const p = pools.get(o.pool) ?? { at, lines: new Set() };
      pools.set(o.pool, p);
      if (o.presence) continue;
      for (const k of WINDOWS) {
        if (p[k] || !o[k]) continue;
        p[k] = o[k];
        p.lines.add(o);
      }
    } catch { /* damaged line: keep scanning up */ }
  }
  return pools;
}

// Like logique.mjs majJournal(), per pool: a reading is appended when one of its windows changed since that pool's last
// figure (more than a dip), or, marked `presence`, when nothing changed for PRESENCE_MS. One measured before the pool's
// last line, or dated in the future, is dropped. Past TAILLE_MAX_JOURNAL the old text goes to `archive` and the log restarts with the last figures of every
// pool, so each keeps a baseline. undefined when there is nothing to add.
export function majJournalPools(texte, readings, now = Date.now()) {
  const t = String(texte ?? '');
  const lines = t.split(/\r?\n/);
  const last = lastOfPools(lines, now, (pools) => readings.every((r) => WINDOWS.every((k) => !r[k] || pools.get(r.pool)?.[k])));
  const added = readings.flatMap((measured) => {
    const at = Date.parse(measured.ts);
    const p = last.get(measured.pool);
    const since = p ? at - p.at : Infinity;
    if (!(since > 0) || at > now) return [];
    const r = { ...measured };
    for (const k of WINDOWS) {
      if (!r[k] || !p?.[k]) continue;
      const [pct, resets] = steady(r[k].pct, r[k].resets_at, p[k].pct, p[k].resets_at, at);
      r[k] = resets ? { pct, resets_at: resets } : { pct };
    }
    if (WINDOWS.some((k) => r[k] && (r[k].pct !== p?.[k]?.pct || r[k].resets_at !== p[k].resets_at))) return [r];
    return since >= PRESENCE_MS ? [{ ...r, presence: true }] : [];
  });
  if (added.length === 0) return undefined;
  const join = (rs) => rs.map((r) => `${JSON.stringify(r)}\n`).join('');
  const ajout = `${t && !t.endsWith('\n') ? '\n' : ''}${join(added)}`;
  const nouveau = `${t}${ajout}`;
  if (nouveau.length <= TAILLE_MAX_JOURNAL || !t) return { texte: nouveau, ajout };
  const base = [...lastOfPools(lines, now).values()].flatMap((p) => [...p.lines])
    .reverse().sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  return { archive: t, texte: join([...base, ...added]) };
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
  const txt = agyTexts(cfg.langue);
  const groups = Array.isArray(input?.groups) ? input.groups : [];
  const activeGroup = selectActiveGroup(groups, input?.model);
  const liveQuotas = activeGroup?.quotas ?? [];
  // Only the active pool's own kept reading: another pool's figures must never stand in for it.
  const cachedReading = own(input?.cachedReadings, activeGroup?.id ?? detectModelGroup(input?.model));
  const quotas = liveQuotas.length > 0
    ? quotasFrais(liveQuotas, input?.quotasFetchedAt, cachedReading, now, undefined)
    : quotasGardes(cachedReading, now, undefined);

  const ttlKey = input?.ttlForced ?? (isGemini(input?.model) ? undefined : input?.inferredTtl);
  const ttlMs = ttlKey ? TTL[ttlKey] : undefined;
  const geminiAuto = !ttlKey && isGemini(input?.model);

  // logique.mjs calls a cache of unknown lifetime cold after 1 h. Gemini's stays uncertain until GEMINI_COLD_MS: half an
  // hour old, it is shown as such, and an uncertain cache shows no time.
  const age = now - input?.cache?.a;
  const cache = geminiAuto && age >= TTL['1h'] && age < GEMINI_COLD_MS ? { ...input.cache, a: now - H / 2 } : input?.cache;

  const data = {
    quotas,
    cout: input?.costUsd,
    cache,
    ttlMs,
    modele: input?.model,
    depot: input?.repo,
  };

  const bannerOn = typeof input?.bannerOverride === 'boolean' ? input.bannerOverride : cfg.bandeau;
  const hidden = Boolean(input?.hidden);
  const cost = fini(input?.costUsd) ? montant(input.costUsd, cfg) : undefined;
  const reused = geminiAuto && input?.reusedAfterMs > TTL['5m'] ? REUSED_TEXT[cfg.langue](Math.floor(input.reusedAfterMs / 60_000)) : '';
  // What logique.mjs does not know: a cost that is a minimum (alone, or after the cache icon in the footer), and how long
  // a Gemini cache has already lasted in this session.
  const complete = (el) => {
    if (input?.costPartial && cost && (el.cle === 'cout' || el.cle === 'cache') && el.valeur.endsWith(cost)) {
      return { ...el, valeur: `${el.valeur.slice(0, -cost.length)}≥ ${cost}` };
    }
    return reused && el.cle === 'cache' && el.valeur === txt.incertain ? { ...el, detail: reused } : el;
  };
  const footer = hidden ? [] : elementsPied(data, now, cfg, { sansCache: bannerOn }).map(complete);
  const allGauges = jauges(data, now, cfg).map(complete);
  const bannerGauges = hidden || !bannerOn ? [] : allGauges.filter((el) => !DANS_LE_PIED.includes(el.cle));

  // Secondary model groups (e.g. Claude/GPT while using Gemini, or vice-versa) for the Desktop Side Pane.
  const secondaryGroups = groups
    .filter((g) => g !== activeGroup)
    .map((g) => ({
      id: g.id,
      name: g.name,
      description: g.description,
      gauges: jauges({ quotas: quotasFrais(g.quotas, input?.quotasFetchedAt, own(input?.cachedReadings, g.id), now, undefined) }, now, cfg),
    }))
    .filter((g) => g.gauges.length > 0);

  // The session's latest cache miss stays shown: the turn after a miss replaces the cache state within seconds.
  const miss = cfg.segments.includes('cache') ? input?.lastMiss : undefined;
  const missTxt = MISS_TEXT[cfg.langue] ?? MISS_TEXT.en;
  const missCause = miss && (miss.cause ?? (miss.gapMs > (TTL[input.ttlForced] ?? miss.lastsMs) ? 'ttl' : 'unexplained'));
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
    ttlLine: geminiAuto ? txt.ttlGemini(reused) : txt.ttlEtat(ttlKey, Boolean(input?.ttlForced)),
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
