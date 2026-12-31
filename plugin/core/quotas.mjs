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

/** Thresholds to tell a real early window reset from minor fluctuations or out-of-order readings. */
const EARLY_RESET_MIN_BEFORE = 20;
const EARLY_RESET_MAX_AFTER = 5;
const sameWindow = (a, b) => isNumber(a) && isNumber(b) && Math.abs(a - b) <= H;

/**
 * Merges a new reading with the previous kept reading to detect and persist early window resets
 * (usage dropping from at least 20 % to 5 % or less while `resets_at` stays within the same window).
 * Pure: never mutates `r` or `before`, and never copies `before.compte`.
 * @param {object | undefined} r new reading (`takeReading` shape, optionally carrying `source`, `pool`, `earlyResets`)
 * @param {object | undefined} [before] previous kept reading, if any
 * @param {string | undefined} [account] current account
 * @returns {object | undefined} merged reading with `compte` (when given) and `earlyResets` (when active)
 */
export function mergeReading(r, before, account) {
  if (!r || typeof r !== 'object') return r;
  const currTs = Date.parse(String(r.ts ?? ''));
  if (!isNumber(currTs)) return r;

  const out = { ts: r.ts };
  if (r.source !== undefined) out.source = r.source;
  if (r.pool !== undefined) out.pool = r.pool;
  if (account) out.compte = account;
  for (const kind of LOG_WINDOWS) {
    if (Object.hasOwn(r, kind) && r[kind] !== undefined) out[kind] = r[kind];
  }

  const selfMap = r.earlyResets && typeof r.earlyResets === 'object' ? r.earlyResets : undefined;
  const beforeTs = Date.parse(String(before?.ts ?? ''));
  const prevOk = Boolean(
    before && typeof before === 'object'
    && isNumber(beforeTs) && beforeTs <= currTs
    && !(account && before.compte && account !== before.compte)
    && !(!account && before.compte),
  );
  const prevMap = prevOk && before.earlyResets && typeof before.earlyResets === 'object' ? before.earlyResets : undefined;
  const earlyResets = {};

  for (const kind of LOG_WINDOWS) {
    const cur = Object.hasOwn(r, kind) ? r[kind] : undefined;
    const curEnd = Date.parse(String(cur?.resets_at ?? ''));
    const hasCur = Boolean(cur && isNumber(cur.pct) && isNumber(curEnd) && curEnd > currTs);
    const selfEntry = selfMap && Object.hasOwn(selfMap, kind) ? selfMap[kind] : undefined;
    const selfEnd = Date.parse(String(selfEntry?.resets_at ?? ''));
    const prevEntry = prevMap && Object.hasOwn(prevMap, kind) ? prevMap[kind] : undefined;
    const prevEnd = Date.parse(String(prevEntry?.resets_at ?? ''));
    const prevCur = prevOk && Object.hasOwn(before, kind) ? before[kind] : undefined;
    const prevCurEnd = Date.parse(String(prevCur?.resets_at ?? ''));

    if (!hasCur) {
      // Partial reading or counter without `resets_at` (e.g. omitted on an unused Antigravity 5 h window):
      // keep any still-open entry; an expired window (`curEnd <= currTs`) is purged.
      if (!cur || !isNumber(curEnd)) {
        const selfOpen = Boolean(selfEntry && isNumber(selfEnd) && selfEnd > currTs);
        const prevOpen = Boolean(prevEntry && isNumber(prevEnd) && prevEnd > currTs);
        const prevFallback = prevOpen ? prevEntry
          : (prevCur && isNumber(prevCur.pct) && prevCur.pct >= EARLY_RESET_MIN_BEFORE
            && isNumber(prevCurEnd) && prevCurEnd > currTs
            ? { resets_at: prevCur.resets_at, high: true } : undefined);
        const prevFallbackEnd = prevOpen ? prevEnd : (prevFallback ? prevCurEnd : NaN);
        if (selfOpen || prevFallback) {
          const base = selfOpen ? selfEntry : prevFallback;
          const samePrev = selfOpen && Boolean(prevFallback) && sameWindow(selfEnd, prevFallbackEnd);
          const high = Boolean(base.high || (samePrev && prevFallback.high));
          const sinces = [
            ...(isNumber(base.since) && base.since <= currTs ? [base.since] : []),
            ...(samePrev && isNumber(prevFallback.since) && prevFallback.since <= currTs ? [prevFallback.since] : []),
          ];
          const since = sinces.length > 0 ? Math.max(...sinces) : undefined;
          if (high || isNumber(since)) {
            earlyResets[kind] = {
              resets_at: base.resets_at,
              ...(high ? { high: true } : {}),
              ...(isNumber(since) ? { since } : {}),
            };
          }
        }
      }
      continue;
    }

    const prevAfterSelfSince = !isNumber(selfEntry?.since) || !sameWindow(selfEnd, curEnd) || beforeTs > selfEntry.since;
    const wasHigh = (prevAfterSelfSince && (
      (isNumber(prevCur?.pct) && sameWindow(prevCurEnd, curEnd) && prevCur.pct >= EARLY_RESET_MIN_BEFORE)
      || Boolean(prevEntry?.high && sameWindow(prevEnd, curEnd))
    )) || Boolean(selfEntry?.high && sameWindow(selfEnd, curEnd) && !isNumber(selfEntry?.since));
    const sinces = [
      ...(isNumber(selfEntry?.since) && sameWindow(selfEnd, curEnd) && selfEntry.since <= currTs ? [selfEntry.since] : []),
      ...(isNumber(prevEntry?.since) && sameWindow(prevEnd, curEnd) && prevEntry.since <= currTs ? [prevEntry.since] : []),
    ];
    const keptSince = sinces.length > 0 ? Math.max(...sinces) : undefined;
    const since = wasHigh && cur.pct <= EARLY_RESET_MAX_AFTER ? currTs : keptSince;
    const high = cur.pct >= EARLY_RESET_MIN_BEFORE;
    if (high || isNumber(since)) {
      earlyResets[kind] = {
        resets_at: cur.resets_at,
        ...(high ? { high: true } : {}),
        ...(isNumber(since) ? { since } : {}),
      };
    }
  }

  if (Object.keys(earlyResets).length > 0) out.earlyResets = earlyResets;
  return out;
}

/**
 * Valid early-reset timestamp (`since`, in ms) carried by a kept reading for a given window, or undefined.
 * Checks reading timestamp, account isolation, matching open window and bounds within the nominal window.
 * @param {object | undefined} r kept reading
 * @param {string} kind window kind ('five_hour', 'seven_day', …)
 * @param {string | undefined} resetsAt window reset ISO timestamp
 * @param {number} now current time, in ms
 * @param {string | undefined} [account] current account
 * @returns {number | undefined} the early-reset timestamp in ms, undefined when absent or invalid
 */
export function earlyResetOf(r, kind, resetsAt, now, account) {
  if (!r || typeof r !== 'object') return undefined;
  const ts = Date.parse(String(r.ts ?? ''));
  if (!isNumber(ts) || ts > now) return undefined;
  if (account && r.compte && account !== r.compte) return undefined;
  const end = Date.parse(String(resetsAt ?? ''));
  if (!isNumber(end) || end <= now) return undefined;
  const map = r.earlyResets;
  const w = map && typeof map === 'object' && Object.hasOwn(map, kind) ? map[kind] : undefined;
  const entryEnd = Date.parse(String(w?.resets_at ?? ''));
  if (!isNumber(entryEnd) || entryEnd <= now || !sameWindow(entryEnd, end)) return undefined;
  const duration = Object.hasOwn(WINDOW_MS, kind) ? WINDOW_MS[kind] : undefined;
  if (!isNumber(w?.since) || w.since > ts || w.since > now || w.since >= end || (duration && w.since <= end - duration)) return undefined;
  return w.since;
}

/**
 * Pace of a quota: compares usage to the elapsed share of the window (starting from `q.since` after an early reset).
 * undefined: unreadable quota. `wasReset`: the reset has passed, the new figure comes with the next response.
 * `part`: elapsed share of the window (0 to 1); `ahead`: usage points beyond the regular pace (grace included).
 * @param {object | undefined} q quota ({ kind, percentUsed, resetsAt, since? })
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
    const span = isNumber(q.since) && q.since > reset - duration && q.since < reset && q.since <= now ? reset - q.since : duration;
    const f = Math.min(1, Math.max(0, 1 - (reset - now) / span));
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
 * last live reading (`takeReading` shape, plus `compte` when the app gives it and `earlyResets` when detected) and
 * returns it as a minimum: within a window, the % only rises until its reset. Only windows not yet reset; nothing if
 * the reading comes from another account, is dated in the future (clock set back) or is unreadable. No age limit:
 * the age is displayed.
 * @param {object | undefined} r kept reading (`takeReading` shape, plus `compte` and optional `earlyResets`)
 * @param {number} now current time, in ms
 * @param {string | undefined} account current account
 * @returns {Array<object>} the still-valid windows as quotas ({ kind, percentUsed, resetsAt, keptAt, since? })
 */
export function keptQuotas(r, now, account) {
  if (!r || typeof r !== 'object') return [];
  const ts = Date.parse(String(r.ts ?? ''));
  if (!isNumber(ts) || ts > now) return [];
  if (account && r.compte && account !== r.compte) return [];
  return LOG_WINDOWS.flatMap((kind) => {
    const f = r[kind];
    const end = Date.parse(String(f?.resets_at ?? ''));
    if (!(f && isNumber(f.pct) && isNumber(end) && end > now)) return [];
    const since = earlyResetOf(r, kind, f.resets_at, now, account);
    return [{ kind, percentUsed: f.pct, resetsAt: f.resets_at, keptAt: ts, ...(since !== undefined ? { since } : {}) }];
  });
}

/**
 * Warm but silent session (issue #35): its live quotas date from its last response (`at`), while another session may
 * have kept a newer reading of the same account. Window by window, that reading replaces the live value if strictly
 * newer and its window still runs (same checks as keptQuotas). It is exact at its time: no "≥", only the read time
 * (`readAt`), which gives the age. Other quotas stay live.
 * Without `at` (quotas taken at startup, dated from the session's last response, time unknown): any valid reading
 * wins, the live value has no age. Never a reading from an older window (reset before the live one's). A lower
 * reading within the same window still wins when it carries an early reset detected since the live measure.
 * @param {Array<object>} live live quotas (never mutated)
 * @param {number | undefined} at time of the live quotas, in ms, undefined if unknown
 * @param {object | undefined} r kept reading
 * @param {number} now current time, in ms
 * @param {string | undefined} account current account
 * @returns {Array<object>} the live quotas, window by window replaced by a strictly newer kept reading
 */
export function freshQuotas(live, at, r, now, account) {
  const date = isNumber(at);
  const dated = live.map((q) => {
    const copy = date ? { ...q, readAt: at } : { ...q };
    if (date) {
      const rSince = earlyResetOf(r, q.kind, q.resetsAt, now, account);
      if (isNumber(rSince) && rSince <= at) {
        copy.since = isNumber(copy.since) ? Math.max(copy.since, rSince) : rSince;
      }
    }
    return copy;
  });
  const ts = Date.parse(String(r?.ts ?? ''));
  if (date && !(ts > at)) return dated;
  const newer = new Map(keptQuotas(r, now, account).map(({ keptAt, ...q }) => [q.kind, { ...q, readAt: keptAt }]));
  return dated.map((q) => {
    const n = newer.get(q.kind);
    const liveEnd = Date.parse(String(q.resetsAt ?? ''));
    // Two windows of the same kind are at least 5 h apart: a 1 h margin absorbs a reading gap.
    if (!n || Date.parse(n.resetsAt) < liveEnd - H) return q;
    // Same window: the % only rises unless an early reset occurred since the live measure; otherwise a lower reading
    // is not fresher (live without time, earlier reading). Live reset unknown: the (newer) reading wins.
    const same = isNumber(liveEnd) && !(Date.parse(n.resetsAt) > liveEnd + H);
    const resetSinceLive = isNumber(n.since) && (!date || n.since > at);
    if (same && n.percentUsed < q.percentUsed && !resetSinceLive) {
      return date && isNumber(n.since) && n.since <= at && !isNumber(q.since) ? { ...q, since: n.since } : q;
    }
    return same && isNumber(q.since) && (!isNumber(n.since) || q.since > n.since) ? { ...n, since: q.since } : n;
  });
}
