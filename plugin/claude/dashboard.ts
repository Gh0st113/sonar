/// <reference path="./mjs.d.ts" />
// Runs the bundled conso-tokens pipeline (plugin/dashboard/cli.mjs update) via Node.js and opens the generated
// self-contained dashboard.html in the default browser.
import type { EngineInterface } from 'claude-code'

import { needsHome, resolveLogPath } from '../core/quota-log.mjs'
import { cfg, homeFolder, orUndefined } from './state.ts'

const UPDATE_TIMEOUT_MS = 120_000
const OPEN_TIMEOUT_MS = 5_000

/**
 * Converts a file:// URL into a local filesystem path without Node built-ins.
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
 * Extracts the generated dashboard.html path from exporter stdout, falling back to ~/.conso-tokens/data/dashboard.html.
 * @param stdout output of `cli.mjs update`
 * @param home user home folder, if known
 * @returns path to dashboard.html, undefined if neither is available
 */
function parseDashboardPath(stdout: string, home: string | undefined): string | undefined {
  const match = /^dashboard -> (.+)$/m.exec(stdout)
  if (match?.[1]?.trim()) return match[1].trim()
  return home ? `${home.replace(/[\\/]+$/, '')}/.conso-tokens/data/dashboard.html` : undefined
}

/**
 * Opens a local HTML file in the system's default browser via $.process.run.
 * @param $ engine interface
 * @param filePath absolute path to dashboard.html
 * @returns true when the OS opener exited cleanly
 */
async function openInBrowser($: EngineInterface, filePath: string): Promise<boolean> {
  const isWin = /^[A-Za-z]:[\\/]/.test(filePath)
    || Boolean(await orUndefined(() => $.env.get('USERPROFILE')) && !(await orUndefined(() => $.env.get('HOME'))))
  const commands: string[][] = isWin
    ? [['cmd', '/c', 'start', '', filePath.replace(/\//g, '\\')]]
    : filePath.startsWith('/Users/')
      ? [['open', filePath], ['xdg-open', filePath]]
      : [['xdg-open', filePath], ['open', filePath]]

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
 * Runs `node <plugin>/dashboard/cli.mjs update` to build the self-contained dashboard.html and opens it in the browser.
 * @param $ engine interface
 * @returns result indicating whether dashboard.html was generated and opened
 */
export async function openDashboard($: EngineInterface): Promise<DashboardResult> {
  const cliPath = await resolveDashboardCli($)
  if (!cliPath) return { ok: false }

  const home = await homeFolder($)
  const argv = ['node', cliPath, 'update']
  if (cfg.log !== null && cfg.log.trim()) {
    const logPath = resolveLogPath(cfg.log, needsHome(cfg.log) ? home : undefined)
    if (logPath) argv.push('--quota-log', logPath)
  }

  let res: { exitCode: number; stdout: string; stderr: string }
  try {
    res = await $.process.run(argv, { timeoutMs: UPDATE_TIMEOUT_MS })
  } catch {
    return { ok: false, noNode: true }
  }
  if (res.exitCode !== 0) return { ok: false }

  const htmlPath = parseDashboardPath(res.stdout, home)
  if (!htmlPath) return { ok: false }
  const opened = await openInBrowser($, htmlPath)
  return { ok: true, opened, path: htmlPath }
}
