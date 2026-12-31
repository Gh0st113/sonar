// Structured Sonar display model and Antigravity-specific texts. Pure functions, no I/O.
import { TTL } from '../../core/cache.mjs';
import { readConfig } from '../../core/config.mjs';
import { H, deadline, formatCost, isNumber } from '../../core/format.mjs';
import { freshQuotas, keptQuotas } from '../../core/quotas.mjs';
import { textsFor } from '../../core/texts.mjs';
import { FOOTER_KEYS, SEP_FOOTER, footerItems, gauges, toText } from '../../core/view.mjs';
import { own } from './pricing.mjs';
import { isGemini } from './transcript.mjs';

const GEMINI_COLD_MS = 3 * H;

/**
 * Model family pool: '3p' for Claude/GPT models, 'gemini' for anything else or unnamed.
 * @param {string | undefined} modelName model name
 * @returns {'gemini' | '3p'} the pool id
 */
export function detectModelGroup(modelName) {
  const s = String(modelName ?? '').trim();
  if (!s) return 'gemini';
  if (/claude|opus|sonnet|haiku|\bgpt\b|gpt-|o1\b|o3\b|o4\b/i.test(s)) return '3p';
  return 'gemini';
}

/**
 * The model's own pool, or a generic one from a host that names no family at all. Never another pool beside or instead of
 * the family's: its figures would pass for the model's.
 * @param {Array} groups usage groups to choose from
 * @param {string | undefined} modelName model name
 * @returns {Object | undefined} the active group, undefined when no group may stand for the model
 */
export function selectActiveGroup(groups, modelName) {
  if (!Array.isArray(groups) || groups.length === 0) return undefined;
  const target = detectModelGroup(modelName);
  return groups.find((g) => g.id === target) ?? (groups.some((g) => /^(gemini|3p)(-|$)/.test(g.id)) ? undefined : groups[0]);
}

/** Words for the "last cache miss" line (kept here: the Claude Desktop plugin has no such line). */
const REUSED_TEXT = { en: (n) => `already reused after ${n} min`, fr: (n) => `déjà relu après ${n} min` };
/** In place of the texts.mjs texts that name Claude's footer: here the banner is in the CLI status line. */
const AGY_TEXT = {
  en: {
    state: (banner, ttl, forced, hidden = false) => `${hidden ? 'CLI status line hidden' : `CLI banner ${banner ? 'on' : 'off'}`}, cache lifetime ${ttl ?? 'unknown'}${ttl && forced ? ' (forced)' : ''}.`,
    bannerAdded: 'Banner turned on in the CLI status line.',
    bannerRemoved: 'Banner removed from the CLI status line.',
    ttlGemini: (reused) => `Cache lifetime: not fixed for Gemini${reused && ` (${reused})`}. /sonar ttl 5m | 1h to force it.`,
  },
  fr: {
    state: (banner, ttl, forced, hidden = false) => `${hidden ? "Ligne d'état du CLI masquée" : `Bandeau du CLI ${banner ? 'activé' : 'désactivé'}`}, durée du cache ${ttl ?? 'inconnue'}${ttl && forced ? ' (forcée)' : ''}.`,
    bannerAdded: "Bandeau activé dans la ligne d'état du CLI.",
    bannerRemoved: "Bandeau retiré de la ligne d'état du CLI.",
    ttlGemini: (reused) => `Durée du cache : pas de durée fixe pour Gemini${reused && ` (${reused})`}. /sonar ttl 5m | 1h pour la forcer.`,
  },
};
/** Canonical `agy usage` errors mapped to French (English stays as emitted by usage.mjs). */
const USAGE_ERROR_FR = {
  'agy not started: SONAR_AGY_BIN must name agy.exe, not a .cmd or .bat file':
    'agy non lancé : SONAR_AGY_BIN doit désigner agy.exe, pas un fichier .cmd ni .bat',
  'agy CLI not found': 'commande agy introuvable',
  'agy usage timed out': 'délai dépassé pour agy usage',
  'agy usage failed (unreadable answer)': "échec d'agy usage (réponse illisible)",
};

/**
 * Localizes a canonical `agy usage` error and drops legacy or unsafe strings (such as local paths).
 * @param {string | undefined} raw raw usage error string from `usage.mjs` or `usage-cache.json`
 * @param {string} [lang] display language ('fr' or 'en')
 * @returns {string | undefined} localized safe error text, or undefined when absent
 */
export function formatUsageError(raw, lang = 'en') {
  if (!raw || typeof raw !== 'string') return undefined;
  const fr = lang === 'fr';
  if (Object.hasOwn(USAGE_ERROR_FR, raw)) return fr ? USAGE_ERROR_FR[raw] : raw;
  const match = /^agy usage failed \(([A-Za-z0-9_.-]+)\)$/.exec(raw);
  if (match) {
    const code = match[1];
    return fr ? `échec d'agy usage (${code.toLowerCase() === 'error' ? 'erreur' : code})` : `agy usage failed (${code})`;
  }
  return fr ? "échec d'agy usage" : 'agy usage failed';
}
/**
 * Texts for a language: the core texts plus the Antigravity-specific ones (AGY_TEXT).
 * @param {string} lang 'en' or 'fr'
 * @returns {Object} the text functions and strings for that language
 */
export const agyTexts = (lang) => ({ ...textsFor(lang), ...AGY_TEXT[lang] });
const MISS_TEXT = {
  en: { label: 'last cache miss', compact: 'compaction', model: 'model switch', ttl: 'cache expired', unexplained: 'unexplained', paid: 'uncached' },
  fr: { label: 'dernier défaut de cache', compact: 'compaction', model: 'changement de modèle', ttl: 'cache expiré', unexplained: 'inexpliqué', paid: 'hors cache' },
};

/**
 * Builds sonar's structured display model for a snapshot using core/ directly.
 * @param {Object} input raw snapshot inputs (groups, quotasFetchedAt, cachedReadings, cache, inferredTtl, reusedAfterMs,
 * lastMiss, ttlForced, model, repo, costUsd, costPartial, bannerOverride, hidden)
 * @param {number} now current time, in ms
 * @param {Object} [rawConfig] raw user configuration
 * @param {string} [locale] host locale, for language detection
 * @returns {Object} the structured view: settings (cfg, txt, bannerOn, hidden, ttlKey, ttlForced), items (activeGroup, footer,
 * bannerGauges, allGauges, secondaryGroups), text lines (summaryText, stateLine, ttlLine, missLine) and data
 */
export function buildSonarView(input, now, rawConfig = {}, locale = '') {
  const cfg = readConfig(rawConfig, locale);
  const txt = agyTexts(cfg.language);
  const groups = Array.isArray(input?.groups) ? input.groups : [];
  const activeGroup = selectActiveGroup(groups, input?.model);
  const liveQuotas = activeGroup?.quotas ?? [];
  // Only the active pool's own kept reading: another pool's figures must never stand in for it.
  const cachedReading = own(input?.cachedReadings, activeGroup?.id ?? detectModelGroup(input?.model));
  const quotas = liveQuotas.length > 0
    ? freshQuotas(liveQuotas, input?.quotasFetchedAt, cachedReading, now, undefined)
    : keptQuotas(cachedReading, now, undefined);

  const ttlKey = input?.ttlForced ?? (isGemini(input?.model) ? undefined : input?.inferredTtl);
  const ttlMs = ttlKey ? TTL[ttlKey] : undefined;
  const geminiAuto = !ttlKey && isGemini(input?.model);

  // cache.mjs calls a cache of unknown lifetime cold after 1 h. Gemini's stays uncertain until GEMINI_COLD_MS: half an
  // hour old, it is shown as such, and an uncertain cache shows no time.
  const age = now - input?.cache?.at;
  const cache = geminiAuto && age >= TTL['1h'] && age < GEMINI_COLD_MS ? { ...input.cache, at: now - H / 2 } : input?.cache;

  const data = {
    quotas,
    cost: input?.costUsd,
    cache,
    ttlMs,
    model: input?.model,
    repo: input?.repo,
  };

  const bannerOn = typeof input?.bannerOverride === 'boolean' ? input.bannerOverride : cfg.banner;
  const hidden = Boolean(input?.hidden);
  const cost = isNumber(input?.costUsd) ? formatCost(input.costUsd, cfg) : undefined;
  const reused = geminiAuto && input?.reusedAfterMs > TTL['5m'] ? REUSED_TEXT[cfg.language](Math.floor(input.reusedAfterMs / 60_000)) : '';
  // What core/ does not know: a cost that is a minimum (alone, or after the cache icon in the footer), and how long
  // a Gemini cache has already lasted in this session.
  const complete = (el) => {
    if (input?.costPartial && cost && (el.key === 'cost' || el.key === 'cache') && el.value.endsWith(cost)) {
      return { ...el, value: `${el.value.slice(0, -cost.length)}≥ ${cost}` };
    }
    return reused && el.key === 'cache' && el.value === txt.uncertain ? { ...el, detail: reused } : el;
  };
  const footer = hidden ? [] : footerItems(data, now, cfg, { withoutCache: bannerOn }).map(complete);
  const allGauges = gauges(data, now, cfg).map(complete);
  const bannerGauges = hidden || !bannerOn ? [] : allGauges.filter((el) => !FOOTER_KEYS.includes(el.key));

  // Secondary model groups (e.g. Claude/GPT while using Gemini, or vice-versa) for the Desktop Side Pane.
  const secondaryGroups = groups
    .filter((g) => g !== activeGroup)
    .map((g) => ({
      id: g.id,
      name: g.name,
      description: g.description,
      gauges: gauges({ quotas: freshQuotas(g.quotas, input?.quotasFetchedAt, own(input?.cachedReadings, g.id), now, undefined) }, now, cfg),
    }))
    .filter((g) => g.gauges.length > 0);

  // The session's latest cache miss stays shown: the turn after a miss replaces the cache state within seconds.
  const miss = cfg.segments.includes('cache') ? input?.lastMiss : undefined;
  const missTxt = MISS_TEXT[cfg.language] ?? MISS_TEXT.en;
  const missCause = miss && (miss.cause ?? (miss.gapMs > (TTL[input.ttlForced] ?? miss.lastsMs) ? 'ttl' : 'unexplained'));
  // shortcut: deadline() gives only the weekday for another day, ambiguous past six days; use a date if old sessions get browsed.
  const missLine = miss
    ? [`${missTxt.label} ${deadline(miss.at, now, cfg)}`, missTxt[missCause], `${formatTokensCompact(miss.tokens)} ${missTxt.paid}`].join(SEP_FOOTER)
    : undefined;

  const summaryText = toText(allGauges, '\n') || txt.empty;
  const stateLine = txt.state(bannerOn, ttlKey, Boolean(input?.ttlForced), hidden);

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
    ttlLine: geminiAuto ? txt.ttlGemini(reused) : txt.ttlState(ttlKey, Boolean(input?.ttlForced)),
    missLine,
    data,
  };
}

/**
 * Formats a token count compactly: 1.2M, 1.2k, or the rounded number.
 * @param {number} n token count
 * @returns {string} the compact form, '0' for invalid or negative input
 */
export function formatTokensCompact(n) {
  if (!isNumber(n) || n < 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}
