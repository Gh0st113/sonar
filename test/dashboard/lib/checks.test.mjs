// Tests for consistency checks (13/11): node --test lib/checks.test.mjs
// Fixed-fixture tests always run (even without donnees.json). Real-output tests (donnees.json + export/) break
// one thing per test and are skipped without data (run aggregate.mjs then export.mjs).
// A test needing more history than your data has (e.g. 4 weeks, 3 slopes) is skipped, not failed.
import '../clean-env.mjs';
import { test as runTest } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, RESET_CYCLE, TIMEZONE } from '../../../plugin/dashboard/lib/config.mjs';
import { createCycle, DEFAULT_CYCLE } from '../../../plugin/dashboard/lib/week.mjs';
import { HOUR_MS, MINUTE_MS, parisDay } from '../../../plugin/dashboard/lib/time.mjs';
import { SUFFIX } from '../../../plugin/dashboard/lib/aggregates-antigravity.mjs';
import { checkData, checkAntigravity, formatReport, planOf, tolerance } from '../../../plugin/dashboard/lib/checks.mjs';

const here = DATA_DIR;
const noData = !existsSync(join(here, 'donnees.json')) || !existsSync(join(here, 'export'));
const load = () => {
  const d = JSON.parse(readFileSync(join(here, 'donnees.json'), 'utf8'));
  // "_tables.json" (manifest, 15/11) is not a table: excluded. Antigravity tables: checked separately
  const tables = Object.fromEntries(readdirSync(join(here, 'export'))
    .filter(f => f.endsWith('.json') && !f.startsWith('_') && !f.endsWith(`${SUFFIX}.json`))
    .map(f => [f.slice(0, -5), JSON.parse(readFileSync(join(here, 'export', f), 'utf8'))]));
  return { d, tables };
};
const base = noData ? null : load();
// needs(data): false = not enough history for this test -> skipped
const test = (name, fn, needs = () => true) => runTest(name,
  { skip: noData ? 'no data: run aggregate.mjs then export.mjs'
    : !needs(base) && 'not enough data for this test' }, fn);
const n = (table, min = 1) => x => (x.tables[table]?.length ?? 0) >= min;
// Model groups = columns of "semaines" with a matching "j..." (tokens) twin, as written by lib/tables.mjs
const GROUPS = (() => {
  const keys = new Set((base?.tables.semaines ?? []).flatMap(Object.keys));
  return [...keys].filter(k => !['debut', 'cout', 'appels', 'jetons', 'manque'].includes(k) && keys.has('j' + k));
})();
// "Now" = generation timestamp of donnees.json (export runs in the same command): same week as export
const nowOf = d => Date.parse(d.genereLe);
// Same cycle as export (weeklyReset key): otherwise a custom cycle would show a different current week
const { weekStart } = createCycle(RESET_CYCLE);
const verify = ({ d, tables }, opts = {}) =>
  checkData(d, tables, { now: nowOf(d), groups: GROUPS, weekStart, timeZone: TIMEZONE, ...opts });

// Only an anomaly (certain bug in aggregate / export) fails the test. A "toVerify" item may be real (an unusual
// evening): printed here and by export on every update, because a test staying red for real data stops being read
// and hides the next genuine failure.
test('real data: no anomalies (toVerify printed as non-blocking diagnostics)', t => {
  const r = verify(load());
  for (const a of r.toVerify) t.diagnostic(`TO VERIFY: ${a}`);
  assert.deepEqual(r.anomalies, [], formatReport(r));
});

const antigravityData = join(here, 'donnees-antigravity.json');
test('real Antigravity data (source enabled): no anomalies', () => {
  const tables = Object.fromEntries(readdirSync(join(here, 'export')).filter(f => f.endsWith(`${SUFFIX}.json`))
    .map(f => [f.slice(0, -5), JSON.parse(readFileSync(join(here, 'export', f), 'utf8'))]));
  const d = JSON.parse(readFileSync(antigravityData, 'utf8'));
  assert.deepEqual(checkAntigravity(d, tables, base.d.sessions.map(s => s.id)).anomalies, []);
}, () => existsSync(antigravityData));

runTest('formatReport: both levels counted and listed, OK only when both are empty', () => {
  assert.equal(formatReport({ anomalies: [], toVerify: [] }), 'CHECKS: OK');
  assert.equal(formatReport({ anomalies: ['a'], toVerify: ['v'] }),
    'CHECKS: 1 anomaly(ies), 1 to verify\n  ANOMALY: a\n  TO VERIFY: v');
  assert.match(formatReport({ anomalies: [], toVerify: ['v'] }), /^CHECKS: 0 anomaly\(ies\), 1 to verify/);
});

test('missing total: anomaly instead of silent checks', () => {
  const x = load(); x.d.total.cout = undefined;
  assert.match(verify(x).anomalies[0], /total\.cout/);
});

test('missing cost in a row', () => {
  const x = load(); delete x.tables.modeles[0].cout;
  assert.ok(verify(x).anomalies.some(a => a.includes('"modeles": 1 row(s) missing numeric cout')));
}, n('modeles'));

test('calls not matching total', () => {
  const x = load(); x.tables.sessions[0].appels += 1;
  assert.ok(verify(x).anomalies.some(a => a.includes('sum of appels in "sessions"')));
}, n('sessions'));

test('detail missing a cost type, or whose types no longer sum to cost', () => {
  const x = load(), [missing, wrong] = x.tables.details; delete missing.coutEntree; wrong.coutSortie += 1;
  const detail = verify(x).anomalies.filter(a => a.includes('!= cost'));
  for (const r of [missing, wrong]) {
    assert.ok(detail.some(a => a.startsWith(`detail ${r.jour}, ${r.modele}: types`)), detail.join('\n'));
  }
}, n('details', 2));

test('negative cost', () => {
  const x = load(); x.tables.jours[0].cout = -1;
  assert.ok(verify(x).anomalies.some(a => a.includes('jours[0].cout = -1 (negative)')));
}, n('jours'));

test('priced model with zero cost', () => {
  const x = load(); const m = Object.keys(x.d.parModele).find(m => x.d.tarifs?.[m]); x.d.parModele[m].cout = 0;
  assert.ok(verify(x).anomalies.some(a => a.includes(`model "${m}":`)));
}, x => Object.keys(x.d.parModele ?? {}).some(m => x.d.tarifs?.[m]));

test('comparison spent != week cost', () => {
  const x = load(); x.tables.plafondsHebdo[3].consomme += 5;
  assert.ok(verify(x).anomalies.some(a => a.includes('!= week cost')));
}, n('plafondsHebdo', 4));

test('intermediate week missing from comparison', () => {
  const x = load(); x.tables.plafondsHebdo.splice(2, 1);
  assert.ok(verify(x).anomalies.some(a => a.includes('weekly comparison weeks')));
}, n('plafondsHebdo', 4));

test('missing or unknown state: anomaly, no crash', () => {
  const x = load(); delete x.tables.plafondsHebdo[0].etat; x.tables.plafondsHebdo[1].etat = 'atteint (relevé à 100 %)';
  const a = verify(x).anomalies;
  assert.ok(a.some(msg => msg.includes(`week ${x.tables.plafondsHebdo[0].semaine}: unknown state "undefined"`)),
    a.join('\n'));
  assert.ok(a.some(msg => msg.includes('unknown state "atteint (relevé à 100 %)"')), a.join('\n'));
}, n('plafondsHebdo', 2));

test('reset state without note, or note outside reset state: anomaly', () => {
  // r1: another week that is not already a reset week (real data may have one)
  const x = load();
  const r0 = x.tables.plafondsHebdo[0], r1 = x.tables.plafondsHebdo.slice(1).find(r => r.etat !== 'reset');
  r0.etat = 'reset'; r0.resetNote = null; r1.resetNote = 'forgot';
  const a = verify(x).anomalies;
  assert.ok(a.some(msg => msg.includes(`week ${r0.semaine}: state reset and resetNote = null`)), a.join('\n'));
  assert.ok(a.some(msg => msg.includes(`week ${r1.semaine}: state ${r1.etat} and resetNote = forgot`)), a.join('\n'));
}, x => (x.tables.plafondsHebdo ?? []).slice(1).some(r => r.etat !== 'reset'));

test('NaN in a table', () => {
  const x = load(); x.tables.jours[0].cout = NaN;
  assert.ok(verify(x).anomalies.some(a => a.includes('jours[0].cout = NaN')));
}, n('jours'));

test('null outside estimation field', () => {
  const x = load(); x.tables.sessions[0].cout = null;
  assert.ok(verify(x).anomalies.some(a => a.includes('sessions[0].cout = null')));
}, n('sessions'));

test('null allowed on plafond', () => {
  const x = load(); x.tables.plafondsHebdo.at(-1).plafond = null;
  assert.ok(!verify(x).anomalies.some(a => a.includes('plafond = null')));
}, n('plafondsHebdo'));

test('table total off from grand total', () => {
  const x = load();
  // Guaranteed breach even if the table already had a delta at the opposite tolerance edge
  x.tables.projets[0].cout += Math.max(1, Math.ceil(2 * tolerance(x.tables.projets.length)) + 1);
  assert.ok(verify(x).anomalies.some(a => a.includes('"projets"')));
}, n('projets'));

test('model group not summing to week (e.g. Fable counted nowhere)', () => {
  const x = load();
  const s = x.tables.semaines.at(-1);
  // a group that no longer sums back to the week
  s[GROUPS[0]] = (s[GROUPS[0]] ?? 0) + 1;
  assert.ok(verify(x).anomalies.some(a => a.includes(`week ${s.debut}: groups`)));
}, x => n('semaines')(x) && GROUPS.length > 0);

test('model group not summing to month', () => {
  const x = load();
  const m = x.tables.mois.at(-1);
  m[GROUPS[0]] = (m[GROUPS[0]] ?? 0) + 1;
  assert.ok(verify(x).anomalies.some(a => a.includes(`month ${m.mois}: groups`)));
}, x => n('mois')(x) && GROUPS.length > 0);

test('unpriced model', () => {
  const x = load(); x.d.parModele['Thing 9'] = { cout: 0 };
  assert.ok(verify(x).anomalies.some(a => a.includes('model "Thing 9" has no price')));
});

// Since #17 lot 2a, no "status text says N pts / N%" check: the page builds sentences from these same columns
// (single source). Cross-column checks remain:
test('more off-PC points than % reached', () => {
  const x = load(); const r = x.tables.plafondsHebdo.at(-1);
  r.etat = 'enCours'; r.pct = 20; r.pctFin = 20; r.horsEstime = 25;
  assert.ok(verify(x).anomalies.some(a => a.includes(`week ${r.semaine}: 25 off-PC pts > 20% reached`)));
}, n('plafondsHebdo'));

test('pct differs from pctFin', () => {
  const x = load(); const r = x.tables.plafondsHebdo.at(-1);
  r.etat = 'enCours'; r.pct = 81; r.horsEstime = 10; r.pctFin = 86; // fabricated row, no early exit
  assert.ok(verify(x).anomalies.some(a => a.includes('pct = 81, pctFin = 86')));
}, n('plafondsHebdo'));

test('string pct (untyped sonar reading) equal to pctFin: no anomaly', () => {
  const x = load(); const r = x.tables.plafondsHebdo.at(-1);
  r.etat = 'enCours'; r.pct = '50'; r.horsEstime = 10; r.pctFin = 50;
  assert.ok(!verify(x).anomalies.some(a => a.includes('pctFin')), verify(x).anomalies.join('\n'));
}, n('plafondsHebdo'));

test('displayed cap lower than spent', () => {
  // Unsplit week (otherwise the check compares against chosen segment cost, not r.consomme)
  const x = load(); const r = x.tables.plafondsHebdo.at(-1);
  r.etat = 'projete'; r.pct = 50; r.plafond = r.consomme - 10; r.horsEstime = null; r.pctFin = null;
  r.coupeePremier = r.coupeeDepuis = null;
  assert.ok(verify(x).anomalies.some(a => a.includes('> cap')));
}, n('plafondsHebdo'));

test('gauge after reset: out-of-range %, excessive off-PC pts, cap below spent', () => {
  const readAnomalies = fields => {
    const x = load(); const r = x.tables.plafondsHebdo.at(-1);
    Object.assign(r, { consommeDepuis: 50, pctDepuis: 40, horsDepuis: 10, plafondDepuis: 110 }, fields);
    return verify(x).anomalies.filter(a => a.includes('since reset'));
  };
  assert.deepEqual(readAnomalies({}), []);
  assert.deepEqual(readAnomalies({ plafondDepuis: null }), [], 'read %, no point price');
  assert.deepEqual(readAnomalies({ pctDepuis: null, horsDepuis: null, plafondDepuis: null }), []);
  for (const fields of [{ pctDepuis: 101 }, { horsDepuis: 41 }, { plafondDepuis: 49 }]) {
    assert.equal(readAnomalies(fields).length, 1, JSON.stringify(fields));
  }
  // Week without reset: whole-week spent excluding Fable credits
  const noReset = { consommeDepuis: null, consomme: 60, coutCredits: 10 };
  assert.deepEqual(readAnomalies({ ...noReset, plafondDepuis: 50 }), []);
  assert.equal(readAnomalies({ ...noReset, plafondDepuis: 49 }).length, 1);
}, n('plafondsHebdo'));

test('cap lower than spent: allowed when limit reached or 100% reading', () => {
  for (const state of ['atteint', 'plein']) {
    const x = load(); const r = x.tables.plafondsHebdo.at(-1);
    r.etat = state; r.pct = null; r.plafond = r.consomme - 10; r.horsEstime = null; r.pctFin = null;
    assert.ok(!verify(x).anomalies.some(a => a.includes('> cap')), state);
  }
}, n('plafondsHebdo'));

test('current week missing from comparison', () => {
  const x = load(); x.tables.plafondsHebdo.pop();
  assert.ok(verify(x).anomalies.some(a => a.includes('current week')));
}, n('plafondsHebdo', 2));

test('invalid slope', () => {
  const x = load(); x.tables.pentes[0].ecart = 3;
  assert.ok(verify(x).anomalies.some(a => a.startsWith('pentes[0]')));
}, n('pentes'));

test('implausible recent cap -> toVerify, not anomaly', () => {
  const x = load(); const r = x.tables.plafondsHebdo.at(-1);
  const high = Math.max(5000, Math.ceil(r.consomme + 1000)) + 7; // above spent: no "> cap" anomaly
  // plafondBase too: during a promotion, the check compares plafondBase against the median, not plafond
  r.plafond = high; r.plafondBase = high; r.etat = 'projete'; r.pct = 90; r.horsEstime = null; r.pctFin = null;
  const v = verify(x);
  assert.ok(v.toVerify.some(a => a.includes(`cap for week ${r.semaine} = $${high}`)));
  assert.ok(!v.anomalies.some(a => a.includes(String(high))));
}, x => n('plafondsHebdo')(x) && x.tables.pentes.filter(p => !p.silence).length >= 3);

test('old out-of-band slope: ignored (known history)', () => {
  const x = load();
  const max = Math.max(...x.tables.pentes.filter(p => !p.silence).map(p => p.plafond));
  // median stays <= max: 3 x max is out of band
  const old = Math.round(max * 30) + 1, recent = Math.round(max * 3) + 1;
  x.tables.pentes.unshift(
    { debut: '2000-01-01T10:00', fin: '2000-01-02T10:00', ecart: 10, heures: 24, plafond: old, silence: false });
  x.tables.pentes.push({ debut: x.tables.plafondsHebdo.at(-1).semaine + 'T12:00',
    fin: x.tables.plafondsHebdo.at(-1).semaine + 'T20:00', ecart: 10, heures: 8, plafond: recent, silence: false });
  const v = verify(x).toVerify;
  assert.ok(!v.some(a => a.includes(`$${old}`)), 'old slope must be ignored');
  assert.ok(v.some(a => a.includes(`$${recent}`)), 'recent slope must be flagged');
}, x => n('plafondsHebdo')(x) && x.tables.pentes.filter(p => !p.silence).length >= 3);

test('sonar silent for over 24h while this PC spent today', () => {
  const x = load();
  // 30h after the last reading, with spending on that day
  x.tables.jours.push({
    jour: parisDay(nowOf(x.d) + 30 * HOUR_MS, TIMEZONE),
    cout: 5, appels: 1, jetons: 1, manque: '' });
  const w = checkData(x.d, x.tables, {
    now: nowOf(x.d) + 30 * HOUR_MS, groups: GROUPS, weekStart, timeZone: TIMEZONE,
  });
  assert.ok(w.toVerify.some(a => a.includes('sonar silent')));
}, x => (x.d.projections ?? []).some(p => p.type === 'hebdo'));

// ---- Undeclared reset and split week (15/11): fabricated data, no donnees.json needed ----
const WINDOW = '2026-10-25T10:00:00.000Z';
const reading = (hour, pct, window = WINDOW) =>
  ({ type: 'hebdo', releve: `2026-11-02T${hour}:00:00.000Z`, pct, debutFenetre: window, debutSegment: window });
const fakeData = (projections, resetsDeclares = { semaines: {}, precis: [] }) => ({
  total: { cout: 0, appels: 0, entree: 0, ecritureCache: 0, lectureCache: 0, sortie: 0 }, projections, resetsDeclares,
});
const NOW = Date.parse('2026-11-05T00:00:00Z');
const hasResetSignal = v => v.toVerify.some(a => a.includes('probable reset'));

runTest('confirmed undeclared drop -> TO VERIFY (once per window)', () => {
  const v = checkData(fakeData([reading('08', 40), reading('09', 60), reading('10', 30), reading('11', 28)]), {},
    { now: NOW });
  assert.ok(v.toVerify.some(a =>
    a.includes('probable reset between 11-02 09:00 and 11-02 10:00 UTC (week of 2026-10-25)')),
    JSON.stringify(v));
  assert.equal(v.toVerify.filter(a => a.includes('probable reset')).length, 1);
});

runTest('isolated dip (26 -> 12 -> 26): no signal', () => {
  assert.ok(!hasResetSignal(checkData(
    fakeData([reading('08', 40), reading('09', 60), reading('10', 30), reading('11', 58)]), {}, { now: NOW },
  )));
});

runTest('cycle reset (different window): no signal', () => {
  const other = '2026-11-01T10:00:00.000Z';
  assert.ok(!hasResetSignal(checkData(fakeData([reading('08', 40), reading('09', 60), reading('10', 30, other),
    reading('11', 28, other)]), {}, { now: NOW })));
});

runTest('exact reset declared in ]a, b]: no signal', () => {
  const decl = { semaines: {},
    precis: [{ quand: '2026-11-02T09:30:00.000Z', type: 'hebdo', note: '', semaine: '2026-10-25' }] };
  assert.ok(!hasResetSignal(checkData(
    fakeData([reading('08', 40), reading('09', 60), reading('10', 30), reading('11', 28)], decl), {}, { now: NOW },
  )));
});

runTest('exact reset declared in ]b, c] (confirmation explained by reset): no signal', () => {
  const decl = { semaines: {},
    precis: [{ quand: '2026-11-02T10:30:00.000Z', type: 'hebdo', note: '', semaine: '2026-10-25' }] };
  assert.ok(!hasResetSignal(checkData(
    fakeData([reading('08', 40), reading('09', 60), reading('10', 30), reading('11', 28)], decl), {}, { now: NOW },
  )));
});

runTest('drop following a declared reset: no signal (running max reset)', () => {
  // Before reset (09:30): 60%. After: 10, 12, 13%. Without resetting max per segment, 11:00 would falsely trigger.
  const decl = { semaines: {},
    precis: [{ quand: '2026-11-02T09:30:00.000Z', type: 'hebdo', note: '', semaine: '2026-10-25' }] };
  const v = checkData(
    fakeData([reading('08', 40), reading('09', 60), reading('10', 10), reading('11', 12), reading('12', 13)], decl),
    {}, { now: NOW });
  assert.ok(!hasResetSignal(v), JSON.stringify(v));
});

runTest('week declared in legacy form: no signal', () => {
  const decl = { semaines: { '2026-10-25': 'night of the 1st' }, precis: [] };
  assert.ok(!hasResetSignal(checkData(
    fakeData([reading('08', 40), reading('09', 60), reading('10', 30), reading('11', 28)], decl), {}, { now: NOW },
  )));
});

runTest('donnees.json without resetsDeclares: no exception', () => {
  const d = fakeData([reading('08', 40), reading('09', 60), reading('10', 30), reading('11', 28)]);
  delete d.resetsDeclares;
  assert.doesNotThrow(() => checkData(d, {}, { now: NOW }));
});

// Split week: "spent > cap" compares against the chosen segment's cost, not the whole week
const splitWeek = cost => {
  const d = fakeData([]);
  d.segmentsHebdo = [
    { semaine: '2026-11-01', debut: '2026-11-01T10:00:00.000Z', fin: '2026-11-03T21:00:00.000Z', cout: 70, sortie: 0 },
    {
      semaine: '2026-11-01', debut: '2026-11-03T21:00:00.000Z', fin: '2026-11-08T10:00:00.000Z',
      cout: cost, sortie: 0,
    },
  ];
  const tables = {
    semaines: [{ debut: '2026-11-01', cout: 100, appels: 1, jetons: 0 }],
    plafondsHebdo: [{ semaine: '2026-11-01', etat: 'projete', pct: 50, coupeePremier: '2026-11-03T21:00',
      coupeeDepuis: '2026-11-03T21:00',
      plafond: 40, consomme: 100, horsEstime: null, pctFin: 50, sortie: null, consommeSortie: 0 }],
  };
  return checkData(d, tables, { now: NOW });
};

runTest('parts of a split week: checked like a week, sum excludes credits', () => {
  const part = fields => ({
    etat: 'pasAtteint', pct: null, pctFin: null, horsEstime: null, plafond: null, consomme: 50, consommeSortie: 500,
    ...fields,
  });
  const readAnomalies = (parties, fields = {}) => {
    const d = fakeData([]);
    d.segmentsHebdo = [{ semaine: '2026-11-01', debut: '2026-11-03T21:00:00.000Z', cout: 50, sortie: 500 }];
    const plafondsHebdo = [{
      semaine: '2026-11-01', etat: 'pasAtteint', pct: null, coupeePremier: '2026-11-03T21:00',
      coupeeDepuis: '2026-11-03T21:00', plafond: null, consomme: 100, horsEstime: null, pctFin: null, sortie: null,
      consommeSortie: 1000, ...(parties && { parties }), ...fields,
    }];
    const semaines = [{ debut: '2026-11-01', cout: 100, appels: 1, jetons: 0 }];
    return checkData(d, { semaines, plafondsHebdo }, { now: NOW }).anomalies.filter(a => /part/i.test(a));
  };
  assert.deepEqual(readAnomalies([part(), part()]), []);
  assert.deepEqual(readAnomalies(null), [], 'export from before parts');
  assert.deepEqual(readAnomalies([part(), part({ consomme: 50.01 })]), [], 'cent rounding');
  const credits = { coutCredits: 20, sortieCredits: 200 };
  assert.deepEqual(readAnomalies([part(), part({ consomme: 30, consommeSortie: 300 })], credits), []);
  for (const [parties, expected] of [
    [[part(), part({ consomme: 51 })], /sum of parts \$101 != spent \$100/],
    [[part(), part({ consommeSortie: 501 })], /sum of parts 1001 output tokens != 1000/],
    [[], /0 part/],
    [[part(), part({ etat: 'fake' })], /part 2: unknown state "fake"/],
    [[part({ plafond: NaN }), part()], /part 1\.plafond = NaN/],
    [[part({ plafond: 40 }), part()], /part 1: spent \$50 > cap \$40/],
    [[part({ horsEstime: 30, pctFin: 20 }), part()], /part 1: 30 off-PC pts > 20% reached/],
  ]) assert.match(readAnomalies(parties).join(' | '), expected);
});

runTest('split week: chosen segment spent ($30 <= $40 cap) -> no anomaly', () => {
  assert.ok(!splitWeek(30).anomalies.some(a => a.includes('> cap')), JSON.stringify(splitWeek(30)));
});
// Chosen segment named by coupeeDepuis (UTC ISO to the minute, as written by export.mjs):
// found in segmentsHebdo, or anomaly
const splitSince = since => {
  // Distinct dates (first != since); decoy segment placed before the right one:
  // only the segment named by coupeeDepuis counts
  const d = fakeData([]);
  d.segmentsHebdo = [
    { semaine: '2026-11-01', debut: '2026-11-03T21:00:00.000Z', fin: '2026-11-05T08:00:00.000Z', cout: 10, sortie: 0 },
    { semaine: '2026-11-01', debut: '2026-11-05T08:00:00.000Z', fin: '2026-11-08T10:00:00.000Z', cout: 50, sortie: 0 },
  ];
  const tables = { semaines: [{ debut: '2026-11-01', cout: 100, appels: 1, jetons: 0 }],
    plafondsHebdo: [{ semaine: '2026-11-01', etat: 'projete', pct: 50, coupeePremier: '2026-11-03T21:00',
      coupeeDepuis: since,
      plafond: 40, consomme: 100, horsEstime: null, pctFin: 50, sortie: null, consommeSortie: 0 }] };
  return checkData(d, tables, { now: NOW });
};
runTest('coupeeDepuis: chosen segment is found (not the decoy)', () => {
  const v = splitSince('2026-11-05T08:00');
  assert.ok(!v.anomalies.some(a => a.includes('missing from segmentsHebdo')), JSON.stringify(v));
  assert.ok(v.anomalies.some(a => a.includes('spent $50 > cap $40')), JSON.stringify(v));
});
runTest('coupeeDepuis naming no segment -> anomaly', () => {
  const v = splitSince('2026-11-05T09:00');
  assert.ok(v.anomalies.some(a => a.includes('chosen segment (2026-11-05T09:00) missing from segmentsHebdo')),
    JSON.stringify(v));
});
runTest('split week: chosen segment spent ($50 > $40 cap) -> anomaly', () => {
  assert.ok(splitWeek(50).anomalies.some(a => a.includes('spent $50 > cap $40')), JSON.stringify(splitWeek(50)));
});

// ---- Declared plans (15/11, plan #2): fabricated data.
// Pro until week of 18/10, Max 5x from week of 25/10 (change) ----
const PLANS = [
  { date: '2026-10-18', semaine: '2026-10-18', forfait: 'Pro', changement: false },
  { date: '2026-10-25', semaine: '2026-10-25', forfait: 'Max 5x', changement: true },
];
const slope = (debut, plafond, silence = false) =>
  ({ debut, fin: debut.slice(0, 11) + '20:00', ecart: 10, heures: 10, plafond, silence });
// indicative = previous plan -> week's plan, as written by export.mjs (indicatifDe / indicatifA), or null
const weeklyRow = (semaine, etat, plafond = null, consomme = 0, indicative = null) =>
  ({ semaine, etat, pct: etat === 'projete' ? 50 : null, indicatifDe: indicative?.[0] ?? null,
    indicatifA: indicative?.[1] ?? null,
    plafond, consomme, horsEstime: null, pctFin: null, sortie: null, consommeSortie: 0 });
const emptyWeeks = (...starts) => starts.map(debut => ({ debut, cout: 0, appels: 0, jetons: 0 }));

runTest('planOf: "" before first entry, entry label on its week and after', () => {
  assert.equal(planOf(PLANS, '2026-10-11'), '');
  assert.equal(planOf(PLANS, '2026-10-18'), 'Pro');
  assert.equal(planOf(PLANS, '2026-10-25'), 'Max 5x');
  assert.equal(planOf(PLANS, '2026-11-08'), 'Max 5x');
  assert.equal(planOf([], '2026-11-01'), '');
});

runTest('per-plan band: a slope from another plan does not trigger TO VERIFY', () => {
  // Single median (100, 100, 300) = $100 -> $300 out of band; per plan, Max 5x only has this slope ($300):
  // nothing to flag
  const v = checkData(fakeData([]),
    { forfaits: PLANS, semaines: [], plafondsHebdo: [],
      pentes: [slope('2026-10-20T10:00', 100), slope('2026-10-21T10:00', 100), slope('2026-11-02T10:00', 300)] },
    { now: NOW });
  assert.ok(!v.toVerify.some(a => a.includes('$300')), JSON.stringify(v));
});

runTest('per-plan band: an outlier is still flagged within its own plan', () => {
  // Max 5x (week of 01/11): 300, 310, $1000 -> median $310, $1000 out of band; labeled for plan "Max 5x"
  const v = checkData(fakeData([]),
    { forfaits: PLANS, semaines: [], plafondsHebdo: [],
      pentes: [slope('2026-11-02T10:00', 300), slope('2026-11-03T10:00', 310), slope('2026-11-04T10:00', 1000)] },
    { now: NOW });
  assert.ok(v.toVerify.some(a => a.includes('$1000') && a.includes('for plan "Max 5x"')), JSON.stringify(v));
});

runTest('plan-change week: its indicative cap and slopes are neither compared nor in median', () => {
  const v = checkData(fakeData([]),
    { forfaits: PLANS,
      semaines: [...emptyWeeks('2026-11-01'), { debut: '2026-10-25', cout: 10, appels: 1, jetons: 0 }],
      plafondsHebdo: [weeklyRow('2026-10-25', 'projete', 5000, 10, ['Pro', 'Max 5x']),
        weeklyRow('2026-11-01', 'enCours')],
      pentes: [slope('2026-10-20T10:00', 100), slope('2026-10-21T10:00', 100), slope('2026-10-27T10:00', 5000)] },
    { now: NOW });
  assert.ok(!v.toVerify.some(a => a.includes('5000')), JSON.stringify(v));
  assert.ok(!v.anomalies.some(a => a.includes('indicative cap') || a.includes('plan change')),
    JSON.stringify(v));
});

runTest('indicative cap flag: missing on plan-change week, or present elsewhere -> anomaly', () => {
  const v = checkData(fakeData([]),
    { forfaits: PLANS, semaines: emptyWeeks('2026-10-25', '2026-11-01'),
      plafondsHebdo: [weeklyRow('2026-10-25', 'enCours'),
        weeklyRow('2026-11-01', 'enCours', null, 0, ['Pro', 'Max 5x'])] },
    { now: NOW });
  assert.ok(v.anomalies.some(a => a.includes('week 2026-10-25: plan change missing indicative cap flag')),
    JSON.stringify(v));
  assert.ok(v.anomalies.some(a => a.includes('week 2026-11-01: indicative cap flag')
    && a.includes('outside a plan-change week')), JSON.stringify(v));
});

runTest('% drop during a plan-change week: no "probable reset"; outside change: flagged', () => {
  const pr = [reading('08', 40), reading('09', 60), reading('10', 30), reading('11', 28)];
  assert.ok(!hasResetSignal(checkData(fakeData(pr), { forfaits: PLANS }, { now: NOW })));
  assert.ok(hasResetSignal(checkData(fakeData(pr), { forfaits: [] }, { now: NOW })));
});

test('without "forfaits" table (legacy export): same checks as with an empty table', () => {
  const empty = load(); empty.tables.forfaits = [];
  const x = load(); delete x.tables.forfaits;
  assert.deepEqual(verify(x), verify(empty));
});

runTest('labels "Pro" then "pro" (same plan, no change): single median', () => {
  // Pro group = $100, $100; recent "pro" slope ($300) must be compared against that group and flagged
  const v = checkData(fakeData([]),
    { forfaits: [{ date: '2026-10-18', semaine: '2026-10-18', forfait: 'Pro', changement: false },
      { date: '2026-10-25', semaine: '2026-10-25', forfait: 'pro', changement: false }],
      semaines: [], plafondsHebdo: [],
      pentes: [slope('2026-10-20T10:00', 100), slope('2026-10-21T10:00', 100), slope('2026-11-02T10:00', 300)] },
    { now: NOW });
  assert.ok(v.toVerify.some(a => a.includes('$300') && a.includes('for plan "pro"')), JSON.stringify(v));
});

// ---- Undeclared Fable reset detection on "fable" and "5h" (#6) ----
const typedReading = (type, hour, pct, window) => ({
  type, releve: `2026-11-02T${hour}:00:00.000Z`, pct, debutFenetre: window, debutSegment: window,
});

runTest('confirmed drop on Fable weekly (#6): flagged, silenced by "fable" reset, never by "hebdo"', () => {
  const proj = [
    typedReading('fable', '08', 40, WINDOW),
    typedReading('fable', '09', 60, WINDOW),
    typedReading('fable', '10', 20, WINDOW),
    typedReading('fable', '11', 25, WINDOW),
  ];
  const noReset = checkData(fakeData(proj), {}, { now: NOW });
  assert.ok(
    noReset.toVerify.some(a => a.includes('probable reset (Fable) between 11-02 09:00 and 11-02 10:00 UTC')),
    JSON.stringify(noReset),
  );
  // A "hebdo" reset does not silence the Fable alert
  const withWeekly = {
    semaines: {},
    precis: [{ quand: '2026-11-02T09:30:00.000Z', type: 'hebdo', note: '', semaine: '2026-10-25' }],
  };
  assert.ok(hasResetSignal(checkData(fakeData(proj, withWeekly), {}, { now: NOW })));
  // A "fable" reset in ]a, c] silences the Fable alert
  const withFable = {
    semaines: {},
    precis: [{ quand: '2026-11-02T09:30:00.000Z', type: 'fable', note: '', semaine: '2026-10-25' }],
  };
  assert.ok(!hasResetSignal(checkData(fakeData(proj, withFable), {}, { now: NOW })));
});

runTest('confirmed drop: an "all" reset (#134) silences both weekly and Fable alerts', () => {
  const declared = {
    semaines: {},
    precis: [{ quand: '2026-11-02T09:30:00.000Z', type: 'all', note: '', semaine: '2026-10-25' }],
  };
  for (const type of ['hebdo', 'fable']) {
    const proj = [['08', 40], ['09', 60], ['10', 20], ['11', 25]].map(([h, pct]) => typedReading(type, h, pct, WINDOW));
    const probable = r => r.toVerify.some(a => a.startsWith('probable reset'));
    assert.ok(probable(checkData(fakeData(proj), {}, { now: NOW })), type);
    assert.ok(!probable(checkData(fakeData(proj, declared), {}, { now: NOW })), type);
  }
});

runTest('undeclared Fable reset on window opened late UTC evening: Paris day displayed (#6)', () => {
  // 2026-11-15T23:30Z = Monday 2026-11-16 00:30 in Paris (CET, UTC+1), matching plafondsFable.semaine
  const lateWin = '2026-11-15T23:30:00.000Z';
  const pt = (hour, pct) => ({
    type: 'fable', releve: `2026-11-17T${hour}:00:00.000Z`, pct, debutFenetre: lateWin, debutSegment: lateWin,
  });
  const proj = [pt('08', 40), pt('09', 60), pt('10', 20), pt('11', 25)];
  const res = checkData(fakeData(proj), {}, { now: Date.parse('2026-11-18T00:00:00Z') });
  assert.ok(res.toVerify.some(a => a.includes('(window of 2026-11-16)')), JSON.stringify(res));
  // Plan-change week covering Fable window: drop skipped just like for "hebdo"
  const fableChange = [
    { date: '2026-11-08', semaine: '2026-11-08', forfait: 'Pro', changement: false },
    { date: '2026-11-15', semaine: '2026-11-15', forfait: 'Max 5x', changement: true },
  ];
  const endMs = Date.parse('2026-11-18T00:00:00Z');
  assert.ok(!hasResetSignal(checkData(fakeData(proj), { forfaits: fableChange }, { now: endMs })));
});

runTest('interleaved sources in a 5h window (#6): no false undeclared reset alert', () => {
  // Two slightly offset sources (54 -> 50 -> 55 -> 51 -> 52 in 4 minutes) must trigger no TO VERIFY
  const win5h = '2026-11-02T07:00:00.000Z';
  const min5h = (min, pct) => ({
    type: '5h', releve: `2026-11-02T09:0${min}:00.000Z`, pct, debutFenetre: win5h, debutSegment: win5h,
  });
  const proj = [min5h(0, 54), min5h(1, 50), min5h(2, 55), min5h(3, 51), min5h(4, 52)];
  const res = checkData(fakeData(proj), {}, { now: NOW });
  assert.deepEqual(res.toVerify, []);
});

runTest('confirmed drop on weekly: a "fable" reset does not hide a missing "hebdo" reset', () => {
  const proj = [reading('08', 40), reading('09', 60), reading('10', 30), reading('11', 28)];
  const withFable = {
    semaines: {},
    precis: [{ quand: '2026-11-02T09:30:00.000Z', type: 'fable', note: '', semaine: '2026-10-25' }],
  };
  assert.ok(hasResetSignal(checkData(fakeData(proj, withFable), {}, { now: NOW })));
});

runTest('plafondsFable (#6): checks state, chosen segment and overshoot', () => {
  const d = fakeData([]);
  d.segmentsFable = [
    {
      debutFenetre: '2026-11-01T10:00:00.000Z',
      debut: '2026-11-01T10:00:00.000Z', fin: '2026-11-03T12:00:00.000Z', cout: 10, sortie: 0,
    },
    {
      debutFenetre: '2026-11-01T10:00:00.000Z',
      debut: '2026-11-03T12:00:00.000Z', fin: '2026-11-08T10:00:00.000Z', cout: 25, sortie: 0,
    },
  ];
  const ok = checkData(d, {
    plafondsFable: [{
      semaine: '2026-11-01', debutFenetre: '2026-11-01T10:00', etat: 'projete', pct: 50,
      enCours: true, projete100: true, coupeePremier: '2026-11-03T12:00', coupeeDepuis: '2026-11-03T12:00',
      plafond: 50, sortie: 100000, consomme: 35, consommeSortie: 70000,
    }],
  }, { now: NOW });
  assert.deepEqual(ok.anomalies, []);

  const exceeded = checkData(d, {
    plafondsFable: [{
      semaine: '2026-11-01', debutFenetre: '2026-11-01T10:00', etat: 'projete', pct: 50,
      enCours: true, projete100: true, coupeePremier: '2026-11-03T12:00', coupeeDepuis: '2026-11-03T12:00',
      plafond: 20, sortie: 100000, consomme: 35, consommeSortie: 70000,
    }],
  }, { now: NOW });
  assert.ok(exceeded.anomalies.some(a => a.includes('Fable window 2026-11-01: spent $25 > cap $20')));
});

runTest('parts of a split Fable window: same checks as for a split week', () => {
  const part = fields => ({
    etat: 'pasAtteint', pct: null, plafond: null, consomme: 50, consommeSortie: 500, enCours: false, ...fields,
  });
  const readAnomalies = (parties, fields = {}) => {
    const d = fakeData([]);
    d.segmentsFable = [
      { debutFenetre: '2026-11-01T10:00:00.000Z', debut: '2026-11-03T12:00:00.000Z', cout: 50, sortie: 500 },
    ];
    return checkData(d, { plafondsFable: [{
      semaine: '2026-11-01', debutFenetre: '2026-11-01T10:00', etat: 'pasAtteint', pct: null, plafond: null,
      coupeePremier: '2026-11-03T12:00', coupeeDepuis: '2026-11-03T12:00', consomme: 100, consommeSortie: 1000,
      ...(parties && { parties }), ...fields,
    }] }, { now: NOW }).anomalies.filter(a => /part/i.test(a));
  };
  assert.deepEqual(readAnomalies([part(), part({ consomme: 50.01 })]), []);
  assert.deepEqual(readAnomalies(null), [], 'export from before parts');
  assert.deepEqual(readAnomalies([], { coupeePremier: null, coupeeDepuis: null }), [], 'unsplit window');
  for (const [parties, expected] of [
    [[part(), part({ consomme: 51 })], /^Fable window 2026-11-01: sum of parts \$101 != spent \$100/],
    [[part(), part({ consommeSortie: 501 })], /^Fable window 2026-11-01: sum of parts 1001 output tokens/],
    [[part(), part({ etat: 'invented' })], /^Fable window 2026-11-01, part 2: unknown state "invented"/],
    [[part(), part({ etat: 'projete', plafond: 40 })],
      /^Fable window 2026-11-01, part 2: spent \$50 > cap/],
    [[], /^Fable window 2026-11-01: coupeeDepuis = .*, 0 part/],
  ]) {
    const anomalies = readAnomalies(parties);
    assert.equal(anomalies.length, 1, anomalies.join(' | '));
    assert.match(anomalies[0], expected);
  }
});

// ---- Minimal fixed fixture (deterministic, runs even without donnees.json) ----
const FIXED_NOW = Date.parse('2026-11-05T12:00:00Z');
const { weekStart: fixedWeekStart } = createCycle(DEFAULT_CYCLE);

function fixedFixture() {
  const d = {
    total: { cout: 10, appels: 2, entree: 100, ecritureCache: 0, lectureCache: 800, sortie: 100 },
    tarifs: { 'Opus 5.5': [4, 20, 0.2] },
    parModele: { 'Opus 5.5': { appels: 2, cout: 10 } },
    projections: [{
      type: 'hebdo', releve: '2026-11-05T10:00:00.000Z', pct: 20,
      debutFenetre: '2026-11-01T10:00:00.000Z', debutSegment: '2026-11-01T10:00:00.000Z',
    }],
    resetsDeclares: { semaines: {}, precis: [] },
  };
  const tables = {
    semaines: [{ debut: '2026-11-01', cout: 10, appels: 2, jetons: 1000, opus55: 10, jopus55: 1000 }],
    mois: [{ mois: '2026-11', cout: 10, appels: 2, jetons: 1000, opus55: 10, jopus55: 1000 }],
    jours: [{ jour: '2026-11-05', cout: 10, appels: 2, jetons: 1000 }],
    projets: [{ jour: '2026-11-05', projet: 'app', cout: 10, appels: 2, jetons: 1000 }],
    modeles: [{ jour: '2026-11-05', modele: 'Opus 5.5', cout: 10, appels: 2, jetons: 1000 }],
    sessions: [{ session: 's1', projet: 'app', jour: '2026-11-05', cout: 10, appels: 2, jetons: 1000 }],
    types: [{ jour: '2026-11-05', type: 'output', cout: 10, jetons: 1000 }],
    contexte: [{ jour: '2026-11-05', tranche: '0-20k', appels: 2 }],
    plafondsHebdo: [weeklyRow('2026-11-01', 'enCours', null, 10)],
    pentes: [
      slope('2026-11-02T10:00', 200),
      slope('2026-11-03T10:00', 210),
      slope('2026-11-04T10:00', 190),
    ],
    forfaits: [],
  };
  return { d, tables };
}

const verifyFixed = ({ d, tables }, opts = {}) => checkData(
  d, tables, { now: FIXED_NOW, groups: ['opus55'], weekStart: fixedWeekStart, ...opts },
);

runTest('minimal fixed fixture: no anomalies or warnings', () => {
  assert.deepEqual(verifyFixed(fixedFixture()), { anomalies: [], toVerify: [] });
});

runTest('totals tolerance (fixed fixture): $1 drift over 200 rows flagged as anomaly', () => {
  assert.equal(tolerance(0), 0.02);
  const x = fixedFixture();
  x.tables.projets = Array.from({ length: 200 }, (_, i) => ({
    jour: '2026-11-05', projet: `p${i}`, cout: 0.05, appels: i === 0 ? 2 : 0, jetons: i === 0 ? 1000 : 0,
  }));
  assert.deepEqual(verifyFixed(x).anomalies, []);

  // Boundaries of tolerance(200) = $0.095: just below ($0.09) -> OK; just above ($0.10) -> anomaly
  const limit = tolerance(200);
  const belowTol = fixedFixture();
  belowTol.tables.projets = x.tables.projets.map((r, i) => (i === 0 ? { ...r, cout: 0.05 + limit - 0.005 } : r));
  assert.deepEqual(verifyFixed(belowTol).anomalies, []);

  const aboveTol = fixedFixture();
  aboveTol.tables.projets = x.tables.projets.map((r, i) => (i === 0 ? { ...r, cout: 0.05 + limit + 0.005 } : r));
  assert.ok(verifyFixed(aboveTol).anomalies.some(a => a.includes('sum of cout in "projets"')));

  // $1 drift across 200 rows: must be flagged (the legacy 0.005*n tolerance missed it)
  x.tables.projets[0].cout += 1;
  const res = verifyFixed(x);
  assert.ok(res.anomalies.some(a => a.includes('sum of cout in "projets"')), JSON.stringify(res));
});

runTest('group tolerance on semaines and mois (fixed fixture)', () => {
  const groups = ['g1', 'g2', 'g3', 'g4'];
  const ok = fixedFixture();
  ok.d.total.cout = 0.02;
  ok.tables.semaines = [{ debut: '2026-11-01', cout: 0.02, appels: 2, jetons: 1000,
    g1: 0.01, g2: 0.01, g3: 0.01, g4: 0.01, jg1: 1000, jg2: 0, jg3: 0, jg4: 0 }];
  ok.tables.mois = [{ mois: '2026-11', cout: 0.02, appels: 2, jetons: 1000,
    g1: 0.01, g2: 0.01, g3: 0.01, g4: 0.01, jg1: 1000, jg2: 0, jg3: 0, jg4: 0 }];
  ok.tables.plafondsHebdo[0].consomme = 0.02;
  for (const name of ['jours', 'projets', 'modeles', 'sessions', 'types']) ok.tables[name][0].cout = 0.02;
  assert.deepEqual(verifyFixed(ok, { groups }).anomalies, []);

  ok.tables.semaines[0].g1 += 0.2;
  ok.tables.mois[0].g1 += 0.2;
  const ko = verifyFixed(ok, { groups });
  assert.ok(ko.anomalies.some(a => a.includes('week 2026-11-01: groups')), JSON.stringify(ko));
  assert.ok(ko.anomalies.some(a => a.includes('month 2026-11: groups')), JSON.stringify(ko));
});

runTest('slope with invalid date (fixed fixture): anomaly without RangeError', () => {
  for (const invalid of ['not-a-date', '2026-99-99T10:00', null]) {
    const x = fixedFixture();
    x.tables.pentes[0].debut = invalid;
    let res;
    assert.doesNotThrow(() => { res = verifyFixed(x); });
    assert.ok(res.anomalies.some(a => a.includes('pentes[0]') && a.includes('date')), JSON.stringify(res));
  }
});

runTest('running max of readings (fixed fixture): earlier peak and long series in O(N)', () => {
  // 69 -> 67 only drops by 2 pts from previous, yet stays 3 pts below earlier peak 70
  const proj = [reading('08', 20), reading('09', 70), reading('10', 68), reading('11', 69),
    reading('12', 67), reading('13', 66)];
  const v = checkData(fakeData(proj), {}, { now: NOW });
  assert.ok(v.toVerify.some(a => a.includes('11-02 11:00') && a.includes('11-02 12:00')), JSON.stringify(v));

  // A declared reset after the 09:00 peak resets the running max: the next drop starts from 69
  const decl = { semaines: {},
    precis: [{ quand: '2026-11-02T09:30:00.000Z', type: 'hebdo', note: '', semaine: '2026-10-25' }] };
  assert.ok(!hasResetSignal(checkData(fakeData(proj, decl), {}, { now: NOW })));
  const projMore = [...proj, reading('14', 65), reading('15', 64)];
  const afterReset = checkData(fakeData(projMore, decl), {}, { now: NOW });
  assert.ok(afterReset.toVerify.some(a => a.includes('11-02 12:00') && a.includes('11-02 13:00')),
    JSON.stringify(afterReset));

  // Long series: no stack overflow and detection preserved
  const baseMs = Date.parse('2026-11-02T00:00:00.000Z');
  const long = Array.from({ length: 5000 }, (_, i) => ({
    type: 'hebdo',
    releve: new Date(baseMs + i * MINUTE_MS).toISOString(),
    pct: i < 4997 ? (i / 4996) * 80 : 70,
    debutFenetre: WINDOW,
    debutSegment: WINDOW,
  }));
  assert.ok(hasResetSignal(checkData(fakeData(long), {}, { now: NOW })));
});

runTest('running max of readings (fixed fixture): invalid dates/pct and boundary resets', () => {
  // An unreadable reading at 99% or a NaN pct must neither poison max nor disable detection
  const invalid = { type: 'hebdo', releve: '', pct: 99, debutFenetre: WINDOW, debutSegment: WINDOW };
  const noDrop = [invalid, reading('08', 20), reading('09', 25), reading('10', 30)];
  assert.ok(!hasResetSignal(checkData(fakeData(noDrop), {}, { now: NOW })));

  const withNaN = [reading('08', 40), reading('09', 60), reading('10', NaN), reading('11', 30), reading('12', 28)];
  assert.ok(hasResetSignal(checkData(fakeData(withNaN), {}, { now: NOW })));

  // Reset exactly at tb (10:00) and reset before the first reading (07:30): max reset without false signal
  const exactReset = { semaines: {},
    precis: [{ quand: '2026-11-02T10:00:00.000Z', type: 'hebdo', note: '', semaine: '2026-10-25' }] };
  const exactSeq = [reading('08', 40), reading('09', 60), reading('10', 10), reading('11', 12), reading('12', 14)];
  assert.ok(!hasResetSignal(checkData(fakeData(exactSeq, exactReset), {}, { now: NOW })));

  const priorReset = { semaines: {},
    precis: [{ quand: '2026-11-02T07:30:00.000Z', type: 'hebdo', note: '', semaine: '2026-10-25' }] };
  const dropAfter = [reading('08', 60), reading('09', 30), reading('10', 28)];
  assert.ok(hasResetSignal(checkData(fakeData(dropAfter, priorReset), {}, { now: NOW })));
});

runTest('key deterministic checks (fixed fixture): invalid total, negative, bad slope, silent sonar', () => {
  const noTotal = fixedFixture();
  noTotal.d.total.cout = NaN;
  assert.match(verifyFixed(noTotal).anomalies[0], /total\.cout/);

  const negative = fixedFixture();
  negative.tables.jours[0].cout = -1;
  assert.ok(verifyFixed(negative).anomalies.some(a => a.includes('jours[0].cout = -1 (negative)')));

  const badSlope = fixedFixture();
  badSlope.tables.pentes[0].ecart = 5;
  assert.ok(verifyFixed(badSlope).anomalies.some(a => a.startsWith('pentes[0]')));

  const silent = fixedFixture();
  const late = FIXED_NOW + 30 * HOUR_MS;
  silent.tables.jours[0].jour = parisDay(late);
  assert.ok(verifyFixed(silent, { now: late }).toVerify.some(a => a.includes('sonar silent')));
});

runTest('sort by instant (fixed fixture): +01:00 / +02:00 and Z readings in true chronological order', () => {
  // True ascending order (no reset): 08:00Z (20%) -> 11:00+02:00 = 09:00Z (40%) -> 10:00+01:00 = 09:00Z (40%)
  // -> 10:30Z (60%). Under string sort, 11:00+02:00 sorted after 10:30Z and triggered a false "probable reset".
  const ascending = [
    { type: 'hebdo', releve: '2026-11-02T10:30:00.000Z', pct: 60, debutFenetre: WINDOW, debutSegment: WINDOW },
    { type: 'hebdo', releve: '2026-11-02T11:00:00+02:00', pct: 40, debutFenetre: WINDOW, debutSegment: WINDOW },
    { type: 'hebdo', releve: '2026-11-02T10:00:00+01:00', pct: 40, debutFenetre: WINDOW, debutSegment: WINDOW },
    { type: 'hebdo', releve: '2026-11-02T08:00:00.000Z', pct: 20, debutFenetre: WINDOW, debutSegment: WINDOW },
  ];
  assert.ok(!hasResetSignal(checkData(fakeData(ascending), {}, { now: NOW })));

  // Drop with +01:00 timestamps: alert normalizes displayed time to UTC (10:00, not 11:00)
  const offsetDrop = [
    { type: 'hebdo', releve: '2026-11-02T10:00:00+01:00', pct: 60, debutFenetre: WINDOW, debutSegment: WINDOW },
    { type: 'hebdo', releve: '2026-11-02T11:00:00+01:00', pct: 20, debutFenetre: WINDOW, debutSegment: WINDOW },
    { type: 'hebdo', releve: '2026-11-02T12:00:00+01:00', pct: 22, debutFenetre: WINDOW, debutSegment: WINDOW },
  ];
  const res = checkData(fakeData(offsetDrop), {}, { now: NOW });
  assert.ok(res.toVerify.some(a => a.includes('11-02 09:00') && a.includes('11-02 10:00')), JSON.stringify(res));
});

runTest('biased rounding over 191 projects (1.0049 -> 1.00): no false anomaly, real drift caught, fallback', () => {
  const nProj = 191;
  const rawCost = nProj * 1.0049;
  const roundedTotal = Math.round(rawCost * 100) / 100;
  const baseProjects = () => {
    const x = fixedFixture();
    x.d.total.cout = rawCost;
    x.d.parModele['Opus 5.5'].cout = rawCost;
    x.d.jourProjet = {
      '2026-11-05': Object.fromEntries(Array.from({ length: nProj }, (_, i) => [`p${i}`, { cout: 1.0049 }])),
    };
    x.tables.projets = Array.from({ length: nProj }, (_, i) => ({
      jour: '2026-11-05', projet: `p${i}`, cout: 1, appels: i === 0 ? 2 : 0, jetons: i === 0 ? 1000 : 0,
    }));
    for (const name of ['semaines', 'mois', 'jours', 'modeles', 'sessions', 'types']) {
      x.tables[name][0].cout = roundedTotal;
    }
    x.tables.semaines[0].opus55 = roundedTotal;
    x.tables.mois[0].opus55 = roundedTotal;
    x.tables.plafondsHebdo[0].consomme = roundedTotal;
    return x;
  };

  // Cumulative delta $0.9359 > tolerance(191): exact thanks to d.jourProjet, even if d.total.cout is pre-rounded
  assert.deepEqual(verifyFixed(baseProjects()).anomalies, []);
  const withRoundedTotal = baseProjects();
  withRoundedTotal.d.total.cout = roundedTotal;
  assert.deepEqual(verifyFixed(withRoundedTotal).anomalies, []);

  // Any real mutation on a row (+$0.02 or +$0.98) is caught immediately
  for (const delta of [0.02, 0.98]) {
    const altered = baseProjects();
    altered.tables.projets[0].cout += delta;
    const res = verifyFixed(altered);
    assert.ok(res.anomalies.some(a => a.includes('sum of cout in "projets"')), `${delta}: ${JSON.stringify(res)}`);
  }

  // Fallback to tolerance(rows.length) when raw source is missing or non-numeric: $0.9359 > tolerance(191)
  const noSource = baseProjects();
  delete noSource.d.jourProjet;
  assert.ok(verifyFixed(noSource).anomalies.some(a => a.includes('sum of cout in "projets"')));

  const nonNumSource = baseProjects();
  nonNumSource.d.jourProjet['2026-11-05'].p0.cout = undefined;
  assert.ok(verifyFixed(nonNumSource).anomalies.some(a => a.includes('sum of cout in "projets"')));
});

runTest('biased rounding on other tables (jours, semaines, mois, modeles, sessions, types) and fallback', () => {
  // 200 days at $0.004 (2 days/month over 100 months): raw delta $0.80 > tolerance(200)
  // jours -> 200 x 0.00 = $0; mois -> 100 x 0.01 = $1.00 (monthly sum before rounding)
  const count = 200;
  const raw = count * 0.004;
  const build = () => {
    const x = fixedFixture();
    x.d.total.cout = raw;
    x.d.parModele['Opus 5.5'].cout = raw;
    const parJour = {};
    const parSemaine = {};
    const jourModeleTotal = {};
    const rawSessions = [];
    const jours = [];
    const semaines = [];
    const modeles = [];
    const sessions = [];
    const types = [];
    const mois = [];
    const sun0 = Date.parse('2000-01-02T10:00:00Z');
    for (let i = 0; i < count; i++) {
      const year = 2000 + Math.floor(i / 24);
      const m = String(Math.floor((i % 24) / 2) + 1).padStart(2, '0');
      const day = `${year}-${m}-${i % 2 === 0 ? '01' : '02'}`;
      const wk = new Date(sun0 + i * 7 * 24 * HOUR_MS).toISOString().slice(0, 10);
      parJour[day] = { cout: 0.004, coutLecture: 0.004, coutEcriture: 0, coutSortie: 0, coutEntree: 0 };
      parSemaine[wk] = { cout: 0.004 };
      jourModeleTotal[day] = { 'Opus 5.5': { cout: 0.004 } };
      rawSessions.push({ cout: 0.004 });
      const app = i === 0 ? 2 : 0;
      const tok = i === 0 ? 1000 : 0;
      jours.push({ jour: day, cout: 0, appels: app, jetons: tok });
      semaines.push({ debut: wk, cout: 0, appels: app, jetons: tok, opus55: 0, jopus55: tok });
      modeles.push({ jour: day, modele: 'Opus 5.5', cout: 0, appels: app, jetons: tok });
      sessions.push({ session: `s${i}`, projet: 'app', jour: day, cout: 0, appels: app, jetons: tok });
      types.push({ jour: day, type: 'cacheRead', cout: 0, jetons: tok });
      if (i % 2 === 1) {
        const appM = i === 1 ? 2 : 0;
        const tokM = i === 1 ? 1000 : 0;
        mois.push({ mois: `${year}-${m}`, cout: 0.01, appels: appM, jetons: tokM, opus55: 0.01, jopus55: tokM });
      }
    }
    Object.assign(x.d, { parJour, parSemaine, jourModeleTotal, sessions: rawSessions });
    Object.assign(x.tables, { jours, semaines, mois, modeles, sessions, types });
    x.tables.projets[0].cout = Math.round(raw * 100) / 100;
    x.tables.plafondsHebdo = semaines.map(s => weeklyRow(s.debut, 'enCours'));
    return x;
  };

  const now = Date.parse('2000-01-02T12:00:00Z') + (count - 1) * 7 * 24 * HOUR_MS;
  assert.deepEqual(verifyFixed(build(), { now }).anomalies, []);

  // +$0.02 mutation on each of the 6 tables -> targeted anomaly
  for (const name of ['jours', 'semaines', 'mois', 'modeles', 'sessions', 'types']) {
    const x = build();
    x.tables[name][0].cout += 0.02;
    const res = verifyFixed(x, { now });
    assert.ok(res.anomalies.some(a => a.includes(`sum of cout in "${name}"`)), `${name}: ${JSON.stringify(res)}`);
  }

  // Fallback to tolerance(n) without raw sources: all 6 tables exceed tolerance(n)
  const noRaw = build();
  delete noRaw.d.parJour;
  delete noRaw.d.parSemaine;
  delete noRaw.d.jourModeleTotal;
  delete noRaw.d.sessions;
  const fallbackRes = verifyFixed(noRaw, { now });
  for (const name of ['jours', 'semaines', 'mois', 'modeles', 'sessions', 'types']) {
    assert.ok(fallbackRes.anomalies.some(a => a.includes(`sum of cout in "${name}"`)), name);
  }
});
