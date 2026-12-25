import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

type Engine = Parameters<TestBody>[0]
// Le moteur estampille `origin` et `presentation` d'une vraie commande ; le test n'en a pas besoin.
const runSonar = async ($: Engine, args: string) => ((await $.command.run({ command: 'sonar', args } as never)) as { text?: string }).text ?? ''

const H = 3_600_000
const T0 = Date.parse('2026-10-27T12:00:00Z')
// Les textes attendus sont en français ; un test plus bas vérifie l'anglais.
const FR = { options: { language: 'fr', clock: '24h' } }
const iso = (ms: number) => new Date(ms).toISOString()
// Symboles de l'ancien affichage : plus aucun dans le détail de /sonar (le pied, lui, garde 🔥 ❄️ ❔ ⎇ et « · »).
const SYMBOLS = /[⚠🔥❄❔⎇●→≈↺·]/u

const QUOTAS = [
  { kind: 'five_hour', percentUsed: 23, resetsAt: iso(T0 + 2 * H) },
  { kind: 'seven_day', percentUsed: 41, resetsAt: iso(T0 + 72 * H) },
]
const USAGE = { context: { tokens: 68_000, window: 200_000, percent: 34 }, rateLimits: QUOTAS, cost: { usd: 1.234 }, changed: ['context', 'rateLimits', 'cost'] as ('context' | 'rateLimits' | 'cost')[] }

const FOOTER = { plugin: 'sonar', component: 'SessionMode', props: { modes: [] as string[] } } as const
const BANNER = {
  plugin: 'sonar', component: 'AbovePrompt',
  props: { hasSurvey: false, isWorking: false, maxRows: 4, bodyColumns: 120, scroll: { offset: 0, bodyRows: 4 }, view: {} },
} as const
// Chaque <rect> d'une jauge : largeur (en % ou en px) et couleur. Tous partent de 0, sans masque : un rectangle décalé
// (`x=`) ou masqué (`mask=`) porte `unexpected`, ce qui fait échouer la comparaison.
const rects = (s: string) => [...s.matchAll(/<rect ([^>]*)\/>/g)].map(([, a]) => {
  const n = (k: string) => Number((new RegExp(`(?:^| )${k}="([\\d.]+)%?"`).exec(a!) ?? [])[1] ?? 0)
  return { w: n('width'), fill: /fill="([^"]+)"/.exec(a!)?.[1], ...(/(?:^| )x=|mask=/.test(a!) ? { unexpected: true } : {}) }
})
const HINT = { plugin: 'sonar', component: 'PromptHint', props: { isDraft: false, isWorking: false, hint: '? for shortcuts' } } as const
const PANE = {
  plugin: 'sonar', component: 'Pane', requestId: 'sonar',
  props: { title: 'Sonar', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

// Le « moteur » sous le mod : ce que le test répond à ses appels, et le dessin par défaut de chaque composant.
// `pane` : ce que répond $.ui.open (placé ou non).
// `tail` : ce que répond `tail -c` (Linux, macOS) ; absent, tail est introuvable (Windows). `argvTail` : son dernier appel.
// `surfaces` : où la session s'affiche (bureau et terminal par défaut). `gitRuns` : nombre de `git status`. `openPanes` : ce que répond $.ui.panes.
// `gitSlow` : git répond après 20 ms. `gitBroken` : git tombe en panne en cours de test.
// `store` : ce que le store du mod contient déjà (choix d'une version d'avant). `statusCalls` : appels à $.ui.status.
let argvTail: string[] = []
let statusCalls = 0
let gitRuns = 0
let gitBroken = false
let openPanes: { id: string }[] = []
// `ownStore` : pas de store simulé, le test branche le sien.
function mockEngine(on: On, opts: { git?: 'ok' | 'main' | 'failing' | 'no-repo'; pane?: boolean; tail?: string; store?: Record<string, unknown>; ownStore?: boolean; surfaces?: ('desktop' | 'terminal')[] | 'failing'; gitSlow?: boolean } = {}) {
  const clock = mock.clock(on, { now: T0 })
  // Remis à zéro : un appel d'un test précédent ne doit pas passer pour celui du test en cours.
  argvTail = []
  statusCalls = 0
  gitRuns = 0
  openPanes = []
  gitBroken = false
  on('session.surfaces', () => {
    if (opts.surfaces === 'failing') throw new Error('inconnu de ce moteur')
    return { value: opts.surfaces ?? ['terminal', 'desktop'] }
  })
  on('ui.panes' as never, (() => ({ value: openPanes })) as never)
  if (!opts.ownStore) mock.store(on, opts.store)
  on('command.register', () => ({ value: { command: 'sonar' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: T0, context: { window: 200_000 }, rateLimits: [] } }))
  on('session.repo', () => ({ value: opts.git === 'no-repo' ? null : { root: 'C:/Code/projet-a', remote: 'git@github.com:octo/projet-a.git', internal: false, name: null } }))
  on('process.run', async (_, e) => {
    if (e.argv[0] === 'tail') {
      argvTail = [...e.argv]
      if (opts.tail === undefined) throw new Error('tail introuvable')
      return { value: { exitCode: 0, stdout: opts.tail, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    gitRuns++
    if (opts.gitSlow) await new Promise(r => setTimeout(r, 20))
    if (opts.git === 'failing' || gitBroken) throw new Error('git introuvable')
    const head = opts.git === 'main' ? '## main...origin/main' : '## feat/x...origin/feat/x'
    return { value: { exitCode: 0, stdout: `${head}\n M a.js\n?? b.js\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.end', () => ({ sessionId: 's1' }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.status', () => {
    statusCalls++
    return { value: undefined }
  })
  on('ui.open', (_, e) => {
    if (opts.pane) openPanes = [{ id: e.id }]
    return { value: opts.pane ? { isPlaced: true } : { isPlaced: false, reason: 'pas de surface' } }
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    if (e.component === 'SessionMode') return <Text>{(e.props as { modes: string[] }).modes.join(' & ') || '(rien)'}</Text>
    if (e.component === 'PromptHint') return <Text>{(e.props as { hint: string }).hint}</Text>
    return <Text>(moteur)</Text>
  })
  return clock
}

// Store du mod visible du test (avec `ownStore`) : ce que le mod y écrit, et ce qu'une autre session y mettrait.
function visibleStore(on: On, initial: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = { ...initial }
  on('store.get' as never, ((_: unknown, e: { key: string }) => ({ value: store[e.key] })) as never)
  on('store.set' as never, ((_: unknown, e: { key: string; value: unknown }) => {
    store[e.key] = e.value
    return { value: undefined }
  }) as never)
  on('store.delete' as never, ((_: unknown, e: { key: string }) => {
    delete store[e.key]
    return { value: undefined }
  }) as never)
  return store
}

async function startSession($: Engine) {
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await $.session.measure(USAGE)
}

// Texte du pied tel qu'il s'affiche ; vide quand le pied du moteur de test ne montre rien (« (rien) »).
async function footer($: Engine, surface: 'terminal' | 'desktop', modes: string[] = []) {
  const ui = await $.ui.mount({ ...FOOTER, props: { modes }, surface })
  const t = (await ui.find({ type: 'Text' }))?.text ?? ''
  await ui.unmount()
  return t === '(rien)' ? '' : t
}

test('pied (défaut) : cas normal = coût, et la branche hors du bureau (l’appli l’y montre), ni semaine, ni contexte, ni % des 5 h', FR, async ($, on) => {
  mockEngine(on)
  await startSession($)
  expect(await footer($, 'terminal')).toBe('1,23 $ · ⎇ x')
  expect(await footer($, 'desktop')).toBe('1,23 $')
  // Sur le bureau, notre dessin remplace celui du moteur : un mode natif reste devant.
  expect(await footer($, 'desktop', ['focus'])).toBe('focus & 1,23 $')
})

test('branche protégée : jamais au pied du bureau, en orange dans le panneau ; les limites (5 h, semaine) jamais au pied, même en alerte', FR, async ($, on) => {
  mockEngine(on, { git: 'main' })
  await startSession($)
  const quiet = await $.ui.mount({ ...FOOTER, surface: 'desktop' })
  expect((await quiet.find({ type: 'Text' }))?.text).toBe('1,23 $')
  // Rien d'orange au pied quand tout va bien.
  expect((await quiet.findAll({ type: 'Text' })).map(t => t.props.color).filter(Boolean)).toEqual([])
  await quiet.unmount()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await pane.find({ type: 'Text', text: /^main$/ }))?.props.color).toBe('warning')
  await pane.unmount()
  // 5 h : 3 h écoulées sur 5, 80 % utilisés = 20 points d'avance ; semaine à 95 % : ni l'une ni l'autre au pied.
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 80 }, { ...QUOTAS[1]!, percentUsed: 95 }] })
  expect(await footer($, 'terminal')).toBe('1,23 $ · ⎇ main')
  const ui = await $.ui.mount({ ...FOOTER, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /rapide|80/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /95/ })).toBeUndefined()
  await ui.unmount()
  expect(await runSonar($, '')).toContain('Semaine 95 %')
})

test('/sonar : le panneau s’ouvre (jauges sur le bureau, texte sur le terminal) ; sinon le détail en texte', FR, async ($, on) => {
  mockEngine(on, { pane: true })
  await startSession($)
  const r = await runSonar($, '')
  expect(r).not.toContain('semaine')
  expect(r).toContain('Sonar : pied')
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await desktop.find({ type: 'Text', text: /^Semaine/ }))?.text).toMatch(/^Semaine 41 % \(20 %\/j, reset \S+ \d\d:\d\d\)$/)
  expect((await desktop.find({ type: 'Svg' } as never) as { props?: { alt?: string } } | undefined)?.props?.alt).toBe('Limite 5 h 23 %')
  expect(await desktop.find({ type: 'Text', text: /ctx|contexte/ })).toBeUndefined()
  expect((await desktop.find({ type: 'Text', text: /Sonar : pied/ }))?.text).toContain('durée du cache inconnue')
  await desktop.unmount()
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await terminal.find({ type: 'Text', text: /^branche feat\/x \(projet-a, 2 modifiés\)$/ })).toBeDefined()
  await terminal.unmount()
})

test('/sonar sans panneau placé : une ligne par élément, sans contexte ni anciens symboles', FR, async ($, on) => {
  mockEngine(on)
  await startSession($)
  const r = await runSonar($, '')
  const [l5, l7, branch, cost] = r.split('\n')
  expect(l5).toMatch(/^Limite 5 h 23 % \(reset \d\d:\d\d\)$/)
  expect(l7).toMatch(/^Semaine 41 % \(20 %\/j, reset \S+ \d\d:\d\d\)$/)
  expect(branch).toBe('branche feat/x (projet-a, 2 modifiés)')
  expect(cost).toBe('coût 1,23 $')
  expect(r).not.toMatch(/ctx|contexte|undefined|NaN/)
  expect(r).not.toMatch(SYMBOLS)
})

test('jauge du cache chaud : orange sanguin, bleue sur les 20 derniers % de sa durée de vie ; froid, piste vide', FR, async ($, on) => {
  const clock = mockEngine(on)
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const,
      usage: { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: 92, cache_creation_input_tokens: 4, model: 'claude-opus-5-5' },
    }
  })
  await startSession($)
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 3 })) { /* rien */ }
  await runSonar($, 'bandeau')
  const bar = async () => {
    const ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
    const s = (await ui.findAll({ type: 'Svg' } as never) as { props?: { source?: string; alt?: string } }[]).map(x => x.props ?? {}).find(x => x.alt?.startsWith('Cache'))
    const text = (await ui.find({ type: 'Text', text: /^(chaud|froid)$/ }))?.props.color
    await ui.unmount()
    // Au terminal, sans hex : la clé de thème la plus proche de la même couleur.
    const term = await $.ui.mount({ ...BANNER, surface: 'terminal' })
    const theme = (await term.find({ type: 'Text', text: /^(chaud|froid)$/ }))?.props.color
    await term.unmount()
    return { text, theme, bar: rects(s?.source ?? '').slice(1) }
  }
  // Durée de vie encore inconnue : 5 min au moins. 3 min plus tard, 40 % restent : orange sanguin, « chaud » aussi
  // (au terminal, « claude », l'orange rouille).
  await clock.advance(3 * 60_000)
  expect(await bar()).toEqual({ text: '#d9480f', theme: 'claude', bar: [{ w: 40, fill: '#d9480f' }] })
  // 4 min 30 : 10 % restent, sous le seuil des 20 % : bleu, « bientôt froid » (au terminal, « suggestion »).
  await clock.advance(90_000)
  expect(await bar()).toEqual({ text: '#5b8def', theme: 'suggestion', bar: [{ w: 10, fill: '#5b8def' }] })
  // Au-delà, le cache n'est plus chaud : plus de barre colorée, « froid » garde la couleur du thème.
  await clock.advance(H)
  expect(await bar()).toEqual({ text: 'warning', theme: 'warning', bar: [] })
})

test('cache : la réponse du fil principal compte, celle d’un sous-agent non ; froid après 1 h, alors au pied', FR, async ($, on) => {
  const clock = mockEngine(on)
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const,
      usage: e.agentId
        ? { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: 'claude-haiku-5-5' }
        : { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: 92, cache_creation_input_tokens: 4, model: 'claude-opus-5-5' },
      agentId: e.agentId,
    }
  })
  await startSession($)
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 3 })) { /* rien */ }
  for await (const _ of $.turn.step({ turnId: 't2', index: 0, model: 'claude-haiku-5-5', messageCount: 1, agentId: 'a1' })) { /* rien */ }
  // Cache chaud : 🔥 devant le coût ; le détail (durée de vie encore inconnue : « au moins ») dans /sonar.
  expect(await footer($, 'desktop')).toBe('🔥 1,23 $')
  expect(await runSonar($, '')).toMatch(/Cache chaud \(92 % relu, au moins jusqu'à \d\d:\d\d\)/)
  await clock.advance(H + 60_000)
  // Froid : ❄️, en orange.
  expect(await footer($, 'desktop')).toBe('❄️ 1,23 $')
  expect(await footer($, 'terminal')).toBe('❄️ 1,23 $ · ⎇ x')
  const ui = await $.ui.mount({ ...FOOTER, surface: 'desktop' })
  // Le cadre, puis la valeur, seule à porter la couleur.
  expect((await ui.findAll({ type: 'Text', text: /^❄️ 1,23 \$$/ })).map(t => t.props.color).filter(Boolean)).toEqual(['warning'])
  await ui.unmount()
  expect(await runSonar($, '')).toContain('Cache froid')
  // Bandeau actif : le cache y passe, le pied garde le reste sans l'icône ; retiré, l'icône revient.
  expect(await runSonar($, 'bandeau')).toBe('Bandeau affiché : quotas et cache au-dessus de la saisie, le reste au pied.')
  expect(await footer($, 'desktop')).toBe('1,23 $')
  expect(await footer($, 'terminal')).toBe('1,23 $ · ⎇ x')
  const above = await $.ui.mount({ ...BANNER, surface: 'terminal' })
  expect((await above.find({ type: 'Text', text: /^Limite 5 h/ }))?.text).toMatch(/ {3}Cache froid$/)
  await above.unmount()
  // Sur le bureau, la jauge du cache (sans temps écoulé) a la hauteur des quotas, chacune dans sa colonne.
  const desktop = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  const svgs = (await desktop.findAll({ type: 'Svg' } as never) as { props?: { source?: string; height?: number; alt?: string } }[]).map(s => s.props ?? {})
  const columns = (await desktop.findAll({ type: 'Box' }) as { props: { width?: unknown } }[]).filter(b => b.props.width === '30%')
  await desktop.unmount()
  expect(svgs.map(s => s.alt)).toEqual(['Limite 5 h 23 %', 'Semaine 41 %', 'Cache froid'])
  expect(svgs.map(s => s.height)).toEqual([8, 8, 8])
  expect(columns).toHaveLength(3)
  expect(svgs[2]!.source).not.toMatch(/#5b8def|mask/)
  expect(await runSonar($, 'bandeau off')).toBe('Bandeau retiré : le pied seul.')
  expect(await footer($, 'desktop')).toBe('❄️ 1,23 $')
})

// Journal local d'une session, tel que Claude Code l'écrit : une ligne JSON par événement.
const SESSION = 'c0ffee00-1111-2222-3333-444455556666'
const PROJECTS = 'C:/Users/moi/.claude/projects'
const responseJsonl = (a: number) => [
  JSON.stringify({ type: 'user', isSidechain: false, timestamp: iso(a - 2000), message: { role: 'user', content: 'q' } }),
  JSON.stringify({
    type: 'assistant', isSidechain: false, timestamp: iso(a),
    message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 4, cache_read_input_tokens: 900, cache_creation_input_tokens: 96, cache_creation: { ephemeral_1h_input_tokens: 96, ephemeral_5m_input_tokens: 0 } } },
  }),
].join('\n') + '\n'

// Le dossier des projets : un sous-dossier par projet, le journal de la session dans l'un d'eux.
function projects(on: On, rawFiles: Record<string, string>, rawSizes: Record<string, number> = {}, cwd?: string) {
  // Sous Windows, le moteur rend « /home/moi/… » absolu sur le lecteur courant (« C:\home\moi\… ») : le test Linux
  // échouait sous Windows (07/11). Les chemins se comparent donc sans lettre de lecteur, des deux côtés.
  const p = (x: string) => key(x).replace(/^[A-Za-z]:/, '')
  const withoutDrive = <T,>(o: Record<string, T>) => {
    const r = Object.fromEntries(Object.entries(o).map(([k, v]) => [p(k), v]))
    // Deux chemins qui ne diffèrent que par le lecteur (C:/x, D:/x) se confondraient : refusé plutôt qu'écrasé.
    if (Object.keys(r).length !== Object.keys(o).length) throw new Error('projets() : deux chemins ne diffèrent que par le lecteur')
    return r
  }
  const files = withoutDrive(rawFiles)
  const sizes = withoutDrive(rawSizes)
  const seen = { list: 0 }
  on('session.id', () => ({ value: SESSION }))
  on('session.cwd', () => {
    if (cwd === undefined) throw new Error('inconnu')
    return { value: cwd }
  })
  on('fs.list', (_, e) => {
    seen.list++
    const dir = p(e.path ?? '')
    const names = [...new Set(Object.keys(files).filter(f => f.startsWith(`${dir}/`)).map(f => f.slice(dir.length + 1).split('/')[0]!))]
    if (!names.length) throw new Error('ENOENT')
    return { value: names.map(name => ({ name, kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false })) }
  })
  on('fs.stat', (_, e) => {
    const f = p(e.path)
    if (!(f in files)) throw new Error('ENOENT')
    return { value: { kind: 'file' as const, size: sizes[f] ?? files[f]!.length, mtimeMs: 0, isLink: false } }
  })
  on('fs.read', (_, e) => {
    if (!(p(e.path) in files)) throw new Error('ENOENT')
    return { value: files[p(e.path)]! }
  })
  return seen
}

test('session ouverte avant le mod : l’état du cache vient de son journal, sans attendre un message', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, { USERPROFILE: 'C:\\Users\\moi' })
  projects(on, {
    [`${PROJECTS}/C--autre/autre-session.jsonl`]: responseJsonl(T0 - 1000),
    [`${PROJECTS}/C--Code-projet-a/${SESSION}.jsonl`]: responseJsonl(T0 - 10 * 60_000),
  })
  await startSession($)
  await waitFor()
  // Réponse d'il y a 10 min qui a écrit sur 1 h : chaud, durée déduite du journal.
  const r = await runSonar($, '')
  expect(r).toMatch(/Cache chaud \(90 % relu, jusqu'à \d\d:\d\d\)/)
  expect(r).toContain('durée du cache 1h')
  expect(await footer($, 'desktop')).toBe('🔥 1,23 $')
})

test('session ouverte avant le mod : le dossier déduit du dossier courant, sans parcourir projects/', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, { USERPROFILE: 'C:\\Users\\moi' })
  const seen = projects(on, { [`${PROJECTS}/C--Code-projet-a/${SESSION}.jsonl`]: responseJsonl(T0 - 10 * 60_000) }, {}, 'C:\\Code\\projet-a')
  await startSession($)
  await waitFor()
  expect(await runSonar($, '')).toMatch(/Cache chaud/)
  expect(seen.list).toBe(0)
})

test('session ouverte avant le mod : journal de plus de 4 Mio non lu, rien ne casse', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, { USERPROFILE: 'C:\\Users\\moi' })
  const f = `${PROJECTS}/C--Code-projet-a/${SESSION}.jsonl`
  projects(on, { [f]: responseJsonl(T0 - 60_000) }, { [f]: 5 * 1024 * 1024 })
  await startSession($)
  await waitFor()
  expect(await runSonar($, '')).not.toMatch(/^cache /m)
  expect(await footer($, 'desktop')).toBe('1,23 $')
})

test('journal de plus de 4 Mio, Linux / macOS : sa fin lue par tail, état complet (taux et durée)', FR, async ($, on) => {
  // tail coupe au milieu d'une ligne : la première, illisible, est ignorée.
  mockEngine(on, { git: 'no-repo', tail: `"tronquée","usage":{}}\n${responseJsonl(T0 - 10 * 60_000)}` })
  mock.env(on, { HOME: '/home/moi' })
  const f = `/home/moi/.claude/projects/-home-moi-projet/${SESSION}.jsonl`
  projects(on, { [f]: 'jamais lu' }, { [f]: 5 * 1024 * 1024 }, '/home/moi/projet')
  await startSession($)
  await waitFor()
  const r = await runSonar($, '')
  expect(r).toMatch(/Cache chaud \(90 % relu, jusqu'à \d\d:\d\d\)/)
  expect(r).toContain('durée du cache 1h')
  expect(argvTail).toEqual(['tail', '-c', String(3 * 1024 * 1024), '--', f])
})

// Claude Desktop : fiche de la session, au chemin que donnent ses variables.
const APP_ENV = { USERPROFILE: 'C:\\Users\\moi', LOCALAPPDATA: 'C:\\Users\\moi\\AppData\\Local', CLAUDE_CODE_ACCOUNT_UUID: 'compte-1', CLAUDE_CODE_ORGANIZATION_UUID: 'org-1', CLAUDE_CODE_HOST_SESSION_ID: 'local_abc' }
const RECORD_PATH = 'C:/Users/moi/AppData/Local/Claude-Data/claude_x1/claude-code-sessions/compte-1/org-1/local_abc.json'
const record = (cli: string, t: number) => JSON.stringify({ sessionId: 'local_abc', cliSessionId: cli, model: 'opus', completedTurns: 2, lastActivityAt: t })

test('journal de plus de 4 Mio : l’heure vient de la fiche de Claude Desktop (froid après 1 h, sans taux)', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, APP_ENV)
  const f = `${PROJECTS}/C--Code-projet-a/${SESSION}.jsonl`
  projects(on, { [f]: responseJsonl(T0 - 60_000), [RECORD_PATH]: record(SESSION, T0 - 2 * H) }, { [f]: 5 * 1024 * 1024 })
  await startSession($)
  await waitFor()
  expect(await footer($, 'desktop')).toBe('❄️ 1,23 $')
})

// Sans les variables de l'appli (test « plus de 4 Mio » plus haut) : rien, comme avant.
test('fiche de Claude Desktop seule (journal introuvable), il y a 10 min : incertain, sans taux', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, APP_ENV)
  projects(on, { [`${PROJECTS}/C--autre/x.jsonl`]: '', [RECORD_PATH]: record(SESSION, T0 - 10 * 60_000) })
  await startSession($)
  await waitFor()
  expect(await footer($, 'desktop')).toBe('❔ 1,23 $')
  expect(await runSonar($, '')).not.toMatch(/relu/)
})

test('journal de plus de 4 Mio dont la fin ne contient aucune réponse : repli sur la fiche de Claude Desktop', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo', tail: '{"type":"user"}\n' })
  mock.env(on, APP_ENV)
  const f = `${PROJECTS}/C--Code-projet-a/${SESSION}.jsonl`
  projects(on, { [f]: 'jamais lu', [RECORD_PATH]: record(SESSION, T0 - 10 * 60_000) }, { [f]: 5 * 1024 * 1024 })
  await startSession($)
  await waitFor()
  expect(await footer($, 'desktop')).toBe('❔ 1,23 $')
})

// Le repli sur la fiche ne vaut que pour un journal trop gros ou introuvable : un petit journal lu en entier, sans réponse,
// dit qu'il n'y a encore rien (la fiche, plus vague, ne le contredit pas).
test('petit journal sans aucune réponse : pas de repli sur la fiche de Claude Desktop', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, APP_ENV)
  const f = `${PROJECTS}/C--Code-projet-a/${SESSION}.jsonl`
  projects(on, { [f]: '{"type":"user"}\n', [RECORD_PATH]: record(SESSION, T0 - 10 * 60_000) })
  await startSession($)
  await waitFor()
  expect(await footer($, 'desktop')).toBe('1,23 $')
})

test('fiche de Claude Desktop d’une autre session : rien', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, APP_ENV)
  projects(on, { [`${PROJECTS}/C--autre/x.jsonl`]: '', [RECORD_PATH]: record('autre-session', T0 - 10 * 60_000) })
  await startSession($)
  await waitFor()
  expect(await footer($, 'desktop')).toBe('1,23 $')
})

test('/sonar bandeau : quotas en jauges sur le bureau, une ligne sur le terminal, le pied garde le reste ; masquer puis afficher, bandeau off', FR, async ($, on) => {
  mockEngine(on)
  await startSession($)
  // Semaine très en avance : alerte.
  await $.session.measure({ ...USAGE, rateLimits: [QUOTAS[0]!, { ...QUOTAS[1]!, percentUsed: 90 }] })
  await runSonar($, 'bandeau')
  const desktop = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await desktop.find({ type: 'Text', text: /^Semaine/ }))?.text).toMatch(/^Semaine 90 % \(.+\)$/)
  // Une couleur par jauge, la même pour la valeur et le bout de la barre : rouge en alerte, vert pour un quota à l'heure.
  expect((await desktop.find({ type: 'Text', text: /^90 %$/ }))?.props.color).toBe('#e5484d')
  expect((await desktop.find({ type: 'Text', text: /^23 %$/ }))?.props.color).toBe('#3fa66b')
  const svg = await desktop.find({ type: 'Svg' } as never) as { props?: { source?: string } } | undefined
  expect(svg?.props?.source).toMatch(/^<svg [^>]*>.*<\/svg>$/)
  // Une barre par quota : bleue de 0 jusqu'où usage et temps concordent, puis colorée jusqu'au plus avancé des deux, verte
  // quand le temps est devant (5 h : 23 % pour 60 % écoulé), orange quand l'usage est devant, rouge en alerte (semaine :
  // 90 % pour 57,1 %). Après la piste, la couleur va de 0 au bout et le bleu par-dessus : la jonction reste nette.
  const svgs = (await desktop.findAll({ type: 'Svg' } as never) as { props?: { source?: string; height?: number; width?: number } }[]).map(s => s.props ?? {})
  expect(svgs).toHaveLength(2)
  const [v5h, vWeek] = [svgs[0]!.source ?? '', svgs[1]!.source ?? '']
  expect(rects(v5h).slice(1)).toEqual([{ w: 60, fill: '#3fa66b' }, { w: 23, fill: '#5b8def' }])
  expect(rects(vWeek).slice(1)).toEqual([{ w: 90, fill: '#e5484d' }, { w: 57.1, fill: '#5b8def' }])
  for (const s of [v5h, vWeek]) expect(s).not.toMatch(/mask|#d4a017/)
  // Largeur : celle de la colonne (pas de `width` : le dessin, en %, est borné par la place) ; une seule hauteur.
  for (const s of svgs) {
    expect([s.width, s.height]).toEqual([undefined, 8])
    expect(s.source).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="2000" height="8">/)
    expect(s.source).not.toContain('viewBox')
  }
  // Un texte qui passe à la ligne ne décale pas sa barre : chaque barre est posée en bas de sa colonne, les colonnes d'une
  // rangée ont la même hauteur (vu le 28/11 : « semaine … remise dim. » sur deux lignes poussait sa barre plus bas).
  const boxes = await desktop.findAll({ type: 'Box' }) as { props: { width?: unknown; flexGrow?: unknown; minWidth?: unknown; justifyContent?: unknown; alignItems?: unknown; flexWrap?: unknown } }[]
  const columns = boxes.filter(b => b.props.width === '30%')
  expect(columns.map(b => [b.props.flexGrow, b.props.minWidth, b.props.justifyContent])).toEqual([[1, 24, 'space-between'], [1, 24, 'space-between']])
  expect(boxes.find(b => b.props.flexWrap === 'wrap')?.props.alignItems).toBe('stretch')
  // Un seul bouton : la croix de fermeture (test dédié plus bas).
  expect(await desktop.findAll({ type: 'Button' })).toHaveLength(1)
  // Branche et coût sont au pied, plus dans le bandeau.
  expect(await desktop.find({ type: 'Text', text: /branche|coût|1,23/ })).toBeUndefined()
  await desktop.unmount()
  expect(await footer($, 'desktop')).toBe('1,23 $')
  // Usage devant sans alerte (5 h : 65 % pour 60 % écoulé, sous les seuils) : orange, jamais rouge ni vert.
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 65 }, QUOTAS[1]!] })
  const ahead = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  const s5h = ((await ahead.findAll({ type: 'Svg' } as never))[0] as { props?: { source?: string } }).props?.source ?? ''
  expect((await ahead.find({ type: 'Text', text: /^65 %$/ }))?.props.color).toBe('#e0913a')
  expect(s5h).toContain('#e0913a')
  expect(s5h).not.toMatch(/#3fa66b|#e5484d/)
  expect(rects(s5h).slice(1)).toEqual([{ w: 65, fill: '#e0913a' }, { w: 60, fill: '#5b8def' }])
  await ahead.unmount()
  // Au terminal, l'orange de l'avance devient « warning ».
  const aheadTerm = await $.ui.mount({ ...BANNER, surface: 'terminal' })
  expect((await aheadTerm.find({ type: 'Text', text: /^65 %$/ }))?.props.color).toBe('warning')
  await aheadTerm.unmount()
  // Niveau « attention » (72 % pour 60 %) : orange, texte et barre ; plus de jaune.
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 72 }, QUOTAS[1]!] })
  const warn = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  const sWarn = ((await warn.findAll({ type: 'Svg' } as never))[0] as { props?: { source?: string } }).props?.source ?? ''
  expect((await warn.find({ type: 'Text', text: /^72 %$/ }))?.props.color).toBe('#e0913a')
  await warn.unmount()
  expect(sWarn).toContain('#e0913a')
  expect(sWarn).not.toContain('#d4a017')
  // Les seuils absolus l'emportent sur le rythme, même quand le bout de la barre est de la marge (longueurs inchangées) :
  // 92 % pour 96 % écoulé, rouge ; semaine 70 % pour 85,7 % écoulé, orange.
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 92, resetsAt: iso(T0 + 0.2 * H) }, { ...QUOTAS[1]!, percentUsed: 70, resetsAt: iso(T0 + 24 * H) }] })
  const spare = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  const [sSpare, sWeek70] = (await spare.findAll({ type: 'Svg' } as never) as { props?: { source?: string } }[]).map(s => s.props?.source ?? '')
  expect((await spare.find({ type: 'Text', text: /^92 %$/ }))?.props.color).toBe('#e5484d')
  expect((await spare.find({ type: 'Text', text: /^70 %$/ }))?.props.color).toBe('#e0913a')
  await spare.unmount()
  expect(rects(sSpare!).slice(1)).toEqual([{ w: 96, fill: '#e5484d' }, { w: 92, fill: '#5b8def' }])
  expect(rects(sWeek70!).slice(1)).toEqual([{ w: 85.7, fill: '#e0913a' }, { w: 70, fill: '#5b8def' }])
  await $.session.measure({ ...USAGE, rateLimits: [QUOTAS[0]!, { ...QUOTAS[1]!, percentUsed: 90 }] })
  const terminal = await $.ui.mount({ ...BANNER, surface: 'terminal' })
  expect((await terminal.find({ type: 'Text', text: /^Limite 5 h/ }))?.text).toMatch(/^Limite 5 h 23 % \(reset \d\d:\d\d\) {3}Semaine 90 % \(.+\)$/)
  // Au terminal, les clés de thème les plus proches : vert « success », rouge « error ».
  expect((await terminal.find({ type: 'Text', text: /^23 %$/ }))?.props.color).toBe('success')
  expect((await terminal.find({ type: 'Text', text: /^90 %$/ }))?.props.color).toBe('error')
  expect(await terminal.find({ type: 'Svg' } as never)).toBeUndefined()
  await terminal.unmount()
  expect(await footer($, 'terminal')).toBe('1,23 $ · ⎇ x')
  // Masquer cache le bandeau et le pied ; afficher remet les deux.
  await runSonar($, 'masquer')
  const cache = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect(await cache.find({ type: 'Text', text: /Semaine/ })).toBeUndefined()
  await cache.unmount()
  expect(await footer($, 'desktop')).toBe('')
  await runSonar($, 'afficher')
  const wasReset = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect(await wasReset.find({ type: 'Text', text: /Semaine/ })).toBeDefined()
  await wasReset.unmount()
  expect(await footer($, 'desktop')).toBe('1,23 $')
  // Bandeau retiré : la zone revient au moteur, le pied reste ; « bandeau » pendant un masquage réaffiche tout.
  await runSonar($, 'bandeau off')
  const removed = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await removed.find({ type: 'Text' }))?.text).toBe('(moteur)')
  await removed.unmount()
  expect(await footer($, 'desktop')).toBe('1,23 $')
  await runSonar($, 'masquer')
  await runSonar($, 'bandeau')
  expect(await footer($, 'desktop')).toBe('1,23 $')
  const restored = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect(await restored.find({ type: 'Text', text: /Semaine/ })).toBeDefined()
  await restored.unmount()
})

test('pied, indice, ligne : plus des choix de /sonar (aide affichée) ; ligne d’aide et ligne d’état restent au moteur', FR, async ($, on) => {
  mockEngine(on)
  await startSession($)
  for (const word of ['pied', 'indice', 'ligne', 'hint', 'status', 'bandeau oui']) {
    const r = await runSonar($, word)
    expect(r).toContain(`argument inconnu : « ${word} »`)
    expect(r).toContain('/sonar bandeau | bandeau off')
  }
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...HINT, surface })
    expect((await ui.find({ type: 'Text' }))?.text).toBe('? for shortcuts')
    await ui.unmount()
  }
  expect(statusCalls).toBe(0)
})

// 0.9.0 : l'emplacement gardé par les versions d'avant la 0.8.0 n'est plus lu (annoncé dans la release v0.9.0).
test('ancien emplacement « bandeau » d’avant la 0.8.0 : plus lu, pied seul', FR, async ($, on) => {
  mockEngine(on, { store: { emplacement: 'bandeau' } })
  await startSession($)
  const ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('(moteur)')
  await ui.unmount()
  expect(await runSonar($, '')).toContain('Sonar : pied, ')
})

test('ancien emplacement « indice » avec l’option bandeau : l’option décide, bandeau actif', { options: { ...FR.options, banner: true } }, async ($, on) => {
  mockEngine(on, { store: { emplacement: 'indice' } })
  await startSession($)
  const ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Limite 5 h/ })).toBeDefined()
  await ui.unmount()
})

test('git en panne ou hors dépôt : pas de branche, le reste s’affiche', FR, async ($, on) => {
  mockEngine(on, { git: 'failing' })
  await startSession($)
  expect(await footer($, 'desktop')).toBe('1,23 $')
  expect(await runSonar($, '')).not.toMatch(/^branche /m)
})

test('bandeau : rien de sonar tant qu’il n’est pas activé (ni image ni cadre), les autres mods gardés', FR, async ($, on) => {
  mockEngine(on)
  await startSession($)
  const view = async () => {
    const ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
    const svgs = await ui.findAll({ type: 'Svg' } as never)
    const text = (await ui.find({ type: 'Text' }))?.text
    await ui.unmount()
    return { svgs: svgs.length, text }
  }
  // Par défaut (pied seul) : le bandeau est celui du moteur, tel quel (« (moteur) » ici, la ligne 🐋 de baleine
  // en vrai). Avant la 0.7.0, une image invisible pour l'extension Windows y restait et laissait un cadre vide.
  expect(await view()).toEqual({ svgs: 0, text: '(moteur)' })
  // Bandeau affiché : les jauges, puis les autres mods ; sonar masqué : le moteur seul.
  await runSonar($, 'bandeau')
  const shown = await view()
  expect(shown.text).toMatch(/^Limite 5 h/)
  expect(shown.svgs).toBeGreaterThan(0)
  await runSonar($, 'masquer')
  expect(await view()).toEqual({ svgs: 0, text: '(moteur)' })
  // Masqué, le pied ne porte rien de sonar non plus : un mode natif, le dessin du moteur.
  expect(await footer($, 'desktop', ['focus'])).toBe('focus')
  // Terminal : pas de jauge dessinée ; le bandeau de sonar garde aussi les autres mods.
  await runSonar($, 'afficher')
  const terminal = await $.ui.mount({ ...BANNER, surface: 'terminal' })
  expect(await terminal.find({ type: 'Svg' } as never)).toBeUndefined()
  expect((await terminal.find({ type: 'Text', text: /moteur/ }))?.text).toBe('(moteur)')
  await terminal.unmount()
})

// Un tour, puis la minuterie : les deux moments où git tourne en fond.
async function turnAndMinute($: Engine, clock: ReturnType<typeof mockEngine>) {
  const before = gitRuns
  await clock.advance(5_000)
  await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)
  await clock.advance(5_000)
  const runTurn = gitRuns - before
  await clock.advance(60_000)
  return { runTurn, minute: gitRuns - before - runTurn }
}

test('git en fond : jamais sur le bureau seul, panneau fermé ; tant que le panneau est ouvert, oui', FR, async ($, on) => {
  const clock = mockEngine(on, { surfaces: ['desktop'], pane: true })
  await startSession($)
  expect(await turnAndMinute($, clock)).toEqual({ runTurn: 0, minute: 0 })
  expect(gitRuns).toBe(0)
  await runSonar($, '')
  expect(gitRuns).toBe(1)
  await waitFor()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /projet-a, 2 modifiés/ })).toBeDefined()
  await ui.unmount()
  expect(await turnAndMinute($, clock)).toEqual({ runTurn: 1, minute: 1 })
  // La croix du panneau.
  openPanes = []
  expect(await turnAndMinute($, clock)).toEqual({ runTurn: 0, minute: 0 })
})

for (const [where, surfaces] of [['au terminal seul', ['terminal']], ['au terminal et sur le bureau', ['terminal', 'desktop']], ['si le moteur ne dit pas où', 'failing']] as const) {
  test(`git en fond : comme avant ${where}`, FR, async ($, on) => {
    const clock = mockEngine(on, { surfaces: surfaces as never })
    await startSession($)
    expect(gitRuns).toBe(1)
    expect(await turnAndMinute($, clock)).toEqual({ runTurn: 1, minute: 1 })
  })
}

test('panneau rouvert plus tard : jamais la branche d’avant, même si git tombe en panne', FR, async ($, on) => {
  const clock = mockEngine(on, { surfaces: ['desktop'], pane: true })
  await startSession($)
  const branch = async () => {
    await runSonar($, '')
    await waitFor()
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const view = await ui.find({ type: 'Text', text: /projet-a, 2 modifiés/ })
    await ui.unmount()
    return view !== undefined
  }
  expect(await branch()).toBe(true)
  openPanes = []
  await clock.advance(3 * H)
  gitBroken = true
  expect(await branch()).toBe(false)
})

test('/sonar sur le bureau, sans panneau : la réponse attend git', FR, async ($, on) => {
  mockEngine(on, { surfaces: ['desktop'], gitSlow: true })
  await startSession($)
  expect(gitRuns).toBe(0)
  expect(await runSonar($, '')).toContain('branche feat/x (projet-a, 2 modifiés)')
})

test('hors dépôt', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  await startSession($)
  expect(await runSonar($, '')).not.toMatch(/^branche /m)
})

test('/clear : quotas et cache oubliés jusqu’à la prochaine mesure', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  await startSession($)
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  expect(await footer($, 'desktop')).toBe('')
})

// Réponses du fil principal à la suite : `read` (cache relu) ou `written` (cache réécrit), dans l'ordre donné.
function mockResponses(on: On, rest: ('read' | 'written')[]) {
  let i = 0
  on('turn.step', async function* (_, e) {
    const read = (rest[i++] ?? 'read') === 'read'
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const,
      usage: { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: read ? 92 : 0, cache_creation_input_tokens: read ? 4 : 96, model: 'claude-opus-5-5' },
    }
  })
}
const runTurn = async ($: Engine, id: string) => {
  for await (const _ of $.turn.step({ turnId: id, index: 0, model: 'claude-opus-5-5', messageCount: 3 })) { /* rien */ }
}
const switchModel = ($: Engine, cacheTtl: '5m' | '1h') => $.classic.PostModelSwitch({
  from_model: 'claude-opus-5-5', to_model: 'claude-opus-5-5', requested_model: null, source: 'command',
  context_tokens: 0, prompt_cache_warm: true, cache_ttl: cacheTtl,
} as never)
// La ligne d'état de /sonar : « Sonar : pied, durée du cache … ».
const state = async ($: Engine) => (await runSonar($, '')).split('\n').find(l => l.startsWith('Sonar :'))

test('durée du cache : /sonar ttl la force (ni une réponse ni un changement de modèle ne l’écrasent), auto la rend aux déductions', FR, async ($, on) => {
  const clock = mockEngine(on)
  on('classic.PostModelSwitch', () => ({}) as never)
  // 1re réponse : cache relu ; 10 min plus tard, réécrit (ce qui prouverait 5 min) ; 10 min encore, relu (1 h).
  mockResponses(on, ['read', 'written', 'read'])
  await startSession($)
  expect(await state($)).toBe('Sonar : pied, durée du cache inconnue.')
  expect(await runSonar($, 'ttl 1h')).toBe('Durée du cache forcée : 1h.')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h (forcée).')
  await runTurn($, 't1')
  await clock.advance(10 * 60_000)
  await runTurn($, 't2')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h (forcée).')
  await switchModel($, '5m')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h (forcée).')
  // auto : plus rien de forcé ; le prochain indice décide (changement de modèle, puis une réponse).
  expect(await runSonar($, 'ttl auto')).toBe('Durée du cache : déduite des réponses.')
  expect(await state($)).toBe('Sonar : pied, durée du cache inconnue.')
  await switchModel($, '5m')
  expect(await state($)).toBe('Sonar : pied, durée du cache 5m.')
  await clock.advance(10 * 60_000)
  await runTurn($, 't3')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
})

test('/sonar ttl seul : dit la durée en cours et son origine, sans rien changer', FR, async ($, on) => {
  mockEngine(on, { ownStore: true })
  const store = visibleStore(on)
  on('classic.PostModelSwitch', () => ({}) as never)
  await startSession($)
  const rest = '. /sonar ttl 5m | 1h | auto pour la changer.'
  expect(await runSonar($, 'ttl')).toBe(`Durée du cache : inconnue pour l'instant${rest}`)
  await switchModel($, '5m')
  expect(await runSonar($, 'ttl')).toBe(`Durée du cache : 5m (détectée)${rest}`)
  // Demander n'est pas forcer : le moteur peut encore la changer.
  await switchModel($, '1h')
  expect(await runSonar($, 'TTL')).toBe(`Durée du cache : 1h (détectée)${rest}`)
  expect(store.ttl).toBeUndefined()
  await runSonar($, 'ttl 5m')
  expect(await runSonar($, 'ttl')).toBe(`Durée du cache : 5m (forcée)${rest}`)
  expect(await runSonar($, 'ttl 10m')).toContain('argument inconnu')
  // Une autre session force 1 h : la durée de celle-ci, détectée, n'en devient pas « forcée ».
  await runSonar($, 'ttl auto')
  await switchModel($, '5m')
  store.ttl = '1h'
  expect(await runSonar($, 'ttl')).toBe(`Durée du cache : 5m (détectée)${rest}`)
})

test('/sonar ttl seul, en anglais', { options: { language: 'en' } }, async ($, on) => {
  mockEngine(on)
  await startSession($)
  await runSonar($, 'ttl 1h')
  expect(await runSonar($, 'ttl')).toBe('Cache lifetime: 1h (forced). /sonar ttl 5m | 1h | auto to change it.')
})

test('durée du cache forcée lors d’une session précédente : reprise au démarrage', FR, async ($, on) => {
  mockEngine(on, { store: { ttl: '1h' } })
  await startSession($)
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h (forcée).')
})

test('compaction : l’ancien cache est oublié jusqu’à la prochaine réponse', FR, async ($, on) => {
  mockEngine(on)
  on('classic.PostCompact', () => ({}) as never)
  mockResponses(on, ['read', 'read'])
  await startSession($)
  await runTurn($, 't1')
  expect(await runSonar($, '')).toMatch(/Cache chaud/)
  await $.classic.PostCompact({ trigger: 'auto', compact_summary: '' } as never)
  expect(await runSonar($, '')).not.toMatch(/Cache (chaud|froid)/)
  await runTurn($, 't2')
  expect(await runSonar($, '')).toMatch(/Cache chaud/)
})

test('quota remis à zéro pendant l’attente : écrit en toutes lettres au tic suivant', FR, async ($, on) => {
  const clock = mockEngine(on, { git: 'no-repo' })
  await startSession($)
  await clock.advance(2 * H + 60_000)
  expect(await footer($, 'desktop')).toBe('1,23 $')
  expect(await runSonar($, '')).toContain('Limite 5 h remis à zéro')
})

test('options : anglais, segments choisis (« context » ignoré), bandeau actif par l’option', { options: { language: 'en', clock: '24h', segments: 'context,quotas,cost', banner: true } }, async ($, on) => {
  mockEngine(on)
  await startSession($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BANNER, surface })
    expect((await ui.find({ type: 'Text', text: /^5h/ }))?.text).toMatch(/^5h limit 23%/)
    expect(await ui.find({ type: 'Text', text: /cost|branch|ctx|34/ })).toBeUndefined()
    await ui.unmount()
  }
  // Le coût au pied ; pas de branche (segment non choisi).
  expect(await footer($, 'desktop')).toBe('$1.23')
  expect(await runSonar($, '')).toContain('Sonar: footer + banner')
  expect(await runSonar($, 'footer')).toContain('unknown argument: "footer"')
  expect(await runSonar($, 'banner off')).toBe('Banner removed: footer only.')
  expect(await runSonar($, 'banner')).toBe('Banner shown: limits and cache above the prompt, the rest in the footer.')
})

test('ancienne option placement = banner : plus lue (0.9.0), pied seul', { options: { ...FR.options, placement: 'banner' } }, async ($, on) => {
  mockEngine(on)
  await startSession($)
  const ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('(moteur)')
  await ui.unmount()
})

// Discriminant là où Intl du moteur répond en-US (Linux : rouge prouvé sous Ubuntu sans le correctif) ; sous un Windows
// français il passerait aussi sans lui.
test('Linux / macOS en terminal : la langue vient de LANG (Intl y répond en-US)', { options: { language: 'auto', clock: 'auto' } }, async ($, on) => {
  mockEngine(on)
  mock.env(on, { LANG: 'fr_FR.UTF-8' })
  await startSession($)
  expect(await runSonar($, 'bandeau off')).toBe('Bandeau retiré : le pied seul.')
  expect(await footer($, 'terminal')).toContain('1,23 $')
})

test('LANG en français mais option « en » : l’option l’emporte', { options: { language: 'en', clock: '24h' } }, async ($, on) => {
  mockEngine(on)
  mock.env(on, { LANG: 'fr_FR.UTF-8' })
  await startSession($)
  expect(await runSonar($, 'banner off')).toBe('Banner removed: footer only.')
})

test('hors abonnement : ni quotas ni coût connus, le pied reste vide', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await $.session.measure({ context: { tokens: 20_000, window: 1_000_000, percent: 2 }, rateLimits: [], changed: ['context'] })
  expect(await footer($, 'desktop')).toBe('')
  expect(await runSonar($, '')).toMatch(/^Pas encore de mesure[^\n]*\nSonar : pied/)
})

// Le disque sous le mod : un dictionnaire chemin → texte. Le moteur rend les chemins absolus (antislashs sous Windows).
// Hors Windows (session cloud), « C:/Users/moi/… » n'est pas absolu : le moteur le met sous le dossier courant
// (« /…/C:/Users/moi/… »), ce qui faisait échouer le test du journal le 30/10. La clé repart de la lettre de lecteur.
const key = (x: string) => {
  const s = x.replace(/\\/g, '/')
  return /[A-Za-z]:\/.*$/.exec(s)?.[0] ?? s
}
function mockDisk(on: On, files: Record<string, string> = {}) {
  const state = { files, failing: false }
  const p = key
  on('fs.exists', (_, e) => ({ value: p(e.path) in files }))
  on('fs.read', (_, e) => {
    if (!(p(e.path) in files)) throw new Error('ENOENT')
    return { value: files[p(e.path)]! }
  })
  on('fs.write', (_, e) => {
    if (state.failing) throw new Error('disque plein')
    files[p(e.path)] = e.text
    return { value: undefined }
  })
  return state
}
const LOG_PATH = 'C:/Users/moi/.claude/sonar/quota-log.jsonl'
const lines = (f: Record<string, string>, p = LOG_PATH) => (f[p] ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l))
const waitFor = () => new Promise(r => setTimeout(r, 20))

test('journal des quotas : désactivé par défaut, rien n’est écrit', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, { USERPROFILE: 'C:\\Users\\moi' })
  const { files: f } = mockDisk(on)
  await startSession($)
  await waitFor()
  expect(Object.keys(f)).toEqual([])
  expect(await runSonar($, '')).not.toContain('Relevés')
})

test('journal des quotas : une ligne par changement, chemin par défaut, nommé dans /sonar', { options: { ...FR.options, quotaLog: true } }, async ($, on) => {
  const clock = mockEngine(on, { git: 'no-repo' })
  mock.env(on, { USERPROFILE: 'C:\\Users\\moi' })
  const { files: f } = mockDisk(on)
  await startSession($)
  await waitFor()
  expect(lines(f)).toEqual([{
    ts: iso(T0),
    five_hour: { pct: 23, resets_at: iso(T0 + 2 * H).replace('.000Z', 'Z') },
    seven_day: { pct: 41, resets_at: iso(T0 + 72 * H).replace('.000Z', 'Z') },
  }])
  // Même chiffres : aucune ligne ; un % qui bouge : une ligne.
  await clock.advance(60_000)
  await $.session.measure(USAGE)
  await waitFor()
  expect(lines(f).length).toBe(1)
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 24 }, QUOTAS[1]!] })
  await waitFor()
  expect(lines(f).map(l => l.five_hour.pct)).toEqual([23, 24])
  expect(lines(f)[1].ts).toBe(iso(T0 + 60_000))
  expect(await runSonar($, '')).toContain(`Relevés de quota : ${LOG_PATH}`)
})

test('journal des quotas : chemin choisi, ligne déjà écrite par une autre session non dupliquée, disque en panne sans effet', { options: { ...FR.options, quotaLog: true, quotaLogPath: 'D:/releves/q.jsonl' } }, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  const existing = `{"ts":"x","five_hour":{"pct":23,"resets_at":"${iso(T0 + 2 * H).replace('.000Z', 'Z')}"},"seven_day":{"pct":41,"resets_at":"${iso(T0 + 72 * H).replace('.000Z', 'Z')}"}}\n`
  const d = mockDisk(on, { 'D:/releves/q.jsonl': existing })
  await startSession($)
  await waitFor()
  expect(d.files['D:/releves/q.jsonl']).toBe(existing)
  d.failing = true
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 30 }] })
  await waitFor()
  // L'affichage n'en souffre pas.
  expect(await runSonar($, '')).toContain('Limite 5 h 30 %')
})

// Session froide (issue #33) : le moteur ne donne les quotas qu'après la 1re réponse ; le dernier relevé gardé les remplace.
const KEPT = { ts: iso(T0 - 2 * H), five_hour: { pct: 87, resets_at: iso(T0 + H).replace('.000Z', 'Z') }, seven_day: { pct: 47, resets_at: iso(T0 + 72 * H).replace('.000Z', 'Z') } }

test('session froide : le dernier relevé d’une autre session s’affiche comme minimum, en pâle, la valeur vive le remplace', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })
  // Une première session reçoit des quotas : ils sont gardés.
  await startSession($)
  await waitFor()
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  // Une session neuve, sans réponse : le relevé, marqué « ≥ ».
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  expect(await runSonar($, '')).toMatch(/Limite 5 h ≥ 23 % \(reset \d\d:\d\d\)\nSemaine ≥ 41 % \(reset /)
  await runSonar($, 'bandeau')
  const desktop = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  // Pâle, et dans la couleur de sa barre : sous les seuils, le bleu.
  expect((await desktop.find({ type: 'Text', text: /^≥ 23 %$/ }))?.props).toMatchObject({ dimColor: true, color: '#5b8def' })
  await desktop.unmount()
  // La 1re réponse : la valeur vive, sans « ≥ ».
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 30 }, QUOTAS[1]!] })
  const r = await runSonar($, '')
  expect(r).toContain('Limite 5 h 30 %')
  expect(r).not.toContain('≥')
})

test('session froide : relevé vieux de 2 h, son âge affiché ; la fenêtre 5 h se remet pendant l’attente, la semaine reste', FR, async ($, on) => {
  const clock = mockEngine(on, { git: 'no-repo', store: { releve: KEPT } })
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  expect(await runSonar($, '')).toMatch(/Limite 5 h ≥ 87 % \(il y a 2 h, reset \d\d:\d\d\)\nSemaine ≥ 47 % \(il y a 2 h, reset /)
  await clock.advance(H + 60_000)
  const r = await runSonar($, '')
  expect(r).not.toContain('Limite 5 h')
  expect(r).toMatch(/Semaine ≥ 47 % \(il y a 3 h, reset /)
})

test('session froide : relevé d’un autre compte, rien', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo', store: { releve: { ...KEPT, compte: 'compte-b' } } })
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  const r = await runSonar($, '')
  expect(r).not.toContain('Limite 5 h')
  expect(r).not.toContain('semaine')
})

test('session froide : la valeur vive remplace le relevé même plus basse ; jauge du relevé pâle, sans ligne de temps', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo', store: { releve: KEPT } })
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await runSonar($, 'bandeau')
  const desktop = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  const sources = (await desktop.findAll({ type: 'Svg' } as never) as { props?: { source?: string } }[]).map(s => s.props?.source ?? '')
  const text = (await desktop.find({ type: 'Text', text: /^≥ 87 %$/ }))?.props
  await desktop.unmount()
  expect(sources[0]).toContain('<g opacity="0.5">')
  expect(sources[0]).not.toMatch(/#3fa66b|#e5484d|#5b8def|mask/)
  // Relevé gardé à 87 % (au-delà du seuil de 70 %) : usage seul, sans temps ; barre et texte orange, tous deux pâles.
  expect(rects(sources[0]!).slice(1)).toEqual([{ w: 87, fill: '#e0913a' }])
  expect(text).toMatchObject({ dimColor: true, color: '#e0913a' })
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 30 }, QUOTAS[1]!] })
  const r = await runSonar($, '')
  expect(r).toContain('Limite 5 h 30 %')
  expect(r).not.toContain('≥')
})

test('relevé gardé : une session sans compte connu (terminal) n’écrase pas celui d’un compte', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo', store: { releve: { ...KEPT, compte: 'compte-a' } } })
  await startSession($)
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 30 }, QUOTAS[1]!] })
  await waitFor()
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  // Session froide : toujours le relevé du compte A (87 %), pas les 30 % de la session sans compte.
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  expect(await runSonar($, '')).toMatch(/Limite 5 h ≥ 87 % \(il y a 2 h, reset /)
})

// Issue #37 : une croix pour fermer le bandeau depuis le bandeau lui-même, sur le bureau seulement.
test('bandeau : la croix du bureau le ferme comme « bandeau off », le dit en toast, le choix est gardé ; pas de croix au terminal', FR, async ($, on) => {
  mockEngine(on, { ownStore: true })
  const store = visibleStore(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  await startSession($)
  await runSonar($, 'bandeau')
  // Terminal : le texte seul, sans bouton. VS Code a le Svg (jauges dessinées) mais pas la croix : bureau seulement.
  const terminal = await $.ui.mount({ ...BANNER, surface: 'terminal' })
  expect(await terminal.find({ type: 'Button' })).toBeUndefined()
  await terminal.unmount()
  const vscode = await $.ui.mount({ ...BANNER, surface: 'vscode' })
  expect((await vscode.findAll({ type: 'Svg' } as never)).length).toBeGreaterThan(0)
  expect(await vscode.find({ type: 'Button' })).toBeUndefined()
  await vscode.unmount()
  // Bureau : une seule croix, le bouton de fermeture de la zone (l'appli le pose à son bord), discrète, nommée.
  const desktop = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  const buttons = await desktop.findAll({ type: 'Button' }) as { props: { role?: string; label?: string; dimColor?: boolean; plain?: boolean } }[]
  // Le libellé est le glyphe : l'appli dessine toujours le libellé (vu le 28/11, « Fermer le bandeau » en toutes lettres
  // prenait une colonne, même avec role="dismiss" ou un « × » en enfant).
  expect(buttons.map(b => [b.props.label, b.props.dimColor, b.props.plain, b.props.role])).toEqual([['×', true, true, undefined]])
  // La croix reste à part des jauges : une rangée [jauges | croix], la croix en haut, les jauges prennent la place.
  const rows = await desktop.findAll({ type: 'Box' }) as { props: { flexWrap?: unknown; flexGrow?: unknown; alignItems?: unknown; flexDirection?: unknown } }[]
  const gaugeRow = rows.find(b => b.props.flexWrap === 'wrap')?.props as { flexGrow?: unknown; minWidth?: unknown } | undefined
  expect([gaugeRow?.flexGrow, gaugeRow?.minWidth]).toEqual([1, 0])
  expect(rows.some(b => b.props.flexDirection === 'row' && b.props.alignItems === 'flex-start')).toBe(true)
  await desktop.press({ key: 'close' })
  await desktop.unmount()
  // Fermé : la zone revient au moteur, le pied reste, un toast dit comment le rouvrir, le choix est dans le store.
  const closed = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await closed.find({ type: 'Text' }))?.text).toBe('(moteur)')
  await closed.unmount()
  expect(await footer($, 'desktop')).toBe('1,23 $')
  expect(toasts).toEqual(['Bandeau retiré. /sonar bandeau pour le rouvrir.'])
  expect(store.bandeau).toBe(false)
  // Rouvert par la commande, la croix revient.
  await runSonar($, 'bandeau')
  const reopened = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect(await reopened.find({ type: 'Button' })).toBeDefined()
  await reopened.unmount()
})

test('bandeau en anglais : toast en anglais', { options: { language: 'en', clock: '24h', banner: true } }, async ($, on) => {
  mockEngine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  await startSession($)
  const desktop = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  await desktop.press({ key: 'close' })
  await desktop.unmount()
  expect(toasts).toEqual(['Banner removed. /sonar banner to bring it back.'])
})

// Session chaude silencieuse (issue #35) : une autre session écrit un relevé plus récent dans le store partagé.
test('session silencieuse : le relevé plus récent d’une autre session remplace sa valeur vive, sans « ≥ », avec son âge', FR, async ($, on) => {
  // Store partagé visible du test : ce qu'une autre session y écrit, la session le lit au dessin suivant.
  const clock = mockEngine(on, { git: 'no-repo', ownStore: true })
  const store = visibleStore(on)
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })
  await startSession($)
  await waitFor()
  // Sa propre écriture ne compte pas pour plus récente.
  expect(await runSonar($, '')).toMatch(/Limite 5 h 23 % \(reset /)
  // 3 h plus tard, une autre session (même compte) a écrit 75 % il y a 1 h 30.
  await clock.advance(3 * H)
  const end5 = iso(T0 + 4 * H).replace('.000Z', 'Z')
  store.releve = { ts: iso(T0 + 90 * 60_000), compte: 'compte-a', five_hour: { pct: 75, resets_at: end5 }, seven_day: KEPT.seven_day }
  const r = await runSonar($, '')
  expect(r).toMatch(/Limite 5 h 75 % \(il y a 1 h, .*reset /)
  expect(r).not.toContain('≥')
  expect(r).toMatch(/Semaine 47 % \(il y a 1 h, /)
  // Un autre compte : retour aux valeurs vives (5 h remise entre-temps, sans âge ; semaine vieille de 3 h).
  store.releve = { ts: iso(T0 + 2 * H), compte: 'compte-b', five_hour: { pct: 99, resets_at: end5 } }
  const b = await runSonar($, '')
  expect(b).toMatch(/Limite 5 h remis à zéro\nSemaine 41 % \(il y a 3 h, /)
  expect(b).not.toContain('99')
  // La mesure vive suivante reprend la main.
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 80, resetsAt: end5 }, QUOTAS[1]!] })
  const v = await runSonar($, '')
  expect(v).toContain('Limite 5 h 80 %')
  expect(v).not.toContain('il y a')
})

test('relevé gardé : mêmes chiffres 90 min plus tard, l’âge repart de la dernière lecture', FR, async ($, on) => {
  const clock = mockEngine(on, { git: 'no-repo' })
  await startSession($)
  await waitFor()
  await clock.advance(90 * 60_000)
  await $.session.measure(USAGE)
  await waitFor()
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  const r = await runSonar($, '')
  expect(r).toMatch(/Limite 5 h ≥ 23 % \(reset /)
  expect(r).not.toContain('il y a')
})

test('robustesse : réponse synthétique ignorée, erreur I/O du petit journal repliée sur la fiche, store refusé dans /sonar, session.end/start nettoient', FR, async ($, on) => {
  const clock = mockEngine(on, { git: 'no-repo', ownStore: true })
  let storeFailing = false
  const store: Record<string, unknown> = {}
  on('store.get' as never, ((_: unknown, e: { key: string }) => ({ value: store[e.key] })) as never)
  on('store.set' as never, ((_: unknown, e: { key: string; value: unknown }) => {
    if (storeFailing) throw new Error('lecture seule')
    store[e.key] = e.value
    return { value: undefined }
  }) as never)
  on('store.delete' as never, ((_: unknown, e: { key: string }) => {
    if (storeFailing) throw new Error('lecture seule')
    delete store[e.key]
    return { value: undefined }
  }) as never)
  on('env.get', (_, e) => {
    if (e.name === 'CLAUDE_CONFIG_DIR') throw new Error('interdit')
    if (e.name === 'USERPROFILE') return { value: 'C:\\Users\\moi' }
    if (e.name === 'LOCALAPPDATA') return { value: APP_ENV.LOCALAPPDATA }
    if (e.name === 'CLAUDE_CODE_ACCOUNT_UUID') return { value: APP_ENV.CLAUDE_CODE_ACCOUNT_UUID }
    if (e.name === 'CLAUDE_CODE_ORGANIZATION_UUID') return { value: APP_ENV.CLAUDE_CODE_ORGANIZATION_UUID }
    if (e.name === 'CLAUDE_CODE_HOST_SESSION_ID') return { value: APP_ENV.CLAUDE_CODE_HOST_SESSION_ID }
    return { value: undefined }
  })
  const f = `${PROJECTS}/C--Code-projet-a/${SESSION}.jsonl`
  let readLog = false
  on('session.id', () => ({ value: SESSION }))
  on('session.cwd', () => ({ value: 'C:\\Code\\projet-a' }))
  on('fs.stat', (_, e) => {
    const k = key(e.path)
    if (k === f) return { value: { kind: 'file' as const, size: 100, mtimeMs: 0, isLink: false } }
    if (k === RECORD_PATH) return { value: { kind: 'file' as const, size: 100, mtimeMs: 0, isLink: false } }
    throw new Error('ENOENT')
  })
  on('fs.list', () => ({ value: [{ name: 'claude_x1', kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false }] }))
  on('fs.read', (_, e) => {
    const k = key(e.path)
    if (k === f) {
      if (!readLog) throw new Error('EACCES')
      return { value: '' }
    }
    if (k === RECORD_PATH) return { value: record(SESSION, T0 - 10 * 60_000) }
    throw new Error('ENOENT')
  })
  let step = 0
  on('turn.step', async function* (_, e) {
    step++
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const,
      usage: step === 2
        ? { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: '<synthetic>' }
        : { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: 90, cache_creation_input_tokens: 10, model: 'claude-opus-5-5' },
    }
  })
  // Petit journal illisible (EACCES) + CLAUDE_CONFIG_DIR refusé → repli sur USERPROFILE et sur la fiche (❔).
  await startSession($)
  await waitFor()
  expect(await footer($, 'desktop')).toBe('❔ 1,23 $')
  // Réponse normale puis réponse <synthetic> : la synthétique ne remplace ni le cache ni le modèle.
  await runTurn($, 't1')
  expect(await footer($, 'desktop')).toBe('🔥 1,23 $')
  await runTurn($, 't2')
  expect(await footer($, 'desktop')).toBe('🔥 1,23 $')
  // Durée déduite (1h) après 10 min, puis oubliée sur session.end (contrairement à une durée forcée).
  await clock.advance(10 * 60_000)
  await runTurn($, 't3')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  expect(await state($)).toBe('Sonar : pied, durée du cache inconnue.')
  // Ré-entrée dans session.start : le cache, masque et ttl non forcé sont réinitialisés.
  await runTurn($, 't4')
  await runSonar($, 'masquer')
  expect(await footer($, 'desktop')).toBe('')
  readLog = true
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await waitFor()
  expect(await runSonar($, '')).not.toMatch(/Cache (chaud|froid|incertain)/)
  // Store en lecture seule : /sonar bandeau et /sonar ttl ne lèvent pas et n'annoncent pas un changement non gardé.
  storeFailing = true
  expect(await runSonar($, 'bandeau')).toBe('Sonar : pied, durée du cache inconnue.')
  expect(await runSonar($, 'ttl 1h')).not.toContain('forcée')
  expect(await runSonar($, 'ttl auto')).not.toContain('déduite')
})
