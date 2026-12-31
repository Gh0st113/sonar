// Plan weekly cap in dollars: off-PC usage, slopes between readings, weekly comparison rows.
// Rows carry only codes and numbers: the page turns them into sentences (page/labels.js).
// Pure: no disk access; `now` passed as parameter.
import { planOf } from './checks.mjs';
import { actualCap, windowPromo } from './promotions.mjs';
import { HOUR_MS, WEEK_MS, iso, parisDay, utcDay, noon } from './time.mjs';

const r2 = n => Math.round(n * 100) / 100;
const r1 = n => Math.round(n * 10) / 10;
const compareDates = (a, b) => {
  const ta = Date.parse(a), tb = Date.parse(b);
  if (Number.isNaN(ta) && Number.isNaN(tb)) return 0;
  if (Number.isNaN(ta)) return 1;
  if (Number.isNaN(tb)) return -1;
  return ta - tb;
};
const utcDate = s => (/T\d\d:\d\d$/.test(s) ? `${s}:00Z` : s);
const isoUtcMinute = s => (Number.isFinite(Date.parse(s)) ? iso(Date.parse(s)).slice(0, 16) : s.slice(0, 16));

/**
 * Off-PC usage (remote Cowork, claude.ai, phone) detection thresholds, applied between two consecutive weekly readings
 * of the same segment and from segment start (0%, $0) to the first reading: more than an hour apart, and at least 1
 * percentage point rise for less than $0.50 per point in the logs. Those points are subtracted from later readings
 * (`localPct`) and a slope never bridges across them; 1-minute jumps (% rounding) stay below the duration threshold.
 * Segment start is a declared exact reset or app-announced reset minus 7d (`lib/aggregates.mjs`); an undeclared reset
 * keeping the same announced reset is flagged by the "probable reset" check when `%` drops. Removed points = rise
 * minus locally paid share (local cost / reference point price). Because `%` is floored to an integer, a 1-point
 * threshold catches 1-point zero-cost rises and each period adds +/-1 point of uncertainty (see `rangeOf`). Silence
 * (> 1 h without a reading while > $5 was spent locally) marks a slope as `silence`. Amounts apply outside promotions
 * and are compared against weighted cost (`lib/promotions.mjs`).
 */
export const OFF_PC = { duration: HOUR_MS, points: 1, dollarsPerPoint: 0.5, pointPrice: 2.44, silenceDollars: 5 };
/**
 * Maximum uncertainty width relative to central cap; beyond 25%, no cap is shown, only the range (`fourchetteMin` /
 * `fourchetteMax`, `fourchetteIncertaine`), e.g. a week where most `%` was used off this PC.
 */
const MAX_WIDTH = 0.25;
/** Minimum `%` gap for a slope; below this, `%` rounding weighs too heavily. */
const MIN_GAP = 8;
/** Minimum local `%` required to divide cost by `%` without excessive noise. */
const MIN_LOCAL = 10;
/** Number of most recent slopes kept when estimating the price of one plan point. */
const PRICE_SLOPES = 40;
/** Maximum percentage for an estimated gauge; only a limit message or a 100% reading reports "cap reached". */
const MAX_ESTIMATED_PCT = 99.9;
/** Default fields of a `plafondsHebdo` row so every row shares the same columns (unused fields stay null). */
const EMPTY_WEEKLY = {
  etat: null, pct: null, enCours: false, projete100: false,
  fourchetteMin: null, fourchetteMax: null, fourchetteIncertaine: false,
  resetNote: null, coupeePremier: null, coupeeDepuis: null, indicatifDe: null, indicatifA: null,
  forfait: null, promo: null, multiplicateur: null, plafondBase: null,
  borneBasse: null, borneBasseSortie: null,
  depuisReset: null, consommeDepuis: null, sortieDepuis: null, pctDepuis: null, horsDepuis: null, plafondDepuis: null,
  plafondDepuisSortie: null, parties: [],
};
/**
 * Returns promotion-weighted cost; without a declared promotion the field is absent and equals actual cost.
 * @param {Object} obj row or reading that may carry `coutPondere`
 * @param {number} cost actual cost fallback
 * @returns {number} weighted cost
 */
const weightOf = (obj, cost) => obj.coutPondere ?? cost;

/**
 * Computes the cap range when local share lies within `local +/- n` points; below `MIN_LOCAL`, upper bound is null.
 * @param {number} cost weighted cost in USD
 * @param {number} local estimated local percentage points
 * @param {number} n uncertainty margin in points (number of off-PC periods)
 * @returns {{ min: number, max: number | null }} lower and upper cap bounds
 */
const rangeOf = (cost, local, n) => ({
  min: r2(cost * 100 / (local + n)),
  max: local - n >= MIN_LOCAL ? r2(cost * 100 / (local - n)) : null,
});

/**
 * Computes the cost-weighted median of point prices (> 0), or null if no slopes exist. Best L1 predictor of `%` rises:
 * off-PC usage can only lower apparent point price, and mostly off-PC slopes carry almost no local cost weight.
 * @param {Array<{ cost: number, point: number }>} prices slope cost and per-point price entries
 * @returns {number | null} weighted median dollars per point, or null
 */
function weightedMedian(prices) {
  const sorted = [...prices].sort((a, b) => a.point - b.point);
  const half = sorted.reduce((sum, p) => sum + p.cost, 0) / 2;
  let acc = 0;
  for (const p of sorted) {
    acc += p.cost;
    if (acc >= half) return p.point;
  }
  return null;
}

/**
 * Computes the lower bound of the cap ("at least $X") when the week has no cap. Because the counter restarts at 0% on
 * each segment, the cap is at least the costliest segment (compared in weighted cost, converted to actual dollars of
 * the chosen segment), never their sum; tokens come from the same segment.
 * @param {Array<{ start: number, end: number, cost: number, weighted: number, output: number }>} segments all segments
 *   in the window, excluding Fable credits
 * @param {{ start: number, end: number, cost: number, weighted: number, output: number }} chosen selected segment
 * @param {Object[]} promotions declared promotions
 * @param {boolean} [fable=false] whether this is a Fable window
 * @returns {{ borneBasse: number, borneBasseSortie: number }} lower-bound dollars and output tokens
 */
function lowerBound(segments, chosen, promotions, fable = false) {
  let proof = chosen;
  for (const segment of segments) if (segment.weighted > proof.weighted) proof = segment;
  if (proof === chosen) return { borneBasse: r2(chosen.cost), borneBasseSortie: chosen.output };
  const bound = actualCap(proof.weighted, chosen, windowPromo(promotions, chosen.start, chosen.end, fable));
  return { borneBasse: bound, borneBasseSortie: Math.round(proof.output * bound / proof.cost) };
}

/**
 * Drops segments starting after `now` (e.g. a future reset entered early or by typo) and extends the last started
 * segment to the end of the window.
 * @param {Object[]} segments ordered segments of one week or Fable window
 * @param {number} now reference timestamp in ms
 * @returns {Object[]} active segments up to `now`
 */
function startedSegments(segments, now) {
  const started = segments.filter(s => Date.parse(s.debut) <= now);
  return started.map((s, i) => (i < started.length - 1 ? s : { ...s, fin: segments.at(-1).fin }));
}

/**
 * Determines the state code of a week (full list: `WEEKLY_STATES` in `checks.mjs`).
 * @param {{ reached: Object | undefined, full: boolean, contradicted: boolean, inProgress: boolean,
 *   proj: Object | undefined, cap: number | null }} state segment measurements and flags
 * @returns {string} weekly state code
 */
function weeklyState({ reached, full, contradicted, inProgress, proj, cap }) {
  if (reached) return 'atteint';
  if (full) return 'plein';
  if (contradicted) return 'depasse';
  if (!proj) return inProgress ? 'enCours' : 'pasAtteint';
  if (inProgress) return cap != null ? 'projete' : 'enCours';
  // Finished week without a limit banner or 100% reading: the cap remains a projection
  return 'pasAtteint';
}

/**
 * Analyzes weekly cap readings and computes slopes and a per-week comparison row builder. With promotions
 * (`data.promotions`), calculations use weighted cost while displayed amounts are actual dollars.
 * @param {Object} data contents of `donnees.json` (read-only)
 * @param {Object} options analysis settings
 * @param {Object} options.resets legacy whole-week declared resets
 * @param {Object[]} options.plans parsed plans (`{ date, week, plan, changed }`)
 * @param {(day: string) => number} options.startInstant reset timestamp helper from `week.mjs`
 * @param {number} options.now reference timestamp in ms
 * @returns {{ weekCap: (start: string, weekTotal: Object) => Object, slopes: Object[] }} row builder and slope rows
 */
export function analyzeWeekly(data, { resets, plans, startInstant, now }) {
  // Copies: weekly readings receive localPct, afterGap, and afterSilence
  const projections = data.projections.map(p => ({ ...p, weighted: weightOf(p, p.coutAuReleve) }));
  const promotions = data.promotions ?? [];
  // Share of the week paid with Fable credits (#135): included in spent, excluded from cap. Columns omitted without
  // the fableCredits key.
  const creditColumns = total => data.creditsFable?.length
    ? { coutCredits: r2(total.coutCredits ?? 0), sortieCredits: total.sortieCredits ?? 0 } : {};
  const weekly = projections.filter(p => p.type === 'hebdo');

  // Weekly readings by segment (window start, or exact reset in the week): a slope never bridges two segments
  const bySegment = {};
  for (const p of weekly) (bySegment[p.debutSegment] ??= []).push(p);
  const offLogs = [];
  for (const readings of Object.values(bySegment)) {
    readings.sort((a, b) => compareDates(a.releve, b.releve));
    let removed = 0;
    for (const [i, after] of readings.entries()) {
      // First reading: compared against segment start (last reset, at 0% and $0: coutAuReleve starts from there).
      // Its afterGap / afterSilence flags are unused: a slope always starts from the first reading.
      const before = readings[i - 1] ?? { pct: 0, weighted: 0, releve: after.debutSegment };
      const rise = after.pct - before.pct;
      const localCost = after.weighted - before.weighted;
      const long = Date.parse(after.releve) - Date.parse(before.releve) > OFF_PC.duration;
      if (long && rise >= OFF_PC.points && localCost < rise * OFF_PC.dollarsPerPoint) {
        const points = r1(rise - localCost / OFF_PC.pointPrice);
        removed += points;
        after.afterGap = true;
        offLogs.push({ week: after.debutSegment, start: before.releve, end: after.releve, points });
      } else if (long && localCost > OFF_PC.silenceDollars) {
        after.afterSilence = true;
      }
      after.localPct = Math.max(0, after.pct - removed);
    }
  }
  // Off-PC periods of the segment starting at segmentStart that began before timestamp ts
  const offPeriodsBefore = (segmentStart, ts) =>
    offLogs.filter(h => h.week === segmentStart && Date.parse(h.start) < Date.parse(ts));
  const offBefore = (segmentStart, ts) => offPeriodsBefore(segmentStart, ts).reduce((s, h) => s + h.points, 0);

  // Week split by exact resets: one segment per reset, each with its cost (segmentsHebdo) and readings.
  // The row follows the chosen segment: highest local % (on tie, most recent).
  const segmentsOf = start => {
    const segments = startedSegments(data.segmentsHebdo.filter(s => s.semaine === start), now);
    return segments.length > 1 ? segments : [];
  };
  // What measures a segment: the reached limit (banner), else its latest weekly reading
  const segmentState = segmentStart => ({
    reached: data.plafonds.find(p => p.type === 'hebdo' && p.debutSegment === segmentStart),
    proj: (bySegment[segmentStart] ?? []).at(-1),
  });
  // Points taken off this PC, and local % (100 if limit reached, else latest reading %, minus those points).
  // Rounded to tenths: segment selection and displayed row must see the exact same values.
  const localShare = ({ reached, proj }) => {
    let rawOff = 0;
    let totalPct = 0;
    if (reached) {
      rawOff = offBefore(reached.debutSegment, reached.atteinte);
      totalPct = 100;
    } else if (proj) {
      rawOff = proj.pct - proj.localPct;
      totalPct = proj.pct ?? 0;
    }
    const off = r1(rawOff);
    return { off, local: Math.max(0, totalPct - off) };
  };
  // Local % of a segment; null without limit or reading
  const localOf = state => (state.reached || state.proj ? localShare(state).local : null);
  // End measurement of a segment: reached limit, else latest reading; neither: 0
  const measureOf = ({ reached, proj }) => {
    if (reached) {
      return { pct: 100, cost: reached.cout, weighted: weightOf(reached, reached.cout), instant: reached.atteinte };
    }
    if (proj) {
      return { pct: Math.min(100, proj.pct), cost: proj.coutAuReleve, weighted: proj.weighted, instant: proj.releve };
    }
    return { pct: 0, cost: 0, weighted: 0, instant: null };
  };
  // Split week: first reset that actually splits (start of 2nd segment: 1st starts at week start) and start of chosen
  // segment, in UTC ISO to the minute
  const splitOf = (start, segmentStart) => ({
    coupeePremier: (segmentsOf(start)[1]?.debut ?? segmentStart).slice(0, 16),
    coupeeDepuis: segmentStart.slice(0, 16),
  });

  // One weekly comparison row, for the chosen segment (segment: bounds and costs; weekTotal: whole-week aggregate)
  const weeklyRow = (start, segment, { reached, proj }, weekTotal, inProgress) => {
    const { segmentStart } = segment;
    // 100% reading without a limit banner (sonar, or manual reading when the limit happened off this PC)
    const full = !reached && proj?.pct >= 100;
    // Off-PC share is removed before scaling local cost to 100%
    const { off, local } = localShare({ reached, proj });
    const scale = local >= MIN_LOCAL ? 100 / local : null;
    const measure = measureOf({ reached, proj });
    const offCount = measure.instant ? offPeriodsBefore(segmentStart, measure.instant).length : 0;
    const bounds = offCount && local >= MIN_LOCAL ? rangeOf(measure.weighted, local, offCount) : null;
    const baseCap = scale != null ? r2(measure.weighted * scale) : null;
    const tooWide = bounds != null && baseCap != null
      && (bounds.max == null || bounds.max - bounds.min > MAX_WIDTH * baseCap);
    // Limit reached: anything after (promotion start, spending) no longer changes the measured cap
    const frozen = !!reached || full;
    const promo = windowPromo(promotions, Date.parse(segmentStart), frozen ? Date.parse(measure.instant) : segment.end);
    const toActual = base => (promo.promo && base != null ? actualCap(base, frozen ? measure : segment, promo) : base);
    const centralCap = toActual(baseCap);
    const cap = tooWide ? null : centralCap;
    // "Off PC" column: points spotted period by period, to tenths like the page's "incl. N pts" note (integer
    // rounding would show "~0 pts" for 0.4 pt). Off-PC usage concurrent with Claude Code stays invisible: it blends
    // into the slope's point price.
    const offEstimate = off > 0 ? off : null;
    // Contradicted projection: segment spent more than the projected 100% without hitting it -> no cap, only
    // "at least spent". Checked against centralCap even if hidden: an overshoot is still an overshoot.
    const contradicted = !frozen && baseCap != null && segment.weighted > baseCap;
    // Output tokens scaled to 100%, with the same refusals as the cap
    const outputAt100 = () => {
      if (contradicted || tooWide || scale == null) return null;
      // During a promotion, tokens follow actual dollars (same model mix assumed up to 100%)
      const factor = promo.promo && measure.cost > 0 ? centralCap / measure.cost : scale;
      if (reached) return Math.round(reached.jetonsSortie * factor);
      return Math.round(proj.sortieProjetee * proj.pct / 100 * factor);
    };
    return {
      semaine: start,
      ...EMPTY_WEEKLY,
      forfait: planOf(plans, start) || null,
      etat: weeklyState({ reached, full, contradicted, inProgress, proj, cap }),
      pct: reached || full || !proj ? null : proj.pct,
      enCours: inProgress,
      projete100: !!proj && cap != null,
      // Range only when off-PC points exist: the page shows it inside the "incl. N pts" note
      ...(bounds && offEstimate != null
        ? {
          fourchetteMin: toActual(bounds.min), fourchetteMax: toActual(bounds.max), fourchetteIncertaine: tooWide,
        } : {}),
      pctFin: offEstimate == null ? null : measure.pct,
      horsEstime: offEstimate,
      plafond: contradicted ? null : cap,
      promo: promo.promo,
      multiplicateur: promo.multiplicateur,
      plafondBase: promo.promo && cap != null && !contradicted ? baseCap : null,
      sortie: outputAt100(),
      consomme: r2(weekTotal.cout),
      consommeSortie: weekTotal.sortie, // weekly output tokens, for the page's "tokens" view
      ...creditColumns(weekTotal),
    };
  };

  // Plan-change week: indicatifDe -> indicatifA (previous week's plan, 'inconnu' if none).
  // Neither compared to other weeks nor plausibility-checked on cap (checks.mjs and the page handle this).
  const changedWeeks = new Set(plans.filter(p => p.changed).map(p => p.week));
  const indicative = (start, row) => {
    if (!changedWeeks.has(start)) return row;
    const before = planOf(plans, utcDay(noon(start) - WEEK_MS)) || 'inconnu';
    return { ...row, indicatifDe: before, indicatifA: planOf(plans, start) };
  };

  // One part of a week split by resets: the same row, for this counter alone. It has its own spent, cap, and state,
  // and ends at the next reset even if the week continues.
  const weeklyPart = (start, segments, segment) => {
    const state = segmentState(segment.segmentStart);
    const total = { cout: segment.cost, sortie: segment.output };
    const part = weeklyRow(start, segment, state, total, segment.end > now);
    if (part.plafond == null) Object.assign(part, lowerBound(segments, segment, promotions));
    return indicative(start, { ...part, debutPartie: segment.segmentStart.slice(0, 16) });
  };

  // Price of one point in weighted cost (outside promotion): recent slopes of the same plan. If none: chosen
  // segment's cap / 100 when measured; $0 when everything was spent off this PC, which says nothing about price.
  // Week with a timeless declared reset: a slope may span across it, so skip it.
  const pointPrice = row => {
    // "Pro" and "pro": same plan, matching parsePlans
    const planName = week => planOf(plans, week).toLowerCase();
    const plan = planName(row.semaine);
    const comparable = slopePrices.filter(p => (
      !changedWeeks.has(p.week) && !resets[p.week] && planName(p.week) === plan
    ));
    const cap = row.plafondBase ?? row.plafond;
    return weightedMedian(comparable.slice(-PRICE_SLOPES)) ?? (cap > 0 ? cap / 100 : null);
  };

  // Current week: where the counter stands, restarted from 0 at the last declared reset or week start. The % starts
  // from this segment's latest reading (0% if none) and advances with local cost since. That reading already includes
  // off-PC usage (spotted or not) and any promotion (declared or not). Dividing cost by an estimated cap would shift
  // the whole gauge if that cap is wrong or stale. plafondDepuis: already spent + remaining points at window-end rate.
  // Without a point price, or when the week mixes two plans: only the read %, which does not advance, and no cap.
  const currentCounter = (row, last) => {
    if (!row.enCours) return {};
    const state = segmentState(last.segmentStart), measure = measureOf(state), { off, local } = localShare(state);
    const full = measure.pct >= 100;
    // Point price measured from counter start: tracks even an undeclared promotion. Too early, or too many off-PC
    // points to trust it: fall back to slopes.
    const measurable = local >= MIN_LOCAL && local >= 2 * off && measure.weighted > 0;
    let point = null;
    if (!changedWeeks.has(row.semaine)) point = measurable ? measure.weighted / local : pointPrice(row);
    // Below 10%, the latest reading is not in projections: only here
    const low = data.compteurHebdo;
    const followLow = !full && low?.debutSegment === last.segmentStart
      && (measure.instant === null || Date.parse(low.releve) > Date.parse(measure.instant));
    const reading = followLow ? { pct: low.pct, weighted: weightOf(low, low.coutAuReleve) } : measure;
    const offSince = off > 0 && !followLow ? off : null;
    if (!full && point == null) {
      return followLow || measure.instant ? { pctDepuis: r1(reading.pct), horsDepuis: offSince } : {};
    }
    const costSince = Math.max(0, last.weighted - reading.weighted);
    const estimated = full ? 100 : Math.min(MAX_ESTIMATED_PCT, reading.pct + costSince / point);
    const remaining = full ? 0 : (100 - estimated) * point;
    const promo = windowPromo(promotions, last.start, last.end);
    const capSince = actualCap(last.weighted + remaining, last, promo);
    return {
      pctDepuis: r1(estimated), horsDepuis: offSince, plafondDepuis: capSince,
      // Same model mix assumed up to 100%
      plafondDepuisSortie: last.cost > 0 ? Math.round(last.output * capSince / last.cost) : null,
    };
  };

  // Weekly comparison, one row per week: cap reached, projected from a reading, or lower bound only
  const weekCap = (start, weekTotal) => {
    // Whole-week declared reset (legacy form): counter restarts at 0 without moving the end, cost / % makes no sense
    // -> no cap and no lower bound (without the reset time, spending cannot be split)
    const reset = resets[start];
    if (reset) {
      return indicative(start, {
        semaine: start, ...EMPTY_WEEKLY, forfait: planOf(plans, start) || null,
        etat: 'reset', resetNote: String(reset), pctFin: null, horsEstime: null,
        plafond: null, sortie: null, consomme: r2(weekTotal.cout), consommeSortie: weekTotal.sortie,
        ...creditColumns(weekTotal),
      });
    }
    // Week split by exact resets: still one row, on the chosen segment (coupeePremier, coupeeDepuis)
    const split = segmentsOf(start);
    const planCost = weekTotal.cout - (weekTotal.coutCredits ?? 0);
    const segments = split.length
      ? split.map(s => ({
        segmentStart: s.debut, start: Date.parse(s.debut), end: Date.parse(s.fin),
        cost: s.cout, weighted: weightOf(s, s.cout), output: s.sortie,
      }))
      : [{
        segmentStart: iso(startInstant(start)), start: startInstant(start), end: startInstant(start) + WEEK_MS,
        cost: planCost, weighted: weightOf(weekTotal, planCost),
        output: weekTotal.sortie - (weekTotal.sortieCredits ?? 0),
      }];
    // Chosen segment: highest local %; on tie, most recent. Without reading or limit: the last one, no cap
    let chosen = null;
    for (const segment of segments) {
      const state = segmentState(segment.segmentStart);
      const loc = localOf(state);
      if (loc != null && (!chosen || loc >= chosen.loc)) chosen = { ...segment, state, loc };
    }
    chosen ??= { ...segments.at(-1), state: {} };
    const inProgress = startInstant(start) + WEEK_MS > now;
    const row = weeklyRow(start, chosen, chosen.state, weekTotal, inProgress);
    if (split.length) {
      row.parties = segments.map(s => weeklyPart(start, segments, s));
      Object.assign(row, splitOf(start, chosen.segmentStart));
      const { segmentStart, cost, output } = segments.at(-1);
      if (row.enCours) {
        Object.assign(row, {
          depuisReset: segmentStart.slice(0, 16), consommeDepuis: r2(cost), sortieDepuis: output,
        });
      }
    }
    Object.assign(row, currentCounter(row, segments.at(-1)));
    if (row.plafond == null) Object.assign(row, lowerBound(segments, chosen, promotions));
    return indicative(start, row);
  };

  // Slope: cost spent between two weekly readings of the same segment / local % gap. Starts from the first reading:
  // off-PC usage before it does not change it (whole segment's localPct shifts equally, gap stays).
  // An off-PC period breaks the slope: restart from the next reading.
  const slopes = [];
  const slopePrices = [];
  for (const readings of Object.values(bySegment)) {
    let before = readings[0];
    let silence = false;
    for (const after of readings.slice(1)) {
      if (after.afterGap) {
        before = after;
        silence = false;
        continue;
      }
      silence ||= !!after.afterSilence;
      const gap = after.localPct - before.localPct;
      if (gap < MIN_GAP) continue;
      const promo = windowPromo(promotions, Date.parse(before.releve), Date.parse(after.releve));
      const cost = after.weighted - before.weighted;
      // Rise with no local cost: says nothing about the price of a point
      if (cost > 0) {
        slopePrices.push({
          week: utcDay(Date.parse(after.debutFenetre)), end: after.releve, cost, point: cost / gap,
        });
      }
      slopes.push({
        debut: isoUtcMinute(before.releve),
        fin: isoUtcMinute(after.releve),
        ecart: r1(gap),
        heures: r2((Date.parse(after.releve) - Date.parse(before.releve)) / HOUR_MS),
        plafond: Math.round((after.coutAuReleve - before.coutAuReleve) / gap * 100),
        silence,
        promo: promo.promo,
        multiplicateur: promo.multiplicateur,
        plafondBase: promo.promo ? Math.round(cost / gap * 100) : null,
      });
      before = after;
      silence = false;
    }
  }
  slopes.sort((a, b) => compareDates(utcDate(a.debut), utcDate(b.debut)));
  slopePrices.sort((a, b) => compareDates(a.end, b.end));

  return { weekCap, slopes };
}

/**
 * Computes weekly Fable cap rows per observed window (empty if the source has no Fable reading or limit banner). The
 * `OFF_PC` threshold (calibrated on an all-models cap ~$240) does not apply here because a lower Fable cap would
 * mistake local Fable usage for off-PC usage. Each window follows its highest-`%` segment (on tie, the last), split
 * by declared `fable` or `all` resets, with `parties` holding one counter per segment.
 * @param {Object} data contents of `donnees.json`
 * @param {{ now: number, timeZone?: string }} options reference timestamp and calendar time zone
 * @returns {Object[]} Fable weekly cap rows
 */
export function analyzeFable(data, { now, timeZone = 'Europe/Paris' }) {
  const caps = (data.plafonds ?? []).filter(p => p.type === 'fable');
  const projections = (data.projections ?? []).filter(p => p.type === 'fable');
  const allSegments = data.segmentsFable ?? [];
  const promotions = data.promotions ?? [];
  const starts = [...new Set([
    ...allSegments.map(s => s.debutFenetre),
    ...caps.map(p => p.debutFenetre),
    ...projections.map(p => p.debutFenetre),
  ])].sort(compareDates);
  if (!starts.length) return [];

  const segmentState = segmentStart => ({
    reached: caps.find(p => p.debutSegment === segmentStart),
    proj: projections.filter(p => p.debutSegment === segmentStart)
      .sort((a, b) => compareDates(a.releve, b.releve)).at(-1),
  });
  const segmentPct = ({ reached, proj }) => {
    if (reached) return 100;
    return proj ? proj.pct : null;
  };

  const forBound = seg => ({
    start: Date.parse(seg.debut), end: Date.parse(seg.fin),
    cost: seg.cout, weighted: weightOf(seg, seg.cout), output: seg.sortie,
  });

  // One counter: spent, cap, and state of a single segment; segments: all segments in the window
  const fableCounter = (seg, segments, inProgress) => {
    const { reached, proj } = segmentState(seg.debut);
    const full = !reached && proj?.pct >= 100;
    let centralCap = null;
    let centralOutput = null;
    if (reached) {
      centralCap = reached.cout;
      centralOutput = reached.jetonsSortie;
    } else if (proj) {
      centralCap = proj.plafondProjete;
      centralOutput = proj.sortieProjetee;
    }
    // Nothing spent on this PC at that time: all % came from elsewhere, and $0 says nothing about the cap
    if (centralCap === 0) centralCap = centralOutput = null;
    // Base cap judged in weighted cost, then converted to actual dollars: same as all-models week
    const frozen = reached?.atteinte ?? (full ? proj.releve : null);
    const promo = windowPromo(promotions, Date.parse(seg.debut), Date.parse(frozen ?? seg.fin), true);
    const segment = { cost: seg.cout, weighted: weightOf(seg, seg.cout) };
    let baseCap = centralCap;
    if (promo.promo && centralCap != null) {
      const measure = reached
        ? { cost: reached.cout, weighted: weightOf(reached, reached.cout) }
        : { cost: proj.coutAuReleve, weighted: weightOf(proj, proj.coutAuReleve) };
      baseCap = reached ? measure.weighted : r2(measure.weighted * 100 / proj.pct);
      const actual = actualCap(baseCap, frozen ? measure : segment, promo);
      if (centralCap > 0) centralOutput = Math.round(centralOutput * actual / centralCap);
      centralCap = actual;
    }
    const contradicted = !reached && !full && baseCap != null && segment.weighted > baseCap;
    const cap = contradicted ? null : centralCap;
    return {
      etat: weeklyState({ reached, full, contradicted, inProgress, proj, cap: centralCap }),
      pct: reached || full || !proj ? null : proj.pct,
      enCours: inProgress,
      projete100: !!proj && !contradicted && centralCap != null,
      plafond: cap,
      sortie: contradicted ? null : centralOutput,
      promo: promo.promo,
      multiplicateur: promo.multiplicateur,
      consomme: r2(seg.cout),
      consommeSortie: seg.sortie,
      ...(cap == null
        ? lowerBound(segments.filter(s => s !== seg).map(forBound), forBound(seg), promotions, true)
        : { borneBasse: null, borneBasseSortie: null }),
    };
  };

  return starts.map(startIso => {
    let segments = startedSegments(allSegments.filter(s => s.debutFenetre === startIso), now);
    if (!segments.length) {
      const state = segmentState(startIso);
      const fallbackCost = state.reached ? state.reached.cout : (state.proj?.coutAuReleve ?? 0);
      let fallbackOutput = 0;
      if (state.reached) fallbackOutput = state.reached.jetonsSortie;
      else if (state.proj) fallbackOutput = Math.round(state.proj.sortieProjetee * state.proj.pct / 100);
      segments = [{
        debutFenetre: startIso, debut: startIso, fin: iso(Date.parse(startIso) + WEEK_MS),
        cout: r2(fallbackCost), sortie: fallbackOutput,
        coutPondere: weightOf(state.reached ?? state.proj ?? {}, r2(fallbackCost)),
      }];
    }

    let chosen = null;
    for (const seg of segments) {
      const level = segmentPct(segmentState(seg.debut));
      if (level != null && (!chosen || level >= chosen.level)) chosen = { seg, level };
    }
    const picked = chosen?.seg ?? segments.at(-1), split = segments.length > 1;
    const windowInfo = {
      // Calendar opening day in the configured time zone, like the rest of the page: a Fable window can open late in
      // the UTC evening, where the UTC date would show another day. debutFenetre stays in UTC.
      semaine: parisDay(Date.parse(startIso), timeZone),
      debutFenetre: startIso.slice(0, 16),
    };
    return {
      ...windowInfo,
      ...fableCounter(picked, segments, Date.parse(startIso) + WEEK_MS > now),
      coupeePremier: split ? segments[1].debut.slice(0, 16) : null,
      coupeeDepuis: split ? picked.debut.slice(0, 16) : null,
      // Whole window, while cap and state belong to the chosen segment
      consomme: r2(segments.reduce((s, seg) => s + seg.cout, 0)),
      consommeSortie: segments.reduce((s, seg) => s + seg.sortie, 0),
      parties: split ? segments.map(seg => ({
        ...windowInfo, ...fableCounter(seg, segments, Date.parse(seg.fin) > now),
        debutPartie: seg.debut.slice(0, 16),
      })) : [],
    };
  });
}
