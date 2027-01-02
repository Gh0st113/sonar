// Consistency checks on exported tables: called at the end of exporter, tested by checks.test.mjs.
// Goal: give the update runner a crisp signal ("CHECKS: OK" or a detailed list) instead of letting it eyeball numbers,
// and keep fix sessions short (each anomaly arrives already described).
// Two levels:
//   anomalies = certain inconsistency (a computation or datum is wrong) -> fix in aggregate/export;
//   toVerify  = implausible value or missing readings -> may be real, inspect before relying on it.
// Pure: no writes, no disk access; `now` passed as parameter for tests.
import {
  COUNTERS as ANTIGRAVITY_COUNTERS, TYPE_COSTS, tokensOf, SUFFIX as ANTIGRAVITY_SUFFIX, SIZES,
} from './aggregates-antigravity.mjs';
import { BUCKETS } from './aggregates.mjs';
import { resetSplitsFable, resetSplitsWeekly } from './settings.mjs';
import { createCycle, DEFAULT_CYCLE } from './week.mjs';
import { HOUR_MS, WEEK_MS, iso, parisDay } from './time.mjs';

/**
 * Fields allowed to be null (impossible estimate, missing timestamp in a legacy `donnees.json`, or state-specific
 * `plafondsHebdo` / `plafonds5h` columns); every other numeric field must be finite.
 */
const ALLOWED_NULLS = new Set([
  'genereLe',
  'plafond', 'sortie', 'pctFin', 'horsEstime', 'pct', 'fourchetteMin', 'fourchetteMax',
  'resetNote', 'coupeePremier', 'coupeeDepuis', 'indicatifDe', 'indicatifA', 'forfait',
  'promo', 'multiplicateur', 'plafondBase', 'borneBasse', 'borneBasseSortie',
  'depuisReset', 'consommeDepuis', 'sortieDepuis', 'pctDepuis', 'horsDepuis', 'plafondDepuis',
  'plafondDepuisSortie',
]);
/**
 * Returns the cap comparable across weeks or slopes (outside promotion, `lib/promotions.mjs`) so a 2x promotion does
 * not trip the upper plausibility bound or skew the plan median.
 * @param {Object} r weekly cap or slope row
 * @returns {number | null} base cap outside promotion
 */
const withoutPromo = r => r.plafondBase ?? r.plafond;
/** States of `plafondsHebdo` (`lib/weekly.mjs`); `page/labels.js` turns them into sentences (same list: `STATES`). */
export const WEEKLY_STATES = ['atteint', 'plein', 'depasse', 'projete', 'enCours', 'pasAtteint', 'reset'];
/**
 * Checks whether a row represents a reached limit or a 100% reading (same predicate as `labels.isReached` in the page).
 * @param {Object} r weekly cap row
 * @returns {boolean} true if state is `'atteint'` or `'plein'`
 */
const reachedOrFull = r => r.etat === 'atteint' || r.etat === 'plein';
/**
 * Plausibility band for a weekly cap or slope ($ per 100%): between half and double the median of non-silence slopes,
 * checked only on the last 2 weeks (older history may have known explained cases).
 */
const BAND = [0.5, 2];
/** Hours after which a stale weekly reading triggers a check while this PC spent today. */
const SONAR_SILENT_H = 24;

const sum = (rows, k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
/**
 * Rounding tolerance for a sum of `n` cent-rounded values: random walk of step <= 0.5c (spread in `sqrt(n)`), plus 2c
 * for small `n`.
 * @param {number} n number of summed rows
 * @returns {number} allowed dollar discrepancy
 */
export const tolerance = n => Math.ceil(Math.sqrt(n)) * 0.005 + 0.02;
/** Half-cent tolerance covering IEEE-754 float noise and a possibly pre-rounded `total.cout` in tests. */
const EXACT_TOL = 0.005;
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const fmt = n => String(Math.round(n * 100) / 100);
const median = xs => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null;
};
/**
 * Parses `"YYYY-MM-DDTHH:MM"` export timestamps as UTC (without `"Z"`), or full ISO timestamps as-is.
 * @param {string} s timestamp string
 * @returns {number} epoch milliseconds, or `NaN`
 */
const utcDate = s => {
  if (typeof s !== 'string') return NaN;
  return Date.parse(/T\d\d:\d\d$/.test(s) ? s + ':00Z' : s);
};
const compareDates = (a, b) => {
  const ta = Date.parse(a), tb = Date.parse(b);
  if (Number.isNaN(ta) && Number.isNaN(tb)) return 0;
  if (Number.isNaN(ta)) return 1;
  if (Number.isNaN(tb)) return -1;
  return ta - tb;
};
/**
 * Formats an ISO instant as `"MM-DD HH:MM"` UTC (normalized to UTC if the string carries an offset).
 * @param {string} s ISO timestamp
 * @returns {string} formatted UTC date-time
 */
const mmdd = s => {
  const ms = Date.parse(s);
  const u = Number.isFinite(ms) ? iso(ms) : s;
  return `${u.slice(5, 10)} ${u.slice(11, 16)}`;
};
/**
 * Finds the chosen segment of a split week (`coupeeDepuis`, UTC ISO to the minute) in `segmentsHebdo`.
 * @param {Object} d `donnees.json` data
 * @param {Object} r `plafondsHebdo` row
 * @returns {Object | null} matching segment, or null
 */
const chosenSegment = (d, r) =>
  (d.segmentsHebdo ?? []).find(s => s.semaine === r.semaine && s.debut.slice(0, 16) === r.coupeeDepuis) ?? null;
const chosenFableSegment = (d, r) => (d.segmentsFable ?? [])
  .find(s => s.debutFenetre.slice(0, 16) === r.debutFenetre && s.debut.slice(0, 16) === r.coupeeDepuis) ?? null;

/**
 * Returns the plan label active for a week: the latest entry whose week <= `week`, or `''` if none (unknown). Used by
 * `weekly.mjs` (`forfait` column of `plafondsHebdo`) and `checks.mjs`.
 * @param {Object[]} entries exported `forfaits` rows (`{ semaine, forfait }`) or `parsePlans` output
 *   (`{ week, plan }`), sorted by date
 * @param {string} week plan week start `"YYYY-MM-DD"`
 * @returns {string} plan label, or `''` when unknown
 */
export const planOf = (entries, week) => entries.reduce(
  (p, e) => ((e.week ?? e.semaine) <= week ? (e.plan ?? e.forfait) : p), '',
);

/** Tables whose costs are rounded to the millionth (`tables.mjs`): their sum matches the total directly. */
const PER_MILLIONTH = new Set(['details', 'heures']);

/**
 * Extracts unrounded raw costs of a table from `donnees.json`, or null if absent or incomplete (caller falls back to
 * `tolerance(n)`).
 * @param {Object} d `donnees.json` data
 * @param {string} name export table name
 * @returns {number[] | null} raw row costs, or null
 */
function rawTableCosts(d, name) {
  if (name === 'jours') return isObject(d.parJour) ? Object.values(d.parJour).map(r => r?.cout) : null;
  if (name === 'semaines') return isObject(d.parSemaine) ? Object.values(d.parSemaine).map(r => r?.cout) : null;
  if (name === 'mois') {
    if (!isObject(d.parJour)) return null;
    const byMonth = new Map();
    for (const [day, r] of Object.entries(d.parJour)) {
      if (!Number.isFinite(r?.cout)) return null;
      const m = day.slice(0, 7);
      byMonth.set(m, (byMonth.get(m) ?? 0) + r.cout);
    }
    return [...byMonth.values()];
  }
  if (name === 'projets' || name === 'modeles') {
    const src = name === 'projets' ? d.jourProjet : d.jourModeleTotal;
    if (!isObject(src)) return null;
    const days = Object.values(src);
    return days.every(isObject) ? days.flatMap(day => Object.values(day).map(r => r?.cout)) : null;
  }
  if (name === 'sessions') return Array.isArray(d.sessions) ? d.sessions.map(r => r?.cout) : null;
  if (name === 'types') {
    if (!isObject(d.parJour)) return null;
    return Object.values(d.parJour).flatMap(r => [r?.coutLecture, r?.coutEcriture, r?.coutSortie, r?.coutEntree]);
  }
  return null;
}

/**
 * Computes the expected cost sum and tolerance for a table. When raw costs exist in `d`, adjusts `total.cout` by the
 * exact signed rounding delta of source rows to avoid false positives on biased rounding while tightening tolerance to
 * `$0.005`.
 * @param {Object} d `donnees.json` data
 * @param {string} name export table name
 * @param {number} rawTotal unrounded `total.cout`
 * @param {number} rowCount number of rows in the exported table
 * @returns {{ expected: number, limit: number }} expected sum and allowed discrepancy
 */
function referenceCost(d, name, rawTotal, rowCount) {
  if (PER_MILLIONTH.has(name)) return { expected: rawTotal, limit: EXACT_TOL + rowCount * 5e-7 };
  const costs = rawTableCosts(d, name);
  if (!costs || !costs.every(Number.isFinite)) return { expected: rawTotal, limit: tolerance(rowCount) };
  const roundingDelta = costs.reduce((s, c) => s + (Math.round(100 * c) / 100 - c), 0);
  return { expected: rawTotal + roundingDelta, limit: EXACT_TOL };
}

/**
 * Runs consistency and plausibility checks on Claude Code exported tables against `donnees.json`.
 * @param {Object} d contents of `donnees.json`
 * @param {Object} tables exported Claude Code tables
 * @param {Object} [options] check context
 * @param {number} [options.now=Date.now()] reference timestamp in ms
 * @param {string[]} [options.groups=[]] model series keys expected in `semaines` and `mois`
 * @param {Object} [options.cycle] weekly reset cycle (defaults to `DEFAULT_CYCLE`)
 * @param {(ts: number | string) => string} [options.weekStart] week-start resolver (defaults to `cycle`)
 * @param {string} [options.timeZone='Europe/Paris'] calendar day time zone
 * @returns {{ anomalies: string[], toVerify: string[] }} hard anomalies and items to inspect
 */
export function checkData(d, tables, {
  now = Date.now(), groups = [], cycle, weekStart = createCycle(cycle ?? DEFAULT_CYCLE).weekStart,
  timeZone = 'Europe/Paris',
} = {}) {
  const anomalies = [], toVerify = [];
  const t = d.total ?? {}, total = t.cout;
  // Without a valid total, every sum comparison would silently pass (NaN > x is false)
  if (!Number.isFinite(total))
    return { anomalies: [`donnees.json total.cout = ${total}: sum checks impossible`], toVerify };
  for (const k of ['appels', 'entree', 'ecritureCache', 'lectureCache', 'sortie'])
    if (!Number.isFinite(t[k]))
      anomalies.push(`donnees.json total.${k} = ${t[k]}: call and token checks skewed`);

  // 1. Values: no NaN, no Infinity, no null outside estimation fields; counters never negative
  const checkValues = (name, r) => {
    for (const [k, v] of Object.entries(r)) {
      if (typeof v === 'number' && !Number.isFinite(v)) anomalies.push(`${name}.${k} = ${v} (not a finite number)`);
      if (v === null && !ALLOWED_NULLS.has(k)) anomalies.push(`${name}.${k} = null (non-estimated field)`);
      if (['cout', 'appels', 'jetons', 'consomme', 'sousAgents'].includes(k) && typeof v === 'number' && v < 0)
        anomalies.push(`${name}.${k} = ${v} (negative)`);
    }
  };
  for (const [name, rows] of Object.entries(tables)) rows.forEach((r, i) => checkValues(`${name}[${i}]`, r));
  for (const r of tables.sessions ?? []) {
    if (typeof r.sousAgents === 'number' && typeof r.jetons === 'number' && r.sousAgents > r.jetons) {
      anomalies.push(`session ${r.session}: sousAgents (${r.sousAgents}) > jetons (${r.jetons})`);
    }
  }

  // 2. Every table partitioning the total must sum back to the same total: cost, calls, tokens
  const tTotal = { cout: total, appels: t.appels, jetons: t.entree + t.ecritureCache + t.lectureCache + t.sortie };
  const SPLITS = {
    jours: ['cout', 'appels', 'jetons'], semaines: ['cout', 'appels', 'jetons'], mois: ['cout', 'appels', 'jetons'],
    projets: ['cout', 'appels', 'jetons'], modeles: ['cout', 'appels', 'jetons'],
    sessions: ['cout', 'appels', 'jetons'], types: ['cout', 'jetons'], contexte: ['appels'],
    details: ['cout', 'appels', 'jetons'], heures: ['cout', 'appels', 'jetons'],
  };
  for (const [name, fields] of Object.entries(SPLITS)) {
    // Added after the other tables (#152): checked only when present in the export
    if (PER_MILLIONTH.has(name) && !tables[name]) continue;
    const rows = tables[name] ?? [];
    for (const k of fields) {
      const missing = rows.filter(r => typeof r[k] !== 'number').length;
      if (missing) { anomalies.push(`"${name}": ${missing} row(s) missing numeric ${k}`); continue; }
      const s = sum(rows, k);
      // Cent-rounded costs: reference adjusted by raw costs when available, else sqrt(n) walk;
      // calls and tokens are exact integers
      const { expected, limit } = k === 'cout'
        ? referenceCost(d, name, tTotal.cout, rows.length)
        : { expected: tTotal[k], limit: 0 };
      if (Math.abs(s - expected) > limit) {
        const read = k === 'cout' ? `$${fmt(s)}` : s;
        const ref = k === 'cout' ? `$${fmt(expected)}` : expected;
        anomalies.push(`sum of ${k} in "${name}" = ${read} != total ${ref}`);
      }
    }
  }

  // 2b. Per-model detail: its breakdowns (token types, context sizes) must match the row
  for (const r of tables.details ?? []) {
    const label = `detail ${r.jour}, ${r.modele}`;
    const parts = r.coutEntree + r.coutEcriture + r.coutLecture + r.coutSortie;
    // Negated comparison: a missing column yields NaN, which must not pass as equal
    if (!(Math.abs(parts - r.cout) <= 1e-5)) anomalies.push(`${label}: types = $${fmt(parts)} != cost $${fmt(r.cout)}`);
    const sizes = BUCKETS.reduce((s, bucket) => s + r[bucket], 0);
    if (sizes !== r.appels) anomalies.push(`${label}: context sizes = ${sizes} != ${r.appels} calls`);
  }

  // 3. Per week and per month: model group columns (cost and tokens) must match the row
  for (const r of tables.semaines ?? []) {
    const sc = groups.reduce((s, g) => s + (r[g] ?? 0), 0), st = groups.reduce((s, g) => s + (r['j' + g] ?? 0), 0);
    if (Math.abs(sc - r.cout) > tolerance(groups.length))
      anomalies.push(`week ${r.debut}: groups = $${fmt(sc)} != cost $${fmt(r.cout)}`);
    if (Math.abs(st - r.jetons) > groups.length)
      anomalies.push(`week ${r.debut}: group tokens = ${st} != ${r.jetons}`);
  }
  for (const r of tables.mois ?? []) {
    const sc = groups.reduce((s, g) => s + (r[g] ?? 0), 0), st = groups.reduce((s, g) => s + (r['j' + g] ?? 0), 0);
    if (Math.abs(sc - r.cout) > tolerance(groups.length))
      anomalies.push(`month ${r.mois}: groups = $${fmt(sc)} != cost $${fmt(r.cout)}`);
    if (Math.abs(st - r.jetons) > groups.length)
      anomalies.push(`month ${r.mois}: group tokens = ${st} != ${r.jetons}`);
  }

  // 4. Models: unpriced (counted as $0). A model outside GROUPS gets its own series automatically: no longer an anomaly
  for (const [m, v] of Object.entries(d.parModele ?? {})) {
    if (!(d.tarifs && Object.hasOwn(d.tarifs, m)))
      anomalies.push(`model "${m}" has no price in tarifs.json or lib/prices.mjs (counted as $0)`);
    else if (v.appels > 0 && !(v.cout > 0))
      anomalies.push(`model "${m}": ${v.appels} calls for $${v.cout} (zero or unreadable price)`);
  }

  // 5. Weekly comparison: same weeks as "semaines", same spent amount, state consistent with its columns
  // Plan-change weeks ("forfaits" table): their cap is indicative, their slopes are excluded from check 6
  const entries = tables.forfaits ?? [];
  const changed = new Set(entries.filter(e => e.changement === true).map(e => e.semaine));
  const weekly = tables.plafondsHebdo ?? [], byStart = new Map((tables.semaines ?? []).map(s => [s.debut, s]));
  const wH = weekly.map(r => r.semaine).join(), wS = [...byStart.keys()].join();
  if (wH !== wS)
    anomalies.push(`weekly comparison weeks (${weekly.length}) != "semaines" weeks (${byStart.size})`);
  // One counter, either a whole week or a week part; refCost: what it counted
  const checkCounter = (name, r, refCost) => {
    if (r.horsEstime != null && r.pctFin != null && r.horsEstime > r.pctFin)
      anomalies.push(`${name}: ${fmt(r.horsEstime)} off-PC pts > ${r.pctFin}% reached`);
    if (r.pct != null && r.pctFin != null && Number(r.pct) !== Number(r.pctFin))
      anomalies.push(`${name}: pct = ${r.pct}, pctFin = ${r.pctFin}`);
    // A displayed cap must cover what has already been spent (otherwise the projection is contradicted)
    if (r.plafond != null && !reachedOrFull(r) && refCost > r.plafond + 0.01)
      anomalies.push(`${name}: spent $${fmt(refCost)} > cap $${fmt(r.plafond)} without state "depasse"`);
  };
  // Parts of a split week or split Fable window: each is a counter, and their sum equals the whole, excluding Fable
  // credits (already outside a Fable window's spent). Absent from exports older than this field.
  const checkParts = (whole, r) => {
    if (!r.parties) return;
    if ((r.coupeeDepuis != null) !== (r.parties.length > 0))
      anomalies.push(`${whole}: coupeeDepuis = ${r.coupeeDepuis}, ${r.parties.length} part(s)`);
    if (!r.parties.length) return;
    r.parties.forEach((p, i) => {
      const name = `${whole}, part ${i + 1}`;
      checkValues(name, p);
      if (!WEEKLY_STATES.includes(p.etat)) anomalies.push(`${name}: unknown state "${p.etat}"`);
      checkCounter(name, p, p.consomme);
    });
    const cost = sum(r.parties, 'consomme'), expected = r.consomme - (r.coutCredits ?? 0);
    if (Math.abs(cost - expected) > tolerance(r.parties.length))
      anomalies.push(`${whole}: sum of parts $${fmt(cost)} != spent $${fmt(expected)}`);
    const output = sum(r.parties, 'consommeSortie'), expectedTokens = r.consommeSortie - (r.sortieCredits ?? 0);
    if (output !== expectedTokens)
      anomalies.push(`${whole}: sum of parts ${output} output tokens != ${expectedTokens}`);
  };
  for (const r of weekly) {
    // Fields read directly: no status sentence to parse (single source, the page formatter builds sentences from them)
    if (!WEEKLY_STATES.includes(r.etat)) {
      anomalies.push(`week ${r.semaine}: unknown state "${r.etat}" (expected: ${WEEKLY_STATES.join(', ')})`);
      continue;
    }
    if ((r.etat === 'reset') !== (r.resetNote != null))
      anomalies.push(`week ${r.semaine}: state ${r.etat} and resetNote = ${r.resetNote}`);
    // Indicative flag: only on plan-change weeks
    const indicative = r.indicatifA != null;
    if (changed.has(r.semaine) && !indicative)
      anomalies.push(`week ${r.semaine}: plan change missing indicative cap flag (indicatifA empty)`);
    if (!changed.has(r.semaine) && indicative)
      anomalies.push(`week ${r.semaine}: indicative cap flag outside a plan-change week`);
    // Compatibility with older on-disk exports lacking the forfait column: checked only when present
    if (r.forfait !== undefined && (r.forfait || null) !== (planOf(entries, r.semaine) || null))
      anomalies.push(`week ${r.semaine}: plan "${r.forfait}" != "${planOf(entries, r.semaine) || null}"`);
    const s = byStart.get(r.semaine);
    if (s && Math.abs(s.cout - r.consomme) > 0.01)
      anomalies.push(`week ${r.semaine}: spent $${fmt(r.consomme)} != week cost $${fmt(s.cout)}`);
    // Week split by an exact reset: compare against the chosen segment's cost (segmentsHebdo), not the whole week
    const split = r.coupeeDepuis != null, seg = split ? chosenSegment(d, r) : null;
    if (split && !seg)
      anomalies.push(`week ${r.semaine}: chosen segment (${r.coupeeDepuis}) missing from segmentsHebdo`);
    // Fable credits (#135): included in spent, excluded from cap
    checkCounter(`week ${r.semaine}`, r, split && seg ? seg.cout : r.consomme - (r.coutCredits ?? 0));
    checkParts(`week ${r.semaine}`, r);
  }
  // Current-week gauge, since week start or last reset: % between 0 and 100 including off-PC points, and cap (when
  // known) at least equal to what has already been spent
  for (const r of weekly) {
    if (r.pctDepuis == null) continue;
    if (!(r.pctDepuis >= 0 && r.pctDepuis <= 100))
      anomalies.push(`week ${r.semaine}: ${r.pctDepuis}% since reset, outside 0 to 100`);
    if (r.horsDepuis != null && r.horsDepuis > r.pctDepuis)
      anomalies.push(`week ${r.semaine}: ${fmt(r.horsDepuis)} off-PC pts > ${fmt(r.pctDepuis)}% since reset`);
    const spent = r.consommeDepuis ?? r.consomme - (r.coutCredits ?? 0);
    if (r.plafondDepuis != null && spent > r.plafondDepuis + 0.01) {
      anomalies.push(`week ${r.semaine}: since reset, spent $${fmt(spent)} > cap $${fmt(r.plafondDepuis)}`);
    }
  }
  const currentWeekStart = weekStart(now);
  // Empty export (fresh install): nothing to compare
  if (weekly.length && weekly.at(-1).semaine !== currentWeekStart)
    anomalies.push(`last comparison week = ${weekly.at(-1).semaine}, current week = ${currentWeekStart}`);

  // 5b. Weekly Fable caps (when provided by the source): known states and spent <= cap consistency
  for (const r of tables.plafondsFable ?? []) {
    if (!WEEKLY_STATES.includes(r.etat)) {
      anomalies.push(`Fable window ${r.semaine}: unknown state "${r.etat}" (expected: ${WEEKLY_STATES.join(', ')})`);
      continue;
    }
    const split = r.coupeeDepuis != null;
    const seg = split ? chosenFableSegment(d, r) : null;
    if (split && Array.isArray(d.segmentsFable) && !seg)
      anomalies.push(`Fable window ${r.semaine}: chosen segment (${r.coupeeDepuis}) missing from segmentsFable`);
    checkCounter(`Fable window ${r.semaine}`, r, split && seg ? seg.cout : r.consomme);
    checkParts(`Fable window ${r.semaine}`, r);
  }

  // 6. Plausibility (last 2 weeks only): caps and slopes within the band around the median of slopes
  const slopes = tables.pentes ?? [];
  slopes.forEach((p, i) => {
    if (!Number.isFinite(utcDate(p.debut)))
      anomalies.push(`pentes[${i}]: invalid start date (${p.debut})`);
    if (!(p.ecart >= 8) || !(p.heures > 0) || !(p.plafond > 0))
      anomalies.push(
        `pentes[${i}] (${p.debut}): gap ${p.ecart}, ${p.heures}h, $${p.plafond}`
        + ' (expected: gap >= 8, duration and cap > 0)',
      );
  });
  // Median PER PLAN: non-silence slopes, excluding plan-change weeks. Without "forfaits" table, a single group ("")
  const byPlan = new Map();
  for (const p of slopes) {
    const startMs = utcDate(p.debut);
    if (!Number.isFinite(startMs)) continue;
    const week = weekStart(startMs), plan = planOf(entries, week);
    // Case-insensitive key: "Pro" then "pro" (same plan, no change) form one group
    const key = plan.toLowerCase();
    if (!p.silence && !changed.has(week)) byPlan.set(key, [...(byPlan.get(key) ?? []), withoutPromo(p)]);
  }
  const recent = Date.parse(currentWeekStart) - WEEK_MS;
  const outOfBand = (v, what, plan) => {
    const med = median(byPlan.get(plan.toLowerCase()) ?? []);
    if (!med) return; // no slope for this plan: skip check
    const [low, high] = BAND.map(k => k * med), label = plan ? ` for plan "${plan}"` : '';
    if (v < low || v > high)
      toVerify.push(`${what} = $${Math.round(v)}, far from slope median${label}`
        + ` ($${Math.round(med)}; plausible range $${Math.round(low)} to $${Math.round(high)})`);
  };
  for (const r of weekly)
    if (Date.parse(r.semaine) >= recent && r.plafond != null && !changed.has(r.semaine))
      outOfBand(withoutPromo(r), `cap for week ${r.semaine}`, planOf(entries, r.semaine));
  for (const p of slopes) {
    const startMs = utcDate(p.debut);
    if (!Number.isFinite(startMs)) continue;
    const week = weekStart(startMs);
    if (startMs >= recent && !changed.has(week))
      outOfBand(withoutPromo(p), `slope ${p.debut} -> ${p.fin}${p.silence ? ' (silence)' : ''}`, planOf(entries, week));
  }

  // 7. Freshness: recent weekly reading (sonar) if this PC spent today. No "day without data" alert: an idle day is
  // normal and would be noisy.
  const days = tables.jours ?? [], latestDay = days.at(-1), today = parisDay(now, timeZone);
  const readings = (d.projections ?? [])
    .filter(p => p.type === 'hebdo').map(p => Date.parse(p.releve)).filter(Number.isFinite).sort((a, b) => a - b);
  // No reading at all (neither sonar nor rate-limit event): nothing to monitor, no alert
  const age = readings.length ? (now - readings.at(-1)) / HOUR_MS : null;
  if (age != null && latestDay?.jour === today && latestDay.cout > 0 && age > SONAR_SILENT_H)
    toVerify.push(
      `last weekly % reading was ${Math.round(age)}h ago while this PC spent today: sonar silent?`);

  // 8. Undeclared reset ("hebdo" and "fable"): per weekly window, readings sorted by time. A drop is probable between
  // a and b when b <= highest prior reading of the segment - 3 points AND the next reading c too (confirmed drop).
  // 5h windows are excluded: interleaved sources (sonar and rate_limit_event) sometimes oscillate by 3-4 pts in
  // minutes without any reset.
  const declared = d.resetsDeclares ?? { semaines: {}, precis: [] };
  const declaredExact = declared.precis ?? [];
  const byWindow = {};
  for (const p of (d.projections ?? []).filter(p => p.type === 'hebdo' || p.type === 'fable')) {
    (byWindow[`${p.type}|${p.debutFenetre}`] ??= []).push(p);
  }
  for (const list of Object.values(byWindow)) {
    list.sort((x, y) => compareDates(x.releve, y.releve));
    const type = list[0].type;
    const winStartMs = Date.parse(list[0].debutFenetre);
    const week = list[0].debutFenetre.slice(0, 10);
    const winDay = Number.isFinite(winStartMs) ? parisDay(winStartMs, timeZone) : week;
    // Plan-change week (or legacy weekly reset) skipped: the drop comes from the change
    if (type === 'hebdo' && (declared.semaines?.[week] !== undefined || changed.has(week))) continue;
    if (type === 'fable' && (changed.has(week) || (Number.isFinite(winStartMs) && changed.has(weekStart(winStartMs)))))
      continue;
    const splits = type === 'hebdo' ? resetSplitsWeekly : resetSplitsFable;
    const typedResets = declaredExact.filter(p => splits(p.type ?? 'hebdo'));
    const valid = list.filter(p => Number.isFinite(Date.parse(p.releve)));
    const resetTimes = typedResets.map(p => Date.parse(p.quand)).filter(Number.isFinite).sort((x, y) => x - y);
    const winResets = resetTimes.filter(ts => ts >= winStartMs);
    let max = -Infinity, r = 0;
    for (let i = 0; i < valid.length - 1; i++) {
      const b = valid[i], tb = Date.parse(b.releve);
      if (!Number.isFinite(tb)) continue;
      // A declared reset of matching type resets the running maximum after it
      let resetSegment = false;
      while (r < winResets.length && winResets[r] <= tb) {
        r++;
        resetSegment = true;
      }
      if (resetSegment) max = -Infinity;
      if (!Number.isFinite(b.pct)) continue;
      if (i >= 1 && max > -Infinity) {
        const a = valid[i - 1], c = valid[i + 1];
        const ta = Date.parse(a.releve), tc = Date.parse(c.releve);
        if (b.pct <= max - 3 && c.pct <= max - 3 && !resetTimes.some(ts => ts > ta && ts <= tc)) {
          if (type === 'hebdo') {
            toVerify.push(`probable reset between ${mmdd(a.releve)} and ${mmdd(b.releve)} UTC`
              + ` (week of ${week}), not declared in "resets"`);
          } else {
            toVerify.push(`probable reset (Fable) between ${mmdd(a.releve)} and ${mmdd(b.releve)} UTC`
              + ` (window of ${winDay}), not declared in "resets"`);
          }
          break;
        }
      }
      max = Math.max(max, b.pct);
    }
  }

  return { anomalies, toVerify };
}

/** Fields allowed to be null in Antigravity tables ("not provided" or unknown). */
const ANTIGRAVITY_NULLS = new Set([
  ...ANTIGRAVITY_COUNTERS, ...TYPE_COSTS, 'jetons', 'cout', 'modele', 'ctxMax', 'sousAgents', 'genereLe',
  'remise', 'debut',
]);
/**
 * Runs consistency checks on Antigravity tables (#130) separately from Claude Code: null means "not provided", and
 * totals are independent of Claude Code's.
 * @param {Object} d contents of `donnees-antigravity.json`
 * @param {Object} tables exported Antigravity tables
 * @param {string[]} [claudeSessions=[]] short session IDs from `donnees.json` to detect mixed sources
 * @returns {{ anomalies: string[], toVerify: string[] }} hard anomalies and items to inspect
 */
export function checkAntigravity(d, tables, claudeSessions = []) {
  const anomalies = [], toVerify = [];
  const table = name => tables[name + ANTIGRAVITY_SUFFIX] ?? [];
  for (const [name, rows] of Object.entries(tables)) {
    rows.forEach((row, i) => {
      for (const [field, v] of Object.entries(row)) {
        const badNum = typeof v === 'number' && !(Number.isFinite(v) && v >= 0);
        if (badNum || v === undefined || (v === null && !ANTIGRAVITY_NULLS.has(field)))
          anomalies.push(`${name}[${i}].${field} = ${v}`);
      }
    });
  }

  // Every table sums back to the total. A sum with no known value is null, like the total, never 0
  const knownSum = (rows, field) => {
    const known = rows.map(row => row[field]).filter(v => v !== null);
    return known.length ? known.reduce((s, v) => s + v, 0) : null;
  };
  const differs = (rows, field, read, ref) => {
    // Row costs rounded to the millionth; calls and tokens are exact
    const margin = field.startsWith('cout') ? (rows.length + 1) * 1e-6 : 0;
    return (read === null) !== (ref === null) || !(Math.abs(read - ref) <= margin);
  };
  const compare = (name, expected, fields) => fields.forEach(field => {
    const rows = table(name), read = knownSum(rows, field);
    const ref = field === 'jetons' ? tokensOf(expected) : expected[field];
    const empty = !rows.length && !expected.appels;
    if (!empty && differs(rows, field, read, ref))
      anomalies.push(`sum of ${field} in "${name}${ANTIGRAVITY_SUFFIX}" = ${read} != total ${ref}`);
  });
  const fields = ['appels', 'jetons', ...ANTIGRAVITY_COUNTERS];
  const metricFields = [...fields, 'cout', 'coutSuppose', 'appelsSansTarif', 'appelsIncomplets'];
  for (const name of ['jours', 'projets', 'modeles', 'heures', 'sessions']) compare(name, d.total, metricFields);
  compare('modeles', d.total, [...TYPE_COSTS, ...SIZES]);
  compare('compactages', d.compactages, fields);

  // Per-model detail: its breakdowns (token types, context sizes) must match the row
  for (const r of table('modeles')) {
    const label = `detail ${r.jour}, ${r.modele ?? 'model not provided'}`;
    const parts = TYPE_COSTS.map(field => r[field]).filter(v => v !== null);
    const partSum = parts.reduce((s, v) => s + v, 0);
    // Five millionth-rounded terms. Known cost: at least one part known; unknown: none may be known
    const ok = r.cout === null ? !parts.length : parts.length > 0 && Math.abs(partSum - r.cout) <= 3e-6;
    if (!ok) anomalies.push(`${label}: types = $${partSum} != cost $${r.cout}`);
    const sizes = SIZES.reduce((s, size) => s + r[size], 0);
    if (sizes !== r.appels) anomalies.push(`${label}: context sizes = ${sizes} != ${r.appels} calls`);
  }

  // Hours of one day and model = its row in "modeles": a reply filed under the wrong day would keep the grand total ok
  table('heures').forEach(({ heure }, i) => {
    if (!Number.isInteger(heure) || heure > 23)
      anomalies.push(`heures${ANTIGRAVITY_SUFFIX}[${i}].heure = ${heure} (expected: integer 0 to 23)`);
  });
  const keyOf = ({ jour, modele }) => JSON.stringify([jour, modele]);
  const byModel = Map.groupBy(table('modeles'), keyOf), byHour = Map.groupBy(table('heures'), keyOf);
  for (const key of new Set([...byModel.keys(), ...byHour.keys()])) {
    const hours = byHour.get(key) ?? [], models = byModel.get(key) ?? [];
    const [day, model] = JSON.parse(key), where = `${day}, ${model ?? 'model not provided'}`;
    if (!hours.length || !models.length) {
      const missing = hours.length ? 'modeles' : 'heures';
      anomalies.push(`${where}: no row in "${missing}${ANTIGRAVITY_SUFFIX}"`);
      continue;
    }
    for (const field of metricFields) {
      const read = knownSum(hours, field), ref = knownSum(models, field);
      if (differs(hours, field, read, ref)) anomalies.push(`${where}: hour sum of ${field} = ${read} != ${ref}`);
    }
  }

  // Quotas: one row per quota, whose counter started before it was read
  const quotas = table('quotas');
  if (new Set(quotas.map(q => q.quota)).size !== quotas.length) {
    anomalies.push(`quotas${ANTIGRAVITY_SUFFIX}: duplicate quota entry`);
  }
  for (const { quota, pct, debut, vuLe } of quotas) {
    if (pct > 100) anomalies.push(`quota ${quota}: ${pct}% (expected: at most 100)`);
    // One-hour margin: the window is dated by Google, the reading by this PC's clock
    if (debut !== null && Date.parse(debut) > Date.parse(vuLe) + HOUR_MS) {
      anomalies.push(`quota ${quota}: counter started (${debut}) after reading (${vuLe})`);
    }
  }

  // Mixed sources: a session from one tool also counted in the other
  const claude = new Set(claudeSessions);
  const shared = table('sessions').filter(s => claude.has(s.session)).length;
  if (shared) anomalies.push(`${shared} session(s) counted in both Claude Code and Antigravity`);
  // Not an anomaly, unlike Claude Code: no price update would remove it
  if (d.total.appelsSansTarif) {
    toVerify.push(`Antigravity: ${d.total.appelsSansTarif} unpriced reply(ies), unknown cost: `
      + (d.sansTarif.join(', ') || 'model not provided'));
  }
  return { anomalies, toVerify };
}

/**
 * Formats check results with a single header line parsed by `extractChecks` (`lib/server.mjs`).
 * @param {{ anomalies: string[], toVerify: string[] }} report check results
 * @returns {string} formatted `CHECKS:` report text
 */
export function formatReport({ anomalies, toVerify }) {
  if (!anomalies.length && !toVerify.length) return 'CHECKS: OK';
  return [
    `CHECKS: ${anomalies.length} anomaly(ies), ${toVerify.length} to verify`,
    ...anomalies.map(a => `  ANOMALY: ${a}`),
    ...toVerify.map(v => `  TO VERIFY: ${v}`),
  ].join('\n');
}
