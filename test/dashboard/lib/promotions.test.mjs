// Promotion tests (#134): pure module, then full pipeline (replies -> donnees.json -> tables -> checks) on a
// simulated counter. Base cap everywhere: $250 ($2.50 per point, $5 during a 2x promotion).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { multiplierAt, actualCap, windowPromo } from '../../../plugin/dashboard/lib/promotions.mjs';
import { analyzeFable, analyzeWeekly } from '../../../plugin/dashboard/lib/weekly.mjs';
import { aggregate } from '../../../plugin/dashboard/lib/aggregates.mjs';
import { buildTables } from '../../../plugin/dashboard/lib/tables.mjs';
import { checkData, formatReport } from '../../../plugin/dashboard/lib/checks.mjs';
import { DEFAULT_CYCLE, createCycle } from '../../../plugin/dashboard/lib/week.mjs';
import { HOUR_MS, DAY_MS } from '../../../plugin/dashboard/lib/time.mjs';

const { weekStart, startInstant } = createCycle(DEFAULT_CYCLE);
const t = s => Date.parse(s + ':00Z');
const START = t('2026-12-21T19:00'), END = t('2027-01-04T00:00');
const PROMO = { debut: START, fin: END, multiplicateur: 2, fable: true, note: 'Holiday 2026' };
const NO_FABLE = { ...PROMO, fable: false };

test('multiplierAt: start inclusive, end exclusive, Fable excluded when fable = false', () => {
  assert.deepEqual([START - 1, START, END - 1, END].map(x => multiplierAt([PROMO], x)), [1, 2, 2, 1]);
  assert.equal(multiplierAt([NO_FABLE], START), 2);
  assert.equal(multiplierAt([NO_FABLE], START, true), 1);
  assert.equal(multiplierAt([], START), 1);
});

test('windowPromo: none, pure (bounds included), mixed at start, end, or short promo in the middle', () => {
  const status = (a, b, promos = [PROMO], fable = false) => windowPromo(promos, t(a), t(b), fable);
  const none = { promo: null, multiplicateur: null, last: 1 };
  assert.deepEqual(status('2026-12-13T10:00', '2026-12-20T10:00'), none);
  assert.deepEqual(status('2026-12-21T12:00', '2026-12-21T19:00'), none, 'ends right when promotion starts');
  assert.deepEqual(status('2026-12-21T19:00', '2027-01-04T00:00'), { promo: 'pure', multiplicateur: 2, last: 2 });
  assert.deepEqual(status('2026-12-20T10:00', '2026-12-27T10:00'), { promo: 'mixte', multiplicateur: null, last: 2 });
  assert.deepEqual(status('2027-01-03T10:00', '2027-01-10T10:00'), { promo: 'mixte', multiplicateur: null, last: 1 });
  assert.deepEqual(status('2026-12-01T10:00', '2027-02-01T10:00'), { promo: 'mixte', multiplicateur: null, last: 1 });
  assert.deepEqual(status('2026-12-27T10:00', '2027-01-03T10:00', [NO_FABLE], true), none);
  // Two adjacent promotions: the window does not have a single multiplier
  const next = { ...PROMO, debut: END, fin: END + DAY_MS, multiplicateur: 3 };
  assert.equal(status('2027-01-03T10:00', '2027-01-04T10:00', [PROMO, next]).promo, 'mixte');
});

test('actualCap: already spent + remainder at window-end multiplier', () => {
  assert.equal(actualCap(250, { cost: 100, weighted: 50 }, { last: 2 }), 500); // all inside promotion
  assert.equal(actualCap(250, { cost: 270, weighted: 210 }, { last: 2 }), 350); // 270 + 40 * 2
  assert.equal(actualCap(250, { cost: 400, weighted: 250 }, { last: 1 }), 400); // full counter
});

// Hand-written readings: [instant, %, cumulative actual cost, cumulative weighted cost]
const weekOf = (start, readings, total, options = {}) => {
  const { promotions = [PROMO], now = t('2027-01-20T12:00'), ...rest } = options;
  const open = `${start}T10:00:00.000Z`;
  const projections = readings.map(([releve, pct, coutAuReleve, coutPondere]) => ({
    type: 'hebdo', releve: `${releve}:00Z`, pct, debutFenetre: open, debutSegment: open,
    coutAuReleve, coutPondere, plafondProjete: 0, sortieProjetee: 100000,
  }));
  const data = { projections, plafonds: [], segmentsHebdo: [], promotions, ...rest };
  const { weekCap, slopes } = analyzeWeekly(data, { resets: {}, plans: [], startInstant, now });
  return { row: weekCap(start, { sortie: 0, ...total }), slopes };
};

test('promotion start: 60% at 1x then $120 without reading -> not "depasse", $270 + $40 weighted * 2', () => {
  const { row, slopes } = weekOf('2026-12-20', [
    ['2026-12-20T20:00', 30, 75, 75], ['2026-12-21T18:55', 60, 150, 150],
  ], { cout: 270, coutPondere: 210 }, { now: t('2026-12-22T12:00') });
  assert.equal(row.etat, 'projete');
  assert.deepEqual([row.promo, row.multiplicateur, row.plafondBase, row.plafond], ['mixte', null, 250, 350]);
  assert.deepEqual([slopes[0].promo, slopes[0].plafond, slopes[0].plafondBase], [null, 250, null]);
  // More than the counter allows, even weighted: genuine contradicted projection
  const over = weekOf('2026-12-20', [['2026-12-21T18:55', 60, 150, 150]], { cout: 400, coutPondere: 275 });
  assert.deepEqual([over.row.etat, over.row.plafond, over.row.plafondBase], ['depasse', null, null]);
});

test('promotion end: 60% at 2x then $100 at 1x -> $400 with or without later reading, slopes at $250', () => {
  const before = [['2027-01-03T18:00', 30, 150, 75], ['2027-01-03T23:55', 60, 300, 150]];
  const without = weekOf('2027-01-03', before, { cout: 400, coutPondere: 250 });
  assert.deepEqual([without.row.etat, without.row.plafond], ['pasAtteint', 400]);
  const after = [...before, ['2027-01-04T06:00', 80, 350, 200]];
  const { row, slopes } = weekOf('2027-01-03', after, { cout: 350, coutPondere: 200 });
  assert.deepEqual([row.promo, row.plafond], ['mixte', 400]);
  assert.deepEqual(slopes.map(p => [p.promo, p.multiplicateur, p.plafondBase]),
    [['pure', 2, 250], ['mixte', null, 250]]);
  assert.equal(slopes[0].plafond, 500, 'displayed slope keeps actual dollars');
});

test('entire week under promotion: 2x cap in dollars and in tokens', () => {
  const { row } = weekOf('2026-12-27', [['2026-12-29T10:00', 40, 200, 100]], { cout: 200, coutPondere: 100 });
  assert.deepEqual([row.promo, row.multiplicateur, row.plafondBase, row.plafond, row.sortie],
    ['pure', 2, 250, 500, 100000]);
});

test('off-PC during promotion: +20 pts with 3 local ($15) -> ~17 pts detected, no invented slope', () => {
  const { row, slopes } = weekOf('2026-12-27', [
    ['2026-12-28T08:00', 20, 100, 50], ['2026-12-28T12:00', 40, 115, 57.5],
  ], { cout: 115, coutPondere: 57.5 });
  assert.equal(row.horsEstime, 16.9); // 20 - 7.50 / 2.44
  assert.deepEqual(slopes, []);
  assert.equal(row.plafondBase, 248.92); // 57.50 / 23.1%
  assert.equal(row.plafond, 497.84);
  assert.deepEqual([row.fourchetteMin, row.fourchetteMax], [477.18, 520.36]); // 2x as well
});

test('limit reached before promotion starts: week unmarked, measured cap kept as-is', () => {
  const open = '2026-12-20T10:00:00.000Z';
  const reached = {
    type: 'hebdo', atteinte: '2026-12-21T12:00:00Z', debutFenetre: open, debutSegment: open,
    cout: 250, coutPondere: 250, jetonsSortie: 7,
  };
  const { row } = weekOf('2026-12-20', [], { cout: 260, coutPondere: 255 }, { plafonds: [reached] });
  assert.deepEqual([row.etat, row.promo, row.plafond, row.sortie], ['atteint', null, 250, 7]);
});

test('Fable: same rule on its own counter; fable = false -> no promotion on its window', () => {
  const start = '2026-12-20T10:00:00.000Z', end = '2026-12-27T10:00:00.000Z';
  const data = (promotions, coutPondere) => ({
    promotions, plafonds: [],
    segmentsFable: [{ debutFenetre: start, debut: start, fin: end, cout: 27, coutPondere, sortie: 0 }],
    projections: [{
      type: 'fable', releve: '2026-12-21T18:55:00Z', pct: 60, debutFenetre: start, debutSegment: start,
      coutAuReleve: 15, coutPondere: 15, plafondProjete: 25, sortieProjetee: 1000,
    }],
  });
  const now = t('2026-12-22T12:00');
  const [withPromo] = analyzeFable(data([PROMO], 21), { now });
  assert.deepEqual([withPromo.etat, withPromo.promo, withPromo.plafond, withPromo.sortie],
    ['projete', 'mixte', 35, 1400]); // 27 + 4 * 2
  const [withoutPromo] = analyzeFable(data([NO_FABLE], 27), { now });
  assert.deepEqual([withoutPromo.etat, withoutPromo.promo, withoutPromo.plafond], ['depasse', null, null]);
});

// Full pipeline: $3 per hour, from 11:00 to 18:00 UTC, from Dec 6 to Jan 8, one reading after each reply.
// The % is floored to an integer, matching on-screen readings.
const PRICES = { 'Opus 5.5': [4, 20, 0.20] };
const pipeline = (declared, now) => {
  const calls = [], readings = [];
  let week = null, counter = 0;
  for (let day = t('2026-12-06T00:00'); day < now; day += DAY_MS) {
    for (let h = 11; h <= 18; h++) {
      const instant = day + h * HOUR_MS + 6e4;
      if (instant > now) break;
      if (weekStart(instant) !== week) { week = weekStart(instant); counter = 0; }
      counter += 3 / multiplierAt([PROMO], instant);
      calls.push({
        ts: new Date(instant).toISOString(), projet: 'p', session: 's', sousAgent: false, modele: 'Opus 5.5',
        entree: 0, ecritureCache: 0, ecriture1h: 0, ecriture5m: 0, lectureCache: 0, sortie: 150000, reflexion: 0,
      });
      readings.push({
        ts: new Date(instant + 1000).toISOString(), hebdo: Math.floor(counter / 2.5),
        hebdoReset: new Date(startInstant(week) + 7 * DAY_MS).toISOString(),
      });
    }
  }
  const data = aggregate({
    calls, limits: [], readings, prices: PRICES, tiers: {}, cycle: DEFAULT_CYCLE, resets: {}, exactResets: [],
    promotions: declared,
  });
  const { tables, series } = buildTables(data, {
    cycle: DEFAULT_CYCLE, resets: {}, exactResets: [], plans: [], gaps: [], now,
  });
  const verdict = checkData({ ...data, tarifs: PRICES }, tables, { now, groups: series, weekStart });
  return { data, tables, verdict };
};

test('full pipeline: declared promotion -> CHECKS: OK before, during, and after, base caps ~ $250', () => {
  // Not on the first day of a week: readings under 10% are ignored, so freshness check would fire alone
  const instants = ['2026-12-21T18:30', '2026-12-23T20:00', '2026-12-30T20:00', '2027-01-05T20:00', '2027-01-08T20:00'];
  for (const instant of instants) {
    const { tables, verdict } = pipeline([PROMO], t(instant));
    assert.equal(formatReport(verdict), 'CHECKS: OK', instant);
    for (const r of tables.plafondsHebdo) {
      assert.notEqual(r.etat, 'depasse', `${instant}, week ${r.semaine}`);
      assert.equal(r.horsEstime, null, `${instant}, week ${r.semaine}`);
    }
  }
  const { tables } = pipeline([PROMO], t('2027-01-08T20:00'));
  assert.deepEqual(tables.plafondsHebdo.map(r => r.promo), [null, null, 'mixte', 'pure', 'mixte']);
  for (const r of tables.plafondsHebdo) {
    const base = r.plafondBase ?? r.plafond;
    assert.ok(Math.abs(base - 250) < 8, `week ${r.semaine}: base ${base}`);
  }
  assert.deepEqual(tables.promotions,
    [{ debut: '2026-12-21T19:00', fin: '2027-01-04T00:00', multiplicateur: 2, fable: true, note: 'Holiday 2026' }]);
});

test('full pipeline: without declared promotion, promo fields stay empty and donnees.json omits coutPondere', () => {
  const { data, tables } = pipeline([], t('2026-12-30T20:00'));
  assert.ok(!JSON.stringify(data).includes('coutPondere'));
  assert.deepEqual(tables.promotions, []);
  assert.ok([...tables.plafondsHebdo, ...tables.pentes].every(r => r.promo === null && r.plafondBase === null));
});
