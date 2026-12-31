// Computes donnees.json from already-read replies, limits, and readings (reading.mjs). Pure: no disk access.
import { DEFAULT_CACHE, resetSplitsFable, resetSplitsWeekly } from './settings.mjs';
import { multiplierAt } from './promotions.mjs';
import { createCycle } from './week.mjs';
import { computeCosts } from './prices.mjs';
import {
  HOUR_MS, MINUTE_MS, WEEK_MS, iso, parisHour, parisDay, parisToUtc, parisDateTimeToUtc,
} from './time.mjs';

const r2 = n => Math.round(n * 100) / 100;
export const totalTokens = v => v.entree + v.ecritureCache + v.lectureCache + v.sortie;
const SUM_FIELDS = ['entree', 'ecritureCache', 'lectureCache', 'sortie', 'reflexion',
  'cout', 'coutEntree', 'coutEcriture', 'coutLecture', 'coutSortie'];
const empty = () => ({ ...Object.fromEntries(SUM_FIELDS.map(k => [k, 0])), appels: 0 });
const addCall = (total, call) => {
  for (const k of SUM_FIELDS) total[k] += call[k];
  total.appels++;
};
/** Context size thresholds for reply buckets: < 50k, 50-100k, 100-150k, 150-250k, > 250k. */
const CONTEXT_THRESHOLDS = [50e3, 100e3, 150e3, 250e3];
/** Export codes for context size buckets; display labels are built by `page/labels.js`. */
export const BUCKETS = ['0-50k', '50-100k', '100-150k', '150-250k', '250k+'];
export const bucketOf = context => {
  const i = CONTEXT_THRESHOLDS.findIndex(threshold => context < threshold);
  return i === -1 ? CONTEXT_THRESHOLDS.length : i;
};
/** Below 10%, cost / % is too noisy so such readings are excluded from cap projections. */
const MIN_PCT = 10;
const compareText = (a, b) => {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
};
const compareDates = (a, b) => {
  const ta = Date.parse(a), tb = Date.parse(b);
  if (Number.isNaN(ta) && Number.isNaN(tb)) return 0;
  if (Number.isNaN(ta)) return 1;
  if (Number.isNaN(tb)) return -1;
  return ta - tb;
};
// Deterministic total orders: donnees.json output never depends on archive Map iteration order.
const compareCalls = (a, b) => compareDates(a.ts, b.ts)
  || compareText(String(a.ts ?? ''), String(b.ts ?? ''))
  || compareText(String(a.session ?? ''), String(b.session ?? ''))
  || compareText(String(a.agent ?? ''), String(b.agent ?? ''))
  || (a.sousAgent ? 1 : 0) - (b.sousAgent ? 1 : 0)
  || compareText(String(a.modele ?? ''), String(b.modele ?? ''))
  || compareText(String(a.projet ?? ''), String(b.projet ?? ''))
  || (a.entree ?? 0) - (b.entree ?? 0)
  || (a.ecritureCache ?? 0) - (b.ecritureCache ?? 0)
  || (a.ecriture1h ?? 0) - (b.ecriture1h ?? 0)
  || (a.ecriture5m ?? 0) - (b.ecriture5m ?? 0)
  || (a.lectureCache ?? 0) - (b.lectureCache ?? 0)
  || (a.sortie ?? 0) - (b.sortie ?? 0)
  || (a.reflexion ?? 0) - (b.reflexion ?? 0);
const compareLimits = (a, b) => compareDates(a.ts, b.ts)
  || compareText(String(a.ts ?? ''), String(b.ts ?? ''))
  || compareText(String(a.type ?? ''), String(b.type ?? ''))
  || (a.h ?? 0) - (b.h ?? 0)
  || (a.min ?? 0) - (b.min ?? 0)
  || (a.mois ?? 0) - (b.mois ?? 0)
  || (a.jour ?? 0) - (b.jour ?? 0);
const compareReadings = (a, b) => compareDates(a.ts, b.ts)
  || compareText(String(a.ts ?? ''), String(b.ts ?? ''))
  || compareText(String(a.source ?? ''), String(b.source ?? ''))
  || (a.hebdo ?? -1) - (b.hebdo ?? -1)
  || compareText(String(a.hebdoReset ?? ''), String(b.hebdoReset ?? ''))
  || (a.cinqH ?? -1) - (b.cinqH ?? -1)
  || compareText(String(a.cinqHReset ?? ''), String(b.cinqHReset ?? ''))
  || (a.fable ?? -1) - (b.fable ?? -1)
  || compareText(String(a.fableReset ?? ''), String(b.fableReset ?? ''));
const compareShapes = (a, b) => compareDates(a.ts, b.ts)
  || compareText(String(a.ts ?? ''), String(b.ts ?? ''))
  || compareText(String(a.empreinte ?? ''), String(b.empreinte ?? ''));

// Prefix cost sums in integer picodollars (10^12): avoids IEEE-754 drift when a large prefix precedes a small window,
// so r2() lands on the exact same cents.
const COST_SCALE = 1e12;
const COST_SCALE_BIG = 1_000_000_000_000n;
function toPicodollars(x) {
  const whole = Math.trunc(x);
  const frac = Math.round((x - whole) * COST_SCALE);
  return BigInt(whole) * COST_SCALE_BIG + BigInt(frac);
}
function fromPicodollars(p) {
  return Number(p / COST_SCALE_BIG) + Number(p % COST_SCALE_BIG) / COST_SCALE;
}

/**
 * Builds a time index with prefix sums for replies so each sonar reading sums its window in O(log N) instead of
 * O(R * N) (~100 s for 2,800 readings and 35,000 replies). Falls back to full scan if an unreadable date breaks order.
 * @param {Object[]} list priced replies sorted by timestamp
 * @returns {{ list: Object[], times: number[], sorted: boolean, prefCost: BigInt[] | null,
 *   prefOutput: Float64Array | null }} time index and prefix sums
 */
export function indexByTime(list) {
  const times = list.map(a => Date.parse(a.ts));
  const sorted = times.every((t, i) => !Number.isNaN(t) && (i === 0 || t >= times[i - 1]));
  let prefCost = null;
  let prefOutput = null;
  if (sorted) {
    prefCost = new Array(list.length + 1);
    prefOutput = new Float64Array(list.length + 1);
    prefCost[0] = 0n;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      prefCost[i + 1] = prefCost[i] + (Number.isFinite(a.cout) ? toPicodollars(a.cout) : 0n);
      prefOutput[i + 1] = prefOutput[i] + (Number.isFinite(a.sortie) ? a.sortie : 0);
    }
  }
  return { list, times, sorted, prefCost, prefOutput };
}

/**
 * Finds the first index whose timestamp is >= `bound` (or > `bound` when `strict` is true).
 * @param {number[]} times sorted timestamps in ms
 * @param {number} bound threshold timestamp in ms
 * @param {boolean} strict true for strictly greater than `bound`
 * @returns {number} insertion index in `times`
 */
function rankOf(times, bound, strict) {
  let lo = 0, hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const before = strict ? times[mid] <= bound : times[mid] < bound;
    if (before) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Slices replies in `[start, end]` (`endInclusive`) or `[start, end[` in list order (bit-identical sum to `filter`).
 * @param {{ list: Object[], times: number[], sorted: boolean }} indexed output of `indexByTime`
 * @param {number} start window start in ms
 * @param {number} end window end in ms
 * @param {boolean} endInclusive whether `end` is inclusive
 * @returns {Object[]} replies within the interval
 */
export function sliceBetween({ list, times, sorted }, start, end, endInclusive) {
  if (!sorted) {
    return list.filter((_, i) => times[i] >= start && (endInclusive ? times[i] <= end : times[i] < end));
  }
  // Like filter, an unreadable bound (NaN, undefined, invalid Date...) matches nothing; binary search would treat it
  // as -Infinity. Number() coerces a valid Date or null to match filter's comparison.
  const s = Number(start), e = Number(end);
  if (Number.isNaN(s) || Number.isNaN(e)) return [];
  return list.slice(rankOf(times, s, false), rankOf(times, e, endInclusive));
}

/**
 * Sums `{ calls, cost, output }` over `[start, end]` (`endInclusive`) or `[start, end[` in O(log N) without slicing.
 * @param {{ list: Object[], times: number[], sorted: boolean, prefCost: BigInt[] | null,
 *   prefOutput: Float64Array | null }} indexed output of `indexByTime`
 * @param {number} start window start in ms
 * @param {number} end window end in ms
 * @param {boolean} [endInclusive=true] whether `end` is inclusive
 * @returns {{ calls: number, cost: number, output: number }} interval totals
 */
export function sumBetween({ list, times, sorted, prefCost, prefOutput }, start, end, endInclusive = true) {
  const s = Number(start), e = Number(end);
  if (Number.isNaN(s) || Number.isNaN(e)) return { calls: 0, cost: 0, output: 0 };
  if (!sorted) {
    let calls = 0, cost = 0n, output = 0;
    for (let i = 0; i < list.length; i++) {
      const t = times[i];
      const inEnd = endInclusive ? t <= e : t < e;
      if (t >= s && inEnd) {
        calls++;
        const a = list[i];
        if (Number.isFinite(a.cout)) cost += toPicodollars(a.cout);
        if (Number.isFinite(a.sortie)) output += a.sortie;
      }
    }
    return { calls, cost: fromPicodollars(cost), output };
  }
  const i = rankOf(times, s, false);
  const j = rankOf(times, e, endInclusive);
  if (j <= i) return { calls: 0, cost: 0, output: 0 };
  return {
    calls: j - i,
    cost: fromPicodollars(prefCost[j] - prefCost[i]),
    output: prefOutput[j] - prefOutput[i],
  };
}
/**
 * Checks whether a model belongs to the Fable family (counted by the weekly Fable limit, main reply or advisor step).
 * @param {string} model model name or ID
 * @returns {boolean} true if the model is a Fable model
 */
export const isFable = model => /^Fable(?:\s|$)|^claude-(?:\d+(?:-\d)?-)?fable\b/i.test(String(model ?? ''));

// Cache rebuild (24/11): a reply reading less than half of its thread's previous context from cache and writing at
// least minWrite (cache key): cache was lost and context rewritten at write price. A thread = a session's main
// conversation or a subagent (agent field), each with its own cache. Cause priority: compaction between the two
// replies (summary written: expected cost, not a loss); pause longer than cache TTL; model change; request shape
// change (instructions or tools, api-request-shape fingerprint changed on that thread: usually tools loaded
// mid-session); other. Cache TTL ("auto"): duration of the thread's last write, 5 min if mixed 5m/1h or before any
// write; "5m" / "1h" force it. Subagents without an agent field (log gone before 24/11): counted in total, not
// analyzed. Known limit: below ~2x the base prompt (instructions + tools, ~47k), rereading the base alone exceeds half
// so a miss is unseen.
export const READ_SHARE = 0.5;
export const CAUSES = ['compactage', 'pause', 'modele', 'outils', 'autre'];
export const THREADS = ['principal', 'sousAgent'];
const FIVE_MIN = 5 * MINUTE_MS;
const FORCED_TTL = { '5m': FIVE_MIN, '1h': HOUR_MS };
const contextOf = a => a.entree + a.ecritureCache + a.lectureCache;
const groupBy = (list, keyFn) => {
  const m = new Map();
  for (const x of list) {
    const k = keyFn(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
};
const threadKey = (session, agent) => (agent ? `${session}/${agent}` : session);
function rebuildCause({ times, shapeChanges, t0, t1, maxDuration, model, prevModel }) {
  const inInterval = list => list.some(t => t > t0 && t <= t1);
  if (inInterval(times)) return 'compactage';
  if (t1 - t0 > maxDuration) return 'pause';
  if (model !== prevModel) return 'modele';
  if (inInterval(shapeChanges)) return 'outils';
  return 'autre';
}
/**
 * Classifies cache rebuilds per local day and thread (`principal` or `sousAgent`), returning `{ nombre, jetons, cout }`
 * per cause plus `total` (all replies of that thread type on that day).
 * @param {Object[]} replies priced replies (from `computeCosts`)
 * @param {Object[]} compactions compaction records `{ ts, session, agent, ... }` (missing `agent` = main thread)
 * @param {Object} [cache=DEFAULT_CACHE] parsed cache setting from `parseCache`
 * @param {Object[]} [shapes=[]] request shape records `{ ts, session, agent, empreinte }`
 * @param {string} [timeZone='Europe/Paris'] calendar day time zone
 * @returns {Object} map of local day to thread-type rebuild counters
 */
export function computeRebuilds(replies, compactions, cache = DEFAULT_CACHE, shapes = [], timeZone = 'Europe/Paris') {
  const byDay = {};
  const emptyCounts = () => Object.fromEntries(['total', ...CAUSES].map(c => [c, { nombre: 0, jetons: 0, cout: 0 }]));
  const count = (day, type, key, a) => {
    const row = ((byDay[day] ??= {})[type] ??= emptyCounts())[key];
    row.nombre++;
    row.jetons += a.ecritureCache;
    row.cout += a.coutEcriture;
  };
  const compacts = groupBy(compactions, c => threadKey(c.session, c.agent));
  // Shape changes per thread: each line whose fingerprint differs from the previous one on the same thread
  const changes = new Map();
  for (const [k, list] of groupBy(shapes, f => threadKey(f.session, f.agent))) {
    const ordered = [...list].sort(compareShapes);
    changes.set(
      k,
      ordered.filter((f, i) => i > 0 && f.empreinte !== ordered[i - 1].empreinte).map(f => Date.parse(f.ts)),
    );
  }
  const ordered = [...replies].sort(compareCalls);
  for (const a of ordered) count(parisDay(a.ts, timeZone), a.sousAgent ? 'sousAgent' : 'principal', 'total', a);
  const analyzable = ordered.filter(a => !a.sousAgent || a.agent);
  const threads = groupBy(analyzable, a => threadKey(a.session, a.sousAgent ? a.agent : null));
  for (const [key, list] of threads) {
    const isSub = Boolean(list[0].sousAgent);
    const type = isSub ? 'sousAgent' : 'principal';
    const { ttl, minWrite } = isSub ? cache.subagents : cache.main;
    // Advisor step: same timestamp as its reply; only the largest-context entry tracks the thread
    const byTime = new Map();
    for (const a of list) {
      const tsKey = Number.isFinite(Date.parse(a.ts)) ? Date.parse(a.ts) : a.ts;
      const prev = byTime.get(tsKey);
      if (!prev || contextOf(a) > contextOf(prev)) byTime.set(tsKey, a);
    }
    const thread = [...byTime.values()].sort(compareCalls);
    const times = (compacts.get(key) ?? []).map(c => Date.parse(c.ts));
    const shapeChanges = changes.get(key) ?? [];
    let duration = FIVE_MIN; // duration of the thread's last write (ttl "auto")
    thread.forEach((a, i) => {
      const prev = thread[i - 1];
      if (prev && a.ecritureCache >= minWrite && a.lectureCache < READ_SHARE * contextOf(prev)) {
        const t0 = Date.parse(prev.ts), t1 = Date.parse(a.ts);
        const cause = rebuildCause({
          times, shapeChanges, t0, t1, maxDuration: FORCED_TTL[ttl] ?? duration,
          model: a.modele, prevModel: prev.modele,
        });
        count(parisDay(a.ts, timeZone), type, cause, a);
      }
      if (a.ecriture5m > 0) duration = FIVE_MIN;
      else if (a.ecriture1h > 0) duration = HOUR_MS;
    });
  }
  return byDay;
}

/**
 * Aggregates replies, limits, compactions, request shapes, and quota readings into `donnees.json` fields (from `total`
 * onward) plus `sansTarif` (models counted at $0).
 * @param {Object} params aggregation inputs and settings
 * @param {Iterable<Object>} params.calls reply values from the archive Map
 * @param {Iterable<Object>} params.limits rate-limit banners from the archive Map
 * @param {Iterable<Object>} [params.compactions=[]] compaction records from the archive Map
 * @param {Iterable<Object>} [params.shapes=[]] request shape records from the archive Map
 * @param {Object[]} params.readings quota readings from all sources, in `readings.json` shape
 * @param {Object} params.prices API price map from `loadPrices`
 * @param {Object} params.tiers long-context tier map from `loadPrices`
 * @param {Object} params.cycle weekly reset cycle from `parseCycle`
 * @param {Object} params.resets legacy whole-week resets from config
 * @param {Object[]} params.exactResets exact timestamp resets from config
 * @param {Object} [params.cache] parsed cache setting from `parseCache` (defaults when omitted)
 * @param {(key: string) => string} [params.projectName] retroactive project renamer (#69), identity by default
 * @param {string} [params.timeZone='Europe/Paris'] calendar day time zone
 * @param {Object[]} [params.promotions=[]] parsed promotions from `parsePromotions`
 * @param {Object[]} [params.fableCredits=[]] parsed Fable credit windows from `parseFableCredits`
 * @returns {Object} aggregated dataset for `donnees.json` plus `sansTarif`
 */
export function aggregate({
  calls, limits, compactions = [], shapes = [], readings, prices, tiers, cycle, resets, exactResets, cache,
  projectName = x => x, timeZone = 'Europe/Paris', promotions = [], fableCredits = [],
}) {
  const { weekStart, startInstant } = createCycle(cycle);
  // A "hebdo" reset splits only the all-models week; "fable" splits 5h and weekly Fable windows without touching the
  // all-models week; "all" splits all three. A reset at the exact window opening splits nothing.
  const weeklyResets = exactResets.filter(p => resetSplitsWeekly(p.type));
  const weeklyTimes = weeklyResets.map(p => p.when);
  const fableTimes = exactResets.filter(p => resetSplitsFable(p.type)).map(p => p.when);
  const cutsIn = (times, windowStart, duration) =>
    times.filter(q => q > windowStart && q < windowStart + duration);
  // Segment start at instant t: last applicable reset in ]windowStart, t], else windowStart
  const segmentStart = (type, t, windowStart, duration) => {
    if (type === 'hebdo') {
      return Math.max(windowStart, ...cutsIn(weeklyTimes, windowStart, duration).filter(q => q <= t));
    }
    const timeCap = Math.min(t, windowStart + duration);
    return Math.max(windowStart, ...fableTimes.filter(q => q > windowStart && q <= timeCap));
  };

  // Cowork calls always keep "Cowork"; others pass through projectName at aggregation (#69), on cleProjet (recent
  // archive) or projet (pre-#69 archive), without mutating the on-disk archive.
  const isCowork = a => a.cleProjet === null || (a.cleProjet === undefined && a.projet === 'Cowork');
  const projectOf = a => (isCowork(a) ? 'Cowork' : projectName(a.cleProjet ?? a.projet));
  const replies = [...calls]
    .map(a => ({ ...a, projet: projectOf(a), ...computeCosts(a, { prices, tiers }) }))
    .sort(compareCalls);
  const sansTarif = [...new Set(replies.filter(a => !prices[a.modele]).map(a => a.modele))];

  // Weighted cost (lib/promotions.mjs), written alongside actual cost. Without promotions it equals actual cost:
  // the field is omitted so donnees.json stays unchanged.
  const weight = a => a.cout / multiplierAt(promotions, Date.parse(a.ts), isFable(a.modele));

  // Fable reply billed via usage credits (#135): does not move any plan counter. Stays in all displayed costs and is
  // excluded only from cap computations (counted, below).
  const onCredits = a => {
    const t = Date.parse(a.ts);
    return fableCredits.some(p => t >= p.debut && t < (p.fin ?? Infinity)) && isFable(a.modele);
  };

  const total = empty();
  const parSemaine = {}, parJour = {}, parModele = {}, bySession = {};
  // Per calendar day (configured time zone): the page sums over the selected period
  const jourProjet = {}, jourModeleTotal = {}, jourTailles = {};
  // One row per day, plan week, and model: the reset day belongs to two weeks (#152)
  const details = new Map(), hours = new Map();
  const rowOf = (rows, identity, blank) => {
    const key = JSON.stringify(Object.values(identity));
    if (!rows.has(key)) rows.set(key, { ...identity, ...blank() });
    return rows.get(key);
  };
  for (const a of replies) {
    const day = parisDay(a.ts, timeZone);
    const context = a.entree + a.ecritureCache + a.lectureCache;
    addCall(total, a);
    const start = weekStart(a.ts), model = a.modele;
    const week = (parSemaine[start] ??= { ...empty(), modeles: {}, jetonsModeles: {} });
    addCall(week, a);
    if (onCredits(a)) {
      week.coutCredits = (week.coutCredits ?? 0) + a.cout;
      week.sortieCredits = (week.sortieCredits ?? 0) + a.sortie;
    } else if (promotions.length) week.coutPondere = (week.coutPondere ?? 0) + weight(a);
    week.modeles[a.modele] = (week.modeles[a.modele] || 0) + a.cout;
    week.jetonsModeles[a.modele] = (week.jetonsModeles[a.modele] || 0) + totalTokens(a);
    addCall(parJour[day] ??= empty(), a);
    const folder = ((jourProjet[day] ??= {})[a.projet] ??= { ...empty(), appelsSansTarif: 0 });
    addCall(folder, a);
    if (!prices[a.modele]) folder.appelsSansTarif++; // counted at $0: the page needs to report it
    addCall((jourModeleTotal[day] ??= {})[a.modele] ??= empty(), a);
    addCall(parModele[a.modele] ??= empty(), a);
    (jourTailles[day] ??= [0, 0, 0, 0, 0])[bucketOf(context)]++;
    const detail = rowOf(
      details, { jour: day, semaine: start, modele: model }, () => ({ ...empty(), tailles: [0, 0, 0, 0, 0] }),
    );
    addCall(detail, a);
    detail.tailles[bucketOf(context)]++;
    addCall(rowOf(hours, { jour: day, heure: parisHour(a.ts, timeZone), modele: model }, empty), a);
    const s = (bySession[a.session] ??=
      { ...empty(), projet: a.projet, debut: a.ts, fin: a.ts, ctxMax: 0, sousAgents: 0, modeles: {} });
    addCall(s, a);
    if (compareDates(a.ts, s.debut) < 0) s.debut = a.ts;
    if (compareDates(a.ts, s.fin) > 0) s.fin = a.ts;
    // A subagent's context says nothing about the main session's context
    if (!a.sousAgent && context > s.ctxMax) s.ctxMax = context;
    if (a.sousAgent) s.sousAgents += totalTokens(a);
    s.modeles[a.modele] = (s.modeles[a.modele] || 0) + 1;
  }

  const counted = fableCredits.length ? replies.filter(a => !onCredits(a)) : replies;
  const indexed = indexByTime(counted);
  const indexedFable = indexByTime(counted.filter(a => isFable(a.modele)));
  const weighted = promotions.length ? counted.map(a => ({ ...a, cout: weight(a) })) : [];
  const weightedIndex = new Map([
    [indexed, indexByTime(weighted)], [indexedFable, indexByTime(weighted.filter(a => isFable(a.modele)))],
  ]);
  const weightedField = (index, start, end, endInclusive) => (promotions.length
    ? { coutPondere: r2(sumBetween(weightedIndex.get(index), start, end, endInclusive).cost) } : {});

  // Observed cap: cost spent from segment opening until the limit message. Opening = announced reset minus window
  // duration (5h, or 7d for all-models weekly and Fable weekly). A Fable weekly window can follow its own cycle
  // (different from weeklyReset): prefer the <synthetic> banner date, else a reading's fableReset covering the hit,
  // before falling back to the weekly cycle.
  const readingFableEnds = [...new Set(
    readings.map(r => Date.parse(r.fableReset)).filter(Number.isFinite),
  )].sort((a, b) => a - b);
  const fableLimitReset = (l, hitAt) => {
    if (l.mois && l.jour) {
      const exact = parisDateTimeToUtc(hitAt, l.mois, l.jour, l.h, l.min, timeZone);
      if (exact !== null) return exact;
    }
    const fromReading = readingFableEnds.find(end => hitAt >= end - WEEK_MS && hitAt <= end);
    if (fromReading !== undefined) return fromReading;
    return startInstant(weekStart(hitAt + WEEK_MS));
  };
  const seen = new Set();
  const plafonds = [...limits].sort(compareLimits).map(l => {
    const hitAt = Date.parse(l.ts);
    const isWeeklyWindow = l.type === 'hebdo' || l.type === 'fable';
    const duration = isWeeklyWindow ? WEEK_MS : 5 * HOUR_MS;
    let reset = null;
    if (l.type === 'hebdo') reset = startInstant(weekStart(hitAt + WEEK_MS));
    else if (l.type === 'fable') reset = fableLimitReset(l, hitAt);
    else reset = parisToUtc(hitAt, l.h, l.min, timeZone);
    if (reset === null) return null;
    const start = reset - duration;
    const segStart = segmentStart(l.type, hitAt, start, duration);
    // Same segment already counted: repeated banner. A second banner after an exact reset still counts.
    if (seen.has(l.type + segStart)) return null;
    seen.add(l.type + segStart);
    const index = l.type === 'fable' ? indexedFable : indexed;
    const { calls: callCount, cost, output } = sumBetween(index, segStart, hitAt, true);
    return {
      type: l.type, atteinte: l.ts, debutFenetre: iso(start), debutSegment: iso(segStart), reset: iso(reset),
      cout: r2(cost), ...weightedField(index, segStart, hitAt, true), appels: callCount, jetonsSortie: output,
    };
  }).filter(Boolean);

  // Reading of the % displayed by the app: projected cap = cost since segment start / %
  const usable = readings
    .filter(r => r.hebdo >= MIN_PCT || r.cinqH >= MIN_PCT || r.fable >= MIN_PCT)
    .sort(compareReadings);
  const projections = usable.flatMap(r => {
    const t = Date.parse(r.ts), out = [];
    const windows = [
      ['hebdo', r.hebdo, r.hebdoReset, WEEK_MS, indexed],
      ['5h', r.cinqH, r.cinqHReset, 5 * HOUR_MS, indexed],
      ['fable', r.fable, r.fableReset, WEEK_MS, indexedFable],
    ];
    for (const [type, pct, reset, duration, index] of windows) {
      if (!(pct >= MIN_PCT) || !Number.isFinite(Date.parse(reset))) continue; // too low or unreadable reset
      const start = Date.parse(reset) - duration;
      const segStart = segmentStart(type, t, start, duration);
      const { cost, output } = sumBetween(index, segStart, t, true);
      out.push({
        type, releve: r.ts, pct, debutFenetre: iso(start), debutSegment: iso(segStart), coutAuReleve: r2(cost),
        ...weightedField(index, segStart, t, true),
        plafondProjete: r2(cost / (pct / 100)), sortieProjetee: Math.round(output / (pct / 100)),
      });
    }
    return out;
  });
  // Latest official weekly %, even below MIN_PCT: too low to project a cap, but still anchors the current week's
  // gauge so it does not estimate from zero all through the start of the week.
  const readable = r => Number.isFinite(r.hebdo) && Number.isFinite(Date.parse(r.hebdoReset));
  const compteurHebdo = readings.filter(readable).sort(compareReadings).slice(-1).map(r => {
    const t = Date.parse(r.ts), start = Date.parse(r.hebdoReset) - WEEK_MS;
    const segStart = segmentStart('hebdo', t, start, WEEK_MS);
    return {
      releve: r.ts, pct: r.hebdo, debutSegment: iso(segStart),
      coutAuReleve: r2(sumBetween(indexed, segStart, t, true).cost), ...weightedField(indexed, segStart, t, true),
    };
  })[0] ?? null;

  // jour / jourFin: calendar days of the first and last reply (used by the page's period filter)
  const sessions = Object.entries(bySession)
    .sort(([idA, a], [idB, b]) => compareDates(a.debut, b.debut) || compareText(idA, idB))
    .map(([id, s]) => ({
      id: id.slice(0, 8), jour: parisDay(s.debut, timeZone), jourFin: parisDay(s.fin, timeZone), ...s,
    }));
  // All-models weeks split by a "hebdo" or "all" reset: cost and output tokens per segment
  const splitWeeks = [
    ...new Set(weeklyResets.filter(p => p.when > startInstant(p.week)).map(p => p.week)),
  ];
  const segmentsHebdo = splitWeeks.sort().flatMap(week => {
    const windowStart = startInstant(week);
    const cuts = cutsIn(weeklyTimes, windowStart, WEEK_MS).sort((a, b) => a - b);
    const bounds = [windowStart, ...cuts, windowStart + WEEK_MS];
    return bounds.slice(0, -1).map((start, i) => {
      const end = bounds[i + 1];
      const { cost, output } = sumBetween(indexed, start, end, false);
      return {
        semaine: week, debut: iso(start), fin: iso(end), cout: r2(cost),
        ...weightedField(indexed, start, end, false), sortie: output,
      };
    });
  });
  // Observed weekly Fable windows (readings >= 10% or Fable limit hit), split by "fable" or "all" resets
  const fableStarts = [...new Set([
    ...plafonds.filter(p => p.type === 'fable').map(p => p.debutFenetre),
    ...projections.filter(p => p.type === 'fable').map(p => p.debutFenetre),
  ])].sort(compareDates);
  const segmentsFable = fableStarts.flatMap(startIso => {
    const windowStart = Date.parse(startIso);
    const cuts = cutsIn(fableTimes, windowStart, WEEK_MS).sort((a, b) => a - b);
    const bounds = [windowStart, ...cuts, windowStart + WEEK_MS];
    return bounds.slice(0, -1).map((start, i) => {
      const end = bounds[i + 1];
      const { cost, output } = sumBetween(indexedFable, start, end, false);
      return {
        debutFenetre: startIso, debut: iso(start), fin: iso(end), cout: r2(cost),
        ...weightedField(indexedFable, start, end, false), sortie: output,
      };
    });
  });
  // checks.mjs reads precis (ISO instants); export.mjs rebuilds the resets table from config
  const resetsDeclares = {
    semaines: resets,
    precis: exactResets.map(p => ({ quand: iso(p.when), type: p.type, note: p.note, semaine: p.week })),
  };

  return {
    sansTarif, total, plafonds, projections, compteurHebdo, segmentsHebdo, segmentsFable, resetsDeclares, promotions,
    // Key omitted when absent so donnees.json stays identical
    ...(fableCredits.length ? { creditsFable: fableCredits } : {}),
    parSemaine, parJour, jourProjet, jourModeleTotal, jourTailles, parModele, sessions,
    details: [...details.values()], heures: [...hours.values()],
    jourReconstructions: computeRebuilds(replies, [...compactions], cache, [...shapes], timeZone),
  };
}
