/// <reference path="./mjs.d.ts" />
// Runs the bundled conso-tokens pipeline (plugin/dashboard/cli.mjs update) via Node.js and opens the generated
// self-contained dashboard.html in the default browser.
import type { EngineInterface } from 'claude-code'

import { browserOpenCommands, parseDashboardPath } from '../core/dashboard.mjs'
import { needsHome, resolveLogPath } from '../core/quota-log.mjs'
import { cfg, homeFolder, orUndefined } from './state.ts'

/** Maximum time (ms) allowed for `cli.mjs update` before aborting. */
const UPDATE_TIMEOUT_MS = 120_000
/** Maximum time (ms) allowed for `node --version`. */
const PROBE_TIMEOUT_MS = 5_000
/** Oldest Node.js major version the dashboard runs on (`engines` in plugin/dashboard/package.json). */
const MIN_NODE_MAJOR = 22
/** Maximum time (ms) allowed for the OS browser opener command. */
const OPEN_TIMEOUT_MS = 5_000

/** Shortest time (ms) between two background refreshes: the one `cli.mjs --auto` applies for both apps. */
const AUTO_INTERVAL_MS = 180_000
/** Shortest time (ms) before asking again after AUTO_LATER. */
const AUTO_RETRY_MS = 60_000
/** Exit code of `cli.mjs --auto` when it must be asked again later (last run too recent, or another one in progress). */
const AUTO_LATER = 3

/** In-flight dashboard generation promise, shared across concurrent triggers. */
let activeRun: Promise<DashboardResult> | null = null
/** Reads activeRun across awaits so TypeScript does not keep an earlier null narrowing. */
const currentRun = (): Promise<DashboardResult> | null => activeRun
/** True while an answer is not yet known to be in the dashboard. */
let autoPending = false
/** Time (ms) before which no background refresh is started. */
let nextAutoAt = 0
/** Node.js found for the background refreshes, kept once found: probing it after every answer would be wasteful. */
let autoNode: string | undefined

/**
 * Converts a file URL into a local filesystem path without Node built-ins.
 * @param url file URL string
 * @returns local filesystem path, undefined if not a file URL
 */
function fileUrlToPath(url: string): string | undefined {
  if (!url.startsWith('file://')) return undefined
  let raw = decodeURIComponent(url.slice('file://'.length))
  // file://localhost/... -> /...
  if (raw.startsWith('localhost/')) raw = raw.slice('localhost'.length)
  // Windows file:///C:/... -> C:/...
  return /^\/[A-Za-z]:\//.test(raw) ? raw.slice(1) : raw
}

/**
 * Resolves the bundled dashboard CLI script path from CLAUDE_PLUGIN_ROOT or this module's location.
 * @param $ engine interface
 * @returns path to plugin/dashboard/cli.mjs, undefined if neither source is available
 */
async function resolveDashboardCli($: EngineInterface): Promise<string | undefined> {
  const root = await orUndefined(() => $.env.get('CLAUDE_PLUGIN_ROOT'))
  if (root) return `${root.replace(/[\\/]+$/, '')}/dashboard/cli.mjs`
  try {
    const metaUrl = (import.meta as { url?: string }).url
    return metaUrl ? fileUrlToPath(new URL('../dashboard/cli.mjs', metaUrl).href) : undefined
  } catch {
    return undefined
  }
}

/**
 * Detects whether the host environment is Windows from paths or standard environment variables.
 * @param $ engine interface
 * @param samplePath path on the local machine, if known
 * @returns true on Windows
 */
async function detectWindows($: EngineInterface, samplePath: string | undefined): Promise<boolean> {
  if (samplePath && /^[A-Za-z]:[\\/]/.test(samplePath)) return true
  const sysRoot = await orUndefined(() => $.env.get('SystemRoot'))
  if (sysRoot && /^[A-Za-z]:[\\/]/.test(sysRoot)) return true
  return Boolean(await orUndefined(() => $.env.get('USERPROFILE')) && !(await orUndefined(() => $.env.get('HOME'))))
}

/**
 * Builds fallback Node.js executable paths when plain `node` is not in PATH (e.g. GUI launches with Homebrew, Volta, fnm or nvm).
 * @param $ engine interface
 * @param home user home folder, if known
 * @param isWin whether the host OS is Windows
 * @returns ordered list of existing fallback Node executable paths to try
 */
async function resolveNodeFallbacks($: EngineInterface, home: string | undefined, isWin: boolean): Promise<string[]> {
  const candidates: string[] = []
  const cleanHome = home?.replace(/[\\/]+$/, '')
  const extras: string[] = []
  if (isWin) {
    const progFiles = ((await orUndefined(() => $.env.get('ProgramFiles'))) || 'C:\\Program Files').replace(/[\\/]+$/, '')
    const nvmSymlink = (await orUndefined(() => $.env.get('NVM_SYMLINK')))?.replace(/[\\/]+$/, '')
    const appData = (await orUndefined(() => $.env.get('APPDATA')))?.replace(/[\\/]+$/, '')
    const localApp = (await orUndefined(() => $.env.get('LOCALAPPDATA')))?.replace(/[\\/]+$/, '')
    extras.push(`${progFiles}\\nodejs\\node.exe`)
    if (nvmSymlink) extras.push(`${nvmSymlink}\\node.exe`)
    if (appData) extras.push(`${appData}\\fnm\\aliases\\default\\node.exe`)
    if (localApp) {
      extras.push(`${localApp}\\Volta\\bin\\node.exe`, `${localApp}\\fnm\\aliases\\default\\node.exe`)
    }
    if (cleanHome) {
      extras.push(
        `${cleanHome}\\.volta\\bin\\node.exe`,
        `${cleanHome}\\.local\\share\\fnm\\aliases\\default\\node.exe`,
      )
    }
  } else {
    extras.push('/opt/homebrew/bin/node', '/usr/local/bin/node')
    if (cleanHome) {
      extras.push(
        `${cleanHome}/.volta/bin/node`,
        `${cleanHome}/.local/share/fnm/aliases/default/bin/node`,
      )
      const nvmDir = `${cleanHome}/.nvm/versions/node`
      const nvmEntries = await orUndefined(() => $.fs.list(nvmDir))
      if (nvmEntries) {
        const sorted = nvmEntries
          .filter(d => d.kind === 'dir' && /^v\d+\./.test(d.name))
          .map(d => ({ name: d.name, parts: d.name.slice(1).split('.').map(n => Number(n) || 0) }))
          .filter(v => (v.parts[0] ?? 0) >= 22)
          .sort((a, b) => (b.parts[0]! - a.parts[0]!) || ((b.parts[1] ?? 0) - (a.parts[1] ?? 0)) || ((b.parts[2] ?? 0) - (a.parts[2] ?? 0)))
        for (const v of sorted) extras.push(`${nvmDir}/${v.name}/bin/node`)
      }
    }
  }
  for (const p of extras) {
    if (await orUndefined(() => $.fs.exists(p))) candidates.push(p)
  }
  return candidates
}

/**
 * Checks that a Node.js executable answers `--version` with a supported version.
 * @param $ engine interface
 * @param bin command or path of the executable
 * @returns true for Node.js 22 or newer, false when it is older, missing, stuck or unreadable
 */
async function isSupportedNode($: EngineInterface, bin: string): Promise<boolean> {
  const res = await orUndefined(() => $.process.run([bin, '--version'], { timeoutMs: PROBE_TIMEOUT_MS }))
  if (!res || res.exitCode !== 0) return false
  return Number(/^v(\d+)\./.exec(res.stdout.trim())?.[1] ?? 0) >= MIN_NODE_MAJOR
}

/**
 * Finds the Node.js executable that runs the dashboard: `node` from the PATH, then the usual install folders.
 * @param $ engine interface
 * @param home user home folder, if known
 * @param isWin whether the host OS is Windows
 * @returns command or path of the first supported executable, undefined if there is none
 */
async function findNode($: EngineInterface, home: string | undefined, isWin: boolean): Promise<string | undefined> {
  if (await isSupportedNode($, 'node')) return 'node'
  for (const bin of await resolveNodeFallbacks($, home, isWin)) {
    if (await isSupportedNode($, bin)) return bin
  }
  return undefined
}

/**
 * Opens a local HTML file in the system's default browser without invoking cmd.exe (avoids & and % metacharacters)
 * and without falling back to `open` (`openvt`) on Linux.
 * @param $ engine interface
 * @param filePath absolute path to dashboard.html
 * @returns true when the OS opener exited cleanly
 */
async function openInBrowser($: EngineInterface, filePath: string): Promise<boolean> {
  const isWin = await detectWindows($, filePath)
  let platform: 'win32' | 'darwin' | 'linux' = 'linux'
  let systemRoot: string | undefined
  let isWsl = false
  if (isWin) {
    platform = 'win32'
    systemRoot = (await orUndefined(() => $.env.get('SystemRoot'))) || 'C:\\Windows'
  } else {
    const isMac = filePath.startsWith('/Users/')
      || Boolean((await orUndefined(() => $.env.get('OSTYPE')))?.startsWith('darwin'))
      || Boolean(await orUndefined(() => $.fs.exists('/System/Library/CoreServices/Finder.app')))
    if (isMac) platform = 'darwin'
    else isWsl = Boolean(await orUndefined(() => $.env.get('WSL_DISTRO_NAME')))
  }

  const commands = browserOpenCommands(filePath, { platform, systemRoot, isWsl }) as [string, string[]][]
  for (const [bin, args] of commands) {
    try {
      const res = await $.process.run([bin, ...args], { timeoutMs: OPEN_TIMEOUT_MS })
      if (res.exitCode === 0) return true
    } catch { /* try next opener */ }
  }
  return false
}

/** Result returned by openDashboard. */
export type DashboardResult =
  | { ok: true; opened: boolean; path: string }
  | { ok: false; noNode?: boolean }

/**
 * Internal runner that builds the self-contained dashboard.html via Node.js and opens it in the browser.
 * @param $ engine interface
 * @returns result indicating whether dashboard.html was generated and opened
 */
async function runOpenDashboard($: EngineInterface): Promise<DashboardResult> {
  const cliPath = await resolveDashboardCli($)
  if (!cliPath) return { ok: false }

  const home = await homeFolder($)
  const isWin = await detectWindows($, cliPath)
  const node = await findNode($, home, isWin)
  if (!node) return { ok: false, noNode: true }
  // --sonar: always the ~/.conso-tokens archive, even when the mod is loaded from a clone.
  const args = [cliPath, 'update', '--sonar']

  const claudeDir = (await orUndefined(() => $.env.get('CLAUDE_CONFIG_DIR')))?.trim().replace(/[\\/]+$/, '')
  if (claudeDir) args.push('--claude-dir', claudeDir)

  const rawLog = (cfg.log ?? cfg.logPath).trim()
  if (rawLog) {
    const logPath = resolveLogPath(rawLog, needsHome(rawLog) ? home : undefined)
    if (logPath) args.push('--quota-log', logPath)
  }

  if (home) {
    const cleanHome = home.replace(/[\\/]+$/, '')
    const hasGemini = Boolean(
      await orUndefined(() => $.fs.exists(`${cleanHome}/.gemini/sonar`))
      || await orUndefined(() => $.fs.exists(`${cleanHome}/.gemini/antigravity`))
      || await orUndefined(() => $.fs.exists(`${cleanHome}/.gemini/antigravity-cli`))
      || await orUndefined(() => $.fs.exists(`${cleanHome}/.gemini/antigravity-ide`)),
    )
    if (hasGemini) args.push('--antigravity')
  }

  // This run includes the answers given so far: no background refresh for them, unless it fails.
  const wasPending = autoPending
  autoPending = false
  nextAutoAt = (await $.clock.now()) + AUTO_INTERVAL_MS
  // Started once: a failure or a timeout is never retried with another Node.js.
  const res = await orUndefined(() => $.process.run([node, ...args], { timeoutMs: UPDATE_TIMEOUT_MS }))
  if (!res || res.exitCode !== 0) {
    autoPending ||= wasPending
    return { ok: false }
  }

  const consoDir = await orUndefined(() => $.env.get('CONSO_TOKENS_DIR'))
  const htmlPath = parseDashboardPath(res.stdout, home, consoDir, isWin ? '\\' : '/')
  if (!htmlPath) return { ok: false }
  const opened = await openInBrowser($, htmlPath)
  return { ok: true, opened, path: htmlPath }
}

/**
 * Runs `node <plugin>/dashboard/cli.mjs update --sonar` (deduplicating concurrent clicks) and opens dashboard.html.
 * @param $ engine interface
 * @returns result indicating whether dashboard.html was generated and opened
 */
export function openDashboard($: EngineInterface): Promise<DashboardResult> {
  if (activeRun) return activeRun
  const p = runOpenDashboard($).finally(() => {
    if (activeRun === p) activeRun = null
  })
  activeRun = p
  return p
}

/**
 * Refreshes the dashboard data in the background, without opening the browser nor reporting anything.
 * @remarks
 * Called after each answer, then by the one-minute timer: an answer given too soon after a refresh is caught up later.
 * `cli.mjs --auto` decides whether there is anything to do (dashboard opened in the last 7 days, last run at least
 * 3 minutes old, whichever app made it).
 * @param $ engine interface
 * @param answered true when an answer has just ended
 */
export async function refreshDashboard($: EngineInterface, answered = false): Promise<void> {
  if (answered) autoPending = true
  if (!autoPending) return
  const now = await $.clock.now()
  if (!autoPending || activeRun || now < nextAutoAt) return
  // Set in the same step as the check: concurrent calls never start it twice.
  nextAutoAt = now + AUTO_INTERVAL_MS
  autoPending = false
  const cliPath = await resolveDashboardCli($)
  if (!cliPath) return
  const home = await homeFolder($)
  // No data folder: the dashboard was never opened, no process to start.
  if (home && !(await orUndefined(() => $.env.get('CONSO_TOKENS_DIR')))
    && (await orUndefined(() => $.fs.exists(`${home.replace(/[\\/]+$/, '')}/.conso-tokens`))) === false) return
  autoNode ??= await findNode($, home, await detectWindows($, cliPath))
  if (!autoNode) return
  const args = [cliPath, 'update', '--sonar', '--auto']
  const claudeDir = (await orUndefined(() => $.env.get('CLAUDE_CONFIG_DIR')))?.trim().replace(/[\\/]+$/, '')
  if (claudeDir) args.push('--claude-dir', claudeDir)
  // Same forwarding as a manual open: a quotaLogPath set or changed since the last open must reach the
  // background refresh too, not wait for the next click.
  const rawLog = (cfg.log ?? cfg.logPath).trim()
  if (rawLog) {
    const logPath = resolveLogPath(rawLog, needsHome(rawLog) ? home : undefined)
    if (logPath) args.push('--quota-log', logPath)
  }
  const res = await orUndefined(() => $.process.run([autoNode!, ...args], { timeoutMs: UPDATE_TIMEOUT_MS }))
  if (res?.exitCode !== AUTO_LATER) return
  const running = currentRun()
  if (running && (await running).ok) return
  autoPending = true
  nextAutoAt = (await $.clock.now()) + AUTO_RETRY_MS
}
