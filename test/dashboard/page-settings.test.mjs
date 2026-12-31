// "Settings" menu: Auto / Light / Dark theme, opening and closing the panel, version, folder names.
// Run: node --test
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { selectAnonymous } from '../../plugin/dashboard/page/app.js';
import { state } from '../../plugin/dashboard/page/context.js';
import { serializeTools, parseTools } from '../../plugin/dashboard/page/antigravity.js';
import { labels } from '../../plugin/dashboard/page/labels.js';
import {
  bindSettings, chooseTheme, syncTools, chosenTheme,
} from '../../plugin/dashboard/page/page-settings.js';
import { Node, createDocument } from './test-dom.mjs';

const html = readFileSync(new URL('../../plugin/dashboard/page/index.html', import.meta.url), 'utf8');

const GLOBALS = ['document', 'window', 'localStorage'];
let beforeGlobals, page;

// Settings button 700 px from top in a 900 px viewport, 200 px panel
function createPage({ version = null, height = 900 } = {}) {
  const create = (parent, attrs) => {
    const n = new Node('button');
    for (const [name, v] of Object.entries(attrs)) n.setAttribute(name, v);
    n.focus = () => { page.focus = n; };
    n.contains = target => target === n || n.all().includes(target);
    parent.append(n);
    return n;
  };
  const root = new Node('body'), listeners = {}, win = {}, metaTag = new Node('meta');
  metaTag.setAttribute('content', version);
  globalThis.document = {
    ...createDocument(s => root.querySelectorAll(s)),
    querySelector: s => root.querySelector(s),
    head: { querySelector: s => (version && s === 'meta[name="conso-version"]' ? metaTag : null) },
    addEventListener: (type, f) => { listeners[type] = f; },
  };
  const button = create(root, { 'data-reglages-bouton': '' });
  button.append(new Node('span'));
  button.getBoundingClientRect = () => ({ top: 700 });
  const panel = create(root, { 'data-reglages': '' });
  Object.assign(panel, { hidden: true, offsetHeight: 200 });
  const themes = ['auto', 'light', 'dark'].map(choice => create(panel, { 'data-theme-choix': choice }));
  const folders = ['0', '1'].map(v => create(panel, { 'data-anonyme': v }));
  const versionRow = create(panel, { 'data-version': '' });
  const elsewhere = create(root, {});
  globalThis.window = { innerHeight: height, addEventListener: (type, f) => { win[type] = f; } };
  page = { button, panel, themes, folders, versionRow, elsewhere, listeners, win, focus: null };
  for (const b of [...themes, ...folders]) b.append(new Node('span'));
  return page;
}
const pressed = buttons => buttons.map(b => b.getAttribute('aria-pressed') === 'true');
// Just like in the real page: the click lands on the button's label or icon, not on the button itself
const click = n => {
  const target = n.children[0] ?? n;
  n.listeners.click?.({ target });
  page.listeners.click({ target });
};

function installStorage(blocked = false) {
  const values = new Map();
  const access = f => (...args) => { if (blocked) throw new Error('storage blocked'); return f(...args); };
  globalThis.localStorage = {
    getItem: access(k => values.get(k) ?? null), setItem: access((k, v) => values.set(k, v)),
    removeItem: access(k => values.delete(k)),
  };
  return values;
}

beforeEach(() => {
  beforeGlobals = Object.fromEntries(GLOBALS.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: null });
});
afterEach(() => {
  for (const name of GLOBALS) {
    if (beforeGlobals[name]) Object.defineProperty(globalThis, name, beforeGlobals[name]);
    else delete globalThis[name];
  }
});

test('theme: Auto clears the choice, and the page follows the system again', () => {
  const storage = installStorage(), { themes } = createPage();
  const { dataset } = document.documentElement;
  bindSettings();
  assert.deepEqual(pressed(themes), [true, false, false], 'Auto until something is chosen');
  click(themes[2]);
  assert.deepEqual([storage.get('cc-theme'), dataset.theme], ['dark', 'dark']);
  assert.deepEqual(pressed(themes), [false, false, true]);
  click(themes[1]);
  assert.deepEqual([storage.get('cc-theme'), dataset.theme], ['light', 'light']);
  click(themes[0]);
  assert.equal(storage.has('cc-theme'), false);
  assert.equal('theme' in dataset, false, 'theme.css only follows the system without data-theme');
  assert.deepEqual(pressed(themes), [true, false, false]);
});

test('theme: blocked storage still applies the choice and presses the right button', () => {
  installStorage(true);
  const { themes } = createPage();
  bindSettings();
  click(themes[2]);
  assert.equal(chosenTheme(), 'dark');
  assert.deepEqual(pressed(themes), [false, false, true]);
  chooseTheme('auto');
  assert.deepEqual(pressed(themes), [true, false, false]);
});

test('panel: button, Escape and outside click; a choice inside keeps it open', () => {
  installStorage();
  const { button, panel, themes, elsewhere, listeners } = createPage();
  bindSettings();
  const panelState = () => [!panel.hidden, button.getAttribute('aria-expanded')];
  const open = () => { page.focus = null; click(button); assert.deepEqual(panelState(), [true, 'true']); };
  open();
  click(themes[1]);
  assert.deepEqual(panelState(), [true, 'true']);
  click(button);
  assert.deepEqual(panelState(), [false, 'false']);
  open();
  listeners.keydown({ key: 'Escape' });
  assert.deepEqual([...panelState(), page.focus], [false, 'false', button]);
  // Focus stays where the user just clicked
  open();
  click(elsewhere);
  assert.deepEqual([...panelState(), page.focus], [false, 'false', null]);
  // Keyboard: stays open between buttons, closes when focus leaves
  open();
  for (const [relatedTarget, isOpen] of [[themes[2], true], [button, true], [null, true], [elsewhere, false]]) {
    panel.listeners.focusout({ relatedTarget });
    assert.equal(!panel.hidden, isOpen);
  }
  // Closed: Escape serves other page actions, focus does not move
  listeners.keydown({ key: 'Escape' });
  assert.equal(page.focus, null);
});

test('panel: Shift+Tab from the button also closes it', () => {
  installStorage();
  const { button, panel, themes, elsewhere } = createPage();
  bindSettings();
  click(button);
  // Tab into the panel, or switching to another window: stays open
  for (const [relatedTarget, isOpen] of [[themes[0], true], [null, true], [elsewhere, false]]) {
    button.listeners.focusout({ relatedTarget });
    assert.equal(!panel.hidden, isOpen);
  }
  assert.equal(button.getAttribute('aria-expanded'), 'false');
});

test('Tab order: Settings block follows its visual position and keeps focus when moved', () => {
  installStorage();
  const { button, elsewhere } = createPage(), body = button.parentNode, focus = [];
  const block = className => {
    const n = new Node('div');
    n.className = className;
    n.contains = target => n.all().includes(target);
    return n;
  };
  const classes = ['cc-sidebar', 'cc-sidebar-entete', 'cc-prefs', 'cc-nav', 'cc-sidebar-pied'];
  const [sidebar, header, prefs, nav, footer] = classes.map(block);
  body.append(sidebar);
  sidebar.append(header, nav, footer);
  header.append(prefs);
  prefs.append(button);
  button.focus = options => focus.push(options);
  const screen = { matches: false, addEventListener: (type, f) => { screen[type] = f; } };
  let query;
  window.matchMedia = q => { query = q; return screen; };
  document.activeElement = elsewhere;

  bindSettings();
  assert.deepEqual(sidebar.children, [header, nav, prefs, footer], 'wide screen: after menu links');
  assert.deepEqual(focus, [], 'focus is elsewhere: not stolen');
  const css = readFileSync(new URL('../../plugin/dashboard/page/theme.css', import.meta.url), 'utf8');
  const collapse = css.split(`@media ${query} {`)[1] ?? '';
  assert.ok(collapse.trimStart().startsWith('/* Column flexbox'), 'same collapse breakpoint as theme.css');

  document.activeElement = button;
  screen.matches = true;
  screen.change();
  assert.deepEqual([sidebar.children, header.children], [[header, nav, footer], [prefs]], 'phone: inside the header');
  screen.matches = false;
  screen.change();
  assert.deepEqual(sidebar.children, [header, nav, prefs, footer]);
  assert.deepEqual(focus, [{ preventScroll: true }, { preventScroll: true }]);
});

test('panel: anchored above the button without ever leaving the viewport', () => {
  installStorage();
  const bottom = height => {
    const { button, panel, win } = createPage({ height });
    bindSettings();
    click(button);
    const read = panel.styles.get('--reglages-bas');
    window.innerHeight = 1000;
    win.resize();
    assert.equal(panel.styles.get('--reglages-bas'), '306px', 'repositioned on viewport resize');
    return read;
  };
  assert.equal(bottom(900), '206px'); // 900 - 700 + 6
  assert.equal(bottom(710), '16px');
  assert.equal(bottom(690), '8px', 'button below viewport bottom');
});

test('version: provided by the local server, row hidden without it', () => {
  installStorage();
  const served = createPage({ version: '1.2.3' }).versionRow;
  bindSettings();
  assert.deepEqual([served.hidden, served.textContent], [false, 'v1.2.3']);
  const staticPage = createPage().versionRow;
  bindSettings();
  assert.deepEqual([staticPage.hidden, staticPage.textContent], [true, '']);
});

test('folder names: pressed button tracks the choice and persists it', () => {
  const storage = installStorage(), { folders } = createPage(), prevState = { ...state };
  try {
    state.loaded = false;
    for (const masked of [true, true, false]) {
      selectAnonymous(masked);
      assert.equal(state.anonymous, masked);
      assert.equal(storage.get('cc-anonyme'), masked ? '1' : '0');
      assert.deepEqual(pressed(folders), [!masked, masked]);
    }
  } finally {
    Object.assign(state, prevState);
  }
});

// "Tools shown" block: export with both tools, or Claude Code alone
function createToolsBlock(text, { single = false } = {}) {
  const { panel } = createPage();
  const add = name => { const n = new Node('div'); n.setAttribute(name, ''); panel.append(n); return n; };
  const [block, list, row, nameEl] = ['data-outils', 'data-outils-liste', 'data-ouverture-ligne', 'data-ouverture-nom']
    .map(add);
  const tables = suffix => ['jours', 'projets', 'modeles', 'sessions', 'compactages'].map(t => [t + suffix, {}]);
  state.raw = Object.fromEntries([...tables(''), ...(single ? [] : tables('_antigravity'))]);
  state.tools = parseTools(text);
  const draw = () => syncTools({
    selectSource() {}, selectTools: tools => { state.tools = tools; draw(); },
  });
  draw();
  const read = () => list.children.map(li => {
    const checkbox = li.querySelector('[data-outil-coche]');
    return [li.dataset.outil, checkbox.checked, checkbox.disabled];
  });
  const arrows = i => list.children[i].querySelectorAll('[data-outil-sens]');
  return { block, list, row, nameEl, read, arrows, draw };
}

test('tools shown: checkboxes, last checkbox locked, and "Always ..." names the first checked tool', () => {
  const prevState = { ...state };
  try {
    const { block, list, row, nameEl, read } = createToolsBlock('antigravity,claude');
    assert.deepEqual([block.hidden, row.hidden, nameEl.textContent], [false, false, 'Antigravity']);
    assert.deepEqual(read(), [['antigravity', true, false], ['claude', true, false]]);
    const checkbox = list.children[0].querySelector('[data-outil-coche]');
    checkbox.checked = false;
    checkbox.listeners.change();
    assert.equal(serializeTools(state.tools), '-antigravity,claude');
    assert.deepEqual(read(), [['antigravity', false, false], ['claude', true, true]]);
    assert.deepEqual([row.hidden, nameEl.textContent], [true, 'Claude Code'], 'single tool: nothing to choose');
    assert.equal(createToolsBlock('-claude', { single: true }).block.hidden, true);
  } finally {
    Object.assign(state, prevState);
  }
});

test('tools shown: on keyboard, arrow keeps focus and its row stays in the DOM', () => {
  const prevState = { ...state }, prevLang = labels.lang;
  try {
    const { list, arrows, read, draw } = createToolsBlock('claude,antigravity');
    const [moveUp] = arrows(1), row = list.children[1];
    // Set explicitly: without a choice, the page follows the system locale of the test runner
    for (const [lang, label] of [['en', 'Antigravity, move up'], ['fr', 'Antigravity, monter']]) {
      labels.lang = lang;
      draw();
      assert.equal(moveUp.getAttribute('aria-label'), label, 'label follows language on the same button');
    }
    document.activeElement = moveUp;
    const moved = [];
    const insert = list.insertBefore.bind(list);
    list.insertBefore = (n, next) => { moved.push(n); return insert(n, next); };
    moveUp.listeners.click();
    assert.deepEqual(read().map(([id]) => id), ['antigravity', 'claude']);
    assert.equal(list.children[0], row, 'same element');
    assert.equal(moved.includes(row), false, 'moving the element would drop its focus');
    // At the edge of the list, arrow is marked disabled but keeps focus and does nothing
    assert.deepEqual(arrows(0).map(b => b.getAttribute('aria-disabled')), ['true', 'false']);
    moveUp.listeners.click();
    assert.equal(serializeTools(state.tools), 'antigravity,claude');
  } finally {
    labels.lang = prevLang;
    Object.assign(state, prevState);
  }
});

test('GitHub icon: only external URL on the page, named link opening in a new tab', () => {
  const external = html.match(/<[a-z]+\s[^>]*https?:[^>]*>/g).filter(tag => !tag.includes('data:image/svg+xml'));
  assert.equal(external.length, 1);
  for (const attr of ['<a ', 'href="https://github.com/Gh0st113/sonar/tree/main/plugin/dashboard"',
    'target="_blank"', 'rel="noopener noreferrer"', 'data-t-aria="github.aria"',
    'aria-label="Code source sur GitHub (nouvel onglet)"']) {
    assert.ok(external[0].includes(attr), attr);
  }
});
