// Wording of describe-changes.mjs, on small tables written by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeChanges } from './describe-changes.mjs';

const row = (jour, modele, cout, appels = 1) => ({ jour, modele, cout, appels });
const TABLE = [row('2026-12-18', 'Opus 5.5', 2), row('2026-12-18', 'Haiku 5.5', 1), row('2026-12-19', 'Opus 5.5', 4)];
const describe = (after, before = TABLE) => describeChanges({ 'modeles.json': before }, { 'modeles.json': after });

test('nothing differs: empty text', () => {
  assert.equal(describe(structuredClone(TABLE)), '');
});

test('changed figure: row, field, old and new values, and how many rows per field', () => {
  const after = structuredClone(TABLE);
  after[1].cout = 1.5;
  after[2].cout = null;
  after[2].appels = 2;
  assert.equal(describe(after), [
    'modeles.json: of 3 row(s), 2 changed; fields: cout (2), appels (1)',
    '  jour=2026-12-18, modele=Haiku 5.5: cout 1 -> 1.5',
    '  jour=2026-12-19, modele=Opus 5.5: cout 4 -> null, appels 1 -> 2',
  ].join('\n'));
});

test('row added first or removed: the other rows are not reported', () => {
  assert.equal(describe([row('2026-12-17', 'Opus 5.5', 8), ...TABLE]), [
    'modeles.json: of 3 row(s), 1 added', '  + jour "2026-12-17", modele "Opus 5.5", cout 8, appels 1',
  ].join('\n'));
  assert.equal(describe(TABLE.slice(1)), [
    'modeles.json: of 3 row(s), 1 removed', '  - jour "2026-12-18", modele "Opus 5.5", cout 2, appels 1',
  ].join('\n'));
  assert.match(describe([]), /^modeles\.json: of 3 row\(s\), 3 removed\n/);
  assert.match(describe(TABLE, []), /^modeles\.json: of 0 row\(s\), 3 added\n/);
});

test('column added or removed: shown as absent on the other side, never confused with null', () => {
  const [first] = TABLE, { appels, ...without } = first;
  assert.equal(describe([without], [first]), 'modeles.json: of 1 row(s), 1 changed; fields: appels (1)\n'
    + `  appels ${appels} -> (absent)`);
  assert.match(describe([{ ...first, sortie: null }], [first]), /sortie \(absent\) -> null/);
});

// Two readings of the same minute, as in the 5-hour caps: the percentage is a figure, not an identity
const READINGS = [
  { moment: '19:32', etat: 'projete', pct: 55, plafond: 45.52 },
  { moment: '19:32', etat: 'projete', pct: 56, plafond: 45 },
  { moment: '20:10', etat: 'projete', pct: 60, plafond: 46 },
];
test('rows with the same identity: numbered, and never mistaken for one another', () => {
  const [first, second, third] = READINGS;
  assert.equal(describe([second, third], READINGS), 'modeles.json: of 3 row(s), 1 removed\n'
    + '  - moment "19:32", etat "projete", pct 55, plafond 45.52');
  assert.equal(describe([first, { ...second, pct: 57 }, third], READINGS),
    'modeles.json: of 3 row(s), 1 changed; fields: pct (1)\n  moment=19:32 #2: pct 56 -> 57');
  // Both changed: the closest rows go together
  assert.equal(describe([{ ...second, pct: 58 }, { ...first, pct: 54 }, third], READINGS), [
    'modeles.json: of 3 row(s), 2 changed; fields: pct (2); rows also in another order',
    '  moment=19:32 #1: pct 55 -> 54', '  moment=19:32 #2: pct 56 -> 58',
  ].join('\n'));
  assert.equal(describe([second, first, third], READINGS), 'modeles.json: same values, rows in another order');
  // A row present twice, then once
  assert.match(describe([first], [first, first]), /^modeles\.json: of 2 row\(s\), 1 removed\n {2}- moment "19:32"/);
});

test('changed figure on a row unique by its figures only: changed, not removed and added', () => {
  const [, second] = READINGS;
  assert.equal(describe([{ ...second, pct: 57 }, READINGS[2]], [second, READINGS[2]]),
    'modeles.json: of 2 row(s), 1 changed; fields: pct (1)\n  moment=19:32: pct 56 -> 57');
});

test('table without any identity column: closest rows, named by position', () => {
  const rows = [{ cout: 1, appels: 5 }, { cout: 2, appels: 6 }, { cout: 3, appels: 7 }];
  assert.equal(describe([{ cout: 9, appels: 9 }, rows[0], { ...rows[1], cout: 4 }, rows[2]], rows), [
    'modeles.json: of 3 row(s), 1 changed, 1 added; fields: cout (1)', '  row #2: cout 2 -> 4', '  + cout 9, appels 9',
  ].join('\n'));
});

test('another order: said as such, rows and columns, alone or with a change', () => {
  assert.equal(describe([...TABLE].reverse()), 'modeles.json: same values, rows in another order');
  assert.equal(describe(TABLE.map(({ jour, ...rest }) => ({ ...rest, jour }))),
    'modeles.json: same values, columns in another order');
  const [a, b, c] = TABLE;
  assert.match(describe([c, b, { ...a, cout: 3 }]), /1 changed; fields: cout \(1\); rows also in another order\n/);
});

test('objects: one row per key, nested fields with dots, lists and plain values', () => {
  const changes = (before, after) => describeChanges({ f: before }, { f: after });
  assert.equal(
    changes({ a: { x: { y: 1 } }, b: { x: { y: 1 } } }, { a: { x: { y: 1 } }, b: { x: { y: 2 } } }),
    'f: of 2 row(s), 1 changed; fields: x.y (1)\n  key=b: x.y 1 -> 2',
  );
  assert.equal(changes({ total: 1, pools: [1, 2] }, { total: 1, pools: [1, 3] }),
    'f: of 1 row(s), 1 changed; fields: pools (1)\n  pools [1,2] -> [1,3]');
  assert.equal(changes(['jours', 'mois'], ['jours', 'mois', 'types']), 'f: of 2 row(s), 1 added\n  + value "types"');
  assert.match(changes(4, 5), /value 4 -> 5/);
  assert.match(changes({}, { a: 1 }), /a \(absent\) -> 1/);
});

test('long lists are cut, with the number left out; the count per field stays complete', () => {
  const before = Array.from({ length: 30 }, (_, i) => ({ jour: `day ${i}`, cout: i }));
  const text = describe(before.map(r => ({ ...r, cout: r.cout + 1 })), before);
  assert.match(text, /^modeles\.json: of 30 row\(s\), 30 changed; fields: cout \(30\)\n/);
  assert.match(text, /jour=day 9: cout 9 -> 10\n {2}… and 20 more changed rows$/);
  const wide = value => [Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i}`, value]))];
  assert.match(describe(wide(1), wide(0)), /f7 0 -> 1, … and 4 more fields$/);
});

test('many rows removed: the added ones are still shown', () => {
  const rows = prefix => Array.from({ length: 12 }, (_, i) => ({ jour: `${prefix} ${i}`, cout: i }));
  const text = describe(rows('new'), rows('old'));
  assert.match(text, /- jour "old 9", cout 9\n {2}… and 2 more removed rows\n {2}\+ jour "new 0", cout 0\n/);
});

test('a day written twice: the other days keep their identity', () => {
  const day = (jour, cout, appels) => ({ jour, cout, appels });
  assert.equal(describe(
    [day('2026-12-18', 12, 5), day('2026-12-19', 15, 6), day('2026-12-19', 5, 2)],
    [day('2026-12-18', 10, 5), day('2026-12-19', 20, 8)],
  ), [
    'modeles.json: of 2 row(s), 2 changed, 1 added; fields: cout (2), appels (1)',
    '  jour=2026-12-18: cout 10 -> 12', '  jour=2026-12-19: cout 20 -> 15, appels 8 -> 6',
    '  + jour "2026-12-19", cout 5, appels 2',
  ].join('\n'));
});

test('field names with a dot, and an object that stops holding only objects', () => {
  const changes = (before, after) => describeChanges({ f: before }, { f: after });
  assert.match(changes({ 'a.b': 1, a: { b: 2 } }, { 'a.b': 9, a: { b: 2 } }), /\n {2}"a\.b" 1 -> 9$/);
  const models = { opus: { cout: 10 }, sonnet: { cout: 4 } };
  assert.equal(changes(models, { ...models, total: 14 }),
    'f: of 1 row(s), 1 changed; fields: total (1)\n  total (absent) -> 14');
});

test('missing and new files', () => {
  assert.equal(describeChanges({ a: [], b: [] }, { b: [], c: [] }), 'a: file missing\nc: new file');
});
