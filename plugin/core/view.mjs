// What is displayed: the footer, banner and panel items, and their text fallback.
import { TTL, cacheState } from './cache.mjs';
import { DEFAULTS } from './config.mjs';
import { H, deadline, whole, isNumber, clockTime, formatCost, percentText, pct } from './format.mjs';
import { shortBranch } from './git.mjs';
import { sortedQuotas, pace } from './quotas.mjs';
import { textsFor } from './texts.mjs';

/** Footer keys. The footer is always there; the banner (above the input) is added on demand and takes quotas and cache, the footer keeps cost and branch. */
export const FOOTER_KEYS = ['repo', 'cost'];

/**
 * Zero cost: unknown rather than free (session from before cost recording, reloaded at 0 by the engine;
 * new session before its first response): nothing is displayed.
 * @param {*} x cost value
 * @returns {boolean} true if the cost is known
 */
const isCostKnown = (x) => isNumber(x) && x > 0;

const isProtected = (repo, cfg) => Boolean(repo?.branch && cfg.branches.includes(repo.branch.toLowerCase()));
const quotaValue = (r, t, cfg) => (r.wasReset ? t.wasReset : r.exhausted ? t.exhausted : percentText(r.used, cfg));

/** Separator between footer items. */
export const SEP_FOOTER = ' · ';
const ICONS = { warm: '🔥', cold: '❄️', uncertain: '❔' };
/**
 * Footer: short, in this order, separated by " · ":
 *   1. the cache icon stuck to the session cost: 🔥 warm, ❄️ cold (orange), ❔ uncertain (orange), then the
 *      amount (`🔥 2,40 $`); no icon if the cache state is unknown, no amount if the cost is;
 *      banner active (`withoutCache`): the cache is in the banner, the footer has only the amount;
 *   2. the branch, shortened (shortBranch): `⎇ master`; orange on a protected branch; nothing outside a repo,
 *      nor on the desktop (`withoutRepo`): the app already shows the branch there.
 * The limits (5 h, week) are never there: banner, panel and /sonar.
 * Each { key, label, value, level }; the label may be empty.
 * @param {object} d display data ({ cache, ttlMs, model, cost, repo, quotas })
 * @param {number} now current time, in ms
 * @param {object} [cfg] config (language, segments, branches)
 * @param {object} [opts] display options
 * @param {boolean} [opts.withoutCache] the cache is in the banner, not the footer
 * @param {boolean} [opts.withoutRepo] the app already shows the branch
 * @returns {Array<{ key: string, label: string, value: string, level: string }>} the footer items
 */
export function footerItems(d, now, cfg = DEFAULTS, { withoutCache = false, withoutRepo = false } = {}) {
  const t = textsFor(cfg.language);
  const isShown = (k) => cfg.segments.includes(k);
  const e = [];
  const c = isShown('cache') && !withoutCache ? cacheState(d.cache, d.ttlMs, now, d.model) : undefined;
  const icon = ICONS[c?.state];
  const cost = isShown('cost') && isCostKnown(d.cost) ? formatCost(d.cost, cfg) : undefined;
  if (icon) {
    e.push({ key: 'cache', label: '', value: [icon, cost].filter(Boolean).join(' '), level: c.state === 'cold' || c.state === 'uncertain' ? 'warn' : 'ok' });
  } else if (cost) {
    e.push({ key: 'cost', label: '', value: cost, level: 'ok' });
  }
  if (isShown('repo') && !withoutRepo && d.repo?.name) {
    const b = d.repo.detached ? t.detachedShort : shortBranch(d.repo.branch);
    if (b) e.push({ key: 'repo', label: '⎇', value: b, level: isProtected(d.repo, cfg) ? 'warn' : 'ok' });
  }
  return e;
}

/**
 * Banner and panel: all the detail, each { key, label, value, detail, level, part?, elapsed? }.
 * `part` (0 to 1) fills the gauge; `elapsed` marks the elapsed share of the window (the regular pace). Without `part`, no gauge.
 * @param {object} d display data ({ cache, ttlMs, model, cost, repo, quotas })
 * @param {number} now current time, in ms
 * @param {object} [cfg] config (language, segments, branches, thresholds)
 * @returns {Array<object>} the gauge items
 */
export function gauges(d, now, cfg = DEFAULTS) {
  const t = textsFor(cfg.language);
  const isShown = (k) => cfg.segments.includes(k);
  const j = [];
  if (isShown('quotas')) {
    for (const q of sortedQuotas(d.quotas)) {
      const r = pace(q, now, cfg);
      if (!r) continue;
      // Kept reading (keptQuotas): a minimum, "≥ 87 %", rounded down (87.6 → ≥ 87); "exhausted" stays a word. No %/d,
      // no left, no time line (its green margin would be wrong); the level stays: at least X % or N points ahead are
      // true alerts. Age from 1 h, rounded down (hours, then days): the kept reading's, or an exact read (`readAt`, issue #35).
      const kept = isNumber(q.keptAt);
      const readAt = kept ? q.keptAt : q.readAt;
      const roundDown = (x) => (x < 10 ? Math.floor(x * 10) / 10 : Math.floor(x));
      const value = !kept ? quotaValue(r, t, cfg) : r.exhausted ? t.exhausted : `≥ ${percentText(roundDown(r.used), cfg)}`;
      const detail = [];
      // Window already reset: its age says nothing.
      if (isNumber(readAt) && !r.wasReset && now - readAt >= H) {
        const h = Math.floor((now - readAt) / H);
        detail.push(h < 24 ? t.ago(h, false) : t.ago(Math.floor(h / 24), true));
      }
      if (!kept && r.perDay !== undefined) detail.push(t.perDay(pct(r.perDay, cfg)));
      if (!kept && r.left !== undefined) detail.push(t.left(pct(r.left, cfg)));
      if (r.reset !== undefined) detail.push(t.resets(deadline(r.reset, now, cfg)));
      j.push({
        key: r.kind, label: Object.hasOwn(t.names, r.kind) ? t.names[r.kind] : r.kind, value, detail: detail.join(', '),
        level: r.level, part: r.wasReset ? 0 : Math.min(1, r.used / 100), ...(kept ? { kept: true } : { elapsed: r.part }),
      });
    }
  }
  const c = isShown('cache') ? cacheState(d.cache, d.ttlMs, now, d.model) : undefined;
  if (c?.state === 'warm') {
    // The cache gauge empties as its expiration approaches.
    const lifetime = isNumber(d.ttlMs) ? d.ttlMs : TTL['5m'];
    const detail = [c.hitRate !== undefined ? t.reused(percentText(whole(100 * c.hitRate), cfg)) : '', t.until(clockTime(c.expiresAt, cfg), c.atLeast)];
    j.push({ key: 'cache', label: t.cache, value: t.warm, detail: detail.filter(Boolean).join(', '), level: 'ok', part: Math.min(1, Math.max(0, (c.expiresAt - now) / lifetime)) });
  } else if (c?.state === 'uncertain') {
    j.push({ key: 'cache', label: t.cache, value: t.uncertain, detail: '', level: 'ok' });
  } else if (c?.state === 'cold') {
    j.push({ key: 'cache', label: t.cache, value: c.otherModel ? t.otherModel : t.cold, detail: '', level: 'warn', part: 0 });
  }
  if (isShown('repo') && d.repo?.name) {
    const b = d.repo.detached ? t.detached : d.repo.branch;
    const detail = [b ? d.repo.name : '', d.repo.changed ? t.changed(d.repo.changed) : ''];
    j.push({ key: 'repo', label: t.branch, value: b ?? d.repo.name, detail: detail.filter(Boolean).join(', '), level: isProtected(d.repo, cfg) ? 'warn' : 'ok' });
  }
  if (isShown('cost') && isCostKnown(d.cost)) j.push({ key: 'cost', label: t.costLabel, value: formatCost(d.cost, cfg), detail: '', level: 'ok' });
  return j;
}

/** Three spaces between two items (banner in the terminal, text line); the footer has its own (SEP_FOOTER). */
export const SEP = '   ';
const text = (el) => `${el.label ? `${el.label} ` : ''}${el.value}${el.detail ? ` (${el.detail})` : ''}`;
/**
 * Text fallback (terminal, status line, /sonar answer): "Week 41% (20%/d, resets Fri 12:00)".
 * An empty label (the cache icon in the footer) leaves no space before.
 * @param {Array<{ label: string, value: string, detail?: string }>} els items to display
 * @param {string} [sep] separator between items
 * @returns {string} the items joined by sep
 */
export const toText = (els, sep = SEP) => els.map(text).join(sep);
