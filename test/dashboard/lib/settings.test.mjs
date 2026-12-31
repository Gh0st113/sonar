// Tests for settings validators (plan #5): node --test lib/settings.test.mjs
// Pure: no data or config.local.json needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { posix } from 'node:path';
import {
  parseCycle, parseResets, parsePlans, parseCache, parseContextGoal, parseGaps, parseTimeZone, DEFAULT_TIMEZONE,
  parseUpdateTimeout, parsePromotions, parseFableCredits, parseAntigravity, UPDATE_TIMEOUT_DEFAULT,
  DEFAULT_CYCLE, legacyNames, chooseDataDir, makeProjectName, CLAUDE_DESKTOP_SCRATCH_NAME,
  chooseBase, CLONE_MARKERS, sonarRoot,
} from '../../../plugin/dashboard/lib/settings.mjs';
import * as week from '../../../plugin/dashboard/lib/week.mjs';
import { createCycle } from '../../../plugin/dashboard/lib/week.mjs';

test('parseContextGoal (#16): default, whole percentages accepted, clear rejections', () => {
  assert.deepEqual(parseContextGoal(undefined), { maxShare: 0.5 });
  assert.deepEqual(parseContextGoal({}), { maxShare: 0.5 });
  assert.deepEqual(parseContextGoal({ maxShare: 0.4 }), { maxShare: 0.4 });
  assert.deepEqual(parseContextGoal({ maxShare: 0.29 }), { maxShare: 0.29 }, '0.29 * 100 is not an exact integer');
  assert.deepEqual(parseContextGoal({ maxShare: 1 }), { maxShare: 1 });
  assert.deepEqual(parseContextGoal({ maxShare: 0.01 }), { maxShare: 0.01 });
  for (const v of [0, -0.1, 1.5, 0.375, 1e-11, '0.4', null, NaN])
    assert.throws(() => parseContextGoal({ maxShare: v }), /maxShare/, JSON.stringify(v));
  assert.throws(() => parseContextGoal(0.4), /must be an object/);
  assert.throws(() => parseContextGoal([]), /must be an object/);
  assert.throws(() => parseContextGoal({ maxShare: 0.4, threshold: 100000 }), /unknown field "threshold"/);
});

const defaultStart = createCycle(parseCycle(undefined)).weekStart;
const cycleStart = value => createCycle(parseCycle(value)).weekStart;

test('parseCycle: same function from settings.mjs and week.mjs (canonical API)', () => {
  assert.equal(week.parseCycle, parseCycle);
  assert.equal(week.DEFAULT_CYCLE, DEFAULT_CYCLE);
});

test('parseResets: invalid entries rejected with errors', () => {
  const invalid = [
    [{ when: '2026-11-03 21:00', type: 'hebdo' }],                                    // space instead of T
    [{ when: '2026-11-03T21:00', type: 'hebdo' }],                                    // missing Z
    [{ when: '2026-11-03T21:00Z', type: '5h' }],                                      // unknown type
    [{ when: '2026-11-03T21:00Z', type: 'hebdo', place: 'x' }],                       // extra field
    [{ when: '2026-11-03T21:00Z', type: 'hebdo' }, { when: '2026-11-03T21:00Z', type: 'hebdo' }], // duplicate
    [{ when: '2026-11-03T21:00Z', type: 'fable' }, { when: '2026-11-03T21:00Z', type: 'fable' }], // duplicate fable
  ];
  for (const v of invalid) assert.throws(() => parseResets(v, defaultStart), Error, JSON.stringify(v));
  // "all" (#134) already splits everything: rejected alongside another type at the same instant, in either order
  for (const type of ['hebdo', 'fable']) {
    const pair = [{ when: '2026-11-03T21:00Z', type }, { when: '2026-11-03T21:00Z', type: 'all' }];
    assert.throws(() => parseResets(pair, defaultStart), /"all" already splits all counters/);
    assert.throws(() => parseResets([...pair].reverse(), defaultStart), /"all" already splits all counters/);
  }
  assert.throws(() => parseResets([{ when: '2026-11-03T21:00:00Z', type: 'hebdo' }], defaultStart), /"when"/,
    'seconds rejected');
  assert.throws(() => parseResets([{ when: '2026-02-31T21:00Z', type: 'hebdo' }], defaultStart), /"when"/,
    'impossible date');
});

test('parseResets: legacy form -> same weeks map, empty exact list', () => {
  assert.deepEqual(parseResets({ '2026-01-04': 'night of 3 to 4' }, defaultStart),
    { weeks: { '2026-01-04': 'night of 3 to 4' }, exact: [] });
});

test('parseResets: legacy form, keys and values validated (#53)', () => {
  assert.throws(() => parseResets({ '2026-1-4': 'x' }, defaultStart), /real date YYYY-MM-DD/, 'key shape');
  assert.throws(() => parseResets({ '2026-02-31': 'x' }, defaultStart), /real date YYYY-MM-DD/, 'impossible day');
  assert.throws(
    () => parseResets({ '2026-01-05': 'x' }, defaultStart),
    /not a cycle week start.*2026-01-04/,
    'Monday with Sunday cycle',
  );
  assert.throws(() => parseResets({ '2026-01-04': 3 }, defaultStart), /value must be a string/, 'non-string value');
  // Week start follows the cycle: Monday accepted with a Monday cycle, Sunday rejected
  const monday = cycleStart({ day: 'monday', hourUTC: '08:00' });
  assert.deepEqual(parseResets({ '2026-01-05': 'x' }, monday).weeks, { '2026-01-05': 'x' });
  assert.throws(() => parseResets({ '2026-01-04': 'x' }, monday), /not a cycle week start/);
  // Late reset hour: the day is still accepted
  assert.deepEqual(
    parseResets({ '2026-01-04': 'x' }, cycleStart({ day: 'sunday', hourUTC: '23:59' })).weeks,
    { '2026-01-04': 'x' },
  );
  assert.deepEqual(parseResets({}, defaultStart), { weeks: {}, exact: [] });
});

test('parseResets: new form -> empty weeks, reset week assigned by cycle', () => {
  const v = [{ when: '2026-11-03T21:00Z', type: 'hebdo', note: 'test' }];
  const r = parseResets(v, defaultStart);
  assert.deepEqual(r.weeks, {});
  assert.equal(r.exact.length, 1);
  assert.equal(r.exact[0].week, '2026-11-01'); // Sunday 10:00 UTC: week starts on the 1st
  assert.equal(r.exact[0].when, Date.parse('2026-11-03T21:00Z'));
  assert.equal(r.exact[0].note, 'test');
  assert.equal(parseResets(v, cycleStart({ day: 'monday', hourUTC: '08:00' })).exact[0].week, '2026-11-02');
  assert.equal(parseResets([{ when: '2026-11-01T09:00Z', type: 'hebdo' }], defaultStart).exact[0].week, '2026-10-25');
});

test('parseResets (#134): type "all" accepted, including alongside another type at a different instant', () => {
  const { exact } = parseResets([
    { when: '2026-11-03T21:00Z', type: 'all', note: 'button' }, { when: '2026-11-03T21:01Z', type: 'fable' },
  ], defaultStart);
  assert.deepEqual(exact.map(p => [p.type, p.note, p.week]), [['all', 'button', '2026-11-01'],
    ['fable', '', '2026-11-01']]);
});

test('parseResets: optional note, absent -> empty; empty list -> empty', () => {
  assert.equal(parseResets([{ when: '2026-11-03T21:00Z', type: 'hebdo' }], defaultStart).exact[0].note, '');
  assert.deepEqual(parseResets(undefined, defaultStart), { weeks: {}, exact: [] });
  assert.deepEqual(parseResets([], defaultStart), { weeks: {}, exact: [] });
});

// ---- Manually declared plans (plans / forfaits key, plan #2) ----
const plansOf = (value, cyc = parseCycle(undefined)) => parsePlans(value, cyc, createCycle(cyc).weekStart);
const weekOf = (date, cyc) => plansOf({ [date]: 'Pro' }, cyc)[0].week;

test('parsePlans: omitted or empty -> empty list', () => {
  assert.deepEqual(plansOf(undefined), []);
  assert.deepEqual(plansOf({}), []);
});

test('parsePlans: reset day falls into the new week regardless of cycle hour', () => {
  assert.equal(weekOf('2026-11-01', parseCycle(undefined)), '2026-11-01'); // Sunday 10:00 (default)
  assert.equal(weekOf('2026-10-31', parseCycle(undefined)), '2026-10-25'); // Saturday: previous week
  // After UTC noon
  assert.equal(weekOf('2026-11-01', parseCycle({ day: 'sunday', hourUTC: '18:00' })), '2026-11-01');
  assert.equal(weekOf('2026-11-02', parseCycle({ day: 'monday', hourUTC: '08:00' })), '2026-11-02'); // Monday 08:00
  // Sunday: previous week
  assert.equal(weekOf('2026-11-01', parseCycle({ day: 'monday', hourUTC: '08:00' })), '2026-10-26');
  assert.equal(weekOf('2026-11-03', parseCycle(undefined)), '2026-11-01'); // Tuesday: containing week
});

test('parsePlans: sorted by date, changed true only when label changes', () => {
  const r = plansOf({ '2026-11-08': 'Max 5x', '2026-11-01': 'Pro', '2026-11-15': ' max 5X ' });
  assert.deepEqual(r.map(e => e.date), ['2026-11-01', '2026-11-08', '2026-11-15']);
  assert.deepEqual(r.map(e => e.changed), [false, true, false]);
  assert.deepEqual(r[0], { date: '2026-11-01', week: '2026-11-01', plan: 'Pro', changed: false });
});

test('parsePlans: surrounding spaces trimmed, "Pro" then "pro" = no change', () => {
  const r = plansOf({ '2026-11-01': '  Pro  ', '2026-11-08': ' pro ' });
  assert.equal(r[0].plan, 'Pro');
  assert.equal(r[1].changed, false);
});

test('parsePlans: generic labels accepted (letters from any language, digits, . + -)', () => {
  const r = plansOf({
    '2026-11-01': 'Team Premium', '2026-11-08': 'Équipe', '2026-11-15': 'Max 5x', '2026-11-22': 'Ultra+',
  });
  assert.deepEqual(r.map(e => e.plan), ['Team Premium', 'Équipe', 'Max 5x', 'Ultra+']);
});

test('parsePlans: invalid entries -> error (fail closed)', () => {
  const invalid = [
    [[], 'object'], [null, 'object'], ['Pro', 'object'], [3, 'object'],
    [{ '2026-13-01': 'Pro' }, 'unreadable'], [{ '2026-1-5': 'Pro' }, 'unreadable'],
    [{ '2026-02-30': 'Pro' }, 'unreadable'],
    [{ '2026-11-01': '' }, 'empty'], [{ '2026-11-01': '   ' }, 'empty'],
    [{ '2026-11-01': 'a'.repeat(41) }, '40 characters'],
    [{ '2026-11-01': 3 }, 'string'],
    [{ '2026-11-01': 'Pro (50 %)' }, 'disallowed characters'],
    [{ '2026-11-01': 'Pro', '2026-11-03': 'Max 5x' }, 'same week'],
  ];
  for (const [v, pattern] of invalid) assert.throws(() => plansOf(v), new RegExp(pattern), JSON.stringify(v));
  assert.doesNotThrow(() => plansOf({ '2026-11-01': 'a'.repeat(40) }));
});

test('parsePlans: length counted in code points (not UTF-16 units): 21 astral letters accepted', () => {
  assert.equal(plansOf({ '2026-11-01': '𐐀'.repeat(21) })[0].plan, '𐐀'.repeat(21));
  assert.throws(() => plansOf({ '2026-11-01': '𐐀'.repeat(41) }), /40 characters/);
});

test('chooseBase: clone mode per marker, package mode without markers, CONSO_TOKENS_DIR takes precedence', () => {
  const base = (present, env) => chooseBase({
    here: '/code', home: '/me', env, exists: p => present.includes(p),
  });
  for (const n of ['.git', 'config.local.json', 'donnees'])
    assert.deepEqual(base([`/code/${n}`]), { mode: 'clone', base: '/code', forced: false });
  assert.deepEqual(base([]), { mode: 'package', base: '/me/.conso-tokens', forced: false });
  assert.deepEqual(base([], { CONSO_TOKENS_DIR: '/elsewhere' }),
    { mode: 'package', base: '/elsewhere', forced: true });
  assert.deepEqual(base(['/code/.git'], { CONSO_TOKENS_DIR: '/elsewhere' }),
    { mode: 'clone', base: '/elsewhere', forced: true });
  assert.deepEqual(base([], { CONSO_TOKENS_DIR: '   ' }),
    { mode: 'package', base: '/me/.conso-tokens', forced: false });
});

test('CLONE_MARKERS: data/ is not included (a stray data/ in a package does not switch to clone mode)', () => {
  assert.ok(!CLONE_MARKERS.includes('data'));
  assert.ok(CLONE_MARKERS.includes('donnees'));
  assert.equal(chooseBase({ here: '/pkg', home: '/me', env: {}, exists: p => p === '/pkg/data' }).mode, 'package');
});

test('sonarRoot: sonar clone or worktree only, not node_modules or an installed plugin', () => {
  const root = (here, present) => sonarRoot({ here, join: posix.join, exists: p => present.includes(p) });
  const manifest = '/sonar/plugin/.claude-plugin/plugin.json';
  assert.equal(root('/sonar/plugin/dashboard', [manifest, '/sonar/.git']), '/sonar');
  assert.equal(root('/sonar/plugin/dashboard', [manifest]), null);
  assert.equal(root('/sonar/plugin/dashboard', ['/sonar/.git']), null);
  assert.equal(root('/project/node_modules/conso-tokens', ['/project/.git']), null);
});

test('chooseBase: a sonar repo counts as clone; CONSO_TOKENS_SONAR=1 overrides every marker', () => {
  const repo = ['/s/plugin/.claude-plugin/plugin.json', '/s/.git'];
  const base = (present, env) => chooseBase({
    here: '/s/plugin/dashboard', home: '/me', env, join: posix.join, exists: p => present.includes(p),
  });
  assert.deepEqual(base(repo), { mode: 'clone', base: '/s/plugin/dashboard', forced: false });
  for (const present of [repo, ...CLONE_MARKERS.map(n => [`/s/plugin/dashboard/${n}`])]) {
    assert.deepEqual(base(present, { CONSO_TOKENS_SONAR: '1' }),
      { mode: 'package', base: '/me/.conso-tokens', forced: false });
    assert.equal(base(present, { CONSO_TOKENS_SONAR: '0' }).mode, 'clone');
  }
  assert.deepEqual(base(repo, { CONSO_TOKENS_SONAR: '1', CONSO_TOKENS_DIR: '/elsewhere' }),
    { mode: 'package', base: '/elsewhere', forced: true });
});

test('chooseBase: CONSO_TOKENS_DIR starting with ~/ expanded, relative path rejected (depends on cwd)', () => {
  const base = env => chooseBase({ here: '/code', home: '/me', env, exists: () => false }).base;
  assert.equal(base({ CONSO_TOKENS_DIR: '~/alt' }), '/me/alt');
  assert.equal(base({ CONSO_TOKENS_DIR: '~' }), '/me');
  assert.equal(base({ CONSO_TOKENS_DIR: 'C:/alt' }), 'C:/alt');
  for (const v of ['data', './data', '../data', 'C:alt', '~other'])
    assert.throws(() => base({ CONSO_TOKENS_DIR: v }), /absolute path/);
});

// ---- Bilingual config keys (lot 1): each setting can use its English name or legacy French name, never both ----
const LEGACY = {
  dossierDonnees: '~/conso-tokens-donnees', renommerProjets: [['project-to-hide', 'hidden']],
  remiseAZero: { jour: 'monday', heureUTC: '08:00' },
  resets: [{ quand: '2026-01-06T19:30Z', type: 'hebdo', note: 'test' }], forfaits: { '2026-01-04': 'Pro' },
  trous: [['2026-01-10', '2026-01-12', 'lost']],
  motifProjet: '^Documents-(.*)$',
};
const CANONICAL = {
  dataDir: '~/conso-tokens-donnees', renameProjects: [['project-to-hide', 'hidden']],
  weeklyReset: { day: 'monday', hourUTC: '08:00' },
  resets: [{ when: '2026-01-06T19:30Z', type: 'hebdo', note: 'test' }], plans: { '2026-01-04': 'Pro' },
  gaps: [['2026-01-10', '2026-01-12', 'lost']],
  projectPattern: '^Documents-(.*)$',
};
const ENGLISH = {
  ...CANONICAL,
  resets: [{ when: '2026-01-06T19:30Z', type: 'weekly', note: 'test' }],
};

test('legacyNames: legacy French and English configs both normalize to canonical English keys', () => {
  assert.deepEqual(legacyNames(LEGACY), CANONICAL);
  assert.deepEqual(legacyNames(ENGLISH), CANONICAL);
  assert.deepEqual(legacyNames(CANONICAL), CANONICAL);
  assert.deepEqual(legacyNames({}), {});
});

test('legacyNames: mixing across different keys is allowed (day + heureUTC, plans + when)', () => {
  const r = legacyNames({
    weeklyReset: { day: 'monday', heureUTC: '08:00' },
    resets: [{ when: '2026-01-06T19:30Z', type: 'hebdo' }],
  });
  assert.deepEqual(r.weeklyReset, { day: 'monday', hourUTC: '08:00' });
  assert.deepEqual(r.resets, [{ when: '2026-01-06T19:30Z', type: 'hebdo' }]);
});

test('legacyNames: type "weekly" becomes "hebdo" and "fable" stays "fable"', () => {
  const r = legacyNames({
    resets: [
      { when: '2026-11-03T21:00Z', type: 'weekly' },
      { quand: '2026-11-10T21:00Z', type: 'hebdo' },
      { when: '2026-11-11T14:30Z', type: 'fable', note: 'Fable reset' },
      // A weekly reset and a Fable reset at the same instant target distinct counters: allowed
      { when: '2026-11-10T21:00Z', type: 'fable' },
    ],
  });
  assert.deepEqual(r.resets.map(e => e.type), ['hebdo', 'hebdo', 'fable', 'fable']);
  const parsed = parseResets(r.resets, defaultStart);
  assert.equal(parsed.exact.length, 4);
  assert.equal(parsed.exact[2].type, 'fable');
  assert.equal(parsed.exact[2].week, '2026-11-08');
  assert.equal(parseResets(legacyNames(ENGLISH).resets, defaultStart).exact[0].note, 'test');
});

test('legacyNames: same setting given under both names -> error (same value or not)', () => {
  const duplicates = [
    { dataDir: 'a', dossierDonnees: 'a' }, { weeklyReset: {}, remiseAZero: {} },
    { projectPattern: 'x', motifProjet: 'x' },
    { renameProjects: [], renommerProjets: [] }, { plans: {}, forfaits: {} }, { gaps: [], trous: [] },
    { weeklyReset: { day: 'monday', jour: 'monday' } }, { weeklyReset: { hourUTC: '08:00', heureUTC: '08:00' } },
    { resets: [{ when: '2026-11-03T21:00Z', quand: '2026-11-03T21:00Z', type: 'hebdo' }] },
  ];
  for (const c of duplicates) assert.throws(() => legacyNames(c), /two names/, JSON.stringify(c));
});

test('legacyNames: legacy object form of resets (date -> when) left unchanged', () => {
  assert.deepEqual(legacyNames({ resets: { '2026-01-04': 'night' } }), { resets: { '2026-01-04': 'night' } });
});

// ---- Default data folder without explicit path (lot 1) ----
test('chooseDataDir: neither -> data; donnees only -> donnees (older install); data only -> data', () => {
  const dir = present => chooseDataDir({
    base: '/base', exists: p => present.includes(p), join: (a, b) => `${a}/${b}`,
  });
  assert.equal(dir([]), 'data');
  assert.equal(dir(['/base/donnees']), 'donnees');
  assert.equal(dir(['/base/data']), 'data');
});

test('chooseDataDir: both data and donnees present -> error naming both', () => {
  assert.throws(
    () => chooseDataDir({ base: '/base', exists: () => true, join: (a, b) => `${a}/${b}` }),
    /"data" and "donnees"/,
  );
});

test('parseCache: defaults, partial overrides, clear rejections', () => {
  assert.deepEqual(parseCache(undefined),
    { main: { ttl: 'auto', minWrite: 20000 }, subagents: { ttl: 'auto', minWrite: 10000 } });
  assert.deepEqual(parseCache({ subagents: { ttl: '1h' } }),
    { main: { ttl: 'auto', minWrite: 20000 }, subagents: { ttl: '1h', minWrite: 10000 } });
  assert.deepEqual(parseCache({ main: { minWrite: 5000 } }).main, { ttl: 'auto', minWrite: 5000 });
  assert.throws(() => parseCache([]), /must be an object/);
  assert.throws(() => parseCache({ principal: {} }), /unknown key "principal"/);
  assert.throws(() => parseCache({ main: { ttl: '30m' } }), /main\.ttl/);
  assert.throws(() => parseCache({ main: { minWrite: 0 } }), /main\.minWrite/);
  assert.throws(() => parseCache({ subagents: { duree: '5m' } }), /unknown field "duree"/);
});

test('makeProjectName (#69): Claude Desktop scratch grouped by default, overridable and idempotent', () => {
  const name = makeProjectName({ home: 'C:\\Users\\me' });
  const scratchCases = [
    'C--Users-me-AppData-Local-Claude-Data-claude_1-scratch-workspaces-1af4-scratch-2026-11-20-abcdef',
    'AppData-Local-Claude-Data-claude-1-scratch-workspaces-1af4-scratch-2026-11-20-abcdef',
    'C--Users-me-AppData-Roaming-Claude-scratch-workspaces-1af4',
    '-Users-me-Library-Application-Support-Claude-scratch-workspaces-1af4',
    '-home-me--config-Claude-scratch-workspaces-1af4',
    'C--Users-me-AppData-Local-Temp-claude-1234-scratchpad',
    'AppData-Local-Temp-claude-1234-scratchpad',
    '-tmp-claude-1000-home-me-project-scratchpad',
    '-private-tmp-claude-501-scratchpad',
  ];
  for (const key of scratchCases) {
    assert.equal(name(key), CLAUDE_DESKTOP_SCRATCH_NAME, key);
    assert.equal(name(name(key)), CLAUDE_DESKTOP_SCRATCH_NAME, `idempotency: ${key}`);
  }
  // A real user folder containing "scratchpad" outside Temp/tmp-claude is not grouped
  assert.equal(name('C--Users-me-Documents-my-scratchpad'), 'Documents-my-scratchpad');
  // Same for "scratch-workspaces" outside Claude Desktop app folder (even under a "claude" parent)
  assert.equal(name('C--Users-me-Documents-scratch-workspaces-notes'), 'Documents-scratch-workspaces-notes');
  assert.equal(name('C--Users-me-Documents-claude-Code-scratch-workspaces'),
    'Documents-claude-Code-scratch-workspaces');
  assert.equal(name('C--Users-me--claude-scratch-workspaces'), '-claude-scratch-workspaces');
  assert.equal(
    makeProjectName({ home: 'C:\\Users\\claude' })('C--Users-claude-Documents-scratch-workspaces-notes'),
    'Documents-scratch-workspaces-notes',
  );
  assert.equal(
    makeProjectName({ home: '/Users/temp' })('-Users-temp-claude-scratchpad'),
    'claude-scratchpad',
  );
  assert.equal(name('C--Users-me-Documents-Code-project--claude-worktrees-wt1'), 'Documents-Code-project');
  assert.equal(name('Documents-Code-project'), 'Documents-Code-project');

  // Precedence: renameProjects then projectPattern always override default grouping
  const withRename = makeProjectName({
    home: 'C:\\Users\\me',
    rename: [[/scratch-workspaces/i, 'My drafts'], [/.*/, 'All']],
  });
  assert.equal(withRename(scratchCases[0]), 'My drafts');
  assert.equal(withRename('Cowork'), 'Cowork');

  const withPattern = makeProjectName({
    home: 'C:\\Users\\me',
    pattern: /scratch-(\d{4}-\d{2}-\d{2})-[0-9a-f]+$/i,
  });
  assert.equal(withPattern(scratchCases[0]), '2026-11-20');
  assert.equal(withPattern('2026-11-20'), '2026-11-20');
  assert.equal(withPattern(scratchCases[3]), CLAUDE_DESKTOP_SCRATCH_NAME);
});

test('parseGaps (#96): real calendar dates, year bounds, start <= end, string reason', () => {
  assert.deepEqual(parseGaps(undefined), []);
  assert.deepEqual(parseGaps([]), []);
  const valid = [
    ['2026-01-10', '2026-01-12', 'lost logs'],
    ['2024-02-29', '2024-02-29', 'leap year'],
  ];
  assert.deepEqual(parseGaps(valid, 2027), valid);

  const invalid = [
    [null, /list/],
    ['2026-01-10', /list/],
    [['2026-01-10'], /triplet/],
    [[['2026-01-10', '2026-01-12']], /triplet/],
    [[['2026-01-10', '2026-01-12', 'a', 'b']], /triplet/],
    [[['2026-02-30', '2026-03-01', 'February']], /real date/],
    [[['2026-02-29', '2026-03-01', 'not leap year']], /real date/],
    [[['2026-13-01', '2026-13-02', 'month 13']], /real date/],
    [[['2026-1-10', '2026-01-12', 'format']], /real date/],
    [[['not-a-date', '2026-01-12', 'text']], /real date/],
    [[['1999-12-31', '2026-01-12', 'low year']], /year/],
    [[['2026-01-01', '2099-01-01', 'typo']], /year/],
    [[['2026-01-15', '2026-01-10', 'reversed']], /after end/],
    [[['2026-01-10', '2026-01-12', 42]], /reason/],
    [[['2026-01-10', '2026-01-12', null]], /reason/],
  ];
  for (const [input, pattern] of invalid) {
    assert.throws(() => parseGaps(input, 2027), pattern, JSON.stringify(input));
  }
  // Without explicit maxYear: 2099 is still rejected
  assert.throws(() => parseGaps([['2026-01-01', '2099-01-01', 'typo']]), /year/);
});

test('parsePromotions (#134): omitted -> empty; ms bounds, fable true by default, sorted, contiguous allowed', () => {
  assert.deepEqual(parsePromotions(undefined), []);
  assert.deepEqual(parsePromotions([]), []);
  const holiday = {
    start: '2026-12-21T19:00Z', end: '2027-01-04T00:00Z', multiplier: 2, fable: false, note: 'Noël 2026',
  };
  const before = { start: '2026-12-20T19:00Z', end: '2026-12-21T19:00Z', multiplier: 1.5 };
  assert.deepEqual(parsePromotions([holiday, before]), [
    { debut: Date.UTC(2026, 11, 20, 19), fin: Date.UTC(2026, 11, 21, 19), multiplicateur: 1.5, fable: true, note: '' },
    {
      debut: Date.UTC(2026, 11, 21, 19), fin: Date.UTC(2027, 0, 4),
      multiplicateur: 2, fable: false, note: 'Noël 2026',
    },
  ]);
});

test('parsePromotions (#134): every invalid entry -> error naming the field', () => {
  const ok = { start: '2026-12-21T19:00Z', end: '2027-01-04T00:00Z', multiplier: 2 };
  const cases = [
    [null, /list/], [{}, /list/], [[null], /object/], [[[ok]], /object/],
    [[{ ...ok, debut: 'x' }], /unknown field "debut"/],
    [[{ ...ok, start: '2026-12-21 19:00' }], /"start"/], [[{ ...ok, end: '2027-02-31T00:00Z' }], /"end"/],
    [[{ ...ok, start: undefined }], /"start"/],
    [[{ ...ok, end: ok.start }], /must be after/],
    ...[1, 0, -2, 11, NaN, Infinity, '2', undefined].map(multiplier => [[{ ...ok, multiplier }], /"multiplier"/]),
    [[{ ...ok, fable: 'no' }], /"fable"/], [[{ ...ok, fable: null }], /"fable"/],
    [[{ ...ok, note: 3 }], /"note"/], [[{ ...ok, note: 'a'.repeat(41) }], /"note"/],
    [[{ ...ok, note: '<b>' }], /"note"/],
    [[ok, { ...ok, start: '2027-01-03T23:59Z', end: '2027-01-05T00:00Z' }], /overlaps/],
  ];
  for (const [value, message] of cases) assert.throws(() => parsePromotions(value), message, JSON.stringify(value));
});

test('parseTimeZone (#98): default, valid IANA zones, case normalization, and clear rejections', () => {
  assert.equal(DEFAULT_TIMEZONE, 'Europe/Paris');
  assert.equal(parseTimeZone(undefined), 'Europe/Paris');
  assert.equal(parseTimeZone('America/New_York'), 'America/New_York');
  assert.equal(parseTimeZone('Asia/Tokyo'), 'Asia/Tokyo');
  assert.equal(parseTimeZone('UTC'), 'UTC');
  assert.equal(parseTimeZone('europe/paris'), 'Europe/Paris');
  assert.equal(parseTimeZone('  america/new_york  '), 'America/New_York');
  // A valid IANA alias (e.g. Asia/Kathmandu -> Asia/Katmandu depending on ICU) is accepted and normalized
  assert.equal(parseTimeZone('asia/kathmandu'), parseTimeZone('Asia/Kathmandu'));

  for (const v of ['', '   ', null, 42, {}, []]) {
    assert.throws(() => parseTimeZone(v), /non-empty IANA time zone/, JSON.stringify(v));
  }
  for (const v of ['Mars/Olympus', 'Europe/Unknown', 'Paris']) {
    assert.throws(() => parseTimeZone(v), /unknown IANA time zone/, JSON.stringify(v));
  }
});

test('parseUpdateTimeout (#92): default 120, bounds 5..3600, and clear rejections', () => {
  assert.equal(UPDATE_TIMEOUT_DEFAULT, 120);
  assert.equal(parseUpdateTimeout(undefined), 120);
  assert.equal(parseUpdateTimeout(5), 5);
  assert.equal(parseUpdateTimeout(120), 120);
  assert.equal(parseUpdateTimeout(3600), 3600);
  for (const v of [4, 3601, 0, -1, 12.5, '120', null, NaN, true, {}]) {
    assert.throws(() => parseUpdateTimeout(v), /integer between 5 and 3600/, JSON.stringify(v));
  }
});

test('parseFableCredits (#135): omitted -> empty; optional end, sorted, contiguous periods accepted', () => {
  assert.deepEqual(parseFableCredits(undefined), []);
  assert.deepEqual(parseFableCredits([]), []);
  const summer = { start: '2026-07-20T06:59Z', end: '2026-11-09T18:00Z' };
  assert.deepEqual(parseFableCredits([{ start: '2026-11-17T08:00Z' }, summer]), [
    { debut: Date.UTC(2026, 6, 20, 6, 59), fin: Date.UTC(2026, 10, 9, 18) },
    { debut: Date.UTC(2026, 10, 17, 8), fin: null },
  ]);
  assert.equal(parseFableCredits([summer, { start: summer.end }]).length, 2);
});

test('parseFableCredits (#135): every invalid entry -> error naming the field', () => {
  const ok = { start: '2026-11-17T08:00Z', end: '2026-12-01T00:00Z' };
  const cases = [
    [null, /list/], [true, /list/], [{}, /list/], [[null], /object/], [[[ok]], /object/],
    [[{ ...ok, since: 'x' }], /unknown field "since"/],
    [[{ end: ok.end }], /"start"/], [[{ ...ok, start: '2026-11-17' }], /"start"/],
    [[{ ...ok, end: null }], /"end"/], [[{ ...ok, end: ok.start }], /must be after/],
    [[ok, { start: '2026-11-30T23:59Z' }], /2026-11-30T23:59Z overlaps/],
    // Open-ended period followed by another: the first has no end, so they necessarily overlap
    [[{ start: ok.start }, { start: '2026-12-25T00:00Z' }], /2026-12-25T00:00Z overlaps/],
  ];
  for (const [value, message] of cases) assert.throws(() => parseFableCredits(value), message, JSON.stringify(value));
});

test('parseAntigravity (#130): off by default, strict boolean, clear rejections', () => {
  assert.deepEqual(parseAntigravity(undefined), { enabled: false });
  assert.deepEqual(parseAntigravity({ enabled: false }), { enabled: false });
  assert.deepEqual(parseAntigravity({ enabled: true }), { enabled: true });
  for (const v of [null, true, 'true', 1, []]) assert.throws(() => parseAntigravity(v), /object/, JSON.stringify(v));
  for (const v of [{}, { enabled: 'true' }, { enabled: 1 }, { enabled: null }]) {
    assert.throws(() => parseAntigravity(v), /"enabled" must be true or false/, JSON.stringify(v));
  }
  assert.throws(() => parseAntigravity({ enabled: true, actif: true }), /unknown field "actif"/);
});
