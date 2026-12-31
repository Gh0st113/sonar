// Antigravity source (#130): displayed source selection and view tables.
// Its figures are never added to Claude Code's: only one source lives in `state.tables` at a time.
// DOM-free module on import, testable directly under Node.
import { UNKNOWN_MODEL } from './models.js';
import { addIsoDays, dataTimeZone, firstDataDay, lastDataDay, parisDayOfMoment } from './data.js';

// In the original selector order
export const SOURCE_NAMES = Object.freeze({ claude: 'Claude Code', antigravity: 'Antigravity' });
export const SOURCES = Object.freeze(Object.keys(SOURCE_NAMES));
export const DEFAULT_SOURCE = 'claude';
const SUFFIX = '_antigravity';
// Excludes "heures", added after 0.8.0: an older export keeps its view
const TABLES = ['jours', 'projets', 'modeles', 'sessions', 'compactages'];

// Same sentinel string as NO_FOLDER in lib/sources/antigravity-folders.mjs (verified by a test)
export const NO_FOLDER = 'Antigravity (sans dossier)';

export const hasAntigravity = raw => TABLES.every(name => Object.hasOwn(raw ?? {}, name + SUFFIX));

// Claude Code tables are always exported, empty if never used
export const presentSources = raw => SOURCES.filter(id => id !== 'antigravity' || hasAntigravity(raw));

// "Displayed tools" in the Settings menu, stored as "antigravity,-claude": selector order, "-" for an unchecked tool.
// Unknown or duplicate tools are ignored; newly added tools append at the end, checked.
export function parseTools(text, known = SOURCES) {
  const tools = [];
  for (const raw of [...String(text ?? '').split(','), ...known]) {
    const checked = !raw.startsWith('-'), id = checked ? raw : raw.slice(1);
    if (known.includes(id) && !tools.some(t => t.id === id)) tools.push({ id, checked });
  }
  return tools;
}

export const serializeTools = tools => tools.map(({ id, checked }) => (checked ? id : `-${id}`)).join(',');

// Selector tools in chosen order. If no checked tool is in the export, ignore the setting without erasing it:
// the page must never end up with nothing to show.
export function visibleTools(tools, present) {
  const available = tools.filter(t => present.includes(t.id)), checked = available.filter(t => t.checked);
  return (checked.length ? checked : available).map(t => t.id);
}

// `shown`: what the checkboxes display, even when the stored setting is ignored
export const toggleTool = (tools, shown, id, checked) => (
  tools.map(t => ({ ...t, checked: t.id === id ? checked : t.checked || shown.includes(t.id) }))
);

// Swap with the visible neighbor: a tool absent from the export is not listed and must not cost a click
export function moveTool(tools, present, id, direction) {
  const visible = tools.filter(t => present.includes(t.id)).map(t => t.id);
  const neighbor = visible[visible.indexOf(id) + direction];
  if (!neighbor) return tools;
  const byId = new Map(tools.map(t => [t.id, t]));
  const swap = { [id]: neighbor, [neighbor]: id };
  return tools.map(t => byId.get(swap[t.id] ?? t.id));
}

// Requested tool on page open, or null if none is set: displayableSource then picks based on data
export function initialSource({ tools, opening, last }) {
  const checked = tools.filter(t => t.checked).map(t => t.id);
  if (opening === 'premier') return checked[0] ?? null;
  return checked.includes(last) ? last : null;
}

const isTableOf = (id, name) => name.endsWith(SUFFIX) === (id === 'antigravity');

// An errored table counts: switching to the other tool would hide the error banner
export const hasData = (id, raw) => Object.entries(raw ?? {}).some(([name, table]) => (
  isTableOf(id, name) && (table?.status === 'error' || (name.startsWith('jours') && table?.data?.length > 0))
));

// Actually displayable source: the stored choice may point to a disabled or unchecked source. Without a choice,
// pick the first tool that has data so non-Claude-Code users do not land on an empty page.
export function displayableSource(wanted, raw, tools = parseTools()) {
  const shown = visibleTools(tools, presentSources(raw));
  if (shown.includes(wanted)) return wanted;
  return shown.find(id => hasData(id, raw)) ?? shown[0];
}

// Claude view: strips Antigravity tables so nothing (days, years, errors) can depend on them
export const claudeTables = raw => Object.fromEntries(
  Object.entries(raw ?? {}).filter(([name]) => !name.endsWith(SUFFIX)),
);

// True if the source to display has at least one readable table, ignoring the other source's tables
// and Antigravity's read timestamp table, which holds no replies
export function readableSource(wanted, raw, tools) {
  const source = displayableSource(wanted, raw, tools);
  return Object.entries(raw ?? {}).some(([name, table]) => (
    isTableOf(source, name) && name !== `reglages${SUFFIX}` && table?.status === 'ok'
  ));
}

// Export predating per-type cost and context sizes. An empty table has no columns: that is not an old export,
// and Refresh would not change it.
export function antigravityMissingDetail(raw) {
  const table = raw?.[`modeles${SUFFIX}`];
  return table?.status === 'ok' && table.data.length > 0 && !('sansContexte' in table.data[0]);
}

const withModel = rows => rows.map(r => ({ ...r, modele: r.modele ?? UNKNOWN_MODEL }));

// Subagent share of session tokens: 0 with no subagents, null if either counter is missing
function subagentShare({ sousAgents, jetons }) {
  if (sousAgents === 0) return 0;
  return sousAgents == null || !jetons ? null : sousAgents / jetons;
}

// Shared by both sources. totalJetons: sort key for the "Tokens" column
export const prepareSessions = rows => withModel(rows).map(r => ({
  ...r,
  partiel: r.cout != null && (r.appelsSansTarif > 0 || r.appelsIncomplets > 0),
  partSousAgents: subagentShare(r),
  totalJetons: r.jetons,
}));

// Monday of the week: each Antigravity quota has its own reset, and its date can shift.
// Chart weeks therefore follow the calendar.
const mondayOf = day => addIsoDays(day, -((new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7));

// Weeks and months from first to last day, including empty ones (Claude Code's come from its export).
// Just like Claude Code, weeks extend up to the read date ('' means unknown).
function weeksAndMonths(tables) {
  const first = firstDataDay(tables), last = lastDataDay(tables);
  if (!first) return { semaines: [], mois: [] };
  const semaines = [], mois = new Set();
  const readDay = parisDayOfMoment(tables.reglages.data[0]?.genereLe, dataTimeZone(tables));
  const end = readDay > last ? readDay : last;
  for (let start = mondayOf(first); start <= end; start = addIsoDays(start, 7)) semaines.push({ debut: start });
  for (let day = first; day <= last; day = addIsoDays(day, 1)) mois.add(day.slice(0, 7));
  return { semaines, mois: [...mois].map(m => ({ mois: m })) };
}

// Calendar time zone (shared by both sources) and Antigravity's own read timestamp: null for exports predating it,
// never Claude Code's. Copied because the Claude view reads the same table. An unreadable table stays errored.
function prepareSettings(raw) {
  const { status = 'missing', data = [] } = raw?.reglages ?? {}, own = raw?.[`reglages${SUFFIX}`];
  const row = { ...data[0], genereLe: own?.data?.[0]?.genereLe ?? null };
  return { status: own?.status === 'error' ? 'error' : status, data: [row] };
}

// Export tables -> view tables, under their unsuffixed names. An errored table stays errored.
export function antigravityView(raw) {
  const derive = (name, fn = rows => rows) => {
    const table = raw?.[name + SUFFIX];
    return table?.status === 'ok' ? { status: 'ok', data: fn(table.data) } : { status: 'error', data: [] };
  };
  const tables = {
    reglages: prepareSettings(raw),
    jours: derive('jours'),
    projets: derive('projets'),
    modeles: derive('modeles', rows => withModel(rows).map(r => ({ ...r, semaine: mondayOf(r.jour) }))),
    // Absent from a 0.8.0 export: the card explains it, without an error banner
    heures: Object.hasOwn(raw ?? {}, `heures${SUFFIX}`)
      ? derive('heures', withModel) : { status: 'missing', data: [] },
    sessions: derive('sessions', prepareSessions),
    compactages: derive('compactages'),
    // Absent from a 0.12.0 export: the card explains it, without an error banner
    quotas: Object.hasOwn(raw ?? {}, `quotas${SUFFIX}`) ? derive('quotas') : { status: 'missing', data: [] },
  };
  const { semaines, mois } = weeksAndMonths(tables);
  return { ...tables, semaines: { status: 'ok', data: semaines }, mois: { status: 'ok', data: mois } };
}
