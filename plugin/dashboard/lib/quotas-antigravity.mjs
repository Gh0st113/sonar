// Antigravity weekly quotas (#130): latest official % for each quota and its counter start, from sonar plugin
// readings. No cost estimate: the price of one point varies too much across Gemini models, and a shared quota also
// rises without answers on this PC. Pure: no disk access, `now` is passed in.
import { HOUR_MS, WEEK_MS, iso } from './time.mjs';

// Drop that counts as an early reset (Google may reset the counter to zero without changing the scheduled reset date).
// Spurious agy usage fluctuations stay under 1 point. A reset below 5% goes unnoticed: the bar stays accurate, only the
// pace becomes overly optimistic.
const DROP = 5;
// Pace can restart from the reading that sees the drop: counter found at 0 (nothing used before), or near 0 shortly
// after the previous reading.
const NEAR_ZERO = 5;

// Same window: the reset timestamp varies slightly between readings. Reading without a reset date: while the window
// lasts. Window without a reset date: the first known date opens one, whose start is then known.
function sameWindow(win, { t, resetAt }) {
  if (win.resetAt === null) return resetAt === null;
  return resetAt === null ? t < win.resetAt : Math.abs(resetAt - win.resetAt) < HOUR_MS;
}

const windowOpen = resetAt => (resetAt === null ? null : resetAt - WEEK_MS);

// Active window at the latest reading. start: null if the time of an early reset is unknown.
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

// readings: output of readQuotas(). One row per quota ever recorded; an already-ended window keeps its past date, and
// the page detects that at the time it is viewed.
export function weeklyQuotas(readings, now) {
  // Future-dated reading (skewed clock): it would hide all subsequent ones
  const known = readings.filter(r => r.t <= now).sort((a, b) => a.t - b.t);
  const toISO = t => (t === null ? null : iso(t));
  return [...Map.groupBy(known, r => r.quota)].map(([quota, own]) => {
    const { pct, resetAt, seenAt, start } = track(own);
    return { quota, pct, remise: toISO(resetAt), debut: toISO(start), vuLe: iso(seenAt) };
  }).sort((a, b) => (a.quota < b.quota ? -1 : 1));
}
