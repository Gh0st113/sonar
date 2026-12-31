// Antigravity reply pricing (#130) at public API rates: an equivalent, not a bill. Pure.
// Gemini prices are entered by hand, separate from tarifs.json: the price updater rewrites tarifs.json from
// Anthropic's page and would drop the assumed flag. Claude models served by Antigravity use Anthropic prices.
import { modelFamily } from './sources/claude-code.mjs';
import { computeCosts } from './prices.mjs';

/**
 * Google's official pricing page, standard "Paid Tier" column: one price regardless of context size; output is billed
 * including thinking tokens.
 */
export const GEMINI_SOURCE = { url: 'https://aistudio.google.com/docs/pricing', recordedOn: '2026-12-30' };
/**
 * Gemini prices in $ per million tokens: `[input, output, cacheRead]`. `assumed` marks a price missing from the page,
 * copied from a sibling model and reported on every run.
 */
export const GEMINI_PRICES = {
  'gemini-4-carbon': { price: [4, 20, 0.20] },
  'gemini-4-neon': { price: [3, 15, 0.15] },
  'gemini-helium': { price: [1.50, 7.50, 0.075] },
  'gemini-4-hydrogen': { price: [1.50, 7.50, 0.075] },
  'gemini-4-hydrogen-tiered': { price: [1.50, 7.50, 0.075], assumed: true },
};
/**
 * Date from which Google bills cache writes for Gemini 4 models at 1.25x input. The page says nothing about Helium,
 * so its cache write then has an unknown price.
 */
const CACHE_WRITE_BILLED_SINCE = Date.parse('2027-01-12T00:00:00Z');

/**
 * Strips the thinking-effort suffix appended by Antigravity (pricing does not depend on it).
 * @param {string | null | undefined} model raw model identifier
 * @returns {string | null} model name without its effort suffix, or null
 */
export const stripEffort = model => model?.replace(/-(?:minimal|low|medium|high|xhigh)$/, '') ?? null;

/**
 * Looks up pricing for a model without its effort suffix; an unknown price is never guessed.
 * @param {string | null} model model name without effort suffix
 * @param {Object} prices Claude Code price map from `loadPrices`
 * @returns {{ name: string, price: number[], assumed: boolean } | null} pricing entry, or null if unknown
 */
function priceOf(model, prices) {
  if (model === null) return null;
  if (Object.hasOwn(GEMINI_PRICES, model)) return { name: model, assumed: false, ...GEMINI_PRICES[model] };
  const name = modelFamily(model);
  return model.startsWith('claude-') && Object.hasOwn(prices, name)
    ? { name, price: prices[name], assumed: false } : null;
}

/**
 * Returns the cache-write token count to bill: 0 if free or zero, null if not provided or price unknown.
 * @param {{ ts: string, ecritureCache: number | null }} reply reply timestamp and cache-write token count
 * @param {string} model effort-stripped model name
 * @returns {number | null} billable cache-write tokens, or null if unknown
 */
function billedWrite({ ts, ecritureCache }, model) {
  if (ecritureCache == null || model.startsWith('claude-')) return ecritureCache;
  if (ecritureCache === 0 || Date.parse(ts) < CACHE_WRITE_BILLED_SINCE) return 0;
  return model.startsWith('gemini-4-') ? ecritureCache : null;
}

const NO_COST = { cout: null, coutEntree: null, coutEcriture: null, coutLecture: null, coutSortie: null };

/**
 * Returns a copy of a reply with effort-stripped model, costs, and the `assumed` flag. Unpriced models or missing
 * counters yield null costs (unknown), never 0.
 * @param {Object} reply archived Antigravity reply
 * @param {{ prices: Object, tiers: Object }} pricing Claude Code prices and tiers from `loadPrices`
 * @returns {Object} priced reply copy
 */
export function priceReply(reply, { prices, tiers }) {
  const model = stripEffort(reply.modele);
  const entry = priceOf(model, prices);
  if (!entry) return { ...reply, modele: model, ...NO_COST, unpriced: true, assumed: false };
  const { entree, ecritureCache, lectureCache, sortie } = reply;
  const billed = billedWrite(reply, model);
  const computed = computeCosts({
    modele: entry.name, entree: entree ?? 0, ecritureCache: ecritureCache ?? 0, lectureCache: lectureCache ?? 0,
    sortie: sortie ?? 0,
    // Without 5 min / 1 h breakdown, cache writes are billed at 5 min (1.25x input), as in Claude Code
    ecriture5m: billed ?? 0, ecriture1h: 0,
  }, { prices: { [entry.name]: entry.price }, tiers });
  const ifProvided = (count, cost) => (count == null ? null : cost);
  return {
    ...reply, modele: model, unpriced: false, assumed: entry.assumed,
    cout: [entree, billed, lectureCache, sortie].every(v => v == null) ? null : computed.cout,
    coutEntree: ifProvided(entree, computed.coutEntree), coutEcriture: ifProvided(billed, computed.coutEcriture),
    coutLecture: ifProvided(lectureCache, computed.coutLecture), coutSortie: ifProvided(sortie, computed.coutSortie),
  };
}
