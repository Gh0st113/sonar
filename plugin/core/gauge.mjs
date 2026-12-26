// Gauges: the palette, a gauge's color and the length of its bars.

/** One color per gauge, for the bar and the value. Only copy in the code: the Antigravity panel page and the terminal colors derive from it. */
export const PALETTE = { time: '#5b8def', spare: '#3fa66b', ahead: '#e0913a', alert: '#e5484d', cache: '#d9480f' };
// Remaining share of the lifetime below which a warm cache turns blue ("soon cold").
const COOLING_SHARE = 0.2;

/**
 * A gauge's color; undefined outside a colored gauge (footer, branch, cold or uncertain cache, reset window).
 * @param {{ part?: number, level?: string, kept?: boolean, elapsed?: number, key?: string }} el gauge element
 * @returns {string | undefined} the color, undefined if the element has no colored gauge
 */
export function gaugeColor(el) {
  if (el.part === undefined) return undefined;
  const levelColor = el.level === 'alert' ? PALETTE.alert : el.level === 'warn' ? PALETTE.ahead : undefined;
  if (el.kept) return levelColor ?? PALETTE.time;
  // Pace on raw values; only the drawings are rounded.
  if (el.elapsed !== undefined) return levelColor ?? (el.part > el.elapsed ? PALETTE.ahead : PALETTE.spare);
  if (el.key === 'cache' && el.level === 'ok') return el.part <= COOLING_SHARE ? PALETTE.time : PALETTE.cache;
  return undefined;
}

/**
 * Gauge: one bar, one color (`gaugeColor`) for the text value and the bar's colored end. Quota (`elapsed` = elapsed
 * share of the window): blue up to where usage and time agree, then colored to the further of the two, track beyond.
 * Color: the level first (pace in quotas.mjs: absolute thresholds and lead, grace included), red on alert, orange on
 * warn, even when the bar end is margin; otherwise the pace, green when time leads, orange when usage does. Kept
 * reading (cold session, no time): usage alone, blue under the thresholds, whole gauge half-tinted. Warm cache: the
 * time left, blood orange, blue at the end (`COOLING_SHARE`); cold: track alone; uncertain: no gauge.
 * @param {{ part?: number, level?: string, kept?: boolean, elapsed?: number, key?: string }} el gauge element
 * @returns {Array<[number, string]>} [width %, color] of each bar, bottom to top, without the track: each app draws them in its Svg
 */
export function bars(el) {
  /**
   * A share (0 to 1) as a percentage of the width, clamped and rounded to the tenth.
   * @param {number} x share, 0 to 1
   * @returns {number} the width percentage
   */
  const widthPct = (x) => Math.round(1000 * Math.min(1, Math.max(0, x))) / 10;
  const c = gaugeColor(el);
  if (!c) return [];
  const usage = widthPct(el.part);
  if (el.elapsed === undefined || el.kept) return [[usage, c]].filter(([w]) => w > 0);
  const time = widthPct(el.elapsed);
  // The color to the end, blue on top up to the common part: the junction stays sharp despite the round corners.
  return [[Math.max(usage, time), c], [Math.min(usage, time), PALETTE.time]].filter(([w]) => w > 0);
}
