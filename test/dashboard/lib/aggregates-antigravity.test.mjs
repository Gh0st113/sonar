// Antigravity computation, tables and checks: fabricated replies, expected values worked out by hand.
import '../clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateAntigravity, buildAntigravityTables,
} from '../../../plugin/dashboard/lib/aggregates-antigravity.mjs';
import { checkAntigravity } from '../../../plugin/dashboard/lib/checks.mjs';
import { attachConversations, NO_FOLDER } from '../../../plugin/dashboard/lib/sources/antigravity-folders.mjs';

const PRICES = { prices: { 'Opus 5.5': [4, 20, 0.2] }, tiers: {} };
const step = (conversation, ts, modele, entree, lectureCache, sortie) => ({
  ts, conversation, modele, entree, lectureCache, sortie,
  ecritureCache: null, reflexion: null, ecriture5m: null, ecriture1h: null,
});
const CONVERSATIONS = new Map([
  ['parent-01', { dossiers: ['/code/a'], parent: null }],
  ['child-001', { dossiers: ['/code/b'], parent: 'parent-01' }],
]);
const RESPONSES = [
  // 23:30 UTC on the 19th = the 20th in Paris. Subagent first: session still keeps the parent's folder
  step('child-001', '2026-12-19T23:30:00Z', 'gemini-4-hydrogen-tiered-high', 1e6, 0, 1e6), // 1.50 + 7.50 = $9
  step('parent-01', '2026-12-20T10:00:00Z', 'gemini-4-carbon-medium', 1e6, 2e6, 1e5), // 4 + 0.40 + 2 = $6.40
  step('parent-01', '2026-12-20T11:00:00Z', 'gemini-4-carbon-high', 1e5, 5e5, null), // 0.40 + 0.10 = $0.50
  step('parent-01', '2026-12-21T10:00:00Z', 'claude-opus-5-5-high', 1e5, 0, 1e5), // 0.40 + 2 = $2.40
  step('alone-001', '2026-12-21T12:00:00Z', 'unknown-model', 10, 20, 30), // unpriced, no folder
];
const COMPACTIONS = [
  step('parent-01', '2026-12-20T10:30:00Z', null, 7, null, 3),
  step('parent-01', '2026-12-21T10:30:00Z', null, null, null, null),
];
const compute = (responses = RESPONSES, compactions = COMPACTIONS, timeZone = undefined) => aggregateAntigravity({
  responses: attachConversations(responses, CONVERSATIONS, key => key), compactions, ...PRICES, timeZone,
});
const makeTables = (...args) => buildAntigravityTables(compute(...args));
const pick = (rows, ...fields) => rows.map(row => fields.map(field => row[field]));

test('total: costs, assumed price separate, unpriced model and missing counter reported', () => {
  const { total, sansTarif, supposes } = compute();
  assert.equal(total.appels, 5);
  assert.equal(total.cout.toFixed(6), '18.300000'); // 9 + 6.40 + 0.50 + 2.40
  assert.deepEqual([total.coutSuppose, total.appelsSansTarif, total.appelsIncomplets], [9, 1, 1]);
  assert.deepEqual([total.entree, total.lectureCache, total.sortie], [2200010, 2500020, 1200030]);
  // Never provided: null, not 0
  assert.deepEqual([total.ecritureCache, total.reflexion, total.coutEcriture], [null, null, null]);
  assert.deepEqual([sansTarif, supposes], [['unknown-model'], ['gemini-4-hydrogen-tiered']]);
});

test('tables by Paris day, folder and model', () => {
  const t = makeTables();
  assert.deepEqual(
    Object.keys(t),
    ['jours', 'projets', 'modeles', 'heures', 'sessions', 'compactages', 'reglages', 'quotas']
      .map(name => `${name}_antigravity`),
  );
  const genereLe = '2026-12-22T10:00:00.000Z';
  assert.deepEqual(buildAntigravityTables({ ...compute(), genereLe }).reglages_antigravity, [{ genereLe }]);
  assert.deepEqual(t.reglages_antigravity, [{ genereLe: null }]);
  assert.deepEqual(pick(t.jours_antigravity, 'jour', 'cout', 'appels', 'jetons', 'coutSuppose'), [
    ['2026-12-20', 15.9, 3, 5700000, 9], ['2026-12-21', 2.4, 2, 200060, 0],
  ]);
  assert.deepEqual(pick(t.projets_antigravity, 'jour', 'projet', 'cout'), [
    ['2026-12-20', '-code-b', 9], ['2026-12-20', '-code-a', 6.9], ['2026-12-21', '-code-a', 2.4],
    ['2026-12-21', NO_FOLDER, null],
  ]);
  // Two effort levels of the same model: one row. Unpriced: tokens counted, cost unknown (not 0)
  assert.deepEqual(pick(t.modeles_antigravity, 'modele', 'cout', 'jetons', 'appelsSansTarif', 'appelsIncomplets'), [
    ['gemini-4-hydrogen-tiered', 9, 2000000, 0, 0], ['gemini-4-carbon', 6.9, 3700000, 0, 1],
    ['claude-opus-5-5', 2.4, 200000, 0, 0], ['unknown-model', null, 60, 1, 0],
  ]);
});

const SIZES = ['0-50k', '50-100k', '100-150k', '150-250k', '250k+', 'sansContexte'];
test('models: cost by token type, unknown (not 0) if counter or price is missing', () => {
  const costs = ['modele', 'coutEntree', 'coutEcriture', 'coutLecture', 'coutSortie'];
  assert.deepEqual(pick(makeTables().modeles_antigravity, ...costs), [
    ['gemini-4-hydrogen-tiered', 1.5, null, 0, 7.5], ['gemini-4-carbon', 4.4, null, 0.5, 2],
    ['claude-opus-5-5', 0.4, null, 0, 2], ['unknown-model', null, null, null, null],
  ]);
});

test('models: replies by context size including boundaries; missing counter -> unknown size', () => {
  const contexts = [
    [49_999, 0], [0, 50_000], [1, 99_998], [100_000, 0], [150_000, 0], [100_000, 149_999], [100_000, 150_000],
    // 200k input without known cache read: neither "150-250k" nor any other bucket
    [200_000, null], [null, 10],
  ];
  const responses = contexts.map(([input, read], i) => (
    step('parent-01', `2026-12-20T10:00:0${i}Z`, 'gemini-4-carbon', input, read, 1)
  ));
  const data = compute(responses, []), t = buildAntigravityTables(data);
  assert.deepEqual(pick(t.modeles_antigravity, ...SIZES), [[1, 2, 1, 2, 1, 2]]);
  assert.deepEqual(checkAntigravity(data, t).anomalies, []);
});

test('models: sub-millionth dollar costs do not trigger an anomaly', () => {
  // 0.4 + 0.4 + 0.4 millionth: three parts round to 0, sum rounds to 1
  const data = compute([step('parent-01', '2026-12-20T10:00:00Z', 'gemini-4-carbon', 0, 0, 0)], []);
  for (const total of [data.total, ...Object.values(data).filter(Array.isArray).flat()]) {
    if (typeof total !== 'object' || total.cout == null) continue;
    Object.assign(total, { cout: 1.2e-6, coutEntree: 4e-7, coutLecture: 4e-7, coutSortie: 4e-7 });
  }
  const t = buildAntigravityTables(data);
  assert.deepEqual(pick(t.modeles_antigravity, 'cout', 'coutEntree'), [[0.000001, 0]]);
  assert.deepEqual(checkAntigravity(data, t).anomalies, []);
});

test('hours: one row per day, hour and model, same columns as "modeles"', () => {
  const t = makeTables();
  assert.deepEqual(pick(t.heures_antigravity, 'jour', 'heure', 'modele', 'cout', 'appels', 'jetons'), [
    ['2026-12-20', 0, 'gemini-4-hydrogen-tiered', 9, 1, 2000000],
    ['2026-12-20', 11, 'gemini-4-carbon', 6.4, 1, 3100000], ['2026-12-20', 12, 'gemini-4-carbon', 0.5, 1, 600000],
    ['2026-12-21', 11, 'claude-opus-5-5', 2.4, 1, 200000], ['2026-12-21', 13, 'unknown-model', null, 1, 60],
  ]);
  const { heure, ...rest } = t.heures_antigravity[0];
  assert.equal(heure, 0);
  const shared = Object.entries(t.modeles_antigravity[0]).filter(([field]) => field in rest);
  assert.deepEqual(rest, Object.fromEntries(shared));
  // Output not provided at noon: null, not 0
  assert.deepEqual(pick(t.heures_antigravity, 'sortie', 'appelsIncomplets')[2], [null, 1]);
});

const atTimes = (...instants) => instants.map(ts => step('parent-01', ts, 'gemini-4-carbon', 1e6, 0, 0));
const hoursOf = (instants, timeZone) => {
  const data = compute(atTimes(...instants), [], timeZone), t = buildAntigravityTables(data);
  assert.deepEqual(checkAntigravity(data, t).anomalies, []);
  return pick(t.heures_antigravity, 'jour', 'heure', 'appels');
};

test('hours: midnight and DST transitions, in the dataset time zone', () => {
  assert.deepEqual(hoursOf(['2026-12-20T22:59:59Z', '2026-12-20T23:00:00Z']), [
    ['2026-12-20', 23, 1], ['2026-12-21', 0, 1],
  ]);
  // Spring: 01:59 then 03:00, no 02:00
  assert.deepEqual(hoursOf(['2026-03-29T00:59:59Z', '2026-03-29T01:00:00Z']), [
    ['2026-03-29', 1, 1], ['2026-03-29', 3, 1],
  ]);
  // Autumn: 02:00 occurs twice, single row
  assert.deepEqual(hoursOf(['2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z', '2026-10-25T02:00:00Z']), [
    ['2026-10-25', 2, 2], ['2026-10-25', 3, 1],
  ]);
  // +05:30 offset: hour changes on the UTC half-hour
  assert.deepEqual(hoursOf(['2026-12-20T18:29:59Z', '2026-12-20T18:30:00Z'], 'Asia/Kolkata'), [
    ['2026-12-20', 23, 1], ['2026-12-21', 0, 1],
  ]);
});

test('sessions: subagent counted under parent without changing its folder or context', () => {
  const [parent, alone] = makeTables().sessions_antigravity;
  assert.deepEqual(parent, {
    session: 'parent-0', projet: '-code-a', jour: '2026-12-20', jourFin: '2026-12-21', debut: '2026-12-19 23:30',
    modele: 'gemini-4-carbon', ctxMax: 3000000, sousAgents: 2000000, cout: 18.3, appels: 4, jetons: 5900000,
    entree: 2200000, ecritureCache: null, lectureCache: 2500000, sortie: 1200000, reflexion: null,
    coutSuppose: 9, appelsSansTarif: 0, appelsIncomplets: 1,
  });
  assert.deepEqual([alone.session, alone.projet, alone.cout, alone.sousAgents], ['alone-00', NO_FOLDER, null, 0]);
  // Subagent with no counters: tokens not provided, not 0
  const silent = [step('child-001', '2026-12-20T10:00:00Z', 'gemini-4-carbon', null, null, null)];
  const [session] = makeTables(silent, []).sessions_antigravity;
  assert.deepEqual([session.sousAgents, session.jetons, session.cout, session.appels], [null, null, null, 1]);
  assert.deepEqual(checkAntigravity(compute(silent, []), makeTables(silent, [])).anomalies, []);
});

test('sessions: max context across replies with known context only, null if none', () => {
  const ctxMax = (...contexts) => makeTables(contexts.map(([input, read], i) => (
    step('parent-01', `2026-12-20T10:00:0${i}Z`, 'gemini-4-carbon', input, read, 1)
  )), []).sessions_antigravity[0].ctxMax;
  assert.equal(ctxMax([500, null]), null);
  assert.equal(ctxMax([null, 500]), null);
  // 900k input, unknown cache read: size is unknown even though it exceeds the others
  assert.equal(ctxMax([100, 200], [900_000, null], [50, 0]), 300);
  assert.equal(ctxMax([0, 0]), 0);
});

test('compactions: separate, excluded from total; no tokens provided -> null', () => {
  assert.deepEqual(makeTables().compactages_antigravity, [
    { jour: '2026-12-20', appels: 1, jetons: 10, entree: 7, ecritureCache: null, lectureCache: null, sortie: 3,
      reflexion: null },
    { jour: '2026-12-21', appels: 1, jetons: null, entree: null, ecritureCache: null, lectureCache: null, sortie: null,
      reflexion: null },
  ]);
  assert.deepEqual(compute(RESPONSES, []).total, compute().total);
});

test('same result regardless of archive order; no replies -> empty tables, no anomaly', () => {
  // Same second as the previous reply: timestamp alone is not enough to order them
  const responses = [...RESPONSES, { ...RESPONSES[4], conversation: 'other-001', modele: 'gemini-4-neon-low' }];
  const reversed = compute([...responses].reverse(), [...COMPACTIONS].reverse());
  assert.equal(JSON.stringify(reversed), JSON.stringify(compute(responses)));
  const empty = makeTables([], []);
  const { reglages_antigravity: settings, ...replyTables } = empty;
  assert.ok(Object.values(replyTables).every(rows => rows.length === 0));
  assert.equal(settings.length, 1);
  assert.deepEqual(checkAntigravity(compute([], []), empty), { anomalies: [], toVerify: [] });
});

test('checks: clean on valid computation, except the unpriced model in toVerify', () => {
  assert.deepEqual(checkAntigravity(compute(), makeTables(), ['other-id']), {
    anomalies: [], toVerify: ['Antigravity: 1 unpriced reply(ies), unknown cost: unknown-model'],
  });
});

const QUOTA = {
  quota: 'gemini', pct: 40, remise: '2026-12-27T16:00:00.000Z', debut: '2026-12-20T16:00:00.000Z',
  vuLe: '2026-12-22T09:00:00.000Z',
};
test('quotas: exported as read; duplicate, impossible % or dates reported', () => {
  const anomalies = (...quotas) => {
    const data = { ...compute(), quotas };
    const t = buildAntigravityTables(data);
    assert.deepEqual(t.quotas_antigravity, quotas);
    return checkAntigravity(data, t).anomalies.join('\n');
  };
  assert.equal(anomalies(), '');
  // Unknown dates, and window dated a few minutes after reading (lagging PC clock): allowed
  assert.equal(anomalies(QUOTA, { ...QUOTA, quota: '3p', remise: null, debut: null }), '');
  assert.equal(anomalies({ ...QUOTA, debut: '2026-12-22T09:20:00.000Z' }), '');
  assert.match(anomalies(QUOTA, QUOTA), /duplicate quota entry/);
  // Same quota read twice with another figure: still a duplicate
  assert.match(anomalies(QUOTA, { ...QUOTA, pct: 20 }), /duplicate quota entry/);
  assert.match(anomalies({ ...QUOTA, pct: 101 }), /quota gemini: 101%/);
  assert.match(anomalies({ ...QUOTA, pct: null }), /pct = null/);
  assert.match(anomalies({ ...QUOTA, debut: '2026-12-23T09:00:00.000Z' }), /counter started/);
  // Exact limits: 100% and one hour are still allowed
  assert.equal(anomalies({ ...QUOTA, pct: 100, debut: '2026-12-22T10:00:00.000Z' }), '');
  assert.match(anomalies({ ...QUOTA, pct: 100.01 }), /quota gemini: 100\.01%/);
  assert.match(anomalies({ ...QUOTA, debut: '2026-12-22T10:00:00.001Z' }), /counter started/);
});

test('checks: every fault is caught', () => {
  const breakCases = [
    [t => { t.jours_antigravity[0].cout += 0.01; }, /sum of cout in "jours_antigravity"/],
    [t => { t.projets_antigravity.pop(); }, /sum of appels in "projets_antigravity"/],
    [t => { t.projets_antigravity[0].jetons++; }, /sum of jetons in "projets_antigravity"/],
    [t => { t.modeles_antigravity[0].sortie++; }, /sum of sortie in "modeles_antigravity"/],
    // 0 instead of "not provided"
    [t => { t.sessions_antigravity[0].reflexion = 0; }, /sum of reflexion in "sessions_antigravity" = 0 != total null/],
    [t => { t.compactages_antigravity[0].entree = 8; }, /sum of entree in "compactages_antigravity"/],
    [t => { t.jours_antigravity[0].jetons = NaN; }, /jours_antigravity\[0\]\.jetons = NaN/],
    [t => { t.jours_antigravity[0].jetons = Infinity; }, /jours_antigravity\[0\]\.jetons = Infinity/],
    [t => { t.jours_antigravity[0].jour = undefined; }, /jours_antigravity\[0\]\.jour = undefined/],
    [t => { t.jours_antigravity[0].coutSuppose = -1; }, /coutSuppose = -1/],
    [t => { t.projets_antigravity[0].projet = null; }, /projet = null/],
    [t => { t.heures_antigravity[0].heure = 24; }, /heures_antigravity\[0\]\.heure = 24/],
    [t => { t.heures_antigravity[0].heure = -1; }, /heures_antigravity\[0\]\.heure = -1/],
    [t => { t.heures_antigravity[0].heure = 1.5; }, /heures_antigravity\[0\]\.heure = 1\.5/],
    [t => { t.heures_antigravity[1].appels++; }, /2026-12-20, gemini-4-carbon: hour sum of appels = 3 != 2/],
    [t => { t.heures_antigravity[3].reflexion = 0; }, /claude-opus-5-5: hour sum of reflexion = 0 != null/],
    [t => { t.modeles_antigravity[0].coutLecture = 1; },
      /detail 2026-12-20, gemini-4-hydrogen-tiered: types = \$10/],
    // Unknown total cost: no part may carry a figure
    [t => { t.modeles_antigravity[3].coutSortie = 0; }, /unknown-model: types = \$0 != cost \$null/],
    [t => { t.modeles_antigravity[3].cout = 0; }, /unknown-model: types = \$0 != cost \$0/],
    [t => { t.modeles_antigravity[1]['250k+']--; }, /gemini-4-carbon: context sizes = 1 != 2 calls/],
    [t => { delete t.modeles_antigravity[1].sansContexte; }, /gemini-4-carbon: context sizes = NaN/],
    // Grand totals ok, but an hour filed under the wrong day or wrong model
    [t => { t.heures_antigravity[1].jour = '2026-12-21'; },
      /2026-12-21, gemini-4-carbon: no row in "modeles_/],
    [t => { t.heures_antigravity[0].modele = 'gemini-4-carbon'; },
      /2026-12-20, gemini-4-carbon: hour sum of cout = 15\.9 != 6\.9/],
    [t => { t.heures_antigravity[0].jour = '2026-12-21'; },
      /2026-12-20, gemini-4-hydrogen-tiered: no row in "heures_antigravity"/],
  ];
  for (const [fault, expected] of breakCases) {
    const t = makeTables();
    fault(t);
    assert.match(checkAntigravity(compute(), t).anomalies.join('\n'), expected);
  }
  const mixed = checkAntigravity(compute(), makeTables(), ['parent-0']).anomalies;
  assert.match(mixed.join(), /1 session\(s\) counted in both/);
  const both = checkAntigravity(compute(), makeTables(), ['parent-0', 'alone-00', 'other-id']).anomalies;
  assert.match(both.join(), /2 session\(s\) counted in both/);
});

const COST_PARTS = ['coutEntree', 'coutEcriture', 'coutLecture', 'coutSortie'];
const TOKEN_FIGURES = ['appels', 'jetons', 'entree', 'ecritureCache', 'lectureCache', 'sortie', 'reflexion'];
const FIGURES = [...TOKEN_FIGURES, 'cout', 'coutSuppose', 'appelsSansTarif', 'appelsIncomplets'];
// Written out rather than imported from the code: a figure dropped there by mistake must fail here
const CHECKED = {
  jours: FIGURES, projets: FIGURES, heures: FIGURES, sessions: FIGURES,
  modeles: [...FIGURES, ...COST_PARTS, ...SIZES],
  compactages: TOKEN_FIGURES,
};
test('checks: one wrong figure is caught in every table, for every column that has a total', () => {
  for (const [name, fields] of Object.entries(CHECKED)) {
    for (const field of fields) {
      const t = makeTables(), [row] = t[`${name}_antigravity`];
      row[field] = (row[field] ?? 0) + 1;
      const { anomalies } = checkAntigravity(compute(), t);
      const reported = start => anomalies.some(a => a.startsWith(start));
      assert.ok(reported(`sum of ${field} in "${name}_antigravity" = `), `${name}.${field}: ${anomalies}`);
      if (COST_PARTS.includes(field)) assert.ok(reported('detail 2026-12-20, gemini-4-hydrogen-tiered: types'), field);
      // Hours and models also check each other, day by day
      if (['heures', 'modeles'].includes(name) && FIGURES.includes(field)) {
        assert.ok(reported(`2026-12-20, gemini-4-hydrogen-tiered: hour sum of ${field} = `), `${name}.${field}`);
      }
    }
  }
});

test('checks: a missing column makes its sum unknown, never a silent pass', () => {
  for (const name of ['jours', 'projets', 'heures', 'sessions', 'modeles']) {
    const t = makeTables();
    delete t[`${name}_antigravity`][0].cout;
    const { anomalies } = checkAntigravity(compute(), t);
    assert.ok(anomalies.some(a => a.startsWith(`sum of cout in "${name}_antigravity" = NaN != total 18.3`)), name);
  }
});

test('checks: rows left in a table whose total has no reply', () => {
  const { compactages_antigravity: extra } = makeTables();
  const t = { ...makeTables(RESPONSES, []), compactages_antigravity: extra };
  assert.ok(checkAntigravity(compute(RESPONSES, []), t).anomalies
    .includes('sum of appels in "compactages_antigravity" = 2 != total 0'));
});

test('checks: null is refused wherever a value is always known', () => {
  const counts = ['appels', 'coutSuppose', 'appelsSansTarif', 'appelsIncomplets'];
  const neverNull = {
    jours: ['jour', ...counts], projets: ['jour', 'projet', ...counts], heures: ['jour', 'heure', ...counts],
    modeles: ['jour', ...counts, ...SIZES], sessions: ['session', 'projet', 'jour', 'jourFin', ...counts],
    compactages: ['jour', 'appels'], quotas: ['quota', 'pct', 'vuLe'],
  };
  const data = { ...compute(), quotas: [QUOTA] };
  for (const [name, fields] of Object.entries(neverNull)) {
    for (const field of fields) {
      const t = buildAntigravityTables(data);
      t[`${name}_antigravity`][0][field] = null;
      const { anomalies } = checkAntigravity(data, t);
      assert.ok(anomalies.includes(`${name}_antigravity[0].${field} = null`), `${name}.${field}`);
    }
  }
});

test('checks: an invalid value is caught in every table, even without any total', () => {
  const data = { ...compute(), quotas: [QUOTA] };
  for (const name of Object.keys(buildAntigravityTables(data))) {
    const t = buildAntigravityTables(data), [field] = Object.keys(t[name][0]);
    t[name][0][field] = NaN;
    assert.ok(checkAntigravity(data, t).anomalies.includes(`${name}[0].${field} = NaN`), name);
  }
});

test('checks: an empty or missing table is caught when there are replies', () => {
  for (const name of Object.keys(CHECKED)) {
    const calls = name === 'compactages' ? 2 : 5;
    for (const empty of [t => { t[`${name}_antigravity`] = []; }, t => { delete t[`${name}_antigravity`]; }]) {
      const t = makeTables();
      empty(t);
      const { anomalies } = checkAntigravity(compute(), t);
      assert.ok(anomalies.includes(`sum of appels in "${name}_antigravity" = null != total ${calls}`), name);
    }
  }
});

test('checks: cost margin is a few millionths of a dollar, no more', () => {
  const costs = (field, gap) => {
    const t = makeTables();
    t.modeles_antigravity[0][field] += gap;
    return checkAntigravity(compute(), t).anomalies.join('\n');
  };
  assert.equal(costs('coutEntree', 1e-6), '');
  // 1.50 + 7.50 = $9, and ten millionths too many
  assert.match(costs('coutEntree', 1e-5), /sum of coutEntree in "modeles_antigravity"/);
  assert.match(costs('coutEntree', 1e-5),
    /detail 2026-12-20, gemini-4-hydrogen-tiered: types = \$9\.00001 != cost \$9/);
  for (const name of ['jours', 'projets', 'modeles', 'heures', 'sessions']) {
    for (const field of ['cout', 'coutSuppose', ...(name === 'modeles' ? COST_PARTS : [])]) {
      const t = makeTables();
      t[`${name}_antigravity`][0][field] += 1e-5;
      const start = `sum of ${field} in "${name}_antigravity" = `;
      assert.ok(checkAntigravity(compute(), t).anomalies.some(a => a.startsWith(start)), `${name}.${field}`);
    }
  }
  assert.match(costs('cout', 1e-5), /2026-12-20, gemini-4-hydrogen-tiered: hour sum of cout = 9 != 9\.00001/);
});

test('checks: model not provided, allowed and named in the messages', () => {
  const data = compute([step('parent-01', '2026-12-20T10:00:00Z', null, 10, 20, 30)], []);
  const t = buildAntigravityTables(data);
  assert.deepEqual(checkAntigravity(data, t), {
    anomalies: [], toVerify: ['Antigravity: 1 unpriced reply(ies), unknown cost: model not provided'],
  });
  const twoUnknown = ['unknown-a', 'unknown-b'].map(model => step('parent-01', '2026-12-20T10:00:00Z', model, 1, 2, 3));
  assert.deepEqual(checkAntigravity(compute(twoUnknown, []), makeTables(twoUnknown, [])).toVerify,
    ['Antigravity: 2 unpriced reply(ies), unknown cost: unknown-a, unknown-b']);
  t.modeles_antigravity[0]['0-50k'] = 0;
  t.heures_antigravity[0].sortie = 31;
  const { anomalies } = checkAntigravity(data, t);
  assert.ok(anomalies.includes('detail 2026-12-20, model not provided: context sizes = 0 != 1 calls'));
  assert.ok(anomalies.includes('2026-12-20, model not provided: hour sum of sortie = 31 != 30'));
});

test('unpriced cache write (Helium from 2027-01-12): counted as incomplete, no anomaly (#209)', () => {
  const withWrite = (ts, modele, entree, lectureCache, sortie, ecritureCache) => ({
    ...step('parent-01', ts, modele, entree, lectureCache, sortie), ecritureCache,
  });
  const checkCase = (responses, compactions = []) => {
    const data = compute(responses, compactions);
    const t = buildAntigravityTables(data);
    assert.deepEqual(checkAntigravity(data, t).anomalies, []);
    return { data, t };
  };
  const mainTables = ['jours', 'projets', 'modeles', 'heures', 'sessions'];

  // 1. Helium post-Jan 12 with ecritureCache > 0 and 3 known counters: incomplete everywhere, 1 unpriced write
  const c1 = checkCase([withWrite('2027-02-01T10:00:00Z', 'gemini-helium-high', 1000, 2000, 500, 5000)]);
  assert.equal(c1.data.total.appelsIncomplets, 1);
  assert.equal(c1.data.ecrituresSansTarif, 1);
  for (const name of mainTables) {
    assert.equal(c1.t[`${name}_antigravity`][0].appelsIncomplets, 1, name);
  }

  // 2. Helium post-Jan 12 with only ecritureCache > 0: cost null (never 0), incomplete, 1 unpriced write
  const c2 = checkCase([withWrite('2027-02-01T11:00:00Z', 'gemini-helium-high', null, null, null, 5000)]);
  assert.equal(c2.data.total.cout, null);
  assert.equal(c2.data.total.appelsIncomplets, 1);
  assert.equal(c2.data.ecrituresSansTarif, 1);

  // 3. Helium post-Jan 12 with ecritureCache === 0: 0 tokens written still costs $0, known
  const c3 = checkCase([withWrite('2027-02-01T12:00:00Z', 'gemini-helium-high', 1000, 2000, 500, 0)]);
  assert.equal(c3.data.total.appelsIncomplets, 0);
  assert.equal(c3.data.ecrituresSansTarif, 0);
  assert.equal(c3.data.total.coutEcriture, 0);

  // 4. Helium before 2027-01-12 with ecritureCache > 0: free write, known
  const c4 = checkCase([withWrite('2027-01-11T23:59:59Z', 'gemini-helium-high', 1000, 2000, 500, 5000)]);
  assert.equal(c4.data.total.appelsIncomplets, 0);
  assert.equal(c4.data.ecrituresSansTarif, 0);
  assert.equal(c4.data.total.coutEcriture, 0);

  // 5. Unknown model (unpriced: true) and compaction (CHECKPOINT): never counted in incomplete / ecrituresSansTarif
  const c5 = checkCase(
    [withWrite('2027-02-01T10:00:00Z', 'unknown-model', 10, 20, 30, 5000)],
    [withWrite('2027-02-01T10:05:00Z', null, 10, 20, 30, 500)],
  );
  assert.equal(c5.data.total.appelsSansTarif, 1);
  assert.equal(c5.data.total.appelsIncomplets, 0);
  assert.equal(c5.data.ecrituresSansTarif, 0);
  assert.equal(c5.data.compactages.appelsIncomplets, 0);
});
