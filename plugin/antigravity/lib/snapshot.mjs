// Live Antigravity snapshot and the structured/text shapes sent to the panel and model.
import os from 'node:os';
import path from 'node:path';
import { PALETTE, bars, gaugeColor } from '../../core/gauge.mjs';
import {
  activeConversation, findTranscriptBySessionId, loadSessions, readTranscriptFile, recentSessions,
} from './conversations.mjs';
import { getGitRepoInfo } from './git.mjs';
import { isSafeLogPath } from './settings.mjs';
import { estimateSessionCost } from './pricing.mjs';
import { persistQuotaReadings, readQuotaLogHistory } from './quota-log.mjs';
import {
  USAGE_FILE, detectHostLocale, getDataDir, loadState, loadUserConfig,
} from './store.mjs';
import { parseAgyTranscript } from './transcript.mjs';
import { fetchAgyUsage } from './usage.mjs';
import { buildSonarView, detectModelGroup, formatTokensCompact, formatUsageError, selectActiveGroup } from './view.mjs';

/** JSON schema fragment for a 0-100 percentage, null allowed. */
export const PERCENT = { type: ['number', 'null'], minimum: 0, maximum: 100 };

function serializeGauge(el) {
  return {
    key: el.key,
    label: el.label,
    value: el.value,
    detail: el.detail ?? '',
    level: el.level,
    kept: Boolean(el.kept),
    color: gaugeColor(el) ?? null,
    // [width in %, colour] of each bar over the track; null: no gauge to draw.
    bars: el.part === undefined ? null : bars(el),
  };
}

/**
 * Structured snapshot sent to the panel and the model, from a live snapshot and an optional command message.
 * @param {Object} snap live snapshot built by buildLiveSnapshot()
 * @param {string | undefined} message command result message, if any
 * @returns {Object} structured snapshot for the MCP App UI
 */
export function formatStructuredSnapshot(snap, message) {
  const { view } = snap;
  const oneOf = (list, v) => (list.includes(v) ? v : 'auto');
  // A threshold the panel could have saved, else (hand-edited file) the value really in use.
  const percent = (v, used) => (typeof v === 'number' && v >= PERCENT.minimum && v <= PERCENT.maximum ? v : used);
  return {
    now: snap.now,
    locale: snap.locale,
    lang: view.cfg.language,
    clock: view.cfg.clock,
    bannerOn: view.bannerOn,
    hidden: view.hidden,
    ttlKey: view.ttlKey ?? null,
    ttlForced: view.ttlForced,
    stateLine: view.stateLine,
    missLine: view.missLine ?? null,
    summaryText: view.summaryText,
    message: message ?? null,
    activeGroup: view.activeGroup ?? null,
    footer: view.footer.map((el) => ({
      key: el.key,
      label: el.label,
      value: el.value,
      level: el.level,
    })),
    gauges: view.allGauges.map(serializeGauge),
    secondaryGroups: view.secondaryGroups.map((g) => ({
      id: g.id,
      name: g.name,
      description: g.description ?? '',
      gauges: g.gauges.map(serializeGauge),
    })),
    session: {
      conversationId: snap.session.conversationId ?? null,
      repoName: snap.session.repoName ?? null,
      updatedAt: snap.session.updatedAt ?? null,
      model: snap.session.model ?? null,
      totals: snap.session.totals ?? null,
      costUsd: snap.session.costUsd ?? null,
      costEstimated: snap.session.costEstimated,
      costPartial: snap.session.costPartial,
    },
    usage: snap.usage,
    quotaLog: snap.quotaLog,
    sessions: snap.sessions,
    config: {
      language: oneOf(['en', 'fr'], snap.config.language),
      clock: oneOf(['24h', '12h'], snap.config.clock),
      banner: typeof snap.config.banner === 'boolean' ? snap.config.banner : false,
      hidden: Boolean(snap.config.hidden),
      ttlForced: oneOf(['5m', '1h'], snap.config.ttlForced),
      // As config.mjs resolved them (French names and aliases included), under the ids the panel's checkboxes use.
      segments: view.cfg.segments.join(','),
      // Cards of the panel alone, shown unless turned off: measurements and the log keep covering every pool.
      otherPools: snap.config.otherPools !== false,
      quotaHistory: snap.config.quotaHistory !== false,
      paceWarn: percent(snap.config.paceWarn, view.cfg.pace.warn),
      paceAlert: percent(snap.config.paceAlert, view.cfg.pace.alert),
      quotaWarn: percent(snap.config.quotaWarn, view.cfg.quota.warn),
      quotaAlert: percent(snap.config.quotaAlert, view.cfg.quota.alert),
      protectedBranches: view.cfg.branches.join(','),
      quotaLog: Boolean(snap.config.quotaLog),
      quotaLogPath: snap.config.quotaLogPath ?? '',
    },
    palette: PALETTE,
  };
}

/**
 * Plain-text summary of a snapshot for the model: command message, token totals, cache state and quota log lines.
 * @param {Object} snap live snapshot built by buildLiveSnapshot()
 * @param {string | undefined} commandMsg command result message pushed first, if any
 * @returns {string} the summary lines joined by newlines
 */
export function buildTextSummary(snap, commandMsg) {
  const { view, session, quotaLog } = snap;
  const lines = [];
  if (commandMsg) lines.push(commandMsg);
  lines.push(view.summaryText);
  if (session.totals && session.totals.turns > 0) {
    const t = session.totals;
    const hitPct = t.cacheHitPct;
    const min = t.partial ? '≥ ' : '';
    const n = (x) => min + formatTokensCompact(x);
    const tokLine = view.cfg.language === 'fr'
      ? `jetons : ${n(t.inputTokens)} neufs · ${n(t.cacheReadTokens)} cache (${hitPct} %) · ${n(t.outputTokens)} sortie (${min}${t.turns} tours)`
      : `tokens: ${n(t.inputTokens)} new · ${n(t.cacheReadTokens)} cached (${hitPct}%) · ${n(t.outputTokens)} out (${min}${t.turns} turns)`;
    lines.push(tokLine);
  }
  if (view.missLine) lines.push(view.missLine);
  lines.push(view.stateLine);
  if (quotaLog.enabled) lines.push(view.txt.log(quotaLog.path));
  return lines.filter(Boolean).join('\n');
}

/**
 * The recorded workspace equal to `cwd`, else undefined. The model may name a folder, but `git status` runs the filter
 * programs set in a repository's own config: only folders the user opened in Antigravity (seen by the hooks) are used.
 * @param {string | undefined} cwd working folder to match
 * @param {Array} sessions recorded sessions to search
 * @returns {string | undefined} the matching recorded workspace folder
 */
function knownWorkspace(cwd, sessions) {
  if (!cwd) return undefined;
  const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  const wanted = norm(cwd);
  return sessions.flatMap((s) => [s.cwd, ...(Array.isArray(s.workspacePaths) ? s.workspacePaths : [])])
    .find((p) => typeof p === 'string' && p && norm(p) === wanted);
}

/**
 * Builds a full snapshot for the MCP App UI and /sonar command.
 * @param {Object} [options] snapshot options
 * @param {string} [options.conversationId] conversation to show, else the active one
 * @param {string} [options.cwd] working folder, for git status
 * @param {boolean} [options.panel] true when built for the panel
 * @param {boolean} [options.forceRefresh] measure the quotas again now
 * @param {boolean} [options.skipUsageFetch] reuse the cached measurement instead of running `agy usage`
 * @param {string} [options.dataDir] Sonar data folder
 * @param {string} [options.homeDir] user home folder, for transcript lookup
 * @param {number} [options.now] current time, in ms
 * @returns {Promise<Object>} the live snapshot
 */
export async function buildLiveSnapshot({
  conversationId,
  cwd,
  panel = false,
  forceRefresh = false,
  skipUsageFetch = false,
  dataDir = getDataDir(),
  homeDir = os.homedir(),
  now = Date.now(),
} = {}) {
  const rawConfig = loadUserConfig(dataDir);
  const locale = detectHostLocale();
  const sessions = loadSessions(dataDir);

  // Pick the requested conversation, else the active one, else the last one from the hooks.
  // A requested conversation the hooks never recorded is looked up by id below, never swapped for another one.
  const recorded = (id) => sessions.find((s) => s.conversationId === id);
  const active = conversationId ? undefined
    : activeConversation(homeDir, panel, (c) => knownWorkspace(cwd, [recorded(c.conversationId) ?? {}]));
  const id = conversationId || active?.conversationId;
  const session = { ...(id ? recorded(id) : sessions[0]), ...active };

  const resolvedTranscript = session.transcriptPath || findTranscriptBySessionId(conversationId, homeDir);
  // A folder that is not a known workspace shows no branch at all, unless the conversation is named: the latest session's
  // folder could be another repository.
  const resolvedCwd = knownWorkspace(cwd, sessions) || (cwd && !conversationId ? undefined : session?.cwd || session?.workspacePaths?.[0]);

  const [measured, repo] = await Promise.all([
    skipUsageFetch
      ? Promise.resolve(loadState(dataDir, USAGE_FILE).usage)
      : fetchAgyUsage({ force: forceRefresh, dataDir, now }),
    getGitRepoInfo(resolvedCwd, { dataDir, now }),
  ]);

  // Without a single measurement (`agy usage` fails), what the CLI status line last showed.
  const usage = measured?.groups?.length ? measured : { ...measured, ...loadState(dataDir, USAGE_FILE).cliUsage };

  const txFile = readTranscriptFile(resolvedTranscript);
  const tx = txFile ? parseAgyTranscript(txFile.text, txFile.truncated) : undefined;
  const model = tx?.model || session?.modelName;

  const groups = usage?.groups ?? [];
  const pool = selectActiveGroup(groups, model)?.id ?? detectModelGroup(model);
  // Also from the cache: it may hold a measurement that missed the lock. One already recorded changes nothing.
  if (measured?.fetchedAt) persistQuotaReadings(measured.groups, measured.fetchedAt, rawConfig, dataDir, homeDir);

  const state = loadState(dataDir);
  const costEst = tx ? estimateSessionCost(tx.totalsByModel, rawConfig.modelPricing, tx.totals.partial) : undefined;
  const cliCost = state.lastCliCost?.sessionId && state.lastCliCost.sessionId === (session?.conversationId || conversationId)
    ? state.lastCliCost.usd : undefined;
  const costUsd = cliCost ?? costEst?.usd;
  const costEstimated = cliCost === undefined && costEst !== undefined;
  const costPartial = costEstimated && costEst.partial;

  const view = buildSonarView({
    groups,
    quotasFetchedAt: usage?.fetchedAt,
    cachedReadings: state.cachedReadings,
    cache: tx?.lastResponse,
    inferredTtl: tx?.inferredTtl,
    reusedAfterMs: tx?.reusedAfterMs,
    lastMiss: tx?.lastMiss,
    ttlForced: rawConfig.ttlForced === '5m' || rawConfig.ttlForced === '1h' ? rawConfig.ttlForced : undefined,
    model,
    repo,
    costUsd,
    costPartial,
    bannerOverride: typeof rawConfig.banner === 'boolean' ? rawConfig.banner : undefined,
    hidden: Boolean(rawConfig.hidden),
  }, now, rawConfig, locale);

  const history = readQuotaLogHistory(rawConfig, 30, homeDir, pool, dataDir);
  // Shown in the panel and in the answer to the model: `~` instead of the user's folder.
  const short = (p) => {
    if (typeof p !== 'string') return p;
    const home = `${homeDir.split(path.sep).join('/').replace(/\/+$/, '')}/`;
    const full = p.trim().split(path.sep).join('/');
    const same = process.platform === 'win32' ? full.toLowerCase().startsWith(home.toLowerCase()) : full.startsWith(home);
    return same ? `~/${full.slice(home.length)}` : p;
  };
  const usageError = measured?.fromCache === false ? undefined : usage?.error ?? loadState(dataDir, USAGE_FILE).lastUsageError;

  return {
    now,
    locale,
    config: { ...rawConfig, quotaLogPath: isSafeLogPath(rawConfig.quotaLogPath) ? short(rawConfig.quotaLogPath) : '' },
    view,
    session: {
      conversationId: session?.conversationId ?? conversationId,
      cwd: resolvedCwd,
      repoName: resolvedCwd ? path.basename(resolvedCwd) : undefined,
      updatedAt: txFile?.mtimeMs,
      transcriptPath: resolvedTranscript,
      model,
      totals: tx?.totals,
      costUsd,
      costEstimated,
      costPartial,
    },
    usage: {
      fetchedAt: usage?.fetchedAt,
      fromCache: Boolean(usage?.fromCache),
      // Localized and sanitized: an older version stored the full command line, with the user's folder.
      error: formatUsageError(usageError, view.cfg.language),
    },
    quotaLog: { ...history, path: short(history.path) },
    sessions: [...recentSessions(sessions, false, 8), ...recentSessions(sessions, true, 3)],
  };
}
