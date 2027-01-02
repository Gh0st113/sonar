// Antigravity view of the page (#130): source selection, null vs 0, rounding, labels, anonymous mode and CSV.
// Run: node --test
import './clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NO_FOLDER as EXPORT_NO_FOLDER } from '../../plugin/dashboard/lib/sources/antigravity-folders.mjs';
import { LANGUAGES, shortDay, longDay } from '../../plugin/dashboard/page/glossary.js';
import { labels } from '../../plugin/dashboard/page/labels.js';
import {
  NO_FOLDER, toggleTool, moveTool, antigravityMissingDetail, serializeTools, parseTools, visibleTools,
  initialSource, displayableSource, claudeTables, antigravityView,
} from '../../plugin/dashboard/page/antigravity.js';
import {
  UNKNOWN_MODEL, compareModels, modelElement, modelLegend, modelName, registerKnownModels,
} from '../../plugin/dashboard/page/models.js';
import {
  computeKeyFigures, computeContext, computeFolders, computeHours, computeModels, computeQuality,
  computeSummary, computeTrends, computeTypes, buildHoursCsv, buildDaysCsv, buildSessionsCsv,
  viewRange, readSessions, sessionNotes,
} from '../../plugin/dashboard/page/view-calc.js';
import { filterSessions } from '../../plugin/dashboard/page/charts-calc.js';
import { VIEW_DRAWS } from '../../plugin/dashboard/page/charts-view.js';
import {
  state, ctx, hasBatchError, loadData, selectAnonymous, selectHoursGrain, selectTools, selectOpening,
  selectSource, selectUnit,
} from '../../plugin/dashboard/page/app.js';
import { sessionsInPeriod } from '../../plugin/dashboard/page/data.js';
import { Node, createDocument } from './test-dom.mjs';

const ok = data => ({ status: 'ok', data });
// Row of an "..._antigravity" table: cache write and reasoning never provided, as in real exports
const row = fields => ({
  cout: 1, appels: 1, jetons: 100, entree: 10, ecritureCache: null, lectureCache: 80, sortie: 10, reflexion: null,
  coutSuppose: 0, appelsSansTarif: 0, appelsIncomplets: 0, ...fields,
});
const UNPRICED = { cout: null, appels: 3, appelsSansTarif: 3 };
const session = fields => row({
  session: 'a1', projet: 'commun', jour: '2026-12-10', jourFin: '2026-12-10', debut: '2026-12-10 09:00',
  modele: 'gemini-4-carbon', ctxMax: 90, sousAgents: 0, ...fields,
});

// Replies per hour: [day, hour, fields]
const hours = (...rows) => ok(rows.map(([jour, heure, fields]) => (
  row({ jour, heure, modele: 'gemini-4-carbon', ...fields })
)));

const claude = () => ({
  reglages: ok([{ jourNum: 0, heureUTC: '10:00', timeZone: 'Europe/Paris' }]),
  jours: ok([{ jour: '2026-12-01', cout: 40, jetons: 900, appels: 5 }]),
  semaines: ok([{ debut: '2026-11-29', cout: 40, jetons: 900, appels: 5, opus55: 40, jopus55: 900 }]),
  modeles: ok([{ jour: '2026-12-01', modele: 'Opus 5.5', cout: 40, jetons: 900, appels: 5 }]),
  contexte: ok([]),
  projets: ok([
    { jour: '2026-12-01', projet: 'claude-seul', cout: 30, jetons: 500 },
    { jour: '2026-12-01', projet: 'commun', cout: 10, jetons: 400 },
  ]),
  sessions: ok([]),
});
const antigravity = () => ({
  jours_antigravity: ok([
    row({ jour: '2025-12-30' }),
    row({ jour: '2026-12-10', cout: 0.4, coutSuppose: 0.1, appelsIncomplets: 1 }),
    row({ jour: '2026-12-13', ...UNPRICED }),
  ]),
  projets_antigravity: ok([
    row({ jour: '2026-12-10', projet: 'anti-secret', cout: 9 }),
    row({ jour: '2026-12-10', projet: 'commun' }),
    row({ jour: '2026-12-13', projet: NO_FOLDER, ...UNPRICED }),
  ]),
  modeles_antigravity: ok([
    row({ jour: '2026-12-10', modele: 'claude-opus-5-5', cout: 0.1 }),
    row({ jour: '2026-12-10', modele: 'gemini-4-hydrogen-tiered', cout: 0.3, coutSuppose: 0.1 }),
    row({ jour: '2026-12-13', modele: 'gemini-9-inconnu', ...UNPRICED }),
  ]),
  sessions_antigravity: ok([
    session({ cout: 0.123456, sousAgents: null, ctxMax: null, appelsIncomplets: 1 }),
    session({ session: 'b2', projet: 'anti-secret', modele: 'gemini-9-inconnu', jetons: null, ...UNPRICED }),
    session({ session: 'c3', projet: NO_FOLDER, coutSuppose: 1 }),
  ]),
  compactages_antigravity: ok([{ jour: '2026-12-10', appels: 2, jetons: 5000 }]),
  heures_antigravity: hours(['2026-12-10', 9, { cout: 0.4 }], ['2026-12-13', 23, UNPRICED]),
});
const both = () => ({ ...claude(), ...antigravity() });

const setLang = code => {
  state.lang = code;
  labels.lang = code;
  labels.formats = LANGUAGES[code];
};

// Page loaded with these tables, without a real DOM; state and globals are restored afterward
async function withPage(raw, fields, fn) {
  const prevState = { ...state };
  const prevDoc = globalThis.document;
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, writable: true,
    value: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
  });
  const selector = new Node('span');
  selector.hidden = true;
  globalThis.document = {
    ...createDocument(sel => (sel === '[data-sources]' ? [selector] : [])),
    documentElement: {}, getElementById: () => null, querySelector: () => null,
  };
  try {
    Object.assign(state, { period: 'tout', unit: 'usd', anonymous: false, ...fields });
    setLang(fields?.lang ?? 'fr');
    const load = tables => loadData({ loadBatchFn: async () => tables });
    await load(raw);
    await fn({ storage, selector, load });
  } finally {
    registerKnownModels(null);
    globalThis.document = prevDoc;
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete globalThis.localStorage;
    Object.assign(state, prevState);
    setLang('fr');
  }
}
const ANTIGRAVITY = { wantedSource: 'antigravity' };
const withView = (fn, { raw = both(), ...fields } = {}) => withPage(raw, { ...ANTIGRAVITY, ...fields }, fn);
const filterModel = model => { state.sessionsFilter = { text: '', project: '', model }; };
// Fake element: only what the draws tested here call
function fakeElement() {
  const el = {
    children: [], hidden: false, dataset: {}, style: { setProperty() {} }, classList: { remove() {} },
    append(...added) { el.children.push(...added); },
    replaceChildren(...next) { el.children = next; },
    setAttribute() {}, addEventListener() {},
  };
  return el;
}
const textOf = el => (typeof el === 'string' ? el : el.children.map(textOf).join(' '));
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} instead of ${expected}`);

test('source: Claude by default, Antigravity only if its five tables are present', () => {
  assert.equal(displayableSource('claude', both()), 'claude');
  assert.equal(displayableSource('antigravity', both()), 'antigravity');
  assert.equal(displayableSource('antigravity', claude()), 'claude');
  assert.equal(displayableSource('antigravity', undefined), 'claude');
  const { sessions_antigravity: _, ...incomplete } = both();
  assert.equal(displayableSource('antigravity', incomplete), 'claude');
});

test('source: choice saved, selector hidden and fallback to Claude when tables disappear', async () => {
  await withPage(both(), {}, async ({ storage, selector, load }) => {
    assert.equal(state.source, 'claude');
    assert.equal(selector.hidden, false);
    state.sessionsFilter = { text: '', project: 'commun', model: 'Opus 5.5' };
    selectSource('antigravity');
    assert.equal(storage.get('cc-source'), 'antigravity');
    assert.equal(ctx.source, 'antigravity');
    assert.deepEqual(state.sessionsFilter, { text: '', project: '', model: '' });
    state.sort = { field: 'partSousAgents', dir: 1 };

    await load(claude());
    assert.equal(state.source, 'claude');
    assert.equal(selector.hidden, true);
    assert.equal(state.lastDay, '2026-12-01');
    assert.deepEqual(state.sort, { field: 'cout', dir: -1 });
  });
});

// Four tools: the page only reads two, but the setting must not depend on their count
const FOUR = ['claude', 'antigravity', 'codex', 'autre'];
const parsed = (text, known) => serializeTools(parseTools(text, known));

test('tools shown: parsing setting, all checked by default, dubious values ignored', () => {
  assert.deepEqual(parseTools(null), [{ id: 'claude', checked: true }, { id: 'antigravity', checked: true }]);
  assert.equal(parsed('antigravity,-claude'), 'antigravity,-claude');
  assert.equal(parsed('codex,-claude', FOUR), 'codex,-claude,antigravity,autre', 'new tool: appended and checked');
  for (const [text, expected] of [
    ['', 'claude,antigravity'], ['{"x":1}', 'claude,antigravity'], ['inconnu,-antigravity', '-antigravity,claude'],
    ['-claude,claude,claude', '-claude,antigravity'], ['--claude', 'claude,antigravity'],
    ['constructor,__proto__', 'claude,antigravity'],
  ]) assert.equal(parsed(text), expected, text);
});

test('tools shown: selector order, and setting ignored when no checked tool is in the export', () => {
  const tools = parseTools('codex,-claude,antigravity', FOUR);
  assert.deepEqual(visibleTools(tools, FOUR), ['codex', 'antigravity', 'autre']);
  assert.deepEqual(visibleTools(tools, ['claude', 'antigravity']), ['antigravity']);
  assert.deepEqual(visibleTools(tools, ['claude']), ['claude'], 'unchecked, but the only one with tables');
});

test('tools shown: toggling and moving, a tool absent from the export costs no click', () => {
  const tools = parseTools('claude,codex,antigravity,-autre', FOUR), present = ['claude', 'antigravity', 'autre'];
  const move = (id, dir) => serializeTools(moveTool(tools, present, id, dir));
  assert.equal(move('antigravity', -1), 'antigravity,codex,claude,-autre');
  assert.equal(move('antigravity', 1), 'claude,codex,-autre,antigravity', 'checked state follows tool');
  assert.equal(move('claude', -1), serializeTools(tools), 'already at top');
  assert.equal(move('autre', 1), serializeTools(tools), 'already at bottom');
  const toggle = (id, checked) => serializeTools(toggleTool(tools, ['claude', 'antigravity'], id, checked));
  assert.equal(toggle('claude', false), '-claude,codex,antigravity,-autre');
  assert.equal(toggle('autre', true), 'claude,codex,antigravity,autre');
  // Setting ignored: checkboxes display as checked; unchecking one keeps the others
  const ignored = parseTools('-claude,-antigravity,codex', FOUR.slice(0, 3));
  const remaining = toggleTool(ignored, ['claude', 'antigravity'], 'claude', false);
  assert.equal(serializeTools(remaining), '-claude,antigravity,codex');
});

test('opening: last viewed tool or always first in list, never an unchecked tool', () => {
  const open = (text, opening, last) => initialSource({ tools: parseTools(text), opening, last });
  assert.equal(open('antigravity,claude', 'dernier', 'claude'), 'claude');
  assert.equal(open('antigravity,claude', 'premier', 'claude'), 'antigravity');
  assert.equal(open('-antigravity,claude', 'premier', 'antigravity'), 'claude');
  assert.equal(open('antigravity,-claude', 'dernier', 'claude'), null);
  assert.equal(open('', 'dernier', 'inconnu'), null);
  assert.equal(open('-claude,-antigravity', 'premier', null), null);
});

test('source without choice: first tool with data; an errored table stays visible', () => {
  const empty = { ...both(), ...Object.fromEntries(Object.keys(claude()).map(n => [n, { status: 'ok', data: [] }])) };
  assert.equal(displayableSource(null, both()), 'claude');
  assert.equal(displayableSource(null, empty), 'antigravity', 'Claude Code never used');
  assert.equal(displayableSource('claude', empty), 'claude', 'explicit choice respected');
  assert.equal(displayableSource(null, { ...empty, sessions: { status: 'error', data: [] } }), 'claude');
  assert.equal(displayableSource(null, { ...empty, jours_antigravity: { status: 'ok', data: [] } }), 'claude');
  assert.equal(displayableSource(null, both(), parseTools('antigravity,claude')), 'antigravity');
  assert.equal(displayableSource('claude', both(), parseTools('-claude')), 'antigravity');
  assert.equal(displayableSource('claude', claude(), parseTools('-claude')), 'claude', 'no dead-end page');
});

test('tools shown: unchecking the active tool switches to the next; single tool hides selector', async () => {
  await withPage(both(), {}, async ({ storage, selector, load }) => {
    const buttons = () => selector.children.map(b => [b.textContent, b.getAttribute('aria-pressed') === 'true']);
    assert.deepEqual(buttons(), [['Claude Code', true], ['Antigravity', false]]);
    selectTools(parseTools('antigravity,claude'));
    assert.deepEqual(buttons(), [['Antigravity', false], ['Claude Code', true]], 'reordering keeps view');
    selectTools(parseTools('antigravity,-claude'));
    assert.deepEqual([state.source, selector.hidden], ['antigravity', true]);
    assert.deepEqual([storage.get('cc-outils'), storage.get('cc-source')], ['antigravity,-claude', 'antigravity']);
    // Antigravity turned off since: Claude Code comes back without erasing the setting
    await load(claude());
    assert.deepEqual([state.source, serializeTools(state.tools)], ['claude', 'antigravity,-claude']);
    await load(both());
    assert.equal(state.source, 'antigravity');
    selectTools(parseTools('antigravity,claude'));
    assert.deepEqual([state.source, selector.hidden], ['antigravity', false], 'rechecking keeps view');
  });
});

test('Refresh does not switch tools when Claude Code receives its first data', async () => {
  const empty = { ...both(), ...Object.fromEntries(Object.keys(claude()).map(n => [n, { status: 'ok', data: [] }])) };
  await withPage(empty, {}, async ({ storage, load }) => {
    assert.equal(state.source, 'antigravity');
    assert.equal(storage.has('cc-source'), false, 'not a user choice: next open decides');
    await load(both());
    assert.equal(state.source, 'antigravity');
  });
});

test('opening: switching back to "last viewed" saves the currently displayed tool', async () => {
  await withPage(both(), ANTIGRAVITY, ({ storage }) => {
    storage.set('cc-source', 'claude');
    selectOpening('premier');
    assert.deepEqual([state.opening, storage.get('cc-ouverture'), storage.get('cc-source')],
      ['premier', 'premier', 'claude']);
    assert.equal(state.source, 'antigravity', 'nothing changes until next open');
    selectOpening('dernier');
    assert.deepEqual([storage.get('cc-ouverture'), storage.get('cc-source')], ['dernier', 'antigravity']);
  });
});

test('source: year without Antigravity data falls back to 90 d, restored on return to Claude', async () => {
  const raw = both();
  raw.jours.data.unshift({ jour: '2024-05-01', cout: 1, jetons: 1, appels: 1 });
  await withPage(raw, { period: '2024' }, ({ storage }) => {
    storage.set('cc-periode', '2024');
    assert.equal(state.period, '2024');
    selectSource('antigravity');
    assert.equal(state.period, '90');
    assert.deepEqual(state.years, ['2025', '2026']);
    selectSource('claude');
    assert.equal(state.period, '2024');
  });
});

test('Claude view identical whether Antigravity source is on or off', async () => {
  const snapshot = () => structuredClone({
    tables: state.tables, days: [state.firstDay, state.lastDay], years: state.years, period: state.period,
    amounts: [ctx.usd(0.4), ctx.usd(40)], resets: ctx.resetsOnParisDay('2026-12-06').length,
  });
  let off;
  await withPage(claude(), { period: '30' }, () => { off = snapshot(); });
  await withPage(both(), { period: '30' }, () => assert.deepEqual(snapshot(), off));
  assert.deepEqual(off.days, ['2026-12-01', '2026-12-01']);
  assert.equal(off.resets, 1);
  // An errored Antigravity table does not affect the Claude view
  assert.deepEqual(claudeTables({ ...claude(), jours_antigravity: { status: 'error', data: [] } }), claude());
});

test('Antigravity view: errored table preserved; 0.8.0 export without hours shows no banner', () => {
  const errored = antigravityView({ ...both(), projets_antigravity: { status: 'error', data: [] } });
  assert.equal(errored.projets.status, 'error');
  assert.equal(errored.jours.status, 'ok');
  const { heures_antigravity: _, ...legacy } = both();
  assert.equal(displayableSource('antigravity', legacy), 'antigravity');
  assert.equal(antigravityView(legacy).heures.status, 'missing');
  assert.equal(hasBatchError(antigravityView(legacy)), false);
  assert.equal(hasBatchError(antigravityView({ ...legacy, heures_antigravity: { status: 'error', data: [] } })), true);
});

test('period: clamped to data bounds; compared to previous span only if data covers it', async () => {
  await withView(() => {
    const summary = period => { state.period = period; return computeSummary(ctx); };
    // "tout" starts on the first day of data, 2025-12-30, with nothing before it
    assert.deepEqual([viewRange(ctx).start, viewRange(ctx).end, viewRange(ctx).n], ['2025-12-30', '2026-12-13', 349]);
    assert.equal(summary('tout').prev, null);
    const [start, , total, prev] = ['start', 'end', 'total', 'prev'].map(c => summary('2026-12-11..2026-12-13')[c]);
    assert.deepEqual([start, total], ['2026-12-11', null]); // 3 unpriced replies: unknown, not 0
    close(prev, 0.4); // Dec 8, 9 and 10
    assert.equal(summary('7').prev, 0); // previous span covered, with zero replies
    assert.equal(summary('2027'), null);
    state.period = '2025';
    assert.deepEqual([viewRange(ctx).start, viewRange(ctx).end], ['2025-12-30', '2025-12-31']);
  });
});

test('key figures: averages over priced replies only, sessions, active days', async () => {
  await withView(() => {
    const s = computeKeyFigures(ctx);
    close(s.cost, 0.4);
    assert.deepEqual([s.calls, s.tokens, s.activeDays, s.days], [5, 300, 2, 349]);
    close(s.perReply, 0.2); // $0.40 for 2 replies: the 3 unpriced ones do not drag down the average
    close(s.perMillion, 2000); // $0.40 for 200 tokens
    close(s.cacheReadShare, 240 / 270);
    assert.deepEqual([s.sessions, s.sessionsWithSubagents, s.partial], [3, 1, true]);
    close(s.perSession, 0.4 / 3);
    close(s.perActiveDay, 0.2);
  });
});

test('null vs 0: an unknown total stays unknown, a period with no replies is 0', async () => {
  await withView(() => {
    const keys = period => { state.period = period; return computeKeyFigures(ctx); };
    const noPrice = keys('2026-12-13..2026-12-13');
    assert.deepEqual([noPrice.cost, noPrice.tokens], [null, 100]);
    assert.deepEqual([noPrice.perReply, noPrice.perMillion], [null, null]);
    const empty = keys('2026-12-11..2026-12-12');
    assert.deepEqual([empty.cost, empty.calls, empty.tokens, empty.sessions], [0, 0, 0, 0]);
    assert.deepEqual([empty.perReply, empty.cacheReadShare, empty.perActiveDay], [null, null, null]);
    assert.deepEqual(
      [computeTrends(ctx, 'jours').columns, computeTypes(ctx), computeHours(ctx)], [[], [], null],
    );
  });
});

test('selected model: filters key figures, days, hours, tokens and sessions, never folders', async () => {
  await withView(() => {
    const folders = computeFolders(ctx);
    filterModel('claude-opus-5-5');
    const s = computeKeyFigures(ctx);
    close(s.cost, 0.1);
    // Sessions have a main model, here never this one; average per session would be meaningless
    assert.deepEqual([s.calls, s.sessions, s.perSession], [1, 0, null]);
    close(s.perReplyAll, 0.2);
    assert.deepEqual(computeTrends(ctx, 'jours').models, ['claude-opus-5-5']);
    assert.equal(computeHours(ctx), null);
    assert.equal(computeTypes(ctx).find(x => x.code === 'lectureCache').tokens, 80);
    assert.equal(readSessions(ctx).filteredTotal, 0);
    assert.equal(computeSummary(ctx).model, 'claude-opus-5-5');
    assert.deepEqual(computeFolders(ctx), folders);
    // All tiles stay visible so the user can switch models
    assert.equal(computeModels(ctx).length, 3);
    // A second click clears the model filter
    ctx.selectModel('claude-opus-5-5');
    assert.equal(state.sessionsFilter.model, '');
  });
});

test('models: shares, assumed price, unknown cost; tile kept for selected model outside period', async () => {
  await withView(() => {
    const [h, op, other] = computeModels(ctx);
    assert.deepEqual([h.model, op.model, other.model],
      ['gemini-4-hydrogen-tiered', 'claude-opus-5-5', 'gemini-9-inconnu']);
    close(h.share, 0.75);
    assert.deepEqual([h.estimated, h.unpriced, op.estimated], [true, false, false]);
    assert.deepEqual([other.value, other.share, other.perReply, other.unpriced], [null, null, null, true]);
    assert.equal(h.sparkline.length, 30);
    close(h.sparkline.reduce((a, b) => a + b, 0), 0.3);
    filterModel('claude-opus-5-5');
    state.period = '2026-12-13..2026-12-13';
    assert.deepEqual(computeModels(ctx).map(m => [m.model, m.calls, m.value]),
      [['claude-opus-5-5', 0, 0], ['gemini-9-inconnu', 3, null]]);
  });
});

test('days: one column per day even with no reply; models always in the same order', async () => {
  await withView(() => {
    const { columns: days, models } = computeTrends(ctx, 'jours');
    assert.deepEqual(days.map(j => [j.key, j.calls, j.shares.length]),
      [['2026-12-10', 2, 2], ['2026-12-11', 0, 0], ['2026-12-12', 0, 0], ['2026-12-13', 3, 1]]);
    assert.deepEqual([days[1].total, days[3].total], [0, null]);
    assert.deepEqual(models, ['gemini-4-hydrogen-tiered', 'claude-opus-5-5', 'gemini-9-inconnu']);
    assert.deepEqual(days[0].shares.map(p => p.model), models.slice(0, 2));
  }, { period: '2026-12-10..2026-12-13' });
});

// Unknown plan and reset: calendar weeks, Monday to Sunday
test('calendar weeks and months: whole at period edges, including empty ones', async () => {
  const raw = { ...both(), modeles_antigravity: ok([
    row({ jour: '2026-11-29', modele: 'gemini-helium', cout: 1 }), // Sunday
    row({ jour: '2026-11-30', modele: 'gemini-helium', cout: 2 }), // Monday
    row({ jour: '2026-12-13', modele: 'gemini-4-carbon', cout: 4 }), // Sunday
    row({ jour: '2026-12-13', modele: 'gemini-9-inconnu', ...UNPRICED }),
  ]) };
  const read = grain => computeTrends(ctx, grain).columns.map(c => [c.key, c.total, c.calls]);
  await withView(() => {
    assert.deepEqual(read('semaines'), [['2026-11-30', 2, 1], ['2026-12-07', 4, 4]]);
    assert.deepEqual(read('mois'), [['2026-12', 4, 4]]);
    state.period = '2026-11-27..2026-11-29';
    assert.deepEqual(read('semaines'), [['2026-11-23', 1, 1]]);
    assert.deepEqual(read('mois'), [['2026-11', 3, 2]]);
  }, { raw, period: '2026-12-02..2026-12-13' });
});

test('empty weeks extended up to the read date; days, months, period and figures unchanged', async () => {
  // Last reply on Sunday Dec 13
  const read = async (genereLe, timeZone = 'Europe/Paris') => {
    const raw = {
      ...both(), reglages: ok([{ jourNum: 0, heureUTC: '10:00', timeZone }]),
      ...(genereLe === undefined ? {} : { reglages_antigravity: ok([{ genereLe }]) }),
    };
    let res;
    await withView(() => {
      const keys = grain => computeTrends(ctx, grain).columns.map(c => c.key);
      const weeks = keys('semaines').filter(key => key >= '2026-12-07');
      const rest = [keys('jours'), keys('mois'), ctx.firstDay(), ctx.lastDay(), computeKeyFigures(ctx)];
      state.period = '7';
      res = { weeks, rest: [...rest, viewRange(ctx), keys('semaines'), computeKeyFigures(ctx)] };
    }, { raw });
    return res;
  };
  const before = await read(undefined), readAt = await read('2026-12-25T10:00:00.000Z');
  assert.deepEqual(before.weeks, ['2026-12-07']);
  assert.deepEqual(readAt.weeks, ['2026-12-07', '2026-12-14', '2026-12-21']);
  assert.deepEqual(readAt.rest, before.rest);
  // Unreadable, or older than the last reply
  for (const date of [null, 'hier', '2026-12-01T10:00:00.000Z']) {
    assert.deepEqual((await read(date)).weeks, before.weeks, String(date));
  }
  // Sunday 23:30 UTC: already Monday in Paris, still Sunday in New York
  assert.equal((await read('2026-12-20T23:30:00.000Z')).weeks.at(-1), '2026-12-21');
  assert.equal((await read('2026-12-20T23:30:00.000Z', 'America/New_York')).weeks.at(-1), '2026-12-14');
});

test('in tokens: "not provided" scale and "Tokens per active day", in both languages', async () => {
  const raw = { ...both(), heures_antigravity: hours(['2026-12-10', 8, { cout: null, jetons: null }]) };
  const expected = {
    fr: { usd: ['inconnu', 'Par jour actif'], jetons: ['non fourni', 'Jetons par jour actif'] },
    en: { usd: ['unknown', 'Per active day'], jetons: ['not provided', 'Tokens per active day'] },
  };
  for (const [lang, units] of Object.entries(expected)) {
    for (const [unit, [scale, title]] of Object.entries(units)) {
      for (const wantedSource of ['antigravity', 'claude']) {
        await withPage(raw, { lang, unit, wantedSource }, () => {
          globalThis.document.createElement = fakeElement;
          const draw = name => {
            const el = fakeElement();
            VIEW_DRAWS[name](el, ctx);
            return el;
          };
          assert.equal(textOf(draw('vueCles').children.at(-1).children[0]), title);
          if (wantedSource === 'antigravity') {
            assert.equal(textOf(draw('vueEchelleHeures').children[0].children[1]), scale);
          }
        });
      }
    }
  }
});

test('priced session rounded to $0: "< $0.01"; a true zero and an unknown cost stay distinct', async () => {
  const read = async (fields, lang) => {
    let shown;
    const claudeRow = session({ modele: 'Haiku 5.5', jour: '2026-12-01', jourFin: '2026-12-01', ...fields });
    await withPage({ ...claude(), sessions: ok([claudeRow]) }, { lang }, () => {
      const frame = new Node('section'), body = new Node('tbody');
      frame.querySelector = () => null;
      body.closest = () => frame;
      VIEW_DRAWS.vueSessions(body, ctx);
      shown = body.children[0].children.at(-1).textContent.replace(/\s/g, ' ');
    });
    return shown;
  };
  assert.equal(await read({ cout: 0, jetons: 200 }, 'fr'), '< 0,01 $');
  assert.equal(await read({ cout: 0, jetons: 200 }, 'en'), '< $0.01');
  assert.equal(await read({ cout: 0, jetons: 0 }, 'fr'), '0 $');
  assert.equal(await read({ cout: 0, jetons: 0 }, 'en'), '$0');
  assert.equal(await read({ cout: 0, jetons: 200, appelsSansTarif: 1 }, 'fr'), 'inconnu');
  assert.equal(await read({ cout: 0, jetons: 200, appelsSansTarif: 1 }, 'en'), 'unknown');
});

test('folders: "no price" and "partial cost" beside the name, in dollars only', async () => {
  const folder = (projet, fields) => row({ jour: '2026-12-10', projet, ...fields });
  const raw = { ...both(), projets_antigravity: ok([
    folder('connu', { cout: 9 }), folder('suppose', { cout: 8, coutSuppose: 8 }),
    folder('partiel-tarif', { cout: 7, appelsSansTarif: 1 }), folder('incomplet', { cout: 6, appelsIncomplets: 1 }),
    folder('petit', { cout: 0.001 }), folder('petit', { cout: null, appelsSansTarif: 1 }),
    folder('inconnu', UNPRICED), folder('tout-incomplet', { cout: null, appelsIncomplets: 1 }),
    folder('zero-puis-incomplet', { cout: 0 }), folder('zero-puis-incomplet', { cout: null, appelsIncomplets: 1 }),
  ]) };
  let widths;
  const draw = async fields => {
    let buttons;
    await withView(() => {
      const el = new Node('div');
      VIEW_DRAWS.vueDossiers(el, ctx);
      buttons = el.children;
    }, { raw, ...fields });
    widths = buttons.map(b => b.children[2].children[0].style.width);
    // [name, tags, amount]; the bar is the third and last child of the button
    return buttons.map(b => {
      const [name, amount, bar] = b.children, [text, ...tags] = name.children;
      assert.deepEqual([b.children.length, bar.tagName], [3, 'u']);
      return [text, ...tags, amount].map(n => n.textContent.replace(/\s/g, ' ')).join(' | ');
    });
  };
  assert.deepEqual(await draw(), [
    'connu | 9 $', 'suppose | prix supposé | 8 $', 'partiel-tarif | coût partiel | 7 $',
    'incomplet | coût partiel | 6 $', 'petit | coût partiel | < 0,01 $', 'inconnu | sans tarif | inconnu',
    'tout-incomplet | inconnu', 'zero-puis-incomplet | inconnu',
  ]);
  // Bars scaled to the costliest folder ($9); empty for unknown cost, hairline for tiny cost
  assert.deepEqual([widths[0], ...widths.slice(4)], ['100%', '0.4%', '0%', '0%', '0%']);
  close(parseFloat(widths[3]), 600 / 9);
  const english = await draw({ lang: 'en' });
  assert.deepEqual([english[1], english[2], english[4], english[5], english[6]], [
    'suppose | assumed price | $8', 'partiel-tarif | partial cost | $7', 'petit | partial cost | < $0.01',
    'inconnu | no price | unknown', 'tout-incomplet | unknown',
  ]);
  assert.ok((await draw({ unit: 'jetons' })).every(text => /^[a-z-]+ \| \d+$/.test(text)));
  const anonymous = await draw({ anonymous: true });
  assert.ok(anonymous.every(text => /^Dossier \d+ \| /.test(text)), anonymous.join('\n'));
  assert.match(anonymous[2], /\| coût partiel \| 7 \$$/);
});

test('hours: 2 h slots, weekly average, four periods (null vs 0) and peak slot', async () => {
  const raw = { ...both(), heures_antigravity: hours(
    ['2026-12-10', 8, { cout: 1 }], ['2026-12-10', 9, { cout: 2 }], // Thursday, same slot
    ['2026-12-12', 23, { cout: 5 }], // Saturday
    ['2026-12-13', 0, UNPRICED], // Sunday
  ) };
  await withView(() => {
    const h = computeHours(ctx);
    assert.deepEqual([h.grain, h.days, h.columns.length], ['jours', 14, 14]);
    // Monday Nov 30 to Sunday Dec 13: two Thursdays, one without replies
    assert.deepEqual(h.columns[10].cells[4], { v: 3, other: 200, calls: 2 });
    assert.deepEqual(h.week[3][4], { v: 1.5, other: 100, calls: 1 });
    assert.deepEqual(h.week[5][11], { v: 2.5, other: 50, calls: 0.5 });
    assert.deepEqual(h.columns[13].cells[0], { v: null, other: 100, calls: 3 }, 'unknown cost, not 0');
    assert.deepEqual(h.columns[0].cells[0], { v: 0, other: 0, calls: 0 });
    assert.equal(h.busiest.period, 3);
    close(h.busiest.share, 5 / 8);
    assert.deepEqual(h.periods.map(m => [m.v, m.calls, m.peak]), [
      [null, 3, false], [3, 2, false], [0, 0, false], [5, 1, true],
    ]);
    assert.equal(h.periods[0].share, null, 'unpriced period: unknown share, never 0%');
    assert.equal(h.periods[2].share, 0, 'period without replies: true 0%');
    close(h.periods[3].share, 5 / 8);
    assert.deepEqual(h.weeklyPeak, { day: 5, row: 11, v: 2.5 });

    globalThis.document.createElement = fakeElement;
    const elPeriods = fakeElement(), elScale = fakeElement(), elSummary = fakeElement();
    VIEW_DRAWS.vueMomentsHeures(elPeriods, ctx);
    VIEW_DRAWS.vueEchelleHeures(elScale, ctx);
    VIEW_DRAWS.vueResumeHeures(elSummary, ctx);
    assert.equal(elPeriods.children.length, 4);
    assert.match(textOf(elPeriods.children[0]), /—/);
    assert.match(textOf(elPeriods.children[3]), /PIC.*63\s*%/);
    assert.match(textOf(elScale), /0\s*\$.*2,50\s*\$.*\/\s*2\s*h/);
    assert.match(elSummary.textContent, /samedi, 22 h à 24 h/);

    // Period with only unpriced replies: no false peak or $0 scale
    state.period = '2026-12-13..2026-12-13';
    const noPrice = computeHours(ctx);
    assert.deepEqual([noPrice.busiest, noPrice.weeklyPeak, noPrice.weeklyMax], [null, null, null]);
    VIEW_DRAWS.vueEchelleHeures(elScale, ctx);
    assert.match(textOf(elScale), /inconnu/);
  }, { raw, period: '2026-11-30..2026-12-13' });

  // Reply priced at $0 (known free, distinct from null): no peak dot, but scale shows $0
  const free = { ...both(), heures_antigravity: hours(['2026-12-10', 8, { cout: 0 }]) };
  await withView(() => {
    const h = computeHours(ctx);
    assert.deepEqual([h.weeklyPeak, h.weeklyMax], [null, 0]);
    globalThis.document.createElement = fakeElement;
    const elScale = fakeElement();
    VIEW_DRAWS.vueEchelleHeures(elScale, ctx);
    assert.match(textOf(elScale), /0\s*\$.*0\s*\$/);
  }, { raw: free, period: '2026-12-10..2026-12-10' });
});

test('hours: Days | Weeks | Months toggle across 121 and 600 days without dropping anything', async () => {
  // 600 days from Friday May 2, 2025 to Tuesday Dec 22, 2026 (20 months, 87 calendar weeks: 3 d + 85×7 d + 2 d)
  const raw = {
    ...both(),
    jours_antigravity: ok([row({ jour: '2025-05-02' }), row({ jour: '2026-12-22' })]),
    heures_antigravity: hours(
      ['2025-05-02', 9, { cout: 2 }], ['2025-05-04', 9, { cout: 3 }], ['2026-02-28', 14, { cout: 4 }],
      ['2026-08-24', 22, { cout: 5 }], ['2026-12-22', 22, { cout: 6 }],
    ),
  };
  const gridSum = h => h.columns.reduce(
    (total, c) => total + c.cells.reduce((s, x) => s + (x.v ?? 0), 0), 0,
  );
  await withView(({ storage }) => {
    assert.equal(viewRange(ctx).n, 600);
    // Default: Days — all 600 days stay, no forced switch at 120 days
    const byDays = computeHours(ctx);
    assert.deepEqual([byDays.grain, byDays.columns.length], ['jours', 600]);
    assert.deepEqual([byDays.columns[0].start, byDays.columns.at(-1).end], ['2025-05-02', '2026-12-22']);
    assert.equal(gridSum(byDays), 20);

    selectHoursGrain('semaines');
    assert.equal(storage.get('cc-grain-heures'), 'semaines');
    const byWeeks = computeHours(ctx);
    assert.deepEqual([byWeeks.grain, byWeeks.columns.length], ['semaines', 87]);
    assert.deepEqual(
      [byWeeks.columns[0].start, byWeeks.columns[0].end, byWeeks.columns[1].start,
        byWeeks.columns.at(-1).end],
      ['2025-05-02', '2025-05-04', '2025-05-05', '2026-12-22'],
    );
    assert.equal(byWeeks.columns[0].cells[4].v, 5);
    assert.equal(gridSum(byWeeks), 20);
    assert.deepEqual(byWeeks.week, byDays.week);

    // Not the plan week (which starts at the reset hour): the title states it
    globalThis.document.createElement = fakeElement;
    const elWeeks = fakeElement();
    for (const [lang, title] of [
      ['fr', 'Semaine par semaine, du lundi au dimanche · 87 semaines'],
      ['en', 'Week by week, Monday to Sunday · 87 weeks'],
    ]) {
      setLang(lang);
      VIEW_DRAWS.vueGrainHeures(elWeeks, ctx);
      assert.equal(elWeeks.textContent, title);
    }
    setLang('fr');

    selectHoursGrain('mois');
    assert.equal(storage.get('cc-grain-heures'), 'mois');
    const byMonths = computeHours(ctx);
    assert.deepEqual([byMonths.grain, byMonths.columns.length], ['mois', 20]);
    assert.deepEqual(
      [byMonths.columns[0].start, byMonths.columns[0].end, byMonths.columns[9].end, byMonths.columns.at(-1).end],
      ['2025-05-02', '2025-05-31', '2026-02-28', '2026-12-22'],
    );
    assert.equal(gridSum(byMonths), 20);

    const elTitle = fakeElement();
    VIEW_DRAWS.vueGrainHeures(elTitle, ctx);
    assert.equal(elTitle.textContent, 'Mois par mois · 20 mois');
    setLang('en');
    VIEW_DRAWS.vueGrainHeures(elTitle, ctx);
    assert.equal(elTitle.textContent, 'Month by month · 20 months');
    setLang('fr');

    // 121-day case (Aug -> Dec): remains 121 columns in Days mode
    selectHoursGrain('jours');
    state.period = '2026-08-24..2026-12-22';
    const oneTwentyOne = computeHours(ctx);
    assert.deepEqual([oneTwentyOne.grain, oneTwentyOne.columns.length], ['jours', 121]);
    VIEW_DRAWS.vueGrainHeures(elTitle, ctx);
    assert.equal(elTitle.textContent, 'Jour par jour · 121 jours');

    // Short case (20 days, no scrolling): tiles capped at 16 px and fine-grid overview strip kept in Days mode
    const cellWidths = [], joinedData = [];
    let inCells = false;
    const trace = new Proxy({}, {
      get: (_, name) => (...args) => {
        if (name === 'attr' && args[0] === 'class') inCells = args[1] === 'cc-vue-cases';
        if (name === 'attr' && args[0] === 'width' && inCells && typeof args[1] === 'number') {
          cellWidths.push(args[1]);
        }
        if (name === 'data' && Array.isArray(args[0])) joinedData.push(args[0].length);
        return trace;
      },
    });
    const prevD3 = globalThis.d3;
    globalThis.d3 = { select: () => trace, range: n => Array.from({ length: n }, (_, i) => i) };
    try {
      state.period = '2026-12-03..2026-12-22';
      const elOverview = Object.assign(fakeElement(), { hidden: true });
      const elScale = Object.assign(fakeElement(), { hidden: true });
      const elWindow = fakeElement();
      const map = {
        '[data-apercu-heures]': elOverview, '[data-echelle-grille]': elScale, '[data-fenetre-heures]': elWindow,
      };
      const block = { querySelector: sel => map[sel] ?? null };
      const elGrid = Object.assign(fakeElement(), {
        clientWidth: 640, closest: () => block, querySelector: () => null,
      });
      VIEW_DRAWS.vueHeures(elGrid, ctx);
      assert.equal(cellWidths[0], 16);
      assert.equal(joinedData.at(-1), Math.floor(640 / 5.5));
      assert.deepEqual([elOverview.hidden, elScale.hidden], [false, true]);
      assert.doesNotMatch(textOf(elOverview), /cliquer ou glisser/);
      selectHoursGrain('semaines');
      VIEW_DRAWS.vueHeures(elGrid, ctx);
      assert.deepEqual([elOverview.hidden, elScale.hidden], [true, false]);
    } finally {
      globalThis.d3 = prevD3;
    }
  }, { raw, period: 'tout' });
});

test('tokens: missing counters "not provided", reasoning outside total', async () => {
  await withView(() => {
    const types = Object.fromEntries(computeTypes(ctx).map(x => [x.code, x]));
    assert.deepEqual([types.ecritureCache.tokens, types.reflexion.tokens], [null, null]);
    close(types.lectureCache.share, 0.8);
    assert.deepEqual([types.reflexion.outsideTotal, types.reflexion.share], [true, null]);
  });
});

// "modeles_antigravity" table with per-type cost and context sizes; `sizes`: non-zero buckets
const detail = ({ sizes = {}, ...fields }) => row({
  jour: '2026-12-10', modele: 'gemini-4-carbon', coutEntree: 0.4, coutEcriture: null, coutLecture: 0.1, coutSortie: 0.5,
  '0-50k': 0, '50-100k': 0, '100-150k': 0, '150-250k': 0, '250k+': 0, sansContexte: 0, ...sizes, ...fields,
});
const withDetail = (...rows) => ({ ...both(), modeles_antigravity: ok(rows.map(detail)) });
const DETAILS = withDetail(
  { appels: 5, sizes: { '0-50k': 1, '150-250k': 2, '250k+': 1, sansContexte: 1 } },
  { modele: 'claude-opus-5-5', cout: 3, coutEntree: 1, coutLecture: 1, coutSortie: 1, sizes: { '0-50k': 1 } },
);
const drawText = name => {
  globalThis.document.createElement = fakeElement;
  const el = fakeElement();
  VIEW_DRAWS[name](el, ctx);
  return textOf(el).replace(/\s+/g, ' ').trim();
};

test('cost per type: cost share, cache write "not provided" with no share or amount', async () => {
  await withView(() => {
    const types = Object.fromEntries(computeTypes(ctx).map(x => [x.code, x]));
    close(types.lectureCache.cost, 1.1);
    close(types.lectureCache.costShare, 1.1 / 4);
    close(types.sortie.costShare, 1.5 / 4);
    assert.deepEqual([types.ecritureCache.cost, types.ecritureCache.costShare], [null, null]);
    assert.match(drawText('vueTypes'), /Écriture du cache non fournis? Réflexion/);
    filterModel('claude-opus-5-5');
    close(computeTypes(ctx).find(x => x.code === 'entree').costShare, 1 / 3);
  }, { raw: DETAILS });
});

test('cost per type: unpriced replies noted on the card, in both languages', async () => {
  const noPrice = {
    modele: 'gemini-9-inconnu', ...UNPRICED, coutEntree: null, coutLecture: null, coutSortie: null,
    sizes: { '0-50k': 3 },
  };
  const raw = withDetail({ sizes: { '0-50k': 1 } }, noPrice);
  await withView(() => {
    assert.match(drawText('vueTypes'), /Coût sans 3 réponses d'un modèle sans tarif, dont les jetons sont comptés\.$/);
    filterModel('gemini-4-carbon');
    assert.doesNotMatch(drawText('vueTypes'), /sans tarif/);
    // No cost shown: no footnote about an absent cost
    filterModel('gemini-9-inconnu');
    assert.doesNotMatch(drawText('vueTypes'), /sans tarif/);
  }, { raw });
  await withView(() => {
    assert.match(drawText('vueTypes'), /Cost without 3 replies from a model with no price/);
  }, { raw, lang: 'en' });
});

// Per type: { name: [amounts, bars in order] }; a muted bar is wrapped in parentheses
function readTypes() {
  globalThis.document.createElement = fakeElement;
  const el = fakeElement();
  VIEW_DRAWS.vueTypes(el, ctx);
  return Object.fromEntries(el.children.filter(n => n.className.startsWith('cc-vue-type')).map(type => {
    const [title, ...bars] = type.children, [name, amounts] = title.children.map(textOf);
    return [name, [amounts.replace(/\s/g, ' '), bars.map(({ children: [word, track] }) => (
      track.children[0].className === 'cc-vue-clair' ? `(${textOf(word)})` : textOf(word))).join(' ')]];
  }));
}

test('token types: selected unit first and full-color, in both views', async () => {
  const READ_FR = 'Contexte relu (cache)', READ_EN = 'Context read back (cache)';
  const claudeDetail = {
    jour: '2026-12-01', modele: 'Opus 5.5', appels: 5, cout: 40, jetons: 1001, entree: 1, ecritureCache: 100,
    lectureCache: 800, sortie: 100, coutEntree: 4, coutEcriture: 10, coutLecture: 6, coutSortie: 20,
  };
  const raw = { ...DETAILS, details: ok([claudeDetail]) };
  await withView(() => {
    assert.deepEqual(readTypes()[READ_FR], ['1,10 $, 160 jetons', 'coût (jetons)']);
    // Cache write and reasoning: no cost or tokens, as before
    assert.deepEqual(Object.values(readTypes()).filter(([, bars]) => !bars).length, 2);
    selectUnit('jetons');
    assert.deepEqual(readTypes()[READ_FR], ['160, 1,10 $', 'jetons (coût)']);
  }, { raw });
  await withView(() => {
    assert.deepEqual(readTypes()[READ_EN], ['$1.10, 160 tokens', 'cost (tokens)']);
  }, { raw, lang: 'en' });
  await withPage(raw, {}, () => {
    assert.deepEqual(readTypes()[READ_FR], ['6 $, 800 jetons', 'coût (jetons)']);
    assert.ok(Object.values(readTypes()).some(([amounts]) => amounts === '4 $, 1 jeton'), 'singular');
    selectUnit('jetons');
    assert.deepEqual(readTypes()[READ_FR], ['800, 6 $', 'jetons (coût)']);
  });
});

test('token types: without known cost, tokens stay first even in dollars mode', async () => {
  const noPrice = {
    modele: 'gemini-9-inconnu', ...UNPRICED, coutEntree: null, coutLecture: null, coutSortie: null,
    sizes: { '0-50k': 3 },
  };
  await withView(() => {
    // Mixed: known cost goes first, over tokens from both models
    assert.deepEqual(readTypes()['Contexte relu (cache)'], ['0,10 $, 160 jetons', 'coût (jetons)']);
    filterModel('gemini-9-inconnu');
    const [amounts, bars] = readTypes()['Contexte relu (cache)'];
    assert.match(amounts, /^80, /);
    assert.equal(bars, 'jetons');
  }, { raw: withDetail({ sizes: { '0-50k': 1 } }, noPrice) });
  // Legacy export without per-type cost
  await withView(() => {
    for (const [, bars] of Object.values(readTypes())) assert.ok(['', 'jetons'].includes(bars), bars);
  });
});

test('context size: share above 150k over known replies, missing ones are stated', async () => {
  await withView(() => {
    const c = computeContext(ctx);
    assert.deepEqual(c.buckets.map(t => t.calls), [2, 0, 0, 2, 1]);
    assert.deepEqual([c.largeShare, c.unknown], [3 / 5, 1]);
    const goalEl = fakeElement();
    goalEl.hidden = true;
    VIEW_DRAWS.vueObjectif(goalEl, ctx);
    assert.equal(goalEl.hidden, false);
    assert.match(drawText('vueObjectif'), /^60 % des réponses au-delà de 150k .*pas atteint$/);
    assert.match(drawText('vueContexte'), / 1 1 réponse non comptée ici : contexte non fourni\.$/);
    filterModel('claude-opus-5-5');
    assert.deepEqual([computeContext(ctx).largeShare, computeContext(ctx).unknown], [0, 0]);
    assert.doesNotMatch(drawText('vueContexte'), /fourni/);
  }, { raw: DETAILS });
  const twoUnknown = withDetail({ appels: 3, sizes: { '0-50k': 1, sansContexte: 2 } });
  await withView(() => {
    assert.match(drawText('vueContexte'), / 0 2 réponses non comptées ici : contexte non fourni\.$/);
  }, { raw: twoUnknown });
});

test('context size: only unknown replies, card explains instead of staying empty', async () => {
  const raw = withDetail({ appels: 12, sizes: { sansContexte: 12 } });
  const single = withDetail({ appels: 1, sizes: { sansContexte: 1 } });
  await withView(() => {
    assert.deepEqual([computeContext(ctx).largeShare, computeContext(ctx).unknown], [null, 12]);
    const goalEl = fakeElement();
    VIEW_DRAWS.vueObjectif(goalEl, ctx);
    assert.equal(goalEl.hidden, true);
    assert.equal(drawText('vueObjectif'), '');
    assert.equal(
      drawText('vueContexte'), 'Taille inconnue : Antigravity n\'a pas fourni le contexte de ces 12 réponses.',
    );
  }, { raw });
  await withView(() => {
    assert.equal(
      drawText('vueContexte'), 'Unknown size: Antigravity did not provide the context of these 12 replies.',
    );
  }, { raw, lang: 'en' });
  await withView(() => {
    assert.equal(
      drawText('vueContexte'), 'Taille inconnue : Antigravity n\'a pas fourni le contexte de cette réponse.',
    );
  }, { raw: single });
  await withView(() => {
    assert.equal(drawText('vueContexte'), 'Unknown size: Antigravity did not provide the context of this reply.');
  }, { raw: single, lang: 'en' });
});

test('export predating detail: flagged unless table is empty or unreadable; view stays usable', async () => {
  const models = table => ({ modeles_antigravity: table });
  assert.deepEqual(
    [antigravity(), DETAILS, models(ok([])), models({ status: 'error', data: [] }), {}].map(antigravityMissingDetail),
    [true, false, false, false, false],
  );
  await withView(() => {
    assert.equal(computeContext(ctx), null);
    assert.ok(computeTypes(ctx).every(t => !('cost' in t)));
  });
});

test('quality: compactions separate, assumed price, unpriced, incomplete; unreadable is not 0', async () => {
  await withView(() => {
    assert.deepEqual(computeQuality(ctx), {
      compactions: 2, compactionTokens: 5000, estimatedCost: 0.1, estimatedModels: ['gemini-4-hydrogen-tiered'],
      unpriced: 3, unpricedModels: ['gemini-9-inconnu'], incomplete: 1, withoutFolder: 1,
    });
  });
  const raw = { ...both(), compactages_antigravity: { status: 'error', data: [] } };
  await withView(() => assert.equal(computeQuality(ctx).compactions, null), { raw });
});

test('sessions: subagent share, 0 without subagents, null if counter missing; sortable', async () => {
  const sessions = ok([
    session({ session: 'a', sousAgents: 50, jetons: 100 }), session({ session: 'b', sousAgents: 60, jetons: 600 }),
    session({ session: 'c', sousAgents: 0 }), session({ session: 'd', sousAgents: null }),
  ]);
  await withView(() => {
    const read = Object.fromEntries(ctx.table('sessions').data.map(r => [r.session, r.partSousAgents]));
    assert.deepEqual(read, { a: 0.5, b: 0.1, c: 0, d: null });
    state.sort = { field: 'partSousAgents', dir: -1 };
    assert.deepEqual(readSessions(ctx).displayed.slice(0, 2).map(r => r.session), ['a', 'b']);
  }, { raw: { ...both(), sessions_antigravity: sessions } });
});

test('failed refresh of one source: its data stays even if the other source is readable', async () => {
  const errored = tables => Object.fromEntries(
    Object.keys(tables).map(name => [name, { status: 'error', data: [] }]),
  );
  const refresh = raw => loadData({ reload: true, loadBatchFn: async () => raw });
  await withPage(both(), {}, async () => {
    const before = state.tables;
    await assert.rejects(refresh({ ...errored(claude()), ...antigravity() }));
    assert.equal(state.tables, before);
  });
  await withPage(both(), ANTIGRAVITY, async () => {
    const before = state.tables;
    await assert.rejects(refresh({ ...claude(), ...errored(antigravity()) }));
    assert.equal(state.tables, before);
  });
});

test('rounding: cents below $10, whole dollars above, never 0 for a known cost', async () => {
  await withPage(both(), { ...ANTIGRAVITY, lang: 'en' }, () => {
    assert.deepEqual(
      [0, 0.000012, 0.123456, 2, 5.438792, 12.7].map(ctx.usd), ['$0', '< $0.01', '$0.12', '$2', '$5.44', '$13'],
    );
  });
  await withPage(both(), { lang: 'en' }, () => assert.equal(ctx.usd(5.438792), '$5.44'));
  assert.deepEqual([0, 0.0001, 0.0738].map(ctx.usdMilli), ['0,000\u00a0$', '< 0,001\u00a0$', '0,074\u00a0$']);
  assert.deepEqual([0.063, 0.0996, 0.42].map(ctx.pctFine), ['6,3\u00a0%', '10\u00a0%', '42\u00a0%']);
  // A known non-zero share is never formatted as 0; a true 0 stays 0
  assert.deepEqual([0, 0.0004, 0.0005].map(ctx.pctFine), ['0\u00a0%', '< 0,1\u00a0%', '0,1\u00a0%']);
  assert.deepEqual([0, 0.004, 0.005].map(ctx.pct), ['0\u00a0%', '< 1\u00a0%', '1\u00a0%']);
  const axis = ticks => ticks.map(ctx.axisFormat(ticks));
  assert.deepEqual(axis([0, 0.5, 1]), ['0,00\u00a0$', '0,50\u00a0$', '1,00\u00a0$']);
  assert.deepEqual(axis([0, 0.001, 0.002]), ['0,000\u00a0$', '0,001\u00a0$', '0,002\u00a0$']);
  assert.deepEqual(axis([0, 50, 100]), ['0\u00a0$', '50\u00a0$', '100\u00a0$']);
});

test('labels: readable model names, fallback for other formats', () => {
  const expected = {
    'gemini-4-carbon': 'Gemini 4 Carbon', 'gemini-helium': 'Gemini Helium', 'claude-opus-5-5': 'Claude Opus 5.5',
    'gemini-4-hydrogen-tiered': 'Gemini 4 Hydrogen Tiered', 'gemini-3.5-pro': 'Gemini 3.5 Pro',
    'claude-haiku-4-5-20251001': 'Claude Haiku 4.5 20251001', 'gpt-oss-120b': 'GPT OSS 120b',
    'MODEL_PLACEHOLDER_M8': 'MODEL_PLACEHOLDER_M8', 'constructor': 'Constructor',
  };
  for (const [slug, name] of Object.entries(expected)) assert.equal(modelName(slug), name);
  assert.equal(modelName(null), 'modèle inconnu');
});

test('models: symbol and color derived from name, never rank; dynamic gradient per family', () => {
  assert.equal(UNKNOWN_MODEL, '?');
  const expected = {
    'gemini-4-carbon': ['C', '--cc-vue-f0'], 'gemini-helium': ['He', '--cc-vue-f1'],
    'gemini-4-hydrogen': ['H', '--cc-vue-f2'], 'gemini-4-hydrogen-tiered': ['Ht', '--cc-vue-f3'],
    'gemini-4-hydrogen-lite': ['H', '--cc-vue-f2'], 'gemini-4-neon': ['Ne', '--cc-vue-f4'],
    'claude-opus-5-5': ['Op', '--cc-opus-0'], 'claude-sonnet-4-6': ['So', '--cc-sonnet-0'],
    'claude-haiku-4-5': ['Ha', '--cc-vue-neutre'], 'claude-fable-5': ['Fa', '--cc-vue-neutre'],
    'gpt-oss-120b': ['Gp', '--cc-vue-g0'], MODEL_PLACEHOLDER_M8: ['Mo', '--cc-vue-neutre'],
    '?': ['?', '--cc-vue-neutre'], 42: ['?', '--cc-vue-neutre'],
  };
  for (const [slug, [symbol, variable]] of Object.entries(expected)) {
    const el = modelElement(slug);
    assert.deepEqual([el.symbol, el.color], [symbol, `var(${variable})`], slug);
  }
  assert.deepEqual(
    modelLegend(['claude-opus-5-6', 'claude-opus-5-5']).map(e => e.name),
    ['Claude Opus'],
  );
  // Claude Code: declarative families, three-step gradient for Opus and Sonnet
  try {
    registerKnownModels([
      'Opus 5.6', 'Opus 5.5', 'Opus 4.8', 'Opus 4.6',
      'Sonnet 6.0', 'Sonnet 5.6', 'Sonnet 5.5', 'Sonnet 4.6',
    ]);
    const ofClaude = {
      'Opus 5.6': ['Op', '5.6', '--cc-opus-0'], 'Opus 5.5': ['Op', '5.5', '--cc-opus-1'],
      'Opus 4.8': ['Op', '4.8', '--cc-opus-2'], 'Opus 4.6': ['Op', '4.6', '--cc-vue-neutre'],
      'Sonnet 6.0': ['So', '6.0', '--cc-sonnet-0'], 'Sonnet 5.6': ['So', '5.6', '--cc-sonnet-1'],
      'Sonnet 5.5': ['So', '5.5', '--cc-sonnet-2'], 'Sonnet 4.6': ['So', '4.6', '--cc-vue-neutre'],
      'Haiku 5.5': ['Ha', '5.5', '--cc-haiku'], 'Fable 5.2': ['Fa', '5.2', '--cc-fable'],
      'Mythos 5': ['My', '5', '--cc-mythos'],
    };
    for (const [name, [symbol, version, variable]] of Object.entries(ofClaude)) {
      const el = modelElement(name);
      assert.deepEqual([el.symbol, el.version, el.color],
        [symbol, version, `var(${variable})`], name);
    }
    assert.deepEqual(
      modelLegend([
        'Opus 5.6', 'Haiku 5.5', 'Haiku 4.5', 'Sonnet 5.6', 'Sonnet 5.5', 'Opus 4.6', 'Opus 4.5',
      ]).map(e => e.name),
      ['Opus 5.6', 'Haiku', 'Sonnet 5.6', 'Sonnet 5.5', 'Opus 4.6', 'Opus 4.5'],
    );
    // Zero maintenance: newer versions (including multi-digit) automatically shift tints and sort order
    registerKnownModels(['Opus 4.8', 'Opus 5.6', 'Opus 6.0', 'Opus 5.10', 'Opus 5.5']);
    const expectedOpus = {
      'Opus 6.0': '--cc-opus-0', 'Opus 5.10': '--cc-opus-1', 'Opus 5.6': '--cc-opus-2',
      'Opus 5.5': '--cc-vue-neutre', 'Opus 4.8': '--cc-vue-neutre',
    };
    for (const [name, variable] of Object.entries(expectedOpus)) {
      assert.equal(modelElement(name).color, `var(${variable})`, name);
    }
    const opusOrder = ['Opus 6.0', 'Opus 5.10', 'Opus 5.6', 'Opus 5.5', 'Opus 4.8', 'Sonnet 5.6'];
    assert.deepEqual([...opusOrder].reverse().sort(compareModels), opusOrder);
  } finally {
    registerKnownModels(null);
  }
  assert.equal(modelElement('claude-haiku-4-5-20251001').version, '4.5');
  const order = [
    'gemini-10-carbon', 'gemini-9-carbon', 'gemini-4-hydrogen', 'gemini-4-hydrogen-tiered', 'claude-opus-5-5',
  ];
  assert.deepEqual([...order].reverse().sort(compareModels), order);
});

test('GPT models: two most recent get a color, older ones get grey', () => {
  const colors = slugs => Object.fromEntries(slugs.map(slug => [slug, modelElement(slug).color]));
  try {
    const slugs = ['gpt-oss-120b', 'gpt-6-mini', 'gpt-6'];
    registerKnownModels({ modeles: ok([...slugs, 'claude-opus-5-5', null].map(modele => ({ modele }))) });
    assert.deepEqual(colors(slugs), {
      'gpt-6': 'var(--cc-vue-g0)', 'gpt-6-mini': 'var(--cc-vue-g1)', 'gpt-oss-120b': 'var(--cc-vue-neutre)',
    });
    // A newer version shifts tints; "5.10" follows "5.9"
    registerKnownModels(['gpt-5.9', 'gpt-5.10']);
    assert.deepEqual(colors(['gpt-5.10', 'gpt-5.9']), {
      'gpt-5.10': 'var(--cc-vue-g0)', 'gpt-5.9': 'var(--cc-vue-g1)',
    });
    // Letter attached to number, date and parameter size
    for (const [seen, expected] of [
      [['gpt-4', 'gpt-4.1', 'gpt-5o'], ['gpt-5o', 'gpt-4.1']],
      [['gpt-6-20260101', 'gpt-6-20260601', 'gpt-6-20261201'], ['gpt-6-20261201', 'gpt-6-20260601']],
      [['gpt-oss-20b', 'gpt-oss-70b', 'gpt-oss-120b'], ['gpt-oss-120b', 'gpt-oss-70b']],
    ]) {
      registerKnownModels(seen);
      const colored = ['g0', 'g1'].map(t => seen.filter(m => modelElement(m).color === `var(--cc-vue-${t})`));
      assert.deepEqual(colored, expected.map(m => [m]), seen.join(', '));
    }
    // Claude view has no GPT: nothing leaks from the other source
    registerKnownModels(['Opus 5.6']);
    assert.equal(modelElement('gpt-5.9').color, 'var(--cc-vue-g0)');
  } finally {
    registerKnownModels(null);
  }
  assert.equal(modelElement('gptx-1').color, 'var(--cc-vue-neutre)');
});

test('missing model: displayed as "modèle inconnu" and filterable like others', async () => {
  const raw = { ...both(), sessions_antigravity: ok([session({ modele: null }), session({ session: 'b' })]) };
  await withView(() => {
    filterModel(UNKNOWN_MODEL);
    assert.deepEqual(readSessions(ctx).displayed.map(r => ctx.modelName(r.modele)), ['modèle inconnu']);
  }, { raw });
});

test('labels: "(no folder)" and period summary sentence, in both languages', async () => {
  assert.equal(NO_FOLDER, EXPORT_NO_FOLDER);
  const fields = { start: 'A', end: 'B', oneDay: false, n: '30', total: 'T', prev: 'V', model: null };
  const expected = {
    fr: ['(sans dossier)', 'Du A au B : T, contre V les 30 jours d\'avant.', 'M, le A : T.'],
    en: ['(no folder)', 'From A to B: T, against V over the previous 30 days.', 'M, on A: T.'],
  };
  for (const [lang, [folder, full, short]] of Object.entries(expected)) {
    await withView(() => assert.equal(ctx.folderName(NO_FOLDER), folder), { lang });
    const { summary } = labels.PHRASES[lang].view;
    const sentence = c => summary({ ...fields, ...c }).map(([text]) => text).join('');
    assert.equal(sentence({}), full);
    assert.equal(sentence({ oneDay: true, prev: null, model: 'M' }), short);
  }
});

test('anonymous mode: Antigravity folders masked, same number as Claude view for a shared folder', async () => {
  let inClaude;
  await withPage(both(), { anonymous: true }, () => {
    inClaude = ['claude-seul', 'commun'].map(ctx.folderName);
  });
  assert.deepEqual(inClaude, ['Dossier 1', 'Dossier 2']);
  await withPage(both(), { ...ANTIGRAVITY, anonymous: true }, () => {
    assert.deepEqual(['commun', 'anti-secret', NO_FOLDER].map(ctx.folderName),
      ['Dossier 2', 'Dossier 3', '(sans dossier)']);
    assert.equal(ctx.resolveFolder(ctx.folderKey('anti-secret')), 'anti-secret');
    assert.doesNotMatch(buildSessionsCsv(ctx).content, /anti-secret|commun/);
  });
});

test('anonymous mode: search text is cleared, other filters stay intact', async () => {
  for (const wantedSource of ['claude', 'antigravity']) {
    await withPage(both(), { wantedSource }, () => {
      state.sessionsFilter = { text: 'anti-secret', project: 'commun', model: 'gemini-4-carbon' };
      selectAnonymous(true);
      assert.deepEqual(state.sessionsFilter, { text: '', project: 'commun', model: 'gemini-4-carbon' });
      // Turning off anonymous mode leaves nothing to hide
      state.sessionsFilter.text = 'carbon';
      selectAnonymous(false);
      assert.equal(state.sessionsFilter.text, 'carbon');
    });
  }
});

test('key figures: "partial total" stays with API-equivalent, in dollars and tokens', async () => {
  for (const unit of ['usd', 'jetons']) {
    await withView(() => {
      globalThis.document.createElement = fakeElement;
      const read = () => {
        const el = fakeElement();
        VIEW_DRAWS.vueCles(el, ctx);
        return el.children.map(textOf);
      };
      const partials = read().filter(block => block.includes('total partiel'));
      assert.equal(partials.length, 1, unit);
      assert.match(partials[0], /^ ?Équivalent API/);
      filterModel('claude-opus-5-5');
      assert.ok(!read().some(block => block.includes('partiel')), unit);
    }, { unit });
  }
});

test('daily spend and delta: large tile and top summary sentence, with Antigravity data', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-13T12:00:00Z') });
  const read = name => {
    const el = fakeElement();
    VIEW_DRAWS[name](el, ctx);
    const join = n => (typeof n === 'string' ? n : n.children.map(join).join(''));
    return join(name === 'vueCles' ? el.children[0] : el).replace(/\s/g, ' ');
  };
  await withView(() => {
    globalThis.document.createElement = fakeElement;
    // Dec 13: three unpriced replies
    assert.match(read('vueCles'), /Aujourd'hui, journée en cours : inconnu/);
    t.mock.timers.setTime(Date.parse('2026-12-20T12:00:00Z'));
    assert.match(read('vueCles'), /Dernier jour actif, 13 déc\. : inconnu/);
    filterModel('claude-opus-5-5');
    assert.match(read('vueCles'), /Dernier jour actif, 10 déc\. : 0,10 \$/);
    state.period = '2026-12-12..2026-12-13';
    assert.doesNotMatch(read('vueCles'), /Dernier jour actif/);
  });
  const byDay = (...rows) => ok(rows.map(([jour, cout, fields]) => (
    row({ jour, cout, modele: 'gemini-4-carbon', ...fields }))));
  const sentence = async (prev, total, fields, lang = 'fr') => {
    let shown;
    await withView(() => {
      globalThis.document.createElement = fakeElement;
      const modeles = byDay(['2026-12-01', 0], ['2026-12-05', prev], ['2026-12-10', total, fields]);
      state.tables = { ...state.tables, modeles };
      state.period = '2026-12-07..2026-12-10';
      shown = read('vueResume');
    }, { lang });
    return shown;
  };
  assert.match(await sentence(61, 166), /: 166 \$, contre 61 \$ les 4 jours d'avant \(\+172 %\)\.$/);
  assert.match(await sentence(166, 61), /d'avant \(−63 %\)\.$/);
  assert.match(await sentence(61, 166, { appelsIncomplets: 1 }), /contre 61 \$ les 4 jours d'avant\.$/);
  // Partially known cost: row has a dollar amount, but too low
  assert.match(await sentence(61, 166, { appelsSansTarif: 1 }), /contre 61 \$ les 4 jours d'avant\.$/);
  // 50.6 and 51.4 both format as $51
  assert.match(await sentence(50.6, 51.4), /: 51 \$, contre 51 \$ les 4 jours d'avant\.$/);
  assert.match(await sentence(61, 166, {}, 'en'), /: \$166, against \$61 over the previous 4 days \(\+172%\)\.$/);
  await withView(() => {
    globalThis.document.createElement = fakeElement;
    filterModel('claude-opus-5-5');
    assert.match(read('vueCles'), /Last active day, Dec 10: \$0\.10/);
    t.mock.timers.setTime(Date.parse('2026-12-13T12:00:00Z'));
    assert.match(read('vueCles'), /Today so far: \$0$/);
  }, { lang: 'en' });
});

test('top sentence in tokens (#191): unit word follows the first known amount, in both views', async () => {
  // Tokens in previous period (Dec 5) and selected period (Dec 10)
  const sentence = async (prev, total, options = {}) => {
    const { lang = 'fr', period = '2026-12-07..2026-12-10', model, ...fields } = options;
    const days = [['2026-12-01', 0], ['2026-12-05', prev], ['2026-12-10', total]];
    const rows = ok(days.map(([jour, jetons]) => row({ jour, jetons, modele: 'claude-opus-5-5' })));
    // The other source has different tokens: reading it by mistake would change the sentence
    const other = ok(days.map(([jour]) => row({ jour, jetons: 777, modele: 'claude-opus-5-5' })));
    const read = [];
    for (const wantedSource of ['claude', 'antigravity']) {
      const [fromClaude, fromAntigravity] = wantedSource === 'claude' ? [rows, other] : [other, rows];
      const raw = {
        ...both(), jours: fromClaude, modeles: fromClaude,
        jours_antigravity: fromAntigravity, modeles_antigravity: fromAntigravity,
      };
      await withPage(raw, { unit: 'jetons', ...fields, lang, wantedSource }, () => {
        globalThis.document.createElement = fakeElement;
        assert.equal(ctx.source, wantedSource);
        state.period = period;
        if (model) filterModel(model);
        const el = fakeElement();
        VIEW_DRAWS.vueResume(el, ctx);
        read.push(el.children.map(n => (typeof n === 'string' ? n : n.children.join(''))).join('').replace(/\s/g, ' '));
      });
    }
    assert.equal(read[0], read[1], 'same sentence in both views');
    return read[0];
  };
  assert.match(await sentence(1.5e9, 1.8e9), / : 1,8 Md jetons, contre 1,5 Md les 4 jours d'avant \(\+20 %\)\.$/);
  assert.match(
    await sentence(1.5e9, 1.8e9, { lang: 'en' }), /: 1\.8B tokens, against 1\.5B over the previous 4 days \(\+20%\)\.$/,
  );
  // 1.76B and 1.84B both format as 1.8B: no "+5%" beside it
  assert.match(await sentence(1.76e9, 1.84e9), / : 1,8 Md jetons, contre 1,8 Md les 4 jours d'avant\.$/);
  // Unknown total: comparison carries the unit word, otherwise nothing would state it
  assert.match(await sentence(1.5e9, null), / : non fourni, contre 1,5 Md jetons les 4 jours d'avant\.$/);
  assert.match(await sentence(1.5e9, null, { lang: 'en' }), /: not provided, against 1\.5B tokens over/);
  assert.match(await sentence(null, null), / : non fourni\.$/);
  assert.match(await sentence(null, 1.8e9), / : 1,8 Md jetons\.$/);
  const oneDay = { period: '2026-12-10..2026-12-10' };
  assert.match(await sentence(5, 2, oneDay), /^Le 10 déc\. : 2 jetons, contre 0 la veille\.$/);
  assert.match(await sentence(5, 1, oneDay), / : 1 jeton, /);
  assert.match(await sentence(5, 0, oneDay), / : 0 jeton, /);
  assert.match(await sentence(5, 0, { ...oneDay, lang: 'en' }), /: 0 tokens, /);
  assert.match(await sentence(5, 1, { ...oneDay, lang: 'en' }), /: 1 token, /);
  assert.match(await sentence(5, 9, { model: 'claude-opus-5-5' }), /Opus 5\.5, du .* : 9 jetons, contre 5 les/);
  // In dollars, the $ sign suffices
  assert.doesNotMatch(await sentence(5, 9, { unit: 'usd' }), /jeton/);
});

test('sessions: tooltip hidden when table becomes empty under the pointer', async () => {
  const clear = {
    'no match': () => { state.sessionsFilter = { text: 'introuvable', project: '', model: '' }; },
    'unreadable table': () => { state.tables = { ...state.tables, sessions: { status: 'error', data: [] } }; },
  };
  for (const [name, apply] of Object.entries(clear)) {
    await withView(() => {
      globalThis.document.createElement = fakeElement;
      const tip = { hidden: false }, body = fakeElement();
      body.closest = () => ({ querySelector: () => tip });
      apply();
      VIEW_DRAWS.vueSessions(body, ctx);
      assert.equal(tip.hidden, true, name);
    });
  }
});

test('Claude sessions: per-type tokens on hover, nothing for an older export', async () => {
  const { reflexion: _, ...fresh } = session({ modele: 'Opus 5.5', jour: '2026-12-01', jourFin: '2026-12-01' });
  Object.assign(fresh, { entree: 1, ecritureCache: 2, lectureCache: 3, sortie: 4, jetons: 10, sousAgents: 5 });
  const { entree: _e, ecritureCache: _c, lectureCache: _l, sortie: _s, ...legacy } = fresh;
  const hover = () => {
    const frame = new Node('section'), body = new Node('tbody');
    frame.querySelector = () => null;
    body.closest = () => frame;
    VIEW_DRAWS.vueSessions(body, ctx);
    body.children[0].listeners.pointermove?.({ clientX: 0, clientY: 0 });
    const [tip] = frame.children;
    return { open: !tip.hidden, lines: tip.children.map(e => e.textContent) };
  };
  const expected = {
    fr: [
      'Opus 5.5', 'Contexte relu (cache) : 3', 'Entrée neuve : 1', 'Écriture du cache : 2', 'Sortie : 4',
      'Sous-agents : 5',
    ],
    en: [
      'Opus 5.5', 'Context read back (cache): 3', 'Fresh input: 1', 'Cache write: 2', 'Output: 4', 'Subagents: 5',
    ],
  };
  for (const [lang, lines] of Object.entries(expected)) {
    await withPage({ ...claude(), sessions: ok([fresh]) }, { lang }, () => {
      const read = hover();
      assert.ok(read.open);
      assert.deepEqual(read.lines.map(l => l.replaceAll('\u00a0', ' ')), lines);
    });
  }
  await withPage({ ...claude(), sessions: ok([legacy]) }, {}, () => assert.equal(hover().open, false));

  // Antigravity sessions (#139): omits Reasoning when reflexion is null, includes it (outside total) when provided
  await withView(() => {
    assert.deepEqual(hover().lines.map(l => l.replace(/[\u00a0\u202f]/g, ' ')), [
      'Gemini 4 Carbon', 'Contexte relu (cache) : 80', 'Entrée neuve : 10', 'Écriture du cache : non fourni',
      'Sortie : 10', 'Sous-agents : 0',
    ]);
  }, { raw: { ...both(), sessions_antigravity: ok([session({ reflexion: null })]) } });
  const withReasoning = { ...both(), sessions_antigravity: ok([session({ reflexion: 1500, sousAgents: 20 })]) };
  await withView(() => {
    assert.deepEqual(hover().lines.map(l => l.replace(/[\u00a0\u202f]/g, ' ')), [
      'Gemini 4 Carbon', 'Contexte relu (cache) : 80', 'Entrée neuve : 10', 'Écriture du cache : non fourni',
      'Sortie : 10', 'Réflexion (hors total) : 1,5 k', 'Sous-agents : 20',
    ]);
  }, { raw: withReasoning });
  await withView(() => {
    assert.deepEqual(hover().lines.map(l => l.replace(/[\u00a0\u202f]/g, ' ')), [
      'Gemini 4 Carbon', 'Context read back (cache): 80', 'Fresh input: 10', 'Cache write: not provided',
      'Output: 10', 'Reasoning (not in total): 1.5K', 'Subagents: 20',
    ]);
  }, { raw: withReasoning, lang: 'en' });
  // reflexion: 0 is a known zero (not null), so it stays visible rather than being omitted (#139)
  await withView(() => {
    assert.ok(hover().lines.some(l => l.replace(/[\u00a0\u202f]/g, ' ') === 'Réflexion (hors total) : 0'));
  }, { raw: { ...both(), sessions_antigravity: ok([session({ reflexion: 0 })]) } });
});

test('sessions: any session active during the period, even if finished later', async () => {
  const rows = [['a', '08', '09'], ['b', '09', '10'], ['c', '08', '12'], ['d', '10', '10'], ['e', '07', '08']]
    .map(([id, day, end]) => session({ session: id, jour: `2026-12-${day}`, jourFin: `2026-12-${end}` }));
  const active = (period, last = '2026-12-12') => (
    sessionsInPeriod(rows, period, last).map(r => r.session).join('')
  );
  assert.equal(active('2026-12-09..2026-12-09'), 'abc');
  assert.equal(active('2026-12-11..2026-12-11'), 'c');
  assert.equal(active('tout'), 'abcde');
  assert.equal(active('7'), 'abcde');
  assert.equal(active('7', '2026-12-15'), 'abcd'); // since Dec 9: e, ended Dec 8, is outside
  assert.equal(active('7', undefined), 'abcde');
  assert.equal(sessionsInPeriod([], '7').length, 0);
  // Straddling New Year: active in both years
  const straddling = [{ jour: '2025-12-31', jourFin: '2026-01-01' }];
  assert.deepEqual(['2024', '2025', '2026'].map(y => sessionsInPeriod(straddling, y).length), [0, 1, 1]);
  // Table and per-session average follow the same rule in both views
  const raw = { ...both(), sessions_antigravity: ok(rows), sessions: ok(rows) };
  for (const view of [ANTIGRAVITY, {}]) {
    await withPage(raw, { ...view, period: '2026-12-10..2026-12-10' }, () => {
      const { filteredTotal } = filterSessions(ctx.table('sessions').data, { period: state.period });
      assert.equal(filteredTotal, 3);
      if (view === ANTIGRAVITY) assert.equal(computeKeyFigures(ctx).sessions, 3);
    });
  }
});

test('tokens: averages per reply and per session in displayed unit, including unpriced replies', async () => {
  await withView(() => {
    const s = computeKeyFigures(ctx);
    assert.deepEqual([s.perReply, s.perSession], [60, 100]); // 300 tokens, 5 replies, 3 sessions
    close(s.perMillion, 2000); // always a cost
    assert.equal(computeModels(ctx).find(m => m.unpriced).perReply, 100 / 3);
    const { columns: days } = computeTrends(ctx, 'jours');
    assert.deepEqual([days[0].total, days.at(-1).other], [200, null]);
  }, { unit: 'jetons', period: '2026-12-10..2026-12-13' });
});

test('sessions: top 30 largest in chosen unit, in both views; CSV keeps them all', async () => {
  const rows = ok([
    session({ session: 'longue', cout: 1, jetons: 5000 }),
    ...Array.from({ length: 31 }, (_, i) => session({ session: `s${i}`, cout: 10 + i, jetons: 100 })),
  ]);
  const raw = { ...both(), sessions_antigravity: rows, sessions: rows };
  const ids = () => readSessions(ctx).displayed.map(r => r.session);
  const csv = () => buildSessionsCsv(ctx).content.split('\r\n').toSorted();
  for (const view of [ANTIGRAVITY, {}]) {
    await withPage(raw, view, () => {
      assert.deepEqual([ids().length, ids()[0], ids().includes('longue')], [30, 's30', false]);
      const inDollars = csv();
      selectUnit('jetons');
      assert.deepEqual([ids().length, ids()[0], ids().at(-1)], [30, 'longue', 's2']);
      const kept = ids().toSorted();
      state.sort = { field: 'cout', dir: -1 };
      assert.deepEqual([ids()[0], ids().at(-1)], ['s30', 'longue']);
      assert.deepEqual(ids().toSorted(), kept);
      assert.deepEqual(csv(), inDollars);
      assert.equal(buildSessionsCsv(ctx).rowCount, 32);
    });
  }
});

test('sessions: sort, gauge and column follow dollars / tokens toggle, unless sorted elsewhere', async () => {
  const raw = { ...both(), sessions_antigravity: ok([
    session({ session: 'chere', cout: 9, jetons: 100 }), session({ session: 'longue', cout: 1, jetons: 400 }),
  ]) };
  await withView(() => {
    globalThis.document.createElement = fakeElement;
    const order = () => readSessions(ctx).displayed.map(r => r.session);
    // Columns with a gauge: 4 = tokens, 5 = cost
    const gauges = () => {
      const body = fakeElement();
      body.closest = () => null;
      VIEW_DRAWS.vueSessions(body, ctx);
      return body.children[0].children.flatMap((td, i) => (
        td.children.some(e => e.className === 'cc-vue-jauge') ? [i] : []
      ));
    };
    assert.deepEqual([order(), gauges()], [['chere', 'longue'], [5]]);
    selectUnit('jetons');
    assert.deepEqual([order(), gauges()], [['longue', 'chere'], [4]]);
    selectUnit('usd');
    assert.deepEqual(order(), ['chere', 'longue']);
    state.sort = { field: 'appels', dir: 1 };
    selectUnit('jetons');
    assert.deepEqual(state.sort, { field: 'appels', dir: 1 });
    // Switching views while already in tokens mode sorts by tokens
    selectSource('claude');
    assert.equal(state.sort.field, 'totalJetons');
    selectUnit('usd');
    assert.equal(state.sort.field, 'cout');
    selectUnit('jetons');
    selectSource('antigravity');
    assert.equal(state.sort.field, 'totalJetons');
  }, { raw });
});

test('models: price caveat near share in dollars, on the "Cost" line in tokens', async () => {
  // Sparkline is not tested here: every d3 call returns the same proxy
  const trace = new Proxy({}, { get: (_, name) => () => (name === 'node' ? '' : trace) });
  const prevD3 = globalThis.d3;
  globalThis.d3 = { create: () => trace };
  try {
    for (const [unit, expected] of [['usd', [true, false]], ['jetons', [false, true]]]) {
      await withView(() => {
        globalThis.document.createElement = fakeElement;
        const el = Object.assign(fakeElement(), { contains: () => false });
        VIEW_DRAWS.vueModeles(el, ctx);
        const [head, , , facts] = el.children[0].children;
        assert.deepEqual([head, facts].map(x => textOf(x).includes('prix supposé')), expected, unit);
      }, { unit });
    }
  } finally {
    globalThis.d3 = prevD3;
  }
});

test('key figures: nothing to measure displays "—"; an unknown total is not "partial"', async () => {
  const read = period => {
    state.period = period;
    globalThis.document.createElement = fakeElement;
    const el = fakeElement();
    VIEW_DRAWS.vueCles(el, ctx);
    return el.children.map(textOf).join(' | ');
  };
  await withView(() => {
    const empty = read('2026-12-11..2026-12-12');
    assert.doesNotMatch(empty, /inconnu|non fourni/);
    assert.match(empty, /Coût par réponse —/);
    const noPrice = read('2026-12-13..2026-12-13');
    assert.match(noPrice, /Équivalent API inconnu/);
    assert.match(noPrice, /Coût par réponse inconnu/);
    assert.doesNotMatch(noPrice, /partiel|par million|par session/);
  });
});

test('session search: matches displayed date (time zone, non-breaking spaces) and YYYY-MM-DD', async () => {
  await withView(() => {
    const find = text => {
      state.sessionsFilter = { text, project: '', model: '' };
      return readSessions(ctx).filteredTotal;
    };
    const displayed = ctx.parisDateTime(new Date('2026-12-10T09:00:00Z'), true);
    assert.match(displayed, /10:00/);
    const queries = [displayed, displayed.replace(/\s/g, ' '), '10 déc', '10:00', '2026-12-10', '09:00'];
    assert.deepEqual(queries.map(find), [3, 3, 3, 3, 3, 0]);
  });
});

test('dates: "1er" of the month in French only, leaving other numbers untouched', () => {
  assert.deepEqual(['2026-12-01', '2026-12-11', '2026-12-21'].map(d => shortDay(d, 'fr')),
    ['1er déc.', '11 déc.', '21 déc.']);
  assert.equal(longDay('2026-12-01', 'fr', true), 'mardi 1er décembre 2026');
  assert.equal(shortDay('2026-12-01', 'en'), 'Dec 1');
});

test('CSV: separate files, null spelled out, token breakdown, caveats in Pricing column', async () => {
  const TOKENS = '10,non fourni,80,10,non fourni';
  await withView(() => {
    const { fileName, content, rowCount } = buildSessionsCsv(ctx);
    assert.equal(fileName, 'conso-tokens-sessions-antigravity.csv');
    assert.equal(rowCount, 3);
    assert.deepEqual(content.split('\r\n').slice(1), [
      `c3,(sans dossier),2026-12-10 09:00,Gemini 4 Carbon,prix supposé,1,0,90,1,100,${TOKENS}`,
      `a1,commun,2026-12-10 09:00,Gemini 4 Carbon,coût partiel,1,non fourni,non fourni,0.123456,100,${TOKENS}`,
      `b2,anti-secret,2026-12-10 09:00,Gemini 9 Inconnu,sans tarif,3,0,90,inconnu,non fourni,${TOKENS}`,
    ]);
    assert.deepEqual(buildDaysCsv(ctx).content.split('\r\n').slice(1), [
      `2026-12-10,Claude Opus 5.5,1,0.1,100,${TOKENS}`, `2026-12-10,Gemini 4 Hydrogen Tiered,1,0.3,100,${TOKENS}`,
      `2026-12-13,Gemini 9 Inconnu,3,inconnu,100,${TOKENS}`,
    ]);
    filterModel('gemini-4-carbon');
    state.period = '2026-12-10..2026-12-10';
    assert.deepEqual(buildHoursCsv(ctx).content.split('\r\n').slice(1),
      [`2026-12-10,9,Gemini 4 Carbon,1,0.4,100,${TOKENS}`]);
  });
  await withView(() => {
    const { fileName, content } = buildSessionsCsv(ctx);
    assert.equal(fileName, 'conso-tokens-antigravity-sessions.csv');
    assert.match(content, /a1,commun,.*,partial cost,1,not provided,not provided,/);
  }, { lang: 'en' });
  assert.deepEqual(sessionNotes({ cout: 1, partiel: false, coutSuppose: 0, appelsSansTarif: 0 }), []);
});

test('filters: search and sort on displayed model name, filter value on model code', () => {
  const rows = antigravity().sessions_antigravity.data;
  const search = filter => filterSessions(rows, { period: 'tout', filter, modelName }).matching
    .map(r => r.session);
  assert.deepEqual(search({ text: '4 carbon' }), ['c3', 'a1']);
  assert.deepEqual(search({ model: 'gemini-9-inconnu' }), ['b2']);
});

test('page: shared blocks for both sources, Claude-specific at bottom; source themes', () => {
  const html = readFileSync(new URL('../../plugin/dashboard/page/index.html', import.meta.url), 'utf8');
  assert.match(html, /<h1 id="titre">conso-tokens<\/h1>/);
  const content = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  const shared = ['synthese', 'modeles', 'tendances', 'heures', 'repartition', 'dossiers', 'sessions', 'qualite'];
  // Direct children of <main>: 8 spaces. A source-only card is only allowed among shared ones at the top:
  // plan (Claude), then quotas (Antigravity).
  const blocks = [...content.matchAll(/^ {8}<(?:section|div|header)\b[^>]*>/gm)].map(m => m[0]);
  const isClaude = blocks.map(b => b.includes('data-pour="claude"'));
  const ids = blocks.map(b => /\bid="([\w-]+)"/.exec(b)?.[1]);
  assert.deepEqual(ids.filter((id, i) => id && !blocks[i].includes('data-pour=')), shared);
  assert.deepEqual(ids.slice(0, 3), [undefined, 'forfait', 'quotas']);
  assert.ok(blocks[2].includes('data-pour="antigravity"'));
  const firstSpecific = ids.lastIndexOf('qualite') + 1;
  assert.ok(isClaude[1] && isClaude.slice(firstSpecific).every(Boolean));
  assert.ok(ids.slice(firstSpecific).includes('plafond') && ids.slice(firstSpecific).includes('reconstructions'));
  // Every nav link points to a card shown in the same views as itself
  for (const [, target, targetFor] of html.matchAll(/<a href="#([\w-]+)"(?: data-pour="(\w+)")?>/g)) {
    const block = blocks[ids.indexOf(target)];
    assert.ok(block, target);
    if (target !== 'plafond') assert.equal(block.includes('data-pour="claude"'), targetFor === 'claude', target);
  }
  const css = readFileSync(new URL('../../plugin/dashboard/page/theme.css', import.meta.url), 'utf8');
  assert.match(css, /\.cc:not\(\.cc-source-antigravity\) \[data-pour="antigravity"\],\s*\.cc\.cc-source-antigravity/);
  // Grid containers do not override [data-absent] flex centering; single-folder active state & #modeles header rules
  assert.match(css, /\[data-absent\],\s*\.cc \[data-absent\]\s*\{\s*display:\s*flex;/);
  assert.match(css, /\.cc-vue-cles\[data-absent\]\s*\{[^}]*background:\s*var\(--color-panel\)/);
  assert.match(css, /\.cc-vue-dossiers button\[aria-pressed="true"\]/);
  assert.match(css, /#modeles \.cc-titre\s*\{\s*min-height:\s*28px;\s*\}/);
  assert.match(css, /#modeles \[data-draw="vuePartOpus"\]\s*\{\s*margin-left:\s*auto;\s*\}/);
});

test('sessions numeric sort (#139): null stays at bottom in both directions, distinct from 0', async () => {
  const sessions = ok([
    session({ session: 'zero', appels: 0, cout: 0, jetons: 0, sousAgents: 0, ctxMax: 0 }),
    session({ session: 'small', appels: 2, cout: 0.5, jetons: 100, sousAgents: 20, ctxMax: 50 }),
    session({ session: 'unknown', appels: null, cout: null, jetons: null, sousAgents: null, ctxMax: null, ...UNPRICED,
      appels: null }),
  ]);
  await withView(() => {
    for (const field of ['cout', 'totalJetons', 'jetons', 'partSousAgents', 'ctxMax', 'appels']) {
      state.sort = { field, dir: 1 };
      assert.deepEqual(readSessions(ctx).displayed.map(r => r.session), ['zero', 'small', 'unknown'], `${field} asc`);
      assert.equal(buildSessionsCsv(ctx).content.split('\r\n').at(-1).startsWith('unknown,'), true, `${field} csv asc`);
      state.sort = { field, dir: -1 };
      assert.deepEqual(readSessions(ctx).displayed.map(r => r.session), ['small', 'zero', 'unknown'], `${field} desc`);
      assert.equal(
        buildSessionsCsv(ctx).content.split('\r\n').at(-1).startsWith('unknown,'), true, `${field} csv desc`,
      );
    }
  }, { raw: { ...both(), sessions_antigravity: sessions } });
});

test('sessions error path & #modeles header (#139): clears stale toolbar without leaking folder names', async () => {
  const broken = { ...both(), sessions_antigravity: { status: 'error', data: [] } };
  await withPage(broken, {}, () => {
    const projSel = new Node('select'), modSel = new Node('select'), countEl = new Node('span');
    const resetBtn = new Node('button'), searchInput = new Node('input');
    const body = new Node('tbody'), showAll = new Node('button'), opusShare = new Node('span');
    const foldersBox = new Node('div');
    body.closest = () => null;
    const prevQsa = globalThis.document.querySelectorAll;
    globalThis.document.querySelectorAll = sel => ({
      '[data-sessions-projet]': [projSel], '[data-sessions-modele]': [modSel],
      '[data-sessions-compte]': [countEl], '[data-sessions-reset]': [resetBtn],
      '[data-sessions-recherche]': [searchInput],
    }[sel] ?? prevQsa(sel));
    try {
      // Populate toolbar from valid Claude sessions first
      state.tables.sessions = ok([session({ session: 'c1', projet: 'claude-seul', modele: 'Opus 5.5' })]);
      VIEW_DRAWS.vueSessions(body, ctx);
      assert.equal(projSel.children.length, 2);
      assert.equal(countEl.textContent, '1 session');

      // Single folder in #dossiers sets aria-pressed="true" when selected; folder filter does not show #modeles button
      state.tables.projets = ok([{ jour: '2026-12-01', projet: 'claude-seul', cout: 30, jetons: 500 }]);
      state.sessionsFilter = { text: '', project: 'claude-seul', model: '' };
      VIEW_DRAWS.vueDossiers(foldersBox, ctx);
      assert.equal(foldersBox.children.length, 1);
      assert.equal(foldersBox.children[0].getAttribute('aria-pressed'), 'true');
      VIEW_DRAWS.vueTout(showAll, ctx);
      assert.equal(showAll.hidden, true);
      state.sessionsFilter = { text: '', project: 'claude-seul', model: 'Opus 5.5' };
      VIEW_DRAWS.vueTout(showAll, ctx);
      assert.equal(showAll.hidden, false);

      // Empty Opus share hides its node so #modeles .cc-titre has no phantom flex item
      VIEW_DRAWS.vuePartOpus(opusShare, ctx);
      assert.equal(opusShare.hidden, false);

      // Switch to Antigravity whose sessions table errored: stale Claude folders, models and count are cleared
      selectSource('antigravity');
      VIEW_DRAWS.vueSessions(body, ctx);
      assert.equal(projSel.children.length, 1);
      assert.equal(modSel.children.length, 1);
      assert.equal(countEl.textContent, '');
      assert.equal(resetBtn.hidden, true);

      // Active folder filter while sessions is errored + anonymous mode: real name never stays in <select>
      state.sessionsFilter = { text: 'anti-secret', project: 'anti-secret', model: '' };
      selectAnonymous(true);
      VIEW_DRAWS.vueSessions(body, ctx);
      assert.equal(searchInput.value, '');
      assert.doesNotMatch(projSel.children.map(o => `${o.value}:${o.textContent}`).join(','), /anti-secret/);
      assert.equal(resetBtn.hidden, false);

      state.tables.modeles = ok([row({ jour: '2026-12-10', modele: 'gemini-4-carbon', cout: 1 })]);
      VIEW_DRAWS.vuePartOpus(opusShare, ctx);
      assert.equal(opusShare.hidden, true);
    } finally {
      globalThis.document.querySelectorAll = prevQsa;
    }
  });
});
