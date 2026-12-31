// Declared temporary promotions (`promotions` key, #134): during [debut, fin[, the plan counter fills `multiplicateur`
// times more slowly, without changing prices or resetting the counter. Pure.
// Principle: weighted cost (cost of each answer / multiplier at its timestamp) tracks the counter. Divided by the %,
// it gives the base cap (outside promotion), exact even when the window straddles a boundary.
// A promotion = { debut, fin (ms), multiplicateur, fable, note } (from settings.mjs / donnees.json).

const r2 = n => Math.round(n * 100) / 100;

/**
 * Active promotion multiplier at instant `t`.
 * @param {Object[]} promotions declared promotions
 * @param {number} t instant in ms
 * @param {boolean} [fable=false] whether this is a Fable answer or counter, which a promotion may exclude
 * @returns {number} active multiplier (1 when none applies)
 */
export function multiplierAt(promotions, t, fable = false) {
  const promo = promotions.find(p => t >= p.debut && t < p.fin);
  return promo && (promo.fable || !fable) ? promo.multiplicateur : 1;
}

/**
 * Position of a `[start, end[` window relative to promotions.
 * @param {Object[]} promotions declared promotions
 * @param {number} start window start in ms (inclusive)
 * @param {number} end window end in ms (exclusive)
 * @param {boolean} [fable=false] whether this is a Fable window
 * @returns {{ promo: string | null, multiplicateur: number | null, last: number }} `promo`: null (none), 'pure'
 *   (single multiplier throughout) or 'mixte' (straddling); `multiplicateur`: that of a pure window, else null;
 *   `last`: multiplier at the window's end
 */
export function windowPromo(promotions, start, end, fable = false) {
  const bounds = promotions.flatMap(p => [p.debut, p.fin]).filter(t => t > start && t < end);
  const values = new Set([start, ...bounds].map(t => multiplierAt(promotions, t, fable)));
  const last = multiplierAt(promotions, Math.max(start, end - 1), fable);
  if (values.size > 1) return { promo: 'mixte', multiplicateur: null, last };
  return last === 1
    ? { promo: null, multiplicateur: null, last }
    : { promo: 'pure', multiplicateur: last, last };
}

/**
 * Converts a base cap to actual spendable dollars in the window: already spent plus remainder at the window-end
 * multiplier (window end rather than now, otherwise the displayed cap would drop on its own when the promotion ends).
 * @param {number} base base cap in weighted dollars
 * @param {{ cost: number, weighted: number }} spent actual and weighted spend in the window
 * @param {{ last: number }} window promotion summary with the window-end multiplier
 * @returns {number} actual spendable cap in dollars
 */
export const actualCap = (base, { cost, weighted }, { last }) => r2(cost + (base - weighted) * last);
