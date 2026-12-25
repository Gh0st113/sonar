/// <reference path="./mjs.d.ts" />
// Mod « sonar » : la status line du terminal, pour l'onglet Code de Claude Desktop.
// N'ajoute aucun token : il lit les chiffres que le moteur a déjà (session.measure, turn.step) et git en local.
// Ne répète pas ce que Claude Code affiche déjà (contexte, % des 5 h) : le pied ne garde que l'essentiel,
// le bandeau (option) et le panneau de /sonar montrent le détail en jauges.
// Rien de propre à un abonnement : un chiffre que le moteur n'a pas (quotas hors abonnement, coût) n'est pas affiché,
// et seuils, langue, segments et branches protégées sont des options du plugin. Logique pure (testée) : ../core/.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderInput, SessionRateLimit, Timer } from 'claude-code'

import type { SonarRepo, SonarUsage, SonarResponse } from './types'
import { TTL, inferTtl } from '../core/cache.mjs'
import { hostLanguage, parseCommand, readConfig, systemLocale } from '../core/config.mjs'
import { PALETTE, bars, gaugeColor } from '../core/gauge.mjs'
import { parseGitStatus, repoNameOf } from '../core/git.mjs'
import { needsHome, archivePathOf, resolveLogPath, readingKey, takeReading } from '../core/quota-log.mjs'
import { freshQuotas, keptQuotas } from '../core/quotas.mjs'
import { textsFor } from '../core/texts.mjs'
import { FOOTER_KEYS, SEP, SEP_FOOTER, footerItems, gauges, toText } from '../core/view.mjs'
import { updateLog } from './quota-log.mjs'
import { MAX_SESSION_SIZE, findLastResponse, projectFolder, recordResponse } from './session-log.mjs'

// Plan du fichier : état (atoms, puis variables du module) → constantes → lectures (mesure, relevés, journal de la
// session, fiche) → calcul de ce qui s'affiche → git et minuterie → dessins → choix de l'utilisateur → register (événements du moteur).

// ——— État ———
// Deux mémoires : les atoms valent pour la session (une écriture redessine ce qui les lit) ; $.store garde entre les
// sessions les clés 'bandeau' et 'ttl' (choix de /sonar) et 'releve' (KEPT_KEY). L'atom et la clé du store d'un
// même choix (bannerChoice et 'bandeau', ttl) : l'atom est la valeur en cours, le store le choix à reprendre à la session suivante.
const usage = atom({ plugin: 'sonar', key: 'usage' } as const, null as SonarUsage | null)
const cache = atom({ plugin: 'sonar', key: 'cache' } as const, null as SonarResponse | null)
const repoState = atom({ plugin: 'sonar', key: 'repo' } as const, null as SonarRepo | null)
const model = atom({ plugin: 'sonar', key: 'model' } as const, null as string | null)
const ttl = atom({ plugin: 'sonar', key: 'ttl' } as const, null as '5m' | '1h' | null)
// Bandeau choisi par /sonar (null : l'option du plugin décide).
const bannerChoice = atom({ plugin: 'sonar', key: 'banner' } as const, null as boolean | null)
const hidden = atom({ plugin: 'sonar', key: 'hidden' } as const, false)
const tick = atom({ plugin: 'sonar', key: 'tick' } as const, 0)

// Ce que view.mjs renvoie pour le pied (footerItems) et le détail (gauges).
// `kept` : quota tiré du dernier relevé gardé (session froide), dessiné pâle.
type Item = { key: string; label: string; value: string; detail?: string; level: 'ok' | 'warn' | 'alert'; part?: number; elapsed?: number; kept?: boolean }
type Ui = ReturnType<EngineInterface['ui']['resolve']>

// Variables du module : repartent de zéro à un rechargement (register et session.start sont rejoués).
// `cfg` (réglages) et `txt` (textes dans leur langue) sont relus par register, puis par session.start si la langue du
// système diffère de celle d'Intl (configure).
let cfg = readConfig()
let txt = textsFor(cfg.language)
let timer: Timer | undefined
let lastGitAt = 0
let gitRunning = false
// Journal des relevés de quota : chemin résolu une fois, dernier relevé connu, écritures à la file (jamais deux à la fois).
let logFilePath: string | undefined
let lastKey = ''
let pendingWrite: Promise<unknown> = Promise.resolve()
// Compte de la session (donné par l'appli de bureau, jamais affiché) : il signe le relevé gardé (KEPT_KEY).
let account: string | undefined

// ——— Constantes ———
const PANE = 'sonar'
// Dernier relevé gardé dans le store (session froide, issue #33). Cette clé, 'bandeau' et le champ `compte` restent en
// français : ils sont déjà enregistrés chez les utilisateurs.
const KEPT_KEY = 'releve'
const GIT_TIMEOUT_MS = 3000
const GIT_INTERVAL_MS = 5000
// Fin d'un gros journal lue par tail : sous les 4 Mio que $.process.run rend, et bien plus qu'une réponse.
const TAIL_BYTES = 3 * 1024 * 1024

// Couleurs. Trois tables, de la plus concrète à la plus abstraite :
// - `PALETTE` (gauge.mjs) : les hex des jauges (bureau, VS Code), une seule couleur par jauge pour la barre et la valeur ;
// - `GAUGE_THEME` : au terminal, sans hex garanti, la clé de thème la plus proche de chaque teinte (`claude`, l'orange
//   rouille, pour l'orange sanguin) ;
// - `LEVEL_THEME` : hors jauge colorée (pied, branche, cache froid), la clé de thème d'un niveau hors norme.
const GAUGE_THEME: Record<string, string> = {
  [PALETTE.time]: 'suggestion', [PALETTE.spare]: 'success', [PALETTE.ahead]: 'warning', [PALETTE.alert]: 'error', [PALETTE.cache]: 'claude',
}
const LEVEL_THEME = { warn: 'warning', alert: 'error' } as const
// Le Svg est dessiné comme une image : pas de couleurs du thème, un gris lisible sur fond clair comme sombre.
const GREY = '#888'
// Dessin d'une jauge (gaugeSvg) : large et sans viewBox, ses rectangles en %.
const GAUGE = { width: 2000, height: 8 }

// ——— Lectures : mesure, relevés, journal de la session, fiche ———

// Une lecture qui ne doit rien casser, que le moteur lève l'erreur tout de suite ou par la promesse : undefined.
const orUndefined = <T,>(f: () => Promise<T>) => Promise.resolve().then(f).catch(() => undefined)

// Durée du cache forcée par « /sonar ttl 5m|1h » (gardée dans le store) : aucune déduction ne la remplace.
const isTtlForced = async ($: EngineInterface) => (await orUndefined(() => $.store.get('ttl'))) !== undefined

function hostLocale(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale ?? ''
  } catch {
    return ''
  }
}

// Données partielles tolérées (passerelle, hôte qui omet un champ).
// Le contexte n'est pas gardé : Claude Code l'affiche déjà.
// `at` : heure de la mesure (une session silencieuse la compare au relevé gardé, issue #35).
const toUsage = (u: { rateLimits?: SessionRateLimit[]; cost?: { usd: number } }, at?: number): SonarUsage => ({
  quotas: (u.rateLimits ?? []).map(q => ({ kind: q.kind, percentUsed: q.percentUsed, resetsAt: q.resetsAt })),
  cost: u.cost?.usd,
  at,
})

// Dossier personnel : USERPROFILE sous Windows, HOME ailleurs.
const homeFolder = async ($: EngineInterface) =>
  (await orUndefined(() => $.env.get('USERPROFILE'))) || (await orUndefined(() => $.env.get('HOME')))

async function resolveLog($: EngineInterface): Promise<string | undefined> {
  if (cfg.log === null) return undefined
  const home = needsHome(cfg.log) ? await homeFolder($) : undefined
  logFilePath ??= resolveLogPath(cfg.log, home)
  return logFilePath
}

// Relevé de quota (option quotaLog) : une ligne ajoutée au journal quand un % ou une heure de remise change.
// Jamais attendu par l'affichage ; erreurs avalées. Le fichier est relu juste avant d'écrire : deux sessions ouvertes
// qui voient le même changement ne l'écrivent qu'une fois (sauf écritures à la même milliseconde, sans verrou possible).
// `r` : le relevé de la mesure (session.measure le calcule une fois pour journaliser et garder).
type Reading = NonNullable<ReturnType<typeof takeReading>>
function logReading($: EngineInterface, r: Reading, now: number) {
  if (cfg.log === null) return
  // L'heure du relevé est celle de la mesure (`now`), pas celle où la file arrive à l'écriture.
  pendingWrite = pendingWrite.then(async () => {
    if (readingKey(r) === lastKey) return
    const filePath = await resolveLog($)
    if (!filePath) return
    const change = updateLog((await $.fs.exists(filePath)) ? String(await $.fs.read(filePath)) : '', r)
    // $.fs lit et écrit au plus 4 Mio : un journal plein part en archive à côté.
    if (change?.archive !== undefined) await $.fs.write(archivePathOf(filePath, now), change.archive)
    if (change) await $.fs.write(filePath, change.text)
    lastKey = readingKey(r)
  }).catch(() => undefined)
}

// Le relevé vif est gardé dans le store (pour tous, journal ou non) : une session neuve le ressortira comme minimum tant
// que le moteur n'a rien (quotas.mjs, keptQuotas). La valeur vive l'écrase toujours, même plus basse. Plusieurs
// sessions : la dernière écriture gagne, sans verrou (au pire un relevé un peu plus vieux, affiché avec son âge).
// Réécrit à chaque mesure, même chiffres : l'âge affiché est celui de la dernière lecture, pas du dernier changement.
// Une session qui ne connaît pas son compte (terminal) n'écrase pas un relevé qui en porte un : il pourrait être d'un
// autre compte, et la protection « autre compte » sauterait.
function keepReading($: EngineInterface, r: Reading) {
  void (async () => {
    if (!account) {
      const before = await $.store.get(KEPT_KEY) as { compte?: unknown } | undefined
      if (before?.compte) return
    }
    await $.store.set(KEPT_KEY, account ? { ...r, compte: account } : r)
  })().catch(() => undefined)
}

// Session ouverte avant le mod (reprise, appli relancée) : turn.step n'a encore rien vu, le cache resterait vide jusqu'au
// prochain message. On lit sa dernière réponse dans le journal local de la session (session-log.mjs, findLastResponse) :
// <dossier de config>/projects/<dossier du projet>/<id de session>.jsonl : d'abord le dossier déduit du dossier courant
// (projectFolder), sinon le premier dossier qui contient l'id (session ouverte ailleurs, nom d'une autre version).
// Journal de plus de 4 Mio ($.fs.read ne lit pas au-delà) ou introuvable : l'heure seule, prise dans la fiche de
// Claude Desktop (readRecord) ; sans fiche, vide jusqu'au prochain message. Erreurs : rien.
async function restoreCache($: EngineInterface) {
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

// ——— Calcul de ce qui s'affiche ———

// Le choix de /sonar (gardé dans le store) l'emporte sur l'option du plugin.
async function isBannerOn($: EngineInterface): Promise<boolean> {
  return (await read($, bannerChoice)) ?? cfg.banner
}

// Ce que le sonar sait à l'instant (`d`), pour view.mjs : `currentFooter` en tire le minimum (le pied ; sans le cache quand
// le bandeau le montre), `currentGauges` tout le détail. Chaque dessin ne demande que ce qu'il montre.
async function currentData($: EngineInterface) {
  const m = await read($, usage)
  const lifetime = await read($, ttl)
  const now = await $.clock.now()
  // Rien du moteur (session froide) : le dernier relevé gardé, revérifié à chaque dessin (une fenêtre se remet en route).
  // Valeur vive : remplacée fenêtre par fenêtre par un relevé plus récent d'une autre session (issue #35).
  const kept = await orUndefined(() => $.store.get(KEPT_KEY))
  const quotas = m?.quotas.length ? freshQuotas(m.quotas, m.at, kept, now, account) : keptQuotas(kept, now, account)
  const d = {
    quotas,
    cost: m?.cost,
    cache: (await read($, cache)) ?? undefined,
    ttlMs: lifetime ? TTL[lifetime] : undefined,
    model: (await read($, model)) ?? undefined,
    repo: (await read($, repoState)) ?? undefined,
  }
  return { d, now }
}
async function currentFooter($: EngineInterface, withoutRepo: boolean): Promise<Item[]> {
  const { d, now } = await currentData($)
  return footerItems(d, now, cfg, { withoutCache: await isBannerOn($), withoutRepo })
}
async function currentGauges($: EngineInterface): Promise<Item[]> {
  const { d, now } = await currentData($)
  return gauges(d, now, cfg)
}

// ——— Git et minuterie ———

// Git lancé hors du dessin, au plus toutes les 5 s ; en cas d'échec la dernière valeur reste.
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
  } catch { /* git absent ou trop lent : on garde la dernière valeur */ } finally {
    gitRunning = false
  }
}

// Git en fond : inutile tant que la session ne s'affiche que sur le bureau, panneau fermé (la branche n'y est pas au pied).
async function maintainRepo($: EngineInterface) {
  const unneeded = await orUndefined(async () =>
    (await $.session.surfaces()).every(s => s === 'desktop') && !(await $.ui.panes()).some(p => p.id === PANE))
  // Oubliée plutôt que périmée : le panneau ne doit pas montrer la branche d'il y a des heures.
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
  })
}

// ——— Dessins : ligne de texte, jauge, bandeau ———

// Une ligne : étiquette pâle et petite, valeur nette aux chiffres alignés (colorée seulement hors norme), détail pâle.
// Un seul Text parent : des Text côte à côte dans un Box se partageaient la largeur et, la fenêtre étroite,
// chacun passait à la ligne dans sa colonne (vu le 28/10). Pas de dimColor sur le parent : les enfants en hériteraient.
// `sep` : sur le bureau, le texte est dessiné comme du HTML et des espaces à la suite n'en font qu'un (vu le 28/10) :
// on y sépare par un espace cadratin, qui ne se fond pas.
// Valeur d'une jauge : la couleur de sa barre (`gaugeColor`), en hex là où la jauge est dessinée, sinon (terminal) la clé de
// thème la plus proche ; les autres éléments (pied, branche, cache froid) gardent les couleurs du thème.
function phrase(u: Ui, els: Item[], sep = SEP, hex = false) {
  const { Text } = u
  const colorOf = (el: Item) => {
    const c = gaugeColor(el)
    if (c) return hex ? c : GAUGE_THEME[c]
    return el.level === 'ok' ? undefined : LEVEL_THEME[el.level]
  }
  return (
    <Text>
      {els.flatMap((el, i) => {
        const c = colorOf(el)
        return [
          <Text key={`${el.key}-e`} dimColor size="caption">{`${i > 0 ? sep : ''}${el.label ? `${el.label} ` : ''}`}</Text>,
          <Text key={`${el.key}-v`} weight="medium" tabular {...(c ? { color: c } : {})} {...(el.kept ? { dimColor: true } : {})}>{el.value}</Text>,
          ...(el.detail ? [<Text key={`${el.key}-d`} dimColor size="caption">{` (${el.detail})`}</Text>] : []),
        ]
      })}
    </Text>
  )
}

// Jauge : la piste, et par-dessus les barres de gauge.mjs (longueurs et couleurs) ; un relevé gardé est à demi-teinte.
// Largeur : le dessin est large (`width` px) et sans viewBox, ses rectangles en % ; sans `width`, l'appli le borne à la
// place de sa colonne, et les % se calculent sur la largeur dessinée (coins ronds non déformés).
function gaugeSvg(el: Item) {
  const { width: W, height: H } = GAUGE
  const rect = (w: number, fill: string, extra = '') => `<rect y="1" width="${w}%" height="${H - 2}" rx="3" fill="${fill}"${extra}/>`
  const drawing = rect(100, GREY, ' fill-opacity="0.25"') + bars(el).map(([w, col]: [number, string]) => rect(w, col)).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${el.kept ? `<g opacity="0.5">${drawing}</g>` : drawing}</svg>`
}

// Le Svg là où la surface le dessine : jamais sur le terminal (le kit y laisse la clé, l'appli n'en dessine rien).
const svgOf = (u: Ui, surface: string) => (surface !== 'terminal' && 'Svg' in u ? u.Svg : undefined)

// Un élément du bandeau ou du panneau : sa ligne, et dessous sa jauge là où le Svg existe (pas sur le terminal).
// `column` (bandeau) : chaque élément part d'un peu moins d'un tiers de la rangée et grandit pour la remplir ; sous
// `minWidth`, la rangée passe à la ligne. La barre est posée en bas de sa colonne : un texte sur deux lignes ne la décale
// pas (les colonnes d'une rangée ont la même hauteur, `stretch`). Dans le panneau, la jauge prend sa largeur.
const COLUMN = { width: '30%', flexGrow: 1, minWidth: 24, justifyContent: 'space-between' } as const
function block(u: Ui, el: Item, Svg: ReturnType<typeof svgOf>, column = false) {
  const { Box } = u
  return (
    <Box key={el.key} flexDirection="column" {...(column ? COLUMN : {})}>
      {phrase(u, [el], SEP, Boolean(Svg))}
      {Svg && el.part !== undefined ? <Svg source={gaugeSvg(el)} alt={`${el.label} ${el.value}`} height={GAUGE.height} /> : null}
    </Box>
  )
}

// Bandeau : les jauges côte à côte (elles passent à la ligne si la place manque) ; sur le terminal, une ligne de texte.
// Branche et coût n'y sont pas : le pied ou l'appli les montre.
async function drawBanner($: EngineInterface, e: RenderInput) {
  const js = (await currentGauges($)).filter(el => !FOOTER_KEYS.includes(el.key))
  if (js.length === 0) return undefined
  const u = $.ui.resolve(e)
  const Svg = svgOf(u, e.surface)
  if (!Svg) return phrase(u, js)
  const { Box, Button } = u
  const desktop = e.surface === 'desktop'
  const gauges = <Box flexDirection="row" flexWrap="wrap" alignItems="stretch" {...(desktop ? { flexGrow: 1, flexShrink: 1, minWidth: 0 } : {})} columnGap={3} rowGap={1}>{js.map(el => block(u, el, Svg, true))}</Box>
  // La croix (issue #37), sur le bureau seulement : en haut à droite, loin de la saisie juste dessous, à part des jauges
  // (elles se partagent le reste de la rangée et passent à la ligne sans elle). Le libellé est le glyphe « × » lui-même :
  // l'appli de bureau dessine toujours le libellé, ni `role="dismiss"` ni des enfants n'y changent rien (vu le 28/11 :
  // « Fermer le bandeau » écrit en toutes lettres, une colonne de plus). `minWidth={0}` : à côté de la croix, la rangée des jauges
  // rétrécit au lieu de garder la largeur de ses dessins (2000 px).
  if (!desktop) return gauges
  return (
    <Box flexDirection="row" alignItems="flex-start" columnGap={2}>
      {gauges}
      <Button key="close" label="×" plain dimColor onPress={async () => {
        // Une écriture refusée : le bandeau reste, sans toast (rien d'annoncé qui ne soit fait).
        try {
          await setBanner($, false)
        } catch {
          return
        }
        $.ui.toast(txt.bannerClosed)
      }} />
    </Box>
  )
}

// ——— Choix de l'utilisateur et notes de /sonar ———

// Bandeau retiré, par « /sonar bandeau off » ou par sa croix : choix gardé dans le store, pour les sessions suivantes.
// Le store d'abord : s'il refuse, rien ne change à l'écran (pas de bandeau fermé qui reviendrait à la session suivante).
async function setBanner($: EngineInterface, on: boolean) {
  await $.store.set('bandeau', on)
  await update($, bannerChoice, () => on)
  await update($, hidden, () => false)
}

// Sous le détail (panneau ou réponse de /sonar) : bandeau ou non, durée du cache, fichier des relevés.
async function notes($: EngineInterface) {
  const state = txt.state(await isBannerOn($), (await read($, ttl)) ?? undefined, await isTtlForced($))
  return cfg.log === null ? state : `${state}\n${txt.log(await resolveLog($).catch(() => undefined))}`
}

// Réglages et textes, dans la langue donnée (Intl, ou celle du système en terminal) : `cfg` et `txt` ensemble.
function configure(options: Parameters<Register>[1], locale: string) {
  cfg = readConfig(options, locale)
  txt = textsFor(cfg.language)
}

// ——— Événements du moteur ———

export const register: Register = (on, options) => {
  configure(options, hostLocale())

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    try {
      // Linux, macOS en terminal : la langue est dans LC_ALL / LC_MESSAGES / LANG, Intl y répond en-US (hostLanguage).
      // Une variable refusée ou absente ne doit rien casser, que le moteur lève l'erreur tout de suite ou par la promesse.
      const system = systemLocale(
        await orUndefined(() => $.env.get('LC_ALL')),
        await orUndefined(() => $.env.get('LC_MESSAGES')),
        await orUndefined(() => $.env.get('LANG')),
      )
      const intl = hostLocale()
      const language = hostLanguage(intl, system)
      if (language !== intl) configure(options, language)
      // Le menu ne propose pas de sous-commandes : `argumentHint` les rappelle en gris après le nom.
      await $.command.register({
        name: 'sonar',
        description: cfg.language === 'fr' ? 'Sonar : détail complet, bandeau, durée du cache, masquer / afficher' : 'Sonar: full detail, banner, cache lifetime, hide / show',
        argumentHint: cfg.language === 'fr' ? '[bandeau | bandeau off | ttl [5m|1h|auto] | masquer | afficher]' : '[banner | banner off | ttl [5m|1h|auto] | hide | show]',
      })
      // Le choix de /sonar bandeau, gardé d'une session à l'autre. L'emplacement des versions d'avant la 0.8.0 n'est plus
      // lu depuis la 0.9.0 : sans choix gardé, l'option du plugin décide.
      const kept = await orUndefined(() => $.store.get('bandeau'))
      await update($, bannerChoice, () => (typeof kept === 'boolean' ? kept : null))
      const keptTtl = await orUndefined(() => $.store.get('ttl'))
      await update($, ttl, () => (keptTtl === '5m' || keptTtl === '1h' ? keptTtl : null))
      await update($, hidden, () => false)
      await update($, cache, () => null)
      await update($, model, () => null)
      await update($, repoState, () => null)
      lastGitAt = 0
      logFilePath = undefined
      lastKey = ''
      const id = await orUndefined(() => $.env.get('CLAUDE_CODE_ACCOUNT_UUID'))
      account = id && /^[\w-]+$/.test(id) ? id : undefined
      await update($, usage, () => null)
      const u = await $.session.usage().catch(() => undefined)
      if (u) {
        // Quotas de la dernière réponse de la session (peut-être d'il y a des heures), pas une mesure neuve : sans heure,
        // ni gardés ni journalisés, ils cèdent à tout relevé valide du store (freshQuotas).
        const m = toUsage(u)
        await update($, usage, () => m)
      }
      startTimer($)
      // Lecture du journal de la session à côté : elle ne retarde pas le démarrage.
      void restoreCache($).catch(() => undefined)
      await maintainRepo($)
    } catch { /* le sonar ne bloque jamais le démarrage */ }
    return r
  }).catch(($, e, next) => next(e))

  on('session.measure', async ($, e, next) => {
    try {
      const now = await $.clock.now()
      const m = toUsage(e, now)
      await update($, usage, () => m)
      // Un relevé par mesure, daté de la mesure : la session ne prend jamais son propre relevé pour un plus récent
      // (freshQuotas). Sans quota (hors abonnement), rien à journaliser ni à garder.
      const r = takeReading(m.quotas, now)
      if (r) {
        logReading($, r, now)
        keepReading($, r)
      }
    } catch { /* idem */ }
    return next(e)
  }).catch(($, e, next) => next(e))

  // Chaque requête du fil principal : ce qu'elle a lu / écrit dans le cache. Les sous-agents ont leur propre cache.
  on('turn.step', async function* ($, e, next) {
    // Rien avant `next` ne doit pouvoir échouer : c'est la requête du modèle qui passe ici.
    const start = await $.clock.now().catch(() => undefined)
    const r = yield* next(e)
    try {
      if (e.agentId === undefined && r.usage && r.usage.model !== '<synthetic>') {
        const before = await read($, cache)
        // Le cache est lu / prolongé à l'envoi de la requête : c'est de là que court sa durée de vie.
        const after: SonarResponse = {
          at: start ?? await $.clock.now(),
          read: r.usage.cache_read_input_tokens,
          written: r.usage.cache_creation_input_tokens,
          fresh: r.usage.input_tokens,
          model: r.usage.model,
        }
        // Seule la 1re requête d'un tour suit un vrai silence : c'est elle qui renseigne sur la durée de vie.
        if (e.index === 0 && start !== undefined && !(await isTtlForced($))) {
          const inferred = inferTtl(before ?? undefined, after)
          if (inferred) await update($, ttl, () => inferred)
        }
        await update($, cache, () => after)
        await update($, model, () => r.usage!.model)
      }
    } catch { /* idem */ }
    return r
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined) {
      // git peut prendre jusqu'à 3 s : on ne fait pas attendre la fin du tour.
      void maintainRepo($).catch(() => undefined)
    }
    return r
  }).catch(($, e, next) => next(e))

  // Changement de modèle : le moteur dit lui-même la durée de vie du cache.
  on('classic.PostModelSwitch', async ($, e, next) => {
    try {
      await update($, model, () => e.to_model)
      if (!(await isTtlForced($))) await update($, ttl, () => e.cache_ttl)
    } catch { /* idem */ }
    return next(e)
  }).catch(($, e, next) => next(e))

  // Après une compaction, l'ancien cache ne sert plus : la prochaine réponse le réécrit.
  on('classic.PostCompact', async ($, e, next) => {
    await update($, cache, () => null).catch(() => undefined)
    return next(e)
  }).catch(($, e, next) => next(e))

  // Fin de conversation (/clear, reprise d'une autre, sortie) : plus de contexte ni de cache.
  // Après un /clear aucun session.start ne suit : la prochaine mesure remplira de nouveau.
  on('session.end', async ($, e, next) => {
    await update($, cache, () => null).catch(() => undefined)
    await update($, usage, () => null).catch(() => undefined)
    await update($, model, () => null).catch(() => undefined)
    if (!(await isTtlForced($))) await update($, ttl, () => null).catch(() => undefined)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'sonar' }, async ($, e) => {
    const c = parseCommand(e.args)
    if (c.error !== undefined) return { text: `${txt.unknown(c.error)}\n${txt.help}` }
    if (c.help) {
      // Le détail complet va dans le panneau ; s'il ne peut pas s'ouvrir, il est écrit ici, une ligne par élément.
      const opened = await $.ui.open({ id: PANE, title: 'Sonar' }).then(r => r.isPlaced, () => false)
      // Le panneau se complète quand git a répondu ; une réponse en texte, elle, l'attend.
      const git = refreshRepo($).catch(() => undefined)
      if (!opened) await git
      const detail = opened ? '' : toText(await currentGauges($), '\n') || txt.empty
      return { text: `${detail ? `${detail}\n` : ''}${await notes($)}\n${txt.help}` }
    }
    // parseCommand rend `drawBanner` en booléen : true pour « bandeau » ou « bandeau on », false pour « bandeau off ».
    if (c.banner !== undefined) {
      // Une écriture refusée : rien ne change à l'écran (comme le bouton ×), ni dans la réponse.
      try {
        await setBanner($, c.banner)
      } catch {
        return { text: await notes($) }
      }
      return { text: c.banner ? txt.bannerAdded : txt.bannerRemoved }
    }
    // Forcée seulement si c'est la durée gardée : une autre session a pu en garder une depuis.
    if (c.showTtl) return { text: await read($, ttl).then(async t => txt.ttlState(t ?? undefined, t === (await orUndefined(() => $.store.get('ttl'))))) }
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
  })

  // ——— Dessins ———
  // Chaque dessin lit `tick` : la minuterie le fait avancer, ce qui redessine comptes à rebours et cache.

  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    // Le pied, toujours là et court (view.mjs, footerItems) : cas normal « 🔥 2,40 $ », et « · ⎇ master » hors du bureau.
    if (await read($, hidden)) return next(e)
    await read($, tick)
    const footer = await currentFooter($, e.surface === 'desktop')
    if (footer.length === 0) return next(e)
    // L'appli de bureau ne dessine pas les `modes` ajoutés (essai du 27/10) : on y dessine notre propre arbre,
    // les modes natifs devant, joints comme le moteur le fait.
    if (e.surface === 'desktop') {
      const u = $.ui.resolve(e)
      const { Text } = u
      const native = e.props.modes.join(' & ')
      return <Text>{native ? <Text dimColor>{`${native} & `}</Text> : null}{phrase(u, footer, SEP_FOOTER)}</Text>
    }
    return next({ ...e, props: { ...e.props, modes: [...e.props.modes, toText(footer, SEP_FOOTER)] } })
  }).catch(($, e, next) => next(e))

  // Bandeau : seulement s'il est activé ; sinon la zone reste au moteur, sans cadre vide.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await isBannerOn($)) || (await read($, hidden))) return next(e)
    await read($, tick)
    const view = await drawBanner($, e)
    if (!view) return next(e)
    const { Box } = $.ui.resolve(e)
    // Les autres mods de la zone (la ligne 🐋 de baleine…) sont dessinés par next : sans lui, sonar les effaçait (07/11).
    // Une erreur plus bas ne doit pas emporter les jauges.
    let below = null
    try {
      below = await next(e)
    } catch { /* les jauges restent */ }
    return <Box flexDirection="column">{view}{below ?? null}</Box>
  }).catch(($, e, next) => next(e))

  // Panneau ouvert par /sonar : tout le détail, jauges comprises sur le bureau ; fermé par sa croix.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    await read($, tick)
    const js = await currentGauges($)
    const u = $.ui.resolve(e)
    const { Box, Text } = u
    return (
      <Box flexDirection="column" rowGap={1}>
        {js.length > 0 ? js.map(el => block(u, el, svgOf(u, e.surface))) : <Text dimColor>{txt.empty}</Text>}
        <Text dimColor size="caption">{await notes($)}</Text>
      </Box>
    )
  }).catch(($, e, next) => next(e))
}
