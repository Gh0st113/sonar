// Dashboard tables (one per page dataset) built from donnees.json: codes and numbers only, never sentences
// (the page builds those in page/labels.js). Pure: no disk access; `now` passed as parameter.
import { createCycle } from './week.mjs';
import { analyzeWeekly, analyzeFable } from './weekly.mjs';
import { totalTokens, CAUSES, THREADS, BUCKETS } from './aggregates.mjs';
import { actualCap, windowPromo } from './promotions.mjs';
import { HOUR_MS, DAY_MS, WEEK_MS, iso, parisDay, utcDay, noon } from './time.mjs';

const r2 = n => Math.round(n * 100) / 100;
/**
 * Rounds to the millionth of a dollar in per-model tables so the page can divide sub-cent per-reply costs accurately.
 * @param {number} n cost in USD
 * @returns {number} cost rounded to 6 decimal places
 */
const r6 = n => Math.round(n * 1e6) / 1e6;
function compare(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Chart series for each known model. Any model absent here (e.g. `"Opus 4.6"`) gets its own series with automatic key
 * `"m_opus_4-6"`, displayed by the page with no page changes. Fable and Mythos stay out on purpose (one series per
 * version).
 */
export const GROUPS = {
  'Opus 5.6': 'opus56', 'Opus 5.5': 'opus55', 'Opus 4.8': 'opus48',
  'Sonnet 5.6': 'sonnet', 'Sonnet 5.5': 'sonnet', 'Sonnet 5': 'sonnet',
  'Haiku 5.5': 'haiku', 'Haiku 4.5': 'haiku',
};
export const autoKey = model => 'm_' + model.toLowerCase()
  .replace(/(\d)\.(\d)/g, '$1-$2')
  .replace(/[^a-z0-9-]+/g, '_')
  .replace(/^_|_$/g, '');
const EMPTY_WEEK = { cout: 0, appels: 0, entree: 0, ecritureCache: 0, lectureCache: 0, sortie: 0, modeles: {} };

/**
 * Checks whether `donnees.json` comes from an older version of `aggregate` missing one of the newer required fields.
 * @param {Object} data parsed `donnees.json`
 * @returns {boolean} true if any required newer field is absent
 */
export const isLegacyFormat = data => !data.jourProjet || !data.jourModeleTotal || !data.jourTailles
  || Object.values(data.jourProjet).some(day => Object.values(day).some(v => v.appelsSansTarif === undefined))
  || data.sessions.some(s => !s.jour || !s.jourFin)
  || !data.segmentsHebdo || !data.resetsDeclares || !data.jourReconstructions
  || !data.details || !data.heures
  || [...data.projections, ...data.plafonds].some(p => !p.debutSegment);

/**
 * Builds all Claude Code dashboard export tables from `donnees.json` and active config settings.
 * @param {Object} data contents of `donnees.json`
 * @param {Object} options export settings from `config.mjs`
 * @param {Object} options.cycle weekly reset cycle (`weeklyReset`)
 * @param {Object} options.resets legacy whole-week resets (`resets` key)
 * @param {Object[]} options.exactResets exact timestamp resets (`resets` key)
 * @param {Object[]} options.plans declared plans (`plans` key)
 * @param {Array<[string, string, string]>} options.gaps declared log gaps (`gaps` key)
 * @param {number} options.now reference timestamp in ms
 * @param {{ maxShare: number }} [options.contextGoal] context-size target (default `{ maxShare: 0.5 }`)
 * @param {string} [options.timeZone='Europe/Paris'] calendar day time zone
 * @returns {{ tables: Object, series: string[], unknown: string[] }} export tables, all series keys (same columns in
 *   every row), and models outside `GROUPS`
 */
export function buildTables(data, {
  cycle, resets, exactResets, plans, gaps, now,
  contextGoal = { maxShare: 0.5 }, timeZone = 'Europe/Paris',
}) {
  const { weekStart, startInstant } = createCycle(cycle);
  const unknown = new Set();
  const groupOf = model => {
    const group = Object.hasOwn(GROUPS, model) ? GROUPS[model] : undefined;
    if (group) return group;
    unknown.add(model);
    return autoKey(model);
  };
  // All series keys, known and automatic: a model absent from a row is 0 there
  const series = [...new Set([...Object.values(GROUPS), ...Object.keys(data.parModele ?? {}).map(groupOf)])];
  // Unpriced models: compatible with direct aggregate() output and with a donnees.json reloaded from disk
  const unpricedSet = new Set(
    Array.isArray(data.sansTarif)
      ? data.sansTarif
      : Object.keys(data.parModele ?? {}).filter(m => !(data.tarifs && Object.hasOwn(data.tarifs, m))),
  );
  // { model: value } -> { prefix + series: rounded sum }, with every column in series
  const byGroup = (byModel, prefix = '', round = r2) => {
    const sum = Object.fromEntries(series.map(k => [k, 0]));
    for (const [model, value] of Object.entries(byModel)) {
      const group = groupOf(model);
      sum[group] = (sum[group] ?? 0) + value;
    }
    return Object.fromEntries(Object.entries(sum).map(([k, v]) => [prefix + k, round(v)]));
  };

  // Reason of the declared gap (gaps key) containing this day, '' otherwise
  const gapOf = day => gaps.find(([start, end]) => day >= start && day <= end)?.[2] ?? '';
  // Calendar days (configured time zone) of a plan week, from one weekly reset to the next (inclusive)
  const localDays = start => {
    const first = noon(parisDay(startInstant(start), timeZone));
    const last = noon(parisDay(startInstant(start) + WEEK_MS, timeZone));
    const count = Math.round((last - first) / DAY_MS) + 1;
    return Array.from({ length: count }, (_, i) => utcDay(first + i * DAY_MS));
  };
  // Every day from first to last, even with zero calls: otherwise the chart hides them. Declared gaps count in the
  // bounds so a gap at the start or end also shows up.
  const continuousDays = () => {
    const bounds = [...Object.keys(data.parJour), ...gaps.flatMap(([start, end]) => [start, end])].sort();
    if (!bounds.length) return [];
    const out = [];
    for (let t = noon(bounds[0]); t <= noon(bounds.at(-1)); t += DAY_MS) {
      const day = utcDay(t);
      const count = data.parJour[day];
      out.push(count
        ? { jour: day, cout: r2(count.cout), appels: count.appels, jetons: totalTokens(count), manque: gapOf(day) }
        : { jour: day, cout: 0, appels: 0, jetons: 0, manque: gapOf(day) });
    }
    return out;
  };
  // Every week from first to current, even with no reply yet (right after reset): an empty week is 0 instead of
  // disappearing
  const continuousWeeks = () => {
    const keys = Object.keys(data.parSemaine).sort();
    if (!keys.length) return [];
    const end = Math.max(noon(keys.at(-1)), noon(weekStart(now)));
    const out = [];
    for (let t = noon(keys[0]); t <= end; t += WEEK_MS) {
      const start = utcDay(t);
      out.push([start, data.parSemaine[start] ?? EMPTY_WEEK]);
    }
    return out;
  };

  const days = continuousDays();
  // Every calendar month from first to last continuous day, even without calls: a zero row prevents skipping a quiet
  // month on the time axis. Unrounded sums from parJour and jourModeleTotal, matching weeks.
  const continuousMonths = () => {
    if (!days.length) return [];
    const [startYear, startMonth] = days[0].jour.slice(0, 7).split('-').map(Number);
    const [endYear, endMonth] = days.at(-1).jour.slice(0, 7).split('-').map(Number);
    const byMonth = new Map();
    let year = startYear, month = startMonth;
    while (year < endYear || (year === endYear && month <= endMonth)) {
      const key = `${year}-${String(month).padStart(2, '0')}`;
      byMonth.set(key, {
        cout: 0, appels: 0, jetons: 0, models: Object.create(null), modelTokens: Object.create(null), manque: '',
      });
      if (month === 12) { year++; month = 1; } else month++;
    }
    for (const [day, count] of Object.entries(data.parJour)) {
      const target = byMonth.get(day.slice(0, 7));
      if (!target) continue;
      target.cout += count.cout;
      target.appels += count.appels;
      target.jetons += totalTokens(count);
    }
    for (const [day, dayModels] of Object.entries(data.jourModeleTotal)) {
      const target = byMonth.get(day.slice(0, 7));
      if (!target) continue;
      for (const [model, v] of Object.entries(dayModels)) {
        target.models[model] = (target.models[model] ?? 0) + v.cout;
        target.modelTokens[model] = (target.modelTokens[model] ?? 0) + totalTokens(v);
      }
    }
    for (const d of days) {
      if (!d.manque) continue;
      const target = byMonth.get(d.jour.slice(0, 7));
      if (target && !target.manque) target.manque = d.manque;
    }
    return [...byMonth.entries()].map(([mois, v]) => ({
      mois, cout: r2(v.cout), appels: v.appels, jetons: v.jetons,
      ...byGroup(v.models), ...byGroup(v.modelTokens, 'j', Math.round), manque: v.manque,
    }));
  };
  const weeks = continuousWeeks();
  // Promotions from donnees.json rather than config: those used to weight costs (exporter refuses a mismatch)
  const promotions = data.promotions ?? [];
  const reached5h = p => {
    const { promo, multiplicateur } = windowPromo(promotions, Date.parse(p.debutSegment), Date.parse(p.atteinte));
    return {
      moment: p.atteinte.slice(0, 16), etat: 'atteint', pct: null, plafond: p.cout, sortie: p.jetonsSortie,
      promo, multiplicateur,
    };
  };
  const projection5h = p => {
    // 100% reading: window stops there, just like a reached limit (a later promotion does not change it)
    const end = p.pct >= 100 ? Date.parse(p.releve) : Date.parse(p.debutFenetre) + 5 * HOUR_MS;
    const window = windowPromo(promotions, Date.parse(p.debutSegment), end);
    const measure = { cost: p.coutAuReleve, weighted: p.coutPondere ?? p.coutAuReleve };
    const cap = window.promo ? actualCap(measure.weighted * 100 / p.pct, measure, window) : p.plafondProjete;
    // Tokens follow dollars: same model mix assumed up to 100%
    const factor = window.promo && p.plafondProjete > 0 ? cap / p.plafondProjete : 1;
    return {
      moment: p.releve.slice(0, 16), etat: 'projete', pct: p.pct, plafond: cap,
      sortie: Math.round(p.sortieProjetee * factor), promo: window.promo, multiplicateur: window.multiplicateur,
    };
  };
  const countersOf = v => ({
    cout: r6(v.cout), appels: v.appels, jetons: totalTokens(v),
    entree: v.entree, ecritureCache: v.ecritureCache, lectureCache: v.lectureCache, sortie: v.sortie,
    sansTarif: unpricedSet.has(v.modele),
  });
  const { weekCap, slopes } = analyzeWeekly(data, { resets, plans, startInstant, now });
  // Per-group cost = sum of call-by-call costs (aggregates.mjs); j... columns = tokens, never cost.
  // Per-day tables (configured time zone) let the page sum over the selected period (7d, 30d, 90d, ...).
  const tables = {
    semaines: weeks.map(([debut, v]) => ({
      debut, cout: r2(v.cout), appels: v.appels, jetons: totalTokens(v), ...byGroup(v.modeles),
      ...byGroup(v.jetonsModeles ?? {}, 'j', Math.round),
      // Week touched by a gap: any local calendar day in the window (reset to reset) falls in gaps
      manque: localDays(debut).map(gapOf).find(Boolean) ?? '',
    })),
    mois: continuousMonths(),
    jours: days,
    projets: Object.entries(data.jourProjet).sort((a, b) => compare(a[0], b[0]))
      .flatMap(([jour, byFolder]) => Object.entries(byFolder)
      .map(([projet, v]) => ({
        jour, projet, cout: r2(v.cout), appels: v.appels, jetons: totalTokens(v), appelsSansTarif: v.appelsSansTarif,
      }))),
    // One row per day and per type (issue #15): the "Where tokens go" card follows the selected period
    types: Object.entries(data.parJour).sort().flatMap(([jour, v]) => [
      ['cacheRead', v.lectureCache, v.coutLecture],
      ['cacheWrite', v.ecritureCache, v.coutEcriture],
      ['output', v.sortie, v.coutSortie],
      ['input', v.entree, v.coutEntree],
    ].map(([type, count, cost]) => ({ jour, type, jetons: count, cout: r2(cost) }))),
    modeles: Object.entries(data.jourModeleTotal).sort((a, b) => compare(a[0], b[0]))
      .flatMap(([jour, byModel]) => Object.entries(byModel)
      .map(([modele, v]) => ({
        jour, modele, cout: r2(v.cout), appels: v.appels, jetons: totalTokens(v),
        sansTarif: unpricedSet.has(modele),
      }))),
    // Everything the page filters by model (#152): days, weeks and months, token types, context sizes
    details: data.details.map(v => ({
      jour: v.jour, semaine: v.semaine, modele: v.modele, ...countersOf(v),
      coutEntree: r6(v.coutEntree), coutEcriture: r6(v.coutEcriture),
      coutLecture: r6(v.coutLecture), coutSortie: r6(v.coutSortie),
      ...Object.fromEntries(BUCKETS.map((bucket, i) => [bucket, v.tailles[i]])),
    })),
    // Clock hour (0 to 23) in the calendar days' time zone
    heures: data.heures.map(v => ({ jour: v.jour, heure: v.heure, modele: v.modele, ...countersOf(v) })),
    contexte: Object.entries(data.jourTailles).sort()
      .flatMap(([jour, t]) => BUCKETS.map((tranche, i) => ({ jour, tranche, appels: t[i] }))),
    plafondsHebdo: weeks.map(([debut, v]) => weekCap(debut, v)),
    plafondsFable: analyzeFable(data, { now, timeZone }),
    plafonds5h: [
      ...data.plafonds.filter(p => p.type === '5h').map(reached5h),
      // Readings at 50% and above only: below that, cost / % projection is too noisy
      ...data.projections.filter(p => p.type === '5h' && p.pct >= 50).map(projection5h),
    ].sort((a, b) => (a.moment < b.moment ? -1 : 1)),
    pentes: slopes,
    // All sessions: the page filters by period (start day, local time) then keeps the 30 costliest
    sessions: [...data.sessions].sort((a, b) => b.cout - a.cout).map(s => {
      // Main model: the one with the most replies
      const modele = Object.entries(s.modeles).sort((a, b) => b[1] - a[1])[0][0];
      // Other models count too: a single unpriced reply makes the session cost partial
      const appelsSansTarif = Object.entries(s.modeles)
        .reduce((n, [name, calls]) => n + (unpricedSet.has(name) ? calls : 0), 0);
      return {
        session: s.id, projet: s.projet, jour: s.jour, jourFin: s.jourFin,
        debut: s.debut.slice(0, 16).replace('T', ' '), appels: s.appels, sousAgents: s.sousAgents ?? 0,
        ctxMax: s.ctxMax, cout: r2(s.cout), jetons: totalTokens(s),
        entree: s.entree, ecritureCache: s.ecritureCache, lectureCache: s.lectureCache, sortie: s.sortie,
        modele, sansTarif: unpricedSet.has(modele), appelsSansTarif,
      };
    }),
    // Single row valid for the whole dashboard: UTC reset day and hour (fuseau: 'UTC'), calendar time zone
    // (timeZone), context goal (max share of calls above 150k, #16), and when logs were read (genereLe, ISO) so the
    // page can display data age
    reglages: [{
      jour: cycle.day, jourNum: cycle.dayNum, heureUTC: cycle.hourUTC, fuseau: 'UTC',
      timeZone, partMaxContexte: contextGoal.maxShare, genereLe: data.genereLe ?? null,
    }],
    // Declared resets, both forms. Legacy form: empty quand. New form: "YYYY-MM-DDTHH:MM" UTC without Z, like other
    // tables.
    resets: [
      ...Object.entries(resets).map(([semaine, note]) => ({ quand: '', type: 'hebdo', note: String(note), semaine })),
      ...exactResets.map(p => ({ quand: iso(p.when).slice(0, 16), type: p.type, note: p.note, semaine: p.week })),
    ].sort((a, b) => compare(a.semaine, b.semaine) || compare(a.quand, b.quand)),
    // Cache rebuilds (aggregates.mjs) by calendar day and thread (principal, sousAgent): one "total" row (all cache
    // writes on that thread that day, denominator for the share), then one per present cause
    reconstructions: Object.entries(data.jourReconstructions).sort().flatMap(([jour, byThread]) => THREADS
      .filter(fil => byThread[fil]).flatMap(fil => ['total', ...CAUSES]
        .filter(cause => cause === 'total' || byThread[fil][cause].nombre)
        .map(cause => ({
          jour, fil, cause, nombre: byThread[fil][cause].nombre, jetons: byThread[fil][cause].jetons,
          cout: r2(byThread[fil][cause].cout),
        })))),
    // Declared promotions, UTC timestamps without Z like other tables; without promotions key: empty list
    promotions: promotions.map(p => ({
      debut: iso(p.debut).slice(0, 16), fin: iso(p.fin).slice(0, 16),
      multiplicateur: p.multiplicateur, fable: p.fable, note: p.note,
    })),
    // Declared plans, sorted by date; without plans key: empty list
    forfaits: plans.map(f => ({ date: f.date, semaine: f.week, forfait: f.plan, changement: f.changed })),
  };
  return { tables, series, unknown: [...unknown] };
}
