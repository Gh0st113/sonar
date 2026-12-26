// Times, percentages and amounts, in the config's language and clock.
import { DEFAULTS } from './config.mjs';
import { textsFor } from './texts.mjs';

/** One hour, in ms. */
export const H = 3_600_000;
/**
 * Finite-number test.
 * @param {*} x value to test
 * @returns {boolean} true if x is a finite number
 */
export const isNumber = (x) => typeof x === 'number' && Number.isFinite(x);

const z = (n) => String(n).padStart(2, '0');
/**
 * Time of day in the config's clock.
 * @param {number} ms timestamp, in ms
 * @param {object} [cfg] config (clock: '24h' or '12h')
 * @returns {string} e.g. "14:05", or "2:05 PM" in 12 h
 */
export const clockTime = (ms, cfg = DEFAULTS) => {
  const d = new Date(ms);
  if (cfg.clock === '12h') {
    const h = d.getHours();
    return `${h % 12 || 12}:${z(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
  }
  return `${z(d.getHours())}:${z(d.getMinutes())}`;
};
/**
 * Same day: the time only; otherwise the weekday (less than 7 days ahead).
 * @param {number} ms deadline timestamp, in ms
 * @param {number} now current time, in ms
 * @param {object} [cfg] config (language, clock)
 * @returns {string} the time, the weekday with the time, or the date past 6 days
 */
export const deadline = (ms, now, cfg = DEFAULTS) => {
  const a = new Date(ms);
  const b = new Date(now);
  const sameDay = a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay) return clockTime(ms, cfg);
  // Past 6 days (e.g. a gateway's monthly budget), the weekday would be ambiguous: the date.
  if (ms - now > 6 * 24 * H) return cfg.language === 'fr' ? `${z(a.getDate())}/${z(a.getMonth() + 1)}` : `${a.getMonth() + 1}/${a.getDate()}`;
  return `${textsFor(cfg.language).days[a.getDay()]} ${clockTime(ms, cfg)}`;
};

/**
 * Round to the nearest integer.
 * @param {number} x value
 * @returns {number} the rounded value
 */
export const whole = (x) => Math.round(x);
/**
 * Displayed percentage: integer, except under 10 where one decimal stays useful (0.5%).
 * @param {number} x percentage value
 * @param {object} [cfg] config (language, for the decimal separator)
 * @returns {string} the percentage as text
 */
export const pct = (x, cfg = DEFAULTS) =>
  (x < 10 && Math.round(x * 10) < 100 && !Number.isInteger(x) ? x.toFixed(1).replace('.', textsFor(cfg.language).decimal) : String(whole(x)));
/**
 * "34 %" in French (space), "34%" in English.
 * @param {number} x percentage value
 * @param {object} cfg config (language)
 * @returns {string} the percentage with its % sign
 */
export const percentText = (x, cfg) => (cfg.language === 'fr' ? `${pct(x, cfg)} %` : `${pct(x, cfg)}%`);
/**
 * Cost in the config's language and currency format.
 * @param {number} usd amount in USD
 * @param {object} [cfg] config (language)
 * @returns {string} the formatted cost
 */
export const formatCost = (usd, cfg = DEFAULTS) => textsFor(cfg.language).cost(usd.toFixed(2).replace('.', textsFor(cfg.language).decimal));
