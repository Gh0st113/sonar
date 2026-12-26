// Quotas: pace of a window, and reading kept from one session to the next.
import { DEFAULTS } from './config.mjs';
import { H, isNumber } from './format.mjs';
import { LOG_WINDOWS } from './quota-log.mjs';

/**
 * Known windows: their duration allows computing the pace. Another quota (e.g. a gateway's `spend_limit`)
 * is still shown, with absolute thresholds only.
 */
const WINDOW_MS = { five_hour: 5 * H, seven_day: 7 * 24 * H };
const QUOTA_ORDER = ['five_hour', 'seven_day'];

/**
 * Quotas in display order (five_hour, seven_day, then the others), invalid entries dropped.
 * @param {Array<object> | undefined} quotas raw quotas
 * @returns {Array<object>} the sorted quotas
 */
export const sortedQuotas = (quotas) => [...(quotas ?? [])].filter((q) => q && typeof q.kind === 'string')
  .sort((a, b) => (QUOTA_ORDER.indexOf(a.kind) + 1 || 99) - (QUOTA_ORDER.indexOf(b.kind) + 1 || 99));

/**
 * At the start of a window, the slightest usage looks "ahead": a minimal share of the window is granted
 * outright (1 h of 5 h, 1 day of 7 d).
 */
const GRACE = { five_hour: 0.2, seven_day: 1 / 7 };

/**
 * Pace of a quota: compares usage to the elapsed share of the window.
 * undefined: unreadable quota. `wasReset`: the reset has passed, the new figure comes with the next response.
 * `part`: elapsed share of the window (0 to 1); `ahead`: usage points beyond the regular pace (grace included).
 * @param {object | undefined} q quota ({ kind, percentUsed, resetsAt })
 * @param {number} now current time, in ms
 * @param {object} [cfg] config (pace and quota thresholds)
 * @returns {object | undefined} the pace ({ kind, used, level, part?, expected?, ahead?, reset?, wasReset?, exhausted?, perDay?, left? }), undefined if unreadable
 */
export function pace(q, now, cfg = DEFAULTS) {
  if (!q || !isNumber(q.percentUsed)) return undefined;
  const duration = Object.hasOwn(WINDOW_MS, q.kind) ? WINDOW_MS[q.kind] : undefined;
  const used = Math.max(0, q.percentUsed);
  const reset = q.resetsAt ? Date.parse(q.resetsAt) : NaN;
  const o = { kind: q.kind, used };
  if (isNumber(reset) && reset <= now) return { ...o, wasReset: true, level: 'ok' };
  if (isNumber(reset)) o.reset = reset;
  if (duration && isNumber(reset)) {
    const f = Math.min(1, Math.max(0, 1 - (reset - now) / duration));
    o.part = f;
    o.expected = 100 * Math.max(f, GRACE[q.kind] ?? 0);
    const days = (reset - now) / (24 * H);
    // Under a day, a "per day" budget no longer makes sense: show what is left.
    if (duration > 24 * H && used < 100) {
      if (days >= 1) o.perDay = (100 - used) / days;
      else o.left = 100 - used;
    }
  }
  o.exhausted = used >= 100;
  if (o.expected !== undefined) o.ahead = used - o.expected;
  const ahead = o.ahead ?? 0;
  o.level = used >= cfg.quota.alert || ahead > cfg.pace.alert ? 'alert'
    : ahead > cfg.pace.warn || used >= cfg.quota.warn ? 'warn' : 'ok';
  return o;
}

/**
 * Windows of the last kept reading (plugin store, key "releve"; issue #33) that are still valid.
 * The engine gives quotas only after the session's 1st response: a new session would have none. The plugin keeps the
 * last live reading (`takeReading` shape, plus `compte` when the app gives it) and returns it as a minimum: within a
 * window, the % only rises until its reset. Only windows not yet reset; nothing if the reading comes from another
 * account, is dated in the future (clock set back) or is unreadable. No age limit: the age is displayed.
 * @param {object | undefined} r kept reading (`takeReading` shape, plus `compte`)
 * @param {number} now current time, in ms
 * @param {string | undefined} account current account
 * @returns {Array<object>} the still-valid windows as quotas ({ kind, percentUsed, resetsAt, keptAt })
 */
export function keptQuotas(r, now, account) {
  if (!r || typeof r !== 'object') return [];
  const ts = Date.parse(String(r.ts ?? ''));
  if (!isNumber(ts) || ts > now) return [];
  if (account && r.compte && account !== r.compte) return [];
  return LOG_WINDOWS.flatMap((kind) => {
    const f = r[kind];
    const end = Date.parse(String(f?.resets_at ?? ''));
    return f && isNumber(f.pct) && isNumber(end) && end > now ? [{ kind, percentUsed: f.pct, resetsAt: f.resets_at, keptAt: ts }] : [];
  });
}

/**
 * Warm but silent session (issue #35): its live quotas date from its last response (`at`), while another session may
 * have kept a newer reading of the same account. Window by window, that reading replaces the live value if strictly
 * newer and its window still runs (same checks as keptQuotas). It is exact at its time: no "≥", only the read time
 * (`readAt`), which gives the age. Other quotas stay live.
 * Without `at` (quotas taken at startup, dated from the session's last response, time unknown): any valid reading
 * wins, the live value has no age. Never a reading from an older window (reset before the live one's).
 * @param {Array<object>} live live quotas
 * @param {number | undefined} at time of the live quotas, in ms, undefined if unknown
 * @param {object | undefined} r kept reading
 * @param {number} now current time, in ms
 * @param {string | undefined} account current account
 * @returns {Array<object>} the live quotas, window by window replaced by a strictly newer kept reading
 */
export function freshQuotas(live, at, r, now, account) {
  const date = isNumber(at);
  const dated = date ? live.map((q) => ({ ...q, readAt: at })) : live;
  const ts = Date.parse(String(r?.ts ?? ''));
  if (date && !(ts > at)) return dated;
  const newer = new Map(keptQuotas(r, now, account).map(({ keptAt, ...q }) => [q.kind, { ...q, readAt: keptAt }]));
  return dated.map((q) => {
    const n = newer.get(q.kind);
    const liveEnd = Date.parse(String(q.resetsAt ?? ''));
    // Two windows of the same kind are at least 5 h apart: a 1 h margin absorbs a reading gap.
    if (!n || Date.parse(n.resetsAt) < liveEnd - H) return q;
    // Same window: the % only rises, a lower reading is not fresher (live without time, earlier reading).
    // Live reset unknown: nothing says it is the same window, the (newer) reading wins.
    const same = isNumber(liveEnd) && !(Date.parse(n.resetsAt) > liveEnd + H);
    return same && n.percentUsed < q.percentUsed ? q : n;
  });
}
