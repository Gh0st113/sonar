// Claude view of the shared page (#152): mapping export tables to view tables, key figures, Opus share,
// context, trends, plan week and data quality. Pure calculations, expected values computed by hand.
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregate } from '../../plugin/dashboard/lib/aggregates.mjs';
import { DEFAULT_CYCLE } from '../../plugin/dashboard/lib/week.mjs';
import { buildTables } from '../../plugin/dashboard/lib/tables.mjs';
import { missingDetail, claudeView } from '../../plugin/dashboard/page/claude.js';
import { LANGUAGES } from '../../plugin/dashboard/page/glossary.js';
import { lastDataDay, firstDataDay } from '../../plugin/dashboard/page/data.js';
import { isInProgress } from '../../plugin/dashboard/page/charts-trends.js';
import { labels } from '../../plugin/dashboard/page/labels.js';
import { modelElement, modelName, registerKnownModels } from '../../plugin/dashboard/page/models.js';
import { Node, createDocument } from './test-dom.mjs';
import { ifKnown } from '../../plugin/dashboard/page/view-utils.js';
import { VIEW_DRAWS } from '../../plugin/dashboard/page/charts-view.js';
import {
  computeKeyFigures, computeContext, computeFolders, computePlan, computeDay, computeModels,
  computeClaudeQuality, computeSummary, computePace, computeTrends, computeTypes, buildDaysCsv,
  buildSessionsCsv, familyShare, hasDaysCsv, lacksWeekDetail, trendsGrain,
} from '../../plugin/dashboard/page/view-calc.js';

const ok = data => ({ status: 'ok', data });
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} instead of ${expected}`);

// Row of the "details" table; buckets: replies per context size
const detail = ({ buckets = {}, ...fields }) => ({
  semaine: '2026-11-15', appels: 1, cout: 1, jetons: 100, entree: 5, ecritureCache: 5, lectureCache: 80, sortie: 10,
  coutEntree: 0.1, coutEcriture: 0.2, coutLecture: 0.3, coutSortie: 0.4, sansTarif: false,
  '0-50k': 0, '50-100k': 0, '100-150k': 0, '150-250k': 0, '250k+': 0, ...buckets, ...fields,
});

function createCtx(raw, fields = {}) {
  const tables = claudeView(raw);
  const inTokens = () => fields.unit === 'jetons';
  return {
    source: 'claude', period: 'tout', sessionsFilter: { model: fields.model ?? '' }, inTokens,
    resetOf: day => new Date(`${day}T10:00:00Z`),
    generatedAt: () => null, parisDay: d => new Date(d.getTime() + 36e5).toISOString().slice(0, 10), // winter time
    field: () => (inTokens() ? 'jetons' : 'cout'), modelName: m => m,
    firstDay: () => firstDataDay(tables), lastDay: () => lastDataDay(tables),
    table: name => tables[name] ?? { status: 'error', data: [] }, ...fields,
  };
}

const HISTORY = {
  details: ok([
    detail({
      jour: '2025-11-10', modele: 'Sonnet 5.5', cout: 100, jetons: 1000, appels: 20, buckets: { '0-50k': 20 },
    }),
    detail({ jour: '2026-03-15', modele: 'Opus 5.5', cout: 25, jetons: 300, appels: 5, buckets: { '250k+': 5 } }),
    detail({ jour: '2026-03-15', modele: 'Sonnet 5.5', cout: 25, jetons: 200, appels: 5, buckets: { '0-50k': 5 } }),
    detail({ jour: '2026-10-01', modele: 'Opus 4.8', cout: 20, jetons: 100, appels: 2, buckets: { '150-250k': 2 } }),
    detail({ jour: '2026-10-01', modele: 'Sonnet 5.5', cout: 20, jetons: 300, appels: 6, buckets: { '0-50k': 6 } }),
    detail({ jour: '2026-11-18', modele: 'Opus 5.5', cout: 20, jetons: 200, appels: 4, buckets: { '250k+': 3 } }),
    detail({ jour: '2026-11-20', modele: 'Sonnet 5.5', cout: 10, jetons: 100, appels: 2, buckets: { '0-50k': 3 } }),
  ]),
  sessions: ok([]),
};

test('key figures, Opus share (all versions) and context above 150k, by period', () => {
  const expected = {
    7: [30, 300, 6, 20 / 30, 3 / 6], 90: [70, 700, 14, 40 / 70, 5 / 14],
    2026: [120, 1200, 24, 65 / 120, 10 / 24], tout: [220, 2200, 44, 65 / 220, 10 / 44],
  };
  for (const [period, [cost, tokens, calls, opus, large]] of Object.entries(expected)) {
    const ctx = createCtx(HISTORY, { period }), s = computeKeyFigures(ctx);
    assert.deepEqual([s.cost, s.tokens, s.calls], [cost, tokens, calls], period);
    close(familyShare(ctx, 'Opus'), opus);
    close(computeContext(ctx).largeShare, large);
  }
  close(familyShare(createCtx(HISTORY, { period: '7', unit: 'jetons' }), 'Opus'), 200 / 300);
  // No data: nothing to show, never a fake 0%
  const empty = createCtx(HISTORY, { period: '2024' });
  assert.deepEqual([computeKeyFigures(empty), familyShare(empty, 'Opus'), computeContext(empty)], [null, null, null]);
});

// [day, cost, fields]: 7 days Nov 14..20 vs previous 7; Nov 1 makes both spans covered
const twoWeeks = (...rows) => ({
  details: ok([['2026-11-01', 0], ...rows].map(([jour, cout, fields]) => (
    detail({ jour, cout, jetons: cout * 10, modele: 'Opus 5.5', ...fields })))),
  sessions: ok([]),
});

test('delta: integer % vs previous period, only between two complete totals', () => {
  const read = (rows, fields) => (
    computeSummary(createCtx(twoWeeks(...rows), { period: '7', ...fields })).delta);
  const unpriced = { cout: 0, sansTarif: true, modele: 'Inconnu 1', jetons: 340 };
  const cases = [
    ['increase: 166 / 61 = 2.721', [['2026-11-10', 61], ['2026-11-20', 166]], 172],
    ['decrease: 61 / 166 = 0.367', [['2026-11-10', 166], ['2026-11-20', 61]], -63],
    ['nothing before', [['2026-11-20', 166]], null],
    ['nothing after', [['2026-11-10', 61], ['2026-11-20', 0]], -100],
    ['almost nothing left', [['2026-11-10', 1000], ['2026-11-20', 1]], -99],
    ['under 0.5%', [['2026-11-10', 1000], ['2026-11-20', 1004]], null],
    ['+999%', [['2026-11-10', 100], ['2026-11-20', 1099]], 999],
    ['+1000%', [['2026-11-10', 100], ['2026-11-20', 1100]], null],
    ['unpriced before', [['2026-11-10', 61], ['2026-11-11', 0, unpriced], ['2026-11-20', 166]], null],
    ['unpriced after', [['2026-11-10', 61], ['2026-11-20', 166], ['2026-11-20', 0, unpriced]], null],
  ];
  for (const [name, rows, expected] of cases) assert.equal(read(rows), expected, name);
  // In tokens, an unpriced reply counts: (1660 + 340) / 610 = 3.279
  assert.equal(read([['2026-11-10', 61], ['2026-11-20', 166], ['2026-11-20', 0, unpriced]], { unit: 'jetons' }), 228);
  // Previous period not covered by the data
  assert.equal(computeSummary(createCtx(twoWeeks(['2026-11-20', 166]), { period: '30' })).delta, null);
});

test('daily spend: today if data covers today, otherwise last active day of the selected model', () => {
  const read = (fields, now = '2026-11-20T20:00:00Z') => (
    computeDay(createCtx(HISTORY, fields), Date.parse(now)));
  assert.deepEqual(read({}), { day: '2026-11-20', inProgress: true, value: 10 });
  assert.deepEqual(read({ unit: 'jetons' }), { day: '2026-11-20', inProgress: true, value: 100 });
  // Data from today, model has not replied yet: a true 0
  assert.deepEqual(read({ model: 'Opus 5.5' }), { day: '2026-11-20', inProgress: true, value: 0 });
  // Past midnight in Paris (23:00 UTC), the same data is from yesterday
  const yesterday = { day: '2026-11-20', inProgress: false, value: 10 };
  assert.deepEqual(read({}, '2026-11-20T23:00:00Z'), yesterday);
  assert.deepEqual(read({ model: 'Opus 5.5' }, '2026-11-20T23:00:00Z'), { ...yesterday, day: '2026-11-18', value: 20 });
  // Logs refreshed today with no reply yet
  const refreshed = { generatedAt: () => Date.parse('2026-11-21T08:00:00Z') };
  for (const period of ['7', 'tout', '2026']) {
    const shown = read({ ...refreshed, period }, '2026-11-21T09:00:00Z');
    assert.deepEqual(shown, { day: '2026-11-21', inProgress: true, value: 0 }, period);
  }
  // Day outside the requested period, or model with no reply at all
  assert.equal(read({ period: '2025' }), null);
  assert.equal(read({ period: '2026-11-01..2026-11-19' }), null);
  assert.equal(read({ period: '7', model: 'Opus 4.8' }, '2026-11-22T09:00:00Z'), null);
  assert.equal(read({ model: 'Absent 1' }, '2026-11-22T09:00:00Z'), null);
});

test('daily spend: unknown price stays unknown, never $0', () => {
  const raw = twoWeeks(['2026-11-20', 0, { sansTarif: true, modele: 'Inconnu 1', jetons: 70 }]);
  const read = unit => computeDay(createCtx(raw, { unit }), Date.parse('2026-11-20T20:00:00Z')).value;
  assert.deepEqual([read('usd'), read('jetons')], [null, 70]);
});

test('unpriced model: unknown cost, never $0; its tokens and replies remain counted', () => {
  const raw = {
    details: ok([
      detail({ jour: '2026-11-20', modele: 'Opus 9.9', cout: 0, coutSortie: 0, sansTarif: true, appels: 3 }),
      detail({ jour: '2026-11-20', modele: 'Opus 5.5', cout: 6, appels: 2 }),
    ]),
    heures: ok([
      { jour: '2026-11-20', heure: 9, modele: 'Opus 9.9', cout: 0, jetons: 100, appels: 3, sansTarif: 'true' },
    ]),
    sessions: ok([
      { session: 'a', modele: 'Opus 9.9', cout: 0, sansTarif: true },
      { session: 'b', modele: 'Opus 9.9', cout: 2, sansTarif: true },
      { session: 'c', modele: 'Opus 5.5', cout: 2, sansTarif: false },
    ].map(r => ({ ...r, jour: '2026-11-20', jourFin: '2026-11-20', appels: 3 }))),
  };
  const ctx = createCtx(raw), s = computeKeyFigures(ctx);
  assert.deepEqual([s.cost, s.calls, s.tokens, s.partial, s.perReply], [6, 5, 200, true, 3]);
  const only = computeModels(ctx).find(m => m.model === 'Opus 9.9');
  assert.deepEqual([only.value, only.share, only.perReply, only.unpriced], [null, null, null, true]);
  assert.equal(ctx.table('heures').data[0].cout, null);
  assert.deepEqual(ctx.table('sessions').data.map(r => [r.cout, r.partiel]), [[null, false], [2, true], [2, false]]);
  assert.equal(computeTypes(createCtx(raw, { model: 'Opus 9.9' })).find(t => t.code === 'sortie').cost, null);
  assert.deepEqual(computeClaudeQuality(ctx).unpricedModels, ['Opus 9.9']);
});

// End-to-end from reply to CSV: detail used to get lost BETWEEN export and page, which other tests test separately
const SESSIONS = {
  A: [['Opus 5.5', 2]], B: [['Opus 5.5', 3], ['Futur 9', 2]], B0: [['Haiku 5.5', 3], ['Futur 9', 2]],
  C: [['Futur 9', 3], ['Opus 5.5', 1]], D: [['Futur 9', 2]], D2: [['Futur 9', 2], ['Futur 10', 1]],
  E: [['Futur 9', 3], ['Haiku 5.5', 1]], F: [['Haiku 5.5', 1]],
};
const exportSessions = () => exportReplies(
  Object.entries(SESSIONS).flatMap(([session, models]) => models.flatMap(([modele, count]) => (
    Array.from({ length: count }, (_, i) => ({ ts: `2026-11-20T09:0${i}:00Z`, projet: 'p1', session, modele }))))),
);
function exportReplies(replies) {
  const calls = replies.map(r => ({
    sousAgent: false, entree: 1, ecritureCache: 20, ecriture1h: 0, ecriture5m: 20, lectureCache: 300,
    sortie: r.modele === 'Opus 5.5' ? 50000 : 100, reflexion: 7, ...r,
  }));
  const settings = { cycle: DEFAULT_CYCLE, resets: {}, exactResets: [] };
  const data = aggregate({
    ...settings, calls, limits: [], readings: [], tiers: {},
    prices: { 'Opus 5.5': [4, 20, 0.2], 'Haiku 5.5': [0.1, 0.5, 0.01] },
  });
  const { tables } = buildTables(data, {
    ...settings, plans: [], gaps: [], now: Date.parse('2026-11-20T12:00:00Z'),
  });
  return Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, ok(rows)]));
}
function sessionsCsv(raw, lang) {
  Object.assign(labels, { lang, formats: LANGUAGES[lang] });
  try {
    const ctx = createCtx(raw, {
      lang, sort: { field: 'session', dir: 1 }, locale: () => LANGUAGES[lang].locale, folderName: d => d,
      years: () => ['2026'], parisDateTime: d => d.toISOString(),
    });
    const [headers, ...rows] = buildSessionsCsv(ctx).content.split('\r\n').map(l => l.split(','));
    return { headers, byId: Object.fromEntries(rows.map(l => [l[0], l])) };
  } finally {
    Object.assign(labels, { lang: 'fr', formats: LANGUAGES.fr });
  }
}
// 0.14 export: neither per-type counters nor unpriced call counts
function beforeSessionDetail(raw) {
  const added = ['entree', 'ecritureCache', 'lectureCache', 'sortie', 'appelsSansTarif'];
  const legacy = raw.sessions.data.map(r => (
    Object.fromEntries(Object.entries(r).filter(([field]) => !added.includes(field)))));
  return { ...raw, sessions: ok(legacy) };
}

test('sessions CSV: per-type tokens and partial cost, end-to-end from reply to file', () => {
  const raw = exportSessions();
  const fr = sessionsCsv(raw, 'fr'), en = sessionsCsv(raw, 'en');
  assert.deepEqual(fr.headers.slice(9), [
    'Jetons', 'Entrée neuve (jetons)', 'Écriture du cache (jetons)', 'Contexte relu (jetons)', 'Sortie (jetons)',
  ]);
  assert.deepEqual(en.headers.slice(9), [
    'Tokens', 'Fresh input (tokens)', 'Cache write (tokens)', 'Context read back (tokens)', 'Output (tokens)',
  ]);
  assert.deepEqual(fr.byId.A.slice(9), ['100642', '2', '40', '600', '100000']);
  // [note, cost]: an unknown part is never hidden, and never written as $0
  const read = ({ byId }) => Object.fromEntries(Object.entries(byId).map(([id, l]) => [id, [l[4], l[8]]]));
  assert.deepEqual(read(fr), {
    A: ['', '2'], B: ['coût partiel', '3'], B0: ['sans tarif', 'inconnu'], C: ['coût partiel', '1'],
    D: ['sans tarif', 'inconnu'], D2: ['sans tarif', 'inconnu'], E: ['sans tarif', 'inconnu'], F: ['', '0'],
  });
  assert.deepEqual(read(en), {
    A: ['', '2'], B: ['partial cost', '3'], B0: ['no price', 'unknown'], C: ['partial cost', '1'],
    D: ['no price', 'unknown'], D2: ['no price', 'unknown'], E: ['no price', 'unknown'], F: ['', '0'],
  });
});

test('export predating session detail: flagged, same CSV as before', () => {
  const fresh = exportSessions(), legacy = beforeSessionDetail(fresh);
  const { sessions: _, ...withoutTable } = legacy, unreadable = { ...legacy, sessions: { status: 'error', data: [] } };
  assert.deepEqual(
    [legacy, { ...legacy, sessions: ok([]) }, withoutTable, unreadable, fresh].map(missingDetail),
    [true, false, false, false, false],
  );
  const { headers, byId } = sessionsCsv(legacy, 'fr');
  assert.equal(headers.length, 10);
  assert.deepEqual(
    ['A', 'B', 'C', 'D', 'E'].map(id => byId[id][4]), ['', '', 'coût partiel', 'sans tarif', 'sans tarif'],
  );
});

test('folders: an unpriced model makes the cost unknown or partial, end-to-end from reply to card', () => {
  const [prevDay, nextDay] = ['2026-11-19', '2026-11-20'], expensive = 'Opus 5.5', small = 'Haiku 5.5';
  const future = 'Futur 9';
  const raw = exportReplies([
    ['connu', nextDay, expensive], ['connu', nextDay, expensive], ['connu', nextDay, expensive],
    ['inconnu', nextDay, future], ['un-jour', nextDay, expensive], ['un-jour', nextDay, expensive],
    ['un-jour', nextDay, future], ['deux-jours', prevDay, expensive], ['deux-jours', nextDay, future],
    ['petit', prevDay, small], ['petit', nextDay, future],
  ].map(([projet, day, modele]) => ({ ts: `${day}T09:00:00Z`, projet, session: projet, modele })));
  const read = (fields, tables = raw) => Object.fromEntries(computeFolders(createCtx(tables, fields))
    .map(d => [d.project, [d.v, d.notes.map(([text]) => text).join()]]));
  const unknown = [null, 'sans tarif'];
  assert.deepEqual(read(), {
    connu: [3, ''], 'un-jour': [2, 'coût partiel'], 'deux-jours': [1, 'coût partiel'], inconnu: unknown,
    petit: unknown,
  });
  // "unknown" sorts after all known amounts
  assert.deepEqual(computeFolders(createCtx(raw)).map(d => d.v), [3, 2, 1, null, null]);
  // Period keeping only the priced day ("< $0.01" for sub-half-cent tokens), or only the unpriced day
  assert.deepEqual(read({ period: `${prevDay}..${prevDay}` }), { 'deux-jours': [1, ''], petit: [0.001, ''] });
  assert.deepEqual(read({ period: `${nextDay}..${nextDay}` })['deux-jours'], unknown);
  // True zero (0 tokens, $0) stays 0, distinct from priced non-zero sub-half-cent (0.001)
  const zeroFolder = { projets: ok([{ jour: prevDay, projet: 'vide', cout: 0, jetons: 0, appelsSansTarif: 0 }]) };
  assert.deepEqual(computeFolders(createCtx(zeroFolder)), [{ project: 'vide', v: 0, notes: [] }]);
  // Tokens for all replies are known: 50,321 per Opus reply, 421 per other reply
  assert.deepEqual(read({ unit: 'jetons' }), {
    connu: [150963, ''], 'un-jour': [101063, ''], 'deux-jours': [50742, ''], petit: [842, ''],
    inconnu: [421, ''],
  });
});

test('export predating folder unpriced count: flagged, $0 becomes unknown, rest unchanged', () => {
  const fresh = exportReplies([
    { ts: '2026-11-20T09:00:00Z', projet: 'connu', session: 'a', modele: 'Opus 5.5' },
    { ts: '2026-11-20T09:00:00Z', projet: 'inconnu', session: 'b', modele: 'Futur 9' },
  ]);
  const legacy = { ...fresh, projets: ok(fresh.projets.data.map(({ appelsSansTarif, ...r }) => r)) };
  assert.deepEqual(
    [fresh, legacy, { ...legacy, projets: ok([]) }, { ...legacy, projets: { status: 'error', data: [] } }]
      .map(missingDetail), [false, true, false, false],
  );
  assert.deepEqual(computeFolders(createCtx(legacy)), [
    { project: 'connu', v: 1, notes: [] }, { project: 'inconnu', v: null, notes: [] },
  ]);
});

test('token types: share of volume and share of cost; reasoning is already in output and has no row', () => {
  const types = computeTypes(createCtx({ details: ok([detail({ jour: '2026-11-20', modele: 'Opus 5.5' })]) }));
  assert.deepEqual(types.map(t => [t.code, t.share, t.costShare]), [
    ['lectureCache', 0.8, 0.3], ['ecritureCache', 0.05, 0.2], ['sortie', 0.1, 0.4], ['entree', 0.05, 0.1],
  ]);
});

test('export before 0.10: totals kept, counters "not provided", missing hours without error', () => {
  const raw = {
    modeles: ok([{ jour: '2026-11-20', modele: 'Opus 5.5', cout: 4, jetons: 100, appels: 2 }]), sessions: ok([]),
  };
  assert.deepEqual([missingDetail(raw), missingDetail(HISTORY), missingDetail({})], [true, false, false]);
  const ctx = createCtx(raw), s = computeKeyFigures(ctx);
  assert.deepEqual([s.cost, s.calls, s.cacheReadShare], [4, 2, null]);
  assert.deepEqual([ctx.table('heures').status, computeContext(ctx)], ['missing', null]);
  assert.ok(computeTypes(ctx).every(t => t.tokens === null));
  // Default "semaines" grain falls back cleanly to "jours" when details.json is absent (NO_DETAIL.semaine = null)
  assert.equal(lacksWeekDetail(ctx), true);
  assert.equal(trendsGrain(ctx, 'semaines'), 'jours');
  const trends = computeTrends(ctx);
  assert.equal(trends.grain, 'jours');
  assert.deepEqual(trends.columns.map(c => [c.key, c.total, c.calls]), [['2026-11-20', 4, 2]]);
});

test('trends: reset day is split across two weeks; missing logs are flagged', () => {
  const raw = {
    details: ok([
      detail({ jour: '2026-11-15', semaine: '2026-11-08', modele: 'Opus 5.5', cout: 1 }),
      detail({ jour: '2026-11-15', semaine: '2026-11-15', modele: 'Opus 5.5', cout: 2 }),
      detail({ jour: '2026-11-16', semaine: '2026-11-15', modele: 'Haiku 5.5', cout: 4 }),
    ]),
    jours: ok([{ jour: '2026-11-15', manque: '' }, { jour: '2026-11-16', manque: 'effacés' }]),
    semaines: ok([{ debut: '2026-11-08', manque: '' }, { debut: '2026-11-15', manque: 'effacés' }]),
    mois: ok([{ mois: '2026-11', manque: '' }]),
  };
  const read = (grain, fields) => computeTrends(createCtx(raw, fields), grain).columns
    .map(c => [c.key, c.total, c.missing]);
  assert.deepEqual(read('jours'), [['2026-11-15', 3, ''], ['2026-11-16', 4, 'effacés']]);
  assert.deepEqual(read('semaines'), [['2026-11-08', 1, ''], ['2026-11-15', 6, 'effacés']]);
  assert.deepEqual(read('mois'), [['2026-11', 7, '']]);
  assert.deepEqual(read('semaines', { model: 'Haiku 5.5' }), [['2026-11-08', 0, ''], ['2026-11-15', 4, 'effacés']]);
});

test('week in progress (#97): cycle hour for plan week, Sunday for calendar week', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-15T20:00:00Z') });
  const ctx = hour => ({
    source: 'claude', parisDay: d => d.toISOString().slice(0, 10),
    resetOf: day => new Date(`${day}T${hour}:00Z`),
  });
  const read = c => ['2026-11-08', '2026-11-15'].map(key => isInProgress(key, 'semaines', c));
  assert.deepEqual(read(ctx('10:00')), [false, true]);
  assert.deepEqual(read(ctx('22:00')), [true, true]);
  const calendar = { ...ctx('10:00'), source: 'antigravity' };
  assert.deepEqual(['2026-11-02', '2026-11-09'].map(c => isInProgress(c, 'semaines', calendar)), [false, true]);
  assert.deepEqual(['2026-10', '2026-11'].map(c => isInProgress(c, 'mois', calendar)), [false, true]);
});

test('day in progress: follows the page time zone, not UTC; other days are finished', () => {
  const ctx = tz => ({
    source: 'claude', parisDay: d => new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(d),
  });
  const read = (tz, instant) => ['2026-11-14', '2026-11-15', '2026-11-16']
    .map(key => isInProgress(key, 'jours', ctx(tz), Date.parse(instant)));
  assert.deepEqual(read('Europe/Paris', '2026-11-15T12:00:00Z'), [false, true, false]);
  assert.deepEqual(read('Europe/Paris', '2026-11-15T23:30:00Z'), [false, false, true], '00:30 on Nov 16 in Paris');
  assert.deepEqual(read('America/New_York', '2026-11-15T23:30:00Z'), [false, true, false], '18:30 on Nov 15 in NY');
});

test('plan week: measured cap, carried over from past week, reached, cut; off-PC usage', () => {
  const row = fields => ({
    semaine: '2026-11-15', etat: 'projete', forfait: 'Max 5x', consomme: 50, consommeSortie: 1000, plafond: 200,
    sortie: 4000, horsEstime: null, promo: null, indicatifA: null, coupeeDepuis: null, ...fields,
  });
  const read = (rows, fields) => computePlan(createCtx({ plafondsHebdo: ok(rows) }, fields));
  const measured = read([row({ semaine: '2026-11-08', consomme: 80 }), row({ horsEstime: 20 })]);
  assert.deepEqual([measured.share, measured.offPC, measured.prev, measured.ref], [0.25, 0.2, 80, null]);
  assert.equal(read([row({})], { unit: 'jetons' }).used, 1000);

  const noCap = { plafond: null, sortie: null };
  const carried = read([row({ semaine: '2026-11-08' }), row(noCap)]);
  assert.deepEqual([carried.cap, carried.ref, carried.share], [200, '2026-11-08', 0.25]);
  // Different plan, or past cap already exceeded: no estimate
  assert.equal(read([row({ semaine: '2026-11-08', forfait: 'Pro' }), row(noCap)]).cap, null);
  assert.equal(read([row({ semaine: '2026-11-08' }), row({ ...noCap, consomme: 210 })]).share, null);
  // Credits higher than spend and no measured week: no estimate either
  assert.equal(read([row({ ...noCap, consomme: 0, coutCredits: 1 })]).cap, null);

  assert.equal(read([row({ etat: 'atteint' })]).reached, true);
  const cut = read([row({ etat: 'atteint', coupeeDepuis: '2026-11-17T12:00', horsEstime: 20 })]);
  assert.deepEqual(
    [cut.cut, cut.reached, cut.cap, cut.share, cut.offPC], [true, false, null, null, 0],
  );
  // In progress with post-reset columns: gauge follows new counter on already measured cap
  const afterReset = row({
    coupeeDepuis: '2026-11-15T10:00', depuisReset: '2026-11-17T12:00', consommeDepuis: 20, sortieDepuis: 500,
    plafondDepuis: 200, plafondDepuisSortie: null,
  });
  const resetCtx = createCtx({ plafondsHebdo: ok([afterReset]) });
  const since = computePlan(resetCtx, Date.parse('2026-11-18T12:00:00Z'));
  assert.deepEqual([since.share, since.since.used, since.since.measuredBefore], [0.1, 20, true]);
  // Official % advanced by cost takes precedence over used / cap; off-PC points are included in it
  const readSince = (fields, options) => computePlan(
    createCtx({ plafondsHebdo: ok([{ ...afterReset, ...fields }]) }, options), Date.parse('2026-11-18T12:00:00Z'));
  const estimated = readSince({ etat: 'atteint', pctDepuis: 42, horsDepuis: 12 });
  assert.deepEqual([estimated.share, estimated.offPC, estimated.taken], [0.3, 0.12, 0.42]);
  // "reached" describes the pre-reset segment, not this counter
  assert.deepEqual([estimated.since.reached, estimated.since.measuredBefore], [false, false]);
  assert.equal(readSince({ pctDepuis: 42, horsDepuis: null }, { unit: 'jetons' }).share, 0.42, 'same % in tokens');
  assert.equal(readSince({ pctDepuis: 0, horsDepuis: null }).share, 0);
  assert.equal(readSince({ pctDepuis: 100, horsDepuis: null }).since.reached, true);
  assert.equal(readSince({ pctDepuis: 99.9, horsDepuis: null }).since.reached, false);
  assert.equal(readSince({ pctDepuis: null, horsDepuis: null, plafondDepuis: null }).share, null);
  // Without reset, official % also wins. Cap not yet measured: use counter cap, not a past week's
  // which would ignore a promotion
  const readWeek = (fields, options) => computePlan(createCtx({
    plafondsHebdo: ok([row({ semaine: '2026-11-08' }), row({ pctDepuis: 12, plafondDepuis: 410, ...fields })]),
  }, options), Date.parse('2026-11-18T12:00:00Z'));
  const official = readWeek({ pctDepuis: 50, horsEstime: 25 });
  assert.deepEqual([official.share, official.offPC, official.taken], [0.25, 0.25, 0.5]);
  assert.equal(official.cap, 200, 'measured cap unchanged');
  const start = readWeek({ ...noCap, promo: 'pure', plafondDepuisSortie: 9000 });
  assert.deepEqual([start.share, start.cap, start.ref], [0.12, 410, null]);
  assert.equal(readWeek({ ...noCap, plafondDepuisSortie: 9000 }, { unit: 'jetons' }).cap, 9000);
  const alone = readWeek({ ...noCap, plafondDepuis: null });
  assert.deepEqual([alone.share, alone.cap, alone.ref], [0.12, null, null], '% without known cap');
  // Page reopened next week without a new export: this counter has ended
  const ended = computePlan(resetCtx, Date.parse('2026-11-24T12:00:00Z'));
  assert.deepEqual([ended.inProgress, ended.since, ended.share], [false, null, null]);
  assert.equal(computePlan(createCtx({})), null);
});

test('plan gauge: same share and pace in dollars and tokens, displayed cap matches gauge', () => {
  const row = fields => ({
    semaine: '2026-11-15', etat: 'enCours', forfait: 'Max 5x', consomme: 60, consommeSortie: 900, plafond: null,
    sortie: null, horsEstime: null, promo: null, indicatifA: null, coupeeDepuis: null, ...fields,
  });
  const past = fields => row({
    semaine: '2026-11-08', etat: 'atteint', consomme: 100, consommeSortie: 1000, plafond: 100, sortie: 1000, ...fields,
  });
  // Midweek of Nov 15, then the following Tuesday
  const mid = Date.parse('2026-11-18T22:00:00Z'), after = Date.parse('2026-11-24T12:00:00Z');
  const read = (rows, unit, instant) => {
    const ctx = createCtx({ plafondsHebdo: ok(rows) }, { unit, generatedAt: () => instant });
    const { share, taken, offPC, ref, cap, since, used, credits } = computePlan(ctx, instant);
    // Written amount / written cap = gauge share, when derived from it
    if (credits && used && cap) close(Math.round(used / cap * 100) / 100, share);
    const pace = computePace(ctx, computePlan(ctx, instant), instant);
    return { shared: { share, taken, offPC, ref, pace }, cap: since ? since.cap : cap };
  };
  // [name, rows, expected share, cap in dollars, cap in tokens, instant]
  const cases = [
    ['past week cap', [past(), row()], 0.6, 100, 1500],
    ['already over in tokens only', [past(), row({ consommeSortie: 1100 })], 0.6, 100, 1833],
    ['already over in dollars', [past(), row({ consomme: 110 })], null, null, null],
    ['past week under promo: base cap',
      [past({ plafond: 200, plafondBase: 100, promo: 'pure' }), row()], 0.6, 100, 1500],
    ['off-PC usage', [past(), row({ horsEstime: 20 })], 0.6, 100, 1500],
    ['ended week, model mix changed after reading',
      [row({ etat: 'pasAtteint', consomme: 90, consommeSortie: 700, plafond: 150, sortie: 2000 })],
      0.6, 150, 1167, after],
    // Fable credits: excluded from plan in both units
    ['credits', [past(), row({ coutCredits: 30, sortieCredits: 600 })], 0.3, 100, 1000],
    ['credits and off-PC usage', [past(), row({ coutCredits: 30, sortieCredits: 600, horsEstime: 20 })],
      0.3, 100, 1000],
    ['credits and official %', [row({
      coutCredits: 30, sortieCredits: 600, pctDepuis: 30, plafondDepuis: 100, plafondDepuisSortie: 1000,
    })], 0.3, 100, 1000],
    ['floating-point subtraction', [past(), row({ consomme: 36.08, coutCredits: 6.08 })], 0.3, 100, 3000],
    ['all on credits', [past(), row({ coutCredits: 60, sortieCredits: 900 })], 0, 100, null],
    ['more credits than spend', [past(), row({ coutCredits: 61, sortieCredits: 900 })], 0, 100, null],
    ['nothing used', [past(), row({ consomme: 0, consommeSortie: 0 })], 0, 100, null],
    ['spent with zero output tokens', [past(), row({ consommeSortie: 0 })], 0.6, 100, null],
    ['no known cap', [row()], null, null, null],
    ['legacy export after a reset', [row({
      coupeeDepuis: '2026-11-17T10:00', depuisReset: '2026-11-17T10:00', consommeDepuis: 20, sortieDepuis: 500,
      plafondDepuis: 200,
    })], 0.1, 200, 5000],
    // With an official %, the token cap stays the exported one
    ['official %', [past(), row({ pctDepuis: 40, plafond: 150, sortie: 1200 })], 0.4, 150, 1200],
    ['official % without known cap', [past(), row({ pctDepuis: 12 })], 0.12, null, null],
    ['official %, counter cap', [past(), row({ pctDepuis: 12, plafondDepuis: 410 })], 0.12, 410, null],
    ['official %, mid-week promo',
      [row({ pctDepuis: 40, promo: 'mixte', plafond: 150, sortie: 1200 })], 0.4, 150, 1200],
  ];
  for (const [name, rows, share, inDollars, inTokens, instant = mid] of cases) {
    const usd = read(rows, 'usd', instant), tokens = read(rows, 'jetons', instant);
    assert.deepEqual(tokens.shared, usd.shared, name);
    assert.deepEqual([usd.shared.share, usd.cap, tokens.cap], [share, inDollars, inTokens], name);
  }
  // $60 of $150 at midweek, in both units: official % (40%) forecasts the same, not 900 / 1200
  assert.equal(read(cases.at(-1)[1], 'jetons', mid).shared.pace.forecast, 0.8);
});

test('Opus colors fixed across full history, regardless of filtered period', () => {
  const raw = {
    details: ok([
      detail({ jour: '2026-10-15', modele: 'Opus 5.6', cout: 10 }),
      detail({ jour: '2026-12-01', modele: 'Opus 6.0', cout: 15 }),
      detail({ jour: '2026-12-10', modele: 'Opus 5.5', cout: 5 }),
    ]),
    sessions: ok([]),
  };
  try {
    const ctx = createCtx(raw, { period: '7' });
    const rows = computeModels(ctx);
    assert.deepEqual(rows.map(m => m.model), ['Opus 5.5']);
    assert.equal(modelElement('Opus 5.5').color, 'var(--cc-opus-2)');
    assert.equal(modelElement('Opus 5.6').color, 'var(--cc-opus-1)');
    assert.equal(modelElement('Opus 6.0').color, 'var(--cc-opus-0)');
  } finally {
    registerKnownModels(null);
  }
});

// Week of Sunday Nov 15 10:00 UTC, $200 cap. HALFWAY: 84 h later, data read at that instant.
const HALFWAY = '2026-11-18T22:00:00Z';
function readPace(fields, { readAt = HALFWAY, now = readAt, unit } = {}) {
  const row = {
    semaine: '2026-11-15', etat: 'projete', forfait: 'Max 5x', consomme: 100, consommeSortie: 1000, plafond: 200,
    sortie: 4000, horsEstime: null, promo: null, indicatifA: null, coupeeDepuis: null, ...fields,
  };
  const generatedAt = () => (readAt === null ? null : Date.parse(readAt));
  const ctx = createCtx({ plafondsHebdo: ok([row]) }, { unit, generatedAt });
  const instant = Date.parse(now ?? HALFWAY);
  return computePace(ctx, computePlan(ctx, instant), instant);
}
const iso = ms => (ms === null ? null : new Date(ms).toISOString().slice(0, 16));

test('pace: forecast at reset, and cap time if reached before reset', () => {
  const read = (fields, options) => {
    const r = readPace(fields, options);
    return [r.elapsed, Math.round(r.forecast * 1000) / 1000, iso(r.capAt)];
  };
  assert.deepEqual(read({ consomme: 78 }), [0.5, 0.78, null]);
  assert.deepEqual(read({ consomme: 0 }), [0.5, 0, null]);
  assert.deepEqual(read({ consomme: 100 }), [0.5, 1, '2026-11-22T10:00'], 'exact at reset');
  // 75% in 84 h: 100% in 112 h, 4 days 16 h after Sunday 10:00
  assert.deepEqual(read({ consomme: 150 }), [0.5, 1.5, '2026-11-20T02:00']);
  // 29% here and 10% elsewhere
  assert.deepEqual(read({ consomme: 58, horsEstime: 10 }), [0.5, 0.78, null]);
  assert.deepEqual(read({}, { unit: 'jetons' }), read({}), '$100 of $200, even with 1,000 of 4,000 tokens');
  // Official % beats $100 / $200. Mid-week promo change: % shifted speed mid-way, spend did not, so spend forecasts
  assert.deepEqual(read({ pctDepuis: 40, plafondDepuis: 250 }), [0.5, 0.8, null]);
  assert.deepEqual(read({ pctDepuis: 30, plafondDepuis: 200, promo: 'mixte', consomme: 80 }), [0.5, 0.8, null]);
});

test('pace: measured at data timestamp, wall clock only changes what is already past', () => {
  const a = readPace({ consomme: 150 }), b = readPace({ consomme: 150 }, { now: '2026-11-19T08:00:00Z' });
  assert.deepEqual([b.elapsed, b.forecast, b.capAt], [a.elapsed, a.forecast, a.capAt]);
  assert.deepEqual([a.shifted, b.shifted, b.exceeded], [false, true, false]);
  // 98% in 84 h: 100% 1 h 43 later
  assert.equal(readPace({ consomme: 196 }, { now: '2026-11-19T01:00:00Z' }).exceeded, true);
  assert.equal(readPace({ consomme: 196 }).exceeded, false, 'right after a refresh');
});

test('pace: cut week, everything starts from the last reset', () => {
  const cut = {
    coupeeDepuis: '2026-11-17T10:00', depuisReset: '2026-11-17T10:00', consommeDepuis: 50, plafondDepuis: 200,
  };
  // Tuesday 10:00 to Sunday 10:00: 5 days, 2.5 elapsed
  const readAt = '2026-11-19T22:00:00Z', r = readPace(cut, { readAt });
  assert.deepEqual([r.elapsed, r.forecast, r.sinceReset], [0.5, 0.5, true]);
  const before = { ...cut, etat: 'atteint', coupeeDepuis: '2026-11-15T10:00' };
  assert.equal(readPace(before, { readAt }).forecast, 0.5, 'cap reached before reset');
  assert.equal(readPace({ ...cut, etat: 'atteint' }, { readAt }), null, 'reached since reset');
  // 12 h of 120: elapsed time known, forecast waits
  const recent = readPace(cut, { readAt: '2026-11-17T22:00:00Z' });
  assert.deepEqual([recent.elapsed, recent.forecast, recent.capAt, recent.sinceReset], [0.1, null, null, true]);
  assert.equal(readPace(cut, { readAt: '2026-11-17T09:00:00Z' }), null, 'data read before reset');
  assert.equal(readPace({ ...cut, plafondDepuis: null }, { readAt }), null, 'unknown cap');
});

test('pace: null when too late or without cap, no forecast on the first day', () => {
  const cases = {
    'data older than 24 h': [{}, { now: '2026-11-19T22:01:00Z' }],
    'unknown cap': [{ plafond: null, sortie: null }],
    'cap reached': [{ etat: 'atteint' }],
    'all used': [{ consomme: 200 }],
    'used including off-PC': [{ consomme: 180, horsEstime: 15 }],
    'week ended': [{}, { readAt: '2026-11-22T09:00:00Z', now: '2026-11-22T10:00:00Z' }],
    'export without timestamp': [{}, { readAt: null }],
  };
  for (const [name, args] of Object.entries(cases)) assert.equal(readPace(...args), null, name);
  // Even at a pace that would hit the cap: no forecast before 24 full hours
  const almost = readPace({ consomme: 190 }, { readAt: '2026-11-16T09:59:00Z' });
  assert.deepEqual([almost.forecast, almost.capAt, almost.exceeded], [null, null, false]);
  assert.ok(readPace({ consomme: 190 }, { readAt: '2026-11-16T10:00:00Z' }).capAt, '24 h elapsed');
  assert.ok(readPace({}, { now: '2026-11-19T22:00:00Z' }), '24 h old data');
});

test('pace: still 168 h during DST change week', () => {
  const r = readPace({ semaine: '2026-10-18' }, { readAt: '2026-10-21T22:00:00Z' });
  assert.deepEqual([r.elapsed, iso(r.end)], [0.5, '2026-10-25T10:00']);
});

test('quality (#139): sums off-PC points and checks caps across reset-split segments; handles errors and slugs', () => {
  const splitWeek = {
    semaine: '2026-11-15', plafond: null, horsEstime: null,
    parties: [
      { debutPartie: '2026-11-15T10:00', plafond: 180, horsEstime: 12.5 },
      { debutPartie: '2026-11-18T12:00', plafond: null, horsEstime: 4.5 },
    ],
  };
  const normalWeek = { semaine: '2026-11-22', plafond: null, horsEstime: 3 };
  const raw = {
    details: ok([detail({ jour: '2026-11-20', modele: 'claude-opus-9-9', cout: 0, sansTarif: true, appels: 2 })]),
    plafondsHebdo: ok([splitWeek, normalWeek]),
    sessions: ok([]),
  };
  const ctx = createCtx(raw, { modelName });
  const q = computeClaudeQuality(ctx);
  assert.deepEqual([q.weeks, q.weeksWithCap, q.offPCPoints, q.unpriced], [2, 1, 20, 2]);
  // Errored modeles table yields null ("—"), never a false 0
  const errored = createCtx({ ...raw, details: { status: 'error', data: [] } }, { modelName });
  assert.equal(computeClaudeQuality(errored).unpriced, null);
  const prevDoc = globalThis.document;
  globalThis.document = createDocument();
  try {
    const dl = new Node('dl');
    VIEW_DRAWS.vueQualite(dl, { ...ctx, int: String, dec: String });
    assert.match(dl.children[0].textContent, /\(Claude Opus 9\.9\).*2$/);
    VIEW_DRAWS.vueQualite(dl, { ...errored, int: String, dec: String });
    assert.match(dl.children[0].textContent, /—$/);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('days CSV (#139): rounds merged reset-day float sums and gates button on period rows', () => {
  const raw = {
    details: ok([
      detail({ jour: '2026-11-15', semaine: '2026-11-08', modele: 'Opus 5.5', cout: 1.111111 }),
      detail({ jour: '2026-11-15', semaine: '2026-11-15', modele: 'Opus 5.5', cout: 2.222222 }),
      detail({ jour: '2026-11-20', semaine: '2026-11-15', modele: 'Haiku 5.5', cout: 1 }),
    ]),
    semaines: ok([{ debut: '2026-11-08', manque: '' }, { debut: '2026-11-15', manque: '' }]),
    sessions: ok([]),
  };
  const ctx = createCtx(raw, { lang: 'en' });
  const line = buildDaysCsv(ctx).content.split('\r\n')[1];
  assert.match(line, /^2026-11-15,Opus 5\.5,2,3\.333333,/);
  // Boundary week has activity on Nov 15 & Nov 20, while selected period Nov 16..19 has 0 daily rows
  const boundary = createCtx(raw, { period: '2026-11-16..2026-11-19', grain: 'semaines' });
  assert.equal(computeTrends(boundary).columns.some(c => c.calls > 0), true);
  assert.equal(hasDaysCsv(boundary), false);
  assert.equal(buildDaysCsv(boundary).rowCount, 0);
});

test('older export guards (#139): ifKnown, missing consommeSortie, missing sousAgents, partial $0 in tokens', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-18T12:00:00Z') });
  assert.equal(ifKnown(undefined, v => `${v}!`, 'fallback'), 'fallback');
  assert.equal(ifKnown(null, v => `${v}!`, 'fallback'), 'fallback');
  assert.equal(ifKnown(0, v => `${v}!`, 'fallback'), '0!');

  // Plan week in tokens mode on an export predating consommeSortie / sortieDepuis: never NaN
  const oldPlan = createCtx({
    plafondsHebdo: ok([
      { semaine: '2026-11-08', etat: 'atteint', consomme: 90, plafond: 100 },
      { semaine: '2026-11-15', etat: 'enCours', consomme: 40, plafond: 100 },
    ]),
  }, { unit: 'jetons' });
  const plan = computePlan(oldPlan);
  assert.deepEqual([plan.used, plan.prev, plan.share, plan.inProgress], [null, null, 0.4, true]);

  // Pre-0.9 sessions without sousAgents property: sessionsWithSubagents is null, omitting false "none with subagents"
  const oldSessionRow = {
    session: 's1', jour: '2026-11-20', jourFin: '2026-11-20', modele: 'Opus 5.5', cout: 1, appels: 1,
  };
  const oldSessions = createCtx({
    details: ok([detail({ jour: '2026-11-20', modele: 'Opus 5.5', cout: 0, jetons: 0, appelsIncomplets: 1 })]),
    sessions: ok([oldSessionRow]),
  }, { unit: 'jetons' });
  // Inject appelsIncomplets past prepareRow to test partial $0 with 0 tokens (perMillion === null)
  oldSessions.table('modeles').data[0].appelsIncomplets = 1;
  const keys = computeKeyFigures(oldSessions);
  assert.deepEqual([keys.sessions, keys.sessionsWithSubagents, keys.perMillion, keys.partial], [1, null, null, true]);
  const prevDoc = globalThis.document;
  globalThis.document = createDocument();
  try {
    const planEl = new Node('div');
    const drawCtx = {
      ...oldPlan, lang: 'fr', longDay: s => s, shortDay: s => s, parisTime: () => '11:00', fmt: String,
      usd: v => `${v} $`, pct: v => `${Math.round(v * 100)} %`,
    };
    VIEW_DRAWS.vueForfait(planEl, drawCtx);
    assert.doesNotMatch(planEl.textContent, /NaN/);
    assert.match(planEl.textContent, /non fourni/);

    for (const [lang, expected] of [['fr', /^total partiel/], ['en', /^partial total/]]) {
      Object.assign(labels, { lang, formats: LANGUAGES[lang] });
      const keysEl = new Node('div');
      const keysCtx = {
        ...oldSessions, lang, int: String, compact: String, usd: v => `${v} $`, usdMilli: v => `${v} $`,
        pctFine: v => `${v}`, shortDay: s => s,
      };
      VIEW_DRAWS.vueCles(keysEl, keysCtx);
      assert.equal(keysEl.children[2].children[2].textContent, '');
      assert.match(keysEl.children[3].children[2].textContent, expected, lang);
    }
  } finally {
    Object.assign(labels, { lang: 'fr', formats: LANGUAGES.fr });
    globalThis.document = prevDoc;
  }
});
