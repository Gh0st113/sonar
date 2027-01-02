// Plugin settings and /sonar commands. Nothing here is specific to a plan or a person: thresholds, language,
// segments and branches come from the config.

const ALIAS = { bandeau: 'banner', masquer: 'hide', afficher: 'show', tableau: 'dashboard', board: 'dashboard' };
/** Segments shown, in order. No "context": Claude Code already shows it (like the 5 h %), the option value is ignored. */
export const SEGMENTS = ['quotas', 'cache', 'repo', 'cost'];
/** `depot` and `cout`: former internal names, still accepted in the option. */
const ALIAS_SEGMENTS = { quota: 'quotas', limits: 'quotas', git: 'repo', depot: 'repo', cout: 'cost' };

/** Default configuration, used when an option is absent or invalid. */
export const DEFAULTS = {
  language: 'en',
  clock: '24h',
  pace: { warn: 5, alert: 15 },
  quota: { warn: 70, alert: 90 },
  segments: SEGMENTS,
  branches: ['main', 'master'],
  banner: false,
  // Background dashboard refresh: on unless `dashboardAuto` is false; minimum interval in ms (option: minutes, 1..1440).
  dashboardAuto: true,
  dashboardEveryMs: 180_000,
  // Quota reading log: null = disabled, otherwise the quotaLogPath option as is (empty = default path).
  log: null,
  // Custom quota log path, kept even when quotaLog is off so the dashboard still reads an existing log.
  logPath: '',
};

const toList = (v) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(',') : [])
  .map((x) => x.trim().toLowerCase()).filter(Boolean);
/** Background refresh interval: the `dashboardEveryMin` option in whole minutes (1..1440), returned in ms. */
const everyMs = (v) => (Number.isInteger(v) && v >= 1 && v <= 1440 ? v * 60_000 : DEFAULTS.dashboardEveryMs);
/**
 * Default field by field, then the pair must stay consistent (0 ≤ warn ≤ alert ≤ max), else full default.
 * @param {number | undefined} a warn value
 * @param {number | undefined} b alert value
 * @param {{ warn: number, alert: number }} fallback default pair
 * @param {number} [max] maximum allowed value
 * @returns {{ warn: number, alert: number }} the validated pair
 */
const pair = (a, b, fallback, max = 100) => {
  const x = Number.isFinite(a) ? a : fallback.warn;
  const y = Number.isFinite(b) ? b : fallback.alert;
  return x >= 0 && y <= max && x <= y ? { warn: x, alert: y } : fallback;
};

/**
 * POSIX locale (LC_ALL, LC_MESSAGES, then LANG; e.g. "fr_FR.UTF-8") → "fr-FR"; '' if none, or C / POSIX (no language).
 * On Linux the engine's Intl answers en-US whatever LANG is: see hostLanguage.
 * @param {string | undefined} lcAll LC_ALL value
 * @param {string | undefined} lcMessages LC_MESSAGES value
 * @param {string | undefined} lang LANG value
 * @returns {string} the locale ("fr-FR" style), '' if none
 */
export function systemLocale(lcAll, lcMessages, lang) {
  const v = [lcAll, lcMessages, lang].map((x) => String(x ?? '').trim()).find(Boolean) ?? '';
  const m = /^([a-z]{2,3})(?:_([a-z]{2}|\d{3}))?(?:[.@]|$)/i.exec(v);
  if (!m) return '';
  return m[2] ? `${m[1].toLowerCase()}-${m[2].toUpperCase()}` : m[1].toLowerCase();
}

/**
 * The language kept: Intl's, unless it answers nothing or only en-US (its default, Linux's), then the system's if set.
 * A French Windows keeps fr-FR even if a terminal inherited LANG.
 * @param {string} intl locale answered by Intl
 * @param {string} system locale of the system
 * @returns {string} the language to keep
 */
export const hostLanguage = (intl, system) => (system && (!intl || /^en-us$/i.test(intl)) ? system : intl ?? '');

/**
 * Plugin options (userConfig) → full config; an invalid value falls back to its default.
 * `hostLocale`: the environment's language (e.g. "fr-FR"), used when language = auto.
 * @param {object} [options] user plugin options (userConfig)
 * @param {string} [hostLocale] environment's language, used when language = auto
 * @returns {{ language: string, clock: string, pace: { warn: number, alert: number }, quota: { warn: number, alert: number }, segments: string[], branches: string[], banner: boolean, dashboardAuto: boolean, dashboardEveryMs: number, log: string | null, logPath: string }} full config
 */
export function readConfig(options = {}, hostLocale = '') {
  const o = options ?? {};
  const auto = String(hostLocale).toLowerCase().startsWith('fr') ? 'fr' : 'en';
  const language = ['fr', 'en'].includes(o.language) ? o.language : auto;
  // 12 h clock only where that is the usage (US English); 24 h everywhere else.
  const clock = ['24h', '12h'].includes(o.clock) ? o.clock : language === 'en' && /^en-us/i.test(String(hostLocale)) ? '12h' : '24h';
  const segs = toList(o.segments).map((x) => ALIAS_SEGMENTS[x] ?? x).filter((x) => SEGMENTS.includes(x));
  const branches = o.protectedBranches === undefined ? DEFAULTS.branches : toList(o.protectedBranches);
  return {
    language,
    clock,
    pace: pair(o.paceWarn, o.paceAlert, DEFAULTS.pace),
    quota: pair(o.quotaWarn, o.quotaAlert, DEFAULTS.quota),
    segments: o.segments === undefined || segs.length === 0 ? SEGMENTS : segs,
    branches,
    // Option `banner`. The old `placement` is no longer read.
    banner: o.banner === true,
    // Background dashboard refresh: `dashboardAuto: false` disables it, `dashboardEveryMin` sets the minimum gap.
    dashboardAuto: o.dashboardAuto !== false,
    dashboardEveryMs: everyMs(o.dashboardEveryMin),
    log: o.quotaLog === true ? String(o.quotaLogPath ?? '') : null,
    logPath: String(o.quotaLogPath ?? '').trim(),
  };
}

/**
 * Arguments of `/sonar` (French or English): "bandeau [on|off]", "ttl [5m|1h|auto]", masquer/afficher, dashboard/tableau, or nothing (help).
 * @param {string | undefined} args raw command arguments
 * @returns {{ help?: boolean, banner?: boolean, showTtl?: boolean, ttl?: string, hidden?: boolean, dashboard?: boolean, error?: string }} parsed command
 */
export function parseCommand(args) {
  const words = String(args ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).map((m) => ALIAS[m] ?? m);
  if (words.length === 0) return { help: true };
  if (words[0] === 'banner' && (words.length === 1 || (words.length === 2 && ['on', 'off'].includes(words[1])))) return { banner: words[1] !== 'off' };
  if (words[0] === 'ttl' && words.length === 1) return { showTtl: true };
  if (words[0] === 'ttl' && words.length === 2 && ['5m', '1h', 'auto'].includes(words[1])) return { ttl: words[1] };
  if (words.length === 1 && (words[0] === 'hide' || words[0] === 'show')) return { hidden: words[0] === 'hide' };
  if (words.length === 1 && words[0] === 'dashboard') return { dashboard: true };
  return { error: String(args ?? '').trim() };
}
