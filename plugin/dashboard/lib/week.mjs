// Plan week start (weekly reset): the only module that computes these dates.
// Pure: reads no files. config.mjs reads weeklyReset from config.local.json and passes it here.

// Canonical validator API: settings.mjs (parseCycle and DEFAULT_CYCLE live there; re-exported here for legacy imports)
export { DEFAULT_CYCLE, parseCycle } from './settings.mjs';
import { DAY_MS, MINUTE_MS, WEEK_MS } from './time.mjs';

/**
 * Builds plan-week date helpers for a normalized weekly reset cycle.
 * @param {{ day: string, dayNum: number, hourUTC: string }} cycle normalized cycle from `parseCycle`
 * @returns {{ weekStart: (ts: number | string) => string, startInstant: (day: string) => number }} cycle helpers
 */
export function createCycle(cycle) {
  const { dayNum, hourUTC } = cycle;
  const [h, min] = hourUTC.split(':').map(Number);
  const offset = (h * 60 + min) * MINUTE_MS;
  // "YYYY-MM-DD" (UTC date) of the day that opens the window containing ts (ts: ISO string or milliseconds)
  const weekStart = ts => {
    const d = new Date(ts), t = d.getTime();
    const utcDayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    let start = utcDayStart - ((d.getUTCDay() - dayNum + 7) % 7) * DAY_MS + offset;
    if (start > t) start -= WEEK_MS;
    return new Date(start).toISOString().slice(0, 10);
  };
  // Milliseconds of the reset instant on day "YYYY-MM-DD"
  const startInstant = day => Date.parse(`${day}T${hourUTC}:00Z`);
  return { weekStart, startInstant };
}
