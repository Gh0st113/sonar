// Optional local session-cost estimation from per-model token totals. No I/O.
/**
 * Lookup by a name that comes from outside (model, pool): never an inherited property such as `constructor`.
 * @param {object | undefined} obj object to look into
 * @param {string} key own property name
 * @returns {*} the property value, undefined when absent
 */
export const own = (obj, key) => (obj && typeof obj === 'object' && Object.hasOwn(obj, key) ? obj[key] : undefined);

/**
 * Exact versions only, after a provider (`models/`) and before a date or an effort at most (Antigravity slugs:
 * `claude-opus-5-5-medium`): the next version, or a variant such as `-tiered`, may have another price.
 * @param {string} name model name pattern to match
 * @returns {RegExp} anchored, case-insensitive matcher
 */
const exact = (name) => new RegExp(`(?:^|[/.])${name}(?:[-_@ ]\\d{8})?(?:[-_ ]\\(?thinking\\)?)?(?:[-_ ]\\(?(?:minimal|low|medium|x?high|max)\\)?)?$`, 'i');
const claude = (family, version) => exact(`claude[-_ ]?${family}[-_ ]?${version}`);
const gemini = (name) => exact(`gemini[-_ ]?${name}`);
/**
 * Default list-price table ($ per 1M tokens) for optional local cost estimation when the host does not report
 * cost.total_usd directly. Unknown models are intentionally omitted (no guessing).
 * Rates read on 2026-12-22: platform.claude.com/docs/en/about-claude/pricing (cacheWrite = 5-minute write) and
 * aistudio.google.com/docs/pricing (Gemini 2.5: cloud.google.com/model-garden/pricing). Users can override via config.modelPricing.
 */
const DEFAULT_PRICING = [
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

/**
 * Estimates session USD cost from per-model token totals when a model matches pricing rules.
 * Returns undefined if no tokens matched any known rate (honest: never guesses unknown models). `partial`: a minimum,
 * because some model has no known rate or the totals already miss turns.
 * @param {object | undefined} totalsByModel per-model token totals ({ input, cacheRead, cacheWrite, output })
 * @param {object} [customPricing] user-overridden rates per model name
 * @param {boolean} [partial] true when the totals are already known to be incomplete
 * @returns {{ usd: number, estimated: boolean, partial: boolean } | undefined} cost estimate, undefined when nothing matched
 */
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
