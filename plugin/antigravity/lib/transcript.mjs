// Antigravity transcript parser and prompt-cache TTL inference. Pure functions, no I/O.
import { TTL, inferTtl } from '../../core/cache.mjs';
import { H, isNumber } from '../../core/format.mjs';

/**
 * True when the model is a Gemini one (including Antigravity's Orchestrator display names, backed by Gemini).
 * Gemini's implicit cache has no fixed lifetime (on 252 real logs, a turn still read it back 3 times in 4 after 6 to
 * 20 min, 1 time in 2 after 1 to 3 h, and in none of the 3 later cases), so inferAgyTtl never deduces one for it.
 * @param {string | undefined} model model name
 * @returns {boolean} true when the model is a Gemini one
 */
export const isGemini = (model) => /gemini|^orchestrator\b/i.test(model ?? '');

/**
 * Canonical form of a model id or Antigravity CLI display name (plus optional separate effort) for equality checks against
 * a transcript slug: e.g. both "Gemini Neon (High)" and "gemini-4-neon-high" map to "gemini-neon-high".
 * @param {string | undefined} raw model id or display name
 * @param {string | undefined} [effort] separate effort field from CLI statusLine stdin
 * @returns {string} canonical slug for comparison, '' when empty
 */
export function modelSlug(raw, effort) {
  let s = String(raw ?? '').trim().replace(/^models\//i, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const e = String(effort ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  s = s.replace(/^orchestrator-carbon(?=-|$)/, 'gemini-pro-orchestrator')
    .replace(/^orchestrator-neon(?=-|$)/, 'gemini-pro-orchestrator-neon');
  if (s && e && !/-(?:minimal|low|medium|x?high|max|thinking)$/.test(s)) s = `${s}-${e}`;
  return s
    .replace(/^gemini-4-(hydrogen|neon|carbon)(?=-|$)/, 'gemini-$1')
    .replace(/^gemini-hydrogen-tiered(?=-|$)/, 'gemini-hydrogen');
}

/**
 * Deduces prompt cache TTL across two Antigravity PLANNER_RESPONSE steps, never for Gemini.
 * Extends cache.mjs inferTtl() (Antigravity records no cache_creation_tokens): '5m' also when a complete cache miss
 * occurs between 6 min and 1 h after a cached turn.
 * @param {{ at: number, read?: number, written?: number, fresh?: number, model?: string, approx?: boolean } | undefined} prev earlier response
 * @param {{ at: number, read?: number, written?: number, fresh?: number, model?: string, approx?: boolean } | undefined} next later response
 * @returns {'5m' | '1h' | undefined} deduced lifetime, undefined when nothing can be deduced
 */
export function inferAgyTtl(prev, next) {
  if (isGemini(next?.model)) return undefined;
  const std = inferTtl(prev, next);
  if (std) return std;
  if (!prev || !next || !isNumber(prev.at) || !isNumber(next.at) || prev.approx || next.approx) return undefined;
  if (prev.model && next.model && prev.model !== next.model) return undefined;
  const gap = next.at - prev.at;
  if (gap <= 6 * 60_000 || gap >= H) return undefined;
  if ((next.read ?? 0) === 0 && (next.fresh ?? 0) > 0 && (prev.read ?? 0) + (prev.written ?? 0) > 0) return '5m';
  return undefined;
}

/** A cache miss: the previous prompt was at least this large and the next turn read back less than half of it. */
const MISS_MIN_PROMPT = 10_000;

/**
 * Parses Antigravity `transcript.jsonl` into sonar cache state, session totals, model, inferred TTL, and the latest cache miss.
 * In Antigravity transcripts, each PLANNER_RESPONSE records:
 *   { type: "PLANNER_RESPONSE", created_at, model, input_tokens (uncached), cache_read_tokens, output_tokens }
 * `truncated`: the text is only the end of the transcript, so the totals are a minimum.
 * @param {string} text raw transcript text
 * @param {boolean} [truncated] true when the text is only the end of the transcript, making the totals a minimum
 * @returns {Object} { lastResponse, inferredTtl, reusedAfterMs, model, lastMiss, totals, totalsByModel }
 */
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

    const fresh = isNumber(o.input_tokens) ? Math.max(0, o.input_tokens) : 0;
    const read = isNumber(o.cache_read_tokens) ? Math.max(0, o.cache_read_tokens) : 0;
    const written = isNumber(o.cache_creation_tokens) ? Math.max(0, o.cache_creation_tokens) : 0;
    const out = isNumber(o.output_tokens) ? Math.max(0, o.output_tokens) : 0;
    if (fresh + read + written + out === 0 && !model) continue;

    totals.inputTokens += fresh;
    totals.cacheReadTokens += read;
    totals.cacheWriteTokens += written;
    totals.outputTokens += out;
    totals.turns += 1;

    const mKey = model ?? 'unknown';
    const cur = totalsByModel.get(mKey) ?? { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
    cur.input += fresh;
    cur.cacheRead += read;
    cur.cacheWrite += written;
    cur.output += out;
    totalsByModel.set(mKey, cur);

    if (isNumber(ts)) {
      const prev = responses[responses.length - 1];
      const response = { at: ts, read, written, fresh, ...(model ? { model: model } : {}) };
      const half = prev ? (prev.read + prev.written + prev.fresh) / 2 : 0;
      if (prev && !compacted && model === prev.model) {
        const ttl = inferAgyTtl(prev, response);
        if (ttl) ttlOf.set(model, ttl);
        if (read > 0 && read >= half) reusedOf.set(model, Math.max(reusedOf.get(model) ?? 0, ts - prev.at));
      }
      if (prev && half >= MISS_MIN_PROMPT / 2 && read < half) {
        // Causes the transcript proves; expiry needs the TTL and is decided in buildSonarView().
        const cause = compacted ? 'compact' : model && prev.model && model !== prev.model ? 'model' : undefined;
        lastMiss = { at: ts, gapMs: ts - prev.at, tokens: fresh + written, ...(cause ? { cause } : {}) };
        missModel = model;
      }
      compacted = false;
      responses.push(response);
    }
  }

  // Only consider cache state after the latest compaction boundary.
  const active = lastCompactIdx >= 0 ? responses.slice(lastCompactIdx) : responses;
  const lastResponse = active.length > 0 ? active[active.length - 1] : undefined;

  // Same denominator as cacheState(): Claude cache writes are prompt tokens too.
  const totIn = totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens;
  totals.cacheHitPct = totIn > 0 ? Math.round((totals.cacheReadTokens / totIn) * 100) : 0;

  const lastAny = responses.length > 0 ? responses[responses.length - 1] : undefined;
  // How long the cache of the model that missed surely lasts: 5 min for Gemini, or the pause it survived in this session.
  // With no known TTL, only a gap over one hour proves expiry: no Claude cache lives longer.
  if (lastMiss) lastMiss.lastsMs = isGemini(missModel) ? Math.max(TTL['5m'], reusedOf.get(missModel) ?? 0) : TTL[ttlOf.get(missModel) ?? '1h'];
  return {
    lastResponse,
    inferredTtl: ttlOf.get(lastAny?.model),
    reusedAfterMs: reusedOf.get(lastAny?.model),
    model: lastAny?.model,
    lastMiss,
    totals,
    totalsByModel: Object.fromEntries(totalsByModel),
  };
}
