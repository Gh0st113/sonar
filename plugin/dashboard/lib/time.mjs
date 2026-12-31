// Durations and dates. The plan's weekly cycle is in UTC (week.mjs); calendar days follow the configured
// time zone (`timeZone` key, default Europe/Paris).
import { DEFAULT_TIMEZONE } from './settings.mjs';

export const MINUTE_MS = 60e3;
export const HOUR_MS = 36e5;
export const DAY_MS = 864e5;
export const WEEK_MS = 7 * DAY_MS;

const formatters = new Map();
function formattersFor(timeZone) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = {
      day: new Intl.DateTimeFormat('sv-SE', { timeZone }),
      hourMinute: new Intl.DateTimeFormat('en-GB', {
        timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }),
      full: new Intl.DateTimeFormat('en-GB', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }),
    };
    formatters.set(timeZone, f);
  }
  return f;
}

function localParts(ms, full) {
  const p = {};
  for (const x of full.formatToParts(new Date(ms))) {
    if (x.type !== 'literal') p[x.type] = +x.value;
  }
  return p;
}

function localAsUtc(ms, full) {
  const p = localParts(ms, full);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
}

export const iso = ms => new Date(ms).toISOString();
/**
 * Formats the UTC calendar day (`YYYY-MM-DD`) of an instant.
 * @param {number} ms timestamp in ms
 * @returns {string} UTC date string
 */
export const utcDay = ms => iso(ms).slice(0, 10);
/**
 * Returns UTC noon of a `YYYY-MM-DD` day so stepping by 24 h never skips a date.
 * @param {string} day calendar date (`YYYY-MM-DD`)
 * @returns {number} timestamp in ms
 */
export const noon = day => Date.parse(day + 'T12:00:00Z');
/**
 * Formats the calendar day (`YYYY-MM-DD`) of an instant in the given time zone.
 * @param {number | string | Date} t instant to format
 * @param {string} [timeZone] IANA time zone (defaults to `DEFAULT_TIMEZONE`)
 * @returns {string} local date string
 */
export const parisDay = (t, timeZone = DEFAULT_TIMEZONE) => formattersFor(timeZone).day.format(new Date(t));
/**
 * Returns the local clock hour (0-23) of an instant (during fall-back DST, two instants share the same hour).
 * @param {number | string | Date} t instant to inspect
 * @param {string} [timeZone] IANA time zone (defaults to `DEFAULT_TIMEZONE`)
 * @returns {number} local hour (0-23)
 */
export const parisHour = (t, timeZone = DEFAULT_TIMEZONE) =>
  localParts(new Date(t), formattersFor(timeZone).hourMinute).hour;

/**
 * Finds the next UTC instant strictly after `base` when the local clock in `timeZone` reads `h:min`.
 * Scans minute by minute over one local day (up to 25 elapsed hours for fall-back DST, without exceeding 24 local
 * clock hours past 24 elapsed hours so a skipped spring-forward hour stays null).
 * @param {number} base starting timestamp in ms
 * @param {number} h target local hour (0-23)
 * @param {number} min target local minute (0-59)
 * @param {string} [timeZone] IANA time zone (defaults to `DEFAULT_TIMEZONE`)
 * @returns {number | null} matching UTC timestamp in ms, or null if skipped or invalid
 */
export function parisToUtc(base, h, min, timeZone = DEFAULT_TIMEZONE) {
  if (!Number.isFinite(base) || !Number.isInteger(h) || !Number.isInteger(min)
    || h < 0 || h > 23 || min < 0 || min > 59) return null;
  const { hourMinute, full } = formattersFor(timeZone);
  const startMin = Math.floor(base / MINUTE_MS) * MINUTE_MS;
  let localBase = null;
  for (let k = 1; k <= 25 * 60; k++) {
    const ms = startMin + k * MINUTE_MS;
    if (ms <= base) continue;
    const p = Object.fromEntries(hourMinute.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
    if (+p.hour !== h || +p.minute !== min) continue;
    if (ms - base <= 24 * HOUR_MS) return ms;
    localBase ??= localAsUtc(startMin, full) + (base - startMin);
    if (localAsUtc(ms, full) - localBase <= 24 * HOUR_MS) return ms;
  }
  return null;
}

/**
 * Finds the UTC instant strictly after `base` (within 14 days) matching a local month, day and clock time.
 * Estimates the UTC offset in two passes (UTC-12 to UTC+14, including sub-hour offsets), then scans +/-180 min
 * chronologically for DST transitions (skipped hour -> null, repeated hour -> first occurrence) and year rollover.
 * @param {number} base starting timestamp in ms
 * @param {number} month target local month (1-12)
 * @param {number} day target local day of month (1-31)
 * @param {number} h target local hour (0-23)
 * @param {number} min target local minute (0-59)
 * @param {string} [timeZone] IANA time zone (defaults to `DEFAULT_TIMEZONE`)
 * @returns {number | null} matching UTC timestamp in ms, or null if invalid or out of range
 */
export function parisDateTimeToUtc(base, month, day, h, min, timeZone = DEFAULT_TIMEZONE) {
  if (!Number.isFinite(base) || !Number.isInteger(month) || !Number.isInteger(day)
    || !Number.isInteger(h) || !Number.isInteger(min)
    || month < 1 || month > 12 || day < 1 || day > 31
    || h < 0 || h > 23 || min < 0 || min > 59) return null;
  const { full } = formattersFor(timeZone);
  const offsetMs = t => localAsUtc(t, full) - t;
  const baseYear = +parisDay(base, timeZone).slice(0, 4);
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  for (const year of [baseYear, baseYear + 1]) {
    const targetDay = `${year}-${mm}-${dd}`;
    const utcNoon = Date.parse(`${targetDay}T12:00:00Z`);
    if (!Number.isFinite(utcNoon) || iso(utcNoon).slice(0, 10) !== targetDay) continue;
    const refUtc = Date.UTC(year, month - 1, day, h, min);
    const est1 = refUtc - offsetMs(refUtc);
    const est2 = refUtc - offsetMs(est1);
    for (let deltaMin = -180; deltaMin <= 180; deltaMin++) {
      const ms = est2 + deltaMin * MINUTE_MS;
      if (ms <= base || ms - base > 14 * DAY_MS) continue;
      const p = localParts(ms, full);
      if (p.year === year && p.month === month && p.day === day && p.hour === h && p.minute === min) return ms;
    }
  }
  return null;
}
