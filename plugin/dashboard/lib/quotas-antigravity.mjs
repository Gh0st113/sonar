// Antigravity weekly quotas (#130): latest official % for each quota and its counter start, from sonar plugin
// readings. No cost estimate: the price of one point varies too much across Gemini models, and a shared quota also
// rises without answers on this PC. Pure: no disk access, `now` is passed in.
import { HOUR_MS, WEEK_MS, iso } from './time.mjs';

/**
 * Percentage drop that counts as an early reset (Google may reset the counter to zero without changing the scheduled
 * reset date). Spurious `agy usage` fluctuations stay under 1 point; a reset below 5% goes unnoticed (bar stays
 * accurate, only pace becomes optimistic).
 */
const DROP = 5;
/**
 * Maximum `%` after an early reset at which pace can restart from the reading that sees the drop (when the counter is
 * found at 0 or near 0 shortly after the previous reading).
 */
const NEAR_ZERO = 5;

/**
 * Checks whether a reading belongs to the active window (the reset timestamp varies slightly between readings). A
 * reading without a reset date stays in the window while it lasts; a window without a reset date closes on the first
 * known reset date.
 * @param {{ resetAt: number | null }} win current tracked window
 * @param {{ t: number, resetAt: number | null }} reading incoming reading
 * @returns {boolean} true if the reading belongs to `win`
 */
function sameWindow(win, { t, resetAt }) {
  if (win.resetAt === null) return resetAt === null;
  return resetAt === null ? t < win.resetAt : Math.abs(resetAt - win.resetAt) < HOUR_MS;
}

const windowOpen = resetAt => (resetAt === null ? null : resetAt - WEEK_MS);

/**
 * Tracks the active window at the latest reading (`start` is null when the time of an early reset is unknown).
 * @param {Array<{ t: number, pct: number, resetAt: number | null }>} readings sorted readings for one quota
 * @returns {{ pct: number, resetAt: number | null, seenAt: number, start: number | null, early: boolean } | null}
 *   active window state
 */
function track(readings) {
  let win = null;
  readings.forEach((r, i) => {
    if (!win || !sameWindow(win, r)) {
      win = { pct: r.pct, resetAt: r.resetAt, seenAt: r.t, start: windowOpen(r.resetAt), early: false };
      return;
    }
    const resetAt = r.resetAt ?? win.resetAt;
    if (win.pct - r.pct < DROP) {
      const start = win.early ? win.start : windowOpen(resetAt);
      win = { ...win, pct: r.pct, resetAt, seenAt: r.t, start };
      return;
    }
    // Next reading climbed back up: a glitchy measurement, not a reset
    const next = readings[i + 1];
    if (next && sameWindow(win, next) && win.pct - next.pct < DROP) return;
    const dated = r.pct === 0 || (r.pct <= NEAR_ZERO && r.t - win.seenAt <= HOUR_MS);
    win = { pct: r.pct, resetAt, seenAt: r.t, start: dated ? r.t : null, early: true };
  });
  return win;
}

/**
 * Computes one latest-status row per quota ever recorded. An already-ended window keeps its past date, and the page
 * detects expiry when viewed.
 * @param {Array<{ quota: string, t: number, pct: number, resetAt: number | null }>} readings output of `readQuotas()`
 * @param {number} now reference timestamp in ms
 * @returns {Array<{ quota: string, pct: number, remise: string | null, debut: string | null, vuLe: string }>}
 *   sorted weekly quota rows
 */
export function weeklyQuotas(readings, now) {
  // Future-dated reading (skewed clock): it would hide all subsequent ones
  const known = readings.filter(r => r.t <= now).sort((a, b) => a.t - b.t);
  const toISO = t => (t === null ? null : iso(t));
  return [...Map.groupBy(known, r => r.quota)].map(([quota, own]) => {
    const { pct, resetAt, seenAt, start } = track(own);
    return { quota, pct, remise: toISO(resetAt), debut: toISO(start), vuLe: iso(seenAt) };
  }).sort((a, b) => (a.quota < b.quota ? -1 : 1));
}
