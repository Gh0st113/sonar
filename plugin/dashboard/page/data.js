// Exported table loading (relative paths, no cache), derived date calculations, and local update API.
// Pure ESM module aside from fetch (no DOM or window), testable directly under Node.

const DAY_MS = 86_400_000;
const DEFAULT_TIME_ZONE = 'Europe/Paris';
const TABLE_NAME_RE = /^[a-zA-Z0-9_-]+$/;
const FORBIDDEN_NAMES = new Set(['__proto__', 'constructor', 'prototype']);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const YEAR_RE = /^\d{4}$/;
const PERIOD_DAYS = { '7': 7, '30': 30, '90': 90, '365': 365 };

export const FIXED_PERIODS = Object.freeze(['7', '30', '90', '365', 'tout']);
export const DEFAULT_PERIOD = '90';

/**
 * Checks ISO calendar day format and calendar round-trip (rejects e.g. 2026-02-30).
 * @param {unknown} s candidate date string
 * @returns {boolean} true if `s` is a valid `YYYY-MM-DD` day
 */
export function isValidIsoDay(s) {
  if (typeof s !== 'string' || !DAY_RE.test(s)) return false;
  const t = Date.parse(s + 'T12:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/**
 * Decodes a custom range "YYYY-MM-DD..YYYY-MM-DD" (valid, ordered bounds) or returns null.
 * @param {unknown} period period string to parse
 * @returns {[string, string] | null} inclusive `[start, end]` bounds, or null if invalid
 */
export function parseDateRange(period) {
  if (typeof period !== 'string') return null;
  const parts = period.split('..');
  if (parts.length !== 2) return null;
  const [start, end] = parts;
  if (!isValidIsoDay(start) || !isValidIsoDay(end) || start > end) return null;
  return [start, end];
}

export const isValidPeriod = p => (
  FIXED_PERIODS.includes(p)
  || YEAR_RE.test(String(p ?? ''))
  || parseDateRange(p) !== null
);

/** Fallback list if `export/_tables.json` is missing (19 tables, including resets, plans and promotions). */
export const DEFAULT_TABLES = Object.freeze([
  'contexte', 'details', 'forfaits', 'heures', 'jours', 'modeles', 'mois', 'pentes', 'plafonds5h', 'plafondsFable',
  'plafondsHebdo', 'projets', 'promotions', 'reconstructions', 'reglages', 'resets', 'semaines', 'sessions', 'types',
]);

async function readJson(url, fetchFn) {
  const response = await fetchFn(url, { cache: 'no-store' });
  const gen = response.headers ? response.headers.get('X-Conso-Gen') : null;
  if (!response.ok) return { ok: false, gen, data: [] };
  const data = await response.json();
  const valid = Array.isArray(data);
  return { ok: valid, gen, data: valid ? data : [] };
}

async function loadBatchInternal(fetchFn, attempt) {
  let names = DEFAULT_TABLES;
  let refGen = null;
  try {
    const manifest = await readJson('export/_tables.json', fetchFn);
    refGen = manifest.gen;
    if (manifest.ok && manifest.data.length) {
      const valid = manifest.data.filter(
        n => typeof n === 'string' && TABLE_NAME_RE.test(n) && !FORBIDDEN_NAMES.has(n),
      );
      if (valid.length) names = [...new Set(valid)];
    }
  } catch {
    // Silent fallback to DEFAULT_TABLES if _tables.json is missing or unreadable.
  }

  const responses = await Promise.all(names.map(async name => {
    try {
      const res = await readJson(`export/${name}.json`, fetchFn);
      return { name, ...res };
    } catch {
      return { name, ok: false, gen: null, data: [] };
    }
  }));

  // If an update slipped in between two GETs, the generation changes: retry once for a consistent batch.
  // Nulls (static mode without X-Conso-Gen) are ignored so we do not retry unnecessarily.
  const seenGens = new Set([refGen, ...responses.map(r => r.gen)].filter(Boolean));
  if (seenGens.size > 1 && attempt < 1) return loadBatchInternal(fetchFn, attempt + 1);

  const raw = Object.create(null);
  for (const r of responses) {
    raw[r.name] = r.ok ? { status: 'ok', data: r.data } : { status: 'error', data: [] };
  }
  return raw;
}

function loadEmbeddedBatch() {
  const el = globalThis.document?.getElementById?.('conso-data');
  if (!el) return null;
  let tables;
  try {
    tables = JSON.parse(el.textContent || '{}');
  } catch {
    return null;
  }
  if (!tables || typeof tables !== 'object' || Array.isArray(tables)) return null;
  const raw = Object.create(null);
  for (const [name, data] of Object.entries(tables)) {
    if (!TABLE_NAME_RE.test(name) || FORBIDDEN_NAMES.has(name)) continue;
    raw[name] = Array.isArray(data) ? { status: 'ok', data } : { status: 'error', data: [] };
  }
  return raw;
}

export function loadBatch(fetchFn = globalThis.fetch) {
  if (fetchFn === globalThis.fetch) {
    const embedded = loadEmbeddedBatch();
    if (embedded) return Promise.resolve(embedded);
  }
  return loadBatchInternal(fetchFn, 0);
}

const timeZoneCache = new Map();
const dayFormatters = new Map();

function normalizeTimeZone(value) {
  if (typeof value !== 'string') return DEFAULT_TIME_ZONE;
  const raw = value.trim();
  if (!raw) return DEFAULT_TIME_ZONE;
  if (timeZoneCache.has(raw)) return timeZoneCache.get(raw);
  let valid = DEFAULT_TIME_ZONE;
  try {
    valid = new Intl.DateTimeFormat('en-GB', { timeZone: raw }).resolvedOptions().timeZone;
  } catch {
    valid = DEFAULT_TIME_ZONE;
  }
  timeZoneCache.set(raw, valid);
  return valid;
}

function dayFormatter(timeZone) {
  const target = normalizeTimeZone(timeZone);
  let fmt = dayFormatters.get(target);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: target });
    dayFormatters.set(target, fmt);
  }
  return fmt;
}

/**
 * Calendar time zone of the dataset (read from `reglages[0].timeZone`, falling back to `Europe/Paris`).
 * @param {Object} raw loaded table map
 * @returns {string} validated IANA time zone name
 */
export function dataTimeZone(raw) {
  const settings = readTable(raw, 'reglages').data[0];
  return normalizeTimeZone(settings?.timeZone);
}

/**
 * Converts an exported UTC instant ("YYYY-MM-DDTHH:MM" without Z, or full ISO) to a calendar day in the given zone.
 * @param {string | null | undefined} moment exported timestamp
 * @param {string} [timeZone='Europe/Paris'] target IANA time zone
 * @returns {string} calendar day (`YYYY-MM-DD`), or empty string if invalid
 */
export function parisDayOfMoment(moment, timeZone = DEFAULT_TIME_ZONE) {
  const raw = String(moment ?? '');
  if (!raw) return '';
  const iso = /[zZ]|[+-]\d\d:\d\d$/.test(raw) ? raw : raw + ':00Z';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  return dayFormatter(timeZone).format(new Date(t));
}

function readTable(raw, name) {
  const entry = raw?.[name];
  if (Array.isArray(entry)) return { ok: true, data: entry };
  if (entry && entry.status === 'ok' && Array.isArray(entry.data)) {
    return { ok: true, data: entry.data };
  }
  return { ok: false, data: [] };
}

const DAY_TABLES = ['jours', 'types', 'contexte', 'projets', 'modeles', 'reconstructions'];

/**
 * Collects all calendar days present in the dataset: single anchor for period filters and available-year detection,
 * without ever silently widening a sparse table.
 * @param {Object} raw loaded table map
 * @param {string} [timeZone] calendar time zone (defaults to `dataTimeZone(raw)`)
 * @returns {string[]} ISO calendar day strings found across tables
 */
function collectCalendarDays(raw, timeZone = dataTimeZone(raw)) {
  const days = [];
  const record = d => {
    if (typeof d === 'string' && DAY_RE.test(d)) days.push(d);
  };
  for (const name of DAY_TABLES) {
    for (const r of readTable(raw, name).data) record(r?.jour);
  }
  for (const r of readTable(raw, 'sessions').data) {
    record(r?.jour);
    record(r?.jourFin);
  }
  for (const r of readTable(raw, 'pentes').data) {
    record(parisDayOfMoment(r?.debut, timeZone));
    record(parisDayOfMoment(r?.fin, timeZone));
  }
  for (const r of readTable(raw, 'plafonds5h').data) {
    record(parisDayOfMoment(r?.moment, timeZone));
  }
  return days;
}

export function addIsoDays(day, delta) {
  const t = Date.parse(day + 'T12:00:00Z');
  if (!Number.isFinite(t)) return '';
  return new Date(t + delta * DAY_MS).toISOString().slice(0, 10);
}

function lastDayOfMonth(month) {
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
}

/**
 * First calendar day in the dataset (falls back to months or weeks if only those tables are provided).
 * @param {Object} raw loaded table map
 * @param {string} [timeZone] calendar time zone (defaults to `dataTimeZone(raw)`)
 * @returns {string} earliest `YYYY-MM-DD` day, or empty string
 */
export function firstDataDay(raw, timeZone = dataTimeZone(raw)) {
  let min = '';
  for (const d of collectCalendarDays(raw, timeZone)) {
    if (!min || d < min) min = d;
  }
  if (min) return min;
  for (const r of readTable(raw, 'mois').data) {
    const m = r?.mois;
    if (typeof m === 'string' && MONTH_RE.test(m)) {
      const start = `${m}-01`;
      if (!min || start < min) min = start;
    }
  }
  if (min) return min;
  for (const [name, key] of [['semaines', 'debut'], ['plafondsHebdo', 'semaine']]) {
    for (const r of readTable(raw, name).data) {
      const d = r?.[key];
      if (typeof d === 'string' && DAY_RE.test(d)) {
        if (!min || d < min) min = d;
      }
    }
  }
  return min;
}

/**
 * Last calendar day in the dataset (falls back to months or weeks if only those tables are provided).
 * @param {Object} raw loaded table map
 * @param {string} [timeZone] calendar time zone (defaults to `dataTimeZone(raw)`)
 * @returns {string} latest `YYYY-MM-DD` day, or empty string
 */
export function lastDataDay(raw, timeZone = dataTimeZone(raw)) {
  let max = '';
  for (const d of collectCalendarDays(raw, timeZone)) {
    if (d > max) max = d;
  }
  if (max) return max;
  for (const r of readTable(raw, 'mois').data) {
    const m = r?.mois;
    if (typeof m === 'string' && MONTH_RE.test(m)) {
      const end = lastDayOfMonth(m);
      if (end > max) max = end;
    }
  }
  if (max) return max;
  for (const [name, key] of [['semaines', 'debut'], ['plafondsHebdo', 'semaine']]) {
    for (const r of readTable(raw, name).data) {
      const d = r?.[key];
      if (typeof d === 'string' && DAY_RE.test(d)) {
        const end = addIsoDays(d, 6);
        if (end > max) max = end;
      }
    }
  }
  return max;
}

/**
 * Distinct calendar years ("YYYY") covered by the dataset's days or months, sorted ascending.
 * @param {Object} raw loaded table map
 * @param {string} [timeZone] calendar time zone (defaults to `dataTimeZone(raw)`)
 * @returns {string[]} sorted four-digit year strings
 */
export function dataYears(raw, timeZone = dataTimeZone(raw)) {
  const years = new Set(collectCalendarDays(raw, timeZone).map(d => d.slice(0, 4)));
  for (const r of readTable(raw, 'mois').data) {
    const m = r?.mois;
    if (typeof m === 'string' && MONTH_RE.test(m)) years.add(m.slice(0, 4));
  }
  if (!years.size) {
    for (const [name, key] of [['semaines', 'debut'], ['plafondsHebdo', 'semaine']]) {
      for (const r of readTable(raw, name).data) {
        const d = r?.[key];
        if (typeof d === 'string' && DAY_RE.test(d)) years.add(d.slice(0, 4));
      }
    }
  }
  return [...years].sort();
}

/**
 * Inclusive bounds `[startBound, endBound]` (`YYYY-MM-DD` calendar day) for the period, or null for `"tout"`.
 * @param {string} period period identifier (`"7"`, `"30"`, `"90"`, `"365"`, `"tout"`, year, or range)
 * @param {string} [lastDay] anchor end day for rolling day windows
 * @returns {[string, string] | null} inclusive date bounds, or null if unbounded/invalid
 */
export function periodBounds(period, lastDay) {
  if (period === 'tout') return null;
  const range = parseDateRange(period);
  if (range) return range;
  if (YEAR_RE.test(String(period ?? ''))) return [`${period}-01-01`, `${period}-12-31`];
  const dayCount = PERIOD_DAYS[period];
  if (!dayCount) return null;
  if (!DAY_RE.test(String(lastDay ?? ''))) return null;
  const start = addIsoDays(lastDay, -(dayCount - 1));
  return start ? [start, lastDay] : null;
}

/**
 * Filters daily tables (`ref = 'jour'`) to rows in `[startBound, endBound]`. Sessions use `sessionsInPeriod`.
 * If `lastDay` is omitted, the anchor is the maximum of `ref` in `rows`.
 * @param {Object[]} rows table rows
 * @param {string} period period identifier
 * @param {string} [ref='jour'] date field name on each row
 * @param {string} [lastDay] anchor end day
 * @returns {Object[]} rows falling within the period
 */
export function inPeriod(rows, period, ref = 'jour', lastDay) {
  if (period === 'tout' || !rows.length) return rows;
  const anchor = lastDay !== undefined
    ? lastDay
    : rows.reduce((m, r) => {
      const val = String(r[ref] ?? '');
      return val > m ? val : m;
    }, '');
  if (PERIOD_DAYS[period] && !anchor) return [];
  const bounds = periodBounds(period, anchor);
  if (!bounds) return rows;
  const [start, end] = bounds;
  return rows.filter(r => {
    const val = String(r[ref] ?? r.jour ?? '');
    return val >= start && val <= end;
  });
}

/**
 * Filters sessions active during the period: from their first day (`jour`) to their last (`jourFin`), they overlap it.
 * Checking `jourFin` alone would drop a session that finished after midnight from the chosen day.
 * @param {Object[]} rows session rows
 * @param {string} period period identifier
 * @param {string} [lastDay] anchor end day
 * @returns {Object[]} sessions overlapping the period
 */
export function sessionsInPeriod(rows, period, lastDay) {
  const anchor = lastDay
    ?? rows.reduce((max, r) => (String(r.jourFin ?? '') > max ? String(r.jourFin) : max), '');
  if (PERIOD_DAYS[period] && !anchor) return [];
  const bounds = periodBounds(period, anchor);
  if (!bounds) return rows;
  const [start, end] = bounds;
  return rows.filter(r => {
    const last = String(r.jourFin ?? r.jour ?? '');
    return last >= start && String(r.jour ?? last) <= end;
  });
}

/**
 * Filters weekly tables (`semaines` on `debut`, `plafondsHebdo` on `semaine`), keeping weeks whose range
 * `[start, start + 6 d]` (7 UTC days) overlaps `[startBound, endBound]`. Even though a 7 x 24 h window touches
 * 8 Paris calendar days, capping at +6 d prevents a week ending on Jan 1 morning from being pulled into the new year.
 * @param {Object[]} rows weekly table rows
 * @param {string} period period identifier
 * @param {string} [field='debut'] week-start field name
 * @param {string} [lastDay] anchor end day
 * @returns {Object[]} weeks overlapping the period
 */
export function weeksInPeriod(rows, period, field = 'debut', lastDay) {
  if (period === 'tout' || !rows.length) return rows;
  const anchor = lastDay !== undefined
    ? lastDay
    : rows.reduce((m, r) => {
      const end = addIsoDays(String(r[field] ?? ''), 6);
      return end > m ? end : m;
    }, '');
  if (PERIOD_DAYS[period] && !anchor) return [];
  const bounds = periodBounds(period, anchor);
  if (!bounds) return rows;
  const [start, end] = bounds;
  return rows.filter(r => {
    const weekStart = String(r[field] ?? '');
    const weekEnd = addIsoDays(weekStart, 6);
    return weekEnd >= start && weekStart <= end;
  });
}

/**
 * Filters the monthly table (`mois` = "YYYY-MM"), keeping months overlapping `[startBound, endBound]`.
 * @param {Object[]} rows monthly table rows
 * @param {string} period period identifier
 * @param {string} [lastDay] anchor end day
 * @returns {Object[]} months overlapping the period
 */
export function monthsInPeriod(rows, period, lastDay) {
  if (period === 'tout' || !rows.length) return rows;
  const anchor = lastDay !== undefined
    ? lastDay
    : rows.reduce((m, r) => {
      const key = String(r.mois ?? '');
      const end = MONTH_RE.test(key) ? lastDayOfMonth(key) : '';
      return end > m ? end : m;
    }, '');
  if (PERIOD_DAYS[period] && !anchor) return [];
  const bounds = periodBounds(period, anchor);
  if (!bounds) return rows;
  const startMonth = bounds[0].slice(0, 7);
  const endMonth = bounds[1].slice(0, 7);
  return rows.filter(r => {
    const key = String(r.mois ?? '');
    return key >= startMonth && key <= endMonth;
  });
}

/**
 * Filters event tables (`pentes` on `fin`, `plafonds5h` on `moment`) on their calendar day.
 * @param {Object[]} rows event rows
 * @param {string} period period identifier
 * @param {string} field timestamp field name
 * @param {string} [lastDay] anchor end day
 * @param {string} [timeZone='Europe/Paris'] calendar time zone
 * @returns {Object[]} events falling within the period
 */
export function momentsInPeriod(rows, period, field, lastDay, timeZone = DEFAULT_TIME_ZONE) {
  if (period === 'tout' || !rows.length) return rows;
  const anchor = lastDay !== undefined
    ? lastDay
    : rows.reduce((m, r) => {
      const d = parisDayOfMoment(r[field], timeZone);
      return d > m ? d : m;
    }, '');
  if (PERIOD_DAYS[period] && !anchor) return [];
  const bounds = periodBounds(period, anchor);
  if (!bounds) return rows;
  const [start, end] = bounds;
  return rows.filter(r => {
    const d = parisDayOfMoment(r[field], timeZone);
    return d >= start && d <= end;
  });
}

/**
 * Triggers a local data refresh via `POST api/update`.
 * @param {typeof fetch} [fetchFn=fetch] fetch implementation
 * @param {Object} [choice={}] setting to save before updating ("Read Antigravity" toggle)
 * @returns {Promise<{ ok: boolean, status: number, body: Object }>} response status and parsed JSON body
 */
export async function runUpdate(fetchFn = fetch, choice = {}) {
  const response = await fetchFn('api/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(choice),
    cache: 'no-store',
  });
  let body = {};
  try { body = await response.json(); } catch {}
  return {
    ok: Boolean(response.ok && body.ok),
    status: response.status,
    body,
  };
}
