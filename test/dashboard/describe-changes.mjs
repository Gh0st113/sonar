// Says which rows and fields differ between two versions of the exported files, for the failure messages of
// fingerprints.test.mjs: "heures.json changed" alone invites accepting a wrong figure without looking.
const MAX_ROWS = 10;
const MAX_FIELDS = 8;
/** Leading columns tried as the identity of a row: day, hour and model at most, the next ones are figures. */
const MAX_KEY = 3;

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const show = v => (v === undefined ? '(absent)' : JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Nested objects become dotted fields: { a: { b: 1 } } -> [['a.b', 1]]. */
const flatten = (value, prefix = '') => Object.entries(value).flatMap(([field, v]) => (
  isObject(v) && Object.keys(v).length ? flatten(v, `${prefix}${field}.`) : [[prefix + field, v]]
));

/** One row per array item; one per key for an object that only holds objects; else the object itself. */
function toRows(value) {
  if (Array.isArray(value)) return value.map(v => (isObject(v) ? v : { value: v }));
  if (!isObject(value)) return [{ value }];
  const entries = Object.entries(value);
  return entries.length && entries.every(([, v]) => isObject(v)) ? entries.map(([key, v]) => ({ key, ...v })) : [value];
}

const labelOf = (row, columns) => columns.map(column => `${column}=${row[column]}`).join(', ');

/**
 * Names rows by their first columns rather than by position: one row added would otherwise shift all the next ones.
 * Rows that share these columns are numbered.
 */
function identify(before, after) {
  if (before.length === 1 && after.length === 1) return [before, after].map(rows => new Map([['', rows[0]]]));
  const columns = Object.keys(before[0] ?? after[0] ?? {});
  const unique = (rows, key) => new Set(rows.map(row => labelOf(row, key))).size === rows.length;
  let key = columns.slice(0, 1);
  for (let size = 1; size <= MAX_KEY; size++) {
    const candidate = columns.slice(0, size);
    if (unique(before, candidate) && unique(after, candidate)) {
      key = candidate;
      break;
    }
  }
  return [before, after].map(rows => {
    const seen = new Map();
    return new Map(rows.map(row => {
      const label = labelOf(row, key), count = (seen.get(label) ?? 0) + 1;
      seen.set(label, count);
      return [count > 1 ? `${label} #${count}` : label, row];
    }));
  });
}

const limited = (items, max, separator, what) => [
  ...items.slice(0, max), ...(items.length > max ? [`… and ${items.length - max} more ${what}`] : []),
].join(separator);

function describeFile(name, before, after) {
  const [old, current] = identify(toRows(before), toRows(after));
  const rows = [], fieldCounts = new Map();
  const counts = { changed: 0, added: 0, removed: 0 };
  const fieldsOf = row => limited(flatten(row).map(([field, v]) => `${field} ${show(v)}`), MAX_FIELDS, ', ', 'fields');
  for (const [label, row] of old) {
    if (!current.has(label)) {
      counts.removed++;
      rows.push(`  - ${fieldsOf(row)}`);
      continue;
    }
    const was = new Map(flatten(row)), is = new Map(flatten(current.get(label)));
    const moved = [...new Set([...was.keys(), ...is.keys()])].filter(field => !same(was.get(field), is.get(field)));
    if (!moved.length) continue;
    counts.changed++;
    for (const field of moved) fieldCounts.set(field, (fieldCounts.get(field) ?? 0) + 1);
    const details = moved.map(field => `${field} ${show(was.get(field))} -> ${show(is.get(field))}`);
    rows.push(`  ${label ? `${label}: ` : ''}${limited(details, MAX_FIELDS, ', ', 'fields')}`);
  }
  for (const [label, row] of current) {
    if (old.has(label)) continue;
    counts.added++;
    rows.push(`  + ${fieldsOf(row)}`);
  }
  if (!rows.length) return [`${name}: same values, but rows or columns are in another order`];
  const fields = [...fieldCounts].map(([field, count]) => `${field} (${count})`);
  const summary = Object.entries(counts).filter(([, count]) => count).map(([what, count]) => `${count} ${what}`);
  return [
    `${name}: of ${old.size} row(s), ${summary.join(', ')}`
      + (fields.length ? `; fields: ${limited(fields, 2 * MAX_FIELDS, ', ', 'fields')}` : ''),
    limited(rows, MAX_ROWS, '\n', 'rows').replace(/\n…/, '\n  …'),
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
