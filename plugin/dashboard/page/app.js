// Main orchestrator for the conso-tokens page: renders tiles/charts/tables, loads data,
// wires controls (language, unit, period, folders, sort), ResizeObserver and scrollspy.
import { labels } from './labels.js';
import { LANGUAGES, GLOSSARY, tr, formatShortRange, formatPhraseRange } from './glossary.js';
import {
  loadBatch, runUpdate,
  DEFAULT_PERIOD, isValidPeriod, isValidIsoDay, parseDateRange, periodBounds,
  firstDataDay, lastDataDay, dataYears,
} from './data.js';
import { state, ctx, cachedFormatter, writeStorage, readStorage } from './context.js';
import { markMissing } from './charts-core.js';
import { bindReload, mountUpdateCard } from './update.js';
import {
  antigravityMissingDetail, serializeTools, parseTools, visibleTools, initialSource, displayableSource,
  readableSource, presentSources, antigravityView,
} from './antigravity.js';
import { missingDetail, claudeView } from './claude.js';
import { registerKnownModels } from './models.js';
import { bindSettings, syncTools } from './page-settings.js';
import { lockAntigravityToggle, bindAntigravityToggle, syncAntigravityToggle } from './antigravity-toggle.js';
import {
  buildHoursCsv, buildDaysCsv, buildSessionsCsv, lacksWeekDetail, trendsGrain,
} from './view-calc.js';
import { VIEW_DRAWS } from './charts-view.js';
import {
  drawRebuilds,
  formatRebuildsShare,
  drawCap,
  drawFableCap,
  drawSlopes,
  drawCap5h,
  drawCapTable,
  drawFableCapTable,
  buildCapCsv,
  buildFableCapCsv,
} from './charts.js';

const YEAR_RE = /^\d{4}$/;

/**
 * Draw handlers exclusive to Claude Code (plan cycle, caps, and rebuilt cache). Shared slots live in `VIEW_DRAWS`
 * with data kept strictly separated in `state.tables`.
 */
const CLAUDE_DRAWS = {
  prochain: el => {
    const reset = ctx.nextReset();
    el.textContent = reset
      ? `${ctx.longDay(ctx.parisDay(reset))} ${tr('mot.a')} ${ctx.parisTime(reset)} (${ctx.timeZone()})`
      : '—';
  },
  cycleJour: el => { el.textContent = ctx.dayName(); },
  heureReset: el => { el.textContent = ctx.hourUTCText(); },
  // Table missing, empty, errored or invalid; while loading, nothing to warn about yet
  cycleRepli: el => { el.hidden = ctx.table('reglages').status === 'loading' || !ctx.cycle().fallback; },
  recPart: el => { el.textContent = formatRebuildsShare(ctx); },
  chReconstr: el => drawRebuilds(el, ctx),
  chPlafond: el => drawCap(el, ctx),
  chPlafondFable: el => drawFableCap(el, ctx),
  chPentes: el => drawSlopes(el, ctx),
  chPlafond5h: el => drawCap5h(el, ctx),
  tabPlafond: tb => drawCapTable(tb, ctx),
  tabPlafondFable: tb => drawFableCapTable(tb, ctx),
};

const VIEW_NAMES = Object.keys(VIEW_DRAWS);
const ALL_DRAWS = [...Object.keys(CLAUDE_DRAWS), ...VIEW_NAMES];
/**
 * Resolves the draw handler for a `data-draw` slot, skipping Claude-only slots when another source is active.
 * @param {string} name `data-draw` slot name
 * @returns {((el: Element, ctx: object) => void) | undefined} draw handler, or `undefined` if inactive
 */
const pickDraw = name => VIEW_DRAWS[name] ?? (state.source === 'claude' ? CLAUDE_DRAWS[name] : undefined);

const PERIOD_DRAWS = [
  'chPlafond', 'tabPlafond', 'chPlafondFable', 'tabPlafondFable', 'chPentes', 'chPlafond5h', 'chReconstr', 'recPart',
  ...VIEW_NAMES,
];

const CHART_DRAWS = [
  'chReconstr', 'chPlafond', 'chPlafondFable', 'chPentes', 'chPlafond5h', 'vueTendances', 'vueHeures', 'vueSemaine',
];

const TRENDS_DRAWS = ['vueTitreTendances', 'vueSousTitreTendances', 'vueLegende', 'vueTendances'];
const HOURS_DRAWS = ['vueGrainHeures', 'vueHeures'];

const DRAW_TABLES = {
  chReconstr: () => 'reconstructions',
  chPlafond: () => 'plafondsHebdo',
  chPlafondFable: () => 'plafondsFable',
  chPentes: () => 'pentes',
  chPlafond5h: () => 'plafonds5h',
  vueForfait: () => 'plafondsHebdo',
  vueQuotaGemini: () => 'quotas',
  vueCles: () => 'modeles',
  vueModeles: () => 'modeles',
  vueTendances: () => 'modeles',
  vueHeures: () => 'heures',
  vueSemaine: () => 'heures',
  vueTypes: () => 'modeles',
  vueContexte: () => 'modeles',
  vueDossiers: () => 'projets',
};

/**
 * Slots where a missing table (404 on static hosting) or failed draw writes an explicit empty/error state instead of
 * leaving the loading skeleton stuck.
 */
const DRAWS_WITH_MISSING = new Set(Object.keys(DRAW_TABLES));

function isTableErrored(name) {
  const tableName = DRAW_TABLES[name]?.();
  return tableName ? ctx.table(tableName).status === 'error' : false;
}

function drawOne(name) {
  const draw = pickDraw(name);
  if (!draw) return;
  const withMissing = DRAWS_WITH_MISSING.has(name) && state.loaded;
  for (const el of document.querySelectorAll(`[data-draw="${name}"]`)) {
    let drawError = false;
    try {
      draw(el, ctx);
    } catch (e) {
      drawError = true;
      console.error(name, e);
      // A half-drawn chart misleads more than an empty one
      if (withMissing) el.replaceChildren();
    }
    if (withMissing) {
      const errored = drawError || isTableErrored(name);
      markMissing(el, !el.hasChildNodes(), errored);
    }
  }
}

function drawList(names) {
  for (const name of names) drawOne(name);
}

function redrawAll() {
  timeMark = readTimeMark();
  for (const name of ALL_DRAWS) drawOne(name);
  if (refreshScrollspy) refreshScrollspy();
}

// Page left open: time-dependent elements age without any click. Every minute, data age and time remaining
// before reset change; when the day or plan week rolls over, "in progress" and the next reset change everywhere.
const MINUTE_DRAWS = ['vueAge', 'vueForfait', 'vueQuotaGemini', 'vueQuotaTiersVolet', 'vueQuotaTiersResume',
  'vueQuotaTiers'];
const readTimeMark = () => `${ctx.parisDay(new Date())} ${ctx.nextReset()?.getTime()}`;
let timeMark = null;

function tickClock() {
  if (!state.loaded) return;
  if (readTimeMark() === timeMark) drawList(MINUTE_DRAWS);
  else redrawAll();
}

function bindClock() {
  // unref: under Node, the timer would keep tests from exiting
  setInterval(tickClock, 6e4).unref?.();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') tickClock();
  });
}

/**
 * Stores each element's original HTML `aria-label` (French) as fallback when `GLOSSARY` lacks its key (static texts
 * carry all languages via CSS classes on `.cc`, whereas `aria-label` holds only one string).
 */
const originalAria = new WeakMap();

function applyLabels() {
  const root = document.querySelector('.cc');
  if (root) {
    for (const code of Object.keys(LANGUAGES)) {
      root.classList.toggle(`cc-lang-${code}`, code === state.lang);
    }
    root.classList.toggle('cc-jetons', ctx.inTokens());
  }
  if (document.documentElement) document.documentElement.lang = state.lang;
  document.querySelectorAll('[data-t-aria]').forEach(el => {
    if (!originalAria.has(el)) originalAria.set(el, el.getAttribute('aria-label'));
    el.setAttribute('aria-label', GLOSSARY[el.dataset.tAria]?.[state.lang] ?? originalAria.get(el));
  });
  document.querySelectorAll('[data-absent]').forEach(el => {
    el.dataset.absent = el.dataset.erreur === '1' ? tr('etat.erreur') : tr('etat.absent');
  });
  document.querySelectorAll('[data-sessions-recherche]').forEach(el => {
    el.placeholder = tr('sessions.recherche.placeholder');
  });
}

function buildLanguageButtons() {
  const container = document.getElementById('langues');
  if (!container || container.querySelector('[data-langue]')) return;
  container.replaceChildren(...Object.keys(LANGUAGES).map(code => {
    const button = document.createElement('button');
    button.setAttribute('type', 'button');
    button.dataset.langue = code;
    button.textContent = LANGUAGES[code].name;
    button.setAttribute('aria-pressed', String(code === state.lang));
    button.addEventListener('click', () => selectLanguage(code));
    return button;
  }));
}

function buildYearSelect() {
  const multi = state.years.length >= 2;
  document.querySelectorAll('[data-periode-annee]').forEach(sel => {
    sel.hidden = !multi;
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.disabled = true;
    placeholder.textContent = tr('periode.annee');
    const options = state.years.map(year => {
      const opt = document.createElement('option');
      opt.value = year;
      opt.textContent = year;
      return opt;
    });
    sel.replaceChildren(placeholder, ...options);
  });
}

function syncPeriodControls() {
  const period = state.period;
  const isYear = YEAR_RE.test(period);
  const range = parseDateRange(period);
  let periodKey = period;
  if (isYear) periodKey = 'annee';
  else if (range) periodKey = 'perso';

  document.querySelectorAll('[data-periode]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.periode === period));
  });
  document.querySelectorAll('[data-periode-annee]').forEach(sel => {
    const activeYear = isYear && state.years.includes(period);
    sel.value = activeYear ? period : '';
    if (activeYear) sel.dataset.actif = 'true';
    else delete sel.dataset.actif;
  });

  const shortLabel = range
    ? formatShortRange(range[0], range[1], state.lang, state.lastDay)
    : '';
  const longLabel = range
    ? formatPhraseRange(range[0], range[1], state.lang, state.lastDay)
    : '';

  document.querySelectorAll('[data-periode-dates]').forEach(b => {
    b.setAttribute('aria-pressed', String(Boolean(range)));
    const defaultEl = b.querySelector?.('[data-dates-defaut]');
    const labelEl = b.querySelector?.('[data-dates-libelle]');
    if (defaultEl) defaultEl.hidden = Boolean(range);
    if (labelEl) {
      labelEl.hidden = !range;
      labelEl.textContent = shortLabel;
    }
  });

  document.querySelectorAll('[data-per]').forEach(el => {
    el.hidden = el.dataset.per !== periodKey;
  });
  if (isYear) {
    document.querySelectorAll('[data-per-annee]').forEach(el => {
      el.textContent = period;
    });
  }
  if (range) {
    document.querySelectorAll('[data-per-perso]').forEach(el => {
      el.textContent = shortLabel;
    });
    document.querySelectorAll('[data-per-perso-long]').forEach(el => {
      el.textContent = longLabel;
    });
  }
}

let refreshUpdateDetails = null;
let refreshScrollspy = null;
let refreshStickyHeight = null;

function initialDateRange() {
  return parseDateRange(state.period)
    ?? periodBounds(state.period, state.lastDay)
    ?? [state.firstDay || state.lastDay, state.lastDay];
}

function closeDatePanel({ restoreFocus = false } = {}) {
  const panel = document.querySelector('[data-dates-panneau]');
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  const button = document.querySelector('[data-periode-dates]');
  if (button) {
    button.setAttribute('aria-expanded', 'false');
    if (restoreFocus) button.focus?.();
  }
  if (refreshStickyHeight) refreshStickyHeight();
}

function openDatePanel() {
  const panel = document.querySelector('[data-dates-panneau]');
  if (!panel) return;
  const [start, end] = initialDateRange();
  const startInput = panel.querySelector('[data-date-debut]');
  const endInput = panel.querySelector('[data-date-fin]');
  if (startInput) startInput.value = start || '';
  if (endInput) endInput.value = end || '';
  panel.hidden = false;
  const button = document.querySelector('[data-periode-dates]');
  if (button) button.setAttribute('aria-expanded', 'true');
  if (refreshStickyHeight) refreshStickyHeight();
  startInput?.focus?.();
}

function bindDatePanel() {
  const button = document.querySelector('[data-periode-dates]');
  const panel = document.querySelector('[data-dates-panneau]');
  if (!button || !panel) return;
  const startInput = panel.querySelector('[data-date-debut]');
  const endInput = panel.querySelector('[data-date-fin]');
  const okBtn = panel.querySelector('[data-dates-ok]');

  const apply = (origin, close) => {
    let start = startInput?.value ?? '';
    let end = endInput?.value ?? '';
    if (origin === 'start' && isValidIsoDay(start) && (!isValidIsoDay(end) || start > end)) {
      end = start;
      if (endInput) endInput.value = start;
    } else if (origin === 'end' && isValidIsoDay(end) && (!isValidIsoDay(start) || end < start)) {
      start = end;
      if (startInput) startInput.value = end;
    }
    if (isValidIsoDay(start) && isValidIsoDay(end) && start <= end) {
      selectPeriod(`${start}..${end}`);
    }
    if (close) closeDatePanel();
  };

  button.addEventListener('click', () => {
    if (panel.hidden) openDatePanel();
    else closeDatePanel();
  });
  startInput?.addEventListener('change', () => apply('start', false));
  endInput?.addEventListener('change', () => apply('end', false));
  okBtn?.addEventListener('click', () => apply(null, true));

  for (const [input, origin] of [[startInput, 'start'], [endInput, 'end']]) {
    input?.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        apply(origin, true);
      }
    });
  }

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && !panel.hidden) closeDatePanel({ restoreFocus: true });
  });
  document.addEventListener('click', ev => {
    if (panel.hidden) return;
    const target = ev.target;
    if (panel.contains?.(target) || button.contains?.(target)) return;
    closeDatePanel();
  });
}

function applyLanguage(code) {
  state.lang = code;
  labels.lang = code;
  labels.formats = LANGUAGES[code];
  document.querySelectorAll('[data-langue]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.langue === code));
  });
  document.querySelectorAll('[data-periode-annee] option[value=""]').forEach(opt => {
    opt.textContent = tr('periode.annee');
  });
  applyLabels();
  syncPeriodControls();
  syncSource(); // arrow labels in "Tools shown"
  if (refreshUpdateDetails) refreshUpdateDetails();
  if (refreshScrollspy) refreshScrollspy();
  if (state.loaded) redrawAll();
}

function selectLanguage(code) {
  writeStorage('cc-langue', code);
  applyLanguage(code);
}

// Cost and tokens each have their own column; the list defaults to the displayed unit
const totalField = () => (state.unit === 'jetons' ? 'totalJetons' : 'cout');
const defaultSort = () => ({ field: totalField(), dir: -1 });

function selectUnit(unit) {
  const changed = unit !== state.unit;
  state.unit = unit;
  // A sort on the other total follows the unit; a sort chosen on another column stays
  if (changed && ['cout', 'totalJetons'].includes(state.sort.field)) {
    state.sort = { ...state.sort, field: totalField() };
  }
  syncSort();
  writeStorage('cc-unite', unit);
  document.querySelectorAll('[data-unite]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.unite === unit));
  });
  applyLabels();
  if (refreshUpdateDetails) refreshUpdateDetails();
  if (refreshScrollspy) refreshScrollspy();
  if (state.loaded) redrawAll();
}

function selectPeriod(period, { save = true } = {}) {
  state.period = period;
  if (save) writeStorage('cc-periode', period);
  // Picking a fixed preset or year immediately folds the custom date panel.
  if (!parseDateRange(period)) closeDatePanel();
  syncPeriodControls();
  if (state.loaded) drawList(PERIOD_DRAWS);
}

function syncGrainControls() {
  const noWeek = state.loaded && lacksWeekDetail(ctx);
  const active = state.loaded ? trendsGrain(ctx) : state.grain;
  document.querySelectorAll('[data-grain]').forEach(b => {
    b.hidden = b.dataset.grain === 'semaines' && noWeek;
    b.setAttribute('aria-pressed', String(b.dataset.grain === active));
  });
}

function selectGrain(grain, { save = true } = {}) {
  state.grain = grain;
  if (save) writeStorage('cc-grain', grain);
  syncGrainControls();
  if (state.loaded) drawList(TRENDS_DRAWS);
}

function selectHoursGrain(grain, { save = true } = {}) {
  state.hoursGrain = grain;
  if (save) writeStorage('cc-grain-heures', grain);
  document.querySelectorAll('[data-grain-heures]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.grainHeures === grain));
  });
  if (state.loaded) drawList(HOURS_DRAWS);
}

const isAnonymousButton = button => button.dataset.anonyme === '1';

function syncAnonymous() {
  document.querySelectorAll('[data-anonyme]').forEach(b => {
    b.setAttribute('aria-pressed', String(isAnonymousButton(b) === state.anonymous));
  });
}

/**
 * Toggles anonymous mode (hiding folder names for screenshots), persists it, and clears search text when hiding.
 * @param {boolean} anonymous whether to hide folder names
 */
function selectAnonymous(anonymous) {
  state.anonymous = anonymous;
  writeStorage('cc-anonyme', state.anonymous ? '1' : '0');
  syncAnonymous();
  // Typed search text might be a real folder name: it would stay readable in the search box
  if (state.anonymous) state.sessionsFilter = { ...state.sessionsFilter, text: '' };
  if (state.loaded) drawList(['vueDossiers', 'vueSessions']);
}

/**
 * Triggers a 100% offline CSV download prefixed with a UTF-8 BOM so it opens cleanly in Windows Excel.
 * @param {string} fileName target filename
 * @param {string} content CSV text content
 */
function downloadCsv(fileName, content) {
  if (typeof document === 'undefined' || typeof Blob !== 'function' || typeof URL?.createObjectURL !== 'function') {
    return;
  }
  const blob = new Blob(['\uFEFF' + content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body?.append?.(link);
  link.click?.();
  link.remove?.();
  const timer = setTimeout(() => URL.revokeObjectURL(url), 1000);
  timer?.unref?.();
}

const CSV_BUILDERS = {
  plafond: buildCapCsv,
  plafondFable: buildFableCapCsv,
  sessions: buildSessionsCsv,
  vueJours: buildDaysCsv,
  vueHeures: buildHoursCsv,
};

function exportCsv(target) {
  const build = CSV_BUILDERS[target];
  if (!build) return;
  const { fileName, content, rowCount } = build(ctx);
  if (!rowCount) return;
  downloadCsv(fileName, content);
}

/**
 * Computes the next sort state: reverses direction on the same column, or uses the column's initial direction.
 * @param {{ field: string, dir: number }} sort current sort state
 * @param {string} field clicked column field
 * @param {string} [initial] initial sort direction (`'asc'` or `'desc'`)
 * @returns {{ field: string, dir: number }} updated sort state
 */
function nextSort(sort, field, initial) {
  if (sort.field === field) return { field, dir: -sort.dir };
  return { field, dir: initial === 'asc' ? 1 : -1 };
}

function sortCaps(th) {
  state.capSort = nextSort(state.capSort, th.dataset.field, th.dataset.triPlafond);
  document.querySelectorAll('[data-tri-plafond]').forEach(el => {
    const dir = state.capSort.dir > 0 ? 'ascending' : 'descending';
    el.setAttribute('aria-sort', el.dataset.field === state.capSort.field ? dir : 'none');
  });
  if (state.loaded) drawList(['tabPlafond']);
}

function bindSort(selector, sortFn) {
  document.querySelectorAll(selector).forEach(th => {
    th.addEventListener('click', () => sortFn(th));
    th.addEventListener('keydown', ev => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        sortFn(th);
      }
    });
  });
}

/**
 * Sorts the sessions table by the clicked column header (`th`) or sub-button (folder, model, start share one cell).
 * @param {HTMLElement} el clicked header or sort button with `dataset.field` and `dataset.tri`
 */
function sortSessions(el) {
  const field = el.dataset.field;
  state.sort = nextSort(state.sort, field, el.dataset.tri);
  syncSort();
  if (state.loaded) drawList(['vueSessions']);
}

function syncSort() {
  const dir = state.sort.dir > 0 ? 'ascending' : 'descending';
  document.querySelectorAll('[data-tri]').forEach(el => {
    const order = el.dataset.field === state.sort.field ? dir : 'none';
    // aria-sort is only valid on a header cell: a button mirrors it via data-ordre
    if (el.tagName !== 'BUTTON') { el.setAttribute('aria-sort', order); return; }
    el.dataset.ordre = order;
  });
  document.querySelectorAll('th[data-tris]').forEach(th => {
    const active = [...th.querySelectorAll('[data-tri]')].some(el => el.dataset.field === state.sort.field);
    th.setAttribute('aria-sort', active ? dir : 'none');
  });
}

function updateSessionsFilter(patch) {
  state.sessionsFilter = { ...state.sessionsFilter, ...patch };
  if (!state.loaded) return;
  // The selected model filters almost the whole page; folder and search filter only sessions
  drawList(Object.hasOwn(patch, 'model') ? VIEW_NAMES : ['vueTout', 'vueDossiers', 'vueSessions']);
}

function resetSessionsFilter() {
  updateSessionsFilter({ text: '', project: '', model: '' });
}

function selectSessionsProject(project) {
  const target = String(project ?? '');
  const next = state.sessionsFilter.project === target ? '' : target;
  updateSessionsFilter({ project: next });
  if (next) {
    const section = document.getElementById?.('sessions');
    if (section?.scrollIntoView) {
      const reduced = globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
      section.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    }
  }
}

ctx.selectSessionsProject = selectSessionsProject;
// Clicking the same model a second time clears the selection
ctx.selectModel = model => updateSessionsFilter({ model: state.sessionsFilter.model === model ? '' : model });

function bindSessionsFilters() {
  document.querySelectorAll('[data-sessions-recherche]').forEach(input => {
    input.addEventListener('input', () => updateSessionsFilter({ text: input.value }));
  });
  document.querySelectorAll('[data-sessions-projet]').forEach(sel => {
    sel.addEventListener('change', () => updateSessionsFilter({ project: ctx.resolveFolder(sel.value) }));
  });
  document.querySelectorAll('[data-sessions-modele]').forEach(sel => {
    sel.addEventListener('change', () => updateSessionsFilter({ model: sel.value }));
  });
  document.querySelectorAll('[data-sessions-reset]').forEach(btn => {
    btn.addEventListener('click', resetSessionsFilter);
  });
}

function setSourcesDomState(value) {
  for (const el of document.querySelectorAll('[data-draw]')) {
    if (value) el.dataset.dashSourceState = value;
    else delete el.dataset.dashSourceState;
  }
}

function syncTimeZone() {
  const tz = ctx.timeZone();
  document.querySelectorAll('[data-fuseau]').forEach(el => {
    el.textContent = tz;
  });
}

let loadSeq = 0;
let updateRunning = false;

function hasBatchError(raw) {
  const entries = Object.values(raw ?? {});
  return !entries.length || entries.some(t => t?.status === 'error');
}

function syncErrorBanner(visible) {
  document.querySelectorAll('[data-erreur-lot]').forEach(el => {
    el.hidden = !visible;
  });
}

function syncRetryButton(disabled) {
  document.querySelectorAll('[data-reessayer]').forEach(b => {
    b.disabled = Boolean(disabled);
  });
}

function clearData() {
  state.firstDay = '';
  state.lastDay = '';
  state.years = [];
  state.raw = {};
  state.tables = {};
  registerKnownModels(null);
  state.source = displayableSource(state.wantedSource, state.raw, state.tools);
  syncSource();
}

/**
 * Updates the `.cc` source class (controlling source-specific cards and texts in `theme.css`) and syncs tool
 * controls.
 */
function syncSource() {
  document.querySelector('.cc')?.classList.toggle('cc-source-antigravity', state.source === 'antigravity');
  syncTools({ selectSource, selectTools });
  syncAntigravityToggle();
}

/**
 * Installs the displayed source's tables, dates, and years into `state`, resetting cross-source filters when
 * switching tools.
 * @returns {boolean} true if any installed table has an error status
 */
function installTables() {
  const previous = state.source;
  state.source = displayableSource(state.wantedSource, state.raw, state.tools);
  // Without an explicit choice, keep the first load's pick: Refresh must not switch tools
  state.wantedSource ??= state.source;
  const antigravity = state.source === 'antigravity';
  const loaded = antigravity ? antigravityView(state.raw) : claudeView(state.raw);
  registerKnownModels(loaded);
  state.firstDay = firstDataDay(loaded);
  state.lastDay = lastDataDay(loaded);
  state.years = dataYears(loaded);
  state.tables = loaded;
  document.querySelectorAll('[data-detail-absent]').forEach(el => {
    el.hidden = !(antigravity ? antigravityMissingDetail : missingDetail)(state.raw);
  });
  // A folder, model or sort from the other source would skew the sessions table for no visible reason
  if (state.source !== previous) {
    state.sessionsFilter = { text: '', project: '', model: '' };
    state.sort = defaultSort();
    syncSort();
  }
  // A saved year that no longer exists (or a single-year dataset where the selector is hidden) falls back to 90 d.
  if (YEAR_RE.test(state.period) && (state.years.length < 2 || !state.years.includes(state.period))) {
    state.period = DEFAULT_PERIOD;
  }
  syncSource();
  return hasBatchError(loaded);
}

function showData() {
  syncTimeZone();
  buildYearSelect();
  syncPeriodControls();
  state.loaded = true;
  syncGrainControls();
  redrawAll();
  if (refreshScrollspy) refreshScrollspy();
}

function selectSource(source) {
  state.wantedSource = source;
  writeStorage('cc-source', source);
  if (!state.loaded || source === state.source) return;
  // A year absent from the other source may have fallen back to 90 d: restore the saved choice on return
  const period = readStorage('cc-periode');
  if (period && isValidPeriod(period)) state.period = period;
  syncErrorBanner(installTables());
  showData();
}

/**
 * Applies updated tool visibility and order; switches to the first remaining visible tool if the active one was
 * unchecked.
 * @param {Array<{ id: string, checked: boolean }>} tools updated tool settings
 */
function selectTools(tools) {
  state.tools = tools;
  writeStorage('cc-outils', serializeTools(tools));
  const shown = visibleTools(tools, presentSources(state.raw));
  if (shown.includes(state.source)) syncSource();
  else selectSource(shown[0]);
}

function selectOpening(opening) {
  state.opening = opening;
  writeStorage('cc-ouverture', opening);
  // The page may have opened on a different tool than the last clicked one: "last viewed" must reopen this one
  if (opening === 'dernier') writeStorage('cc-source', state.source);
  syncSource();
}

function showInitialFailure() {
  clearData();
  syncErrorBanner(true);
  showData();
}

async function loadData({ reload = false, loadBatchFn = loadBatch } = {}) {
  const mySeq = ++loadSeq;
  syncRetryButton(true);
  if (reload) setSourcesDomState('refreshing');
  let batchError = false;
  try {
    const raw = await loadBatchFn();
    if (mySeq !== loadSeq) return;
    if (reload && !readableSource(state.wantedSource, raw, state.tools)) {
      throw new Error(tr('etat.erreur'));
    }
    state.raw = raw ?? {};
    batchError = installTables();
  } catch (e) {
    if (mySeq !== loadSeq) return;
    // Reload with data already on screen: keep the tables and let Refresh display the error.
    // Without data yet: leave the skeletons and show the banner before rethrowing.
    if (reload) {
      if (!state.loaded) showInitialFailure();
      throw e;
    }
    console.error('loading tables', e);
    batchError = true;
    clearData();
  } finally {
    if (mySeq === loadSeq) {
      setSourcesDomState(null);
      syncRetryButton(updateRunning);
    }
  }
  if (mySeq !== loadSeq) return;
  syncErrorBanner(batchError);
  showData();
}

function bindUpdateButton({ runUpdateFn = runUpdate, loadBatchFn = loadBatch } = {}) {
  const card = mountUpdateCard({
    state,
    ctx,
    cachedFormatter,
    loadData,
    syncRetryButton,
    onUpdateStart: () => {
      updateRunning = true;
      lockAntigravityToggle(true);
      return ++loadSeq;
    },
    onUpdateEnd: (updateSeq, antigravity) => {
      updateRunning = false;
      lockAntigravityToggle(false, antigravity);
      if (updateSeq === loadSeq) setSourcesDomState(null);
      syncRetryButton(false);
    },
    isUpdateRunning: () => updateRunning,
    runUpdateFn,
    loadBatchFn,
  });
  if (!card) return;
  refreshUpdateDetails = card.showDetail;
  bindAntigravityToggle(card.run);
}

/**
 * Reconstructs a minimal raw-table map from `dashboard-date.js` source flags to predict which tool would open on
 * reload.
 * @param {Record<string, boolean> | null | undefined} sources source availability flags
 * @returns {object} minimal `state.raw`-shaped object
 */
function rawFromSources(sources) {
  if (!sources || typeof sources !== 'object') return state.raw;
  const raw = { jours: { status: 'ok', data: sources.claude ? [{}] : [] } };
  if (Object.hasOwn(sources, 'antigravity')) {
    for (const name of ['projets', 'modeles', 'sessions', 'compactages']) {
      raw[`${name}_antigravity`] = { status: 'ok', data: [] };
    }
    raw.jours_antigravity = { status: 'ok', data: sources.antigravity ? [{}] : [] };
  }
  return raw;
}

/**
 * Returns true if auto-reloading would discard active user state (filter, custom sort, open date picker, text
 * selection, or a tool different from the default opening tool).
 * @returns {boolean} true when auto-reload should be deferred
 */
function hasUnsavedForReload() {
  const initial = defaultSort();
  const otherSort = (sort, field, dir) => sort.field !== field || sort.dir !== dir;
  // Re-read from storage just like on open: another tab or blocked storage would otherwise switch tools
  const storedTools = readStorage('cc-outils');
  const tools = storedTools === null ? state.tools : parseTools(storedTools);
  const storedOpening = readStorage('cc-ouverture');
  let opening = state.opening;
  if (storedOpening !== null) opening = storedOpening === 'premier' ? 'premier' : 'dernier';
  const wanted = initialSource({ tools, opening, last: readStorage('cc-source') });
  const targetRaw = rawFromSources(globalThis.consoSourcesDonnees);
  return Object.values(state.sessionsFilter).some(Boolean)
    || otherSort(state.sort, initial.field, initial.dir)
    // Table absent from the Antigravity view: its remembered sort would block reloads there for no visible reason
    || (state.source === 'claude' && otherSort(state.capSort, 'semaine', -1))
    || displayableSource(wanted, targetRaw, tools) !== state.source
    || document.querySelector('[data-dates-panneau]')?.hidden === false
    || Boolean(globalThis.getSelection?.()?.toString());
}

/**
 * Debounces container resize events (150 ms) and redraws charts only when the rounded width changes.
 */
function bindResize() {
  const target = document.querySelector('.cc-contenu') ?? document.body;
  let lastWidth = Math.round(target.getBoundingClientRect().width);
  let timer = null;
  const schedule = width => {
    const rounded = Math.round(width);
    if (rounded === lastWidth) return;
    lastWidth = rounded;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (state.loaded) drawList(CHART_DRAWS);
    }, 150);
  };
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(entries => {
      const entry = entries[0];
      if (entry) schedule(entry.contentRect.width);
    });
    observer.observe(target);
  } else {
    window.addEventListener('resize', () => schedule(window.innerWidth));
  }
}

/**
 * Measures the sticky chrome height (`.cc-topbar` on desktop, or `.cc-topbar-ctrl` + `.cc-dates-panneau` + `.cc-nav`
 * below 960 px) to drive CSS custom properties and the scrollspy reading line.
 * @returns {{ ctrlBarH: number, ctrlH: number, stickyH: number }} sticky bar heights in px
 */
function measureStickyBars() {
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') {
    return { ctrlBarH: 0, ctrlH: 0, stickyH: 76 };
  }
  const ctrl = document.querySelector('.cc-topbar-ctrl');
  if (ctrl && getComputedStyle(ctrl).position === 'sticky') {
    const ctrlBarH = ctrl.getBoundingClientRect().height;
    const panel = document.querySelector('.cc-dates-panneau');
    const datesH = panel && !panel.hidden && getComputedStyle(panel).position === 'sticky'
      ? panel.getBoundingClientRect().height
      : 0;
    const ctrlH = ctrlBarH + datesH;
    const nav = document.querySelector('.cc-nav');
    const navH = nav && getComputedStyle(nav).position === 'sticky'
      ? nav.getBoundingClientRect().height
      : 0;
    return { ctrlBarH, ctrlH, stickyH: Math.ceil(ctrlH + navH) };
  }
  const topbar = document.querySelector('.cc-topbar');
  if (topbar && getComputedStyle(topbar).position === 'sticky') {
    return { ctrlBarH: 0, ctrlH: 0, stickyH: Math.ceil(topbar.getBoundingClientRect().height) };
  }
  return { ctrlBarH: 0, ctrlH: 0, stickyH: 0 };
}

function stickyBarHeight() {
  return measureStickyBars().stickyH;
}

function bindStickyHeight() {
  if (typeof window === 'undefined' || !document.documentElement?.style) return;
  const update = () => {
    const { ctrlBarH, ctrlH, stickyH } = measureStickyBars();
    if (ctrlBarH > 0) document.documentElement.style.setProperty('--barre-ctrl-h', `${Math.round(ctrlBarH)}px`);
    if (ctrlH > 0) document.documentElement.style.setProperty('--ctrl-h', `${Math.round(ctrlH)}px`);
    if (stickyH > 0) document.documentElement.style.setProperty('--sticky-h', `${stickyH}px`);
  };
  refreshStickyHeight = update;
  update();
  const targets = [
    document.querySelector('.cc-topbar'),
    document.querySelector('.cc-topbar-ctrl'),
    document.querySelector('.cc-dates-panneau'),
    document.querySelector('.cc-nav'),
  ].filter(Boolean);
  if (typeof ResizeObserver === 'function' && targets.length) {
    const observer = new ResizeObserver(update);
    for (const el of targets) observer.observe(el);
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('resize', update, { passive: true });
  }
}

/** Section IDs without their own navigation link, mapped to the parent section highlighted in scrollspy. */
const SCROLLSPY_ALIASES = { dossiers: 'repartition' };

/**
 * Horizontally scrolls a narrow sticky navigation strip to keep the active link centered without affecting vertical
 * page scrolling.
 * @param {Element | null} nav navigation container (`.cc-nav`)
 * @param {Element | null} link active navigation link (`.cc-nav-actif`)
 */
function keepNavLinkVisible(nav, link) {
  if (!nav || !link) return;
  const maxLeft = (nav.scrollWidth ?? 0) - (nav.clientWidth ?? 0);
  if (maxLeft <= 0 || typeof nav.getBoundingClientRect !== 'function') return;
  if (typeof link.getBoundingClientRect !== 'function') return;
  const navRect = nav.getBoundingClientRect();
  const linkRect = link.getBoundingClientRect();
  if (!(navRect.width > 0) || !(linkRect.width > 0)) return;
  const linkLeft = linkRect.left - navRect.left + (nav.scrollLeft ?? 0);
  const target = linkLeft - (nav.clientWidth - linkRect.width) / 2;
  nav.scrollLeft = Math.max(0, Math.min(maxLeft, Math.round(target)));
}

/**
 * Deterministically highlights the currently visible section in the navigation bar as the page scrolls.
 */
function bindScrollspy() {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  const nav = document.querySelector('.cc-nav');
  const links = [...document.querySelectorAll('.cc-nav a[href^="#"]')];
  if (!links.length) return;
  const byId = new Map(links.map(a => [a.getAttribute('href').slice(1), a]));
  const targets = [];
  for (const id of byId.keys()) {
    const el = document.getElementById(id);
    // Source-specific link: ignored along with its section when the other source is displayed
    const targetSource = byId.get(id).dataset?.pour;
    if (el) targets.push({ el, navId: id, targetSource });
    for (const [aliasId, navTarget] of Object.entries(SCROLLSPY_ALIASES)) {
      if (navTarget !== id) continue;
      const aliasEl = document.getElementById(aliasId);
      if (aliasEl) targets.push({ el: aliasEl, navId: id, targetSource });
    }
  }
  if (!targets.length) return;

  let currentActive = '';
  const activate = id => {
    if (id === currentActive) return;
    currentActive = id;
    let activeLink = null;
    for (const [sectionId, link] of byId) {
      const active = sectionId === id;
      link.classList.toggle('cc-nav-actif', active);
      if (active) {
        link.setAttribute('aria-current', 'location');
        activeLink = link;
      } else {
        link.removeAttribute('aria-current');
      }
    }
    keepNavLinkVisible(nav, activeLink);
  };

  // Sections of the other source, hidden, do not count at either end of the page
  const visibleTargets = () => (
    targets.filter(({ el, targetSource }) => !el.hidden && (!targetSource || targetSource === state.source))
  );
  const compute = () => {
    const visible = visibleTargets();
    // At the bottom of the page, the last card may sit below the reading line: highlight it reversibly.
    const atBottom = window.scrollY > 0
      && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 24;
    if (atBottom) {
      activate((visible.at(-1) ?? targets.at(-1)).navId);
      return;
    }
    const readingLine = stickyBarHeight() + Math.min(140, window.innerHeight * 0.22);
    let active = (visible[0] ?? targets[0]).navId;
    for (const { el, navId } of visible) {
      const rect = el.getBoundingClientRect();
      if (rect.height === 0) continue;
      if (rect.top <= readingLine) active = navId;
    }
    activate(active);
  };

  let pending = false;
  const schedule = () => {
    if (pending) return;
    pending = true;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : cb => cb();
    raf(() => {
      pending = false;
      compute();
    });
  };

  refreshScrollspy = () => {
    schedule();
    keepNavLinkVisible(nav, byId.get(currentActive) ?? null);
  };
  compute();
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', refreshScrollspy, { passive: true });
}

function start() {
  buildLanguageButtons();
  document.querySelectorAll('[data-ouverture]').forEach(b => {
    b.addEventListener('click', () => selectOpening(b.dataset.ouverture));
  });
  document.querySelectorAll('[data-unite]').forEach(b => {
    b.addEventListener('click', () => selectUnit(b.dataset.unite));
  });
  document.querySelectorAll('[data-periode]').forEach(b => {
    b.addEventListener('click', () => selectPeriod(b.dataset.periode));
  });
  document.querySelectorAll('[data-periode-annee]').forEach(sel => {
    sel.addEventListener('change', () => {
      if (sel.value) selectPeriod(sel.value);
    });
  });
  document.querySelectorAll('[data-grain]').forEach(b => {
    b.addEventListener('click', () => selectGrain(b.dataset.grain));
  });
  document.querySelectorAll('[data-grain-heures]').forEach(b => {
    b.addEventListener('click', () => selectHoursGrain(b.dataset.grainHeures));
  });
  document.querySelectorAll('[data-anonyme]').forEach(b => {
    b.addEventListener('click', () => selectAnonymous(isAnonymousButton(b)));
  });
  document.querySelectorAll('[data-csv]').forEach(b => {
    b.addEventListener('click', () => exportCsv(b.dataset.csv));
  });
  document.querySelectorAll('[data-vue-tout]').forEach(b => {
    b.addEventListener('click', () => {
      updateSessionsFilter({ project: '', model: '' });
      // The button just hid itself: move focus to the first tile instead of resetting to the top of the page
      document.querySelector('[data-draw="vueModeles"] button')?.focus({ preventScroll: true });
    });
  });
  document.querySelectorAll('[data-reessayer]').forEach(b => {
    b.addEventListener('click', () => {
      if (b.disabled || updateRunning) return;
      loadData({ reload: false });
    });
  });
  bindSort('[data-tri]', sortSessions);
  bindSort('[data-tri-plafond]', sortCaps);

  syncSource();
  syncAnonymous();
  buildYearSelect();
  state.sort = defaultSort(); // saved unit and source: the page may already open in tokens mode
  selectUnit(state.unit);
  selectGrain(state.grain, { save: false });
  selectHoursGrain(state.hoursGrain, { save: false });
  applyLanguage(state.lang);
  selectPeriod(state.period, { save: false });

  bindSettings();
  bindDatePanel();
  bindSessionsFilters();
  bindUpdateButton();
  bindStickyHeight();
  bindResize();
  bindScrollspy();
  bindClock();
  bindReload({ state, hasUnsaved: hasUnsavedForReload });
  loadData({ reload: false });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}

export {
  state, ctx, PERIOD_DRAWS, hasBatchError, markMissing, drawOne, applyLabels,
  applyLanguage, selectPeriod, loadData, bindUpdateButton, bindDatePanel,
  bindSessionsFilters, selectSessionsProject, resetSessionsFilter,
  selectAnonymous, downloadCsv, exportCsv, selectSource, selectTools, selectOpening, selectUnit,
  selectHoursGrain, tickClock, bindClock, hasUnsavedForReload, keepNavLinkVisible,
};
