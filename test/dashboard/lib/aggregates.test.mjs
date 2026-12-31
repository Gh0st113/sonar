// Tests for computing donnees.json (aggregates.mjs) on small hand-written replies: costs, days and weeks,
// sessions, observed caps, projections and reset segments.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregate, indexByTime, sliceBetween, sumBetween } from '../../../plugin/dashboard/lib/aggregates.mjs';
import { analyzeFable } from '../../../plugin/dashboard/lib/weekly.mjs';
import { makeProjectName, CLAUDE_DESKTOP_SCRATCH_NAME } from '../../../plugin/dashboard/lib/settings.mjs';
import { DEFAULT_CYCLE } from '../../../plugin/dashboard/lib/week.mjs';

const PRICES = {
  prices: { 'Opus 5.5': [4, 20, 0.20], 'Haiku 5.5': [0.10, 0.50, 0.01], 'Fable 5.2': [8, 40, 0.20] },
  tiers: { 'Haiku 5.5': { seuil: 100000, tarif: [0.50, 2.50, 0.05] } },
};
// Opus 5.5: 50,000 output tokens x $20/M = $1; Fable 5.2: 25,000 x $40/M = $1
const ONE_DOLLAR = { sortie: 50000 };
const ONE_DOLLAR_FABLE = { modele: 'Fable 5.2', sortie: 25000 };
const makeCall = (ts, fields = {}) => ({
  ts, projet: 'p1', session: 'session-1', sousAgent: false, modele: 'Opus 5.5',
  entree: 0, ecritureCache: 0, ecriture1h: 0, ecriture5m: 0, lectureCache: 0, sortie: 0, reflexion: 0, ...fields,
});
const compute = (calls, extra = {}) => aggregate({
  calls, limits: [], compactions: [], readings: [], ...PRICES, cycle: DEFAULT_CYCLE, resets: {}, exactResets: [],
  ...extra,
});
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('cost: price x tokens, cache write at 1.25x (5m) or 2x (1h) input price', () => {
  const { total } = compute([makeCall('2026-11-16T12:00:00Z', {
    entree: 1e6, ecritureCache: 2e6, ecriture5m: 1e6, ecriture1h: 1e6, lectureCache: 1e6, sortie: 1e6,
  })]);
  assert.equal(total.coutEntree, 4);
  assert.equal(total.coutEcriture, 13);
  assert.equal(total.coutLecture, 0.2);
  assert.equal(total.coutSortie, 20);
  near(total.cout, 37.2);
});

test('tier: above threshold, whole request at high tier; unpriced model counted as $0 and reported', () => {
  const haiku = { modele: 'Haiku 5.5', entree: 60000, sortie: 1000 };
  const r = compute([
    makeCall('2026-11-16T12:00:00Z', { ...haiku, session: 'high', lectureCache: 50000 }),
    makeCall('2026-11-16T12:01:00Z', { ...haiku, session: 'exact', lectureCache: 40000 }),
    makeCall('2026-11-16T12:02:00Z', { session: 'thing', modele: 'Thing 9', entree: 1e6 }),
  ]);
  const session = id => r.sessions.find(s => s.id === id);
  near(session('high').cout, 0.03 + 0.0025 + 0.0025); // 110,000 > 100,000: high tier everywhere
  near(session('exact').cout, 0.006 + 0.0004 + 0.0005); // exactly 100,000: not above threshold
  assert.equal(session('thing').cout, 0);
  assert.deepEqual(r.sansTarif, ['Thing 9']);
});

test('folders: unpriced replies counted per day and folder, including subagents', () => {
  const future = { modele: 'Future 9', sortie: 10 };
  const { jourProjet } = compute([
    makeCall('2026-11-16T12:00:00Z', ONE_DOLLAR), makeCall('2026-11-16T12:01:00Z', future),
    makeCall('2026-11-16T12:02:00Z', { ...future, sousAgent: true }), makeCall('2026-11-17T12:00:00Z', ONE_DOLLAR),
    makeCall('2026-11-17T12:01:00Z', { ...future, projet: 'p2' }),
  ]);
  const read = (day, project) => [jourProjet[day][project].appels, jourProjet[day][project].appelsSansTarif];
  assert.deepEqual(
    [read('2026-11-16', 'p1'), read('2026-11-17', 'p1'), read('2026-11-17', 'p2')], [[3, 2], [1, 0], [1, 1]],
  );
});

test('plan week in UTC, calendar day in Paris', () => {
  const r = compute([
    makeCall('2026-11-15T09:59:00Z', ONE_DOLLAR), // Sunday before 10:00 UTC: previous week
    makeCall('2026-11-15T10:00:00Z', ONE_DOLLAR),
    makeCall('2026-11-15T23:30:00Z', ONE_DOLLAR), // 00:30 Monday in Paris
  ]);
  assert.deepEqual(Object.keys(r.parSemaine).sort(), ['2026-11-08', '2026-11-15']);
  assert.equal(r.parSemaine['2026-11-15'].cout, 2);
  assert.equal(r.parSemaine['2026-11-15'].modeles['Opus 5.5'], 2);
  assert.equal(r.parSemaine['2026-11-15'].jetonsModeles['Opus 5.5'], 100000);
  assert.deepEqual(Object.keys(r.parJour).sort(), ['2026-11-15', '2026-11-16']);
  assert.equal(r.parJour['2026-11-15'].appels, 2);
  assert.equal(r.jourProjet['2026-11-16'].p1.cout, 1);
  assert.equal(r.jourModeleTotal['2026-11-16']['Opus 5.5'].appels, 1);
  assert.equal(r.sessions[0].jour, '2026-11-15');
  assert.equal(r.sessions[0].jourFin, '2026-11-16');
});

test('session: max context excluding subagents, subagent tokens separate, replies per model', () => {
  const s = 'main-sess-xyz', day = '2026-11-16T';
  const r = compute([
    makeCall(day + '10:00:00Z', { session: s, entree: 1000, lectureCache: 39000, sortie: 100 }), // 40k
    makeCall(day + '10:01:00Z', { session: s, sousAgent: true, lectureCache: 300000 }), // 300k, subagent
    makeCall(day + '10:02:00Z', { session: s, modele: 'Haiku 5.5', entree: 120000 }), // 120k
  ]);
  assert.equal(r.sessions.length, 1);
  const session = r.sessions[0];
  assert.equal(session.id, 'main-ses');
  assert.equal(session.ctxMax, 120000);
  assert.equal(session.sousAgents, 300000);
  assert.deepEqual(session.modeles, { 'Opus 5.5': 2, 'Haiku 5.5': 1 });
  assert.deepEqual(r.jourTailles['2026-11-16'], [1, 0, 1, 0, 1]);
});

test('observed weekly cap: cost from window opening to banner; repeated banner counted once', () => {
  const r = compute([
    makeCall('2026-11-15T09:59:00Z', ONE_DOLLAR), // previous window
    makeCall('2026-11-16T12:00:00Z', ONE_DOLLAR),
    makeCall('2026-11-18T11:00:00Z', { sortie: 100000 }), // $2
    makeCall('2026-11-18T12:30:00Z', ONE_DOLLAR), // after banner
  ], {
    limits: [
      { ts: '2026-11-18T12:00:00Z', type: 'hebdo', h: 0, min: 0 },
      { ts: '2026-11-18T13:00:00Z', type: 'hebdo', h: 0, min: 0 },
    ],
  });
  assert.deepEqual(r.plafonds, [{
    type: 'hebdo', atteinte: '2026-11-18T12:00:00Z', debutFenetre: '2026-11-15T10:00:00.000Z',
    debutSegment: '2026-11-15T10:00:00.000Z', reset: '2026-11-22T10:00:00.000Z',
    cout: 3, appels: 2, jetonsSortie: 150000,
  }]);
});

test('5h cap: reset announced in Paris time, preceding 5h window', () => {
  const r = compute([makeCall('2026-11-16T05:00:00Z', ONE_DOLLAR), makeCall('2026-11-16T07:00:00Z', ONE_DOLLAR)], {
    limits: [{ ts: '2026-11-16T08:00:00Z', type: '5h', h: 11, min: 30 }], // 11:30 Paris = 10:30 UTC in November
  });
  assert.equal(r.plafonds.length, 1);
  assert.equal(r.plafonds[0].reset, '2026-11-16T10:30:00.000Z');
  assert.equal(r.plafonds[0].debutFenetre, '2026-11-16T05:30:00.000Z');
  assert.equal(r.plafonds[0].cout, 1);
});

test('reading: cost since segment start / %; exact reset splits window; % below 10 skipped', () => {
  const reset = {
    when: Date.parse('2026-11-17T12:00:00Z'), type: 'hebdo', note: 'Tuesday reset', week: '2026-11-15',
  };
  const ends = { hebdoReset: '2026-11-22T10:00:00Z', cinqHReset: '2026-11-18T02:00:00Z' };
  const r = compute([
    makeCall('2026-11-16T12:00:00Z', ONE_DOLLAR), // 1st segment
    makeCall('2026-11-17T13:00:00Z', ONE_DOLLAR), // 2nd segment
    makeCall('2026-11-17T20:00:00Z', { sortie: 100000 }), // 2nd segment, $2
  ], {
    exactResets: [reset],
    readings: [
      { ts: '2026-11-18T00:00:00Z', hebdo: 20, cinqH: 5, ...ends },
      { ts: '2026-11-18T01:00:00Z', hebdo: 9, cinqH: 9, ...ends },
    ],
  });
  assert.deepEqual(r.projections, [{
    type: 'hebdo', releve: '2026-11-18T00:00:00Z', pct: 20, debutFenetre: '2026-11-15T10:00:00.000Z',
    debutSegment: '2026-11-17T12:00:00.000Z', coutAuReleve: 3, plafondProjete: 15, sortieProjetee: 750000,
  }]);
  // 9%: too low to project a cap, but still the latest official % anchoring the gauge
  assert.deepEqual(r.compteurHebdo, {
    releve: '2026-11-18T01:00:00Z', pct: 9, debutSegment: '2026-11-17T12:00:00.000Z', coutAuReleve: 3,
  });
  assert.equal(compute([]).compteurHebdo, null, 'no reading');
  const W = '2026-11-15T10:00:00.000Z', R = '2026-11-17T12:00:00.000Z', end = '2026-11-22T10:00:00.000Z';
  assert.deepEqual(r.segmentsHebdo, [
    { semaine: '2026-11-15', debut: W, fin: R, cout: 1, sortie: 50000 },
    { semaine: '2026-11-15', debut: R, fin: end, cout: 3, sortie: 150000 },
  ]);
  assert.deepEqual(r.resetsDeclares.precis,
    [{ quand: '2026-11-17T12:00:00.000Z', type: 'hebdo', note: 'Tuesday reset', semaine: '2026-11-15' }]);
});

test('exact reset at exact week opening: splits nothing (no empty segment)', () => {
  const reset = when => ({ when: Date.parse(when), type: 'hebdo', note: '', week: '2026-11-15' });
  const single = compute([makeCall('2026-11-16T12:00:00Z', ONE_DOLLAR)], {
    exactResets: [reset('2026-11-15T10:00:00Z')],
    readings: [{ ts: '2026-11-17T00:00:00Z', hebdo: 20, hebdoReset: '2026-11-22T10:00:00Z' }],
  });
  assert.deepEqual(single.segmentsHebdo, []);
  assert.equal(single.projections[0].debutSegment, '2026-11-15T10:00:00.000Z');
  // With a second reset inside the week: two segments, not three
  const withAnother = compute([makeCall('2026-11-16T12:00:00Z', ONE_DOLLAR)], {
    exactResets: [reset('2026-11-15T10:00:00Z'), reset('2026-11-17T12:00:00Z')],
  });
  assert.deepEqual(withAnother.segmentsHebdo.map(s => [s.debut, s.cout]),
    [['2026-11-15T10:00:00.000Z', 1], ['2026-11-17T12:00:00.000Z', 0]]);
});

// Cache rebuilds (24/11). Previous call context = 200k read; a rebuild reads < 100k and writes >= 20k.
// 40,000 tokens written to 5m cache on Opus 5.5 = 40,000 x 1.25 x $4/M = $0.20.
const READ_CTX = { lectureCache: 200000 };
const REWRITTEN = { ecritureCache: 40000, ecriture5m: 40000, lectureCache: 15000 };
const causes = (calls, compactions = [], thread = 'principal', cache, shapes = []) => {
  const { jourReconstructions: j } = compute(calls, { compactions, cache, shapes });
  return Object.fromEntries(Object.entries(j).filter(([, l]) => l[thread]).map(([day, l]) =>
    [day, Object.fromEntries(Object.entries(l[thread]).filter(([, v]) => v.nombre).map(([c, v]) => [c, v.nombre]))]));
};

test('rebuild: compaction between two replies -> compactage, cost = write cost', () => {
  const calls = [makeCall('2026-11-16T10:00:00Z', READ_CTX), makeCall('2026-11-16T10:31:00Z', REWRITTEN)];
  const compactions = [{ ts: '2026-11-16T10:30:00Z', session: 'session-1' }];
  assert.deepEqual(causes(calls, compactions), { '2026-11-16': { total: 2, compactage: 1 } });
  const row = compute(calls, { compactions }).jourReconstructions['2026-11-16'].principal;
  assert.equal(row.compactage.jetons, 40000);
  near(row.compactage.cout, 0.2);
  near(row.total.cout, 0.2);
  // Compaction from another session: no effect (31 min gap here, 5m cache -> pause)
  assert.deepEqual(causes(calls, [{ ts: '2026-11-16T10:30:00Z', session: 'other' }]),
    { '2026-11-16': { total: 2, pause: 1 } });
});

test('rebuild: pause depends on cache TTL (5m, or 1h if the session wrote to 1h cache)', () => {
  const five = [makeCall('2026-11-16T10:00:00Z', READ_CTX), makeCall('2026-11-16T10:04:00Z', REWRITTEN)];
  assert.deepEqual(causes(five), { '2026-11-16': { total: 2, autre: 1 } });
  const ten = [makeCall('2026-11-16T10:00:00Z', READ_CTX), makeCall('2026-11-16T10:10:00Z', REWRITTEN)];
  assert.deepEqual(causes(ten), { '2026-11-16': { total: 2, pause: 1 } });
  const oneHour = { ...READ_CTX, ecritureCache: 1000, ecriture1h: 1000 };
  const before1h = [makeCall('2026-11-16T10:00:00Z', oneHour), makeCall('2026-11-16T10:50:00Z', REWRITTEN)];
  assert.deepEqual(causes(before1h), { '2026-11-16': { total: 2, autre: 1 } });
  const after1h = [makeCall('2026-11-16T10:00:00Z', oneHour), makeCall('2026-11-16T11:10:00Z', REWRITTEN)];
  assert.deepEqual(causes(after1h), { '2026-11-16': { total: 2, pause: 1 } });
});

test('rebuild: model change; advisor step (same timestamp) does not count as a change', () => {
  const changed = [
    makeCall('2026-11-16T10:00:00Z', READ_CTX),
    makeCall('2026-11-16T10:01:00Z', { ...REWRITTEN, modele: 'Haiku 5.5' }),
  ];
  assert.deepEqual(causes(changed), { '2026-11-16': { total: 2, modele: 1 } });
  const advisor = [
    makeCall('2026-11-16T10:00:00Z', READ_CTX),
    makeCall('2026-11-16T10:01:00Z', { lectureCache: 210000 }),
    makeCall('2026-11-16T10:01:00Z', { modele: 'Haiku 5.5', ecritureCache: 30000, ecriture5m: 30000 }),
  ];
  assert.deepEqual(causes(advisor), { '2026-11-16': { total: 3 } });
});

test('rebuild: too little written, too little lost, first call, or subagent', () => {
  const smallWrite = [
    makeCall('2026-11-16T10:00:00Z', READ_CTX),
    makeCall('2026-11-16T10:01:00Z', { ...REWRITTEN, ecritureCache: 10000 }),
  ];
  const kept = [
    makeCall('2026-11-16T10:00:00Z', READ_CTX),
    makeCall('2026-11-16T10:01:00Z', { ...REWRITTEN, lectureCache: 150000 }),
  ];
  const first = [makeCall('2026-11-16T10:00:00Z', REWRITTEN)];
  for (const calls of [smallWrite, kept, first]) {
    assert.ok(Object.values(causes(calls)).every(l => Object.keys(l).join() === 'total'));
  }
  const sub = [
    makeCall('2026-11-16T10:00:00Z', READ_CTX),
    makeCall('2026-11-16T10:20:00Z', { ...REWRITTEN, sousAgent: true }),
  ];
  assert.deepEqual(causes(sub), { '2026-11-16': { total: 1 } });
});

test('rebuild: request shape changed between replies -> outils; same hash or first shape -> autre', () => {
  const calls = [makeCall('2026-11-16T10:00:00Z', READ_CTX), makeCall('2026-11-16T10:01:00Z', REWRITTEN)];
  const shape = (ts, empreinte, agent) => ({ ts, session: 'session-1', agent, empreinte });
  const changed = [shape('2026-11-16T09:59:00Z', 'aaaa'), shape('2026-11-16T10:00:30Z', 'bbbb')];
  assert.deepEqual(causes(calls, [], 'principal', undefined, changed), { '2026-11-16': { total: 2, outils: 1 } });
  const same = [shape('2026-11-16T09:59:00Z', 'aaaa'), shape('2026-11-16T10:00:30Z', 'aaaa')];
  assert.deepEqual(causes(calls, [], 'principal', undefined, same), { '2026-11-16': { total: 2, autre: 1 } });
  assert.deepEqual(causes(calls, [], 'principal', undefined, [shape('2026-11-16T10:00:30Z', 'bbbb')]),
    { '2026-11-16': { total: 2, autre: 1 } });
  // Change before the previous reply, or on a subagent thread: no effect on main conversation
  const before = [shape('2026-11-16T09:58:00Z', 'aaaa'), shape('2026-11-16T09:59:00Z', 'bbbb')];
  assert.deepEqual(causes(calls, [], 'principal', undefined, before), { '2026-11-16': { total: 2, autre: 1 } });
  const elsewhere = [shape('2026-11-16T09:59:00Z', 'aaaa', 'a1'), shape('2026-11-16T10:00:30Z', 'bbbb', 'a1')];
  assert.deepEqual(causes(calls, [], 'principal', undefined, elsewhere), { '2026-11-16': { total: 2, autre: 1 } });
  // Boundaries: change at exact previous reply timestamp -> no effect; at reply timestamp -> outils
  const atT0 = [shape('2026-11-16T09:59:00Z', 'aaaa'), shape('2026-11-16T10:00:00Z', 'bbbb')];
  assert.deepEqual(causes(calls, [], 'principal', undefined, atT0), { '2026-11-16': { total: 2, autre: 1 } });
  const atT1 = [shape('2026-11-16T09:59:00Z', 'aaaa'), shape('2026-11-16T10:01:00Z', 'bbbb')];
  assert.deepEqual(causes(calls, [], 'principal', undefined, atT1), { '2026-11-16': { total: 2, outils: 1 } });
  // Inside a subagent: its own thread
  const sa = calls.map(a => ({ ...a, sousAgent: true, agent: 'a1', ecritureCache: 40000 }));
  assert.deepEqual(causes(sa, [], 'sousAgent', undefined, elsewhere), { '2026-11-16': { total: 2, outils: 1 } });
  // Pause and model change take precedence
  const late = [makeCall('2026-11-16T10:00:00Z', READ_CTX), makeCall('2026-11-16T10:20:00Z', REWRITTEN)];
  const lateChange = [shape('2026-11-16T09:59:00Z', 'aaaa'), shape('2026-11-16T10:19:00Z', 'bbbb')];
  assert.deepEqual(causes(late, [], 'principal', undefined, lateChange), { '2026-11-16': { total: 2, pause: 1 } });
});

test('rebuild: one thread per subagent, 5m cache from its writes, 10k threshold, own compactions', () => {
  const written = { ecritureCache: 15000, ecriture5m: 15000, lectureCache: 1000 };
  const sa = (ts, agent, fields) => makeCall(ts, { sousAgent: true, agent, ...fields });
  const calls = [
    sa('2026-11-16T10:00:00Z', 'a1', { lectureCache: 40000, ecritureCache: 2000, ecriture5m: 2000 }),
    sa('2026-11-16T10:01:00Z', 'a2', { lectureCache: 40000 }), // other subagent: does not break a1's thread
    sa('2026-11-16T10:10:00Z', 'a1', written),
    sa('2026-11-16T10:11:00Z', 'a1', { ...written, lectureCache: 0 }), // 15k before: 0 < 50%, 1 min -> autre
  ];
  // Main conversation compaction: no effect on subagent; its own -> compactage
  const compactions = [{ ts: '2026-11-16T10:05:00Z', session: 'session-1' }];
  assert.deepEqual(causes(calls, compactions, 'sousAgent'), { '2026-11-16': { total: 4, pause: 1, autre: 1 } });
  const own = [{ ts: '2026-11-16T10:10:30Z', session: 'session-1', agent: 'a1' }];
  assert.deepEqual(causes(calls, own, 'sousAgent'), { '2026-11-16': { total: 4, pause: 1, compactage: 1 } });
  // 15k written: below main conversation threshold (20k), so nothing on main
  const main = [makeCall('2026-11-16T10:00:00Z', { lectureCache: 40000 }), makeCall('2026-11-16T10:10:00Z', written)];
  assert.deepEqual(causes(main), { '2026-11-16': { total: 2 } });
  // Subagent without agent field (archived before 24/11): counted in total only
  const noAgent = [sa('2026-11-16T10:00:00Z', undefined, READ_CTX), sa('2026-11-16T10:20:00Z', undefined, REWRITTEN)];
  assert.deepEqual(causes(noAgent, [], 'sousAgent'), { '2026-11-16': { total: 2 } });
});

test('rebuild: mixed 5m + 1h write -> 5m; forced ttl and threshold controlled by cache key', () => {
  const mixed = { ...READ_CTX, ecritureCache: 2000, ecriture1h: 1000, ecriture5m: 1000 };
  const ten = [makeCall('2026-11-16T10:00:00Z', mixed), makeCall('2026-11-16T10:10:00Z', REWRITTEN)];
  assert.deepEqual(causes(ten), { '2026-11-16': { total: 2, pause: 1 } });
  const forced = { main: { ttl: '1h', minWrite: 20000 }, subagents: { ttl: 'auto', minWrite: 10000 } };
  assert.deepEqual(causes(ten, [], 'principal', forced), { '2026-11-16': { total: 2, autre: 1 } });
  const high = { main: { ttl: 'auto', minWrite: 50000 }, subagents: { ttl: 'auto', minWrite: 10000 } };
  assert.deepEqual(causes(ten, [], 'principal', high), { '2026-11-16': { total: 2 } });
});

test('"fable" reset (#6): splits 5h and Fable weekly windows without touching all-models weekly', () => {
  // Weekly window: 15/11 10:00Z -> 22/11 10:00Z. 5h window: 17/11 10:00Z -> 17/11 15:00Z.
  // Declared Fable reset at 17/11 12:00Z: splits 5h and Fable, leaves all-models weekly untouched.
  const fableReset = {
    when: Date.parse('2026-11-17T12:00:00Z'), type: 'fable', note: 'noon Fable reset', week: '2026-11-15',
  };
  const r = compute([
    makeCall('2026-11-16T10:00:00Z', ONE_DOLLAR), // $1 Opus outside 5h, in weekly
    makeCall('2026-11-17T11:00:00Z', ONE_DOLLAR_FABLE), // $1 Fable before reset (5h and Fable segment 1)
    makeCall('2026-11-17T13:00:00Z', ONE_DOLLAR), // $1 Opus after reset (5h segment 2, outside Fable)
    makeCall('2026-11-17T13:30:00Z', { ...ONE_DOLLAR_FABLE, sortie: 50000 }), // $2 Fable after reset
  ], {
    exactResets: [fableReset],
    limits: [
      // Two 5h hits in [10:00Z, 15:00Z], one on each side of the Fable reset (16:00 Paris = 15:00Z)
      { ts: '2026-11-17T11:30:00Z', type: '5h', h: 16, min: 0 },
      { ts: '2026-11-17T14:00:00Z', type: '5h', h: 16, min: 0 },
    ],
    readings: [{
      ts: '2026-11-17T14:00:00Z',
      hebdo: 50, hebdoReset: '2026-11-22T10:00:00Z',
      cinqH: 50, cinqHReset: '2026-11-17T15:00:00Z',
      fable: 25, fableReset: '2026-11-22T10:00:00Z',
    }],
  });

  // 1) All-models weekly: NOT split ($5 total across the week -> 5 / 0.5 = $10, segmentsHebdo empty)
  assert.deepEqual(r.segmentsHebdo, []);
  const projWeekly = r.projections.find(p => p.type === 'hebdo');
  assert.equal(projWeekly.debutSegment, '2026-11-15T10:00:00.000Z');
  assert.equal(projWeekly.coutAuReleve, 5);
  assert.equal(projWeekly.plafondProjete, 10);

  // 2) 5h window: split at 12:00Z -> after reset, $1 Opus + $2 Fable = $3 (not $4 with the 11:00Z call)
  const proj5h = r.projections.find(p => p.type === '5h');
  assert.equal(proj5h.debutFenetre, '2026-11-17T10:00:00.000Z');
  assert.equal(proj5h.debutSegment, '2026-11-17T12:00:00.000Z');
  assert.equal(proj5h.coutAuReleve, 3);
  assert.equal(proj5h.plafondProjete, 6);
  // Both 5h limit banners (before and after Fable reset) belong to separate segments
  assert.deepEqual(r.plafonds.filter(p => p.type === '5h').map(p => [p.debutSegment, p.cout]), [
    ['2026-11-17T10:00:00.000Z', 1],
    ['2026-11-17T12:00:00.000Z', 3],
  ]);

  // 3) Fable weekly: split at 12:00Z, only Fable calls count ($2 after reset -> 2 / 0.25 = $8)
  const projFable = r.projections.find(p => p.type === 'fable');
  assert.equal(projFable.debutSegment, '2026-11-17T12:00:00.000Z');
  assert.equal(projFable.coutAuReleve, 2);
  assert.equal(projFable.plafondProjete, 8);
  assert.equal(projFable.sortieProjetee, 200000);
  assert.deepEqual(r.segmentsFable, [
    {
      debutFenetre: '2026-11-15T10:00:00.000Z',
      debut: '2026-11-15T10:00:00.000Z', fin: '2026-11-17T12:00:00.000Z', cout: 1, sortie: 25000,
    },
    {
      debutFenetre: '2026-11-15T10:00:00.000Z',
      debut: '2026-11-17T12:00:00.000Z', fin: '2026-11-22T10:00:00.000Z', cout: 2, sortie: 50000,
    },
  ]);
});

test('"all" reset (#134): single entry splits all-models weekly, 5h and Fable weekly', () => {
  const noon = '2026-11-17T12:00:00.000Z';
  const r = compute([
    makeCall('2026-11-17T11:00:00Z', { ...ONE_DOLLAR_FABLE, sortie: 100000 }), // $4 before reset
    makeCall('2026-11-17T13:00:00Z', ONE_DOLLAR_FABLE), // $1 after
  ], {
    exactResets: [{ when: Date.parse(noon), type: 'all', note: '', week: '2026-11-15' }],
    readings: [{
      ts: '2026-11-17T14:00:00Z',
      hebdo: 50, hebdoReset: '2026-11-22T10:00:00Z',
      cinqH: 50, cinqHReset: '2026-11-17T15:00:00Z',
      fable: 25, fableReset: '2026-11-22T10:00:00Z',
    }],
  });
  assert.deepEqual(r.projections.map(p => [p.type, p.debutSegment, p.coutAuReleve]),
    [['hebdo', noon, 1], ['5h', noon, 1], ['fable', noon, 1]]);
  assert.deepEqual(r.segmentsHebdo.map(s => s.cout), [4, 1]);
  assert.deepEqual(r.segmentsFable.map(s => s.cout), [4, 1]);
});

test('weighted cost (#134): / multiplier during promotion; Fable weight 1 when excluded', () => {
  const start = Date.parse('2026-11-17T12:00:00Z');
  const read = fable => {
    const r = compute([
      makeCall('2026-11-17T11:59:59Z', ONE_DOLLAR), makeCall('2026-11-17T12:00:00Z', ONE_DOLLAR),
      makeCall('2026-11-17T12:30:00Z', ONE_DOLLAR_FABLE),
    ], {
      promotions: [{ debut: start, fin: start + 36e5, multiplicateur: 2, fable, note: '' }],
      readings: [{
        ts: '2026-11-17T13:30:00Z', hebdo: 50, hebdoReset: '2026-11-22T10:00:00Z',
        fable: 25, fableReset: '2026-11-22T10:00:00Z',
      }],
    });
    const [weekly, projFable] = r.projections;
    assert.equal(weekly.coutAuReleve, 3, 'actual cost unchanged');
    assert.equal(r.parSemaine['2026-11-15'].cout, 3);
    assert.equal(r.parSemaine['2026-11-15'].coutPondere, weekly.coutPondere);
    assert.equal(r.segmentsFable[0].coutPondere, projFable.coutPondere);
    return [weekly.coutPondere, projFable.coutPondere];
  };
  assert.deepEqual(read(true), [2, 0.5]);
  assert.deepEqual(read(false), [2.5, 1]);
});

test('Fable credits (#135): excluded from weekly, 5h and Fable caps during [start, end[, kept in costs', () => {
  const noon = Date.parse('2026-11-17T12:00:00Z');
  const calls = [
    makeCall('2026-11-17T11:00:00Z', ONE_DOLLAR),
    makeCall('2026-11-17T11:59:59Z', ONE_DOLLAR_FABLE), // before period: counted
    makeCall('2026-11-17T12:00:00Z', ONE_DOLLAR_FABLE), // start inclusive: credits
    makeCall('2026-11-17T12:10:00Z', ONE_DOLLAR), // other model during period: counted
    makeCall('2026-11-17T12:30:00Z', { ...ONE_DOLLAR_FABLE, sortie: 50000 }), // $2 on credits
    makeCall('2026-11-17T13:00:00Z', ONE_DOLLAR_FABLE), // end exclusive: counted
  ];
  const extra = {
    limits: [{ ts: '2026-11-17T14:00:00Z', type: '5h', h: 16, min: 0 }],
    readings: [{
      ts: '2026-11-17T13:30:00Z', hebdo: 50, hebdoReset: '2026-11-22T10:00:00Z',
      cinqH: 40, cinqHReset: '2026-11-17T15:00:00Z', fable: 25, fableReset: '2026-11-22T10:00:00Z',
    }],
  };
  const without = compute(calls, extra);
  const withCred = compute(calls, { ...extra, fableCredits: [{ debut: noon, fin: noon + 36e5 }] });
  const costs = r => r.projections.map(p => [p.type, p.coutAuReleve, p.plafondProjete]);
  assert.deepEqual(costs(without), [['hebdo', 7, 14], ['5h', 7, 17.5], ['fable', 5, 20]]);
  assert.deepEqual(costs(withCred), [['hebdo', 4, 8], ['5h', 4, 10], ['fable', 2, 8]]);
  assert.deepEqual([without.plafonds[0].cout, withCred.plafonds[0].cout, withCred.plafonds[0].appels], [7, 4, 4]);
  // Displayed costs unchanged; the week also carries its credit share
  for (const key of ['total', 'parJour', 'jourProjet', 'jourModeleTotal', 'parModele', 'sessions'])
    assert.deepEqual(withCred[key], without[key], key);
  const { coutCredits, sortieCredits, ...week } = withCred.parSemaine['2026-11-15'];
  assert.deepEqual([coutCredits, sortieCredits], [3, 75000]);
  assert.deepEqual(week, without.parSemaine['2026-11-15']);
  // Without the key, no new field in donnees.json
  assert.ok(!JSON.stringify(without).includes('redits'));
  // With a 2x promotion all day: $4 counted weighs $2, credits weigh 0
  const promotions = [{ debut: noon - 864e5, fin: noon + 864e5, multiplicateur: 2, fable: true, note: '' }];
  const promo = compute(calls, { ...extra, promotions, fableCredits: [{ debut: noon, fin: noon + 36e5 }] });
  assert.equal(promo.projections[0].coutPondere, 2);
  assert.equal(promo.parSemaine['2026-11-15'].coutPondere, 2);
});

test('"hebdo" reset: splits neither the 5h window nor the Fable weekly window', () => {
  const weeklyReset = {
    when: Date.parse('2026-11-17T12:00:00Z'), type: 'hebdo', note: 'weekly reset', week: '2026-11-15',
  };
  const r = compute([
    makeCall('2026-11-17T11:00:00Z', ONE_DOLLAR_FABLE), // $1 Fable before weekly reset
    makeCall('2026-11-17T13:00:00Z', ONE_DOLLAR_FABLE), // $1 Fable after weekly reset
  ], {
    exactResets: [weeklyReset],
    limits: [{ ts: '2026-11-17T14:00:00Z', type: 'fable', h: 11, min: 0 }],
    readings: [{
      ts: '2026-11-17T14:00:00Z',
      hebdo: 20, hebdoReset: '2026-11-22T10:00:00Z',
      cinqH: 40, cinqHReset: '2026-11-17T15:00:00Z',
      fable: 50, fableReset: '2026-11-22T10:00:00Z',
    }],
  });
  assert.equal(r.projections.find(p => p.type === 'hebdo').coutAuReleve, 1);
  assert.equal(r.projections.find(p => p.type === '5h').coutAuReleve, 2);
  assert.equal(r.projections.find(p => p.type === 'fable').coutAuReleve, 2);
  assert.equal(r.plafonds.find(p => p.type === 'fable').cout, 2);
  assert.equal(r.segmentsFable.length, 1);
});

test('Fable limit outside Sunday cycle (#6): merges with fableReset window and handles year rollover', () => {
  // Fable cycle Friday 16:00 Paris (15:00 UTC in November): 13/11 15:00Z -> 20/11 15:00Z
  const calls = [
    makeCall('2026-11-16T10:00:00Z', ONE_DOLLAR_FABLE), // $1 Fable
    makeCall('2026-11-18T10:00:00Z', { ...ONE_DOLLAR_FABLE, sortie: 75000 }), // $3 Fable ($4 total)
  ];
  const readings = [{
    ts: '2026-11-17T12:00:00Z',
    fable: 25, fableReset: '2026-11-20T15:00:00Z',
  }];
  // 1) <synthetic> banner with month + day ("resets Nov 20, 4pm" Paris = 15:00Z): single reached window
  const withDate = compute(calls, {
    readings,
    limits: [{ ts: '2026-11-18T14:00:00Z', type: 'fable', h: 16, min: 0, mois: 11, jour: 20 }],
  });
  assert.equal(withDate.segmentsFable.length, 1);
  assert.equal(withDate.segmentsFable[0].debutFenetre, '2026-11-13T15:00:00.000Z');
  const rowsWithDate = analyzeFable(withDate, { now: Date.parse('2026-11-19T00:00:00Z') });
  assert.equal(rowsWithDate.length, 1);
  assert.deepEqual([rowsWithDate[0].etat, rowsWithDate[0].plafond], ['atteint', 4]);

  // 2) <synthetic> banner without month/day: uses fableReset from readings covering the hit
  const withoutDate = compute(calls, {
    readings,
    limits: [{ ts: '2026-11-18T14:00:00Z', type: 'fable', h: 16, min: 0 }],
  });
  assert.equal(withoutDate.segmentsFable.length, 1);
  assert.equal(withoutDate.plafonds[0].debutFenetre, '2026-11-13T15:00:00.000Z');
  const rowsWithoutDate = analyzeFable(withoutDate, { now: Date.parse('2026-11-19T00:00:00Z') });
  assert.equal(rowsWithoutDate.length, 1);
  assert.equal(rowsWithoutDate[0].etat, 'atteint');

  // 3) Year rollover late December -> early January ("resets Jan 3, 4pm" Paris = 2027-01-03T15:00:00.000Z)
  const rollover = compute([makeCall('2026-12-29T10:00:00Z', ONE_DOLLAR_FABLE)], {
    limits: [{ ts: '2026-12-29T14:00:00Z', type: 'fable', h: 16, min: 0, mois: 1, jour: 3 }],
  });
  assert.equal(rollover.plafonds[0].reset, '2027-01-03T15:00:00.000Z');
  assert.equal(rollover.plafonds[0].debutFenetre, '2026-12-27T15:00:00.000Z');
});

test('retroactive projectName (#69): cleProjet wins, idempotent fallback on legacy projet, Cowork kept', () => {
  const archive = [
    // Recent entry with raw cleProjet (previously archived under "OldName")
    makeCall('2026-11-16T10:00:00Z', {
      session: 's-recent', projet: 'OldName', cleProjet: 'C--Users-me-Documents-secret', ...ONE_DOLLAR,
    }),
    // Pre-#69 archive entry (no cleProjet, home prefix already stripped)
    makeCall('2026-11-16T11:00:00Z', {
      session: 's-scratch',
      projet: 'AppData-Local-Claude-Data-claude-1-scratch-workspaces-1af4-scratch-2026-11-16-abcdef',
      ...ONE_DOLLAR,
    }),
    // Cowork calls (with cleProjet: null or legacy format without cleProjet)
    makeCall('2026-11-16T12:00:00Z', { session: 'cw-1', projet: 'Cowork', cleProjet: null, ...ONE_DOLLAR }),
    makeCall('2026-11-16T13:00:00Z', { session: 'cw-old', projet: 'Cowork', ...ONE_DOLLAR }),
  ];
  const maskedName = makeProjectName({
    home: 'C:\\Users\\me',
    rename: [[/secret/i, 'Confidential'], [/cowork/i, 'Forbidden']],
  });
  const r1 = compute(archive, { projectName: maskedName });
  assert.deepEqual(Object.keys(r1.jourProjet['2026-11-16']).sort(), [
    CLAUDE_DESKTOP_SCRATCH_NAME, 'Confidential', 'Cowork',
  ]);
  assert.equal(r1.jourProjet['2026-11-16'].Cowork.cout, 2);
  assert.equal(r1.sessions.find(s => s.id === 's-recent').projet, 'Confidential');
  assert.equal(r1.sessions.find(s => s.id === 's-scratc').projet, CLAUDE_DESKTOP_SCRATCH_NAME);

  // Input archive is never mutated: removing renameProjects restores the default name
  assert.equal(archive[0].projet, 'OldName');
  assert.equal(archive[0].cleProjet, 'C--Users-me-Documents-secret');
  const r2 = compute(archive, { projectName: makeProjectName({ home: 'C:\\Users\\me' }) });
  assert.equal(r2.sessions.find(s => s.id === 's-recent').projet, 'Documents-secret');
});

test('sliceBetween: same replies in same order as full scan (inclusive or exclusive end)', () => {
  const ts = ['2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z', '2026-01-01T01:00:00.000Z',
    '2026-01-01T02:00:00.000Z', '2026-01-01T03:00:00.000Z'];
  const list = ts.map((t, i) => ({ ts: t, cout: i + 0.1 }));
  const times = ts.map(Date.parse);
  const filter = (start, end, endInclusive) =>
    list.filter((_, i) => times[i] >= start && (endInclusive ? times[i] <= end : times[i] < end));
  const index = indexByTime(list);
  assert.equal(index.sorted, true);
  const bounds = [-Infinity, times[0] - 1, ...times, times[4] + 1, Infinity, NaN, undefined, null,
    new Date(times[1]), new Date('invalid'), ts[1]];
  for (const start of bounds) {
    for (const end of bounds) {
      for (const endInclusive of [true, false]) {
        assert.deepEqual(sliceBetween(index, start, end, endInclusive), filter(start, end, endInclusive));
      }
    }
  }
});

test('sliceBetween: text order != numeric order (offset) or invalid date -> full scan', () => {
  // '+02:00' sorts lexicographically after 'Z' even though it is 2h earlier: binary search would be wrong
  const offset = indexByTime([{ ts: '2026-01-01T01:00:00.000Z' }, { ts: '2026-01-01T02:00:00.000+02:00' }]);
  assert.equal(offset.sorted, false);
  assert.deepEqual(sliceBetween(offset, Date.parse('2026-01-01T00:00:00Z'), Date.parse('2026-01-01T00:30:00Z'), true),
    [{ ts: '2026-01-01T02:00:00.000+02:00' }]);
  // Without milliseconds, 'Z' (90) sorts after '.' (46): 00:00:00Z comes after 00:00:00.500Z
  assert.equal(indexByTime([{ ts: '2026-01-01T00:00:00.500Z' }, { ts: '2026-01-01T00:00:00Z' }]).sorted, false);
  assert.deepEqual(sliceBetween(indexByTime([]), -Infinity, Infinity, true), []);
  const invalid = indexByTime([{ ts: 'invalid' }, { ts: '2026-01-01T01:00:00.000Z' }]);
  assert.equal(invalid.sorted, false);
  assert.deepEqual(sliceBetween(invalid, -Infinity, Infinity, true), [{ ts: '2026-01-01T01:00:00.000Z' }]);
});

test('sort by instant: +01:00 / +02:00 offsets interleaved with Z and tied instants', () => {
  // Lexicographically '2026-07-15T10:30:00Z' < '2026-07-15T11:00:00+02:00', but 11:00+02:00 = 09:00Z (earlier)
  const r = compute([
    makeCall('2026-07-15T10:30:00Z', { session: 's-mix', ...ONE_DOLLAR }),
    makeCall('2026-07-15T11:00:00+02:00', { session: 's-mix', ...ONE_DOLLAR }), // 09:00Z (true session start)
    makeCall('2026-07-15T12:00:00+01:00', { session: 's-mix', ...ONE_DOLLAR }), // 11:00Z (true session end)
  ], {
    limits: [
      { ts: '2026-07-15T11:00:00Z', type: 'hebdo', h: 0, min: 0 },
      // 11:30+02:00 = 09:30Z: earlier than 11:00Z above, must be kept first ($1, not $3)
      { ts: '2026-07-15T11:30:00+02:00', type: 'hebdo', h: 0, min: 0 },
    ],
    readings: [
      { ts: '2026-07-15T10:00:00Z', hebdo: 20, hebdoReset: '2026-07-19T10:00:00Z' },
      { ts: '2026-07-15T11:00:00+01:00', hebdo: 25, hebdoReset: '2026-07-19T10:00:00Z' }, // = 10:00Z (tie)
      { ts: '2026-07-15T10:45:00+02:00', hebdo: 10, hebdoReset: '2026-07-19T10:00:00Z' }, // 08:45Z (1st)
    ],
  });
  assert.equal(r.sessions[0].debut, '2026-07-15T11:00:00+02:00');
  assert.equal(r.sessions[0].fin, '2026-07-15T12:00:00+01:00');
  assert.equal(r.plafonds.length, 1);
  assert.equal(r.plafonds[0].atteinte, '2026-07-15T11:30:00+02:00');
  assert.equal(r.plafonds[0].cout, 1);
  assert.deepEqual(r.projections.map(p => [p.releve, p.pct, p.coutAuReleve]), [
    ['2026-07-15T10:45:00+02:00', 10, 0],
    ['2026-07-15T10:00:00Z', 20, 1],
    ['2026-07-15T11:00:00+01:00', 25, 1],
  ]);
});

test('configurable timeZone (#98): calendar days and <synthetic> banners in America/New_York', () => {
  // 2026-01-01T03:30Z = 2025-12-31 22:30 in New York (EST, UTC-5), but 2026-01-01 04:30 in Paris
  const calls = [
    makeCall('2026-01-01T03:30:00Z', { session: 's-ny', ...ONE_DOLLAR }),
    // 5h NY window: 2026-11-17T18:00Z (13:00 EST), "resets 3pm" = 20:00Z -> window [15:00Z, 20:00Z]
    makeCall('2026-11-17T16:00:00Z', { session: 's-5h', ...ONE_DOLLAR }),
    // Fable NY limit: "resets Nov 20, 4pm" EST = 2026-11-20T21:00Z -> start 2026-11-13T21:00Z
    makeCall('2026-11-18T12:00:00Z', { session: 's-fable', ...ONE_DOLLAR_FABLE }),
  ];
  const rNy = compute(calls, {
    timeZone: 'America/New_York',
    limits: [
      { ts: '2026-11-17T18:00:00Z', type: '5h', h: 15, min: 0 },
      { ts: '2026-11-18T14:00:00Z', type: 'fable', h: 16, min: 0, mois: 11, jour: 20 },
    ],
  });
  assert.ok('2025-12-31' in rNy.parJour);
  assert.ok(!('2026-01-01' in rNy.parJour));
  assert.ok('2025-12-31' in rNy.jourReconstructions);
  const sessNy = rNy.sessions.find(s => s.id === 's-ny');
  assert.equal(sessNy.jour, '2025-12-31');
  assert.equal(sessNy.jourFin, '2025-12-31');

  const pl5h = rNy.plafonds.find(p => p.type === '5h');
  assert.equal(pl5h.reset, '2026-11-17T20:00:00.000Z');
  assert.equal(pl5h.debutFenetre, '2026-11-17T15:00:00.000Z');
  assert.equal(pl5h.cout, 1);

  const plFable = rNy.plafonds.find(p => p.type === 'fable');
  assert.equal(plFable.reset, '2026-11-20T21:00:00.000Z');
  assert.equal(plFable.debutFenetre, '2026-11-13T21:00:00.000Z');
  assert.equal(plFable.cout, 1);
});

test('sumBetween (#99): matches sliceBetween on all bounds, unsorted and no drift after large prefix', () => {
  const ts = [
    '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z', '2026-01-01T01:00:00.000Z',
    '2026-01-01T02:00:00.000Z', '2026-01-01T03:00:00.000Z',
  ];
  const list = ts.map((t, i) => ({ ts: t, cout: i + 0.1, sortie: (i + 1) * 100 }));
  const times = ts.map(Date.parse);
  const index = indexByTime(list);
  const bounds = [
    -Infinity, times[0] - 1, ...times, times[4] + 1, Infinity, NaN, undefined, null,
    new Date(times[1]), new Date('invalid'), ts[1],
  ];
  for (const start of bounds) {
    for (const end of bounds) {
      for (const endInclusive of [true, false]) {
        const ref = sliceBetween(index, start, end, endInclusive);
        const res = sumBetween(index, start, end, endInclusive);
        assert.equal(res.calls, ref.length);
        near(res.cost, ref.reduce((s, a) => s + a.cout, 0));
        assert.equal(res.output, ref.reduce((s, a) => s + a.sortie, 0));
      }
    }
  }

  // Empty list and unsorted list (offset / invalid date)
  assert.deepEqual(sumBetween(indexByTime([]), -Infinity, Infinity, true), { calls: 0, cost: 0, output: 0 });
  const offset = indexByTime([
    { ts: '2026-01-01T01:00:00.000Z', cout: 1.5, sortie: 10 },
    { ts: '2026-01-01T02:00:00.000+02:00', cout: 2.25, sortie: 20 },
    { ts: 'invalid', cout: 99, sortie: 999 },
  ]);
  assert.equal(offset.sorted, false);
  assert.deepEqual(
    sumBetween(offset, Date.parse('2026-01-01T00:00:00Z'), Date.parse('2026-01-01T00:30:00Z'), true),
    { calls: 1, cost: 2.25, output: 20 },
  );
  assert.deepEqual(sumBetween(offset, NaN, Infinity, true), { calls: 0, cost: 0, output: 0 });

  // Large prefix before a small window: no float rounding drift on $0.005 (r2 = $0.01)
  const big = indexByTime([
    { ts: '2026-01-01T00:00:00.000Z', cout: 1e9, sortie: 1000 },
    { ts: '2026-01-01T01:00:00.000Z', cout: 0.001, sortie: 10 },
    { ts: '2026-01-01T02:00:00.000Z', cout: 0.002, sortie: 20 },
    { ts: '2026-01-01T03:00:00.000Z', cout: 0.002, sortie: 30 },
  ]);
  const window = sumBetween(big, Date.parse('2026-01-01T01:00:00Z'), Date.parse('2026-01-01T03:00:00Z'), true);
  assert.equal(window.calls, 3);
  assert.equal(window.cost, 0.005);
  assert.equal(Math.round(window.cost * 100) / 100, 0.01);
  assert.equal(window.output, 60);
});

test('determinism (#99): byte-identical JSON output regardless of input order', () => {
  const calls = [
    makeCall('2026-11-16T10:00:00Z', { session: 's-a', projet: 'p1', ...ONE_DOLLAR, lectureCache: 200000 }),
    makeCall('2026-11-16T10:00:00Z', { session: 's-b', projet: 'p2', modele: 'Haiku 5.5', sortie: 10000 }),
    makeCall('2026-11-16T10:01:00Z', { session: 's-a', projet: 'p1', ...REWRITTEN, sortie: 30000 }),
    makeCall('2026-11-17T12:00:00Z', { session: 's-c', projet: 'p1', ...ONE_DOLLAR_FABLE }),
  ];
  const limits = [
    { ts: '2026-11-16T12:00:00Z', type: '5h', h: 16, min: 0 },
    { ts: '2026-11-16T12:00:00Z', type: 'hebdo', h: 11, min: 0 },
  ];
  const readings = [
    { ts: '2026-11-16T11:00:00Z', source: 'sonar', hebdo: 20, hebdoReset: '2026-11-22T10:00:00Z' },
    { ts: '2026-11-16T11:00:00Z', source: 'rate_limit_event', hebdo: 25, hebdoReset: '2026-11-22T10:00:00Z' },
  ];
  const compactions = [
    { ts: '2026-11-16T10:00:30Z', session: 's-a', agent: null },
    { ts: '2026-11-16T10:00:40Z', session: 's-b', agent: null },
  ];
  const shapes = [
    { ts: '2026-11-16T09:59:00Z', session: 's-a', agent: null, empreinte: 'aaaa' },
    { ts: '2026-11-16T10:00:30Z', session: 's-a', agent: null, empreinte: 'bbbb' },
    { ts: '2026-11-16T10:00:30Z', session: 's-a', agent: null, empreinte: 'cccc' },
  ];

  const r1 = compute(calls, { limits, readings, compactions, shapes });
  const r2 = compute([...calls].reverse(), {
    limits: [...limits].reverse(),
    readings: [...readings].reverse(),
    compactions: [...compactions].reverse(),
    shapes: [...shapes].reverse(),
  });
  assert.equal(JSON.stringify(r1), JSON.stringify(r2));
});
