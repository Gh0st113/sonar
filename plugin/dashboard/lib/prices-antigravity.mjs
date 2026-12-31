// Antigravity reply pricing (#130) at public API rates: an equivalent, not a bill. Pure.
// Gemini prices are entered by hand, separate from tarifs.json: the price updater rewrites tarifs.json from
// Anthropic's page and would drop the assumed flag. Claude models served by Antigravity use Anthropic prices.
import { modelFamily } from './sources/claude-code.mjs';
import { computeCosts } from './prices.mjs';

// Google's official page, standard "Paid Tier" column: one price regardless of context size;
// output is billed including thinking tokens.
export const GEMINI_SOURCE = { url: 'https://aistudio.google.com/docs/pricing', recordedOn: '2026-12-30' };
// $ per million tokens: [input, output, cache read]. assumed: price missing from the page, copied from a
// sibling model, reported on every run.
export const GEMINI_PRICES = {
  'gemini-4-carbon': { price: [4, 20, 0.20] },
  'gemini-4-neon': { price: [3, 15, 0.15] },
  'gemini-helium': { price: [1.50, 7.50, 0.075] },
  'gemini-4-hydrogen': { price: [1.50, 7.50, 0.075] },
  'gemini-4-hydrogen-tiered': { price: [1.50, 7.50, 0.075], assumed: true },
};
// Google bills cache writes for Gemini 4 models starting on this date, at 1.25x input. The page says
// nothing about Helium: its cache write then has an unknown price.
const CACHE_WRITE_BILLED_SINCE = Date.parse('2027-01-12T00:00:00Z');

// Antigravity appends the thinking effort to the model name; pricing does not depend on it
export const stripEffort = model => model?.replace(/-(?:minimal|low|medium|high|xhigh)$/, '') ?? null;

// { name, price, assumed } for a model without its effort suffix, or null: an unknown price is never guessed
function priceOf(model, prices) {
  if (model === null) return null;
  if (Object.hasOwn(GEMINI_PRICES, model)) return { name: model, assumed: false, ...GEMINI_PRICES[model] };
  const name = modelFamily(model);
  return model.startsWith('claude-') && Object.hasOwn(prices, name)
    ? { name, price: prices[name], assumed: false } : null;
}

// Cache write tokens to bill: 0 if free or zero, null if not provided or price unknown
function billedWrite({ ts, ecritureCache }, model) {
  if (ecritureCache == null || model.startsWith('claude-')) return ecritureCache;
  if (ecritureCache === 0 || Date.parse(ts) < CACHE_WRITE_BILLED_SINCE) return 0;
  return model.startsWith('gemini-4-') ? ecritureCache : null;
}

const NO_COST = { cout: null, coutEntree: null, coutEcriture: null, coutLecture: null, coutSortie: null };

// Reply -> copy with effort-stripped model, costs, and the assumed flag. prices, tiers: from Claude Code
// (loadPrices). Unpriced model or missing counter: null cost (unknown), never 0.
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
