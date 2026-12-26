/// <reference path="./mjs.d.ts" />
// Mod « sonar » : la status line du terminal, pour l'onglet Code de Claude Desktop.
// N'ajoute aucun token : il lit les chiffres que le moteur a déjà (session.measure, turn.step) et git en local.
// Ne répète pas ce que Claude Code affiche déjà (contexte, % des 5 h) : le pied ne garde que l'essentiel,
// le bandeau (option) et le panneau de /sonar montrent le détail en jauges.
// Rien de propre à un abonnement : un chiffre que le moteur n'a pas (quotas hors abonnement, coût) n'est pas affiché,
// et seuils, langue, segments et branches protégées sont des options du plugin. Logique pure (testée) : ../core/.
//
// Fichiers voisins : state.ts (réglages, textes, compte, petites lectures), session-cache.ts (journal de la session
// ouverte avant le mod), draw.tsx (calcul de ce qui s'affiche et dessins).
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Hook, Register, SessionRateLimit, StreamHook, Timer } from 'claude-code'

import type { SonarRepo, SonarUsage, SonarResponse } from './types'
import { inferTtl } from '../core/cache.mjs'
import { hostLanguage, parseCommand, systemLocale } from '../core/config.mjs'
import { parseGitStatus, repoNameOf } from '../core/git.mjs'
import { needsHome, archivePathOf, resolveLogPath, readingKey, takeReading } from '../core/quota-log.mjs'
import { SEP_FOOTER, toText } from '../core/view.mjs'
import { updateLog } from './quota-log.mjs'
import { KEPT_KEY, account, cfg, configure, homeFolder, isTtlForced, orUndefined, setAccount, txt } from './state.ts'
import { restoreCache } from './session-cache.ts'
import { block, currentFooter, currentGauges, drawBanner, isBannerOn, phrase, setBanner, svgOf } from './draw.tsx'

// Plan du fichier : état (atoms, puis variables du module) → constantes → lectures (mesure, relevés) → git et
// minuterie → notes de /sonar → gestionnaires nommés → register (événements du moteur).

// ——— État ———
// Deux mémoires : les atoms valent pour la session (une écriture redessine ce qui les lit) ; $.store garde entre les
// sessions les clés 'bandeau' et 'ttl' (choix de /sonar) et 'releve' (KEPT_KEY). L'atom et la clé du store d'un
// même choix (bannerChoice et 'bandeau', ttl) : l'atom est la valeur en cours, le store le choix à reprendre à la session suivante.
// Le scan du chargeur ne suit pas les imports : chaque fichier qui lit ou écrit un atom le déclare avec les mêmes
// plugin et clé (l'état est partagé par plugin + clé) ; draw.tsx et session-cache.ts ont les leurs.
const usage = atom({ plugin: 'sonar', key: 'usage' } as const, null as SonarUsage | null)
const cache = atom({ plugin: 'sonar', key: 'cache' } as const, null as SonarResponse | null)
const repoState = atom({ plugin: 'sonar', key: 'repo' } as const, null as SonarRepo | null)
const model = atom({ plugin: 'sonar', key: 'model' } as const, null as string | null)
const ttl = atom({ plugin: 'sonar', key: 'ttl' } as const, null as '5m' | '1h' | null)
// Bandeau choisi par /sonar (null : l'option du plugin décide).
const bannerChoice = atom({ plugin: 'sonar', key: 'banner' } as const, null as boolean | null)
const hidden = atom({ plugin: 'sonar', key: 'hidden' } as const, false)
const tick = atom({ plugin: 'sonar', key: 'tick' } as const, 0)

// Variables du module : repartent de zéro à un rechargement (register et session.start sont rejoués).
// `cfg` (réglages), `txt` (textes dans leur langue) et `account` (compte de la session) sont dans state.ts.
let timer: Timer | undefined
let lastGitAt = 0
let gitRunning = false
// Journal des relevés de quota : chemin résolu une fois, dernier relevé connu, écritures à la file (jamais deux à la fois).
let logFilePath: string | undefined
let lastKey = ''
let pendingWrite: Promise<unknown> = Promise.resolve()

// ——— Constantes ———
const PANE = 'sonar'
const GIT_TIMEOUT_MS = 3000
const GIT_INTERVAL_MS = 5000

// ——— Lectures : mesure, relevés ———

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

// ——— Notes de /sonar ———

// Sous le détail (panneau ou réponse de /sonar) : bandeau ou non, durée du cache, fichier des relevés.
async function notes($: EngineInterface) {
  const state = txt.state(await isBannerOn($), (await read($, ttl)) ?? undefined, await isTtlForced($))
  return cfg.log === null ? state : `${state}\n${txt.log(await resolveLog($).catch(() => undefined))}`
}

// ——— Gestionnaires nommés ———
// Les trois longs gestionnaires ont leur fonction, appelée dans on() plus bas. Leurs paramètres reprennent le type
// que le moteur attend pour l'événement (Hook, StreamHook), pour que l'appel dans on() reste vérifié. Le scan du
// chargeur refuse $ dans un paramètre rest : d'où des paramètres nommés, indexés dans le type du gestionnaire.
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
    setAccount(id && /^[\w-]+$/.test(id) ? id : undefined)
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
}

// Chaque requête du fil principal : ce qu'elle a lu / écrit dans le cache. Les sous-agents ont leur propre cache.
async function* onTurnStep($: Parameters<TurnHook>[0], e: Parameters<TurnHook>[1], next: Parameters<TurnHook>[2]) {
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
}

async function onCommandRun($: Parameters<RunHook>[0], e: Parameters<RunHook>[1]): Promise<{ text: string }> {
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
  // parseCommand rend `banner` en booléen : true pour « bandeau » ou « bandeau on », false pour « bandeau off ».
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
}

// ——— Événements du moteur ———

export const register: Register = (on, options) => {
  configure(options, hostLocale())

  on('session.start', ($, e, next) => onSessionStart($, e, next, options)).catch(($, e, next) => next(e))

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

  on('turn.step', onTurnStep)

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

  on('command.run', { command: 'sonar' }, onCommandRun)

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
