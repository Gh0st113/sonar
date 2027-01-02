// Data age, under the top summary sentence: one per source, ticking on its own while the page stays open.
// Run: node --test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readableSource, antigravityView } from '../../plugin/dashboard/page/antigravity.js';
import {
  hasBatchError, bindClock, ctx, state, hasUnsavedForReload, tickClock,
} from '../../plugin/dashboard/page/app.js';
import { claudeView } from '../../plugin/dashboard/page/claude.js';
import { LANGUAGES } from '../../plugin/dashboard/page/glossary.js';
import { bindReload } from '../../plugin/dashboard/page/update.js';
import { VIEW_DRAWS, drawAge } from '../../plugin/dashboard/page/charts-view.js';
import { labels } from '../../plugin/dashboard/page/labels.js';
import { computeAge } from '../../plugin/dashboard/page/view-calc.js';
import { Node, createDocument } from './test-dom.mjs';

const ok = data => ({ status: 'ok', data });
const errored = { status: 'error', data: [] };
const READ_CLAUDE = '2026-12-22T13:05:00.000Z', READ_ANTIGRAVITY = '2026-12-20T08:00:00.000Z';
const MINUTE = 6e4, HOUR = 60 * MINUTE;
const settings = (genereLe, timeZone = 'Europe/Paris') => ok([{ jourNum: 0, heureUTC: '10:00', timeZone, genereLe }]);
const TABLES = ['jours', 'projets', 'modeles', 'sessions', 'compactages'];
const bothSources = () => ({
  reglages: settings(READ_CLAUDE), reglages_antigravity: ok([{ genereLe: READ_ANTIGRAVITY }]),
  ...Object.fromEntries(TABLES.map(name => [`${name}_antigravity`, ok([])])),
});

let beforeState, localServer;
const setLang = lang => {
  state.lang = labels.lang = lang;
  labels.formats = LANGUAGES[lang];
};
before(() => { beforeState = { document: globalThis.document, location: globalThis.location, state: { ...state } }; });
beforeEach(() => {
  localServer = true;
  globalThis.document = {
    ...createDocument(),
    head: { querySelector: s => (localServer && s.includes('conso-local-api') ? {} : null) },
  };
  setLang('fr');
});
after(() => {
  Object.assign(state, beforeState.state);
  setLang(beforeState.state.lang);
  for (const name of ['document', 'location']) {
    if (beforeState[name] === undefined) delete globalThis[name];
    else globalThis[name] = beforeState[name];
  }
});

// Displayed text `after` ms after Claude Code logs were read; null: nothing displayed
function render(tables, afterMs = 0) {
  state.tables = tables;
  const el = new Node('p');
  drawAge(el, ctx, Date.parse(READ_CLAUDE) + afterMs);
  return el.hidden ? null : { text: el.textContent, stale: el.className === 'cc-age-ancien' };
}

test('age: just now, in minutes, in hours, then the date past one day', () => {
  const tables = { reglages: settings(READ_CLAUDE) };
  const cases = [
    [59e3, 'Données à jour à l\'instant', 'Data updated just now', false],
    [12 * MINUTE + 5e3, 'Données à jour il y a 12 min', 'Data updated 12 min ago', false],
    [59 * MINUTE + 59e3, 'Données à jour il y a 59 min', 'Data updated 59 min ago', false],
    [HOUR, 'Données à jour il y a 1 h', 'Data updated 1 h ago', false],
    [24 * HOUR + 59e3, 'Données à jour il y a 24 h', 'Data updated 24 h ago', false],
    [24 * HOUR + MINUTE, 'Données du 22 déc. à 14:05 : cliquez sur Actualiser',
      'Data from Dec 22 at 2:05 PM: click Refresh', true],
    // Clock behind the export: never a negative age
    [-3 * HOUR, 'Données à jour à l\'instant', 'Data updated just now', false],
  ];
  for (const [afterMs, fr, en, stale] of cases) {
    setLang('fr');
    assert.deepEqual(render(tables, afterMs), { text: fr, stale });
    setLang('en');
    // Intl separates the time and "PM" with a narrow no-break space
    const shown = render(tables, afterMs);
    assert.deepEqual({ ...shown, text: shown.text.replace(/\s/g, ' ') }, { text: en, stale });
  }
});

test('stale data: year if it changed, configured time zone, no click hint without local server', () => {
  const tables = { reglages: settings(READ_CLAUDE) };
  assert.match(render(tables, 15 * 24 * HOUR).text, /^Données du 22 déc\. 2026 à 14:05/);
  // 13:05 UTC: already Dec 23 in Auckland
  assert.match(
    render({ reglages: settings(READ_CLAUDE, 'America/New_York') }, 48 * HOUR).text, /du 22 déc\. à 08:05/,
  );
  assert.match(
    render({ reglages: settings(READ_CLAUDE, 'Pacific/Auckland') }, 48 * HOUR).text, /du 23 déc\. à 02:05/,
  );
  localServer = false;
  assert.equal(render(tables, 48 * HOUR).text, 'Données du 22 déc. à 14:05');
});

test('after Refresh: warning turns off, and line clears for an export without timestamp', () => {
  const el = new Node('p');
  const read = (genereLe, afterMs) => {
    state.tables = { reglages: settings(genereLe) };
    drawAge(el, ctx, Date.parse(READ_CLAUDE) + afterMs);
    return [el.hidden, el.className.includes('cc-age-ancien'), el.textContent];
  };
  assert.equal(read(READ_CLAUDE, 48 * HOUR)[1], true);
  assert.deepEqual(read(READ_CLAUDE, 5 * MINUTE), [false, false, 'Données à jour il y a 5 min']);
  assert.deepEqual(read(null, 0), [true, false, '']);
});

test('missing or unreadable timestamp: nothing shown, never a fabricated age', () => {
  for (const genereLe of [undefined, null, '', 'hier']) {
    assert.equal(render({ reglages: settings(genereLe) }), null, String(genereLe));
  }
  assert.equal(render({}), null);
  assert.equal(render({ reglages: ok([]) }), null);
});

test('one age per source: switching back and forth without mixing, even when reglages errored', () => {
  const raw = bothSources();
  const read = view => { state.tables = view(raw); return ctx.generatedAt(); };
  assert.equal(read(claudeView), Date.parse(READ_CLAUDE));
  assert.equal(read(antigravityView), Date.parse(READ_ANTIGRAVITY));
  assert.equal(ctx.timeZone(), 'Europe/Paris');
  assert.equal(read(claudeView), Date.parse(READ_CLAUDE), 'Antigravity view mutated Claude Code table');
  raw.reglages = errored;
  assert.equal(read(antigravityView), Date.parse(READ_ANTIGRAVITY));
  assert.equal(state.tables.reglages.status, 'error');
});

test('older export: no age in Antigravity view, no banner and no Claude Code age', () => {
  const { reglages_antigravity: _, ...legacy } = bothSources();
  state.tables = antigravityView(legacy);
  assert.equal(computeAge(ctx), null);
  assert.equal(hasBatchError(state.tables), false);
  state.tables = antigravityView({ ...legacy, reglages_antigravity: errored });
  assert.equal(computeAge(ctx), null);
  assert.equal(hasBatchError(state.tables), true, 'table present but unreadable: banner reports it');
});

test('read timestamp alone does not make the Antigravity source readable', () => {
  const unreadable = Object.fromEntries(TABLES.map(name => [`${name}_antigravity`, errored]));
  assert.equal(readableSource('antigravity', { ...bothSources(), ...unreadable }), false);
  assert.equal(readableSource('antigravity', bothSources()), true);
});

test('page left open: age and plan every minute, everything on day or week rollover', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T14:00:00Z') });
  const draws = [], origin = { ...VIEW_DRAWS };
  for (const name of Object.keys(VIEW_DRAWS)) VIEW_DRAWS[name] = () => draws.push(name);
  globalThis.document.querySelectorAll = s => (
    s.startsWith('[data-draw=') ? [Object.assign(new Node('p'), { hasChildNodes: () => true })] : []);
  const afterTime = (instant, loaded = true) => {
    draws.length = 0;
    Object.assign(state, { loaded, source: 'antigravity', tables: antigravityView(bothSources()) });
    t.mock.timers.setTime(Date.parse(instant));
    tickClock();
    return draws.includes('vueTendances') ? 'all' : draws.join();
  };
  const minute = 'vueAge,vueForfait,vueQuotaGemini,vueQuotaTiersVolet,vueQuotaTiersResume,vueQuotaTiers';
  try {
    assert.equal(afterTime('2026-12-22T14:00:00Z', false), '', 'nothing before first load');
    assert.equal(afterTime('2026-12-22T14:00:00Z'), 'all', 'first reference tick');
    assert.equal(afterTime('2026-12-22T14:01:00Z'), minute);
    // 23:00 UTC: midnight in Paris
    assert.equal(afterTime('2026-12-22T22:59:00Z'), minute);
    assert.equal(afterTime('2026-12-22T23:00:00Z'), 'all');
    assert.equal(afterTime('2026-12-22T23:01:00Z'), minute);
    assert.equal(afterTime('2026-12-27T09:59:00Z'), 'all');
    assert.equal(afterTime('2026-12-27T10:00:00Z'), 'all', 'Sunday 10:00 UTC reset');
    assert.equal(afterTime('2026-12-27T10:01:00Z'), minute);
  } finally {
    Object.assign(VIEW_DRAWS, origin);
  }
});

test('clock: age updates every minute, and immediately when returning to the tab', t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse(READ_CLAUDE) });
  const el = new Node('p'), listeners = {};
  globalThis.document.querySelectorAll = s => (s === '[data-draw="vueAge"]' ? [el] : []);
  globalThis.document.addEventListener = (type, f) => { listeners[type] = f; };
  Object.assign(state, { loaded: true, source: 'claude', tables: { reglages: settings(READ_CLAUDE) } });
  tickClock();
  assert.equal(el.textContent, 'Données à jour à l\'instant');
  bindClock();
  t.mock.timers.tick(5 * MINUTE);
  assert.equal(el.textContent, 'Données à jour il y a 5 min');
  // Hidden tab: the browser throttles or pauses timers
  t.mock.timers.setTime(Date.parse(READ_CLAUDE) + 40 * MINUTE + 1);
  for (const [visibilityState, text] of [['hidden', /./], ['visible', /il y a 40 min$/]]) {
    globalThis.document.visibilityState = visibilityState;
    listeners.visibilitychange();
    assert.match(el.textContent, text);
  }
});

// dashboard.html opened as a file: `date` is the sibling file's timestamp (null: file missing)
function openAsFile({ standalone = true, protocol = 'file:' } = {}) {
  const link = new Node('a'), head = new Node('head'), listeners = {};
  const seen = { reloads: 0, requests: [], unsaved: false };
  globalThis.location = { protocol };
  link.hidden = true;
  let date = null;
  Object.assign(globalThis.document, {
    getElementById: id => (standalone && id === 'conso-data' ? {} : null),
    querySelectorAll: s => (s === '[data-recharger]' ? [link] : []),
    addEventListener: (type, f) => { listeners[type] = f; },
    head: {
      querySelector: globalThis.document.head.querySelector,
      append: tag => {
        head.append(tag);
        tag.remove = () => head.removeChild(tag);
        seen.requests.push(tag.src);
        if (date !== null) globalThis.consoDateDonnees = date;
        tag.listeners[date === null ? 'error' : 'load']();
      },
    },
  });
  const addListener = globalThis.addEventListener;
  globalThis.addEventListener = (type, f) => { listeners[type] = f; };
  try { bindReload({ state, hasUnsaved: () => seen.unsaved, reload: () => { seen.reloads++; } }); }
  finally { globalThis.addEventListener = addListener; }
  const returnToTab = (fileDate, visibilityState = 'visible', event = 'visibilitychange') => {
    date = fileDate;
    globalThis.document.visibilityState = visibilityState;
    listeners[event]();
    return seen.reloads;
  };
  return { link, head, listeners, seen, returnToTab };
}

test('file page: on tab return, reloads only if the sibling date file is newer', () => {
  localServer = false;
  state.raw = { reglages: settings(READ_CLAUDE) };
  const { link, head, seen, returnToTab } = openAsFile();
  try {
    assert.equal(link.hidden, false);
    assert.equal(returnToTab('2026-12-22T13:09:00.000Z', 'hidden'), 0, 'hidden tab: nothing read');
    assert.deepEqual(seen.requests, []);
    assert.equal(returnToTab(READ_CLAUDE), 0, 'same figures');
    assert.match(seen.requests[0], /^dashboard-date\.js\?t=\d+$/);
    assert.equal(returnToTab(READ_ANTIGRAVITY), 0, 'older sibling file: a copy must not loop');
    assert.equal(returnToTab('nonsense'), 0);
    globalThis.consoDateDonnees = undefined;
    assert.equal(returnToTab(null), 0, 'sibling file missing');
    seen.unsaved = true;
    assert.equal(returnToTab('2026-12-22T13:09:00.000Z'), 0, 'a filter or sort would be lost');
    seen.unsaved = false;
    assert.equal(returnToTab('2026-12-22T13:09:00.000Z'), 1);
    // Window stayed visible beside the app: only focus changes
    assert.equal(returnToTab('2026-12-22T13:09:00.000Z', 'visible', 'focus'), 2);
    assert.equal(head.children.length, 0, 'script tags removed');

    let prevented = 0;
    link.listeners.click({ preventDefault: () => { prevented++; } });
    assert.deepEqual([seen.reloads, prevented], [3, 1]);
  } finally {
    delete globalThis.consoDateDonnees;
  }
});

test('file page: visible without focus, checks every minute; pauses while being used', t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse(READ_CLAUDE) });
  localServer = false;
  state.raw = { reglages: settings(READ_CLAUDE) };
  const { listeners, seen, returnToTab } = openAsFile();
  const minute = (visibilityState, focus) => {
    Object.assign(globalThis.document, { visibilityState, hasFocus: () => focus });
    t.mock.timers.tick(MINUTE);
    return [seen.requests.length, seen.reloads];
  };
  try {
    returnToTab(READ_CLAUDE);
    assert.deepEqual(minute('visible', false), [2, 0], 'nothing new');
    returnToTab('2026-12-22T13:09:00.000Z', 'hidden');
    assert.deepEqual(minute('hidden', false), [2, 0], 'hidden tab');
    assert.deepEqual(minute('visible', true), [2, 0], 'page in active use');
    assert.deepEqual(minute('visible', false), [3, 1]);
    // Wheel, pointer and keyboard do not focus the window: wait a full 60 s of idle time (59 s: blocked)
    for (const gesture of ['wheel', 'pointermove', 'keydown']) {
      const [requests, reloads] = [seen.requests.length, seen.reloads];
      t.mock.timers.tick(1000);
      listeners[gesture]();
      t.mock.timers.tick(59_000);
      assert.deepEqual([seen.requests.length, seen.reloads], [requests, reloads], `${gesture}, blocked at 59 s`);
      assert.deepEqual(minute('visible', false), [requests + 1, reloads + 1], `${gesture}, idle minute`);
      // Gesture right on the tick: still blocked at 59 s, reloads at +1 s (exact 60 s)
      listeners[gesture]();
      t.mock.timers.tick(59_000);
      assert.deepEqual([seen.requests.length, seen.reloads], [requests + 1, reloads + 1], `${gesture}, exact 59 s`);
      t.mock.timers.tick(1000);
      assert.deepEqual([seen.requests.length, seen.reloads], [requests + 2, reloads + 2], `${gesture}, exact 60 s`);
    }
    seen.unsaved = true;
    assert.deepEqual(minute('visible', false), [10, 7], 'a filter or sort would be lost');
  } finally {
    delete globalThis.consoDateDonnees;
  }
});

test('auto-reload: waits if a filter, sort, date picker, text selection or active tool would be lost', () => {
  const raw = bothSources();
  for (const name of ['jours', 'jours_antigravity']) raw[name] = ok([{ jour: '2026-12-22' }]);
  const tools = ['claude', 'antigravity'].map(id => ({ id, checked: true }));
  const panel = { hidden: true };
  let selection = '';
  const replaced = ['getSelection', 'localStorage'].map(name => [
    name, Object.getOwnPropertyDescriptor(globalThis, name),
  ]);
  const storage = { 'cc-source': null, 'cc-outils': null, 'cc-ouverture': null };
  const replace = (name, value) => Object.defineProperty(globalThis, name, { configurable: true, value });
  replace('getSelection', () => ({ toString: () => selection }));
  replace('localStorage', { getItem: key => storage[key] ?? null });
  globalThis.document.querySelector = s => (s === '[data-dates-panneau]' ? panel : null);
  const defaults = {
    raw, tools, opening: 'dernier', source: 'claude', unit: 'usd',
    sessionsFilter: { text: '', project: '', model: '' },
    sort: { field: 'cout', dir: -1 }, capSort: { field: 'semaine', dir: -1 },
  };
  const unsaved = (changes = {}) => { Object.assign(state, defaults, changes); return hasUnsavedForReload(); };
  try {
    assert.equal(unsaved(), false, 'no choice: page would reopen the same tool');
    assert.equal(unsaved({ source: 'antigravity' }), true, 'choice rejected by browser: tool would change');
    storage['cc-source'] = 'antigravity';
    assert.equal(unsaved({ source: 'antigravity' }), false, 'last viewed tool: saved');
    assert.equal(unsaved({ source: 'antigravity', opening: 'premier' }), true, 'page would reopen Claude Code');
    assert.equal(unsaved({ opening: 'premier' }), false);
    storage['cc-source'] = 'claude';
    assert.equal(unsaved({ sessionsFilter: { text: 'blog', project: '', model: '' } }), true);
    assert.equal(unsaved({ sessionsFilter: { text: '', project: 'site', model: '' } }), true);
    assert.equal(unsaved({ sort: { field: 'cout', dir: 1 } }), true);
    assert.equal(unsaved({ sort: { field: 'debut', dir: -1 } }), true);
    assert.equal(unsaved({ unit: 'jetons', sort: { field: 'totalJetons', dir: -1 } }), false, 'default sort');
    const capSort = { field: 'consomme', dir: -1 };
    assert.equal(unsaved({ capSort }), true);
    storage['cc-source'] = 'antigravity';
    assert.equal(unsaved({ capSort, source: 'antigravity' }), false, 'table absent from Antigravity view');
    storage['cc-source'] = 'claude';
    panel.hidden = false;
    assert.equal(unsaved(), true, 'custom date range being entered');
    panel.hidden = true;
    selection = 'copy';
    assert.equal(unsaved(), true, 'text selected');
    selection = '';

    // 100% Antigravity (no cc-source choice): reloads while Claude stays empty, holds once Claude has data
    const rawAgyOnly = { ...bothSources(), jours: ok([]), jours_antigravity: ok([{ jour: '2026-12-22' }]) };
    storage['cc-source'] = null;
    globalThis.consoSourcesDonnees = { claude: false, antigravity: true };
    assert.equal(unsaved({ raw: rawAgyOnly, source: 'antigravity' }), false, '100% Antigravity: reload OK');
    globalThis.consoSourcesDonnees = { claude: true, antigravity: true };
    assert.equal(unsaved({ raw: rawAgyOnly, source: 'antigravity' }), true, 'Claude appeared: hold reload');
    globalThis.consoSourcesDonnees = { claude: true };
    assert.equal(unsaved({ raw: rawAgyOnly, source: 'antigravity' }), true, 'Antigravity turned off: hold');
    delete globalThis.consoSourcesDonnees;

    // Another tab changes cc-outils or cc-ouverture in localStorage: reloading would switch tools
    storage['cc-source'] = 'antigravity';
    storage['cc-ouverture'] = 'premier';
    assert.equal(unsaved({ source: 'antigravity', opening: 'dernier' }), true, 'cc-ouverture changed elsewhere');
    storage['cc-ouverture'] = null;
    storage['cc-outils'] = 'claude,-antigravity';
    assert.equal(unsaved({ source: 'antigravity' }), true, 'cc-outils changed elsewhere');
  } finally {
    delete globalThis.consoSourcesDonnees;
    for (const [name, prev] of replaced) {
      if (prev) Object.defineProperty(globalThis, name, prev);
      else delete globalThis[name];
    }
  }
});

test('served page (local server or hosting): neither Reload link nor auto-reload', () => {
  // Last case: dashboard.html copied as-is to a website
  for (const [local, standalone, protocol] of [
    [true, false, 'http:'], [false, false, 'https:'], [false, false, 'file:'], [false, true, 'https:'],
  ]) {
    localServer = local;
    const { link, listeners } = openAsFile({ standalone, protocol });
    assert.equal(link.hidden, true);
    assert.deepEqual(listeners, {});
  }
});
