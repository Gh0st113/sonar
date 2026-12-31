// Tests for the weekly cap (weekly.mjs) on hand-written readings: slopes, off-PC usage, state of each case,
// resets and plans. Displayed sentences are tested separately (libelles.test.mjs at the root).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeWeekly, analyzeFable } from '../../../plugin/dashboard/lib/weekly.mjs';
import { createCycle, DEFAULT_CYCLE } from '../../../plugin/dashboard/lib/week.mjs';
import { checkData, WEEKLY_STATES, formatReport } from '../../../plugin/dashboard/lib/checks.mjs';
import { aggregate } from '../../../plugin/dashboard/lib/aggregates.mjs';
import { buildTables } from '../../../plugin/dashboard/lib/tables.mjs';

const { startInstant, weekStart } = createCycle(DEFAULT_CYCLE);
const WEEK = '2026-11-15', W = '2026-11-15T10:00:00.000Z';
const DURING = Date.parse('2026-11-18T12:00:00Z'); // week in progress
const AFTER = Date.parse('2026-11-25T12:00:00Z'); // finished week
// Weekly reading on Monday 16/11 at the given time
const reading = (hour, pct, coutAuReleve, debutSegment = W) => ({
  type: 'hebdo', releve: `2026-11-16T${hour}:00Z`, pct, debutFenetre: W, debutSegment, coutAuReleve,
  plafondProjete: 0, sortieProjetee: 1000,
});
const analyze = (data, opts = {}) => analyzeWeekly(
  { projections: [], plafonds: [], segmentsHebdo: [], ...data },
  { resets: {}, plans: [], startInstant, now: DURING, ...opts });
const weekTotal = cout => ({ cout, sortie: 0 });
// Fields unused for a given state: same defaults as weekly.mjs
const EMPTY = {
  etat: null, pct: null, enCours: false, projete100: false,
  fourchetteMin: null, fourchetteMax: null, fourchetteIncertaine: false,
  resetNote: null, coupeePremier: null, coupeeDepuis: null, indicatifDe: null, indicatifA: null,
  forfait: null, promo: null, multiplicateur: null, plafondBase: null, borneBasse: null, borneBasseSortie: null,
  depuisReset: null, consommeDepuis: null, sortieDepuis: null, pctDepuis: null, horsDepuis: null, plafondDepuis: null,
  plafondDepuisSortie: null, parties: [],
};
const noPromo = slopes => slopes.map(p => ({ ...p, promo: null, multiplicateur: null, plafondBase: null }));

test('slope: cost between two readings / % gap; below 8 pts, wait for next reading', () => {
  const projections = [reading('00:00', 10, 20), reading('00:30', 15, 30), reading('01:00', 30, 60)];
  const { slopes } = analyze({ projections });
  assert.deepEqual(slopes, noPromo([
    { debut: '2026-11-16T00:00', fin: '2026-11-16T01:00', ecart: 20, heures: 1, plafond: 200, silence: false },
  ]));
});

test('off PC: rise without local cost is subtracted from later readings, and slope never bridges it', () => {
  const data = {
    projections: [
      reading('00:00', 10, 20), reading('00:30', 30, 60),
      reading('03:00', 40, 60.5), // +10 pts for $0.50 in 2h30: 9.8 pts taken off this PC
      reading('03:30', 50, 80.5),
    ],
  };
  const { slopes, weekCap } = analyze(data);
  assert.deepEqual(slopes, noPromo([
    { debut: '2026-11-16T00:00', fin: '2026-11-16T00:30', ecart: 20, heures: 0.5, plafond: 200, silence: false },
    { debut: '2026-11-16T03:00', fin: '2026-11-16T03:30', ecart: 10, heures: 0.5, plafond: 200, silence: false },
  ]));
  // 50% read - 9.8 off PC = 40.2% local: $80.50 / 40.2%; +/-1 pt rounding -> between 80.50 / 41.2 and / 39.2
  assert.deepEqual(weekCap(WEEK, weekTotal(80.5)), {
    semaine: WEEK, ...EMPTY, etat: 'projete', pct: 50, enCours: true, projete100: true,
    fourchetteMin: 195.39, fourchetteMax: 205.36, fourchetteIncertaine: false,
    pctDepuis: 50, horsDepuis: 9.8, plafondDepuis: 180.62, plafondDepuisSortie: 0, // $80.50 + 50 pts at $2.0025
    pctFin: 50, horsEstime: 9.8, plafond: 200.25, sortie: 1244, consomme: 80.5, consommeSortie: 0,
  });
  assert.equal(data.projections[3].localPct, undefined, 'donnees.json readings are not mutated');
});

test('off PC since last reset: first reading compared against segment start (0%, $0)', () => {
  // Reset at W (15/11 10:00), first reading 14h later: 20% for $1 = 19.6 pts taken off this PC
  // (20 - 1 / 2.44); they do not count as local share of the cap
  const data = { projections: [reading('00:00', 20, 1), reading('01:00', 40, 41)] };
  const { slopes, weekCap } = analyze(data);
  // Slope always starts from the first reading: unchanged
  assert.deepEqual(slopes, noPromo([
    { debut: '2026-11-16T00:00', fin: '2026-11-16T01:00', ecart: 20, heures: 1, plafond: 200, silence: false },
  ]));
  // 40% read - 19.6 off PC = 20.4% local: $41 / 20.4%; +/-1 pt -> between 41 / 21.4 and 41 / 19.4
  assert.deepEqual(weekCap(WEEK, weekTotal(41)), {
    semaine: WEEK, ...EMPTY, etat: 'projete', pct: 40, enCours: true, projete100: true,
    fourchetteMin: 191.59, fourchetteMax: 211.34, fourchetteIncertaine: false,
    // Nearly half taken elsewhere: slope point price, $2/pt; $41 + 60 pts
    pctDepuis: 40, horsDepuis: 19.6, plafondDepuis: 161, plafondDepuisSortie: 0,
    pctFin: 40, horsEstime: 19.6, plafond: 200.98, sortie: 1961, consomme: 41, consommeSortie: 0,
  });
});

test('off PC since last reset: exact reset is the starting point, not window opening', () => {
  const R = '2026-11-17T12:00:00.000Z', END = '2026-11-22T10:00:00.000Z';
  const afterR = (isoTs, pct, cost) => ({ ...reading('00:00', pct, cost, R), releve: isoTs });
  const data = first => ({
    segmentsHebdo: [
      { semaine: WEEK, debut: W, fin: R, cout: 20, sortie: 0 },
      { semaine: WEEK, debut: R, fin: END, cout: 41, sortie: 0 },
    ],
    projections: [reading('00:00', 10, 20), afterR(first, 20, 1), afterR('2026-11-18T13:00:00Z', 40, 41)],
  });
  // First segment reading 12h after reset R: 19.6 off-PC pts spotted, same as at window start
  const far = analyze(data('2026-11-18T00:00:00Z')).weekCap(WEEK, weekTotal(61));
  assert.deepEqual([far.coupeeDepuis, far.horsEstime, far.plafond], ['2026-11-17T12:00', 19.6, 200.98]);
  // 30 min after R: below the 1h threshold, nothing spotted. Counted from W (2 days earlier), it would have been
  // spotted: starting point is indeed R
  const close = analyze(data('2026-11-17T12:30:00Z')).weekCap(WEEK, weekTotal(61));
  assert.deepEqual([close.coupeeDepuis, close.horsEstime, close.plafond], ['2026-11-17T12:00', null, 102.5]);
});

test('range too wide (> 25% of central cap): no cap, week stays enCours only', () => {
  const projections = [
    reading('00:00', 10, 20),
    reading('02:00', 15, 20), reading('04:00', 20, 20), // two 5-pt jumps without local cost: off this PC
    reading('04:30', 22, 24),
  ];
  // 22% read - 10 off PC = 12% local, +/-2 pts: between $24 / 14% and $24 / 10%, $200 center
  const row = analyze({ projections }).weekCap(WEEK, weekTotal(24));
  assert.deepEqual(row, {
    semaine: WEEK, ...EMPTY, etat: 'enCours', pct: 22, enCours: true, projete100: false,
    fourchetteMin: 171.43, fourchetteMax: 240, fourchetteIncertaine: true,
    pctDepuis: 22, horsDepuis: 10, // official % still known, no point price to advance it
    pctFin: 22, horsEstime: 10, plafond: null, sortie: null, consomme: 24, consommeSortie: 0,
    borneBasse: 24, borneBasseSortie: 0,
  });
});

test('state: limit reached, 100% reading, finished week, week without readings', () => {
  const reached = { type: 'hebdo', debutSegment: W, atteinte: '2026-11-18T12:00:00Z', cout: 150, jetonsSortie: 1000 };
  const row = analyze({ plafonds: [reached] }).weekCap(WEEK, weekTotal(150));
  assert.equal(row.etat, 'atteint');
  assert.equal(row.plafond, 150);
  assert.equal(row.sortie, 1000);

  const full = analyze({ projections: [reading('00:00', 100, 180)] }).weekCap(WEEK, weekTotal(180));
  assert.equal(full.etat, 'plein');
  assert.equal(full.pct, null);
  assert.equal(full.plafond, 180);

  const done = analyze({ projections: [reading('00:00', 60, 120)] }, { now: AFTER })
    .weekCap(WEEK, weekTotal(120));
  assert.deepEqual([done.etat, done.pct, done.enCours, done.projete100, done.plafond],
    ['pasAtteint', 60, false, true, 200]);

  const empty = analyze({}).weekCap(WEEK, weekTotal(5));
  assert.deepEqual([empty.etat, empty.pct, empty.plafond], ['enCours', null, null]);
  assert.equal(analyze({}, { now: AFTER }).weekCap(WEEK, weekTotal(5)).etat, 'pasAtteint');
  for (const r of [row, full, done, empty]) assert.ok(WEEKLY_STATES.includes(r.etat), r.etat);
});

test('contradicted projection: spent more than projected 100% -> depasse state, no cap', () => {
  const row = analyze({ projections: [reading('00:00', 50, 100)] }).weekCap(WEEK, weekTotal(250));
  assert.deepEqual([row.etat, row.pct, row.enCours], ['depasse', 50, true]);
  assert.equal(row.plafond, null);
  assert.equal(row.sortie, null);
});

test('declared whole-week reset: reset state, no cap', () => {
  const row = analyze({ projections: [reading('00:00', 50, 100)] }, { resets: { [WEEK]: 'Tuesday evening' } })
    .weekCap(WEEK, weekTotal(12.341));
  assert.deepEqual(row, {
    semaine: WEEK, ...EMPTY, etat: 'reset', resetNote: 'Tuesday evening',
    pctFin: null, horsEstime: null, plafond: null, sortie: null, consomme: 12.34, consommeSortie: 0,
  });
});

test('week split by an exact reset: highest local % segment wins, most recent on tie', () => {
  const R = '2026-11-17T12:00:00.000Z';
  const data = {
    segmentsHebdo: [
      { semaine: WEEK, debut: W, fin: R, cout: 30, sortie: 0 },
      { semaine: WEEK, debut: R, fin: '2026-11-22T10:00:00.000Z', cout: 20, sortie: 100 },
    ],
    projections: [reading('00:00', 60, 30), { ...reading('00:00', 20, 10, R), releve: '2026-11-18T00:00:00Z' }],
  };
  const row = analyze(data).weekCap(WEEK, weekTotal(50));
  assert.deepEqual([row.etat, row.pct, row.coupeePremier, row.coupeeDepuis],
    ['projete', 60, '2026-11-17T12:00', '2026-11-15T10:00']);
  assert.equal(row.plafond, 50); // $30 / 60%, chosen segment cost only
  // No slope: point price = $0.50 (chosen segment cap / 100). 20% read at $10, then $10 = 20 pts;
  // remaining 60 pts worth $30
  const since = r => [r.depuisReset, r.consommeDepuis, r.sortieDepuis, r.pctDepuis, r.plafondDepuis];
  assert.deepEqual(since(row), ['2026-11-17T12:00', 20, 100, 40, 50]);
  assert.equal(row.plafondDepuisSortie, 250); // 100 tokens for $20 -> 250 for $50
  // 2x promotion starting at reset: $10 base spent, 5 at reading. 20% + 5 / 0.50 = 30%, and each remaining
  // 70 pts is worth $1 actual
  const segmentsHebdo = [data.segmentsHebdo[0], { ...data.segmentsHebdo[1], coutPondere: 10 }];
  const readings = [data.projections[0], { ...data.projections[1], coutPondere: 5 }];
  const promotions = [{
    debut: Date.parse(R), fin: Date.parse('2026-11-22T10:00:00Z'), multiplicateur: 2, fable: true,
  }];
  const inPromo = analyze({ projections: readings, segmentsHebdo, promotions }).weekCap(WEEK, weekTotal(50));
  assert.deepEqual([inPromo.plafond, inPromo.pctDepuis, inPromo.plafondDepuis], [50, 30, 90]);

  data.projections[1] = { ...data.projections[1], pct: 60, coutAuReleve: 40 };
  data.segmentsHebdo[1].cout = 50;
  const tied = analyze(data).weekCap(WEEK, weekTotal(80));
  assert.equal(tied.coupeeDepuis, '2026-11-17T12:00');
  assert.equal(tied.plafond, 66.67); // $40 / 60%
  assert.deepEqual(since(tied), ['2026-11-17T12:00', 50, 100, 75, 66.67]); // 60 + 10 / 0.6667
});

// Reset on Tuesday 17 at 12:00, week in progress. before, after: [hour, %, $] readings on Mon 16 and Wed 18
const RESET = '2026-11-17T12:00:00.000Z';
function sinceReset({ before = [], after = [], cost, plafonds = [], ...opts }) {
  const data = {
    segmentsHebdo: [
      { semaine: WEEK, debut: W, fin: RESET, cout: before.at(-1)?.[2] ?? 0, sortie: 0 },
      { semaine: WEEK, debut: RESET, fin: '2026-11-22T10:00:00.000Z', cout: cost, sortie: 0 },
    ],
    projections: [
      ...before.map(([hour, pct, dollars]) => reading(hour, pct, dollars)),
      ...after.map(([hour, pct, dollars]) => (
        { ...reading(hour, pct, dollars, RESET), releve: `2026-11-18T${hour}:00Z` })),
    ],
    plafonds,
  };
  return analyze(data, opts).weekCap(WEEK, weekTotal(cost));
}
const gauge = r => [r.pctDepuis, r.horsDepuis, r.plafondDepuis];

test('gauge after reset: latest official % + spent since / point price, not previous cap', () => {
  // Before: 90% for $90, with 40 pts at $0.50 (concurrent off-PC usage, unspotted) and 40 at $1.50.
  // Cost-weighted median ($20 vs $60): $1.50/pt
  const before = [['00:00', 10, 10], ['00:30', 50, 30], ['01:00', 90, 90]];
  // 40% read at $60, then $3 = 2 pts; 58 pts remain at $1.50
  const row = sinceReset({ before, after: [['01:00', 40, 60]], cost: 63 });
  assert.equal(row.coupeeDepuis, '2026-11-15T10:00', 'week cap remains the earlier segment');
  assert.equal(row.plafond, 100); // old gauge would have said 63 / 100 = 63% instead of 42%
  assert.deepEqual(gauge(row), [42, null, 150]);
  // Before first reading: 0% at reset
  assert.deepEqual(gauge(sinceReset({ before, cost: 6 })), [4, null, 150]);
  // Estimate never says "reached": only a 100% reading or limit banner does
  assert.deepEqual(gauge(sinceReset({ before, after: [['01:00', 90, 135]], cost: 165 })), [99.9, null, 165.15]);
  assert.deepEqual(gauge(sinceReset({ before, after: [['01:00', 100, 150]], cost: 165 })), [100, null, 165]);
  const limit = { type: 'hebdo', debutSegment: RESET, atteinte: '2026-11-18T02:00:00Z', cout: 150, jetonsSortie: 0 };
  assert.deepEqual(gauge(sinceReset({ before, after: [['01:00', 95, 140]], cost: 151, plafonds: [limit] })),
    [100, null, 151]);
});

test('gauge after reset: off-PC points included, spotted share reported separately', () => {
  const before = [['00:00', 10, 10], ['00:30', 50, 50]]; // $1/pt
  // 20 pts for $0 in two hours: taken elsewhere. Latest reading (45%) already includes them
  const row = sinceReset({ before, after: [['01:00', 20, 20], ['03:00', 40, 20], ['03:30', 45, 25]], cost: 30 });
  assert.deepEqual(gauge(row), [50, 20, 80]); // $30 + 50 pts at $1
});

test('gauge after reset: $0 cap before (all off-PC), reading ahead of logs, timeless reset', () => {
  // Limit reached with $0 spent here: $0 measured cap gives no point price
  const limit = { type: 'hebdo', debutSegment: W, atteinte: '2026-11-16T02:00:00Z', cout: 0, jetonsSortie: 0 };
  for (const cost of [0, 5]) {
    const row = sinceReset({ cost, plafonds: [limit] });
    assert.deepEqual([row.plafond, ...gauge(row)], [0, null, null, null], `$${cost} since reset`);
  }
  // Cost at reading higher than segment cost: gauge never drops below official %
  const before = [['00:00', 10, 10], ['00:30', 50, 50]];
  assert.deepEqual(gauge(sinceReset({ before, after: [['01:00', 40, 40]], cost: 38 })), [40, null, 98]);
  // $0.20/pt slope from a week with timeless reset: skipped, measured price since reset ($1) remains
  const past = '2026-11-08T10:00:00.000Z';
  const old = (hour, pct, dollars) => (
    { ...reading(hour, pct, dollars, past), releve: `2026-11-09T${hour}:00Z`, debutFenetre: past });
  const data = {
    segmentsHebdo: [
      { semaine: WEEK, debut: W, fin: RESET, cout: 0, sortie: 0 },
      { semaine: WEEK, debut: RESET, fin: '2026-11-22T10:00:00.000Z', cout: 42, sortie: 0 },
    ],
    projections: [old('00:00', 10, 2), old('00:30', 50, 10),
      { ...reading('01:00', 40, 40, RESET), releve: '2026-11-18T01:00:00Z' }],
  };
  const { weekCap } = analyze(data, { resets: { '2026-11-08': 'Tuesday evening' } });
  assert.deepEqual(gauge(weekCap(WEEK, weekTotal(42))), [42, null, 100]);
});

test('gauge after reset: nothing without point price, nor using another plan\'s price', () => {
  assert.deepEqual(gauge(sinceReset({ cost: 5 })), [null, null, null]);
  const plans = [
    { week: '2026-11-08', plan: 'Pro', changed: false },
    { week: WEEK, plan: 'Max 5x', changed: true },
  ];
  const before = [['00:00', 10, 10], ['00:30', 50, 50]];
  assert.deepEqual(gauge(sinceReset({ before, after: [['01:00', 40, 60]], cost: 63, plans })), [40, null, null],
    'two plans: read % only');
  // Before reset, single reading ($50 / 50%): no slope, its cap supplies the point price
  assert.deepEqual(gauge(sinceReset({ before: [['00:00', 50, 50]], cost: 6 })), [6, null, 100]);
  // $0.20/pt slope from a week on the other plan: ignored
  const past = '2026-11-08T10:00:00.000Z';
  const old = (hour, pct, dollars) => (
    { ...reading(hour, pct, dollars, past), releve: `2026-11-09T${hour}:00Z`, debutFenetre: past });
  const data = {
    segmentsHebdo: [
      { semaine: WEEK, debut: W, fin: RESET, cout: 0, sortie: 0 },
      { semaine: WEEK, debut: RESET, fin: '2026-11-22T10:00:00.000Z', cout: 8, sortie: 0 },
    ],
    projections: [old('00:00', 10, 2), old('00:30', 50, 10)],
  };
  const read = opts => gauge(analyze(data, opts).weekCap(WEEK, weekTotal(8)));
  assert.deepEqual(read({}), [40, null, 20]); // same plan: $0.20/pt
  const samePlan = [plans[0], { ...plans[1], plan: 'pro', changed: false }];
  assert.deepEqual(read({ plans: samePlan }), [40, null, 20], 'different case, same plan');
  const unchanged = [plans[0], { ...plans[1], changed: false }];
  assert.deepEqual(read({ plans: unchanged }), [null, null, null]);
});

test('gauge without reset: latest official %, even below 10% or in undeclared promotion', () => {
  const read = (data, cost, opts) => gauge(analyze(data, opts).weekCap(WEEK, weekTotal(cost)));
  // Previous week: $2/pt
  const past = '2026-11-08T10:00:00.000Z';
  const before = [['00:00', 10, 20], ['00:30', 50, 100]].map(([hour, pct, dollars]) => (
    { ...reading(hour, pct, dollars, past), releve: `2026-11-09T${hour}:00Z`, debutFenetre: past }));
  // Below 10%: outside projections, 4% read at $16 (half usual rate), then $2 = 1 pt
  const compteurHebdo = { releve: '2026-11-15T20:00:00Z', pct: 4, debutSegment: W, coutAuReleve: 16 };
  assert.deepEqual(read({ projections: before, compteurHebdo }, 18), [5, null, 208]); // $18 + 95 pts at $2
  assert.deepEqual(read({ projections: before }, 18), [9, null, 200], 'no reading: $18 at $2/pt');
  assert.deepEqual(read({ projections: before, compteurHebdo: { ...compteurHebdo, debutSegment: past } }, 18),
    [9, null, 200], 'reading from previous week says nothing about this one');
  // From 10% onward: price measured this week ($4/pt) tracks the promotion, slopes would miss it
  const measured = [...before, reading('00:00', 20, 80)];
  assert.deepEqual(read({ projections: measured, compteurHebdo }, 88), [22, null, 400]);
  // Counter dropped without declared reset: latest reading wins, as in the app
  const dropped = { releve: '2026-11-17T00:00:00Z', pct: 1, debutSegment: W, coutAuReleve: 88 };
  assert.deepEqual(read({ projections: measured, compteurHebdo: dropped }, 92), [2, null, 484]);
  // Over a third taken off this PC: this week's price is unsafe, slope price is used
  const elsewhere = [...before, reading('00:00', 20, 0), reading('01:00', 40, 60)];
  assert.deepEqual(read({ projections: elsewhere }, 64), [42, 20, 180]);
  // Fresh install: no point price, but read % is still known
  assert.deepEqual(read({ compteurHebdo }, 18), [4, null, null]);
  // Finished week: no gauge; week mixing two plans: read % only
  assert.deepEqual(read({ projections: measured }, 88, { now: AFTER }), [null, null, null]);
  const plans = [{ week: WEEK, plan: 'Max 5x', changed: true }];
  assert.deepEqual(read({ projections: measured }, 88, { plans }), [20, null, null]);
});

test('plan change: indicative cap, from previous plan to new plan', () => {
  const plans = [
    { date: '2026-11-10', week: '2026-11-08', plan: 'Pro', changed: false },
    { date: '2026-11-16', week: WEEK, plan: 'Max 5x', changed: true },
  ];
  const { weekCap } = analyze({}, { plans });
  const changed = weekCap(WEEK, weekTotal(5));
  assert.deepEqual([changed.etat, changed.indicatifDe, changed.indicatifA, changed.forfait],
    ['enCours', 'Pro', 'Max 5x', 'Max 5x']);
  assert.equal(weekCap('2026-11-08', weekTotal(5)).indicatifA, null);
  assert.equal(weekCap('2026-11-08', weekTotal(5)).forfait, 'Pro');
});

test('plan per week (#102): null before first plan, set on every week including reset', () => {
  const plans = [
    { date: '2026-11-09', week: '2026-11-08', plan: 'Pro', changed: false },
    { date: '2026-11-16', week: WEEK, plan: 'Max 5x', changed: true },
  ];
  const { weekCap } = analyze({}, { plans, resets: { '2026-11-22': 'manual reset' } });
  assert.equal(weekCap('2026-11-01', weekTotal(1)).forfait, null);
  assert.equal(weekCap('2026-11-08', weekTotal(2)).forfait, 'Pro');
  assert.equal(weekCap(WEEK, weekTotal(3)).forfait, 'Max 5x');
  const reset = weekCap('2026-11-22', weekTotal(4));
  assert.equal(reset.etat, 'reset');
  assert.equal(reset.forfait, 'Max 5x');
});

test('analyzeFable (#6): empty without Fable readings; projection, hit and split by Fable reset', () => {
  assert.deepEqual(analyzeFable({ projections: [], plafonds: [], segmentsFable: [] }, { now: DURING }), []);

  const R = '2026-11-17T12:00:00.000Z';
  const END = '2026-11-22T10:00:00.000Z';
  const data = {
    segmentsFable: [
      { debutFenetre: W, debut: W, fin: R, cout: 12, sortie: 300000 },
      { debutFenetre: W, debut: R, fin: END, cout: 8, sortie: 200000 },
    ],
    projections: [
      {
        type: 'fable', releve: '2026-11-17T11:00:00Z', pct: 60, debutFenetre: W, debutSegment: W,
        coutAuReleve: 12, plafondProjete: 20, sortieProjetee: 500000,
      },
      {
        type: 'fable', releve: '2026-11-18T10:00:00Z', pct: 40, debutFenetre: W, debutSegment: R,
        coutAuReleve: 8, plafondProjete: 20, sortieProjetee: 500000,
      },
    ],
    plafonds: [],
  };
  const [{ parties, ...row }] = analyzeFable(data, { now: DURING });
  assert.equal(parties.length, 2); // contents checked in "Fable parts" test
  assert.deepEqual(row, {
    semaine: WEEK,
    debutFenetre: '2026-11-15T10:00',
    etat: 'projete',
    pct: 60,
    enCours: true,
    projete100: true,
    coupeePremier: '2026-11-17T12:00',
    coupeeDepuis: '2026-11-15T10:00',
    plafond: 20,
    promo: null,
    multiplicateur: null,
    sortie: 500000,
    consomme: 20,
    consommeSortie: 500000,
    borneBasse: null,
    borneBasseSortie: null,
  });

  // Equal % (60% on both segments): most recent segment wins
  data.projections[1] = { ...data.projections[1], pct: 60, plafondProjete: 13.33, sortieProjetee: 333333 };
  const [tied] = analyzeFable(data, { now: DURING });
  assert.equal(tied.coupeeDepuis, '2026-11-17T12:00');
  assert.equal(tied.plafond, 13.33);
});

test('analyzeFable: semaine = Paris calendar day of opening, even when opened at 23:30 UTC', () => {
  const start = '2026-11-15T23:30:00.000Z'; // Monday 16/11 00:30 in Paris
  const proj = {
    type: 'fable', releve: '2026-11-17T10:00:00.000Z', pct: 40, debutFenetre: start, debutSegment: start,
    coutAuReleve: 4, plafondProjete: 10, sortieProjetee: 1000,
  };
  const [row] = analyzeFable({ projections: [proj], plafonds: [], segmentsFable: [] },
    { now: Date.parse('2026-11-18T00:00:00Z') });
  assert.equal(row.semaine, '2026-11-16');
  assert.equal(row.debutFenetre, '2026-11-15T23:30');
});

test('sort by instant: +01:00 / +02:00 readings interleaved with Z and tied instants', () => {
  // True order: 08:00Z (10%) -> 09:00Z (30%) -> 09:00Z tie -> 10:00Z (50%).
  // Lexicographically, 11:00+02:00 would sort after 10:00Z even though it equals 09:00Z.
  const mk = (ts, pct, coutAuReleve) => ({
    ...reading('00:00', pct, coutAuReleve), releve: ts,
  });
  const projections = [
    mk('2026-11-16T10:00:00Z', 50, 100),
    mk('2026-11-16T11:00:00+02:00', 29, 58), // 09:00Z (kept before 10:00+01:00 by stable sort)
    mk('2026-11-16T10:00:00+01:00', 30, 60), // 09:00Z (exact tie with 11:00+02:00)
    mk('2026-11-16T08:00:00Z', 10, 20),
  ];
  const { slopes, weekCap } = analyze({ projections });
  assert.deepEqual(slopes, noPromo([
    { debut: '2026-11-16T08:00', fin: '2026-11-16T09:00', ecart: 19, heures: 1, plafond: 200, silence: false },
    { debut: '2026-11-16T09:00', fin: '2026-11-16T10:00', ecart: 21, heures: 1, plafond: 200, silence: false },
  ]));
  const row = weekCap(WEEK, weekTotal(100));
  assert.equal(row.pct, 50);
  assert.equal(row.plafond, 200);

  const fable = [
    {
      type: 'fable', releve: '2026-11-16T10:00:00Z', pct: 40,
      debutFenetre: W, debutSegment: W, coutAuReleve: 8, plafondProjete: 20, sortieProjetee: 1000,
    },
    {
      type: 'fable', releve: '2026-11-16T11:00:00+02:00', pct: 15,
      debutFenetre: W, debutSegment: W, coutAuReleve: 3, plafondProjete: 20, sortieProjetee: 1000,
    },
  ];
  const [fableRow] = analyzeFable({ projections: fable, plafonds: [], segmentsFable: [] }, { now: DURING });
  assert.equal(fableRow.pct, 40);
});

test('Fable credits (#135): no inflated cap, no hidden off-PC usage, no false anomaly; total spent kept', () => {
  const prices = { 'Opus 5.5': [4, 20, 0.2], 'Fable 5.2': [8, 40, 0.2] };
  const makeCall = (hour, modele, sortie) => ({
    ts: `2026-11-16T${hour}:00Z`, projet: 'p', session: 's', sousAgent: false, modele, sortie,
    entree: 0, ecritureCache: 0, ecriture1h: 0, ecriture5m: 0, lectureCache: 0, reflexion: 0,
  });
  const read = (hour, hebdo) => ({ ts: `2026-11-16T${hour}:00Z`, hebdo, hebdoReset: '2026-11-22T10:00:00Z' });
  const pipeline = (fableCredits, after = []) => {
    const data = aggregate({
      // $40 Opus = 20% ($200 cap); then $100 Fable on credits while 20 pts are taken elsewhere
      calls: [makeCall('00:00', 'Opus 5.5', 2e6), makeCall('01:00', 'Fable 5.2', 2.5e6), ...after],
      readings: [read('00:30', 20), read('03:00', 40)], limits: [], prices, tiers: {}, cycle: DEFAULT_CYCLE,
      resets: {}, exactResets: [], fableCredits,
    });
    const now = Date.parse('2026-11-16T04:00:00Z');
    const { tables, series } = buildTables(data, {
      cycle: DEFAULT_CYCLE, resets: {}, exactResets: [], plans: [], gaps: [], now,
    });
    const verdict = checkData({ ...data, tarifs: prices }, tables, { now, groups: series, weekStart });
    return { row: tables.plafondsHebdo[0], slopes: tables.pentes, verdict: formatReport(verdict) };
  };
  const without = pipeline([]);
  assert.deepEqual([without.row.plafond, without.row.horsEstime, without.slopes[0].plafond], [350, null, 500]);
  assert.ok(!('coutCredits' in without.row), 'without key: same columns');

  const period = [{ debut: Date.parse('2026-11-16T00:45:00Z'), fin: null }];
  const withCred = pipeline(period);
  assert.deepEqual([withCred.row.etat, withCred.row.plafond, withCred.row.horsEstime], ['projete', 200, 20]);
  assert.deepEqual([withCred.row.consomme, withCred.row.coutCredits, withCred.row.sortieCredits], [140, 100, 2.5e6]);
  assert.deepEqual(withCred.slopes, []);
  // $140 + $100 more credits after reading: spent ($240) > cap ($200), not an anomaly
  const more = pipeline(period, [makeCall('03:30', 'Fable 5.2', 2.5e6)]);
  assert.deepEqual([more.row.etat, more.row.plafond, more.row.consomme], ['projete', 200, 240]);
  assert.equal(more.verdict, 'CHECKS: OK');
});

// Lower bound of the cap ("at least $X") when the week has none
const CUT = '2026-11-17T12:00:00.000Z', WEEK_END = '2026-11-22T10:00:00.000Z';
const boundsOf = row => [row.plafond, row.borneBasse, row.borneBasseSortie];
// Week split into two segments; `before` and `after`: { cout, sortie, coutPondere }
const splitWeek = (before, after, rest = {}) => ({
  segmentsHebdo: [
    { semaine: WEEK, debut: W, fin: CUT, ...before },
    { semaine: WEEK, debut: CUT, fin: WEEK_END, ...after },
  ],
  ...rest,
});

// [start, state, inProgress, %, spent, cap, lowerBound] of each part
const readParts = row => row.parties.map(p => [
  p.debutPartie, p.etat, p.enCours, p.pct, p.consomme, p.plafond, p.borneBasse,
]);
const START_1 = '2026-11-15T10:00', START_2 = '2026-11-17T12:00';
const afterCut = (pct, cost) => ({ ...reading('00:00', pct, cost, CUT), releve: '2026-11-18T12:00:00Z' });

test('parts: one counter between resets, with its own spent, cap and state', () => {
  const data = splitWeek({ cout: 60, sortie: 600 }, { cout: 30, sortie: 300 }, {
    projections: [reading('20:00', 60, 60), afterCut(20, 20)],
  });
  const total = { cout: 90, sortie: 900 }, now = Date.parse('2026-11-19T00:00:00Z');
  const row = analyze(data, { now }).weekCap(WEEK, total);
  // First part is finished even though the week continues
  assert.deepEqual(readParts(row), [
    [START_1, 'pasAtteint', false, 60, 60, 100, null], [START_2, 'projete', true, 20, 30, 100, null],
  ]);
  assert.deepEqual(row.parties.map(p => p.consommeSortie), [600, 300]);
  assert.deepEqual([row.consomme, row.enCours, row.coupeeDepuis], [90, true, START_1], 'row unchanged');
  const finished = analyze(data, { now: AFTER }).weekCap(WEEK, total);
  assert.deepEqual(finished.parties.map(p => [p.etat, p.enCours]), [['pasAtteint', false], ['pasAtteint', false]]);
  assert.deepEqual(analyze({}).weekCap(WEEK, weekTotal(90)).parties, [], 'unsplit week');
});

test('parts: limit reached partially off-PC, contradicted projection, no readings', () => {
  const limit = {
    type: 'hebdo', debutSegment: W, atteinte: '2026-11-17T08:00:00Z', cout: 80, jetonsSortie: 800,
  };
  // 20 pts taken elsewhere before first reading: $80 for 80%, so $100
  const [before, after] = analyze(splitWeek({ cout: 80, sortie: 800 }, { cout: 50, sortie: 500 }, {
    plafonds: [limit], projections: [reading('10:00', 20, 0), afterCut(40, 20)],
  }), { now: AFTER }).weekCap(WEEK, { cout: 130, sortie: 1300 }).parties;
  assert.deepEqual([before.etat, before.horsEstime, before.plafond, before.sortie], ['atteint', 20, 100, 1000]);
  // $20 at 40%: $50 projected, matched; $1 more exceeds it
  assert.deepEqual([after.etat, after.plafond], ['pasAtteint', 50]);
  const exceeded = analyze(splitWeek({ cout: 80, sortie: 800 }, { cout: 51, sortie: 510 }, {
    projections: [afterCut(40, 20)],
  }), { now: AFTER }).weekCap(WEEK, { cout: 131, sortie: 1310 });
  // Each fit inside 100%: cap is at least the costlier of the two, $80
  assert.deepEqual(readParts(exceeded), [
    [START_1, 'pasAtteint', false, null, 80, null, 80], [START_2, 'depasse', false, 40, 51, null, 80],
  ]);
});

test('parts: three counters, plan change, promotion on one part only, Fable credits', () => {
  const END_2 = '2026-11-19T12:00:00.000Z';
  const segmentsHebdo = [[W, CUT, 10], [CUT, END_2, 20], [END_2, WEEK_END, 30]].map(([debut, fin, cout]) => (
    { semaine: WEEK, debut, fin, cout, coutPondere: cout, sortie: cout * 10 }));
  const promotions = [{
    debut: Date.parse('2026-11-20T00:00:00Z'), fin: Date.parse('2026-11-30T00:00:00Z'), multiplicateur: 2, fable: false,
  }];
  const plans = [
    { week: '2026-11-08', plan: 'Pro', changed: false },
    { week: WEEK, plan: 'Max', changed: true },
  ];
  // $100 including $40 credits: parts only carry $60
  const row = analyze({ segmentsHebdo, promotions, creditsFable: [{}] }, { plans, now: AFTER })
    .weekCap(WEEK, { cout: 100, sortie: 1000, coutCredits: 40, sortieCredits: 400 });
  assert.deepEqual(row.parties.map(p => [p.consomme, p.coutCredits, p.promo]),
    [[10, 0, null], [20, 0, null], [30, 0, 'mixte']]);
  assert.deepEqual(row.parties.map(p => [p.indicatifDe, p.indicatifA]), Array(3).fill(['Pro', 'Max']));
  assert.deepEqual([row.consomme, row.coutCredits], [100, 40]);
});

test('lower bound: unsplit week -> spent excluding Fable credits; null when cap is known', () => {
  const { weekCap } = analyze({});
  assert.deepEqual(boundsOf(weekCap(WEEK, { cout: 25.5, sortie: 1000 })), [null, 25.5, 1000]);
  // $140 including $100 Fable credits: plan only counted $40
  const credits = { cout: 140, sortie: 45000, coutCredits: 100, sortieCredits: 25000 };
  assert.deepEqual(boundsOf(analyze({ creditsFable: [{}] }).weekCap(WEEK, credits)), [null, 40, 20000]);
  const known = analyze({ projections: [reading('00:00', 60, 120)] }).weekCap(WEEK, weekTotal(120));
  assert.deepEqual(boundsOf(known), [200, null, null]);
});

test('lower bound: split week -> costliest segment, chosen or not, never their sum', () => {
  const high = { cout: 180.5, sortie: 1500000 }, low = { cout: 90.25, sortie: 800000 };
  const total = { cout: 270.75, sortie: 2300000 };
  // Without readings, chosen segment is the last; each segment restarted at 0% and fit in 100%
  const unchosen = analyze(splitWeek(high, low)).weekCap(WEEK, total);
  assert.equal(unchosen.coupeeDepuis, '2026-11-17T12:00');
  assert.deepEqual(boundsOf(unchosen), [null, 180.5, 1500000]);
  assert.equal(unchosen.consomme, 270.75);
  assert.deepEqual(boundsOf(analyze(splitWeek(low, high)).weekCap(WEEK, total)), [null, 180.5, 1500000]);
  // Fable credits: already out of segmentsHebdo, so not subtracted a second time
  const withCred = { cout: 370.75, sortie: 2400000, coutCredits: 100, sortieCredits: 100000 };
  const row = analyze(splitWeek(high, low, { creditsFable: [{}] })).weekCap(WEEK, withCred);
  assert.deepEqual([row.consomme, ...boundsOf(row)], [370.75, null, 180.5, 1500000]);
});

test('lower bound: tokens come from the segment proving the dollar bound, even if fewer', () => {
  const data = splitWeek({ cout: 100, sortie: 1000 }, { cout: 60, sortie: 5000 });
  assert.deepEqual(boundsOf(analyze(data).weekCap(WEEK, { cout: 160, sortie: 6000 })), [null, 100, 1000]);
});

test('lower bound during promotion: segments compared by weighted cost, bound in chosen segment dollars', () => {
  const promo = (start, end) => [{ debut: Date.parse(start), fin: Date.parse(end), multiplicateur: 2, fable: true }];
  const total = { cout: 250, sortie: 25000 };
  // 2x before cut: $150 actual = $75 base; after, $100 base. 2nd segment proves more.
  const before = splitWeek(
    { cout: 150, coutPondere: 75, sortie: 15000 }, { cout: 100, coutPondere: 100, sortie: 10000 },
    { promotions: promo(W, CUT) },
  );
  assert.deepEqual(boundsOf(analyze(before).weekCap(WEEK, total)), [null, 100, 10000]);
  // $180 actual = $90 base, > $70 of chosen segment outside promotion: $90 bound, tokens / 2
  const converted = splitWeek(
    { cout: 180, coutPondere: 90, sortie: 18000 }, { cout: 70, coutPondere: 70, sortie: 7000 },
    { promotions: promo(W, CUT) },
  );
  assert.deepEqual(boundsOf(analyze(converted).weekCap(WEEK, total)), [null, 90, 9000]);
  // Chosen segment in 2x ($40 = $20 base), other at $100 base: 40 + (100 - 20) x 2 = $200 actual
  const after = splitWeek(
    { cout: 100, coutPondere: 100, sortie: 10000 }, { cout: 40, coutPondere: 20, sortie: 4000 },
    { promotions: promo(CUT, WEEK_END) },
  );
  assert.deepEqual(boundsOf(analyze(after).weekCap(WEEK, total)), [null, 200, 20000]);
  // Unsplit, straddling promotion: actual cost, no conversion
  const mixed = analyze({ promotions: promo(CUT, WEEK_END) })
    .weekCap(WEEK, { cout: 80, coutPondere: 60, sortie: 8000 });
  assert.deepEqual([mixed.promo, ...boundsOf(mixed)], ['mixte', null, 80, 8000]);
});

test('lower bound: none for a timeless declared reset (cannot tell where to split spent)', () => {
  const row = analyze({}, { resets: { [WEEK]: 'Tuesday evening' } }).weekCap(WEEK, weekTotal(12));
  assert.deepEqual([row.etat, row.consomme, ...boundsOf(row)], ['reset', 12, null, null, null]);
});

test('Fable parts: each counter has its own spent, cap and state; row keeps total', () => {
  // Fabricated: $50 reached before reset, then $30 at 40% = $75 projected
  const segmentsFable = [
    { debutFenetre: W, debut: W, fin: CUT, cout: 50, sortie: 500_000 },
    { debutFenetre: W, debut: CUT, fin: WEEK_END, cout: 30, sortie: 300_000 },
  ];
  const reached = {
    type: 'fable', debutFenetre: W, debutSegment: W, atteinte: '2026-11-17T09:00:00.000Z', cout: 50,
    jetonsSortie: 500_000,
  };
  const proj = {
    type: 'fable', debutFenetre: W, debutSegment: CUT, releve: '2026-11-18T10:00:00.000Z', pct: 40,
    coutAuReleve: 30, plafondProjete: 75, sortieProjetee: 750_000,
  };
  const read = (rest = {}, now = DURING) => analyzeFable(
    { segmentsFable, plafonds: [reached], projections: [proj], ...rest }, { now })[0];
  const views = r => r.parties.map(p => [
    p.debutPartie, p.etat, p.pct, p.enCours, p.consomme, p.consommeSortie, p.plafond, p.sortie]);
  const before = ['2026-11-15T10:00', 'atteint', null, false, 50, 500_000, 50, 500_000];
  const row = read();
  assert.deepEqual(views(row), [before, ['2026-11-17T12:00', 'projete', 40, true, 30, 300_000, 75, 750_000]]);
  assert.deepEqual([row.etat, row.consomme, row.consommeSortie, row.plafond], ['atteint', 80, 800_000, 50]);
  assert.deepEqual(views(read({}, AFTER)),
    [before, ['2026-11-17T12:00', 'pasAtteint', 40, false, 30, 300_000, 75, 750_000]]);

  // 2x promotion for Fable after reset: $30 counts as $15, i.e. $37.50 base and $75 actual
  const inPromo = read({
    promotions: [{ debut: Date.parse(CUT), fin: Date.parse(WEEK_END), multiplicateur: 2, fable: true }],
    segmentsFable: [{ ...segmentsFable[0], coutPondere: 50 }, { ...segmentsFable[1], coutPondere: 15 }],
    plafonds: [{ ...reached, coutPondere: 50 }], projections: [{ ...proj, coutPondere: 15 }],
  });
  assert.deepEqual(inPromo.parties.map(p => [p.promo, p.multiplicateur, p.plafond]),
    [[null, null, 50], ['pure', 2, 75]]);

  // Unsplit window, and donnees.json from before segmentsFable
  const whole = { ...segmentsFable[0], fin: WEEK_END };
  assert.deepEqual(read({ segmentsFable: [whole], projections: [] }).parties, []);
  assert.deepEqual(read({ segmentsFable: undefined, projections: [] }).parties, []);
});

test('Fable parts: without reading or contradicted projection, "at least" costliest segment', () => {
  const SECOND = '2026-11-18T06:00:00.000Z';
  const segmentsFable = [[W, CUT, 20, 400_000], [CUT, SECOND, 12, 200_000], [SECOND, WEEK_END, 5, 90_000]]
    .map(([debut, fin, cout, sortie]) => ({ debutFenetre: W, debut, fin, cout, sortie }));
  // 60% for $6: $10 projected, yet $12 spent
  const projections = [{
    type: 'fable', releve: '2026-11-17T20:00:00Z', pct: 60, debutFenetre: W, debutSegment: CUT,
    coutAuReleve: 6, plafondProjete: 10, sortieProjetee: 100_000,
  }];
  const [row] = analyzeFable({ projections, plafonds: [], segmentsFable }, { now: DURING });
  assert.deepEqual(row.parties.map(p => [p.etat, p.enCours, p.consomme, ...boundsOf(p)]), [
    ['pasAtteint', false, 20, null, 20, 400_000], ['depasse', false, 12, null, 20, 400_000],
    ['enCours', true, 5, null, 20, 400_000],
  ]);
});

test('Fable used off this PC only: cap unknown, never $0', () => {
  // 40% before reset with $0 spent here, then $32 at 25%: $128 projected
  const segmentsFable = [
    { debutFenetre: W, debut: W, fin: CUT, cout: 0, sortie: 0 },
    { debutFenetre: W, debut: CUT, fin: WEEK_END, cout: 32, sortie: 200_000 },
  ];
  const proj = (debutSegment, pct, coutAuReleve, plafondProjete, sortieProjetee) => ({
    type: 'fable', debutFenetre: W, debutSegment, releve: '2026-11-17T10:00:00.000Z', pct, coutAuReleve, plafondProjete,
    sortieProjetee,
  });
  const projections = [proj(W, 40, 0, 0, 0), proj(CUT, 25, 32, 128, 800_000)];
  const read = data => analyzeFable(
    { segmentsFable, plafonds: [], projections, ...data }, { now: DURING })[0];
  const view = p => [p.etat, p.pct, p.projete100, p.sortie, ...boundsOf(p)];
  assert.deepEqual(read().parties.map(view), [
    ['pasAtteint', 40, false, null, null, 32, 200_000], ['projete', 25, true, 800_000, 128, null, null],
  ]);
  // Spending after that reading: $0 projection is not "exceeded", it does not exist
  const after = read({
    segmentsFable: [{ ...segmentsFable[1], debut: W }], projections: [proj(W, 40, 0, 0, 0)],
  });
  assert.deepEqual(view(after), ['enCours', 40, false, null, null, 32, 200_000]);
  // Limit reached with $0 spent here
  const reached = {
    type: 'fable', debutFenetre: W, debutSegment: W, atteinte: '2026-11-17T09:00:00.000Z', cout: 0, jetonsSortie: 0,
  };
  assert.deepEqual(view(read({ plafonds: [reached] }).parties[0]), ['atteint', null, false, null, null, 32, 200_000]);
});

test('Fable parts and Fable credits: sum matches spent, which excludes credits', () => {
  const atHour = h => `2026-11-16T${h}:00Z`;
  const makeCall = (h, sortie) => ({
    ts: atHour(h), projet: 'p', session: 's', sousAgent: false, modele: 'Fable 5.2', sortie, entree: 0,
    ecritureCache: 0, ecriture1h: 0, ecriture5m: 0, lectureCache: 0, reflexion: 0,
  });
  const read = (h, fable) => ({ ts: atHour(h), fable, fableReset: '2026-11-22T10:00:00Z' });
  const prices = { 'Fable 5.2': [8, 40, 0.2] }, now = Date.parse(atHour('14:00'));
  const exactResets = [{ when: Date.parse(atHour('06:00')), type: 'fable', note: '', week: WEEK }];
  // $10 before reset, $20 after, then $100 on credits
  const data = aggregate({
    calls: [makeCall('01:00', 250_000), makeCall('08:00', 500_000), makeCall('13:00', 2_500_000)],
    readings: [read('02:00', 20), read('10:00', 25)], limits: [], prices, tiers: {}, cycle: DEFAULT_CYCLE, resets: {},
    exactResets, fableCredits: [{ debut: Date.parse(atHour('12:00')), fin: null }],
  });
  const { tables, series } = buildTables(data, {
    cycle: DEFAULT_CYCLE, resets: {}, exactResets, plans: [], gaps: [], now,
  });
  const [row] = tables.plafondsFable;
  assert.deepEqual([row.consomme, ...row.parties.map(p => [p.consomme, p.plafond])], [30, [10, 50], [20, 80]]);
  const verdict = checkData({ ...data, tarifs: prices }, tables, { now, groups: series, weekStart });
  assert.equal(formatReport(verdict), 'CHECKS: OK');
});

test('future declared reset: does not split the week or Fable window yet', () => {
  const FUTURE = '2026-11-20T12:00:00.000Z';
  const split = (...instants) => [W, ...instants].map((debut, i) => ({
    semaine: WEEK, debutFenetre: W, debut, fin: instants[i] ?? WEEK_END, cout: [50, 30, 0][i], sortie: 0,
  }));
  const readWeek = (segmentsHebdo, cost, opts) => analyze({ segmentsHebdo }, opts)
    .weekCap(WEEK, weekTotal(cost));
  const single = readWeek(split(FUTURE).map((s, i) => ({ ...s, cout: i ? 0 : 50 })), 50);
  assert.deepEqual([single.parties, single.coupeePremier, single.coupeeDepuis, single.depuisReset],
    [[], null, null, null]);
  // One past reset, one future: two counters, second in progress
  const two = readWeek(split(CUT, FUTURE), 80);
  assert.deepEqual(two.parties.map(p => [p.consomme, p.enCours]), [[50, false], [30, true]]);
  assert.equal(two.depuisReset, '2026-11-17T12:00');
  assert.equal(readWeek(split(CUT, FUTURE), 80, { now: Date.parse(FUTURE) }).parties.length, 3);

  const projections = [{
    type: 'fable', releve: '2026-11-17T10:00:00Z', pct: 50, debutFenetre: W, debutSegment: W, coutAuReleve: 50,
    plafondProjete: 100, sortieProjetee: 1000,
  }];
  const readFable = segmentsFable => analyzeFable(
    { projections, plafonds: [], segmentsFable }, { now: DURING })[0];
  const window = readFable(split(FUTURE).map((s, i) => ({ ...s, cout: i ? 0 : 50 })));
  assert.deepEqual([window.parties, window.coupeeDepuis, window.consomme, window.plafond], [[], null, 50, 100]);
  assert.equal(readFable(split(CUT, FUTURE)).parties.length, 2);

  // 2x promotion declared after that date: still counts, last counter runs to week end.
  // $30 at 40%: $75 base, remaining $45 worth $90 in promo -> $120
  const promotions = [{
    debut: Date.parse('2026-11-20T18:00:00Z'), fin: Date.parse(WEEK_END), multiplicateur: 2, fable: true,
  }];
  const measure = {
    releve: '2026-11-18T10:00:00Z', pct: 40, debutFenetre: W, debutSegment: CUT, coutAuReleve: 30,
    plafondProjete: 75, sortieProjetee: 1000,
  };
  const inWeek = analyze({
    segmentsHebdo: split(CUT, FUTURE), promotions, projections: [{ ...measure, type: 'hebdo' }],
  }).weekCap(WEEK, weekTotal(80));
  assert.deepEqual([inWeek.plafond, inWeek.plafondDepuis, inWeek.parties[1].plafond], [120, 120, 120]);
  const [inFable] = analyzeFable({
    segmentsFable: split(CUT, FUTURE), promotions, plafonds: [], projections: [{ ...measure, type: 'fable' }],
  }, { now: DURING });
  assert.deepEqual([inFable.plafond, inFable.parties[1].plafond, inFable.parties[1].promo], [120, 120, 'mixte']);
});

test('Fable lower bound: costliest Fable segment; unsplit window uses total spent', () => {
  // Contradicted projection on chosen segment (60% for $6 -> $10, yet $12 spent): no cap
  const proj = {
    type: 'fable', releve: '2026-11-18T10:00:00Z', pct: 60, debutFenetre: W, debutSegment: CUT,
    coutAuReleve: 6, plafondProjete: 10, sortieProjetee: 100000,
  };
  const segments = [
    { debutFenetre: W, debut: W, fin: CUT, cout: 15, sortie: 300000 },
    { debutFenetre: W, debut: CUT, fin: WEEK_END, cout: 12, sortie: 200000 },
  ];
  const read = (projection, segmentsFable) =>
    analyzeFable({ projections: [projection], plafonds: [], segmentsFable }, { now: DURING })[0];
  const row = read(proj, segments);
  assert.deepEqual([row.etat, row.consomme, ...boundsOf(row)], ['depasse', 27, null, 15, 300000]);
  const whole = read({ ...proj, debutSegment: W }, [{ ...segments[1], debut: W }]);
  assert.deepEqual([whole.etat, whole.consomme, ...boundsOf(whole)], ['depasse', 12, null, 12, 200000]);
  // 2x promotion excluding Fable on chosen segment: its counter did not change, nothing to convert
  const promotions = [{ debut: Date.parse(CUT), fin: Date.parse(WEEK_END), multiplicateur: 2, fable: false }];
  const [noPromoRow] = analyzeFable({ projections: [proj], plafonds: [], segmentsFable: segments, promotions },
    { now: DURING });
  assert.deepEqual([noPromoRow.promo, ...boundsOf(noPromoRow)], [null, null, 15, 300000]);
});
