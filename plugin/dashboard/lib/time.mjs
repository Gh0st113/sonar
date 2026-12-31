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
// UTC day (YYYY-MM-DD) of an instant
export const utcDay = ms => iso(ms).slice(0, 10);
// UTC noon of a YYYY-MM-DD day: stepping by 24 h from noon never changes the date
export const noon = day => Date.parse(day + 'T12:00:00Z');
// Calendar day (YYYY-MM-DD) of an instant (milliseconds, ISO string or Date) in the given time zone
export const parisDay = (t, timeZone = DEFAULT_TIMEZONE) => formattersFor(timeZone).day.format(new Date(t));
// Clock hour (0 to 23) of the same instant: during fall-back DST, two instants one hour apart share the same hour
export const parisHour = (t, timeZone = DEFAULT_TIMEZONE) =>
  localParts(new Date(t), formattersFor(timeZone).hourMinute).hour;

// Next instant (ms) strictly after `base` when the local clock in `timeZone` reads `h:min`, scanned minute by minute
// over one local day (up to 25 elapsed hours for fall-back DST, without exceeding 24 local clock hours past 24 elapsed
// hours so a skipped spring-forward hour stays null); null otherwise.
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

// UTC instant (> base, within 14 days) when local date and time in `timeZone` equal (month 1..12, day 1..31, h:min).
// First estimates the UTC offset in 2 passes (covers UTC-12 to UTC+14, including half- and quarter-hour zones), then
// scans +/-180 min chronologically for DST transitions (skipped hour -> null, repeated hour -> 1st occurrence > base)
// and year rollover; null if the date is invalid.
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
