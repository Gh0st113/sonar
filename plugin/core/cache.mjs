// State and lifetime of the conversation cache.
import { H, isNumber } from './format.mjs';

/** Known cache lifetimes, in ms. */
export const TTL = { '5m': 5 * 60_000, '1h': H };
const TTL_MIN = TTL['5m'];
const TTL_MAX = TTL['1h'];

/**
 * State of the main conversation cache, from its last request { at, read, written, fresh, model }.
 * Unknown ttlMs: safely warm for 5 min, uncertain up to 1 h, cold after. Also cold if the model changed
 * (another model does not share this cache). `approx` (time only, no usage: Claude Desktop record): no rate, and never 'none'.
 * @param {{ at: number, read?: number, written?: number, fresh?: number, model?: string, approx?: boolean } | undefined} last last request of the main conversation
 * @param {number | undefined} ttlMs known lifetime in ms, undefined if unknown
 * @param {number} now current time, in ms
 * @param {string | undefined} currentModel model of the current request
 * @returns {{ state: string, expiresAt?: number, hitRate?: number, atLeast?: boolean, otherModel?: boolean } | undefined} state, undefined without a usable last request
 */
export function cacheState(last, ttlMs, now, currentModel) {
  if (!last || !isNumber(last.at)) return undefined;
  const read = last.read ?? 0;
  const written = last.written ?? 0;
  const total = read + written + (last.fresh ?? 0);
  if (read + written === 0 && !last.approx) return { state: 'none' };
  const hitRate = total > 0 ? read / total : undefined;
  if (currentModel && last.model && currentModel !== last.model) return { state: 'cold', otherModel: true };
  const age = now - last.at;
  if (isNumber(ttlMs)) return age < ttlMs ? { state: 'warm', expiresAt: last.at + ttlMs, hitRate } : { state: 'cold' };
  if (age < TTL_MIN) return { state: 'warm', expiresAt: last.at + TTL_MIN, hitRate, atLeast: true };
  return age < TTL_MAX ? { state: 'uncertain' } : { state: 'cold' };
}

/**
 * Cache lifetime an answer says it wrote (the API's `ephemeral_*` counts). One that wrote both is told as 1 h.
 * @param {{ ephemeral_5m_input_tokens?: number, ephemeral_1h_input_tokens?: number } | undefined} counts tokens written, by lifetime
 * @returns {'5m' | '1h' | undefined} written lifetime, undefined when nothing was written or the counts are missing
 */
export const writtenTtl = (counts) => (counts?.ephemeral_1h_input_tokens > 0 ? '1h' : counts?.ephemeral_5m_input_tokens > 0 ? '5m' : undefined);

/**
 * Cache lifetime inferred from two successive requests of the same model: a read more than 6 min apart
 * proves 1 h; a full rewrite between 6 and 60 min points to 5 min.
 * @param {{ at: number, read?: number, written?: number, model?: string, approx?: boolean } | undefined} before earlier request
 * @param {{ at: number, read?: number, written?: number, model?: string, approx?: boolean } | undefined} after later request
 * @returns {'5m' | '1h' | undefined} deduced lifetime, undefined when nothing can be deduced
 */
export function inferTtl(before, after) {
  // An estimated time (Claude Desktop record) proves nothing.
  if (!before || !after || !isNumber(before.at) || !isNumber(after.at) || before.approx || after.approx) return undefined;
  if (before.model && after.model && before.model !== after.model) return undefined;
  const gap = after.at - before.at;
  // Past one hour no cache holds: the gap proves nothing.
  if (gap <= 6 * 60_000 || gap >= H) return undefined;
  if ((after.read ?? 0) > 0) return '1h';
  if ((after.written ?? 0) > 0 && (before.read ?? 0) + (before.written ?? 0) > 0) return '5m';
  return undefined;
}
