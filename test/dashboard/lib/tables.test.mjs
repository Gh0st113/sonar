// Tests for dashboard tables (tables.mjs), from donnees.json computed on a few hand-written replies:
// continuous days and weeks, model series, sessions, codes, 5h caps, legacy format.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTables, isLegacyFormat, autoKey, GROUPS } from '../../../plugin/dashboard/lib/tables.mjs';
import { BUILTIN_PRICES } from '../../../plugin/dashboard/lib/prices.mjs';
import { checkData, formatReport } from '../../../plugin/dashboard/lib/checks.mjs';
import { aggregate } from '../../../plugin/dashboard/lib/aggregates.mjs';
import { DEFAULT_CYCLE } from '../../../plugin/dashboard/lib/week.mjs';

const prices = {
  'Opus 5.5': [4, 20, 0.20], 'Haiku 5.5': [0.10, 0.50, 0.01], 'Opus 4.6': [5, 25, 0.50], 'Fable 5.2': [8, 40, 0.20],
};
const makeCall = (ts, fields = {}) => ({
  ts, projet: 'p1', session: 'session-1', sousAgent: false, modele: 'Opus 5.5',
  entree: 0, ecritureCache: 0, ecriture1h: 0, ecriture5m: 0, lectureCache: 0, sortie: 50000, reflexion: 0, ...fields,
}); // $1 by default: 50,000 Opus 5.5 output tokens
const NO_PROMO = { promo: null, multiplicateur: null };
const dataFrom = calls => aggregate({
  calls, limits: [], readings: [], prices, tiers: {}, cycle: DEFAULT_CYCLE, resets: {}, exactResets: [],
});
const build = (data, opts = {}) => buildTables(data, {
  cycle: DEFAULT_CYCLE, resets: {}, exactResets: [], plans: [], gaps: [],
  now: Date.parse('2026-11-18T12:00:00Z'), ...opts,
});

test('continuous days: a day with no calls is 0, a declared gap shows even after the data', () => {
  const data = dataFrom([makeCall('2026-11-16T12:00:00Z'), makeCall('2026-11-18T12:00:00Z')]);
  const { tables } = build(data, { gaps: [['2026-11-19', '2026-11-19', 'lost logs']] });
  assert.deepEqual(tables.jours, [
    { jour: '2026-11-16', cout: 1, appels: 1, jetons: 50000, manque: '' },
    { jour: '2026-11-17', cout: 0, appels: 0, jetons: 0, manque: '' },
    { jour: '2026-11-18', cout: 1, appels: 1, jetons: 50000, manque: '' },
    { jour: '2026-11-19', cout: 0, appels: 0, jetons: 0, manque: 'lost logs' },
  ]);
  assert.equal(tables.semaines.find(s => s.debut === '2026-11-15').manque, 'lost logs');
});

test('reglages (#16): context goal written into the single row, 0.5 by default', () => {
  const data = dataFrom([makeCall('2026-11-16T12:00:00Z')]);
  assert.equal(build(data).tables.reglages[0].partMaxContexte, 0.5);
  assert.equal(build(data, { contextGoal: { maxShare: 0.4 } }).tables.reglages[0].partMaxContexte, 0.4);
  assert.equal(build(data).tables.reglages.length, 1);
});

test('reglages: log-read timestamp copied, null for a donnees.json lacking it', () => {
  const data = dataFrom([makeCall('2026-11-16T12:00:00Z')]);
  const genereLe = '2026-11-18T11:48:00.000Z';
  assert.equal(build({ ...data, genereLe }).tables.reglages[0].genereLe, genereLe);
  assert.equal(build({ ...data, genereLe: undefined }).tables.reglages[0].genereLe, null);
});

test('continuous weeks: empty week is 0, current week appears even with no reply yet', () => {
  const data = dataFrom([makeCall('2026-11-02T12:00:00Z'), makeCall('2026-11-16T12:00:00Z')]);
  const { tables } = build(data, { now: Date.parse('2026-11-23T12:00:00Z') });
  assert.deepEqual(tables.semaines.map(s => [s.debut, s.cout]),
    [['2026-11-01', 1], ['2026-11-08', 0], ['2026-11-15', 1], ['2026-11-22', 0]]);
  assert.deepEqual(tables.plafondsHebdo.map(l => l.etat), ['pasAtteint', 'pasAtteint', 'pasAtteint', 'enCours']);
});

test('model outside GROUPS: automatic series, same columns in every row', () => {
  const data = dataFrom([
    makeCall('2026-11-10T12:00:00Z'),
    makeCall('2026-11-16T12:00:00Z', { modele: 'Opus 4.6', sortie: 1000 }),
  ]);
  const { tables, series, unknown } = build(data);
  assert.equal(autoKey('Opus 4.6'), 'm_opus_4-6');
  assert.deepEqual(unknown, ['Opus 4.6']);
  assert.ok(series.includes('opus55') && series.includes('m_opus_4-6'));
  for (const row of tables.semaines) {
    for (const key of ['opus55', 'm_opus_4-6', 'jopus55', 'jm_opus_4-6']) {
      assert.ok(key in row, `${row.debut}: ${key}`);
    }
  }
  const [before, after] = tables.semaines;
  assert.equal(before.opus55, 1);
  assert.equal(before['m_opus_4-6'], 0);
  assert.equal(after['jm_opus_4-6'], 1000);
});

test('sessions: sorted by descending cost, primary model = one with most replies', () => {
  const data = dataFrom([
    makeCall('2026-11-16T09:00:00Z', { session: 'small-session' }),
    makeCall('2026-11-16T10:00:00Z', { session: 'large-session', sortie: 100000 }),
    makeCall('2026-11-16T10:05:00Z', { session: 'large-session', modele: 'Haiku 5.5', sortie: 10 }),
    makeCall('2026-11-16T10:06:00Z', { session: 'large-session', modele: 'Haiku 5.5', sortie: 10 }),
  ]);
  const { tables } = build(data);
  assert.deepEqual(tables.sessions.map(s => [s.session, s.modele, s.debut]),
    [['large-se', 'Haiku 5.5', '2026-11-16 10:00'], ['small-se', 'Opus 5.5', '2026-11-16 09:00']]);
});

test('sessions: tokens by type including subagents, and unpriced replies across all models', () => {
  const data = dataFrom([
    makeCall('2026-11-16T10:00:00Z', {
      session: 'types', entree: 1, ecritureCache: 20, lectureCache: 300, sortie: 4000,
    }),
    makeCall('2026-11-16T10:01:00Z', {
      session: 'types', sousAgent: true, entree: 2, ecritureCache: 30, lectureCache: 400, sortie: 5000,
    }),
    // Priced primary model; two other unpriced ones, including a subagent
    makeCall('2026-11-16T11:00:00Z', { session: 'mixed' }),
    makeCall('2026-11-16T11:01:00Z', { session: 'mixed' }),
    makeCall('2026-11-16T11:01:30Z', { session: 'mixed' }),
    makeCall('2026-11-16T11:02:00Z', { session: 'mixed', modele: 'Claude Future 9' }),
    makeCall('2026-11-16T11:02:30Z', { session: 'mixed', modele: 'Claude Future 9' }),
    makeCall('2026-11-16T11:03:00Z', { session: 'mixed', modele: 'Claude Future 10', sousAgent: true }),
    makeCall('2026-11-16T12:00:00Z', { session: 'unknown', modele: 'Claude Future 9' }),
    makeCall('2026-11-16T12:01:00Z', { session: 'unknown', modele: 'Claude Future 10' }),
  ]);
  // Direct output, then reloaded donnees.json: sansTarif absent, derived from data.tarifs
  for (const loaded of [data, { ...data, sansTarif: undefined, tarifs: prices }]) {
    const byId = Object.fromEntries(build(loaded).tables.sessions.map(s => [s.session, s]));
    const { entree, ecritureCache, lectureCache, sortie, jetons } = byId.types;
    assert.deepEqual([entree, ecritureCache, lectureCache, sortie, jetons], [3, 50, 700, 9000, 9753]);
    assert.deepEqual(['types', 'mixed', 'unknown'].map(id => byId[id].appelsSansTarif), [0, 3, 2]);
    assert.equal(byId.mixed.sansTarif, false);
  }
});

test('projets: cost stays $0, unpriced replies are reported', () => {
  const data = dataFrom([
    makeCall('2026-11-16T10:00:00Z'), makeCall('2026-11-16T10:01:00Z', { modele: 'Claude Future 9' }),
    makeCall('2026-11-17T10:00:00Z', { projet: 'p2', modele: 'Claude Future 9' }),
  ]);
  assert.deepEqual(build(data).tables.projets, [
    { jour: '2026-11-16', projet: 'p1', cout: 1, appels: 2, jetons: 100000, appelsSansTarif: 1 },
    { jour: '2026-11-17', projet: 'p2', cout: 0, appels: 1, jetons: 50000, appelsSansTarif: 1 },
  ]);
});

test('token types and context buckets: codes only, page produces display labels', () => {
  const data = dataFrom([makeCall('2026-11-16T12:00:00Z', { entree: 40000, lectureCache: 80000 })]); // 120k
  const { tables } = build(data);
  assert.deepEqual(tables.types.map(t => t.type), ['cacheRead', 'cacheWrite', 'output', 'input']);
  assert.deepEqual(tables.contexte.map(c => [c.tranche, c.appels]),
    [['0-50k', 0], ['50-100k', 0], ['100-150k', 1], ['150-250k', 0], ['250k+', 0]]);
});

test('token types: one row per Paris day and type, sum matches total', () => {
  const data = dataFrom([
    makeCall('2026-11-16T12:00:00Z'), // 50,000 Opus 5.5 output tokens = $1
    // 23:30 UTC = 00:30 in Paris on the 18th: counted on the 18th, not the 17th
    makeCall('2026-11-17T23:30:00Z', { entree: 40000, lectureCache: 100000, sortie: 0 }),
  ]);
  const { tables } = build(data);
  // 40,000 input tokens at $4/M = $0.16; 100,000 cache read at $0.20/M = $0.02
  assert.deepEqual(tables.types, [
    { jour: '2026-11-16', type: 'cacheRead', jetons: 0, cout: 0 },
    { jour: '2026-11-16', type: 'cacheWrite', jetons: 0, cout: 0 },
    { jour: '2026-11-16', type: 'output', jetons: 50000, cout: 1 },
    { jour: '2026-11-16', type: 'input', jetons: 0, cout: 0 },
    { jour: '2026-11-18', type: 'cacheRead', jetons: 100000, cout: 0.02 },
    { jour: '2026-11-18', type: 'cacheWrite', jetons: 0, cout: 0 },
    { jour: '2026-11-18', type: 'output', jetons: 0, cout: 0 },
    { jour: '2026-11-18', type: 'input', jetons: 40000, cout: 0.16 },
  ]);
  const sum = k => tables.types.reduce((s, t) => s + t[k], 0);
  assert.equal(sum('jetons'), 190000);
  assert.equal(Math.round(sum('cout') * 100) / 100, Math.round(data.total.cout * 100) / 100);
});

test('5h caps: readings >= 50% only, sorted by moment', () => {
  const data = {
    ...dataFrom([makeCall('2026-11-16T07:00:00Z')]),
    plafonds: [{ type: '5h', atteinte: '2026-11-16T10:00:00Z', cout: 11, jetonsSortie: 3 }],
    projections: [
      { type: '5h', releve: '2026-11-16T09:00:00Z', pct: 40, plafondProjete: 10, sortieProjetee: 1 },
      { type: '5h', releve: '2026-11-16T08:00:00Z', pct: 60, plafondProjete: 12, sortieProjetee: 2 },
    ],
  };
  assert.deepEqual(build(data).tables.plafonds5h, [
    { moment: '2026-11-16T08:00', etat: 'projete', pct: 60, plafond: 12, sortie: 2, ...NO_PROMO },
    { moment: '2026-11-16T10:00', etat: 'atteint', pct: null, plafond: 11, sortie: 3, ...NO_PROMO },
  ]);
});

test('5h caps (#134): window straddling promotion start, then full window in promotion', () => {
  const promotions = [{
    debut: Date.parse('2026-11-16T10:00:00Z'), fin: Date.parse('2026-11-17T10:00:00Z'), multiplicateur: 2,
    fable: true, note: '',
  }];
  const reading = (ts, cinqH, cinqHReset) => ({ ts, cinqH, cinqHReset });
  const data = aggregate({
    // Base cap $10: $3 at 1x (30%), then $4 at 2x (20%) -> 50%; next window: $10 at 2x -> 50%
    calls: [
      makeCall('2026-11-16T09:00:00Z', { sortie: 150000 }), makeCall('2026-11-16T11:00:00Z', { sortie: 200000 }),
      makeCall('2026-11-16T14:00:00Z', { sortie: 500000 }),
    ],
    readings: [
      reading('2026-11-16T11:30:00Z', 50, '2026-11-16T13:00:00Z'),
      reading('2026-11-16T14:30:00Z', 50, '2026-11-16T18:00:00Z'),
    ],
    limits: [], prices, tiers: {}, cycle: DEFAULT_CYCLE, resets: {}, exactResets: [], promotions,
  });
  assert.deepEqual(build(data).tables.plafonds5h, [
    // $7 spent + (10 - 5) x 2; tokens in the same ratio: 350,000 x 17 / 7
    {
      moment: '2026-11-16T11:30', etat: 'projete', pct: 50, plafond: 17, sortie: 850000,
      promo: 'mixte', multiplicateur: null,
    },
    {
      moment: '2026-11-16T14:30', etat: 'projete', pct: 50, plafond: 20, sortie: 1000000,
      promo: 'pure', multiplicateur: 2,
    },
  ]);
});

test('declared resets: one row per reset of both forms, sorted by week then instant', () => {
  const exact = (when, week, type = 'hebdo') => ({ when: Date.parse(when), type, note: 'n', week });
  const { tables } = build(dataFrom([makeCall('2026-11-16T12:00:00Z')]), {
    resets: { '2026-11-08': 'Sunday' },
    exactResets: [
      exact('2026-11-17T12:00:00Z', '2026-11-15', 'fable'),
      exact('2026-11-16T12:00:00Z', '2026-11-15', 'hebdo'),
    ],
  });
  assert.deepEqual(tables.resets, [
    { quand: '', type: 'hebdo', note: 'Sunday', semaine: '2026-11-08' },
    { quand: '2026-11-16T12:00', type: 'hebdo', note: 'n', semaine: '2026-11-15' },
    { quand: '2026-11-17T12:00', type: 'fable', note: 'n', semaine: '2026-11-15' },
  ]);
});

test('plafondsFable (#6): empty by default, populated when a weekly Fable reading exists', () => {
  assert.deepEqual(build(dataFrom([makeCall('2026-11-16T12:00:00Z')])).tables.plafondsFable, []);
  const data = aggregate({
    calls: [makeCall('2026-11-16T12:00:00Z', { modele: 'Fable 5.2', sortie: 50000 })], // $2 Fable
    limits: [],
    readings: [{ ts: '2026-11-17T12:00:00Z', fable: 25, fableReset: '2026-11-22T10:00:00Z' }],
    prices, tiers: {}, cycle: DEFAULT_CYCLE, resets: {}, exactResets: [],
  });
  const { tables } = build(data);
  assert.equal(tables.plafondsFable.length, 1);
  assert.equal(tables.plafondsFable[0].plafond, 8);
  assert.equal(tables.plafondsFable[0].sortie, 200000);
});

test('isLegacyFormat: donnees.json missing per-day fields or reset segments -> rejected', () => {
  const data = dataFrom([makeCall('2026-11-16T12:00:00Z')]);
  assert.equal(isLegacyFormat(data), false);
  assert.equal(isLegacyFormat({ ...data, jourProjet: undefined }), true);
  assert.equal(isLegacyFormat({ ...data, projections: [{ type: 'hebdo' }] }), true);
  // Folder counter: 0 is normal, only its absence is legacy
  assert.equal(data.jourProjet['2026-11-16'].p1.appelsSansTarif, 0);
  const { appelsSansTarif, ...withoutCounter } = data.jourProjet['2026-11-16'].p1;
  assert.equal(isLegacyFormat({ ...data, jourProjet: { '2026-11-16': { p1: withoutCounter } } }), true);
  assert.equal(isLegacyFormat(dataFrom([])), false);
});

test('rebuilds: total row per day plus one per present cause; missing field = legacy format', () => {
  const data = dataFrom([
    makeCall('2026-11-16T10:00:00Z', { sortie: 0, lectureCache: 200000 }),
    makeCall('2026-11-16T10:31:00Z', { sortie: 0, ecritureCache: 40000, ecriture5m: 40000, lectureCache: 15000 }),
  ]);
  assert.deepEqual(build(data).tables.reconstructions, [
    { jour: '2026-11-16', fil: 'principal', cause: 'total', nombre: 2, jetons: 40000, cout: 0.2 },
    { jour: '2026-11-16', fil: 'principal', cause: 'pause', nombre: 1, jetons: 40000, cout: 0.2 },
  ]);
  const { jourReconstructions, ...legacy } = data;
  assert.equal(isLegacyFormat(legacy), true);
});

test('details and hours (#152): per model; reset day is shared between two weeks', () => {
  // Sunday 15/11: reset at 10:00 UTC, 11:00 in Paris
  const data = dataFrom([
    makeCall('2026-11-15T08:59:00Z', { entree: 1000, lectureCache: 60000 }),
    makeCall('2026-11-15T12:30:00Z', { ecritureCache: 260000, ecriture5m: 260000 }),
    makeCall('2026-11-15T12:40:00Z', { modele: 'Unknown 1', sortie: 7 }),
  ]);
  const { tables } = build(data);
  const buckets = (...n) => Object.fromEntries(
    ['0-50k', '50-100k', '100-150k', '150-250k', '250k+'].map((code, i) => [code, n[i]]),
  );
  const opus = { modele: 'Opus 5.5', appels: 1, sortie: 50000, sansTarif: false };
  const before = { ...opus, cout: 1.016, jetons: 111000, entree: 1000, ecritureCache: 0, lectureCache: 60000 };
  const after = { ...opus, cout: 2.3, jetons: 310000, entree: 0, ecritureCache: 260000, lectureCache: 0 };
  const unknown = {
    modele: 'Unknown 1', cout: 0, appels: 1, jetons: 7, entree: 0, ecritureCache: 0, lectureCache: 0, sortie: 7,
    sansTarif: true,
  };
  const day = '2026-11-15';
  assert.deepEqual(tables.details, [
    {
      jour: day, semaine: '2026-11-08', ...before, coutEntree: 0.004, coutEcriture: 0, coutLecture: 0.012,
      coutSortie: 1, ...buckets(0, 1, 0, 0, 0),
    },
    { jour: day, semaine: '2026-11-15', ...after, coutEntree: 0, coutEcriture: 1.3, coutLecture: 0, coutSortie: 1,
      ...buckets(0, 0, 0, 0, 1) },
    { jour: day, semaine: '2026-11-15', ...unknown, coutEntree: 0, coutEcriture: 0, coutLecture: 0, coutSortie: 0,
      ...buckets(1, 0, 0, 0, 0) },
  ]);
  assert.deepEqual(tables.heures, [
    { jour: day, heure: 9, ...before }, { jour: day, heure: 13, ...after }, { jour: day, heure: 13, ...unknown },
  ]);
  for (const field of ['details', 'heures']) assert.equal(isLegacyFormat({ ...data, [field]: undefined }), true);
});

test('details and hours: checked against total, token types and context sizes', () => {
  const data = dataFrom([makeCall('2026-11-16T12:00:00Z', { entree: 3 })]);
  const { tables, series } = build(data);
  const anomalies = (name, field, value) => checkData({ ...data, tarifs: prices }, {
    ...tables, [name]: [{ ...tables[name][0], [field]: value }],
  }, { now: Date.parse('2026-11-18T12:00:00Z'), groups: series }).anomalies;
  assert.deepEqual(anomalies('details', 'appels', 1), []);
  assert.match(anomalies('details', 'cout', 1.2).join(), /sum of cout in "details"/);
  assert.match(anomalies('heures', 'jetons', 5).join(), /sum of jetons in "heures"/);
  assert.match(anomalies('details', 'coutSortie', 0.5).join(), /types = \$0\.5 != cost \$1/);
  assert.match(anomalies('details', '0-50k', 2).join(), /context sizes = 2 != 1 calls/);
});

test('5h caps (#134): 100% reading before a promotion -> window stops there, not flagged', () => {
  const promotions = [{
    debut: Date.parse('2026-11-16T10:00:00Z'), fin: Date.parse('2026-11-17T10:00:00Z'), multiplicateur: 2,
    fable: true, note: '',
  }];
  const data = aggregate({
    calls: [makeCall('2026-11-16T09:00:00Z', { sortie: 500000 })],
    readings: [{ ts: '2026-11-16T09:30:00Z', cinqH: 100, cinqHReset: '2026-11-16T13:00:00Z' }],
    limits: [], prices, tiers: {}, cycle: DEFAULT_CYCLE, resets: {}, exactResets: [], promotions,
  });
  assert.deepEqual(build(data).tables.plafonds5h, [
    { moment: '2026-11-16T09:30', etat: 'projete', pct: 100, plafond: 10, sortie: 500000, ...NO_PROMO },
  ]);
});

test('months (#68): continuous months over 3 years (Paris), unrounded sums, series, gaps and checks', () => {
  // 170 Opus 5.5 output tokens = $0.0034 (rounds to $0.00 per day, but 3 x $0.0034 = $0.0102 -> $0.01 for the
  // month when summing parJour and jourModeleTotal before rounding).
  const data = dataFrom([
    makeCall('2025-11-20T12:00:00Z', { sortie: 50000 }), // 2025-11: $1
    // 2025-12-31 23:30 UTC = 2026-01-01 00:30 in Paris: counted in Jan 2026, Dec 2025 stays empty (0)
    makeCall('2025-12-31T23:30:00Z', { sortie: 100000 }), // 2026-01: $2
    makeCall('2026-06-02T12:00:00Z', { sortie: 170 }),
    makeCall('2026-06-10T12:00:00Z', { sortie: 170 }),
    makeCall('2026-06-18T12:00:00Z', { sortie: 170 }),
    makeCall('2027-02-05T12:00:00Z', { modele: 'Opus 4.6', sortie: 40000 }), // 40k x $25/M = $1
  ]);
  const now = Date.parse('2027-02-10T12:00:00Z');
  const gaps = [
    ['2026-03-04', '2026-03-06', 'disk failure'],
    ['2026-03-20', '2026-03-21', 'second gap'],
  ];
  const { tables, series } = build(data, { now, gaps });

  assert.equal(Object.keys(tables).length, 19);
  // Nov 2025 to Feb 2027 inclusive = 16 continuous months with no gap in YYYY-MM keys
  assert.equal(tables.mois.length, 16);
  assert.equal(tables.mois[0].mois, '2025-11');
  assert.equal(tables.mois.at(-1).mois, '2027-02');

  const dec2025 = tables.mois.find(m => m.mois === '2025-12');
  assert.equal(dec2025.cout, 0);
  assert.equal(dec2025.appels, 0);
  assert.equal(dec2025.jetons, 0);
  assert.equal(dec2025.manque, '');

  const jan2026 = tables.mois.find(m => m.mois === '2026-01');
  assert.equal(jan2026.cout, 2);
  assert.equal(jan2026.opus55, 2);
  assert.equal(jan2026.jopus55, 100000);

  // First gap reason of the month kept, month otherwise has no calls
  const mar2026 = tables.mois.find(m => m.mois === '2026-03');
  assert.equal(mar2026.cout, 0);
  assert.equal(mar2026.manque, 'disk failure');

  // Exact sum before rounding: the 3 June days each show $0 in jours, but $0.01 for the month
  const juneDays = tables.jours.filter(j => j.jour.startsWith('2026-06'));
  assert.equal(juneDays.reduce((s, j) => s + j.cout, 0), 0);
  const jun2026 = tables.mois.find(m => m.mois === '2026-06');
  assert.equal(jun2026.cout, 0.01);
  assert.equal(jun2026.opus55, 0.01);
  assert.equal(jun2026.jopus55, 510);

  const feb2027 = tables.mois.find(m => m.mois === '2027-02');
  assert.equal(feb2027['m_opus_4-6'], 1);
  assert.equal(feb2027['jm_opus_4-6'], 40000);

  // Same set of series and j... columns as semaines on every row
  const weekCols = Object.keys(tables.semaines[0]).filter(k => k !== 'debut').sort();
  for (const row of tables.mois) {
    assert.deepEqual(Object.keys(row).filter(k => k !== 'mois').sort(), weekCols);
  }

  // Full checks on multi-year dataset: OK, and detects a mismatch on mois
  const dataWithPrices = { ...data, tarifs: prices };
  const ok = checkData(dataWithPrices, tables, { now, groups: series });
  assert.equal(formatReport(ok), 'CHECKS: OK', formatReport(ok));

  const badGroup = structuredClone(tables);
  badGroup.mois.find(m => m.mois === '2027-02')['m_opus_4-6'] = 0;
  const errGroup = checkData(dataWithPrices, badGroup, { now, groups: series });
  assert.ok(errGroup.anomalies.some(a => a.includes('month 2027-02: groups')));

  const badTokens = structuredClone(tables);
  badTokens.mois.find(m => m.mois === '2026-01').jopus55 = 0;
  const errTokens = checkData(dataWithPrices, badTokens, { now, groups: series });
  assert.ok(errTokens.anomalies.some(a => a.includes('month 2026-01: group tokens')));
});

test('reglages and plafondsFable (#98): dedicated timeZone separate from cycle UTC fuseau', () => {
  const data = aggregate({
    calls: [makeCall('2026-01-01T03:30:00Z', { modele: 'Fable 5.2', sortie: 50000 })],
    limits: [],
    // Opening 2026-01-01T03:00Z = 2025-12-31 22:00 in New York (vs 2026-01-01 04:00 in Paris)
    readings: [{ ts: '2026-01-01T04:00:00Z', fable: 25, fableReset: '2026-01-08T03:00:00Z' }],
    prices, tiers: {}, cycle: DEFAULT_CYCLE, resets: {}, exactResets: [], timeZone: 'America/New_York',
  });
  const { tables } = build(data, {
    now: Date.parse('2026-01-02T12:00:00Z'), timeZone: 'America/New_York',
  });
  assert.equal(tables.reglages[0].fuseau, 'UTC');
  assert.equal(tables.reglages[0].timeZone, 'America/New_York');
  assert.equal(tables.plafondsFable[0].semaine, '2025-12-31');
});

test('plafondsHebdo (#102): carries each week\'s plan and stays compatible with checks.mjs', () => {
  const data = dataFrom([
    makeCall('2026-11-02T12:00:00Z'),
    makeCall('2026-11-09T12:00:00Z'),
    makeCall('2026-11-16T12:00:00Z'),
    makeCall('2026-11-23T12:00:00Z'),
  ]);
  const plans = [
    { date: '2026-11-09', week: '2026-11-08', plan: 'Pro', changed: false },
    { date: '2026-11-16', week: '2026-11-15', plan: 'Max 5x', changed: true },
  ];
  const now = Date.parse('2026-11-24T12:00:00Z');
  const { tables, series } = build(data, {
    plans, resets: { '2026-11-22': 'manual reset' }, now,
  });
  assert.deepEqual(tables.plafondsHebdo.map(r => [r.semaine, r.forfait]), [
    ['2026-11-01', null],
    ['2026-11-08', 'Pro'],
    ['2026-11-15', 'Max 5x'],
    ['2026-11-22', 'Max 5x'],
  ]);
  const dataWithPrices = { ...data, tarifs: prices };
  assert.equal(formatReport(checkData(dataWithPrices, tables, { now, groups: series })), 'CHECKS: OK');

  // Legacy export without forfait column: accepted with no anomaly
  const legacy = structuredClone(tables);
  for (const r of legacy.plafondsHebdo) delete r.forfait;
  assert.equal(formatReport(checkData(dataWithPrices, legacy, { now, groups: series })), 'CHECKS: OK');

  // Inconsistent plan in plafondsHebdo: anomaly reported
  const broken = structuredClone(tables);
  broken.plafondsHebdo[2].forfait = 'Pro';
  const err = checkData(dataWithPrices, broken, { now, groups: series });
  assert.ok(err.anomalies.some(a => a.includes('week 2026-11-15: plan')));
});

test('sessions and modeles (#103): sousAgents, sansTarif (direct and reloaded) and consistency checks', () => {
  const data = dataFrom([
    makeCall('2026-11-16T10:00:00Z', { session: 'no-sa', sortie: 50000 }),
    makeCall('2026-11-16T11:00:00Z', { session: 'with-sa', sortie: 50000 }),
    makeCall('2026-11-16T11:02:00Z', {
      session: 'with-sa', sousAgent: true, entree: 2000, lectureCache: 8000, sortie: 5000,
    }),
    makeCall('2026-11-16T12:00:00Z', {
      session: 'unknown', modele: 'Claude Future 9', entree: 1000, sortie: 4000,
    }),
  ]);
  const { tables } = build(data);

  const byId = Object.fromEntries(tables.sessions.map(s => [s.session, s]));
  assert.equal(byId['no-sa'].sousAgents, 0);
  assert.equal(byId['no-sa'].sansTarif, false);
  assert.equal(byId['with-sa'].sousAgents, 15000);
  assert.equal(byId['with-sa'].sansTarif, false);
  assert.equal(byId.unknown.sousAgents, 0);
  assert.equal(byId.unknown.sansTarif, true);

  const byMod = Object.fromEntries(tables.modeles.map(m => [m.modele, m]));
  assert.equal(byMod['Opus 5.5'].sansTarif, false);
  assert.equal(byMod['Claude Future 9'].sansTarif, true);

  // Reloading donnees.json from disk: sansTarif absent, derived from data.tarifs
  const reloaded = { ...data, sansTarif: undefined, tarifs: prices };
  const { tables: reloadedTables } = build(reloaded);
  assert.equal(reloadedTables.modeles.find(m => m.modele === 'Claude Future 9').sansTarif, true);
  assert.equal(reloadedTables.modeles.find(m => m.modele === 'Opus 5.5').sansTarif, false);
  assert.equal(reloadedTables.sessions.find(s => s.session === 'unknown').sansTarif, true);
  assert.equal(reloadedTables.sessions.find(s => s.session === 'with-sa').sansTarif, false);

  // Checks on clean data (priced models only) + anomaly detection on sousAgents
  const clean = dataFrom([
    makeCall('2026-11-16T11:00:00Z', { session: 'with-sa', sortie: 50000 }),
    makeCall('2026-11-16T11:02:00Z', { session: 'with-sa', sousAgent: true, sortie: 10000 }),
  ]);
  const { tables: cleanTables, series: cleanSeries } = build(clean);
  const cleanWithPrices = { ...clean, tarifs: prices };
  const opts = { now: Date.parse('2026-11-18T12:00:00Z'), groups: cleanSeries };
  assert.equal(formatReport(checkData(cleanWithPrices, cleanTables, opts)), 'CHECKS: OK');

  // Backward compatibility: an older export without the sousAgents column passes cleanly
  const legacy = structuredClone(cleanTables);
  delete legacy.sessions[0].sousAgents;
  assert.equal(formatReport(checkData(cleanWithPrices, legacy, opts)), 'CHECKS: OK');

  // Anomaly: sousAgents > jetons
  const tooLarge = structuredClone(cleanTables);
  tooLarge.sessions[0].sousAgents = tooLarge.sessions[0].jetons + 1;
  const errExceeds = checkData(cleanWithPrices, tooLarge, opts);
  assert.ok(errExceeds.anomalies.some(a => a.includes('sousAgents') && a.includes('> jetons')));

  // Anomaly: negative sousAgents
  const negative = structuredClone(cleanTables);
  negative.sessions[0].sousAgents = -5;
  const errNeg = checkData(cleanWithPrices, negative, opts);
  assert.ok(errNeg.anomalies.some(a => a.includes('sousAgents = -5 (negative)')));
});

test('GROUPS (#131): Opus 5.6 in dedicated opus56 series, Sonnet 5.6 grouped into sonnet', () => {
  assert.equal(GROUPS['Opus 5.6'], 'opus56');
  assert.equal(GROUPS['Sonnet 5.6'], 'sonnet');
  const d = aggregate({
    calls: [
      makeCall('2026-11-16T10:00:00Z', { modele: 'Opus 5.6', sortie: 50000 }),    // $1
      makeCall('2026-11-16T11:00:00Z', { modele: 'Sonnet 5.6', sortie: 100000 }), // $1
      makeCall('2026-11-16T12:00:00Z', { modele: 'Sonnet 5.5', sortie: 100000 }), // $1
    ],
    limits: [], readings: [], prices: BUILTIN_PRICES, tiers: {}, cycle: DEFAULT_CYCLE, resets: {}, exactResets: [],
  });
  const { tables, series, unknown } = build(d);
  assert.deepEqual(unknown, []);
  assert.equal(tables.semaines[0].opus56, 1);
  assert.equal(tables.semaines[0].jopus56, 50000);
  assert.equal(tables.semaines[0].sonnet, 2);
  assert.equal(tables.semaines[0].jsonnet, 200000);
  assert.deepEqual(
    tables.modeles.map(m => [m.modele, m.cout, m.sansTarif]).sort(),
    [['Opus 5.6', 1, false], ['Sonnet 5.5', 1, false], ['Sonnet 5.6', 1, false]],
  );
  const opts = { now: Date.parse('2026-11-18T12:00:00Z'), groups: series };
  assert.equal(formatReport(checkData({ ...d, tarifs: BUILTIN_PRICES }, tables, opts)), 'CHECKS: OK');
});

test('Object.prototype model names stay own columns and never leak into monthly tables or checks', () => {
  const data = dataFrom([
    makeCall('2026-11-16T12:00:00Z', { modele: 'constructor', sortie: 50000 }),
    makeCall('2026-11-17T12:00:00Z', { modele: 'toString', sortie: 50000 }),
  ]);
  const { tables, series } = build(data);
  assert.ok(series.every(k => typeof k === 'string' && k.length > 0));
  assert.ok(series.includes('m_constructor'));
  assert.ok(series.includes('m_tostring'));
  const mois = tables.mois.find(m => m.mois === '2026-11');
  assert.ok(Object.hasOwn(mois, 'm_constructor'));
  assert.ok(Object.hasOwn(mois, 'm_tostring'));
  assert.ok(Object.hasOwn(mois, 'jm_constructor'));
  assert.equal(mois.jm_constructor, 50000);
  assert.equal(mois.m_constructor, 0);
  const json = JSON.stringify(tables);
  assert.doesNotMatch(json, /NaN|null,"models"/);
  const report = checkData({ ...data, tarifs: { ...prices } }, tables, {
    now: Date.parse('2026-11-18T12:00:00Z'), groups: series,
  });
  assert.ok(report.anomalies.some(a => a.includes('"constructor" has no price')));
  assert.ok(!report.anomalies.some(a => /NaN|function Object/.test(a)));
});
