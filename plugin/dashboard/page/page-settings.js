// Page "Settings" menu: collapsible panel, theme, displayed tools (and their selector) and version. Language,
// folder names and opening tool, which charts depend on, are applied by app.js. Everything stays in this
// browser: config.local.json is untouched, and unchecking a tool does not stop reading its logs.
import { removeStorage, state, writeStorage } from './context.js';
import { SOURCE_NAMES, moveTool, presentSources, toggleTool, visibleTools } from './antigravity.js';
import { tr } from './glossary.js';

const THEMES = ['light', 'dark'];

// Read from the page rather than storage: if storage is blocked, the pressed button still matches the active theme
export const chosenTheme = () => {
  const { theme } = document.documentElement.dataset;
  return THEMES.includes(theme) ? theme : 'auto';
};

export function syncTheme() {
  const chosen = chosenTheme();
  document.querySelectorAll('[data-theme-choix]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.themeChoix === chosen));
  });
}

// "auto" is not a saved theme but the absence of choice: theme-init.js and theme.css then follow the system
export function chooseTheme(choice) {
  if (THEMES.includes(choice)) {
    document.documentElement.dataset.theme = choice;
    writeStorage('cc-theme', choice);
  } else {
    delete document.documentElement.dataset.theme;
    removeStorage('cc-theme');
  }
  syncTheme();
}

function createEl(tag, attrs, ...content) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...content);
  return node;
}

// One element per tool, in order. Recreating or moving the focused one would drop focus: keep it in place
// and move the others around it.
function reorder(container, ids, build) {
  const existing = [...container.children];
  const nodes = ids.map(id => existing.find(n => n.dataset.outil === id) ?? build(id));
  existing.filter(n => !nodes.includes(n)).forEach(n => container.removeChild(n));
  const fixed = nodes.find(n => n.contains(document.activeElement));
  const fixedIndex = nodes.indexOf(fixed);
  nodes.forEach((n, i) => {
    if (i < fixedIndex) container.insertBefore(n, fixed);
    else if (n !== fixed) container.append(n);
  });
  return nodes;
}

// Listeners re-read `state`: one row lasts for the lifetime of the page
function createToolRow(id, selectTools) {
  const checkbox = createEl('input', { type: 'checkbox', 'data-outil-coche': '' });
  checkbox.addEventListener('change', () => {
    const shown = visibleTools(state.tools, presentSources(state.raw));
    selectTools(toggleTool(state.tools, shown, id, checkbox.checked));
  });
  const arrow = (direction, symbol) => {
    const button = createEl('button', { type: 'button', 'data-outil-sens': String(direction) }, symbol);
    button.addEventListener('click', () => {
      selectTools(moveTool(state.tools, presentSources(state.raw), id, direction));
    });
    return button;
  };
  const label = createEl('label', {}, checkbox, SOURCE_NAMES[id]);
  return createEl('li', { 'data-outil': id }, label, arrow(-1, '↑'), arrow(1, '↓'));
}

function syncToolRow(row, index, { shown, present }) {
  const { outil } = row.dataset, name = SOURCE_NAMES[outil];
  const checkbox = row.querySelector('[data-outil-coche]');
  checkbox.checked = shown.includes(outil);
  checkbox.disabled = checkbox.checked && shown.length === 1; // at least one tool must remain shown
  row.querySelectorAll('[data-outil-sens]').forEach(button => {
    const up = button.dataset.outilSens === '-1';
    button.setAttribute('aria-label', `${name}, ${up ? tr('outils.monter') : tr('outils.descendre')}`);
    // aria-disabled rather than disabled: at the edge of the list, the button keeps keyboard focus
    button.setAttribute('aria-disabled', String(index === (up ? 0 : present.length - 1)));
  });
}

// Selector and "Tools shown" block: hidden when there is nothing to choose
export function syncTools({ selectSource, selectTools }) {
  const present = presentSources(state.raw), shown = visibleTools(state.tools, present);
  document.querySelectorAll('[data-sources]').forEach(el => {
    el.hidden = shown.length < 2;
    el.classList.toggle('cc-sources-grille', shown.length > 2);
    reorder(el, shown, id => {
      const button = createEl('button', { type: 'button', 'data-outil': id }, SOURCE_NAMES[id]);
      button.addEventListener('click', () => selectSource(id));
      return button;
    }).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.outil === state.source)));
  });
  document.querySelectorAll('[data-outils]').forEach(el => { el.hidden = present.length < 2; });
  document.querySelectorAll('[data-outils-liste]').forEach(list => {
    const ids = state.tools.map(o => o.id).filter(id => present.includes(id));
    reorder(list, ids, id => createToolRow(id, selectTools))
      .forEach((row, index) => syncToolRow(row, index, { shown, present }));
  });
  document.querySelectorAll('[data-ouverture-ligne]').forEach(el => { el.hidden = shown.length < 2; });
  document.querySelectorAll('[data-ouverture-nom]').forEach(el => { el.textContent = SOURCE_NAMES[shown[0]]; });
  document.querySelectorAll('[data-ouverture]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.ouverture === state.opening));
  });
}

// Tag injected by the local server; absent on static hosting, where the line stays hidden
function showVersion() {
  const version = document.head?.querySelector('meta[name="conso-version"]')?.getAttribute('content');
  document.querySelectorAll('[data-version]').forEach(el => {
    el.hidden = !version;
    el.textContent = version ? `v${version}` : '';
  });
}

// Tab follows DOM order, not visual order. The Settings block sits in the header on mobile, and below the menu
// links on wide screens: move it in the DOM at the same breakpoint as theme.css.
const COLLAPSE = '(max-width: 960px)';

function followVisualOrder() {
  const [header, block, footer] = ['.cc-sidebar-entete', '.cc-prefs', '.cc-sidebar-pied']
    .map(s => document.querySelector(s));
  const narrow = window.matchMedia?.(COLLAPSE);
  if (!header || !block || !footer || !narrow) return;
  const move = () => {
    const active = document.activeElement;
    const hadFocus = block.contains(active); // moving an element drops its focus
    if (narrow.matches) header.append(block);
    else footer.parentNode.insertBefore(block, footer);
    if (hadFocus) active.focus({ preventScroll: true });
  };
  move();
  narrow.addEventListener('change', move);
}

const GAP = 6, EDGE = 8; // px between button and panel, and between panel and viewport edges

export function bindSettings() {
  showVersion();
  syncTheme();
  followVisualOrder();
  document.querySelectorAll('[data-theme-choix]').forEach(b => {
    b.addEventListener('click', () => chooseTheme(b.dataset.themeChoix));
  });
  const button = document.querySelector('[data-reglages-bouton]');
  const panel = document.querySelector('[data-reglages]');
  if (!button || !panel) return;

  // The left sidebar scrolls and would clip a panel inside it: keep it fixed in the viewport above the button.
  // Below 960 px, theme.css anchors it under the header and ignores this offset.
  const position = () => {
    if (panel.hidden) return;
    const { innerHeight } = window;
    const above = innerHeight - button.getBoundingClientRect().top + GAP;
    const bottom = Math.max(EDGE, Math.min(above, innerHeight - panel.offsetHeight - EDGE));
    panel.style.setProperty('--reglages-bas', `${Math.round(bottom)}px`);
  };
  const toggle = (open, { restoreFocus = false } = {}) => {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    position();
    if (restoreFocus) button.focus();
  };
  button.addEventListener('click', () => toggle(panel.hidden));
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && !panel.hidden) toggle(false, { restoreFocus: true });
  });
  document.addEventListener('click', ev => {
    if (!panel.hidden && !panel.contains(ev.target) && !button.contains(ev.target)) toggle(false);
  });
  // Keyboard exit: the panel would cover the focused menu link. Shift+Tab exits via the button.
  const closeOnLeave = ev => {
    const target = ev.relatedTarget;
    if (target && !panel.contains(target) && !button.contains(target)) toggle(false);
  };
  for (const zone of [button, panel]) zone.addEventListener('focusout', closeOnLeave);
  window.addEventListener('resize', position, { passive: true });
  // An extra row or confirmation changes panel height: keep its top inside the viewport
  if (typeof ResizeObserver === 'function') new ResizeObserver(position).observe(panel);
  // Capture phase: sidebar scrolling does not bubble to window
  window.addEventListener('scroll', position, { passive: true, capture: true });
}
