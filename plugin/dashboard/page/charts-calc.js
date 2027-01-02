// Pure calculations and formatters for charts and tables (no DOM or D3 access).
// Directly testable under Node without mocking a page.
import { labels } from './labels.js';
import { LANGUAGES, tr } from './glossary.js';
import { inPeriod, weeksInPeriod, sessionsInPeriod } from './data.js';

export const DAY_MS = 86_400_000;
export const WEEK_MS = 7 * DAY_MS;

/**
 * Converts a value to a number while keeping empty values (`null`, `undefined`, `""`, `"null"`) as `null`
 * (`Number(null)` or `Number("")` would draw a cap or sort a session at 0).
 * @param {unknown} v raw numeric value
 * @returns {number | null} numeric value or null
 */
export const numberOrNull = v => (labels.empty(v) ? null : Number(v));

/**
 * Adds a value to a running sum where `null` means "unknown": stays `null` until at least one value is known,
 * rather than turning into a false 0.
 * @param {number | null} sum current sum
 * @param {number | string | null | undefined} value value to add
 * @returns {number | null} updated sum
 */
export const addKnown = (sum, value) => (value == null ? sum : (sum ?? 0) + Number(value));

export const isSilent = r => r.silence === true || r.silence === 'true';

export const rowPlan = r => (labels.empty(r?.forfait) ? '' : String(r.forfait));

export const timesLabel = count => (count === 1 ? tr('rec.fois1') : tr('rec.fois'));

export const lossCauses = (causes = labels.CAUSES) => causes.filter(c => c !== 'compactage');

export function offPcText(r, ctx) {
  if (labels.empty(r.horsEstime) || labels.empty(r.pctFin)) return '';
  return `≈ ${ctx.dec(r.horsEstime)} ${tr('tip.pts')} ${tr('tip.sur')} ${r.pctFin}${tr('tip.pct')}`;
}

/**
 * Returns the counters of a week: one per part when split by a reset, otherwise the week itself
 * (also for exports predating parts).
 * @param {Object} r weekly cap row
 * @returns {Object[]} part counters
 */
export const countersOf = r => (r.parties?.length ? r.parties : [r]);

/**
 * Builds the label of a reset-split week part from its bounding resets. Shows time from three parts onward
 * (two resets can fall on the same day) and includes the year if the week spans two calendar years.
 * @param {Object[]} parts week parts
 * @param {number} i index of the part
 * @param {Object} ctx page context
 * @param {boolean} multi whether the displayed table spans multiple years
 * @returns {string} localized part description
 */
export function partName(parts, i, ctx, multi) {
  const startOf = p => new Date(`${p.debutPartie}:00Z`);
  // Year in the page time zone, matching the formatted date: Dec 31 at 23:30 UTC is already Jan 1 in Paris.
  const year = p => ctx.parisDay(startOf(p)).slice(0, 4);
  const withYear = multi || year(parts[0]) !== year(parts.at(-1));
  const format = p => {
    if (!p) return null;
    const when = startOf(p);
    return parts.length > 2 ? ctx.parisDateTime(when, withYear) : ctx.shortDay(ctx.parisDay(when), withYear);
  };
  return labels.part(i ? format(parts[i]) : null, format(parts[i + 1]), parts[i].enCours);
}

/**
 * Splits the cap curve into solid runs (same plan, case-insensitive) and dashed bridges on plan changes.
 * @param {Object[]} rows weekly cap rows
 * @returns {{ runs: Array<{ plan: string, points: Object[] }>, bridges: Array<[Object, Object]> }} curve segments
 */
export function capRunsAndBridges(rows) {
  const planKey = f => String(f ?? '').toLowerCase();
  const runs = [];
  let run = null;
  for (const r of rows) {
    if (r.changement) { run = null; continue; }
    if (r.plafond == null) continue;
    const key = planKey(r.forfait);
    if (!run || run.plan !== key) {
      run = { plan: key, points: [] };
      runs.push(run);
    }
    run.points.push(r);
  }
  const bridges = [];
  let prev = null;
  let split = false;
  for (const r of rows) {
    if (r.changement) split = true;
    if (r.plafond == null) continue;
    if (prev && (split || prev.changement || planKey(prev.forfait) !== planKey(r.forfait))) {
      bridges.push([prev, r]);
    }
    prev = r;
    split = false;
  }
  return { runs, bridges };
}

/**
 * Rescales a scatter plot Y axis when values cluster far above zero (> 45 % empty space below the minimum)
 * so points do not flatten into a line; signals `broken: true` to draw the "//" axis break.
 * @param {number[]} values plotted Y values
 * @param {number} [topMargin=1.08] headroom multiplier above the maximum
 * @returns {{ domain: [number, number], broken: boolean }} Y domain and axis-break flag
 */
export function scatterYDomain(values, topMargin = 1.08) {
  // Keep 0 so a zero point prevents an axis break instead of falling outside the frame.
  const vals = values.filter(v => Number.isFinite(v) && v >= 0);
  if (!vals.length) return { domain: [0, 1], broken: false };
  let min = vals[0];
  let max = vals[0];
  for (const v of vals) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (max <= 0) return { domain: [0, 1], broken: false };
  if (min > max * 0.45) {
    const span = Math.max(max - min, max * 0.08);
    const low = Math.max(0, min - span * 0.35);
    const high = max + span * 0.25;
    if (low > 0) return { domain: [low, high], broken: true };
  }
  return { domain: [0, max * topMargin || 1], broken: false };
}

function sortedMedian(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function finiteNumbers(group, read) {
  const res = [];
  for (const r of group) {
    const raw = read(r);
    if (labels.empty(raw) || typeof raw === 'boolean') continue;
    const n = Number(raw);
    if (Number.isFinite(n)) res.push(n);
  }
  return res;
}

function boundsAndMedian(values) {
  if (!values.length) return { min: null, max: null, median: null };
  let min = values[0];
  let max = values[0];
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max, median: sortedMedian(values) };
}

/**
 * Groups same-day projections into a whisker (min-max + median) when the scatter plot is dense or narrow,
 * while keeping every reached cap (`filled`) and every isolated day (1 point) as an individual dot.
 * @param {Object[]} rows scatter points
 * @param {{ isFilled: (r: Object) => boolean, dayOf: (r: Object) => string, active: boolean }} opts grouping options
 * @returns {{ filled: Object[], singleHollow: Object[], whiskers: Object[] }} partitioned dots and daily whiskers
 */
export function groupScatterByDay(rows, { isFilled, dayOf, active }) {
  const filled = [];
  const hollow = [];
  for (const r of rows) {
    if (isFilled(r)) filled.push(r);
    else hollow.push(r);
  }
  if (!active) return { filled, singleHollow: hollow, whiskers: [] };

  const byDay = new Map();
  for (const r of hollow) {
    const day = dayOf(r);
    let group = byDay.get(day);
    if (!group) {
      group = [];
      byDay.set(day, group);
    }
    group.push(r);
  }

  const singleHollow = [];
  const whiskers = [];
  for (const [day, group] of byDay) {
    if (group.length === 1) {
      singleHollow.push(group[0]);
      continue;
    }
    const times = group
      .map(r => (r.t instanceof Date ? r.t.getTime() : new Date(r.t).getTime()))
      .filter(Number.isFinite);
    const caps = finiteNumbers(group, r => r.plafond);
    if (!times.length || !caps.length) continue;
    // When `usd` exists (dollars or tokens mode), never fall back to `plafond` which may be in tokens.
    const usds = finiteNumbers(group, r => ('usd' in r ? r.usd : r.plafond));
    const outputs = finiteNumbers(group, r => r.sortie);
    const pcts = finiteNumbers(group, r => r.pct);
    const capStat = boundsAndMedian(caps);
    const usdStat = boundsAndMedian(usds);
    const outputStat = boundsAndMedian(outputs);
    whiskers.push({
      day,
      t: new Date(Math.round((Math.min(...times) + Math.max(...times)) / 2)),
      count: group.length,
      min: capStat.min,
      max: capStat.max,
      median: capStat.median,
      minUsd: usdStat.min,
      maxUsd: usdStat.max,
      medUsd: usdStat.median,
      minOutput: outputStat.min,
      maxOutput: outputStat.max,
      medOutput: outputStat.median,
      medPct: pcts.length ? Math.round(sortedMedian(pcts)) : null,
    });
  }
  whiskers.sort((a, b) => a.t.getTime() - b.t.getTime());
  return { filled, singleHollow, whiskers };
}

/**
 * Sums cache rebuilds per thread and per cause over the selected period.
 * @param {Object} ctx page context
 * @returns {Map<string, Map<string, { cout: number, jetons: number, count: number }>> | null} nested totals, or null
 */
export function computeRebuildsSum(ctx) {
  const rebuildsTable = ctx.table('reconstructions');
  if (rebuildsTable.status !== 'ok') return null;
  const sum = new Map(labels.THREADS.map(f => [
    f,
    new Map(['total', ...labels.CAUSES].map(c => [c, { cout: 0, jetons: 0, count: 0 }])),
  ]));
  for (const r of inPeriod(rebuildsTable.data, ctx.period, 'jour', ctx.lastDay())) {
    const thread = labels.empty(r.fil) ? 'principal' : r.fil;
    const acc = sum.get(thread)?.get(r.cause);
    if (acc) {
      acc.cout += Number(r.cout);
      acc.jetons += Number(r.jetons);
      acc.count += Number(r.nombre);
    }
  }
  return sum;
}

export function formatRebuildsShare(ctx) {
  const sum = computeRebuildsSum(ctx);
  if (!sum) return '—';
  const field = ctx.field();
  const sep = LANGUAGES[ctx.lang].sep;
  const losses = lossCauses();
  const inTokens = field === 'jetons', { tokens, lostTokens } = labels.PHRASES[ctx.lang];
  // Losses = all causes except compaction (whose summary write remains unavoidable).
  return labels.THREADS.map(thread => {
    const threadSums = sum.get(thread);
    const total = threadSums.get('total')[field];
    const lost = losses.reduce((n, c) => n + threadSums.get(c)[field], 0);
    const compact = threadSums.get('compactage')[field];
    if (!total) return `${labels.thread(thread)}${sep}—`;
    const lostWords = inTokens ? lostTokens(lost) : tr('rec.perdus');
    const compactAmount = ctx.fmt(compact) + (inTokens ? ` ${tokens(compact)}` : '');
    const lostPart = `${ctx.fmt(lost)} ${lostWords} (${ctx.pct(lost / total)} ${tr('rec.part')})`;
    const compactPart = compact ? ` + ${compactAmount} ${tr('rec.compact')}` : '';
    return `${labels.thread(thread)}${sep}${lostPart}${compactPart}`;
  }).join(' · ');
}

function compareBinary(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function tableRows(tables, name) {
  const entry = tables?.[name];
  if (Array.isArray(entry)) return entry;
  if (entry && entry.status === 'ok' && Array.isArray(entry.data)) return entry.data;
  return [];
}

/**
 * Builds deterministic pseudonymization across the full dataset (`projets`, falling back to `sessions` for any folder
 * absent from `projets`) so "Folder 1" always refers to the same folder when changing periods.
 * @param {Object} tables dataset tables
 * @returns {Map<string, number>} folder name to 1-based anonymous rank
 */
export function buildFolderAnonymity(tables) {
  const totals = new Map();
  const add = (rawName, cout, jetons) => {
    if (rawName == null || String(rawName) === '') return;
    const name = String(rawName);
    const acc = totals.get(name) ?? { cout: 0, jetons: 0 };
    acc.cout += Number(cout) || 0;
    acc.jetons += Number(jetons) || 0;
    totals.set(name, acc);
  };
  for (const r of tableRows(tables, 'projets')) add(r?.projet, r?.cout, r?.jetons);
  const seenInProjects = new Set(totals.keys());
  for (const r of tableRows(tables, 'sessions')) {
    const name = r?.projet == null ? '' : String(r.projet);
    if (name && !seenInProjects.has(name)) add(name, r?.cout, r?.jetons);
  }
  const sorted = [...totals.entries()].sort((a, b) => (
    (b[1].cout - a[1].cout)
    || (b[1].jetons - a[1].jetons)
    || compareBinary(a[0], b[0])
  ));
  const ranks = new Map();
  sorted.forEach(([name], i) => { ranks.set(name, i + 1); });
  return ranks;
}

const NUMERIC_FIELDS = ['appels', 'sousAgents', 'ctxMax', 'cout', 'jetons', 'partSousAgents', 'totalJetons'];

/**
 * Normalizes a value for case-insensitive search (formatted dates contain non-breaking spaces, which nobody types).
 * @param {unknown} v field value
 * @returns {string} lowercased string with standard spaces
 */
const forSearch = v => String(v ?? '').toLowerCase().replace(/\s/g, ' ');

/**
 * Filters sessions by period then text, folder and model before cutting to the top 30 largest sessions,
 * then applies the current sort (on full `matching` for CSV, and on top 30 for the table).
 * @param {Object[]} rows session rows
 * @param {{
 *   period?: string,
 *   lastDay?: string,
 *   filter?: { text?: string, project?: string, model?: string },
 *   sort?: { field: string, dir: number },
 *   keep?: string,
 *   locale?: string,
 *   folderName?: (v: unknown) => string,
 *   modelName?: (v: unknown) => string,
 *   displayedDate?: (r: Object) => string,
 * }} [opts={}] filtering and sorting options
 * @returns {{
 *   displayed: Object[],
 *   matching: Object[],
 *   filteredTotal: number,
 *   periodTotal: number,
 *   projects: string[],
 *   models: string[],
 *   filterActive: boolean,
 * }} filtered table slice, full matching list and filter metadata
 */
export function filterSessions(rows, {
  period,
  lastDay,
  filter = {},
  sort = { field: 'cout', dir: -1 },
  keep = 'cout',
  locale = LANGUAGES[labels.lang]?.locale,
  folderName = x => String(x ?? ''),
  modelName = x => String(x ?? ''),
  displayedDate = r => r.debut,
} = {}) {
  const inThePeriod = sessionsInPeriod(rows, period, lastDay);
  const text = forSearch(filter?.text).trim();
  const project = String(filter?.project ?? '');
  const model = String(filter?.model ?? '');
  const filterActive = Boolean(text || project || model);

  const projectSet = new Set();
  const modelSet = new Set();
  for (const r of inThePeriod) {
    if (r.projet != null && String(r.projet) !== '') projectSet.add(String(r.projet));
    if (r.modele != null && String(r.modele) !== '') modelSet.add(String(r.modele));
  }
  // Keep the selected value even if absent from the new period so the user sees 0 and can clear it.
  if (project) projectSet.add(project);
  if (model) modelSet.add(model);
  const compareProject = (a, b) => folderName(a).localeCompare(folderName(b), locale, { numeric: true });
  const compareModel = (a, b) => modelName(a).localeCompare(modelName(b), locale);
  const projects = [...projectSet].sort(compareProject);
  const models = [...modelSet].sort(compareModel);

  const matching = inThePeriod.filter(r => {
    if (project && String(r.projet ?? '') !== project) return false;
    if (model && String(r.modele ?? '') !== model) return false;
    if (text) {
      const fields = [r.session, folderName(r.projet), modelName(r.modele), displayedDate(r)];
      if (!fields.some(v => forSearch(v).includes(text))) return false;
    }
    return true;
  });

  // Top 30 largest in the displayed unit; ties break on the other unit, and unknown values rank below known ones.
  const [first, second] = keep === 'jetons' ? ['jetons', 'cout'] : ['cout', 'jetons'];
  const diff = (a, b, f) => {
    const va = numberOrNull(a[f]), vb = numberOrNull(b[f]);
    if (va === vb) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    return vb - va;
  };
  const bySize = matching.slice().sort((a, b) => diff(a, b, first) || diff(a, b, second));

  const field = sort?.field ?? 'cout';
  const dir = sort?.dir ?? -1;
  const isNumber = NUMERIC_FIELDS.includes(field);
  const compare = (a, b) => {
    if (isNumber) {
      const va = numberOrNull(a[field]), vb = numberOrNull(b[field]);
      if (va === vb) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return (va - vb) * dir;
    }
    if (field === 'projet') {
      return folderName(a.projet).localeCompare(folderName(b.projet), locale, { numeric: true }) * dir;
    }
    return String(a[field] ?? '').localeCompare(String(b[field] ?? ''), locale) * dir;
  };
  const allSorted = bySize.slice().sort(compare);
  const displayed = bySize.slice(0, 30).sort(compare);

  return {
    displayed,
    matching: allSorted,
    filteredTotal: matching.length,
    periodTotal: inThePeriod.length,
    projects,
    models,
    filterActive,
  };
}

export function formatSessionsCount({ displayed, filteredTotal, periodTotal, filterActive }, ctx) {
  if (!periodTotal) return '';
  const word = periodTotal <= 1 ? tr('sessions.compte.un') : tr('sessions.compte.pluriel');
  if (!filterActive) {
    if (displayed.length < periodTotal) return `${ctx.int(displayed.length)} / ${ctx.int(periodTotal)} ${word}`;
    return `${ctx.int(periodTotal)} ${word}`;
  }
  if (displayed.length < filteredTotal) {
    return `${ctx.int(displayed.length)} / ${ctx.int(filteredTotal)} (${ctx.int(periodTotal)} ${word})`;
  }
  return `${ctx.int(filteredTotal)} / ${ctx.int(periodTotal)} ${word}`;
}

const CSV_FORMULA_RE = /^[\s\u00A0]*[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection (Excel / LibreOffice / Sheets) on any string,
 * while keeping real finite numbers (including negative ones) usable in a spreadsheet.
 * @param {unknown} text cell value
 * @returns {string} formula-safe string
 */
export function neutralizeCsvFormula(text) {
  if (text == null) return '';
  if (typeof text === 'number') return Number.isFinite(text) ? String(text) : '';
  const raw = String(text);
  return CSV_FORMULA_RE.test(raw) ? `'${raw}` : raw;
}

export function csvCell(value) {
  if (value == null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  const text = neutralizeCsvFormula(String(value));
  if (/[,;"\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function encodeCsv(headers, rows) {
  return [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
}

function csvNumber(value) {
  if (labels.empty(value) || typeof value === 'boolean') return '';
  const n = Number(value);
  return Number.isFinite(n) ? n : '';
}

function withCtxLang(ctx, fn) {
  const target = ctx?.lang;
  if (!target || target === labels.lang || !Object.hasOwn(LANGUAGES, target)) return fn();
  const prevLang = labels.lang;
  const prevFormats = labels.formats;
  labels.lang = target;
  labels.formats = LANGUAGES[target];
  try {
    return fn();
  } finally {
    labels.lang = prevLang;
    labels.formats = prevFormats;
  }
}

export function buildCapCsv(ctx) {
  return withCtxLang(ctx, () => {
    const fileName = tr('csv.fichier.plafond');
    const headers = [
      tr('csv.col.semaine'),
      tr('tip.forfait'),
      tr('tip.100'),
      tr('csv.col.consomme'),
      tr('csv.col.horsPC'),
      tr('csv.col.pctFin'),
      tr('csv.col.plafond'),
      tr('csv.col.plafondSortie'),
      tr('csv.col.consommeSortie'), // last so existing spreadsheets keep their column positions
    ];
    const table = ctx.table?.('plafondsHebdo');
    const rawRows = table?.status === 'ok'
      ? weeksInPeriod(table.data, ctx.period, 'semaine', ctx.lastDay?.())
      : [];
    const rows = rawRows.map(r => [
      r.semaine ?? '',
      rowPlan(r),
      labels.weeklyStatus(r),
      csvNumber(r.consomme),
      csvNumber(r.horsEstime),
      csvNumber(r.pctFin),
      csvNumber(r.plafond),
      csvNumber(r.sortie),
      csvNumber(r.consommeSortie),
    ]);
    return { fileName, content: encodeCsv(headers, rows), rowCount: rows.length };
  });
}

export function buildFableCapCsv(ctx) {
  return withCtxLang(ctx, () => {
    const fileName = tr('csv.fichier.fable');
    const headers = [
      tr('csv.col.fenetre'),
      tr('tip.100.fable'),
      tr('csv.col.consomme'),
      tr('csv.col.plafond'),
      tr('csv.col.plafondSortie'),
    ];
    const table = ctx.table?.('plafondsFable');
    const rawRows = table?.status === 'ok'
      ? weeksInPeriod(table.data, ctx.period, 'semaine', ctx.lastDay?.())
      : [];
    const rows = rawRows.map(r => [
      r.semaine ?? '',
      labels.fableStatus(r),
      csvNumber(r.consomme),
      csvNumber(r.plafond),
      csvNumber(r.sortie),
    ]);
    return { fileName, content: encodeCsv(headers, rows), rowCount: rows.length };
  });
}
