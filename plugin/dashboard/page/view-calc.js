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
  DAY_MS, WEEK_MS, addKnown, encodeCsv, filterSessions, numberOrNull,
} from './charts-calc.js';
import { NO_FOLDER } from './antigravity.js';
import { compareModels } from './models.js';

const instant = day => Date.parse(day + 'T12:00:00Z');
const dayDiff = (start, end) => Math.round((instant(end) - instant(start)) / DAY_MS);
// 0 = Monday
const weekdayIndex = day => (new Date(instant(day)).getUTCDay() + 6) % 7;

// A sum with no replies is a true 0; with replies where none has the value, it is unknown
const sum = (rows, field) => (
  rows.reduce((total, r) => addKnown(total, r[field]), rows.length ? null : 0)
);
const ratio = (a, b) => (a === null || !b ? null : a / b);

// Displayed days: the requested period, excluding days before the first data or after the last, which
// would look like days without activity. null: nothing to show.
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
// The unit not selected by the dollars / tokens toggle: shown second in tooltips
const otherField = ctx => (ctx.inTokens() ? 'cout' : 'jetons');

const MAX_DELTA = 999; // in %; beyond this, the two amounts speak louder
// Integer % change between two periods; null if either total is unknown, zero initially or incomplete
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

// "From ... to ...", and the same span right before, only if the data covers it completely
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

// Today's spend if the data includes today, else the last day the chosen model replied. null: that
// day is outside the requested period, or there is none.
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

// Age of the displayed data, from when the logs were read. stale: over a day old, so today is not
// included. A clock behind the export gives 0, not a negative age. null: timestamp not provided.
export function computeAge(ctx, now = Date.now()) {
  const generatedAt = ctx.generatedAt();
  if (generatedAt === null) return null;
  const minutes = Math.floor(Math.max(0, now - generatedAt) / MINUTE_MS);
  return { generatedAt, minutes, stale: minutes > DAY_MS / MINUTE_MS };
}

// Cost divided only by replies and tokens with a known price: otherwise the average would be too low
const priced = rows => rows.filter(r => r.cout !== null);
const costPerMillion = rows => (
  ratio(sum(priced(rows), 'cout'), sum(priced(rows), 'jetons') / 1e6)
);
// In the displayed unit; in tokens, unpriced replies count, those without counters do not
function perReply(rows, ctx) {
  if (ctx.inTokens()) {
    const counted = rows.filter(r => r.jetons !== null);
    return ratio(sum(counted, 'jetons'), sum(counted, 'appels'));
  }
  const known = priced(rows);
  return ratio(sum(known, 'cout'), sum(known, 'appels') - sum(known, 'appelsSansTarif'));
}

// Context read from cache, out of everything sent to the model; rows missing either counter are skipped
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
  return {
    model, cost: sum(rows, 'cout'), tokens: sum(rows, 'jetons'), calls: sum(rows, 'appels'),
    perMillion: costPerMillion(rows),
    perReply: perReply(rows, ctx),
    perReplyAll: perReply(all, ctx),
    // A session mixes several models: one model's total divided by its sessions would be meaningless
    perSession: model ? null : ratio(total, sessions.length),
    sessionsLoaded: ctx.table('sessions').status === 'ok',
    sessions: sessions.length,
    sessionsWithSubagents: sessions.filter(r => r.sousAgents === null || r.sousAgents > 0).length,
    cacheReadShare: cacheReadShare(rows),
    activeDays, days: range.n,
    perActiveDay: ratio(total, activeDays),
    partial: rows.some(r => r.appelsSansTarif > 0 || r.appelsIncomplets > 0),
  };
}

const SPARKLINE_BUCKETS = 30;

// One entry per model in the period, all shown even when one is selected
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

// Share of a model family ("Opus", all versions) in the displayed total; null if unknown
export function familyShare(ctx, family) {
  const rows = periodRows(ctx, 'modeles');
  const own = rows.filter(r => ctx.modelName(r.modele).split(' ').includes(family));
  return own.length ? ratio(sum(own, ctx.field()), sum(rows, ctx.field())) : null;
}

// Column key of a reply. Plan week (Claude Code) or calendar week (Antigravity): depends on the source.
const GRAIN_KEYS = { jours: r => r.jour, semaines: r => r.semaine, mois: r => r.jour.slice(0, 7) };

// Columns in the period, including empty ones: without them, the axis would pull distant dates together. A week or
// month straddling the edge of the period is shown whole, as is its total. missing: reason logs are absent.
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

// The same model can have two rows on one day: the reset day belongs to two weeks
const sharesByModel = (rows, field) => [...Map.groupBy(rows, r => r.modele)]
  .sort(([a], [b]) => compareModels(a, b))
  .map(([model, own]) => ({ model, v: sum(own, field) }));

export function computeTrends(ctx, grain = ctx.grain) {
  const table = ctx.table('modeles'), empty = { grain, models: [], columns: [] };
  if (table.status !== 'ok') return empty;
  const keyOf = GRAIN_KEYS[grain];
  const byKey = Map.groupBy(ofModel(table.data, filterModel(ctx)), keyOf);
  const models = new Set();
  const columns = grainColumns(ctx, grain).map(({ key, missing }) => {
    const rows = byKey.get(key) ?? [];
    for (const r of rows) models.add(r.modele);
    return {
      key, missing: missing || '', total: sum(rows, ctx.field()), other: sum(rows, otherField(ctx)),
      calls: sum(rows, 'appels'), shares: sharesByModel(rows, ctx.field()),
    };
  });
  if (!columns.some(c => c.calls || c.missing)) return empty;
  return { grain, models: [...models].sort(compareModels), columns };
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

// Two-hour cells: by chosen grain (days, calendar weeks or months, clipped to the period), averaged
// per weekday, and split across the four 6 h periods. v null: unknown cost; other: the other unit.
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

// Reasoning excluded from total: in Antigravity transcripts, nothing says if output already includes it. In Claude
// Code's it is included in output, and has no separate column.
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

// Replies in the period with no known price: their tokens appear in types, not their cost
export const countUnpriced = ctx => (
  sum(ofModel(periodRows(ctx, 'modeles'), filterModel(ctx)), 'appelsSansTarif') ?? 0
);

// Replies by sent context size, and share of those above 150k; null with no replies or without these counters.
// unknown: replies without size (Antigravity), excluded from the share, which is null if there are only those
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

// Cap displayed under a gauge computed in dollars. In output tokens, assumes the same model mix up to
// 100%, matching capFromOutput in the export; null: nothing to convert.
function displayedCap(ctx, output, capUsd, usedUsd) {
  if (!ctx.inTokens()) return capUsd;
  return capUsd && usedUsd > 0 && output > 0 ? Math.round(output * capUsd / usedUsd) : null;
}

// Counter restarted at 0 at the last reset. pctDepuis (latest official %, advanced by cost since) includes usage
// off this PC; 100 = cap reached, never an estimate. Older export without this column: used / cap
// in dollars, from the kept segment, sometimes measured before the reset.
function readSinceReset(ctx, row) {
  const used = Number(row[ctx.inTokens() ? 'sortieDepuis' : 'consommeDepuis']);
  const capUsd = numberOrNull(row.plafondDepuis), usedUsd = Number(row.consommeDepuis);
  const pct = numberOrNull(row.pctDepuis), base = { instant: row.depuisReset, used };
  if (pct !== null) {
    const offPC = (numberOrNull(row.horsDepuis) ?? 0) / 100;
    const cap = ctx.inTokens() ? numberOrNull(row.plafondDepuisSortie) : capUsd;
    return { ...base, cap, taken: pct / 100, offPC, measuredBefore: false, reached: pct === 100 };
  }
  return {
    ...base, cap: displayedCap(ctx, used, capUsd, usedUsd),
    taken: capUsd ? usedUsd / capUsd : null, offPC: 0,
    measuredBefore: row.coupeeDepuis !== row.depuisReset, reached: labels.isReached(row),
  };
}

// Weekly spend excluding Fable credits, which the gauge does not count; to the cent, never below 0
function excludingCredits(row, inTokens) {
  const net = inTokens ? row.consommeSortie - (row.sortieCredits ?? 0) : row.consomme - (row.coutCredits ?? 0);
  return Math.max(0, Math.round(net * 100) / 100);
}

// Most recent plan week: used, cap and share taken. The unit only changes written amounts (in
// tokens, output alone). Without an official %, the share comes from dollars: a Haiku token weighs less than Opus.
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
    if (measured && estimated > counted) { capUsd = estimated; ref = measured.semaine; }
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
    taken = labels.isMixedPromo(row) && capUsd ? counted / capUsd + offPC : official / 100;
    share = Math.max(0, official / 100 - offPC);
  } else if (capUsd) {
    taken = counted / capUsd + offPC;
    share = Math.min(1, counted / capUsd);
  }
  return {
    week: row.semaine, inProgress, used, cap, ref, reached, cut, offPC, since, share, taken,
    credits: Number((inTokens ? row.sortieCredits : row.coutCredits) ?? 0),
    prev: prevRow ? excludingCredits(prevRow, inTokens) : null,
  };
}

// At the pace held since the counter started (weekly reset, or last declared reset), where will the plan be at the
// next reset? Measured at the data timestamp: using wall clock would make the forecast drift down
// while the page is not refreshed. null: too old, or nothing to project.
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

// Counter started at 0 at `start`, at `taken` (0..1) when read (`seenAt`), and reset at `end`. On the first day,
// elapsed time is already a fact, but too short to project: forecast is null.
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

// An Antigravity quota only starts its week on first use. Until then, its reset date is missing or
// shifts forward at each reading: always 7 days after it, within clock-skew margin.
const WAIT_MARGIN_MS = 5 * MINUTE_MS;

// Antigravity weekly quota: the latest official % as read. null: never read. ended: the reset has
// passed since, so share is unknown (null) until the next reading. sinceReset without resetAt: time unknown.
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

// Across all models: the folders table does not track models. An unpriced reply is counted at $0
// (Claude Code): a $0 total is only certain if everything has a price, across the whole period not day by day.
export function computeFolders(ctx) {
  const byProject = Map.groupBy(periodRows(ctx, 'projets'), r => r.projet);
  return [...byProject].map(([project, rows]) => {
    const total = sum(rows, ctx.field());
    if (ctx.inTokens()) return { project, v: total, notes: [] };
    const unpricedCalls = sum(rows, 'appelsSansTarif'); // null: export predating this column
    const incomplete = unpricedCalls > 0 || sum(rows, 'appelsIncomplets') > 0;
    const v = total || (unpricedCalls === 0 && !incomplete) ? total : null;
    return {
      project, v,
      notes: sessionNotes({ cout: v, appelsSansTarif: unpricedCalls, partiel: v !== null && incomplete }),
    };
  }).sort((a, b) => (b.v ?? -1) - (a.v ?? -1));
}

// Claude Code: what logs or readings leave out, across all models
export function computeClaudeQuality(ctx) {
  const models = periodRows(ctx, 'modeles');
  const read = name => { const table = ctx.table(name); return table.status === 'ok' ? table.data : null; };
  const weekly = read('plafondsHebdo');
  const weeks = weekly && weeksInPeriod(weekly, ctx.period, 'semaine', ctx.lastDay());
  return {
    unpriced: sum(models, 'appelsSansTarif') ?? 0,
    unpricedModels: [...new Set(models.filter(r => r.appelsSansTarif > 0).map(r => r.modele))].sort(compareModels),
    missingLogDays: read('jours') && periodRows(ctx, 'jours').filter(r => r.manque).length,
    compactions: read('reconstructions') && periodRows(ctx, 'reconstructions')
      .reduce((n, r) => n + (r.cause === 'compactage' ? Number(r.nombre) : 0), 0),
    weeks: weeks && weeks.length,
    weeksWithCap: weeks && weeks.filter(r => !labels.empty(r.plafond)).length,
    offPCPoints: weeks && weeks.reduce((n, r) => n + Number(r.horsEstime ?? 0), 0),
  };
}

// Antigravity: what is counted separately, estimated or missing, across all models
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

// Start date in the data time zone, as displayed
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

// What makes a session's or folder's cost uncertain: [text, severe]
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
// Only the counters the source provides to this table: an always-empty column would look like an oversight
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

// Breakdown shown on hover in trends and hours charts, with the same model filter
function buildDetailCsv(ctx, tableName, fileName, withHour) {
  const table = ofModel(periodRows(ctx, tableName), filterModel(ctx)), detail = tokenColumns(table);
  const headers = [
    tr('csv.col.jour'), ...(withHour ? [tr('csv.col.heure')] : []), tr('csv.col.modele'), tr('tip.reponses'),
    tr('csv.col.cout'), tr('tip.jetons'), ...detail.map(([header]) => header),
  ];
  const groups = Map.groupBy(table, r => `${r.jour} ${r.heure} ${r.modele}`);
  const rows = [...groups.values()].map(group => {
    const [r] = group, groupSum = field => sum(group, field);
    return [
      r.jour, ...(withHour ? [r.heure] : []), ctx.modelName(r.modele), csvCounter(groupSum('appels')),
      csvCost(groupSum('cout')), csvCounter(groupSum('jetons')),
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
