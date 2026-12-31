// Claude Code source (#152): export tables -> shared-page tables, matching the shape of Antigravity's tables.
// An unpriced model is stored as $0 in the export: here its cost becomes null ("unknown") so it never looks free.
// DOM-free module, testable directly under Node.
import { claudeTables, prepareSessions } from './antigravity.js';
import { registerKnownModels } from './models.js';

const COSTS = ['cout', 'coutEntree', 'coutEcriture', 'coutLecture', 'coutSortie'];
const isUnpriced = r => r.sansTarif === true || r.sansTarif === 'true';

function prepareRow(r) {
  const unpriced = isUnpriced(r);
  const costs = unpriced ? Object.fromEntries(COSTS.filter(c => c in r).map(c => [c, null])) : {};
  return { ...r, ...costs, coutSuppose: 0, appelsSansTarif: unpriced ? r.appels : 0, appelsIncomplets: 0 };
}

/**
 * Normalizes a Claude session row: a session mixes several models, so with unpriced replies its cost is partial,
 * or unknown if $0. Older exports (up to 0.14) only know the main model.
 * @param {Object} r raw session row
 * @returns {Object} session row with normalized `cout` and `appelsSansTarif`
 */
function prepareSession(r) {
  const unpricedCalls = r.appelsSansTarif ?? (isUnpriced(r) ? r.appels : 0);
  return { ...r, cout: unpricedCalls > 0 && !r.cout ? null : r.cout, appelsSansTarif: unpricedCalls };
}

/** Counters absent from exports before 0.10: not provided, never 0. */
const NO_DETAIL = {
  semaine: null, entree: null, ecritureCache: null, lectureCache: null, sortie: null,
};

export function claudeView(raw) {
  const tables = claudeTables(raw);
  const derive = (table, fn) => (
    table?.status === 'ok' ? { status: 'ok', data: fn(table.data) } : { status: 'error', data: [] }
  );
  const { details, heures, modeles, sessions, ...others } = tables;
  const result = {
    ...others,
    modeles: details
      ? derive(details, rows => rows.map(prepareRow))
      : derive(modeles, rows => rows.map(r => prepareRow({ ...NO_DETAIL, ...r }))),
    // Absent from an older export: the card explains it, without an error banner
    heures: heures ? derive(heures, rows => rows.map(prepareRow)) : { status: 'missing', data: [] },
    sessions: derive(sessions, rows => prepareSessions(rows.map(prepareSession))),
  };
  registerKnownModels(result);
  return result;
}

/**
 * Detects a table (before 0.10) or columns (up to 0.14) absent from an old Claude export.
 * An empty table has no columns.
 * @param {Object | null | undefined} raw loaded raw tables
 * @returns {boolean} true if the export lacks detail tables or columns
 */
export function missingDetail(raw) {
  const session = raw?.sessions?.data?.[0], folder = raw?.projets?.data?.[0];
  return Object.hasOwn(raw ?? {}, 'modeles') && !Object.hasOwn(raw, 'details')
    || Boolean(session) && !('lectureCache' in session)
    || Boolean(folder) && !('appelsSansTarif' in folder);
}
