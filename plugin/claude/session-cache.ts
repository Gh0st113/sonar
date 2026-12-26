/// <reference path="./mjs.d.ts" />
// Journal de la session ouverte avant le mod (reprise, appli relancée) : sa dernière réponse, lue dans le journal
// local ou dans la fiche de Claude Desktop, pour remplir le cache sans attendre le prochain message.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { SonarResponse } from './types'
import { MAX_SESSION_SIZE, findLastResponse, projectFolder, recordResponse } from './session-log.mjs'
import { cfg, homeFolder, isTtlForced, orUndefined } from './state.ts'

// Le scan du chargeur ne suit pas les imports : chaque fichier qui lit ou écrit un atom le déclare ici avec les mêmes
// plugin et clé que register.tsx (l'état est partagé par plugin + clé).
const cache = atom({ plugin: 'sonar', key: 'cache' } as const, null as SonarResponse | null)
const ttl = atom({ plugin: 'sonar', key: 'ttl' } as const, null as '5m' | '1h' | null)

// Fin d'un gros journal lue par tail : sous les 4 Mio que $.process.run rend, et bien plus qu'une réponse.
const TAIL_BYTES = 3 * 1024 * 1024

// Session ouverte avant le mod (reprise, appli relancée) : turn.step n'a encore rien vu, le cache resterait vide jusqu'au
// prochain message. On lit sa dernière réponse dans le journal local de la session (session-log.mjs, findLastResponse) :
// <dossier de config>/projects/<dossier du projet>/<id de session>.jsonl : d'abord le dossier déduit du dossier courant
// (projectFolder), sinon le premier dossier qui contient l'id (session ouverte ailleurs, nom d'une autre version).
// Journal de plus de 4 Mio ($.fs.read ne lit pas au-delà) ou introuvable : l'heure seule, prise dans la fiche de
// Claude Desktop (readRecord) ; sans fiche, vide jusqu'au prochain message. Erreurs : rien.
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
    // Petit journal, lu en entier : sa réponse, ou rien (pas de repli sur la fiche, plus vague, sauf erreur I/O).
    try {
      r = findLastResponse(String(await $.fs.read(filePath)))
    } catch {
      useRecord = true
    }
  } else {
    // Gros journal : sa fin par tail. Sans réponse lue (introuvable, Windows, fin sans réponse) : l'heure de la fiche.
    if (found) r = await readTail($, filePath)
    useRecord = !r
  }
  if (useRecord) {
    r = await readRecord($, id).then(response => (response ? { response, ttl: undefined } : undefined), () => undefined)
  }
  // Un /clear ou une reprise pendant la lecture : la conversation n'est plus la même, on n'écrit rien.
  if (!r || (await $.session.id()) !== id) return
  // Une réponse arrivée pendant la lecture l'emporte : l'écriture ne remplit qu'un cache encore vide (update compare
  // et réessaie, sans fenêtre entre le test et l'écriture).
  await update($, cache, cur => cur ?? r.response)
  const lifetime = r.ttl
  if (lifetime && !(await isTtlForced($))) await update($, ttl, cur => cur ?? lifetime)
}

// Journal de plus de 4 Mio : sa fin par `tail -c` (Linux, macOS ; $.fs.read ne lit pas une partie de fichier, et
// $.process.run rend jusqu'à 4 Mio). La première ligne, coupée, est illisible et ignorée. Sans tail (Windows) : rien.
async function readTail($: EngineInterface, filePath: string) {
  try {
    const p = await $.process.run(['tail', '-c', String(TAIL_BYTES), '--', filePath], { timeoutMs: 10_000 })
    return p.exitCode === 0 ? findLastResponse(p.stdout) : undefined
  } catch {
    return undefined
  }
}

// Journal de plus de 4 Mio ou introuvable : la fiche de la session chez Claude Desktop (session-log.mjs, recordResponse),
// %LOCALAPPDATA%/Claude-Data/claude_*/claude-code-sessions/<compte>/<organisation>/<id de la session côté appli>.json,
// chemin donné par les variables que l'appli passe au moteur. Windows seulement : sans ces variables, rien.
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
    if (s?.kind === 'file' && s.size <= MAX_SESSION_SIZE) return recordResponse(String(await $.fs.read(record)), id, await $.clock.now())
  }
  return undefined
}
