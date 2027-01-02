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

test('rows with the same first columns are numbered', () => {
  const before = [{ moment: 'a', pct: 1 }, { moment: 'a', pct: 1 }, { moment: 'b', pct: 3 }];
  const after = structuredClone(before);
  after[1].pct = 2;
  // pct would make these rows unique on one side only: not an identity
  assert.equal(describe(after, before),
    'modeles.json: of 3 row(s), 1 changed; fields: pct (1)\n  moment=a #2: pct 1 -> 2');
});

test('same values in another order: said as such, rows and columns', () => {
  const sentence = 'modeles.json: same values, but rows or columns are in another order';
  assert.equal(describe([...TABLE].reverse()), sentence);
  assert.equal(describe(TABLE.map(({ jour, ...rest }) => ({ ...rest, jour }))), sentence);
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
  assert.match(text, /jour=day 9: cout 9 -> 10\n {2}… and 20 more rows$/);
  const wide = value => [Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i}`, value]))];
  assert.match(describe(wide(1), wide(0)), /f7 0 -> 1, … and 4 more fields$/);
});

test('missing and new files', () => {
  assert.equal(describeChanges({ a: [], b: [] }, { b: [], c: [] }), 'a: file missing\nc: new file');
});
