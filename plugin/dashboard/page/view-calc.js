// Calculations for the page shared by both sources (#152): period range, key figures, models, trends,
// hours, token types, context, folders, plan week and data quality, plus its CSV exports. Pure:
// no DOM or D3. Only one source is read at a time (state.tables): nothing here can add them together.
// Everywhere, null means "not provided" (counter) or "unknown" (cost), never 0.
import { tr } from './glossary.js';
import { labels } from './labels.js';
import {
  addIsoDays, inPeriod, monthsInPeriod, periodBounds, sessionsInPeriod, weeksInPeriod,
} from './data.js';
import {
  DAY_MS, WEEK_MS, addKnown, countersOf, encodeCsv, filterSessions, numberOrNull,
} from './charts-calc.js';
import { NO_FOLDER } from './antigravity.js';
import { compareModels } from './models.js';

const instant = day => Date.parse(day + 'T12:00:00Z');
const dayDiff = (start, end) => Math.round((instant(end) - instant(start)) / DAY_MS);
/**
 * Returns the ISO weekday index (0 = Monday, 6 = Sunday) of an ISO date.
 * @param {string} day ISO date (`YYYY-MM-DD`)
 * @returns {number} weekday index from 0 to 6
 */
const weekdayIndex = day => (new Date(instant(day)).getUTCDay() + 6) % 7;

/**
 * Sums a numeric field across rows. Empty rows return a true `0`; non-empty rows where every value is unknown return
 * `null`.
 * @param {object[]} rows source rows
 * @param {string} field property name to sum
 * @returns {number | null} summed value, `0` if empty, or `null` if all values are unknown
 */
const sum = (rows, field) => (
  rows.reduce((total, r) => addKnown(total, r[field]), rows.length ? null : 0)
);
const ratio = (a, b) => (a === null || !b ? null : a / b);

/**
 * Computes the displayed date range for the requested period, clipped to available data so days before the first or
 * after the last record do not look like inactive days.
 * @param {object} ctx page context
 * @returns {{ start: string, end: string, n: number, full: boolean } | null} clipped range, or `null` if empty
 */
export function viewRange(ctx) {
  const first = ctx.firstDay(), last = ctx.lastDay();
  if (!first || !last) return null;
  const [wantedStart, wantedEnd] = periodBounds(ctx.period, last) ?? [first, last];
  const start = wantedStart > first ? wantedStart : first;
  const end = wantedEnd < last ? wantedEnd : last;
  return start > end ? null : { start, end, n: dayDiff(start, end) + 1, full: start === wantedStart };
}

export const filterModel = ctx => String(ctx.sessionsFilter?.model ?? '');
const ofModel = (rows, model) => (model ? rows.filter(r => r.modele === model) : rows);

function periodRows(ctx, name) {
  const table = ctx.table(name);
  return table.status === 'ok' ? inPeriod(table.data, ctx.period, 'jour', ctx.lastDay()) : [];
}
function periodSessions(ctx) {
  const table = ctx.table('sessions');
  return table.status === 'ok' ? sessionsInPeriod(table.data, ctx.period, ctx.lastDay()) : [];
}
/**
 * Returns the field name of the unit not selected by the dollars/tokens toggle (shown second in tooltips).
 * @param {object} ctx page context
 * @returns {'cout' | 'jetons'} secondary metric field name
 */
const otherField = ctx => (ctx.inTokens() ? 'cout' : 'jetons');

/** Maximum percentage delta displayed; beyond this threshold, the two amounts speak louder. */
const MAX_DELTA = 999;
/**
 * Computes the integer percentage change between two periods.
 * @param {object[]} prevRows rows from the preceding comparison period
 * @param {object[]} rows rows from the current period
 * @param {string} field metric field name (`'cout'` or `'jetons'`)
 * @returns {number | null} integer percentage change, or `null` if unknown, zero initially, incomplete, or out of range
 */
function computeDelta(prevRows, rows, field) {
  const prev = sum(prevRows, field), total = sum(rows, field);
  // In tokens, an unpriced reply counts; appelsIncomplets (missing counter or unpriced cache write) cautiously
  // hides the % change in both units
  const incomplete = r => r[field] === null || r.appelsIncomplets > 0 || (field === 'cout' && r.appelsSansTarif > 0);
  if (!prev || total === null || [...prevRows, ...rows].some(incomplete)) return null;
  const pct = Math.round((total / prev - 1) * 100);
  if (pct === 0 || pct > MAX_DELTA) return null;
  return total > 0 ? Math.max(-99, pct) : pct; // -100%: nothing left at all
}

/**
 * Computes the period summary total and, if data fully covers the preceding span of equal length, its comparison
 * total and percentage delta.
 * @param {object} ctx page context
 * @returns {object | null} summary metrics, or `null` if no data is available
 */
export function computeSummary(ctx) {
  const range = viewRange(ctx);
  if (!range || ctx.table('modeles').status !== 'ok') return null;
  const model = filterModel(ctx);
  const prevStart = addIsoDays(range.start, -range.n), field = ctx.field();
  const rowsBetween = (start, end) => (
    ofModel(ctx.table('modeles').data, model).filter(r => r.jour >= start && r.jour <= end)
  );
  const rows = rowsBetween(range.start, range.end), summary = { ...range, model, total: sum(rows, field) };
  if (!range.full || prevStart < ctx.firstDay()) return { ...summary, prev: null, delta: null };
  const prevRows = rowsBetween(prevStart, addIsoDays(range.start, -1));
  return { ...summary, prev: sum(prevRows, field), delta: computeDelta(prevRows, rows, field) };
}

/**
 * Computes today's value if the data includes today, otherwise the last active day for the selected model.
 * @param {object} ctx page context
 * @param {number} [now] current timestamp in ms
 * @returns {{ day: string, inProgress: boolean, value: number | null } | null} day metrics, or `null` if out of range
 */
export function computeDay(ctx, now = Date.now()) {
  const table = ctx.table('modeles');
  if (table.status !== 'ok') return null;
  const rows = ofModel(table.data, filterModel(ctx)), last = ctx.lastDay(), generatedAt = ctx.generatedAt();
  const today = ctx.parisDay(new Date(now));
  const inProgress = last === today || (generatedAt !== null && ctx.parisDay(new Date(generatedAt)) === today);
  const day = inProgress ? today
    : rows.reduce((max, r) => (r.appels > 0 && r.jour > max ? r.jour : max), '');
  // "7 d" counts back from today when data is from today, even without a reply yet
  const bounds = periodBounds(ctx.period, inProgress ? today : last);
  if (!day || (bounds && (day < bounds[0] || day > bounds[1]))) return null;
  return { day, inProgress, value: sum(rows.filter(r => r.jour === day), ctx.field()) };
}

const MINUTE_MS = 6e4, HOUR_MS = 60 * MINUTE_MS;

/**
 * Computes the age of the displayed data since logs were read; `stale` is true past 24 h (today is not included).
 * A local clock behind the export timestamp clamps to 0 rather than returning a negative age.
 * @param {object} ctx page context
 * @param {number} [now] current timestamp in ms
 * @returns {{ generatedAt: number, minutes: number, stale: boolean } | null} age info, or `null` if timestamp absent
 */
export function computeAge(ctx, now = Date.now()) {
  const generatedAt = ctx.generatedAt();
  if (generatedAt === null) return null;
  const minutes = Math.floor(Math.max(0, now - generatedAt) / MINUTE_MS);
  return { generatedAt, minutes, stale: minutes > DAY_MS / MINUTE_MS };
}

/**
 * Filters rows to those with a known cost so unpriced replies do not pull averages down.
 * @param {object[]} rows model rows
 * @returns {object[]} rows where `cout` is not `null`
 */
const priced = rows => rows.filter(r => r.cout !== null);
/**
 * Computes average cost per million tokens across priced rows only.
 * @param {object[]} rows model rows
 * @returns {number | null} USD per million tokens, or `null` if unavailable
 */
const costPerMillion = rows => (
  ratio(sum(priced(rows), 'cout'), sum(priced(rows), 'jetons') / 1e6)
);
/**
 * Computes average spend or tokens per reply in the displayed unit; in tokens mode, unpriced replies count while
 * replies without token counters do not.
 * @param {object[]} rows model rows
 * @param {object} ctx page context
 * @returns {number | null} average per reply, or `null` if unavailable
 */
function perReply(rows, ctx) {
  if (ctx.inTokens()) {
    const counted = rows.filter(r => r.jetons !== null);
    return ratio(sum(counted, 'jetons'), sum(counted, 'appels'));
  }
  const known = priced(rows);
  return ratio(sum(known, 'cout'), sum(known, 'appels') - sum(known, 'appelsSansTarif'));
}

/**
 * Computes the share of sent context read from cache, skipping rows missing either read or input counters.
 * @param {object[]} rows model rows
 * @returns {number | null} cache read share in 0..1, or `null` if unavailable
 */
function cacheReadShare(rows) {
  const complete = rows.filter(r => r.lectureCache !== null && r.entree !== null);
  const read = sum(complete, 'lectureCache');
  return ratio(read, read + sum(complete, 'entree') + (sum(complete, 'ecritureCache') ?? 0));
}

export function computeKeyFigures(ctx) {
  const range = viewRange(ctx);
  if (!range || ctx.table('modeles').status !== 'ok') return null;
  const model = filterModel(ctx);
  const all = periodRows(ctx, 'modeles');
  const rows = ofModel(all, model);
  const sessions = ofModel(periodSessions(ctx), model);
  const total = sum(rows, ctx.field());
  const activeDays = new Set(rows.filter(r => r.appels > 0).map(r => r.jour)).size;
  const hasSubagents = sessions.every(r => r.sousAgents !== undefined);
  const sessionsWithSubagents = !sessions.length || hasSubagents
    ? sessions.filter(r => r.sousAgents === null || r.sousAgents > 0).length
    : null;
  return {
    model, cost: sum(rows, 'cout'), tokens: sum(rows, 'jetons'), calls: sum(rows, 'appels'),
    perMillion: costPerMillion(rows),
    perReply: perReply(rows, ctx),
    perReplyAll: perReply(all, ctx),
    // A session mixes several models: one model's total divided by its sessions would be meaningless
    perSession: model ? null : ratio(total, sessions.length),
    sessionsLoaded: ctx.table('sessions').status === 'ok',
    sessions: sessions.length,
    sessionsWithSubagents,
    cacheReadShare: cacheReadShare(rows),
    activeDays, days: range.n,
    perActiveDay: ratio(total, activeDays),
    partial: rows.some(r => r.appelsSansTarif > 0 || r.appelsIncomplets > 0),
  };
}

const SPARKLINE_BUCKETS = 30;

/**
 * Computes per-model summary entries and sparklines for the current period; all models remain listed even when one
 * is selected.
 * @param {object} ctx page context
 * @returns {object[]} sorted model summary entries
 */
export function computeModels(ctx) {
  const range = viewRange(ctx);
  if (!range) return [];
  const field = ctx.field(), selected = filterModel(ctx);
  const all = periodRows(ctx, 'modeles');
  const total = sum(all, field);
  const byModel = Map.groupBy(all, r => r.modele);
  // Selected model absent from the period: keep its tile so it can be unselected
  if (selected && !byModel.has(selected)) byModel.set(selected, []);
  const bucketCount = Math.min(range.n, SPARKLINE_BUCKETS);
  return [...byModel].sort((a, b) => compareModels(a[0], b[0])).map(([model, rows]) => {
    const sparkline = Array(bucketCount).fill(0);
    for (const r of rows) sparkline[Math.floor(dayDiff(range.start, r.jour) * bucketCount / range.n)] += r[field] ?? 0;
    const value = sum(rows, field);
    return {
      model, value, sparkline, share: ratio(value, total),
      cost: sum(rows, 'cout'), tokens: sum(rows, 'jetons'), calls: sum(rows, 'appels'),
      output: sum(rows, 'sortie'), perReply: perReply(rows, ctx),
      estimated: rows.some(r => r.coutSuppose > 0), unpriced: rows.some(r => r.appelsSansTarif > 0),
    };
  });
}

/**
 * Computes the share of a model family (e.g. `'Opus'`, all versions combined) in the displayed total.
 * @param {object} ctx page context
 * @param {string} family family name token to match in model display names
 * @returns {number | null} share in 0..1, or `null` if absent or unknown
 */
export function familyShare(ctx, family) {
  const rows = periodRows(ctx, 'modeles');
  const own = rows.filter(r => ctx.modelName(r.modele).split(' ').includes(family));
  return own.length ? ratio(sum(own, ctx.field()), sum(rows, ctx.field())) : null;
}

/** Column key extractors per grain (plan week for Claude Code, calendar week for Antigravity). */
const GRAIN_KEYS = { jours: r => r.jour, semaines: r => r.semaine, mois: r => r.jour.slice(0, 7) };

/**
 * Builds the full sequence of columns for the period, including empty ones so the axis does not collapse distant
 * dates. Boundary weeks and months are shown whole with their full totals.
 * @param {object} ctx page context
 * @param {'jours' | 'semaines' | 'mois'} grain time aggregation grain
 * @returns {Array<{ key: string, missing: string | undefined }>} ordered column descriptors
 */
function grainColumns(ctx, grain) {
  const read = name => { const table = ctx.table(name); return table.status === 'ok' ? table.data : []; };
  const last = ctx.lastDay();
  if (grain === 'semaines') {
    return weeksInPeriod(read('semaines'), ctx.period, 'debut', last)
      .map(r => ({ key: r.debut, missing: r.manque }));
  }
  if (grain === 'mois') {
    return monthsInPeriod(read('mois'), ctx.period, last).map(r => ({ key: r.mois, missing: r.manque }));
  }
  const range = viewRange(ctx), missing = new Map(read('jours').map(r => [r.jour, r.manque]));
  return Array.from({ length: range?.n ?? 0 }, (_, i) => {
    const key = addIsoDays(range.start, i);
    return { key, missing: missing.get(key) };
  });
}

/**
 * Aggregates a metric by model; needed because a reset day can have two rows for the same model across two weeks.
 * @param {object[]} rows model rows for one column
 * @param {string} field metric field name
 * @returns {Array<{ model: string, v: number | null }>} sorted per-model totals
 */
const sharesByModel = (rows, field) => [...Map.groupBy(rows, r => r.modele)]
  .sort(([a], [b]) => compareModels(a, b))
  .map(([model, own]) => ({ model, v: sum(own, field) }));

/**
 * Returns whether the `modeles` table lacks week keys (pre-0.10 Claude exports without `details.json`).
 * @param {object} ctx page context
 * @returns {boolean} true when `modeles` has rows and every `semaine` is null
 */
export function lacksWeekDetail(ctx) {
  const table = ctx.table('modeles');
  return table.status === 'ok' && table.data.length > 0 && table.data.every(r => r.semaine == null);
}

/**
 * Resolves the effective trends grain, falling back from `'semaines'` to `'jours'` when `details.json` is absent.
 * @param {object} ctx page context
 * @param {'jours' | 'semaines' | 'mois'} [requested] requested grain
 * @returns {'jours' | 'semaines' | 'mois'} effective grain
 */
export function trendsGrain(ctx, requested = ctx.grain ?? 'semaines') {
  return requested === 'semaines' && lacksWeekDetail(ctx) ? 'jours' : requested;
}

/**
 * Returns whether the daily trends CSV has at least one row to export in the selected period and model filter.
 * @param {object} ctx page context
 * @returns {boolean} true when `periodRows(ctx, 'modeles')` has exportable rows
 */
export const hasDaysCsv = ctx => ofModel(periodRows(ctx, 'modeles'), filterModel(ctx)).length > 0;

export function computeTrends(ctx, grain = ctx.grain) {
  const effective = trendsGrain(ctx, grain ?? 'semaines');
  const table = ctx.table('modeles'), empty = { grain: effective, models: [], columns: [] };
  if (table.status !== 'ok') return empty;
  const keyOf = GRAIN_KEYS[effective];
  const byKey = Map.groupBy(ofModel(table.data, filterModel(ctx)), keyOf);
  const models = new Set();
  const columns = grainColumns(ctx, effective).map(({ key, missing }) => {
    const rows = byKey.get(key) ?? [];
    for (const r of rows) models.add(r.modele);
    return {
      key, missing: missing || '', total: sum(rows, ctx.field()), other: sum(rows, otherField(ctx)),
      calls: sum(rows, 'appels'), shares: sharesByModel(rows, ctx.field()),
    };
  });
  if (!columns.some(c => c.calls || c.missing)) return empty;
  return { grain: effective, models: [...models].sort(compareModels), columns };
}

export const HOURS_PER_SLOT = 2;
const SLOTS_COUNT = 24 / HOURS_PER_SLOT;
const SLOTS_PER_PERIOD = SLOTS_COUNT / 4;
const HOURS_GRAINS = ['jours', 'semaines', 'mois'];
const emptyColumn = () => Array.from({ length: SLOTS_COUNT }, () => ({ v: 0, other: 0, calls: 0 }));

function addCell(cell, r, fields, divisor = 1) {
  const fresh = !cell.calls;
  for (const [key, field] of Object.entries(fields)) {
    const value = r[field] === null ? null : r[field] / divisor;
    cell[key] = addKnown(fresh ? null : cell[key], value);
  }
  cell.calls += r.appels / divisor;
}

function monthHourColumns(start, end) {
  const [endYear, endMonth] = end.slice(0, 7).split('-').map(Number);
  let [year, month] = start.slice(0, 7).split('-').map(Number);
  const columns = [], indices = new Map();
  while (year < endYear || (year === endYear && month <= endMonth)) {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    const first = `${key}-01`;
    const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
    const last = addIsoDays(next, -1);
    indices.set(key, columns.length);
    columns.push({
      start: first < start ? start : first, end: last > end ? end : last, cells: emptyColumn(),
    });
    if (month === 12) { year++; month = 1; } else { month++; }
  }
  return { columns, index: day => indices.get(day.slice(0, 7)) };
}

function hourColumns(range, grain) {
  if (grain === 'mois') return monthHourColumns(range.start, range.end);
  if (grain === 'semaines') {
    const offset = weekdayIndex(range.start); // first partial week
    const index = day => Math.floor((dayDiff(range.start, day) + offset) / 7);
    const columns = Array.from({ length: index(range.end) + 1 }, (_, i) => {
      const monday = addIsoDays(range.start, i * 7 - offset), sunday = addIsoDays(monday, 6);
      return {
        start: monday < range.start ? range.start : monday, end: sunday > range.end ? range.end : sunday,
        cells: emptyColumn(),
      };
    });
    return { columns, index };
  }
  const columns = Array.from({ length: range.n }, (_, i) => {
    const day = addIsoDays(range.start, i);
    return { start: day, end: day, cells: emptyColumn() };
  });
  return { columns, index: day => dayDiff(range.start, day) };
}

/**
 * Computes two-hour heat-map cells by chosen grain (days, calendar weeks or months clipped to the period), averaged
 * per weekday, and grouped into the four 6 h periods. `v === null` indicates unknown cost; `other` holds the other
 * display unit.
 * @param {object} ctx page context
 * @param {string} [chosenGrain] requested grain (`'jours'`, `'semaines'`, or `'mois'`)
 * @returns {object | null} hours heat-map data, or `null` if no rows match
 */
export function computeHours(ctx, chosenGrain = ctx.hoursGrain) {
  const range = viewRange(ctx);
  const rows = ofModel(periodRows(ctx, 'heures'), filterModel(ctx));
  if (!range || !rows.length) return null;
  const grain = HOURS_GRAINS.includes(chosenGrain) ? chosenGrain : 'jours';
  const field = ctx.field(), fields = { v: field, other: otherField(ctx) };
  const { columns, index } = hourColumns(range, grain);
  const offset = weekdayIndex(range.start), counts = Array(7).fill(0);
  for (let i = 0; i < range.n; i++) counts[(offset + i) % 7]++;
  const week = Array.from({ length: 7 }, emptyColumn);
  const periodSums = [0, 0, 0, 0], periodCalls = [0, 0, 0, 0];
  for (const r of rows) {
    const slot = Math.floor(r.heure / HOURS_PER_SLOT), wd = weekdayIndex(r.jour);
    const p = Math.floor(slot / SLOTS_PER_PERIOD);
    addCell(columns[index(r.jour)].cells[slot], r, fields);
    addCell(week[wd][slot], r, fields, counts[wd]);
    periodSums[p] = addKnown(!periodCalls[p] ? null : periodSums[p], r[field]);
    periodCalls[p] += r.appels;
  }
  const total = periodSums.reduce((a, b) => a + (b ?? 0), 0);
  const maxVal = Math.max(...periodSums.map(v => v ?? 0));
  const peakPeriod = total > 0 ? periodSums.findIndex(v => v === maxVal) : -1;
  const periods = periodSums.map((v, period) => ({
    period, v, calls: periodCalls[period],
    share: total > 0 && v !== null ? v / total : null,
    peak: period === peakPeriod,
  }));
  let weeklyPeak = null, weeklyMax = null;
  for (let day = 0; day < 7; day++) {
    for (let row = 0; row < SLOTS_COUNT; row++) {
      const { v, calls } = week[day][row];
      if (calls > 0 && v !== null && (weeklyMax === null || v > weeklyMax)) weeklyMax = v;
      if (v !== null && v > (weeklyPeak?.v ?? 0)) weeklyPeak = { day, row, v };
    }
  }
  return {
    grain, start: range.start, end: range.end, days: range.n, columns, week, periods,
    busiest: total > 0 ? { period: peakPeriod, share: maxVal / total } : null,
    weeklyPeak, weeklyMax,
  };
}

/**
 * Token type to cost-column map. Reasoning is excluded because Antigravity transcripts do not state whether output
 * already includes it, while Claude Code includes it in output without a separate column.
 */
const TYPE_COSTS = {
  lectureCache: 'coutLecture', ecritureCache: 'coutEcriture', sortie: 'coutSortie', entree: 'coutEntree',
};
const TYPES = [...Object.keys(TYPE_COSTS), 'reflexion'];
const hasColumn = (rows, field) => rows.some(r => field in r);
export function computeTypes(ctx, model = filterModel(ctx)) {
  const rows = ofModel(periodRows(ctx, 'modeles'), model);
  if (!rows.length) return [];
  const total = sum(rows, 'jetons'), totalCost = sum(rows, 'cout');
  return TYPES.filter(code => hasColumn(rows, code)).map(code => {
    const tokens = sum(rows, code), outsideTotal = code === 'reflexion';
    const type = { code, tokens, outsideTotal, share: outsideTotal ? null : ratio(tokens, total) };
    if (!hasColumn(rows, TYPE_COSTS[code])) return type;
    const cost = sum(rows, TYPE_COSTS[code]);
    return { ...type, cost, costShare: ratio(cost, totalCost) };
  });
}

/**
 * Counts replies in the current period without a known price (their tokens appear in types, not their cost).
 * @param {object} ctx page context
 * @returns {number} number of unpriced replies
 */
export const countUnpriced = ctx => (
  sum(ofModel(periodRows(ctx, 'modeles'), filterModel(ctx)), 'appelsSansTarif') ?? 0
);

/**
 * Computes reply counts per sent-context bucket and the share above 150k. Replies without a context size
 * (`unknown`, Antigravity) are excluded from the share, which is `null` if only unknown rows exist.
 * @param {object} ctx page context
 * @returns {{ buckets: object[], largeShare: number | null, unknown: number } | null} context breakdown or `null`
 */
export function computeContext(ctx) {
  const rows = ofModel(periodRows(ctx, 'modeles'), filterModel(ctx));
  const { BUCKETS, LARGE_BUCKETS } = labels;
  if (!hasColumn(rows, BUCKETS[0])) return null;
  const buckets = BUCKETS.map(code => ({ code, large: LARGE_BUCKETS.includes(code), calls: sum(rows, code) }));
  const total = buckets.reduce((n, b) => n + b.calls, 0);
  const large = buckets.reduce((n, b) => n + (b.large ? b.calls : 0), 0);
  const unknown = sum(rows, 'sansContexte') ?? 0;
  return total || unknown ? { buckets, largeShare: ratio(large, total), unknown } : null;
}

/**
 * Converts a dollar cap for display under the gauge; in output tokens, assumes the same model mix up to 100%,
 * matching `capFromOutput` in the export.
 * @param {object} ctx page context
 * @param {number} output output tokens used
 * @param {number | null} capUsd cap in USD
 * @param {number} usedUsd spend in USD
 * @returns {number | null} cap in the active display unit, or `null` if not convertible
 */
function displayedCap(ctx, output, capUsd, usedUsd) {
  if (!ctx.inTokens()) return capUsd;
  return capUsd && usedUsd > 0 && output > 0 ? Math.round(output * capUsd / usedUsd) : null;
}

/**
 * Reads the counter restarted at 0 on the last reset. Uses `pctDepuis` (latest official % advanced by cost since,
 * including off-PC usage; 100 = cap reached) or falls back to `used / cap` in dollars for older exports.
 * @param {object} ctx page context
 * @param {object} row `plafondsHebdo` row
 * @returns {object} since-reset counter metrics
 */
function readSinceReset(ctx, row) {
  const used = numberOrNull(row[ctx.inTokens() ? 'sortieDepuis' : 'consommeDepuis']);
  const capUsd = numberOrNull(row.plafondDepuis), usedUsd = numberOrNull(row.consommeDepuis);
  const pct = numberOrNull(row.pctDepuis), base = { instant: row.depuisReset, used };
  if (pct !== null) {
    const offPC = (numberOrNull(row.horsDepuis) ?? 0) / 100;
    const cap = ctx.inTokens() ? numberOrNull(row.plafondDepuisSortie) : capUsd;
    return { ...base, cap, taken: pct / 100, offPC, measuredBefore: false, reached: pct === 100 };
  }
  return {
    ...base, cap: displayedCap(ctx, used, capUsd, usedUsd),
    taken: capUsd && usedUsd !== null ? usedUsd / capUsd : null, offPC: 0,
    measuredBefore: row.coupeeDepuis !== row.depuisReset, reached: labels.isReached(row),
  };
}

/**
 * Computes weekly spend excluding Fable credits (not counted by the gauge), rounded to the cent and clamped at 0.
 * Returns `null` when the base usage counter is absent from an older export.
 * @param {object} row `plafondsHebdo` row
 * @param {boolean} inTokens whether to return output tokens instead of USD
 * @returns {number | null} non-negative net usage, or `null` if unknown
 */
function excludingCredits(row, inTokens) {
  const raw = numberOrNull(inTokens ? row.consommeSortie : row.consomme);
  if (raw === null) return null;
  const credits = numberOrNull(inTokens ? row.sortieCredits : row.coutCredits) ?? 0;
  return Math.max(0, Math.round((raw - credits) * 100) / 100);
}

/**
 * Computes metrics for the most recent plan week: usage, cap, and share taken. The display unit changes only written
 * amounts (output tokens alone in tokens mode); without an official %, the share is computed in dollars.
 * @param {object} ctx page context
 * @param {number} [now] current timestamp in ms
 * @returns {object | null} plan-week summary, or `null` if unavailable
 */
export function computePlan(ctx, now = Date.now()) {
  const table = ctx.table('plafondsHebdo');
  const row = table.status === 'ok' ? table.data.at(-1) : null;
  if (!row) return null;
  const inTokens = ctx.inTokens(), absent = labels.empty, prevRow = table.data.at(-2);
  const used = excludingCredits(row, inTokens), counted = excludingCredits(row, false);
  // Cut by a reset: the cap is from one segment only, while used is for the whole week
  const cut = !absent(row.coupeeDepuis) || row.etat === 'reset';
  // Week finished since the export: its counter no longer exists
  const inProgress = ctx.resetOf(row.semaine).getTime() + WEEK_MS > now;
  // Latest official %, advanced by cost since: sees off-PC usage and promotions that cost / cap
  // can miss. Absent from an older export, or with unknown point price: the gauge falls back to the cap.
  const official = cut || !inProgress ? null : numberOrNull(row.pctDepuis);
  let capUsd = cut ? null : numberOrNull(row.plafond), ref = null;
  if (official !== null) capUsd ??= numberOrNull(row.plafondDepuis);
  else if (capUsd === null && !cut && absent(row.promo) && absent(row.indicatifA)) {
    const planOf = r => String(r.forfait ?? '').toLowerCase();
    const measured = table.data.slice(0, -1).findLast(r => (
      !absent(r.plafond) && absent(r.indicatifA) && planOf(r) === planOf(row)
    ));
    // Outside promotion: a past week's promo does not apply to this week
    const estimated = measured ? Number(measured.plafondBase ?? measured.plafond) : 0;
    // Already exceeded: no longer this week's cap
    if (measured && counted !== null && estimated > counted) { capUsd = estimated; ref = measured.semaine; }
  }
  const cap = official !== null && ctx.inTokens()
    ? numberOrNull(row.sortie) ?? numberOrNull(row.plafondDepuisSortie)
    : displayedCap(ctx, used, capUsd, counted);
  // Cut and in progress: the gauge follows the counter restarted at 0 on reset. Columns absent in older exports.
  const since = !inProgress || absent(row.depuisReset) ? null : readSinceReset(ctx, row);
  const sinceShare = since?.taken == null ? null : Math.max(0, Math.min(1, since.taken) - since.offPC);
  const reached = !cut && labels.isReached(row);
  const offWeek = absent(row.horsEstime) || cut ? 0 : Number(row.horsEstime) / 100;
  const offPC = since ? since.offPC : offWeek;
  // For pace: local and off-PC combined, without the gauge's 100% clamp
  let taken = since?.taken ?? null, share = sinceShare;
  if (official !== null) {
    // Promotion starting or ending mid-week: % changes speed mid-way, dollars do not
    taken = labels.isMixedPromo(row) && capUsd && counted !== null ? counted / capUsd + offPC : official / 100;
    share = Math.max(0, official / 100 - offPC);
  } else if (capUsd && counted !== null) {
    taken = counted / capUsd + offPC;
    share = Math.min(1, counted / capUsd);
  }
  return {
    week: row.semaine, inProgress, used, cap, ref, reached, cut, offPC, since, share, taken,
    credits: Number((inTokens ? row.sortieCredits : row.coutCredits) ?? 0),
    prev: prevRow ? excludingCredits(prevRow, inTokens) : null,
  };
}

/**
 * Projects plan-week consumption at the next reset from the pace since the counter started (weekly or declared
 * reset). Uses the data timestamp rather than wall clock so the forecast does not drift down between refreshes.
 * @param {object} ctx page context
 * @param {object | null} plan output of `computePlan`
 * @param {number} [now] current timestamp in ms
 * @returns {object | null} pace projection, or `null` if stale or not projectable
 */
export function computePace(ctx, plan, now = Date.now()) {
  if (!plan?.inProgress) return null;
  const { since, taken } = plan;
  // Cap reached before the reset: the counter did restart at 0
  if (plan.reached || (since?.reached && !since.measuredBefore)) return null;
  const opening = ctx.resetOf(plan.week).getTime();
  return counterPace({
    taken, start: since ? Date.parse(`${since.instant}:00Z`) : opening, end: opening + WEEK_MS,
    seenAt: ctx.generatedAt(), sinceReset: since !== null,
  }, now);
}

/**
 * Projects a counter that started at 0 at `start`, stood at `taken` (0..1) at `seenAt`, and resets at `end`. During
 * the first 24 h, `elapsed` is returned while `forecast` stays `null`.
 * @param {object} counter counter measurements
 * @param {number | null} counter.taken share consumed (0..1)
 * @param {number | null} counter.start counter start timestamp in ms
 * @param {number | null} counter.end next reset timestamp in ms
 * @param {number | null} counter.seenAt reading timestamp in ms
 * @param {boolean} counter.sinceReset true if measured since a mid-week reset
 * @param {number} now current timestamp in ms
 * @returns {object | null} pace metrics, or `null` if stale or invalid
 */
function counterPace({ taken, start, end, seenAt, sinceReset }, now) {
  if (taken === null || taken >= 1 || start === null || end === null) return null;
  if (seenAt === null || now - seenAt > DAY_MS || seenAt < start || seenAt >= end) return null;
  const elapsed = (seenAt - start) / (end - start), forecast = seenAt - start < DAY_MS ? null : taken / elapsed;
  const capAt = forecast !== null && forecast >= 1 ? start + (seenAt - start) / taken : null;
  return {
    elapsed, forecast, capAt, end, sinceReset,
    exceeded: capAt !== null && capAt <= now, shifted: now - seenAt > HOUR_MS,
  };
}

/**
 * Clock-skew margin for detecting an unstarted Antigravity quota week (whose reset date is absent or stays 7 days
 * ahead of every reading until first use).
 */
const WAIT_MARGIN_MS = 5 * MINUTE_MS;

/**
 * Computes an Antigravity weekly quota from the latest official reading. When `ended` is true (reset has passed),
 * `share` is `null` until the next reading; `sinceReset` with `resetAt === null` indicates an unknown reset time.
 * @param {object} ctx page context
 * @param {string} quota quota key (`'gemini'` or `'3p'`)
 * @param {number} [now] current timestamp in ms
 * @returns {object | null} quota state and pace, or `null` if never read
 */
export function computeQuota(ctx, quota, now = Date.now()) {
  const table = ctx.table('quotas');
  const row = table.status === 'ok' ? table.data.find(r => r.quota === quota) : null;
  if (!row) return null;
  const parseTs = v => (v == null ? null : Date.parse(v));
  const end = parseTs(row.remise), start = parseTs(row.debut), seenAt = parseTs(row.vuLe);
  const read = numberOrNull(row.pct);
  if (read === 0 && seenAt !== null && (end === null || end - seenAt > WEEK_MS - WAIT_MARGIN_MS)) {
    return {
      share: 0, end: null, ended: false, seenAt, start: null, notStarted: true, sinceReset: false, resetAt: null,
      pace: null,
    };
  }
  const opening = end === null ? null : end - WEEK_MS, ended = end !== null && end <= now;
  const pct = ended ? null : read, share = pct === null ? null : pct / 100;
  // Unknown start or well after opening: the counter restarted at 0 before the scheduled reset
  const sinceReset = !ended && opening !== null && (start === null || start - opening > HOUR_MS);
  return {
    share, end, ended, seenAt, start: opening, notStarted: false, sinceReset, resetAt: sinceReset ? start : null,
    pace: counterPace({ taken: share, start, end, seenAt, sinceReset }, now),
  };
}

/**
 * Aggregates folder totals across all models (the folders table does not track models). In dollars, a $0 total is
 * only kept when every reply in the period is priced (otherwise `v` becomes `null`), and priced non-zero sub-half-cent
 * Claude folders (`cout === 0 && jetons > 0`, rounded by `r2` in the export) lift to `0.001` (`"< $0.01"`).
 * @param {object} ctx page context
 * @returns {Array<{ project: string, v: number | null, notes: Array<[string, boolean]> }>} sorted folder rows
 */
export function computeFolders(ctx) {
  const byProject = Map.groupBy(periodRows(ctx, 'projets'), r => r.projet);
  return [...byProject].map(([project, rows]) => {
    const total = sum(rows, ctx.field());
    if (ctx.inTokens()) return { project, v: total, notes: [] };
    const unpricedCalls = sum(rows, 'appelsSansTarif'); // null: export predating this column
    const incomplete = unpricedCalls > 0 || sum(rows, 'appelsIncomplets') > 0;
    const known = total || (unpricedCalls === 0 && !incomplete) ? total : null;
    const v = known === 0 && ctx.source !== 'antigravity' && sum(rows, 'jetons') > 0 ? 0.001 : known;
    return {
      project, v,
      notes: sessionNotes({
        cout: v, appelsSansTarif: unpricedCalls, partiel: v !== null && incomplete,
        coutSuppose: sum(rows, 'coutSuppose'),
      }),
    };
  }).sort((a, b) => (b.v ?? -1) - (a.v ?? -1));
}

/**
 * Summarizes data-quality caveats for Claude Code (what logs or readings leave out, across all models).
 * @param {object} ctx page context
 * @returns {object} Claude Code data quality indicators
 */
export function computeClaudeQuality(ctx) {
  const models = periodRows(ctx, 'modeles');
  const read = name => { const table = ctx.table(name); return table.status === 'ok' ? table.data : null; };
  const weekly = read('plafondsHebdo');
  const weeks = weekly && weeksInPeriod(weekly, ctx.period, 'semaine', ctx.lastDay());
  const counters = weeks && weeks.flatMap(countersOf);
  return {
    unpriced: read('modeles') && (sum(models, 'appelsSansTarif') ?? 0),
    unpricedModels: [...new Set(models.filter(r => r.appelsSansTarif > 0).map(r => r.modele))].sort(compareModels),
    missingLogDays: read('jours') && periodRows(ctx, 'jours').filter(r => r.manque).length,
    compactions: read('reconstructions') && periodRows(ctx, 'reconstructions')
      .reduce((n, r) => n + (r.cause === 'compactage' ? Number(r.nombre) : 0), 0),
    weeks: weeks && weeks.length,
    weeksWithCap: weeks && weeks.filter(r => countersOf(r).some(c => !labels.empty(c.plafond))).length,
    offPCPoints: counters && counters.reduce((n, c) => n + (numberOrNull(c.horsEstime) ?? 0), 0),
  };
}

/**
 * Summarizes data-quality indicators for Antigravity (separately counted, estimated, or missing data).
 * @param {object} ctx page context
 * @returns {object} Antigravity data quality indicators
 */
export function computeQuality(ctx) {
  const days = periodRows(ctx, 'jours'), models = periodRows(ctx, 'modeles');
  const compactions = periodRows(ctx, 'compactages');
  const loaded = name => ctx.table(name).status === 'ok';
  const namesOf = field => [...new Set(models.filter(r => r[field] > 0).map(r => r.modele))].sort(compareModels);
  return {
    compactions: loaded('compactages') ? sum(compactions, 'appels') : null,
    compactionTokens: loaded('compactages') ? sum(compactions, 'jetons') : null,
    estimatedCost: loaded('jours') ? sum(days, 'coutSuppose') : null, estimatedModels: namesOf('coutSuppose'),
    unpriced: loaded('jours') ? sum(days, 'appelsSansTarif') : null, unpricedModels: namesOf('appelsSansTarif'),
    incomplete: loaded('jours') ? sum(days, 'appelsIncomplets') : null,
    withoutFolder: loaded('sessions')
      ? periodSessions(ctx).filter(r => r.projet === NO_FOLDER).length : null,
  };
}

/**
 * Formats a session start date in the data time zone as displayed in the table.
 * @param {object} r session row
 * @param {object} ctx page context
 * @returns {string} formatted start date/time
 */
export function sessionDate(r, ctx) {
  const start = new Date(`${String(r.debut).replace(' ', 'T')}Z`);
  return Number.isNaN(start.getTime()) ? String(r.debut ?? '') : ctx.parisDateTime(start, ctx.years().length > 1);
}

export function readSessions(ctx) {
  const table = ctx.table('sessions');
  if (table.status !== 'ok') return null;
  const { text = '', project = '', model = '' } = ctx.sessionsFilter ?? {};
  return filterSessions(table.data, {
    period: ctx.period, lastDay: ctx.lastDay(), filter: { text, project, model }, sort: ctx.sort,
    // Cost and tokens each have their own column: selectUnit (app.js) switches the sort between them
    keep: ctx.field(), locale: ctx.locale(), folderName: ctx.folderName, modelName: ctx.modelName,
    // What is on screen plus YYYY-MM-DD; never the file's UTC time, which is not displayed
    displayedDate: r => `${sessionDate(r, ctx)} ${r.jour ?? ''}`,
  });
}

/**
 * Lists pricing caveats that make a session's or folder's cost uncertain.
 * @param {object} r session or folder summary row
 * @returns {Array<[string, boolean]>} `[label, severe]` badge pairs
 */
export function sessionNotes(r) {
  const notes = [];
  if (r.cout === null && r.appelsSansTarif > 0) notes.push([tr('modele.sansTarif'), true]);
  if (r.partiel) notes.push([tr('cout.partiel'), true]);
  if (r.coutSuppose > 0) notes.push([tr('prix.suppose'), false]);
  return notes;
}

// In a spreadsheet, an empty cell reads like a zero: null is written out in words
const csvCounter = v => (v == null ? tr('valeur.nonFournie') : Number(v));
const csvCost = v => (v == null ? tr('valeur.inconnue') : Number(v));
/**
 * Selects only the token-counter columns present in the given rows so spreadsheets never show always-empty columns.
 * @param {object[]} rows source rows
 * @returns {Array<[string, string]>} `[header, field]` pairs
 */
const tokenColumns = rows => [
  [tr('csv.col.entree'), 'entree'], [tr('csv.col.ecritureCache'), 'ecritureCache'],
  [tr('csv.col.lectureCache'), 'lectureCache'], [tr('csv.col.sortie'), 'sortie'],
  [tr('csv.col.reflexion'), 'reflexion'],
].filter(([, field]) => hasColumn(rows, field));
const csvName = (ctx, claude, antigravity) => (ctx.source === 'antigravity' ? antigravity : claude);

export function buildSessionsCsv(ctx) {
  const sessions = readSessions(ctx)?.matching ?? [], detail = tokenColumns(sessions);
  const headers = [
    tr('csv.col.session'), tr('dossier.anonyme'), tr('csv.col.debut'), tr('csv.col.modele'), tr('csv.col.tarif'),
    tr('tip.reponses'), tr('csv.col.sousAgents'), tr('csv.col.ctxMax'), tr('csv.col.cout'), tr('tip.jetons'),
    ...detail.map(([header]) => header),
  ];
  const rows = sessions.map(r => [
    r.session, ctx.folderName(r.projet), r.debut, ctx.modelName(r.modele),
    sessionNotes(r).map(([text]) => text).join(' ; '),
    csvCounter(r.appels), csvCounter(r.sousAgents), csvCounter(r.ctxMax), csvCost(r.cout), csvCounter(r.jetons),
    ...detail.map(([, field]) => csvCounter(r[field])),
  ]);
  const fileName = csvName(ctx, tr('csv.fichier.sessions'), tr('csv.fichier.sessions.antigravity'));
  return { fileName, content: encodeCsv(headers, rows), rowCount: rows.length };
}

/**
 * Builds a CSV matching the hover breakdown of the trends or hours chart under the active model filter.
 * @param {object} ctx page context
 * @param {string} tableName table key (`'modeles'` or `'heures'`)
 * @param {string} fileName target CSV filename
 * @param {boolean} withHour whether to include the hour column
 * @returns {{ fileName: string, content: string, rowCount: number }} CSV payload
 */
function buildDetailCsv(ctx, tableName, fileName, withHour) {
  const table = ofModel(periodRows(ctx, tableName), filterModel(ctx)), detail = tokenColumns(table);
  const headers = [
    tr('csv.col.jour'), ...(withHour ? [tr('csv.col.heure')] : []), tr('csv.col.modele'), tr('tip.reponses'),
    tr('csv.col.cout'), tr('tip.jetons'), ...detail.map(([header]) => header),
  ];
  const roundCost = v => (v == null ? null : Math.round(v * 1e6) / 1e6);
  const groups = Map.groupBy(table, r => `${r.jour} ${r.heure} ${r.modele}`);
  const rows = [...groups.values()].map(group => {
    const [r] = group, groupSum = field => sum(group, field);
    return [
      r.jour, ...(withHour ? [r.heure] : []), ctx.modelName(r.modele), csvCounter(groupSum('appels')),
      csvCost(roundCost(groupSum('cout'))), csvCounter(groupSum('jetons')),
      ...detail.map(([, field]) => csvCounter(groupSum(field))),
    ];
  });
  return { fileName, content: encodeCsv(headers, rows), rowCount: rows.length };
}
export const buildDaysCsv = ctx => buildDetailCsv(
  ctx, 'modeles', csvName(ctx, tr('csv.fichier.jours'), tr('csv.fichier.jours.antigravity')), false,
);
export const buildHoursCsv = ctx => buildDetailCsv(
  ctx, 'heures', csvName(ctx, tr('csv.fichier.heures'), tr('csv.fichier.heures.antigravity')), true,
);
