// Says which rows and fields differ between two versions of the exported files, for the failure messages of
// fingerprints.test.mjs: "heures.json changed" alone invites accepting a wrong figure without looking.
const MAX_ROWS = 10;
const MAX_FIELDS = 8;
/**
 * Columns that say what a row is about, as opposed to its figures. Only the leading ones count: "sessions" also has a
 * day and a model, but after the session id, as plain values.
 */
const IDENTITY = new Set([
  'key', 'value', 'jour', 'semaine', 'mois', 'heure', 'moment', 'date', 'quand', 'debut', 'type', 'modele', 'projet',
  'session', 'tranche', 'fil', 'cause', 'quota', 'releve',
]);

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const show = v => (v === undefined ? '(absent)' : JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Nested objects become dotted fields: { a: { b: 1 } } -> [['a.b', 1]]. A name with a dot is quoted ("Opus 5.5"). */
const flatten = (value, prefix = '') => Object.entries(value).flatMap(([name, v]) => {
  const field = prefix + (name.includes('.') ? JSON.stringify(name) : name);
  return isObject(v) && Object.keys(v).length ? flatten(v, `${field}.`) : [[field, v]];
});

const holdsObjects = value => isObject(value) && Object.values(value).every(isObject);
/** One row per array item; one per key for objects that only hold objects (on both sides); else the value itself. */
function toRows(value, byKey) {
  if (Array.isArray(value)) return value.map(v => (isObject(v) ? v : { value: v }));
  if (!isObject(value)) return [{ value }];
  return byKey ? Object.entries(value).map(([key, v]) => ({ key, ...v })) : [value];
}

const labelOf = (row, columns) => columns
  .map(column => `${column}=${typeof row[column] === 'string' ? row[column] : show(row[column])}`).join(', ');

/** Fewest leading identity columns that tell rows apart on both sides; all of them if some rows share them all. */
function identityOf(before, after) {
  const columns = Object.keys(before[0] ?? after[0] ?? {});
  const end = columns.findIndex(column => !IDENTITY.has(column));
  const leading = end < 0 ? columns : columns.slice(0, end);
  const unique = (rows, key) => new Set(rows.map(row => labelOf(row, key))).size === rows.length;
  const sizes = leading.map((_, i) => leading.slice(0, i + 1));
  return sizes.find(key => unique(before, key) && unique(after, key)) ?? leading;
}

const groupBy = (items, keyOf) => items.reduce((groups, item) => {
  const key = keyOf(item);
  return groups.set(key, [...(groups.get(key) ?? []), item]);
}, new Map());

const movedFields = (a, b) => [...new Set([...a.fields.keys(), ...b.fields.keys()])]
  .filter(field => !same(a.fields.get(field), b.fields.get(field)));

/**
 * Pairs the rows of both versions: identical ones first, then those with the same identity, the most alike first.
 * Never by position: one row added or removed would shift the others and put its figures on a neighbour.
 */
function pairRows(before, after) {
  const key = before.length === 1 && after.length === 1 ? [] : identityOf(before, after);
  const [old, current] = [before, after].map(rows => {
    const items = rows.map((row, index) => ({ index, fields: new Map(flatten(row)), label: labelOf(row, key) }));
    // Rows sharing an identity are all numbered, in the order of their own version
    for (const twins of groupBy(items, item => item.label).values()) {
      twins.forEach((item, i) => { item.name = twins.length > 1 ? `${item.label || 'row'} #${i + 1}` : item.label; });
    }
    return items;
  });
  const pairs = [], left = new Set(old), right = new Set(current);
  const pair = (a, b) => { pairs.push([a, b]); left.delete(a); right.delete(b); };
  const textOf = item => JSON.stringify([...item.fields].sort(([a], [b]) => (a < b ? -1 : 1)));
  const identical = groupBy(current, textOf);
  for (const a of old) {
    const b = identical.get(textOf(a))?.shift();
    if (b) pair(a, b);
  }
  const rest = groupBy([...right], item => item.label);
  for (const [label, rows] of groupBy([...left], item => item.label)) {
    const candidates = rows.flatMap(a => (rest.get(label) ?? []).map(b => ({ a, b, gap: movedFields(a, b).length })));
    for (const { a, b } of candidates.sort((x, y) => x.gap - y.gap)) if (left.has(a) && right.has(b)) pair(a, b);
  }
  return { pairs: pairs.sort(([a], [b]) => a.index - b.index), removed: [...left], added: [...right] };
}

const limited = (items, max, separator, what) => [
  ...items.slice(0, max), ...(items.length > max ? [`… and ${items.length - max} more ${what}`] : []),
].join(separator);

function describeFile(name, before, after) {
  const byKey = holdsObjects(before) && holdsObjects(after);
  const old = toRows(before, byKey), { pairs, removed, added } = pairRows(old, toRows(after, byKey));
  const changed = [], fieldCounts = new Map();
  for (const [a, b] of pairs) {
    const moved = movedFields(a, b);
    if (!moved.length) continue;
    for (const field of moved) fieldCounts.set(field, (fieldCounts.get(field) ?? 0) + 1);
    const details = moved.map(field => `${field} ${show(a.fields.get(field))} -> ${show(b.fields.get(field))}`);
    changed.push(`  ${a.name ? `${a.name}: ` : ''}${limited(details, MAX_FIELDS, ', ', 'fields')}`);
  }
  const whole = (sign, { fields }) => (
    `  ${sign} ${limited([...fields].map(([field, v]) => `${field} ${show(v)}`), MAX_FIELDS, ', ', 'fields')}`);
  const reordered = pairs.some(([, b], i) => i > 0 && b.index < pairs[i - 1][1].index);
  if (!changed.length && !removed.length && !added.length)
    return [`${name}: same values, ${reordered ? 'rows' : 'columns'} in another order`];
  const counts = { changed: changed.length, removed: removed.length, added: added.length };
  const summary = Object.entries(counts).filter(([, count]) => count).map(([what, count]) => `${count} ${what}`);
  const fields = [...fieldCounts].map(([field, count]) => `${field} (${count})`);
  return [
    `${name}: of ${old.length} row(s), ${summary.join(', ')}`
      + (fields.length ? `; fields: ${limited(fields, 2 * MAX_FIELDS, ', ', 'fields')}` : '')
      + (reordered ? '; rows also in another order' : ''),
    // Cut one by one: a long list of removed rows must not hide the added ones
    ...Object.entries({
      changed, removed: removed.map(row => whole('-', row)), added: added.map(row => whole('+', row)),
    }).filter(([, rows]) => rows.length)
      .map(([what, rows]) => limited(rows, MAX_ROWS, '\n', `${what} rows`).replace(/\n…/, '\n  …')),
  ];
}

/**
 * Lists the differences between two sets of exported files.
 * @param {Object} before parsed content by file name
 * @param {Object} after parsed content by file name
 * @returns {string} readable list, empty if nothing differs
 */
export function describeChanges(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(name => {
    if (!(name in after)) return [`${name}: file missing`];
    if (!(name in before)) return [`${name}: new file`];
    return same(before[name], after[name]) ? [] : describeFile(name, before[name], after[name]);
  }).join('\n');
}
