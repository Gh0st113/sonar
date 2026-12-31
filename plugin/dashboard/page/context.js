// Global page state, localStorage persistence, Intl formatter cache, and shared context (`ctx`).
import { labels } from './labels.js';
import {
  LANGUAGES, DEFAULT_LANGUAGE, tr,
  shortDay, longDay, shortMonth, longMonth, shortDateUTC, parisDateTime,
} from './glossary.js';
import { DEFAULT_PERIOD, isValidPeriod, dataTimeZone } from './data.js';
import { buildFolderAnonymity } from './charts-calc.js';
import { NO_FOLDER, DEFAULT_SOURCE, parseTools, initialSource, claudeTables } from './antigravity.js';
import { modelName } from './models.js';

const DAY_MS = 86_400_000;
const GRAINS = ['jours', 'semaines', 'mois'];
const formatterCache = new Map();

export function cachedFormatter(key, build) {
  let formatter = formatterCache.get(key);
  if (!formatter) {
    formatter = build();
    formatterCache.set(key, formatter);
  }
  return formatter;
}

export function readStorage(key) {
  if (typeof document === 'undefined') return null;
  try { return localStorage.getItem(key); } catch { return null; }
}

export function writeStorage(key, value) {
  if (typeof document === 'undefined') return;
  try { localStorage.setItem(key, value); } catch {}
}

export function removeStorage(key) {
  if (typeof document === 'undefined') return;
  try { localStorage.removeItem(key); } catch {}
}

export const state = {
  lang: DEFAULT_LANGUAGE,
  // Checked tools and their order, then which to open: last viewed or always the first in the list
  tools: parseTools(),
  opening: 'dernier',
  // Chosen source (null: none), then displayed source: the former may be disabled (installTables in app.js)
  wantedSource: null,
  source: DEFAULT_SOURCE,
  unit: 'usd',
  period: DEFAULT_PERIOD,
  grain: 'semaines',
  hoursGrain: 'jours',
  anonymous: false,
  years: [],
  firstDay: '',
  lastDay: '',
  sort: { field: 'cout', dir: -1 },
  capSort: { field: 'semaine', dir: -1 },
  // #sessions filters are not persisted so sessions are never silently hidden on reload.
  sessionsFilter: { text: '', project: '', model: '' },
  // Export tables for all sources; `tables` holds only those of the displayed source
  raw: {},
  tables: {},
  loaded: false,
};

// A saved choice overrides the browser language; an unknown value (older version, removed language)
// is ignored rather than breaking the page.
const navCode = (globalThis.navigator?.language || '').toLowerCase().split('-')[0];
if (Object.hasOwn(LANGUAGES, navCode)) state.lang = navCode;
const savedLang = readStorage('cc-langue');
if (savedLang && Object.hasOwn(LANGUAGES, savedLang)) state.lang = savedLang;
state.tools = parseTools(readStorage('cc-outils'));
if (readStorage('cc-ouverture') === 'premier') state.opening = 'premier';
state.wantedSource = initialSource({ ...state, last: readStorage('cc-source') });
// Displayed immediately so the other source's titles do not flash during loading
state.source = state.wantedSource ?? state.tools.find(t => t.checked)?.id ?? DEFAULT_SOURCE;
if (readStorage('cc-unite') === 'jetons') state.unit = 'jetons';
const savedPeriod = readStorage('cc-periode');
if (savedPeriod && isValidPeriod(savedPeriod)) state.period = savedPeriod;
const savedGrain = readStorage('cc-grain');
if (savedGrain && GRAINS.includes(savedGrain)) state.grain = savedGrain;
const savedHoursGrain = readStorage('cc-grain-heures');
if (savedHoursGrain && GRAINS.includes(savedHoursGrain)) state.hoursGrain = savedHoursGrain;
if (readStorage('cc-anonyme') === '1') state.anonymous = true;

/**
 * Computes deterministic anonymous folder ranks: Antigravity numbers continue after Claude Code's so a shared folder
 * keeps the same number, and Claude Code's numbers never depend on the other source.
 * @returns {Map<string, number>} folder name to 1-based rank
 */
function folderRanks() {
  if (state.source !== 'antigravity') return buildFolderAnonymity(state.tables);
  const ranks = buildFolderAnonymity(claudeTables(state.raw));
  for (const name of buildFolderAnonymity(state.tables).keys()) {
    if (name !== NO_FOLDER && !ranks.has(name)) ranks.set(name, ranks.size + 1);
  }
  return ranks;
}

let anonymityTables = null;
let anonymityRanks = new Map();
let namesByRank = new Map();

function anonymityTable() {
  if (anonymityTables !== state.tables) {
    anonymityTables = state.tables;
    anonymityRanks = folderRanks();
    namesByRank = new Map();
    for (const [name, rank] of anonymityRanks) namesByRank.set(rank, name);
  }
  return anonymityRanks;
}

function folderRank(key) {
  const ranks = anonymityTable();
  let rank = ranks.get(key);
  if (rank === undefined) {
    rank = ranks.size + 1;
    ranks.set(key, rank);
    namesByRank.set(rank, key);
  }
  return rank;
}

labels.lang = state.lang;
labels.formats = LANGUAGES[state.lang];

// Getters rather than copied values: drawing functions always read the live language, unit and period,
// even when called back later (resize, tooltip).
const isAntigravity = () => state.source === 'antigravity';

/**
 * Formats sub-$10 values with cents so rounding to whole dollars never displays 0 for a small known cost.
 * @param {number} v USD amount below 10
 * @returns {string} formatted currency string
 */
function usdFine(v) {
  const format = cachedFormatter(`usdFin:${state.lang}`, () => new Intl.NumberFormat(LANGUAGES[state.lang].locale, {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'narrowSymbol',
  }));
  return v < 0.005 ? `< ${format.format(0.01)}` : format.format(v);
}

export const ctx = {
  get source() { return state.source; },
  get lang() { return state.lang; },
  get period() { return state.period; },
  get grain() { return state.grain; },
  get hoursGrain() { return state.hoursGrain; },
  get anonymous() { return state.anonymous; },
  get sort() { return state.sort; },
  get capSort() { return state.capSort; },
  get sessionsFilter() { return state.sessionsFilter; },
  selectSessionsProject: null,
  folderName(name) {
    if (name == null || String(name) === '') return '';
    const key = String(name);
    // Reveals no folder name: readable in anonymous mode too
    if (isAntigravity() && key === NO_FOLDER) return tr('dossier.sans');
    if (!state.anonymous) return key;
    return `${tr('dossier.anonyme')} ${folderRank(key)}`;
  },
  // Opaque DOM key (#1, #2…) in anonymous mode so the real name is never exposed in <option value="…">.
  folderKey(name) {
    if (name == null || String(name) === '') return '';
    const key = String(name);
    if (!state.anonymous) return key;
    return `#${folderRank(key)}`;
  },
  resolveFolder(key) {
    if (key == null || String(key) === '') return '';
    const text = String(key);
    if (!state.anonymous) return text;
    anonymityTable();
    const match = /^#(\d+)$/.exec(text);
    return match ? (namesByRank.get(Number(match[1])) ?? '') : '';
  },
  modelName,
  selectModel: null,
  firstDay: () => state.firstDay,
  years: () => state.years,
  lastDay: () => state.lastDay,
  table(name) {
    if (Object.hasOwn(state.tables, name)) return state.tables[name];
    return { status: state.loaded ? 'error' : 'loading', data: [] };
  },
  inTokens: () => state.unit === 'jetons',
  field: () => (state.unit === 'jetons' ? 'jetons' : 'cout'),
  locale: () => LANGUAGES[state.lang].locale,
  usd: v => {
    if (v > 0 && v < 10 && !Number.isInteger(v)) return usdFine(v);
    return cachedFormatter(`usd:${state.lang}`, () => new Intl.NumberFormat(LANGUAGES[state.lang].locale, {
      style: 'currency',
      currency: 'USD',
      currencyDisplay: 'narrowSymbol',
      maximumFractionDigits: 0,
    })).format(v);
  },
  compact: v => cachedFormatter(`compact:${state.lang}`, () => new Intl.NumberFormat(LANGUAGES[state.lang].locale, {
    notation: 'compact',
    maximumFractionDigits: 1,
  })).format(v),
  int: v => cachedFormatter(`int:${state.lang}`, () => new Intl.NumberFormat(LANGUAGES[state.lang].locale)).format(v),
  dec: s => String(s).replace('.', LANGUAGES[state.lang].decimal),
  // A known non-zero share never displays as 0: "< 1 %"
  pct(v) {
    const format = cachedFormatter(`pct:${state.lang}`, () => new Intl.NumberFormat(ctx.locale(), {
      style: 'percent',
      maximumFractionDigits: 0,
    }));
    return v > 0 && v < 0.005 ? `< ${format.format(0.01)}` : format.format(v);
  },
  // Integer % delta, sign always shown
  delta: v => cachedFormatter(`evolution:${state.lang}`, () => new Intl.NumberFormat(ctx.locale(), {
    style: 'percent',
    maximumFractionDigits: 0,
    signDisplay: 'always',
  })).format(v / 100).replace('-', '−'),
  // A 0.4 % share or $0.074 per reply would disappear if rounded to integers
  pctFine(v) {
    const format = cachedFormatter(`pct1:${state.lang}:${v < 0.0995}`, () => new Intl.NumberFormat(ctx.locale(), {
      style: 'percent',
      maximumFractionDigits: v < 0.0995 ? 1 : 0,
    }));
    return v > 0 && v < 0.0005 ? `< ${format.format(0.001)}` : format.format(v);
  },
  usdMilli(v) {
    const format = cachedFormatter(`usd3:${state.lang}`, () => new Intl.NumberFormat(ctx.locale(), {
      style: 'currency',
      currency: 'USD',
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }));
    return v > 0 && v < 0.0005 ? `< ${format.format(0.001)}` : format.format(v);
  },
  fmt: v => (state.unit === 'jetons' ? ctx.compact(v) : ctx.usd(v)),
  // Below $1, keep uniform decimals across ticks: "$0.20" next to "$1" reads poorly
  axisFormat(ticks) {
    const step = ticks.length > 1 ? ticks[1] - ticks[0] : 1;
    if (state.unit === 'jetons' || step >= 1) return ctx.fmt;
    const decimals = Math.max(2, Math.ceil(-Math.log10(step) - 1e-9));
    const format = cachedFormatter(`axe:${state.lang}:${decimals}`, () => new Intl.NumberFormat(ctx.locale(), {
      style: 'currency',
      currency: 'USD',
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }));
    return v => format.format(v);
  },
  shortDay: (s, withYear = false) => shortDay(s, state.lang, withYear),
  longDay: (s, withYear = false) => longDay(s, state.lang, withYear),
  shortMonth: (m, withYear = false) => shortMonth(m, state.lang, withYear),
  longMonth: m => longMonth(m, state.lang),
  shortDateUTC: (d, withYear = false) => shortDateUTC(d, state.lang, withYear),
  parisDateTime: (d, withYear = false) => parisDateTime(d, state.lang, withYear, ctx.timeZone()),
  timeZone: () => dataTimeZone(state.tables),
  // Time (ms) when the displayed source's logs were read; null if the export predates this field or is unreadable.
  // Read even if the table is errored: Antigravity's timestamp does not depend on Claude Code's.
  generatedAt() {
    const parsed = Date.parse(state.tables.reglages?.data?.[0]?.genereLe);
    return Number.isFinite(parsed) ? parsed : null;
  },
  // Missing or invalid setting: fall back to the default cycle (Sunday 10:00 UTC, matching lib/week.mjs)
  // rather than leaving the page without cycle dates.
  cycle() {
    const settingsTable = ctx.table('reglages');
    const settings = settingsTable.status === 'ok' && settingsTable.data.length ? settingsTable.data[0] : null;
    if (settings && settings.jourNum !== '' && settings.jourNum != null) {
      const dayNum = Number(settings.jourNum);
      // Same rule as readCycle (lib/settings.mjs): "25:00" would silently produce invalid dates
      const hourOk = typeof settings.heureUTC === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(settings.heureUTC);
      if (Number.isInteger(dayNum) && dayNum >= 0 && dayNum <= 6 && hourOk) {
        return { dayNum, hourUTC: settings.heureUTC, fallback: false };
      }
    }
    return { dayNum: 0, hourUTC: '10:00', fallback: true };
  },
  dayName() {
    const days = [
      tr('jour.dimanche'), tr('jour.lundi'), tr('jour.mardi'), tr('jour.mercredi'),
      tr('jour.jeudi'), tr('jour.vendredi'), tr('jour.samedi'),
    ];
    return days[ctx.cycle().dayNum];
  },
  hourUTCText() {
    const [hours, minutes] = ctx.cycle().hourUTC.split(':');
    return LANGUAGES[state.lang].utcTime(hours, minutes);
  },
  resetOf: day => new Date(Date.parse(day + 'T' + ctx.cycle().hourUTC + ':00Z')),
  parisDay: d => cachedFormatter(`jour:${ctx.timeZone()}`, () => new Intl.DateTimeFormat('sv-SE', {
    timeZone: ctx.timeZone(),
  })).format(d),
  parisTime: d => cachedFormatter(
    `heure:${state.lang}:${ctx.timeZone()}`,
    () => new Intl.DateTimeFormat(LANGUAGES[state.lang].locale, {
      timeZone: ctx.timeZone(),
      hour: 'numeric',
      minute: '2-digit',
    }),
  ).format(d),
  timeText: d => LANGUAGES[state.lang].timeInfo(ctx.parisTime(d)),
  // Local time as decimal hours (14.5 for 14:30); hourCycle h23 avoids "24:00" at midnight.
  parisTimeDec(d) {
    const parts = cachedFormatter(`dec:${ctx.timeZone()}`, () => new Intl.DateTimeFormat('en-GB', {
      timeZone: ctx.timeZone(),
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })).formatToParts(d);
    const fields = Object.fromEntries(parts.map(x => [x.type, +x.value]));
    return fields.hour + fields.minute / 60;
  },
  // Resets are defined in UTC while days follow the local time zone: late evening UTC lands on the next local
  // day, hence checking the previous UTC date; the next UTC date is checked too for symmetry.
  resetsOnParisDay(day) {
    const cycle = ctx.cycle();
    const resets = [];
    for (const k of [-1, 0, 1]) {
      const shiftedDay = new Date(Date.parse(day + 'T12:00:00Z') + k * DAY_MS).toISOString().slice(0, 10);
      const instant = ctx.resetOf(shiftedDay);
      if (instant.getUTCDay() === cycle.dayNum && ctx.parisDay(instant) === day) resets.push(instant);
    }
    return resets;
  },
  nextReset() {
    const now = Date.now();
    for (let k = 0; k <= 7; k++) {
      const day = new Date(now + k * DAY_MS).toISOString().slice(0, 10);
      const instant = ctx.resetOf(day);
      if (instant.getUTCDay() === ctx.cycle().dayNum && instant > now) return instant;
    }
    return null;
  },
  contextGoal() {
    const settingsTable = ctx.table('reglages');
    const share = settingsTable.status === 'ok' && settingsTable.data.length
      ? Number(settingsTable.data[0].partMaxContexte)
      : NaN;
    return share > 0 && share <= 1 ? share : 0.5;
  },
};
