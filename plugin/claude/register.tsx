/// <reference path="./mjs.d.ts" />
// "sonar" plugin: the terminal status line, for the Code tab of Claude Desktop.
// Adds no token: it reads the figures the engine already has (session.measure, turn.step) and local git.
// Does not repeat what Claude Code already shows (context, 5h %): the footer keeps only the essential,
// the banner (option) and the /sonar panel show the detail as gauges.
// Nothing subscription-specific: a figure the engine does not have (out-of-subscription quotas, cost) is not shown,
// and thresholds, language, segments and protected branches are plugin options. Pure logic (tested): ../core/.
//
// Neighbor files: state.ts (settings, texts, account, small reads), session-cache.ts (log of the session opened
// before the plugin), draw.tsx (what is displayed and the drawings).
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Hook, Register, SessionRateLimit, StreamHook, Timer } from 'claude-code'

import type { SonarRepo, SonarUsage, SonarResponse } from './types'
import { inferTtl, writtenTtl } from '../core/cache.mjs'
import { hostLanguage, parseCommand, systemLocale } from '../core/config.mjs'
import { parseGitStatus, repoNameOf } from '../core/git.mjs'
import { LOG_WINDOWS, needsHome, archivePathOf, resolveLogPath, readingKey, takeReading } from '../core/quota-log.mjs'
import { freshQuotas, mergeReading } from '../core/quotas.mjs'
import { FOOTER_KEYS, SEP_FOOTER, toText } from '../core/view.mjs'
import { historyEntries, updateLog } from './quota-log.mjs'
import { KEPT_KEY, account, cfg, configure, forcedTtl, homeFolder, orUndefined, setAccount, txt } from './state.ts'
import { restoreCache } from './session-cache.ts'
import { openDashboard, refreshDashboard } from './dashboard.ts'
import { BLOCK, block, currentFooter, currentGauges, drawBanner, gaugeGrid, historyDrawing, isBannerOn, legendRow, metaRow, phrase, sectionHeader, setBanner, svgOf } from './draw.tsx'

// File plan: state (atoms, then module variables) → constants → reads (measure, readings) → git and timer → /sonar
// notes → named handlers → register (engine events).

// ——— State ———
// Two memories: atoms hold for the session (a write redraws what reads them); $.store keeps between sessions the keys
// 'bandeau' and 'ttl' (/sonar choices) and 'releve' (KEPT_KEY). The atom and the store key of the same choice
// (bannerChoice and 'bandeau', ttl): the atom is the current value, the store the choice to resume next session (for
// ttl, also in the sessions already open: forcedTtl).
// The loader scan does not follow imports: each file that reads or writes an atom declares it with the same plugin
// and key (state is shared by plugin + key); draw.tsx and session-cache.ts have theirs.
const usage = atom({ plugin: 'sonar', key: 'usage' } as const, null as SonarUsage | null)
const cache = atom({ plugin: 'sonar', key: 'cache' } as const, null as SonarResponse | null)
const repoState = atom({ plugin: 'sonar', key: 'repo' } as const, null as SonarRepo | null)
const model = atom({ plugin: 'sonar', key: 'model' } as const, null as string | null)
const ttl = atom({ plugin: 'sonar', key: 'ttl' } as const, null as '5m' | '1h' | null)
/** Banner chosen by /sonar (null: the plugin option decides). */
const bannerChoice = atom({ plugin: 'sonar', key: 'banner' } as const, null as boolean | null)
const hidden = atom({ plugin: 'sonar', key: 'hidden' } as const, false)
/** Pane blocks open (the desktop chevrons); all open until collapsed, reset at each session start. */
const limitsOpen = atom({ plugin: 'sonar', key: 'limitsOpen' } as const, true)
const sessionOpen = atom({ plugin: 'sonar', key: 'sessionOpen' } as const, true)
const historyOpen = atom({ plugin: 'sonar', key: 'historyOpen' } as const, true)
const tick = atom({ plugin: 'sonar', key: 'tick' } as const, 0)

// Module variables: start from zero on a reload (register and session.start are replayed).
// `cfg` (settings), `txt` (texts in their language) and `account` (session account) are in state.ts.
let timer: Timer | undefined
let lastGitAt = 0
let gitRunning = false
// Quota readings log: path resolved once, last known reading, writes queued (never two at once).
let logFilePath: string | undefined
let lastKey = ''
let pendingWrite: Promise<unknown> = Promise.resolve()
// Quota history of the pane: the log reread at most every 30 s, never at each drawing (it can hold months).
let historyCache: { at: number; entries: ReturnType<typeof historyEntries> } = { at: 0, entries: [] }
// Kept reading in memory (detects early resets immediately without waiting for $.store, survives /clear) and write queue.
let sessionReading: Reading | undefined
let pendingKeep: Promise<unknown> = Promise.resolve()

// ——— Constants ———
const PANE = 'sonar'
const GIT_TIMEOUT_MS = 3000
const GIT_INTERVAL_MS = 5000

// ——— Reads: measure, readings ———

function hostLocale(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale ?? ''
  } catch {
    return ''
  }
}

/**
 * Builds the session usage from the engine's raw usage.
 * @remarks
 * Partial data tolerated (gateway, host that omits a field). Context is not kept: Claude Code already shows it.
 * `at`: time of the measure (a silent session compares it to the kept reading, issue #35).
 * @param u raw usage from the engine (rateLimits, cost)
 * @param at time of the measure, in ms
 * @returns the usage kept in the `usage` atom
 */
const toUsage = (u: { rateLimits?: SessionRateLimit[]; cost?: { usd: number } }, at?: number): SonarUsage => ({
  quotas: (u.rateLimits ?? []).map(q => ({ kind: q.kind, percentUsed: q.percentUsed, resetsAt: q.resetsAt })),
  cost: u.cost?.usd,
  at,
})

async function resolveLog($: EngineInterface): Promise<string | undefined> {
  if (cfg.log === null) return undefined
  const home = needsHome(cfg.log) ? await homeFolder($) : undefined
  logFilePath ??= resolveLogPath(cfg.log, home)
  return logFilePath
}

/**
 * The logged readings for the pane's history block: the log reread at most every 30 s, errors swallowed (no log,
 * unreadable file: no block).
 * @param $ engine interface
 * @returns the entries, oldest first
 */
async function paneHistory($: EngineInterface) {
  const now = await $.clock.now()
  if (now - historyCache.at < 30_000) return historyCache.entries
  const path = await resolveLog($)
  const text = path && (await orUndefined(() => $.fs.exists(path)))
    ? await orUndefined(() => $.fs.read(path))
    : undefined
  const entries = historyEntries(text === undefined ? undefined : String(text))
  historyCache = { at: now, entries }
  return entries
}

type Reading = NonNullable<ReturnType<typeof takeReading>>
/**
 * Quota reading (quotaLog option): one line appended to the log when a % or a reset time changes.
 * @remarks
 * Never awaited by the display; errors swallowed. The file is reread just before writing: two open sessions that
 * see the same change write it only once (except writes in the same millisecond, no lock possible).
 * @param $ engine interface
 * @param r reading of the measure (session.measure computes it once to log and keep)
 * @param now time of the measure, in ms
 */
function logReading($: EngineInterface, r: Reading, now: number) {
  if (cfg.log === null) return
  // The reading's time is that of the measure (`now`), not when the queue reaches the write.
  pendingWrite = pendingWrite.then(async () => {
    if (readingKey(r) === lastKey) return
    const filePath = await resolveLog($)
    if (!filePath) return
    const change = updateLog((await $.fs.exists(filePath)) ? String(await $.fs.read(filePath)) : '', r)
    // $.fs reads and writes at most 4 MiB: a full log goes to an archive beside it.
    if (change?.archive !== undefined) await $.fs.write(archivePathOf(filePath, now), change.archive)
    if (change) await $.fs.write(filePath, change.text)
    lastKey = readingKey(r)
  }).catch(() => undefined)
}

/**
 * The live reading is merged with the stored reading and kept in the store (for everyone, log or not).
 * @remarks
 * A new session takes it out as a minimum while the engine has nothing (quotas.mjs, keptQuotas), and early window
 * resets are persisted in `earlyResets` until `resets_at` moves. Writes are serialized on `pendingKeep` so an older
 * store read cannot clobber a newer measure; `prevSession` and the stored reading are ordered chronologically before
 * applying the raw reading `r`, so two sessions seeing the same reset keep the earlier `since`. A session that does
 * not know its account (terminal) does not overwrite a reading that carries one (or when `store.get` fails): it could
 * be from another account, and the "other account" protection would be skipped. An older reading never overwrites a
 * strictly newer non-future stored reading of the same account.
 * @param $ engine interface
 * @param r raw reading of the measure
 * @param prevSession previous in-memory reading before `r`
 * @param local reading already merged against `prevSession`
 * @param now time of the measure, in ms
 */
function keepReading($: EngineInterface, r: Reading, prevSession: Reading | undefined, local: Reading, now: number) {
  const acct = account
  pendingKeep = pendingKeep.then(async () => {
    if (acct !== account) return
    let readOk = true
    const before = await $.store.get(KEPT_KEY).catch(() => {
      readOk = false
      return undefined
    }) as { ts?: unknown; compte?: unknown } | undefined
    const beforeTs = Date.parse(String(before?.ts ?? ''))
    const usableBefore = before && Number.isFinite(beforeTs) && beforeTs <= now
      && !(acct && before.compte && acct !== before.compte)
      && !(!acct && before.compte)
      ? before : undefined
    const prevTs = Date.parse(String(prevSession?.ts ?? ''))
    const orderedPrev = !prevSession ? usableBefore
      : (!usableBefore || !(beforeTs > prevTs)) ? mergeReading(prevSession, usableBefore, acct)
      : mergeReading(usableBefore, prevSession, acct)
    const merged = mergeReading(r, orderedPrev, acct)
    if (sessionReading === local) sessionReading = merged
    const curNow = await $.clock.now()
    const skipStore = (!acct && (!readOk || Boolean(before?.compte)))
      || (beforeTs > now && beforeTs <= curNow && !(acct && before?.compte && acct !== before.compte))
    if (!skipStore) await orUndefined(() => $.store.set(KEPT_KEY, merged))
    const hasDiffSince = LOG_WINDOWS.some((k: string) => {
      const ms = (merged?.earlyResets?.[k] as { since?: unknown } | undefined)?.since
      const ls = (local?.earlyResets?.[k] as { since?: unknown } | undefined)?.since
      return ms !== ls
    })
    if (hasDiffSince) {
      await update($, usage, cur => (cur?.at === now
        ? { ...cur, quotas: freshQuotas(cur.quotas.map(({ since: _, ...q }) => q), now, merged, now, acct) }
        : cur))
    }
  }).catch(() => undefined)
}

// ——— Git and timer ———

/**
 * Git run outside the drawing, at most every 5 s; on failure the last value stays.
 * @param $ engine interface
 */
async function refreshRepo($: EngineInterface) {
  if (!cfg.segments.includes('repo')) return
  const now = await $.clock.now()
  if (gitRunning || now - lastGitAt < GIT_INTERVAL_MS) return
  gitRunning = true
  lastGitAt = now
  try {
    const repo = await $.session.repo()
    if (!repo) {
      await update($, repoState, () => null)
      return
    }
    const name = repoNameOf(repo.remote ?? undefined, repo.root) ?? 'repo'
    const r = await $.process.run(['git', '--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '--branch'], { timeoutMs: GIT_TIMEOUT_MS })
    if (r.exitCode !== 0) return
    const s = parseGitStatus(r.stdout)
    if (s) await update($, repoState, () => ({ name, branch: s.branch, detached: s.detached, changed: s.changed }))
  } catch { /* git absent or too slow: keep the last value */ } finally {
    gitRunning = false
  }
}

/**
 * Git in background: useless while the session shows only on the desktop, panel closed (the branch is not in the
 * footer there).
 * @param $ engine interface
 */
async function maintainRepo($: EngineInterface) {
  const unneeded = await orUndefined(async () =>
    (await $.session.surfaces()).every(s => s === 'desktop') && !(await $.ui.panes()).some(p => p.id === PANE))
  // Forgotten rather than stale: the panel must not show the branch from hours ago.
  if (unneeded) await update($, repoState, () => null)
  else await refreshRepo($)
}

function startTimer($: EngineInterface) {
  timer?.cancel()
  timer = $.clock.every(60_000, () => {
    void (async () => {
      await update($, tick, n => n + 1)
      await maintainRepo($)
    })().catch(() => undefined)
    // Catches up the answers given too soon after a refresh.
    void refreshDashboard($).catch(() => undefined)
  })
}

// ——— /sonar notes ———

/**
 * Current session cache lifetime and whether it matches the kept forced value in the store.
 * @param $ engine interface
 * @returns the lifetime and whether it is forced
 */
async function currentTtl($: EngineInterface) {
  const value = (await read($, ttl)) ?? undefined
  const forced = value !== undefined && value === (await orUndefined(() => $.store.get('ttl')))
  return { value, forced }
}

/**
 * Under the detail (panel or /sonar answer): banner or not, cache lifetime, readings file.
 * @param $ engine interface
 * @returns the notes text
 */
async function notes($: EngineInterface) {
  const t = await currentTtl($)
  const state = txt.state(await isBannerOn($), t.value, t.forced, await read($, hidden))
  return cfg.log === null ? state : `${state}\n${txt.log(await resolveLog($).catch(() => undefined))}`
}

// ——— Named handlers ———
// The three long handlers have their own function, called in on() below. Their parameters take the type the engine
// expects for the event (Hook, StreamHook), so the call in on() stays checked. The loader scan refuses $ in a rest
// parameter: hence named parameters, indexed in the handler's type.
type StartHook = Hook<'session.start'>
type TurnHook = StreamHook<'turn.step'>
type RunHook = Hook<'command.run'>

async function onSessionStart(
  $: Parameters<StartHook>[0],
  e: Parameters<StartHook>[1],
  next: Parameters<StartHook>[2],
  options: Parameters<Register>[1],
) {
  const r = await next(e)
  try {
    // Linux, macOS on terminal: the language is in LC_ALL / LC_MESSAGES / LANG, Intl answers en-US there (hostLanguage).
    // A refused or absent variable must break nothing, whether the engine throws right away or through the promise.
    const system = systemLocale(
      await orUndefined(() => $.env.get('LC_ALL')),
      await orUndefined(() => $.env.get('LC_MESSAGES')),
      await orUndefined(() => $.env.get('LANG')),
    )
    const intl = hostLocale()
    const language = hostLanguage(intl, system)
    if (language !== intl) configure(options, language)
    // The menu offers no subcommands: `argumentHint` recalls them in grey after the name.
    await $.command.register({
      name: 'sonar',
      description: cfg.language === 'fr' ? 'Sonar : détail complet, tableau de bord, bandeau, durée du cache, masquer / afficher' : 'Sonar: full detail, dashboard, banner, cache lifetime, hide / show',
      argumentHint: cfg.language === 'fr' ? '[tableau | bandeau | bandeau off | ttl [5m|1h|auto] | masquer | afficher]' : '[dashboard | banner | banner off | ttl [5m|1h|auto] | hide | show]',
    })
    // The /sonar banner choice, kept from one session to the next: without a kept choice, the plugin option decides.
    const kept = await orUndefined(() => $.store.get('bandeau'))
    await update($, bannerChoice, () => (typeof kept === 'boolean' ? kept : null))
    const keptTtl = await forcedTtl($)
    await update($, ttl, () => keptTtl ?? null)
    await update($, hidden, () => false)
    await update($, limitsOpen, () => true)
    await update($, sessionOpen, () => true)
    await update($, historyOpen, () => true)
    await update($, cache, () => null)
    await update($, model, () => null)
    await update($, repoState, () => null)
    lastGitAt = 0
    logFilePath = undefined
    lastKey = ''
    historyCache = { at: 0, entries: [] }
    sessionReading = undefined
    const id = await orUndefined(() => $.env.get('CLAUDE_CODE_ACCOUNT_UUID'))
    setAccount(id && /^[\w-]+$/.test(id) ? id : undefined)
    await update($, usage, () => null)
    const u = await $.session.usage().catch(() => undefined)
    if (u) {
      // Quotas of the session's last answer (maybe from hours ago), not a new measure: without a time, neither kept
      // nor logged, they yield to any valid reading of the store (freshQuotas).
      const m = toUsage(u)
      await update($, usage, () => m)
    }
    startTimer($)
    // Reading the session log alongside: it does not delay startup.
    void restoreCache($).catch(() => undefined)
    await maintainRepo($)
  } catch { /* sonar never blocks startup */ }
  return r
}

/**
 * Each request of the main thread: what it read / wrote in the cache. Subagents have their own cache.
 * @param $ engine interface
 * @param e turn step event
 * @param next next handler in the chain
 * @returns the model's response
 */
async function* onTurnStep($: Parameters<TurnHook>[0], e: Parameters<TurnHook>[1], next: Parameters<TurnHook>[2]) {
  // Nothing before `next` may fail: it is the model's request that passes here.
  const start = await $.clock.now().catch(() => undefined)
  const r = yield* next(e)
  try {
    if (e.agentId === undefined && r.usage && r.usage.model !== '<synthetic>') {
      const before = await read($, cache)
      // The cache is read / extended at the request's send: that is where its lifetime runs from.
      const after: SonarResponse = {
        at: start ?? await $.clock.now(),
        read: r.usage.cache_read_input_tokens,
        written: r.usage.cache_creation_input_tokens,
        fresh: r.usage.input_tokens,
        model: r.usage.model,
      }
      // The forced lifetime, maybe by another session since. Otherwise the one this answer wrote, whichever request of
      // the turn it is: a drop from 1 h to 5 min shows at once.
      let lifetime: '5m' | '1h' | undefined = (await forcedTtl($)) ?? writtenTtl(r.usage)
      // Otherwise deduced (engine without these counts): only the 1st request of a turn follows a real silence. An
      // answer that wrote nothing has no counts either, and may read what an earlier one wrote for longer: it only
      // fills a lifetime still unknown.
      if (!lifetime && e.index === 0 && start !== undefined && (after.written > 0 || !(await read($, ttl)))) {
        lifetime = inferTtl(before ?? undefined, after)
      }
      if (lifetime) await update($, ttl, () => lifetime)
      await update($, cache, () => after)
      await update($, model, () => r.usage!.model)
    }
  } catch { /* same */ }
  return r
}

async function onCommandRun($: Parameters<RunHook>[0], e: Parameters<RunHook>[1]): Promise<{ text: string }> {
  const c = parseCommand(e.args)
  if (c.error !== undefined) return { text: `${txt.unknown(c.error)}\n${txt.help}` }
  if (c.help) {
    // The full detail goes to the panel; if it cannot open, it is written here, one line per element.
    const opened = await $.ui.open({ id: PANE, title: 'Sonar' }).then(r => r.isPlaced, () => false)
    // The panel fills in when git has answered; a text answer, for its part, waits for it.
    const git = refreshRepo($).catch(() => undefined)
    if (!opened) await git
    const detail = opened ? '' : toText(await currentGauges($), '\n') || txt.empty
    return { text: `${detail ? `${detail}\n` : ''}${await notes($)}\n${txt.help}` }
  }
  if (c.dashboard) {
    const res = await openDashboard($)
    if (!res.ok) return { text: res.noNode ? txt.dashboardNoNode : txt.dashboardFailed }
    return { text: res.opened ? txt.dashboardOpened(res.path) : txt.dashboardWritten(res.path) }
  }
  // parseCommand returns `banner` as a boolean: true for "bandeau" or "bandeau on", false for "bandeau off".
  if (c.banner !== undefined) {
    // A refused write: nothing changes on screen (like the × button), nor in the answer.
    try {
      await setBanner($, c.banner)
    } catch {
      return { text: await notes($) }
    }
    return { text: c.banner ? txt.bannerAdded : txt.bannerRemoved }
  }
  // Forced only if it is the kept lifetime: another session may have kept one since.
  if (c.showTtl) {
    const t = await currentTtl($)
    return { text: txt.ttlState(t.value, t.forced) }
  }
  if (c.ttl) {
    try {
      if (c.ttl === 'auto') {
        await $.store.delete('ttl')
        await update($, ttl, () => null)
        return { text: txt.ttlAuto }
      }
      await $.store.set('ttl', c.ttl)
      await update($, ttl, () => c.ttl as '5m' | '1h')
      return { text: txt.ttlForced(c.ttl) }
    } catch {
      return { text: await notes($) }
    }
  }
  await update($, hidden, () => Boolean(c.hidden))
  return { text: c.hidden ? txt.nowHidden : txt.nowShown }
}

// ——— Engine events ———

/**
 * Plugin entry point: settings and texts, then the engine event handlers (session, measure, turn, model switch,
 * compaction, /sonar command, drawings).
 * @param on registers an engine event handler
 * @param options plugin options given by the host
 */
export const register: Register = (on, options) => {
  configure(options, hostLocale())

  on('session.start', ($, e, next) => onSessionStart($, e, next, options)).catch(($, e, next) => next(e))

  on('session.measure', async ($, e, next) => {
    try {
      const now = await $.clock.now()
      let m = toUsage(e, now)
      // One reading per measure, dated of the measure: the session never takes its own reading for a more recent one
      // (freshQuotas). Without quota (out of subscription), nothing to log nor keep.
      const r = takeReading(m.quotas, now)
      let prevSession: Reading | undefined
      let local: Reading | undefined
      if (r) {
        prevSession = sessionReading
        local = sessionReading = mergeReading(r, prevSession, account)
        m = { ...m, quotas: freshQuotas(m.quotas, now, local, now, account) }
      }
      await update($, usage, () => m)
      if (r && local) {
        logReading($, r, now)
        keepReading($, r, prevSession, local, now)
      }
    } catch { /* same */ }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.step', onTurnStep)

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined) {
      // git can take up to 3 s: we do not make the end of the turn wait.
      void maintainRepo($).catch(() => undefined)
      void refreshDashboard($, true).catch(() => undefined)
    }
    return r
  }).catch(($, e, next) => next(e))

  // Model change: the engine itself says the cache lifetime.
  on('classic.PostModelSwitch', async ($, e, next) => {
    try {
      await update($, model, () => e.to_model)
      const lifetime = (await forcedTtl($)) ?? e.cache_ttl
      await update($, ttl, () => lifetime)
    } catch { /* same */ }
    return next(e)
  }).catch(($, e, next) => next(e))

  // After a compaction, the old cache is no longer useful: the next answer rewrites it.
  on('classic.PostCompact', async ($, e, next) => {
    await update($, cache, () => null).catch(() => undefined)
    return next(e)
  }).catch(($, e, next) => next(e))

  // End of conversation (/clear, resume of another, exit): no more context nor cache.
  // After a /clear no session.start follows: the next measure will fill again.
  on('session.end', async ($, e, next) => {
    await update($, cache, () => null).catch(() => undefined)
    await update($, usage, () => null).catch(() => undefined)
    await update($, model, () => null).catch(() => undefined)
    const forced = await forcedTtl($)
    await update($, ttl, () => forced ?? null).catch(() => undefined)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'sonar' }, onCommandRun)

  // ——— Drawings ———
  // Each drawing reads `tick`: the timer advances it, which redraws countdowns and cache.

  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    // The footer, always there and short (view.mjs, footerItems): normal case "🔥 2,40 $", and "· ⎇ master" off the desktop.
    if (await read($, hidden)) return next(e)
    await read($, tick)
    const footer = await currentFooter($, e.surface === 'desktop')
    if (footer.length === 0) return next(e)
    // The desktop app does not draw added `modes`: we draw our own tree there, native modes first, joined like the
    // engine does.
    if (e.surface === 'desktop') {
      const u = $.ui.resolve(e)
      const { Text } = u
      const native = e.props.modes.join(' & ')
      return <Text>{native ? <Text dimColor>{`${native} & `}</Text> : null}{phrase(u, footer, SEP_FOOTER)}</Text>
    }
    return next({ ...e, props: { ...e.props, modes: [...e.props.modes, toText(footer, SEP_FOOTER)] } })
  }).catch(($, e, next) => next(e))

  // Banner: only if enabled; otherwise the zone stays with the engine, without an empty frame.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await isBannerOn($)) || (await read($, hidden))) return next(e)
    await read($, tick)
    const view = await drawBanner($, e)
    if (!view) return next(e)
    const { Box } = $.ui.resolve(e)
    // The other mods of the zone (the 🐋 whale line…) are drawn by next: without it, sonar erased them.
    // An error further down must not carry the gauges away.
    let below = null
    try {
      below = await next(e)
    } catch { /* the gauges stay */ }
    return <Box flexDirection="column">{view}{below ?? null}</Box>
  }).catch(($, e, next) => next(e))

  // Panel opened by /sonar: all the detail, gauges included on the desktop; closed by its cross. Like the
  // Antigravity panel: two distinct blocks — the limits and the cache as a grid of gauges with their legend,
  // then the branch and the cost as label-left / value-right rows — and, when the quota log holds two readings
  // or more, a third with their history sparkline; each block collapses from the chevron of its title. The blocks
  // are bordered where the surface has a Button (desktop); the terminal, which draws no gauge, keeps one plain
  // line per item.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    await read($, tick)
    const js = await currentGauges($)
    const u = $.ui.resolve(e)
    const { Box, Text } = u
    const Svg = svgOf(u, e.surface)
    const Button = e.surface === 'desktop' && 'Button' in u ? u.Button : undefined
    const bars = js.filter(el => !FOOTER_KEYS.includes(el.key))
    const meta = js.filter(el => FOOTER_KEYS.includes(el.key))
    const limitsShown = await read($, limitsOpen)
    const sessionShown = await read($, sessionOpen)
    const historyShown = await read($, historyOpen)
    const history = Button && Svg ? await paneHistory($) : []
    const drawing = history.length >= 2 ? historyDrawing(history) : undefined
    return (
      <Box flexDirection="column" rowGap={1}>
        {bars.length > 0 ? (
          <Box flexDirection="column" rowGap={1} {...(Button ? BLOCK : {})}>
            {sectionHeader(u, txt.paneLimits, limitsShown, Button, 'limits', async () => { await update($, limitsOpen, v => !v) })}
            {limitsShown ? (Svg ? gaugeGrid(u, bars, Svg) : bars.map(el => block(u, el, Svg))) : null}
            {limitsShown && Svg ? legendRow(u) : null}
          </Box>
        ) : null}
        {meta.length > 0 ? (
          <Box flexDirection="column" rowGap={1} {...(Button ? BLOCK : {})}>
            {sectionHeader(u, txt.paneSession, sessionShown, Button, 'session', async () => { await update($, sessionOpen, v => !v) })}
            {sessionShown ? (Svg ? meta.map(el => metaRow(u, el)) : meta.map(el => block(u, el, Svg))) : null}
          </Box>
        ) : null}
        {Svg && drawing ? (
          <Box flexDirection="column" rowGap={1} {...BLOCK}>
            {sectionHeader(u, txt.paneHistory, historyShown, Button, 'history', async () => { await update($, historyOpen, v => !v) })}
            {historyShown ? <Svg source={drawing.source} alt={drawing.alt} height={drawing.height} /> : null}
          </Box>
        ) : null}
        {js.length === 0 ? <Text dimColor>{txt.empty}</Text> : null}
        {Button ? (
          <Box flexDirection="row">
            <Button key="dashboard" label={txt.dashboardLabel} onPress={async () => {
              const res = await openDashboard($)
              $.ui.toast(res.ok ? (res.opened ? txt.dashboardOpened(res.path) : txt.dashboardWritten(res.path)) : (res.noNode ? txt.dashboardNoNode : txt.dashboardFailed))
            }} />
          </Box>
        ) : null}
        <Text dimColor size="caption">{await notes($)}</Text>
      </Box>
    )
  }).catch(($, e, next) => next(e))
}
