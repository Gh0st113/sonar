/// <reference path="./mjs.d.ts" />
// Runs the bundled conso-tokens pipeline (plugin/dashboard/cli.mjs update) via Node.js and opens the generated
// self-contained dashboard.html in the default browser.
import type { EngineInterface } from 'claude-code'

import { needsHome, resolveLogPath } from '../core/quota-log.mjs'
import { cfg, homeFolder, orUndefined } from './state.ts'

/** Maximum time (ms) allowed for `cli.mjs update` before aborting. */
const UPDATE_TIMEOUT_MS = 120_000
/** Maximum time (ms) allowed for the OS browser opener command. */
const OPEN_TIMEOUT_MS = 5_000

/** In-flight dashboard generation promise, shared across concurrent triggers. */
let activeRun: Promise<DashboardResult> | null = null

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
 * Extracts the generated dashboard.html path from exporter stdout, falling back to CONSO_TOKENS_DIR or ~/.conso-tokens.
 * @param stdout output of `cli.mjs update`
 * @param home user home folder, if known
 * @param consoDir custom CONSO_TOKENS_DIR variable, if set
 * @returns path to dashboard.html, undefined if neither is available
 */
function parseDashboardPath(stdout: string, home: string | undefined, consoDir: string | undefined): string | undefined {
  const match = /^dashboard -> (.+)$/m.exec(stdout)
  if (match?.[1]?.trim()) return match[1].trim()
  const custom = consoDir?.trim()
  if (custom) {
    const expanded = (custom === '~' || /^~[\\/]/.test(custom)) && home
      ? `${home.replace(/[\\/]+$/, '')}/${custom.slice(2)}`
      : custom
    return `${expanded.replace(/[\\/]+$/, '')}/data/dashboard.html`
  }
  return home ? `${home.replace(/[\\/]+$/, '')}/.conso-tokens/data/dashboard.html` : undefined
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
 * Builds candidate Node.js executable paths so GUI launches still find Node when Homebrew, Volta, fnm or nvm is not in PATH.
 * @param $ engine interface
 * @param home user home folder, if known
 * @param isWin whether the host OS is Windows
 * @returns ordered list of Node executable names or absolute paths to try
 */
async function resolveNodeCandidates($: EngineInterface, home: string | undefined, isWin: boolean): Promise<string[]> {
  const candidates: string[] = ['node']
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
 * Opens a local HTML file in the system's default browser without invoking cmd.exe (avoids & and % metacharacters)
 * and without falling back to `open` (`openvt`) on Linux.
 * @param $ engine interface
 * @param filePath absolute path to dashboard.html
 * @returns true when the OS opener exited cleanly
 */
async function openInBrowser($: EngineInterface, filePath: string): Promise<boolean> {
  const isWin = await detectWindows($, filePath)
  let commands: string[][]
  if (isWin) {
    const sysRoot = ((await orUndefined(() => $.env.get('SystemRoot'))) || 'C:\\Windows').replace(/[\\/]+$/, '')
    commands = [[`${sysRoot}\\System32\\rundll32.exe`, 'url.dll,FileProtocolHandler', filePath.replace(/\//g, '\\')]]
  } else {
    const isMac = filePath.startsWith('/Users/')
      || Boolean((await orUndefined(() => $.env.get('OSTYPE')))?.startsWith('darwin'))
      || Boolean(await orUndefined(() => $.fs.exists('/System/Library/CoreServices/Finder.app')))
    if (isMac) {
      commands = [['open', filePath]]
    } else {
      const isWsl = Boolean(await orUndefined(() => $.env.get('WSL_DISTRO_NAME')))
      commands = isWsl ? [['wslview', filePath], ['xdg-open', filePath]] : [['xdg-open', filePath]]
    }
  }

  for (const argv of commands) {
    try {
      const res = await $.process.run(argv, { timeoutMs: OPEN_TIMEOUT_MS })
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
  const args = [cliPath, 'update']

  const claudeDir = (await orUndefined(() => $.env.get('CLAUDE_CONFIG_DIR')))?.trim().replace(/[\\/]+$/, '')
  if (claudeDir && await orUndefined(() => $.fs.exists(`${claudeDir}/projects`))) {
    args.push('--logs', `${claudeDir}/projects`)
  }

  if (cfg.log !== null && cfg.log.trim()) {
    const logPath = resolveLogPath(cfg.log, needsHome(cfg.log) ? home : undefined)
    if (logPath) args.push('--quota-log', logPath)
  } else if (cfg.log !== null && claudeDir) {
    args.push('--quota-log', `${claudeDir}/sonar/quota-log.jsonl`)
  }

  if (home) {
    const cleanHome = home.replace(/[\\/]+$/, '')
    const hasGemini = Boolean(
      await orUndefined(() => $.fs.exists(`${cleanHome}/.gemini/sonar`))
      || await orUndefined(() => $.fs.exists(`${cleanHome}/.gemini/antigravity`))
      || await orUndefined(() => $.fs.exists(`${cleanHome}/.gemini/antigravity-cli`)),
    )
    if (hasGemini) args.push('--antigravity')
  }

  const nodeBins = await resolveNodeCandidates($, home, isWin)
  let res: { exitCode: number; stdout: string; stderr: string } | undefined
  let timedOut = false
  for (const bin of nodeBins) {
    const startedAt = await orUndefined(() => $.clock.now())
    try {
      res = await $.process.run([bin, ...args], { timeoutMs: UPDATE_TIMEOUT_MS })
      break
    } catch (err) {
      const endedAt = await orUndefined(() => $.clock.now())
      const elapsed = startedAt !== undefined && endedAt !== undefined ? endedAt - startedAt : 0
      const msg = err instanceof Error ? err.message : String(err ?? '')
      if (elapsed >= UPDATE_TIMEOUT_MS * 0.9 || /timed?\s*out|ETIMEDOUT/i.test(msg)) {
        timedOut = true
        break
      }
    }
  }

  if (!res) return timedOut ? { ok: false } : { ok: false, noNode: true }
  if (res.exitCode !== 0) return { ok: false }

  const consoDir = await orUndefined(() => $.env.get('CONSO_TOKENS_DIR'))
  const htmlPath = parseDashboardPath(res.stdout, home, consoDir)
  if (!htmlPath) return { ok: false }
  const opened = await openInBrowser($, htmlPath)
  return { ok: true, opened, path: htmlPath }
}

/**
 * Runs `node <plugin>/dashboard/cli.mjs update` (deduplicating concurrent clicks) and opens dashboard.html.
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
