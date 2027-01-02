/// <reference path="./mjs.d.ts" />
// Log of the session opened before the plugin (resume, app relaunched): its last answer, read in the local log or in the
// Claude Desktop record, to fill the cache without waiting for the next message.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { SonarResponse } from './types'
import { MAX_SESSION_SIZE, findLastResponse, projectFolder, recordResponse } from './session-log.mjs'
import { cfg, homeFolder, orUndefined } from './state.ts'

// The loader scan does not follow imports: each file that reads or writes an atom declares it here with the same
// plugin and key as register.tsx (state is shared by plugin + key).
const cache = atom({ plugin: 'sonar', key: 'cache' } as const, null as SonarResponse | null)
const ttl = atom({ plugin: 'sonar', key: 'ttl' } as const, null as '5m' | '1h' | null)

/** End of a big log read by tail: under the 4 MiB that $.process.run returns, and well more than one answer. */
const TAIL_BYTES = 3 * 1024 * 1024

/**
 * Fills the cache of a session opened before the plugin (resume, app relaunched).
 * @remarks
 * Turn.step has seen nothing yet, the cache would stay empty until the next message. Reads its last answer in the
 * session's local log (session-log.mjs, findLastResponse): <config folder>/projects/<project folder>/<session
 * id>.jsonl, first the folder deduced from the current folder (projectFolder), otherwise the first folder that
 * contains the id (session opened elsewhere, name of another version). Log over 4 MiB ($.fs.read does not read
 * beyond) or not found: the time alone, taken from the Claude Desktop record (readRecord); without a record,
 * empty until the next message. Fills the cache atom, and ttl when the answer wrote a lifetime. Errors: nothing.
 * @param $ engine interface
 */
export async function restoreCache($: EngineInterface) {
  if (!cfg.segments.includes('cache') || (await read($, cache))) return
  const id = await $.session.id()
  if (!/^[\w-]+$/.test(id)) return
  const conf = await orUndefined(() => $.env.get('CLAUDE_CONFIG_DIR'))
  const home = conf ? undefined : await homeFolder($)
  const base = conf || (home ? `${home}/.claude` : undefined)
  if (!base) return
  const projects = `${base.replace(/[\\/]+$/, '')}/projects`
  const statOf = (name: string) => $.fs.stat(`${projects}/${name}/${id}.jsonl`).catch(() => undefined)
  const guess = projectFolder(await $.session.cwd().catch(() => undefined))
  let name = guess
  let s = guess ? await statOf(guess) : undefined
  if (s?.kind !== 'file') {
    name = undefined
    for (const d of await $.fs.list(projects).catch(() => [])) {
      if (d.kind !== 'dir' || d.name === guess) continue
      s = await statOf(d.name)
      if (s?.kind === 'file') {
        name = d.name
        break
      }
    }
  }
  const filePath = `${projects}/${name}/${id}.jsonl`
  const found = name !== undefined && s !== undefined
  let r: ReturnType<typeof findLastResponse>
  let useRecord = false
  if (found && s!.size <= MAX_SESSION_SIZE) {
    // Small log, read in full: its answer, or nothing (no fallback to the record, vaguer, except I/O error).
    try {
      r = findLastResponse(String(await $.fs.read(filePath)))
    } catch {
      useRecord = true
    }
  } else {
    // Big log: its end by tail. Without a read answer (not found, Windows, end without answer): the record's time.
    if (found) r = await readTail($, filePath)
    useRecord = !r
  }
  if (useRecord) {
    r = await readRecord($, id).then(response => (response ? { response, ttl: undefined } : undefined), () => undefined)
  }
  // A /clear or a resume during the read: the conversation is no longer the same, we write nothing.
  if (!r || (await $.session.id()) !== id) return
  // An answer that arrived during the read wins: the write only fills a still-empty cache (update compares and
  // retries, with no window between the test and the write).
  await update($, cache, cur => cur ?? r.response)
  // A forced lifetime is already there (session.start).
  const lifetime = r.ttl
  if (lifetime) await update($, ttl, cur => cur ?? lifetime)
}

/**
 * Reads the end of a log over 4 MiB by `tail -c` (Linux, macOS).
 * @remarks
 * $.fs.read does not read part of a file, and $.process.run returns up to 4 MiB. The first line, cut, is
 * unreadable and ignored. Without tail (Windows): nothing.
 * @param $ engine interface
 * @param filePath log file path
 * @returns the last answer found in the tail, undefined if none
 */
async function readTail($: EngineInterface, filePath: string) {
  try {
    const p = await $.process.run(['tail', '-c', String(TAIL_BYTES), '--', filePath], { timeoutMs: 10_000 })
    return p.exitCode === 0 ? findLastResponse(p.stdout) : undefined
  } catch {
    return undefined
  }
}

/**
 * Falls back to the Claude Desktop record when the log is over 4 MiB or not found.
 * @remarks
 * The record (session-log.mjs, recordResponse) is at
 * %LOCALAPPDATA%/Claude-Data/claude_<id>/claude-code-sessions/<account>/<organization>/<app-side session id>.json,
 * path given by the variables the app passes to the engine. Windows only: without these variables, nothing.
 * @param $ engine interface
 * @param id session id the record must match
 * @returns the record's approximate answer, undefined if none
 */
async function readRecord($: EngineInterface, id: string) {
  const local = await orUndefined(() => $.env.get('LOCALAPPDATA'))
  const parts = [
    await orUndefined(() => $.env.get('CLAUDE_CODE_ACCOUNT_UUID')),
    await orUndefined(() => $.env.get('CLAUDE_CODE_ORGANIZATION_UUID')),
    await orUndefined(() => $.env.get('CLAUDE_CODE_HOST_SESSION_ID')),
  ]
  if (!local || !parts.every(m => m && /^[\w-]+$/.test(m))) return undefined
  const data = `${local.replace(/[\\/]+$/, '')}/Claude-Data`
  for (const d of await $.fs.list(data)) {
    if (d.kind !== 'dir' || !d.name.startsWith('claude_')) continue
    const record = `${data}/${d.name}/claude-code-sessions/${parts.join('/')}.json`
    const s = await $.fs.stat(record).catch(() => undefined)
    if (s?.kind === 'file' && s.size <= MAX_SESSION_SIZE) {
      // A record that is unreadable (locked) or does not match this session (stale folder, another account) must not
      // hide the next claude_* folder: keep looking instead of returning undefined.
      const raw = await orUndefined(() => $.fs.read(record))
      const r = raw === undefined ? undefined : recordResponse(String(raw), id, await $.clock.now())
      if (r) return r
    }
  }
  return undefined
}
