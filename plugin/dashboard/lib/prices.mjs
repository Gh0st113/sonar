// API prices ($ per million tokens: [input, output, cache read]) and cost of a reply.
// tarifs.json (written from the official Pricing page) takes precedence; the built-in list is only a
// fallback if no file is readable. New model: update tarifs.json (otherwise $0 cost, reported).
// Cache write: 1.25x input (5 min) or 2x input (1 h). Estimate: flat-rate plans are not billed this way.
import { readFileSync } from 'node:fs';

export const BUILTIN_PRICES = {
  'Fable 5.2': [8, 40, 0.20], 'Fable 5.1': [10, 50, 0.25], 'Fable 5': [10, 50, 1],
  'Mythos 5.2': [8, 40, 0.20], 'Mythos 5.1': [10, 50, 0.25], 'Mythos 5': [10, 50, 1],
  'Opus 5.6': [4, 20, 0.20], 'Opus 5.5': [4, 20, 0.20], 'Opus 4.8': [5, 25, 0.50],
  'Sonnet 5.6': [2, 10, 0.10], 'Sonnet 5.5': [2, 10, 0.10], 'Sonnet 5': [2, 10, 0.20],
  'Haiku 5.5': [0.10, 0.50, 0.01], 'Haiku 4.5': [1, 5, 0.10],
};
/**
 * Long-context pricing: prompt (input + cache write + cache read) above threshold moves the entire request to the
 * high-tier rate, including cache reads (each request is priced independently).
 */
export const BUILTIN_TIERS = { 'Haiku 5.5': { seuil: 100000, tarif: [0.50, 2.50, 0.05] } };

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
/**
 * Checks whether a price entry is 3 finite numbers >= 0.
 * @param {*} t value to validate
 * @returns {boolean} true when `t` is a valid `[input, output, cacheRead]` triple
 */
export const isValidPrice = t => Array.isArray(t) && t.length === 3 && t.every(v => Number.isFinite(v) && v >= 0);
/**
 * Checks whether a tier entry has a finite threshold > 0 and a valid price (on-disk tarifs.json keys: seuil, tarif).
 * @param {*} p value to validate
 * @returns {boolean} true when `p` is a valid tier entry
 */
export const isValidTier = p => isObject(p) && Number.isFinite(p.seuil) && p.seuil > 0 && isValidPrice(p.tarif);

/**
 * Loads the first readable price file from the list and merges it with built-in prices. Invalid entries are skipped
 * (the built-in price stays) and reported.
 * @param {string[]} files candidate tarifs.json file paths in priority order
 * @returns {{ prices: Object, tiers: Object }} merged price and long-context tier maps
 */
export function loadPrices(files) {
  let file = {};
  for (const f of [...new Set(files)]) {
    try {
      const parsed = JSON.parse(readFileSync(f, 'utf8'));
      if (!isObject(parsed)) {
        console.log(`WARNING: ${f} has unexpected shape (expected object): ignored`);
        continue;
      }
      file = parsed;
      break;
    } catch (e) {
      if (e.code !== 'ENOENT') console.log(`WARNING: ${f} unreadable (${e.message}): ignored`);
    }
  }
  const prices = { ...BUILTIN_PRICES };
  if (file.tarifs !== undefined && !isObject(file.tarifs)) {
    console.log('WARNING: tarifs.json, invalid tarifs field: ignored');
  }
  const filePrices = isObject(file.tarifs) ? file.tarifs : {};
  const fileModels = new Set();
  for (const [model, price] of Object.entries(filePrices)) {
    if (isValidPrice(price)) {
      Object.defineProperty(prices, model, { value: price, writable: true, enumerable: true, configurable: true });
      fileModels.add(model);
    } else {
      console.log(`WARNING: tarifs.json, invalid price for ${model}: ignored`);
    }
  }
  // A model priced by the file only keeps its own tiers: a tier removed from the page disappears
  const tiers = Object.fromEntries(
    Object.entries(BUILTIN_TIERS).filter(([m]) => !fileModels.has(m)),
  );
  if (file.paliers !== undefined && !isObject(file.paliers)) {
    console.log('WARNING: tarifs.json, invalid paliers field: ignored');
  }
  const fileTiers = isObject(file.paliers) ? file.paliers : {};
  for (const [model, tier] of Object.entries(fileTiers)) {
    if (isValidTier(tier)) tiers[model] = tier;
    else console.log(`WARNING: tarifs.json, invalid tier for ${model}: ignored`);
  }
  return { prices, tiers };
}

/**
 * Computes the cost of a reply ($) per token type and in total. Unpriced models cost $0. Input and output field names
 * match the on-disk archive and donnees.json schema.
 * @param {Object} call reply counters with `modele` and token counts
 * @param {{ prices: Object, tiers: Object }} pricing price and tier tables from `loadPrices`
 * @returns {{ cout: number, coutEntree: number, coutEcriture: number, coutLecture: number, coutSortie: number }}
 *   total and per-type costs in USD
 */
export function computeCosts(call, { prices, tiers }) {
  // A model named like an Object.prototype key ("constructor", "toString") must not read the prototype.
  const tier = Object.hasOwn(tiers, call.modele) ? tiers[call.modele] : undefined;
  const high = tier && call.entree + call.ecritureCache + call.lectureCache > tier.seuil;
  let price;
  if (high) price = tier.tarif;
  else if (Object.hasOwn(prices, call.modele)) price = prices[call.modele];
  const [input, output, read] = price ?? [0, 0, 0];
  const inputCost = call.entree * input / 1e6;
  const writeCost = (call.ecriture5m * 1.25 + call.ecriture1h * 2) * input / 1e6;
  const readCost = call.lectureCache * read / 1e6;
  const outputCost = call.sortie * output / 1e6;
  const totalCost = inputCost + writeCost + readCost + outputCost;
  return {
    cout: totalCost, coutEntree: inputCost, coutEcriture: writeCost, coutLecture: readCost, coutSortie: outputCost,
  };
}
