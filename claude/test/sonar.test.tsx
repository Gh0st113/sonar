import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

type Moteur = Parameters<TestBody>[0]
// Le moteur estampille `origin` et `presentation` d'une vraie commande ; le test n'en a pas besoin.
const commande = async ($: Moteur, args: string) => ((await $.command.run({ command: 'sonar', args } as never)) as { text?: string }).text ?? ''

const H = 3_600_000
const T0 = Date.parse('2026-10-27T12:00:00Z')
// Les textes attendus sont en français ; un test plus bas vérifie l'anglais.
const FR = { options: { language: 'fr', clock: '24h' } }
const iso = (ms: number) => new Date(ms).toISOString()
// Symboles de l'ancien affichage : plus aucun dans le détail de /sonar (le pied, lui, garde 🔥 ❄️ ❔ ⎇ et « · »).
const SYMBOLES = /[⚠🔥❄❔⎇●→≈↺·]/u

const QUOTAS = [
  { kind: 'five_hour', percentUsed: 23, resetsAt: iso(T0 + 2 * H) },
  { kind: 'seven_day', percentUsed: 41, resetsAt: iso(T0 + 72 * H) },
]
const MESURE = { context: { tokens: 68_000, window: 200_000, percent: 34 }, rateLimits: QUOTAS, cost: { usd: 1.234 }, changed: ['context', 'rateLimits', 'cost'] as ('context' | 'rateLimits' | 'cost')[] }

const PIED = { plugin: 'sonar', component: 'SessionMode', props: { modes: [] as string[] } } as const
const BANDEAU = {
  plugin: 'sonar', component: 'AbovePrompt',
  props: { hasSurvey: false, isWorking: false, maxRows: 4, bodyColumns: 120, scroll: { offset: 0, bodyRows: 4 }, view: {} },
} as const
// Chaque <rect> d'une jauge : largeur (en % ou en px) et couleur. Tous partent de 0, sans masque : un rectangle décalé
// (`x=`) ou masqué (`mask=`) porte `inattendu`, ce qui fait échouer la comparaison.
const rects = (s: string) => [...s.matchAll(/<rect ([^>]*)\/>/g)].map(([, a]) => {
  const n = (k: string) => Number((new RegExp(`(?:^| )${k}="([\\d.]+)%?"`).exec(a!) ?? [])[1] ?? 0)
  return { w: n('width'), fill: /fill="([^"]+)"/.exec(a!)?.[1], ...(/(?:^| )x=|mask=/.test(a!) ? { inattendu: true } : {}) }
})
const INDICE = { plugin: 'sonar', component: 'PromptHint', props: { isDraft: false, isWorking: false, hint: '? for shortcuts' } } as const
const PANNEAU = {
  plugin: 'sonar', component: 'Pane', requestId: 'sonar',
  props: { title: 'Sonar', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

// Le « moteur » sous le mod : ce que le test répond à ses appels, et le dessin par défaut de chaque composant.
// `panneau` : ce que répond $.ui.open (placé ou non).
// `tail` : ce que répond `tail -c` (Linux, macOS) ; absent, tail est introuvable (Windows). `argvTail` : son dernier appel.
// `surfaces` : où la session s'affiche (bureau et terminal par défaut). `gitLances` : nombre de `git status`. `ouverts` : ce que répond $.ui.panes.
// `gitLent` : git répond après 20 ms. `gitCasse` : git tombe en panne en cours de test.
// `store` : ce que le store du mod contient déjà (choix d'une version d'avant). `statuts` : appels à $.ui.status.
let argvTail: string[] = []
let statuts = 0
let gitLances = 0
let gitCasse = false
let ouverts: { id: string }[] = []
// `storeLibre` : pas de store simulé, le test branche le sien.
function moteur(on: On, opts: { git?: 'ok' | 'main' | 'panne' | 'hors-depot'; panneau?: boolean; tail?: string; store?: Record<string, unknown>; storeLibre?: boolean; surfaces?: ('desktop' | 'terminal')[] | 'panne'; gitLent?: boolean } = {}) {
  const horloge = mock.clock(on, { now: T0 })
  // Remis à zéro : un appel d'un test précédent ne doit pas passer pour celui du test en cours.
  argvTail = []
  statuts = 0
  gitLances = 0
  ouverts = []
  gitCasse = false
  on('session.surfaces', () => {
    if (opts.surfaces === 'panne') throw new Error('inconnu de ce moteur')
    return { value: opts.surfaces ?? ['terminal', 'desktop'] }
  })
  on('ui.panes' as never, (() => ({ value: ouverts })) as never)
  if (!opts.storeLibre) mock.store(on, opts.store)
  on('command.register', () => ({ value: { command: 'sonar' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: T0, context: { window: 200_000 }, rateLimits: [] } }))
  on('session.repo', () => ({ value: opts.git === 'hors-depot' ? null : { root: 'C:/Code/projet-a', remote: 'git@github.com:octo/projet-a.git', internal: false, name: null } }))
  on('process.run', async (_, e) => {
    if (e.argv[0] === 'tail') {
      argvTail = [...e.argv]
      if (opts.tail === undefined) throw new Error('tail introuvable')
      return { value: { exitCode: 0, stdout: opts.tail, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    gitLances++
    if (opts.gitLent) await new Promise(r => setTimeout(r, 20))
    if (opts.git === 'panne' || gitCasse) throw new Error('git introuvable')
    const tete = opts.git === 'main' ? '## main...origin/main' : '## feat/x...origin/feat/x'
    return { value: { exitCode: 0, stdout: `${tete}\n M a.js\n?? b.js\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.end', () => ({ sessionId: 's1' }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.status', () => {
    statuts++
    return { value: undefined }
  })
  on('ui.open', (_, e) => {
    if (opts.panneau) ouverts = [{ id: e.id }]
    return { value: opts.panneau ? { isPlaced: true } : { isPlaced: false, reason: 'pas de surface' } }
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    if (e.component === 'SessionMode') return <Text>{(e.props as { modes: string[] }).modes.join(' & ') || '(rien)'}</Text>
    if (e.component === 'PromptHint') return <Text>{(e.props as { hint: string }).hint}</Text>
    return <Text>(moteur)</Text>
  })
  return horloge
}

// Store du mod visible du test (avec `storeLibre`) : ce que le mod y écrit, et ce qu'une autre session y mettrait.
function storeVisible(on: On, depart: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = { ...depart }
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

async function demarrer($: Moteur) {
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await $.session.measure(MESURE)
}

// Texte du pied tel qu'il s'affiche ; vide quand le pied du moteur de test ne montre rien (« (rien) »).
async function pied($: Moteur, surface: 'terminal' | 'desktop', modes: string[] = []) {
  const ui = await $.ui.mount({ ...PIED, props: { modes }, surface })
  const t = (await ui.find({ type: 'Text' }))?.text ?? ''
  await ui.unmount()
  return t === '(rien)' ? '' : t
}

test('pied (défaut) : cas normal = coût, et la branche hors du bureau (l’appli l’y montre), ni semaine, ni contexte, ni % des 5 h', FR, async ($, on) => {
  moteur(on)
  await demarrer($)
  expect(await pied($, 'terminal')).toBe('1,23 $ · ⎇ x')
  expect(await pied($, 'desktop')).toBe('1,23 $')
  // Sur le bureau, notre dessin remplace celui du moteur : un mode natif reste devant.
  expect(await pied($, 'desktop', ['focus'])).toBe('focus & 1,23 $')
})

test('branche protégée : jamais au pied du bureau, en orange dans le panneau ; les limites (5 h, semaine) jamais au pied, même en alerte', FR, async ($, on) => {
  moteur(on, { git: 'main' })
  await demarrer($)
  const calme = await $.ui.mount({ ...PIED, surface: 'desktop' })
  expect((await calme.find({ type: 'Text' }))?.text).toBe('1,23 $')
  // Rien d'orange au pied quand tout va bien.
  expect((await calme.findAll({ type: 'Text' })).map(t => t.props.color).filter(Boolean)).toEqual([])
  await calme.unmount()
  const panneau = await $.ui.mount({ ...PANNEAU, surface: 'desktop' })
  expect((await panneau.find({ type: 'Text', text: /^main$/ }))?.props.color).toBe('warning')
  await panneau.unmount()
  // 5 h : 3 h écoulées sur 5, 80 % utilisés = 20 points d'avance ; semaine à 95 % : ni l'une ni l'autre au pied.
  await $.session.measure({ ...MESURE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 80 }, { ...QUOTAS[1]!, percentUsed: 95 }] })
  expect(await pied($, 'terminal')).toBe('1,23 $ · ⎇ main')
  const ui = await $.ui.mount({ ...PIED, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /rapide|80/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /95/ })).toBeUndefined()
  await ui.unmount()
  expect(await commande($, '')).toContain('Semaine 95 %')
})

test('/sonar : le panneau s’ouvre (jauges sur le bureau, texte sur le terminal) ; sinon le détail en texte', FR, async ($, on) => {
  moteur(on, { panneau: true })
  await demarrer($)
  const r = await commande($, '')
  expect(r).not.toContain('semaine')
  expect(r).toContain('Sonar : pied')
  const bureau = await $.ui.mount({ ...PANNEAU, surface: 'desktop' })
  expect((await bureau.find({ type: 'Text', text: /^Semaine/ }))?.text).toMatch(/^Semaine 41 % \(20 %\/j, reset \S+ \d\d:\d\d\)$/)
  expect((await bureau.find({ type: 'Svg' } as never) as { props?: { alt?: string } } | undefined)?.props?.alt).toBe('Limite 5 h 23 %')
  expect(await bureau.find({ type: 'Text', text: /ctx|contexte/ })).toBeUndefined()
  expect((await bureau.find({ type: 'Text', text: /Sonar : pied/ }))?.text).toContain('durée du cache inconnue')
  await bureau.unmount()
  const terminal = await $.ui.mount({ ...PANNEAU, surface: 'terminal' })
  expect(await terminal.find({ type: 'Text', text: /^branche feat\/x \(projet-a, 2 modifiés\)$/ })).toBeDefined()
  await terminal.unmount()
})

test('/sonar sans panneau placé : une ligne par élément, sans contexte ni anciens symboles', FR, async ($, on) => {
  moteur(on)
  await demarrer($)
  const r = await commande($, '')
  const [l5, l7, branche, cout] = r.split('\n')
  expect(l5).toMatch(/^Limite 5 h 23 % \(reset \d\d:\d\d\)$/)
  expect(l7).toMatch(/^Semaine 41 % \(20 %\/j, reset \S+ \d\d:\d\d\)$/)
  expect(branche).toBe('branche feat/x (projet-a, 2 modifiés)')
  expect(cout).toBe('coût 1,23 $')
  expect(r).not.toMatch(/ctx|contexte|undefined|NaN/)
  expect(r).not.toMatch(SYMBOLES)
})

test('jauge du cache chaud : orange sanguin, bleue sur les 20 derniers % de sa durée de vie ; froid, piste vide', FR, async ($, on) => {
  const horloge = moteur(on)
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const,
      usage: { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: 92, cache_creation_input_tokens: 4, model: 'claude-opus-5-5' },
    }
  })
  await demarrer($)
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 3 })) { /* rien */ }
  await commande($, 'bandeau')
  const barre = async () => {
    const ui = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
    const s = (await ui.findAll({ type: 'Svg' } as never) as { props?: { source?: string; alt?: string } }[]).map(x => x.props ?? {}).find(x => x.alt?.startsWith('Cache'))
    const texte = (await ui.find({ type: 'Text', text: /^(chaud|froid)$/ }))?.props.color
    await ui.unmount()
    // Au terminal, sans hex : la clé de thème la plus proche de la même couleur.
    const term = await $.ui.mount({ ...BANDEAU, surface: 'terminal' })
    const theme = (await term.find({ type: 'Text', text: /^(chaud|froid)$/ }))?.props.color
    await term.unmount()
    return { texte, theme, barre: rects(s?.source ?? '').slice(1) }
  }
  // Durée de vie encore inconnue : 5 min au moins. 3 min plus tard, 40 % restent : orange sanguin, « chaud » aussi
  // (au terminal, « claude », l'orange rouille).
  await horloge.advance(3 * 60_000)
  expect(await barre()).toEqual({ texte: '#d9480f', theme: 'claude', barre: [{ w: 40, fill: '#d9480f' }] })
  // 4 min 30 : 10 % restent, sous le seuil des 20 % : bleu, « bientôt froid » (au terminal, « suggestion »).
  await horloge.advance(90_000)
  expect(await barre()).toEqual({ texte: '#5b8def', theme: 'suggestion', barre: [{ w: 10, fill: '#5b8def' }] })
  // Au-delà, le cache n'est plus chaud : plus de barre colorée, « froid » garde la couleur du thème.
  await horloge.advance(H)
  expect(await barre()).toEqual({ texte: 'warning', theme: 'warning', barre: [] })
})

test('cache : la réponse du fil principal compte, celle d’un sous-agent non ; froid après 1 h, alors au pied', FR, async ($, on) => {
  const horloge = moteur(on)
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const,
      usage: e.agentId
        ? { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: 'claude-haiku-5-5' }
        : { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: 92, cache_creation_input_tokens: 4, model: 'claude-opus-5-5' },
      agentId: e.agentId,
    }
  })
  await demarrer($)
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 3 })) { /* rien */ }
  for await (const _ of $.turn.step({ turnId: 't2', index: 0, model: 'claude-haiku-5-5', messageCount: 1, agentId: 'a1' })) { /* rien */ }
  // Cache chaud : 🔥 devant le coût ; le détail (durée de vie encore inconnue : « au moins ») dans /sonar.
  expect(await pied($, 'desktop')).toBe('🔥 1,23 $')
  expect(await commande($, '')).toMatch(/Cache chaud \(92 % relu, au moins jusqu'à \d\d:\d\d\)/)
  await horloge.advance(H + 60_000)
  // Froid : ❄️, en orange.
  expect(await pied($, 'desktop')).toBe('❄️ 1,23 $')
  expect(await pied($, 'terminal')).toBe('❄️ 1,23 $ · ⎇ x')
  const ui = await $.ui.mount({ ...PIED, surface: 'desktop' })
  // Le cadre, puis la valeur, seule à porter la couleur.
  expect((await ui.findAll({ type: 'Text', text: /^❄️ 1,23 \$$/ })).map(t => t.props.color).filter(Boolean)).toEqual(['warning'])
  await ui.unmount()
  expect(await commande($, '')).toContain('Cache froid')
  // Bandeau actif : le cache y passe, le pied garde le reste sans l'icône ; retiré, l'icône revient.
  expect(await commande($, 'bandeau')).toBe('Bandeau affiché : quotas et cache au-dessus de la saisie, le reste au pied.')
  expect(await pied($, 'desktop')).toBe('1,23 $')
  expect(await pied($, 'terminal')).toBe('1,23 $ · ⎇ x')
  const haut = await $.ui.mount({ ...BANDEAU, surface: 'terminal' })
  expect((await haut.find({ type: 'Text', text: /^Limite 5 h/ }))?.text).toMatch(/ {3}Cache froid$/)
  await haut.unmount()
  // Sur le bureau, la jauge du cache (sans temps écoulé) a la hauteur des quotas, chacune dans sa colonne.
  const bureau = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  const svgs = (await bureau.findAll({ type: 'Svg' } as never) as { props?: { source?: string; height?: number; alt?: string } }[]).map(s => s.props ?? {})
  const colonnes = (await bureau.findAll({ type: 'Box' }) as { props: { width?: unknown } }[]).filter(b => b.props.width === '30%')
  await bureau.unmount()
  expect(svgs.map(s => s.alt)).toEqual(['Limite 5 h 23 %', 'Semaine 41 %', 'Cache froid'])
  expect(svgs.map(s => s.height)).toEqual([8, 8, 8])
  expect(colonnes).toHaveLength(3)
  expect(svgs[2]!.source).not.toMatch(/#5b8def|mask/)
  expect(await commande($, 'bandeau off')).toBe('Bandeau retiré : le pied seul.')
  expect(await pied($, 'desktop')).toBe('❄️ 1,23 $')
})

// Journal local d'une session, tel que Claude Code l'écrit : une ligne JSON par événement.
const SESSION = 'c0ffee00-1111-2222-3333-444455556666'
const PROJETS = 'C:/Users/moi/.claude/projects'
const reponseJsonl = (a: number) => [
  JSON.stringify({ type: 'user', isSidechain: false, timestamp: iso(a - 2000), message: { role: 'user', content: 'q' } }),
  JSON.stringify({
    type: 'assistant', isSidechain: false, timestamp: iso(a),
    message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 4, cache_read_input_tokens: 900, cache_creation_input_tokens: 96, cache_creation: { ephemeral_1h_input_tokens: 96, ephemeral_5m_input_tokens: 0 } } },
  }),
].join('\n') + '\n'

// Le dossier des projets : un sous-dossier par projet, le journal de la session dans l'un d'eux.
function projets(on: On, fichiersBruts: Record<string, string>, taillesBrutes: Record<string, number> = {}, cwd?: string) {
  // Sous Windows, le moteur rend « /home/moi/… » absolu sur le lecteur courant (« C:\home\moi\… ») : le test Linux
  // échouait sous Windows (07/11). Les chemins se comparent donc sans lettre de lecteur, des deux côtés.
  const p = (x: string) => cle(x).replace(/^[A-Za-z]:/, '')
  const sansLecteur = <T,>(o: Record<string, T>) => {
    const r = Object.fromEntries(Object.entries(o).map(([k, v]) => [p(k), v]))
    // Deux chemins qui ne diffèrent que par le lecteur (C:/x, D:/x) se confondraient : refusé plutôt qu'écrasé.
    if (Object.keys(r).length !== Object.keys(o).length) throw new Error('projets() : deux chemins ne diffèrent que par le lecteur')
    return r
  }
  const fichiers = sansLecteur(fichiersBruts)
  const tailles = sansLecteur(taillesBrutes)
  const vu = { list: 0 }
  on('session.id', () => ({ value: SESSION }))
  on('session.cwd', () => {
    if (cwd === undefined) throw new Error('inconnu')
    return { value: cwd }
  })
  on('fs.list', (_, e) => {
    vu.list++
    const dir = p(e.path ?? '')
    const noms = [...new Set(Object.keys(fichiers).filter(f => f.startsWith(`${dir}/`)).map(f => f.slice(dir.length + 1).split('/')[0]!))]
    if (!noms.length) throw new Error('ENOENT')
    return { value: noms.map(name => ({ name, kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false })) }
  })
  on('fs.stat', (_, e) => {
    const f = p(e.path)
    if (!(f in fichiers)) throw new Error('ENOENT')
    return { value: { kind: 'file' as const, size: tailles[f] ?? fichiers[f]!.length, mtimeMs: 0, isLink: false } }
  })
  on('fs.read', (_, e) => {
    if (!(p(e.path) in fichiers)) throw new Error('ENOENT')
    return { value: fichiers[p(e.path)]! }
  })
  return vu
}

test('session ouverte avant le mod : l’état du cache vient de son journal, sans attendre un message', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot' })
  mock.env(on, { USERPROFILE: 'C:\\Users\\moi' })
  projets(on, {
    [`${PROJETS}/C--autre/autre-session.jsonl`]: reponseJsonl(T0 - 1000),
    [`${PROJETS}/C--Code-projet-a/${SESSION}.jsonl`]: reponseJsonl(T0 - 10 * 60_000),
  })
  await demarrer($)
  await attendre()
  // Réponse d'il y a 10 min qui a écrit sur 1 h : chaud, durée déduite du journal.
  const r = await commande($, '')
  expect(r).toMatch(/Cache chaud \(90 % relu, jusqu'à \d\d:\d\d\)/)
  expect(r).toContain('durée du cache 1h')
  expect(await pied($, 'desktop')).toBe('🔥 1,23 $')
})

test('session ouverte avant le mod : le dossier déduit du dossier courant, sans parcourir projects/', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot' })
  mock.env(on, { USERPROFILE: 'C:\\Users\\moi' })
  const vu = projets(on, { [`${PROJETS}/C--Code-projet-a/${SESSION}.jsonl`]: reponseJsonl(T0 - 10 * 60_000) }, {}, 'C:\\Code\\projet-a')
  await demarrer($)
  await attendre()
  expect(await commande($, '')).toMatch(/Cache chaud/)
  expect(vu.list).toBe(0)
})

test('session ouverte avant le mod : journal de plus de 4 Mio non lu, rien ne casse', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot' })
  mock.env(on, { USERPROFILE: 'C:\\Users\\moi' })
  const f = `${PROJETS}/C--Code-projet-a/${SESSION}.jsonl`
  projets(on, { [f]: reponseJsonl(T0 - 60_000) }, { [f]: 5 * 1024 * 1024 })
  await demarrer($)
  await attendre()
  expect(await commande($, '')).not.toMatch(/^cache /m)
  expect(await pied($, 'desktop')).toBe('1,23 $')
})

test('journal de plus de 4 Mio, Linux / macOS : sa fin lue par tail, état complet (taux et durée)', FR, async ($, on) => {
  // tail coupe au milieu d'une ligne : la première, illisible, est ignorée.
  moteur(on, { git: 'hors-depot', tail: `"tronquée","usage":{}}\n${reponseJsonl(T0 - 10 * 60_000)}` })
  mock.env(on, { HOME: '/home/moi' })
  const f = `/home/moi/.claude/projects/-home-moi-projet/${SESSION}.jsonl`
  projets(on, { [f]: 'jamais lu' }, { [f]: 5 * 1024 * 1024 }, '/home/moi/projet')
  await demarrer($)
  await attendre()
  const r = await commande($, '')
  expect(r).toMatch(/Cache chaud \(90 % relu, jusqu'à \d\d:\d\d\)/)
  expect(r).toContain('durée du cache 1h')
  expect(argvTail).toEqual(['tail', '-c', String(3 * 1024 * 1024), '--', f])
})

// Claude Desktop : fiche de la session, au chemin que donnent ses variables.
const APPLI = { USERPROFILE: 'C:\\Users\\moi', LOCALAPPDATA: 'C:\\Users\\moi\\AppData\\Local', CLAUDE_CODE_ACCOUNT_UUID: 'compte-1', CLAUDE_CODE_ORGANIZATION_UUID: 'org-1', CLAUDE_CODE_HOST_SESSION_ID: 'local_abc' }
const FICHE = 'C:/Users/moi/AppData/Local/Claude-Data/claude_x1/claude-code-sessions/compte-1/org-1/local_abc.json'
const fiche = (cli: string, t: number) => JSON.stringify({ sessionId: 'local_abc', cliSessionId: cli, model: 'opus', completedTurns: 2, lastActivityAt: t })

test('journal de plus de 4 Mio : l’heure vient de la fiche de Claude Desktop (froid après 1 h, sans taux)', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot' })
  mock.env(on, APPLI)
  const f = `${PROJETS}/C--Code-projet-a/${SESSION}.jsonl`
  projets(on, { [f]: reponseJsonl(T0 - 60_000), [FICHE]: fiche(SESSION, T0 - 2 * H) }, { [f]: 5 * 1024 * 1024 })
  await demarrer($)
  await attendre()
  expect(await pied($, 'desktop')).toBe('❄️ 1,23 $')
})

// Sans les variables de l'appli (test « plus de 4 Mio » plus haut) : rien, comme avant.
test('fiche de Claude Desktop seule (journal introuvable), il y a 10 min : incertain, sans taux', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot' })
  mock.env(on, APPLI)
  projets(on, { [`${PROJETS}/C--autre/x.jsonl`]: '', [FICHE]: fiche(SESSION, T0 - 10 * 60_000) })
  await demarrer($)
  await attendre()
  expect(await pied($, 'desktop')).toBe('❔ 1,23 $')
  expect(await commande($, '')).not.toMatch(/relu/)
})

test('journal de plus de 4 Mio dont la fin ne contient aucune réponse : repli sur la fiche de Claude Desktop', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot', tail: '{"type":"user"}\n' })
  mock.env(on, APPLI)
  const f = `${PROJETS}/C--Code-projet-a/${SESSION}.jsonl`
  projets(on, { [f]: 'jamais lu', [FICHE]: fiche(SESSION, T0 - 10 * 60_000) }, { [f]: 5 * 1024 * 1024 })
  await demarrer($)
  await attendre()
  expect(await pied($, 'desktop')).toBe('❔ 1,23 $')
})

// Le repli sur la fiche ne vaut que pour un journal trop gros ou introuvable : un petit journal lu en entier, sans réponse,
// dit qu'il n'y a encore rien (la fiche, plus vague, ne le contredit pas).
test('petit journal sans aucune réponse : pas de repli sur la fiche de Claude Desktop', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot' })
  mock.env(on, APPLI)
  const f = `${PROJETS}/C--Code-projet-a/${SESSION}.jsonl`
  projets(on, { [f]: '{"type":"user"}\n', [FICHE]: fiche(SESSION, T0 - 10 * 60_000) })
  await demarrer($)
  await attendre()
  expect(await pied($, 'desktop')).toBe('1,23 $')
})

test('fiche de Claude Desktop d’une autre session : rien', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot' })
  mock.env(on, APPLI)
  projets(on, { [`${PROJETS}/C--autre/x.jsonl`]: '', [FICHE]: fiche('autre-session', T0 - 10 * 60_000) })
  await demarrer($)
  await attendre()
  expect(await pied($, 'desktop')).toBe('1,23 $')
})

test('/sonar bandeau : quotas en jauges sur le bureau, une ligne sur le terminal, le pied garde le reste ; masquer puis afficher, bandeau off', FR, async ($, on) => {
  moteur(on)
  await demarrer($)
  // Semaine très en avance : alerte.
  await $.session.measure({ ...MESURE, rateLimits: [QUOTAS[0]!, { ...QUOTAS[1]!, percentUsed: 90 }] })
  await commande($, 'bandeau')
  const bureau = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  expect((await bureau.find({ type: 'Text', text: /^Semaine/ }))?.text).toMatch(/^Semaine 90 % \(.+\)$/)
  // Une couleur par jauge, la même pour la valeur et le bout de la barre : rouge en alerte, vert pour un quota à l'heure.
  expect((await bureau.find({ type: 'Text', text: /^90 %$/ }))?.props.color).toBe('#e5484d')
  expect((await bureau.find({ type: 'Text', text: /^23 %$/ }))?.props.color).toBe('#3fa66b')
  const svg = await bureau.find({ type: 'Svg' } as never) as { props?: { source?: string } } | undefined
  expect(svg?.props?.source).toMatch(/^<svg [^>]*>.*<\/svg>$/)
  // Une barre par quota : bleue de 0 jusqu'où usage et temps concordent, puis colorée jusqu'au plus avancé des deux, verte
  // quand le temps est devant (5 h : 23 % pour 60 % écoulé), orange quand l'usage est devant, rouge en alerte (semaine :
  // 90 % pour 57,1 %). Après la piste, la couleur va de 0 au bout et le bleu par-dessus : la jonction reste nette.
  const svgs = (await bureau.findAll({ type: 'Svg' } as never) as { props?: { source?: string; height?: number; width?: number } }[]).map(s => s.props ?? {})
  expect(svgs).toHaveLength(2)
  const [v5h, vSem] = [svgs[0]!.source ?? '', svgs[1]!.source ?? '']
  expect(rects(v5h).slice(1)).toEqual([{ w: 60, fill: '#3fa66b' }, { w: 23, fill: '#5b8def' }])
  expect(rects(vSem).slice(1)).toEqual([{ w: 90, fill: '#e5484d' }, { w: 57.1, fill: '#5b8def' }])
  for (const s of [v5h, vSem]) expect(s).not.toMatch(/mask|#d4a017/)
  // Largeur : celle de la colonne (pas de `width` : le dessin, en %, est borné par la place) ; une seule hauteur.
  for (const s of svgs) {
    expect([s.width, s.height]).toEqual([undefined, 8])
    expect(s.source).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="2000" height="8">/)
    expect(s.source).not.toContain('viewBox')
  }
  // Un texte qui passe à la ligne ne décale pas sa barre : chaque barre est posée en bas de sa colonne, les colonnes d'une
  // rangée ont la même hauteur (vu le 28/11 : « semaine … remise dim. » sur deux lignes poussait sa barre plus bas).
  const boites = await bureau.findAll({ type: 'Box' }) as { props: { width?: unknown; flexGrow?: unknown; minWidth?: unknown; justifyContent?: unknown; alignItems?: unknown; flexWrap?: unknown } }[]
  const colonnes = boites.filter(b => b.props.width === '30%')
  expect(colonnes.map(b => [b.props.flexGrow, b.props.minWidth, b.props.justifyContent])).toEqual([[1, 24, 'space-between'], [1, 24, 'space-between']])
  expect(boites.find(b => b.props.flexWrap === 'wrap')?.props.alignItems).toBe('stretch')
  // Un seul bouton : la croix de fermeture (test dédié plus bas).
  expect(await bureau.findAll({ type: 'Button' })).toHaveLength(1)
  // Branche et coût sont au pied, plus dans le bandeau.
  expect(await bureau.find({ type: 'Text', text: /branche|coût|1,23/ })).toBeUndefined()
  await bureau.unmount()
  expect(await pied($, 'desktop')).toBe('1,23 $')
  // Usage devant sans alerte (5 h : 65 % pour 60 % écoulé, sous les seuils) : orange, jamais rouge ni vert.
  await $.session.measure({ ...MESURE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 65 }, QUOTAS[1]!] })
  const avance = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  const s5h = ((await avance.findAll({ type: 'Svg' } as never))[0] as { props?: { source?: string } }).props?.source ?? ''
  expect((await avance.find({ type: 'Text', text: /^65 %$/ }))?.props.color).toBe('#e0913a')
  expect(s5h).toContain('#e0913a')
  expect(s5h).not.toMatch(/#3fa66b|#e5484d/)
  expect(rects(s5h).slice(1)).toEqual([{ w: 65, fill: '#e0913a' }, { w: 60, fill: '#5b8def' }])
  await avance.unmount()
  // Au terminal, l'orange de l'avance devient « warning ».
  const avanceTerm = await $.ui.mount({ ...BANDEAU, surface: 'terminal' })
  expect((await avanceTerm.find({ type: 'Text', text: /^65 %$/ }))?.props.color).toBe('warning')
  await avanceTerm.unmount()
  // Niveau « attention » (72 % pour 60 %) : orange, texte et barre ; plus de jaune.
  await $.session.measure({ ...MESURE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 72 }, QUOTAS[1]!] })
  const attention = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  const sAtt = ((await attention.findAll({ type: 'Svg' } as never))[0] as { props?: { source?: string } }).props?.source ?? ''
  expect((await attention.find({ type: 'Text', text: /^72 %$/ }))?.props.color).toBe('#e0913a')
  await attention.unmount()
  expect(sAtt).toContain('#e0913a')
  expect(sAtt).not.toContain('#d4a017')
  // Les seuils absolus l'emportent sur le rythme, même quand le bout de la barre est de la marge (longueurs inchangées) :
  // 92 % pour 96 % écoulé, rouge ; semaine 70 % pour 85,7 % écoulé, orange.
  await $.session.measure({ ...MESURE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 92, resetsAt: iso(T0 + 0.2 * H) }, { ...QUOTAS[1]!, percentUsed: 70, resetsAt: iso(T0 + 24 * H) }] })
  const marge = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  const [sMarge, sSem70] = (await marge.findAll({ type: 'Svg' } as never) as { props?: { source?: string } }[]).map(s => s.props?.source ?? '')
  expect((await marge.find({ type: 'Text', text: /^92 %$/ }))?.props.color).toBe('#e5484d')
  expect((await marge.find({ type: 'Text', text: /^70 %$/ }))?.props.color).toBe('#e0913a')
  await marge.unmount()
  expect(rects(sMarge!).slice(1)).toEqual([{ w: 96, fill: '#e5484d' }, { w: 92, fill: '#5b8def' }])
  expect(rects(sSem70!).slice(1)).toEqual([{ w: 85.7, fill: '#e0913a' }, { w: 70, fill: '#5b8def' }])
  await $.session.measure({ ...MESURE, rateLimits: [QUOTAS[0]!, { ...QUOTAS[1]!, percentUsed: 90 }] })
  const terminal = await $.ui.mount({ ...BANDEAU, surface: 'terminal' })
  expect((await terminal.find({ type: 'Text', text: /^Limite 5 h/ }))?.text).toMatch(/^Limite 5 h 23 % \(reset \d\d:\d\d\) {3}Semaine 90 % \(.+\)$/)
  // Au terminal, les clés de thème les plus proches : vert « success », rouge « error ».
  expect((await terminal.find({ type: 'Text', text: /^23 %$/ }))?.props.color).toBe('success')
  expect((await terminal.find({ type: 'Text', text: /^90 %$/ }))?.props.color).toBe('error')
  expect(await terminal.find({ type: 'Svg' } as never)).toBeUndefined()
  await terminal.unmount()
  expect(await pied($, 'terminal')).toBe('1,23 $ · ⎇ x')
  // Masquer cache le bandeau et le pied ; afficher remet les deux.
  await commande($, 'masquer')
  const cache = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  expect(await cache.find({ type: 'Text', text: /Semaine/ })).toBeUndefined()
  await cache.unmount()
  expect(await pied($, 'desktop')).toBe('')
  await commande($, 'afficher')
  const remis = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  expect(await remis.find({ type: 'Text', text: /Semaine/ })).toBeDefined()
  await remis.unmount()
  expect(await pied($, 'desktop')).toBe('1,23 $')
  // Bandeau retiré : la zone revient au moteur, le pied reste ; « bandeau » pendant un masquage réaffiche tout.
  await commande($, 'bandeau off')
  const retire = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  expect((await retire.find({ type: 'Text' }))?.text).toBe('(moteur)')
  await retire.unmount()
  expect(await pied($, 'desktop')).toBe('1,23 $')
  await commande($, 'masquer')
  await commande($, 'bandeau')
  expect(await pied($, 'desktop')).toBe('1,23 $')
  const revenu = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  expect(await revenu.find({ type: 'Text', text: /Semaine/ })).toBeDefined()
  await revenu.unmount()
})

test('pied, indice, ligne : plus des choix de /sonar (aide affichée) ; ligne d’aide et ligne d’état restent au moteur', FR, async ($, on) => {
  moteur(on)
  await demarrer($)
  for (const mot of ['pied', 'indice', 'ligne', 'hint', 'status', 'bandeau oui']) {
    const r = await commande($, mot)
    expect(r).toContain(`argument inconnu : « ${mot} »`)
    expect(r).toContain('/sonar bandeau | bandeau off')
  }
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...INDICE, surface })
    expect((await ui.find({ type: 'Text' }))?.text).toBe('? for shortcuts')
    await ui.unmount()
  }
  expect(statuts).toBe(0)
})

// 0.9.0 : l'emplacement gardé par les versions d'avant la 0.8.0 n'est plus lu (annoncé dans la release v0.9.0).
test('ancien emplacement « bandeau » d’avant la 0.8.0 : plus lu, pied seul', FR, async ($, on) => {
  moteur(on, { store: { emplacement: 'bandeau' } })
  await demarrer($)
  const ui = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('(moteur)')
  await ui.unmount()
  expect(await commande($, '')).toContain('Sonar : pied, ')
})

test('ancien emplacement « indice » avec l’option bandeau : l’option décide, bandeau actif', { options: { ...FR.options, banner: true } }, async ($, on) => {
  moteur(on, { store: { emplacement: 'indice' } })
  await demarrer($)
  const ui = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Limite 5 h/ })).toBeDefined()
  await ui.unmount()
})

test('git en panne ou hors dépôt : pas de branche, le reste s’affiche', FR, async ($, on) => {
  moteur(on, { git: 'panne' })
  await demarrer($)
  expect(await pied($, 'desktop')).toBe('1,23 $')
  expect(await commande($, '')).not.toMatch(/^branche /m)
})

test('bandeau : rien de sonar tant qu’il n’est pas activé (ni image ni cadre), les autres mods gardés', FR, async ($, on) => {
  moteur(on)
  await demarrer($)
  const vue = async () => {
    const ui = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
    const svgs = await ui.findAll({ type: 'Svg' } as never)
    const texte = (await ui.find({ type: 'Text' }))?.text
    await ui.unmount()
    return { svgs: svgs.length, texte }
  }
  // Par défaut (pied seul) : le bandeau est celui du moteur, tel quel (« (moteur) » ici, la ligne 🐋 de baleine
  // en vrai). Avant la 0.7.0, une image invisible pour l'extension Windows y restait et laissait un cadre vide.
  expect(await vue()).toEqual({ svgs: 0, texte: '(moteur)' })
  // Bandeau affiché : les jauges, puis les autres mods ; sonar masqué : le moteur seul.
  await commande($, 'bandeau')
  const affiche = await vue()
  expect(affiche.texte).toMatch(/^Limite 5 h/)
  expect(affiche.svgs).toBeGreaterThan(0)
  await commande($, 'masquer')
  expect(await vue()).toEqual({ svgs: 0, texte: '(moteur)' })
  // Masqué, le pied ne porte rien de sonar non plus : un mode natif, le dessin du moteur.
  expect(await pied($, 'desktop', ['focus'])).toBe('focus')
  // Terminal : pas de jauge dessinée ; le bandeau de sonar garde aussi les autres mods.
  await commande($, 'afficher')
  const terminal = await $.ui.mount({ ...BANDEAU, surface: 'terminal' })
  expect(await terminal.find({ type: 'Svg' } as never)).toBeUndefined()
  expect((await terminal.find({ type: 'Text', text: /moteur/ }))?.text).toBe('(moteur)')
  await terminal.unmount()
})

// Un tour, puis la minuterie : les deux moments où git tourne en fond.
async function tourEtMinute($: Moteur, horloge: ReturnType<typeof moteur>) {
  const avant = gitLances
  await horloge.advance(5_000)
  await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)
  await horloge.advance(5_000)
  const tour = gitLances - avant
  await horloge.advance(60_000)
  return { tour, minute: gitLances - avant - tour }
}

test('git en fond : jamais sur le bureau seul, panneau fermé ; tant que le panneau est ouvert, oui', FR, async ($, on) => {
  const horloge = moteur(on, { surfaces: ['desktop'], panneau: true })
  await demarrer($)
  expect(await tourEtMinute($, horloge)).toEqual({ tour: 0, minute: 0 })
  expect(gitLances).toBe(0)
  await commande($, '')
  expect(gitLances).toBe(1)
  await attendre()
  const ui = await $.ui.mount({ ...PANNEAU, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /projet-a, 2 modifiés/ })).toBeDefined()
  await ui.unmount()
  expect(await tourEtMinute($, horloge)).toEqual({ tour: 1, minute: 1 })
  // La croix du panneau.
  ouverts = []
  expect(await tourEtMinute($, horloge)).toEqual({ tour: 0, minute: 0 })
})

for (const [ou, surfaces] of [['au terminal seul', ['terminal']], ['au terminal et sur le bureau', ['terminal', 'desktop']], ['si le moteur ne dit pas où', 'panne']] as const) {
  test(`git en fond : comme avant ${ou}`, FR, async ($, on) => {
    const horloge = moteur(on, { surfaces: surfaces as never })
    await demarrer($)
    expect(gitLances).toBe(1)
    expect(await tourEtMinute($, horloge)).toEqual({ tour: 1, minute: 1 })
  })
}

test('panneau rouvert plus tard : jamais la branche d’avant, même si git tombe en panne', FR, async ($, on) => {
  const horloge = moteur(on, { surfaces: ['desktop'], panneau: true })
  await demarrer($)
  const branche = async () => {
    await commande($, '')
    await attendre()
    const ui = await $.ui.mount({ ...PANNEAU, surface: 'desktop' })
    const vue = await ui.find({ type: 'Text', text: /projet-a, 2 modifiés/ })
    await ui.unmount()
    return vue !== undefined
  }
  expect(await branche()).toBe(true)
  ouverts = []
  await horloge.advance(3 * H)
  gitCasse = true
  expect(await branche()).toBe(false)
})

test('/sonar sur le bureau, sans panneau : la réponse attend git', FR, async ($, on) => {
  moteur(on, { surfaces: ['desktop'], gitLent: true })
  await demarrer($)
  expect(gitLances).toBe(0)
  expect(await commande($, '')).toContain('branche feat/x (projet-a, 2 modifiés)')
})

test('hors dépôt', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot' })
  await demarrer($)
  expect(await commande($, '')).not.toMatch(/^branche /m)
})

test('/clear : quotas et cache oubliés jusqu’à la prochaine mesure', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot' })
  await demarrer($)
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  expect(await pied($, 'desktop')).toBe('')
})

// Réponses du fil principal à la suite : `lu` (cache relu) ou `ecrit` (cache réécrit), dans l'ordre donné.
function reponses(on: On, suite: ('lu' | 'ecrit')[]) {
  let i = 0
  on('turn.step', async function* (_, e) {
    const lu = (suite[i++] ?? 'lu') === 'lu'
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const,
      usage: { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: lu ? 92 : 0, cache_creation_input_tokens: lu ? 4 : 96, model: 'claude-opus-5-5' },
    }
  })
}
const tour = async ($: Moteur, id: string) => {
  for await (const _ of $.turn.step({ turnId: id, index: 0, model: 'claude-opus-5-5', messageCount: 3 })) { /* rien */ }
}
const changerModele = ($: Moteur, cacheTtl: '5m' | '1h') => $.classic.PostModelSwitch({
  from_model: 'claude-opus-5-5', to_model: 'claude-opus-5-5', requested_model: null, source: 'command',
  context_tokens: 0, prompt_cache_warm: true, cache_ttl: cacheTtl,
} as never)
// La ligne d'état de /sonar : « Sonar : pied, durée du cache … ».
const etat = async ($: Moteur) => (await commande($, '')).split('\n').find(l => l.startsWith('Sonar :'))

test('durée du cache : /sonar ttl la force (ni une réponse ni un changement de modèle ne l’écrasent), auto la rend aux déductions', FR, async ($, on) => {
  const horloge = moteur(on)
  on('classic.PostModelSwitch', () => ({}) as never)
  // 1re réponse : cache relu ; 10 min plus tard, réécrit (ce qui prouverait 5 min) ; 10 min encore, relu (1 h).
  reponses(on, ['lu', 'ecrit', 'lu'])
  await demarrer($)
  expect(await etat($)).toBe('Sonar : pied, durée du cache inconnue.')
  expect(await commande($, 'ttl 1h')).toBe('Durée du cache forcée : 1h.')
  expect(await etat($)).toBe('Sonar : pied, durée du cache 1h (forcée).')
  await tour($, 't1')
  await horloge.advance(10 * 60_000)
  await tour($, 't2')
  expect(await etat($)).toBe('Sonar : pied, durée du cache 1h (forcée).')
  await changerModele($, '5m')
  expect(await etat($)).toBe('Sonar : pied, durée du cache 1h (forcée).')
  // auto : plus rien de forcé ; le prochain indice décide (changement de modèle, puis une réponse).
  expect(await commande($, 'ttl auto')).toBe('Durée du cache : déduite des réponses.')
  expect(await etat($)).toBe('Sonar : pied, durée du cache inconnue.')
  await changerModele($, '5m')
  expect(await etat($)).toBe('Sonar : pied, durée du cache 5m.')
  await horloge.advance(10 * 60_000)
  await tour($, 't3')
  expect(await etat($)).toBe('Sonar : pied, durée du cache 1h.')
})

test('/sonar ttl seul : dit la durée en cours et son origine, sans rien changer', FR, async ($, on) => {
  moteur(on, { storeLibre: true })
  const store = storeVisible(on)
  on('classic.PostModelSwitch', () => ({}) as never)
  await demarrer($)
  const suite = '. /sonar ttl 5m | 1h | auto pour la changer.'
  expect(await commande($, 'ttl')).toBe(`Durée du cache : inconnue pour l'instant${suite}`)
  await changerModele($, '5m')
  expect(await commande($, 'ttl')).toBe(`Durée du cache : 5m (détectée)${suite}`)
  // Demander n'est pas forcer : le moteur peut encore la changer.
  await changerModele($, '1h')
  expect(await commande($, 'TTL')).toBe(`Durée du cache : 1h (détectée)${suite}`)
  expect(store.ttl).toBeUndefined()
  await commande($, 'ttl 5m')
  expect(await commande($, 'ttl')).toBe(`Durée du cache : 5m (forcée)${suite}`)
  expect(await commande($, 'ttl 10m')).toContain('argument inconnu')
  // Une autre session force 1 h : la durée de celle-ci, détectée, n'en devient pas « forcée ».
  await commande($, 'ttl auto')
  await changerModele($, '5m')
  store.ttl = '1h'
  expect(await commande($, 'ttl')).toBe(`Durée du cache : 5m (détectée)${suite}`)
})

test('/sonar ttl seul, en anglais', { options: { language: 'en' } }, async ($, on) => {
  moteur(on)
  await demarrer($)
  await commande($, 'ttl 1h')
  expect(await commande($, 'ttl')).toBe('Cache lifetime: 1h (forced). /sonar ttl 5m | 1h | auto to change it.')
})

test('durée du cache forcée lors d’une session précédente : reprise au démarrage', FR, async ($, on) => {
  moteur(on, { store: { ttl: '1h' } })
  await demarrer($)
  expect(await etat($)).toBe('Sonar : pied, durée du cache 1h (forcée).')
})

test('compaction : l’ancien cache est oublié jusqu’à la prochaine réponse', FR, async ($, on) => {
  moteur(on)
  on('classic.PostCompact', () => ({}) as never)
  reponses(on, ['lu', 'lu'])
  await demarrer($)
  await tour($, 't1')
  expect(await commande($, '')).toMatch(/Cache chaud/)
  await $.classic.PostCompact({ trigger: 'auto', compact_summary: '' } as never)
  expect(await commande($, '')).not.toMatch(/Cache (chaud|froid)/)
  await tour($, 't2')
  expect(await commande($, '')).toMatch(/Cache chaud/)
})

test('quota remis à zéro pendant l’attente : écrit en toutes lettres au tic suivant', FR, async ($, on) => {
  const horloge = moteur(on, { git: 'hors-depot' })
  await demarrer($)
  await horloge.advance(2 * H + 60_000)
  expect(await pied($, 'desktop')).toBe('1,23 $')
  expect(await commande($, '')).toContain('Limite 5 h remis à zéro')
})

test('options : anglais, segments choisis (« context » ignoré), bandeau actif par l’option', { options: { language: 'en', clock: '24h', segments: 'context,quotas,cost', banner: true } }, async ($, on) => {
  moteur(on)
  await demarrer($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BANDEAU, surface })
    expect((await ui.find({ type: 'Text', text: /^5h/ }))?.text).toMatch(/^5h limit 23%/)
    expect(await ui.find({ type: 'Text', text: /cost|branch|ctx|34/ })).toBeUndefined()
    await ui.unmount()
  }
  // Le coût au pied ; pas de branche (segment non choisi).
  expect(await pied($, 'desktop')).toBe('$1.23')
  expect(await commande($, '')).toContain('Sonar: footer + banner')
  expect(await commande($, 'footer')).toContain('unknown argument: "footer"')
  expect(await commande($, 'banner off')).toBe('Banner removed: footer only.')
  expect(await commande($, 'banner')).toBe('Banner shown: limits and cache above the prompt, the rest in the footer.')
})

test('ancienne option placement = banner : plus lue (0.9.0), pied seul', { options: { ...FR.options, placement: 'banner' } }, async ($, on) => {
  moteur(on)
  await demarrer($)
  const ui = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('(moteur)')
  await ui.unmount()
})

// Discriminant là où Intl du moteur répond en-US (Linux : rouge prouvé sous Ubuntu sans le correctif) ; sous un Windows
// français il passerait aussi sans lui.
test('Linux / macOS en terminal : la langue vient de LANG (Intl y répond en-US)', { options: { language: 'auto', clock: 'auto' } }, async ($, on) => {
  moteur(on)
  mock.env(on, { LANG: 'fr_FR.UTF-8' })
  await demarrer($)
  expect(await commande($, 'bandeau off')).toBe('Bandeau retiré : le pied seul.')
  expect(await pied($, 'terminal')).toContain('1,23 $')
})

test('LANG en français mais option « en » : l’option l’emporte', { options: { language: 'en', clock: '24h' } }, async ($, on) => {
  moteur(on)
  mock.env(on, { LANG: 'fr_FR.UTF-8' })
  await demarrer($)
  expect(await commande($, 'banner off')).toBe('Banner removed: footer only.')
})

test('hors abonnement : ni quotas ni coût connus, le pied reste vide', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot' })
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await $.session.measure({ context: { tokens: 20_000, window: 1_000_000, percent: 2 }, rateLimits: [], changed: ['context'] })
  expect(await pied($, 'desktop')).toBe('')
  expect(await commande($, '')).toMatch(/^Pas encore de mesure[^\n]*\nSonar : pied/)
})

// Le disque sous le mod : un dictionnaire chemin → texte. Le moteur rend les chemins absolus (antislashs sous Windows).
// Hors Windows (session cloud), « C:/Users/moi/… » n'est pas absolu : le moteur le met sous le dossier courant
// (« /…/C:/Users/moi/… »), ce qui faisait échouer le test du journal le 30/10. La clé repart de la lettre de lecteur.
const cle = (x: string) => {
  const s = x.replace(/\\/g, '/')
  return /[A-Za-z]:\/.*$/.exec(s)?.[0] ?? s
}
function disque(on: On, fichiers: Record<string, string> = {}) {
  const etat = { fichiers, panne: false }
  const p = cle
  on('fs.exists', (_, e) => ({ value: p(e.path) in fichiers }))
  on('fs.read', (_, e) => {
    if (!(p(e.path) in fichiers)) throw new Error('ENOENT')
    return { value: fichiers[p(e.path)]! }
  })
  on('fs.write', (_, e) => {
    if (etat.panne) throw new Error('disque plein')
    fichiers[p(e.path)] = e.text
    return { value: undefined }
  })
  return etat
}
const JOURNAL = 'C:/Users/moi/.claude/sonar/quota-log.jsonl'
const lignes = (f: Record<string, string>, p = JOURNAL) => (f[p] ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l))
const attendre = () => new Promise(r => setTimeout(r, 20))

test('journal des quotas : désactivé par défaut, rien n’est écrit', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot' })
  mock.env(on, { USERPROFILE: 'C:\\Users\\moi' })
  const { fichiers: f } = disque(on)
  await demarrer($)
  await attendre()
  expect(Object.keys(f)).toEqual([])
  expect(await commande($, '')).not.toContain('Relevés')
})

test('journal des quotas : une ligne par changement, chemin par défaut, nommé dans /sonar', { options: { ...FR.options, quotaLog: true } }, async ($, on) => {
  const horloge = moteur(on, { git: 'hors-depot' })
  mock.env(on, { USERPROFILE: 'C:\\Users\\moi' })
  const { fichiers: f } = disque(on)
  await demarrer($)
  await attendre()
  expect(lignes(f)).toEqual([{
    ts: iso(T0),
    five_hour: { pct: 23, resets_at: iso(T0 + 2 * H).replace('.000Z', 'Z') },
    seven_day: { pct: 41, resets_at: iso(T0 + 72 * H).replace('.000Z', 'Z') },
  }])
  // Même chiffres : aucune ligne ; un % qui bouge : une ligne.
  await horloge.advance(60_000)
  await $.session.measure(MESURE)
  await attendre()
  expect(lignes(f).length).toBe(1)
  await $.session.measure({ ...MESURE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 24 }, QUOTAS[1]!] })
  await attendre()
  expect(lignes(f).map(l => l.five_hour.pct)).toEqual([23, 24])
  expect(lignes(f)[1].ts).toBe(iso(T0 + 60_000))
  expect(await commande($, '')).toContain(`Relevés de quota : ${JOURNAL}`)
})

test('journal des quotas : chemin choisi, ligne déjà écrite par une autre session non dupliquée, disque en panne sans effet', { options: { ...FR.options, quotaLog: true, quotaLogPath: 'D:/releves/q.jsonl' } }, async ($, on) => {
  moteur(on, { git: 'hors-depot' })
  const deja = `{"ts":"x","five_hour":{"pct":23,"resets_at":"${iso(T0 + 2 * H).replace('.000Z', 'Z')}"},"seven_day":{"pct":41,"resets_at":"${iso(T0 + 72 * H).replace('.000Z', 'Z')}"}}\n`
  const d = disque(on, { 'D:/releves/q.jsonl': deja })
  await demarrer($)
  await attendre()
  expect(d.fichiers['D:/releves/q.jsonl']).toBe(deja)
  d.panne = true
  await $.session.measure({ ...MESURE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 30 }] })
  await attendre()
  // L'affichage n'en souffre pas.
  expect(await commande($, '')).toContain('Limite 5 h 30 %')
})

// Session froide (issue #33) : le moteur ne donne les quotas qu'après la 1re réponse ; le dernier relevé gardé les remplace.
const GARDE = { ts: iso(T0 - 2 * H), five_hour: { pct: 87, resets_at: iso(T0 + H).replace('.000Z', 'Z') }, seven_day: { pct: 47, resets_at: iso(T0 + 72 * H).replace('.000Z', 'Z') } }

test('session froide : le dernier relevé d’une autre session s’affiche comme minimum, en pâle, la valeur vive le remplace', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot' })
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })
  // Une première session reçoit des quotas : ils sont gardés.
  await demarrer($)
  await attendre()
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  // Une session neuve, sans réponse : le relevé, marqué « ≥ ».
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  expect(await commande($, '')).toMatch(/Limite 5 h ≥ 23 % \(reset \d\d:\d\d\)\nSemaine ≥ 41 % \(reset /)
  await commande($, 'bandeau')
  const bureau = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  // Pâle, et dans la couleur de sa barre : sous les seuils, le bleu.
  expect((await bureau.find({ type: 'Text', text: /^≥ 23 %$/ }))?.props).toMatchObject({ dimColor: true, color: '#5b8def' })
  await bureau.unmount()
  // La 1re réponse : la valeur vive, sans « ≥ ».
  await $.session.measure({ ...MESURE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 30 }, QUOTAS[1]!] })
  const r = await commande($, '')
  expect(r).toContain('Limite 5 h 30 %')
  expect(r).not.toContain('≥')
})

test('session froide : relevé vieux de 2 h, son âge affiché ; la fenêtre 5 h se remet pendant l’attente, la semaine reste', FR, async ($, on) => {
  const horloge = moteur(on, { git: 'hors-depot', store: { releve: GARDE } })
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  expect(await commande($, '')).toMatch(/Limite 5 h ≥ 87 % \(il y a 2 h, reset \d\d:\d\d\)\nSemaine ≥ 47 % \(il y a 2 h, reset /)
  await horloge.advance(H + 60_000)
  const r = await commande($, '')
  expect(r).not.toContain('Limite 5 h')
  expect(r).toMatch(/Semaine ≥ 47 % \(il y a 3 h, reset /)
})

test('session froide : relevé d’un autre compte, rien', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot', store: { releve: { ...GARDE, compte: 'compte-b' } } })
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  const r = await commande($, '')
  expect(r).not.toContain('Limite 5 h')
  expect(r).not.toContain('semaine')
})

test('session froide : la valeur vive remplace le relevé même plus basse ; jauge du relevé pâle, sans ligne de temps', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot', store: { releve: GARDE } })
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await commande($, 'bandeau')
  const bureau = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  const sources = (await bureau.findAll({ type: 'Svg' } as never) as { props?: { source?: string } }[]).map(s => s.props?.source ?? '')
  const texte = (await bureau.find({ type: 'Text', text: /^≥ 87 %$/ }))?.props
  await bureau.unmount()
  expect(sources[0]).toContain('<g opacity="0.5">')
  expect(sources[0]).not.toMatch(/#3fa66b|#e5484d|#5b8def|mask/)
  // Relevé gardé à 87 % (au-delà du seuil de 70 %) : usage seul, sans temps ; barre et texte orange, tous deux pâles.
  expect(rects(sources[0]!).slice(1)).toEqual([{ w: 87, fill: '#e0913a' }])
  expect(texte).toMatchObject({ dimColor: true, color: '#e0913a' })
  await $.session.measure({ ...MESURE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 30 }, QUOTAS[1]!] })
  const r = await commande($, '')
  expect(r).toContain('Limite 5 h 30 %')
  expect(r).not.toContain('≥')
})

test('relevé gardé : une session sans compte connu (terminal) n’écrase pas celui d’un compte', FR, async ($, on) => {
  moteur(on, { git: 'hors-depot', store: { releve: { ...GARDE, compte: 'compte-a' } } })
  await demarrer($)
  await $.session.measure({ ...MESURE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 30 }, QUOTAS[1]!] })
  await attendre()
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  // Session froide : toujours le relevé du compte A (87 %), pas les 30 % de la session sans compte.
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  expect(await commande($, '')).toMatch(/Limite 5 h ≥ 87 % \(il y a 2 h, reset /)
})

// Issue #37 : une croix pour fermer le bandeau depuis le bandeau lui-même, sur le bureau seulement.
test('bandeau : la croix du bureau le ferme comme « bandeau off », le dit en toast, le choix est gardé ; pas de croix au terminal', FR, async ($, on) => {
  moteur(on, { storeLibre: true })
  const store = storeVisible(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  await demarrer($)
  await commande($, 'bandeau')
  // Terminal : le texte seul, sans bouton. VS Code a le Svg (jauges dessinées) mais pas la croix : bureau seulement.
  const terminal = await $.ui.mount({ ...BANDEAU, surface: 'terminal' })
  expect(await terminal.find({ type: 'Button' })).toBeUndefined()
  await terminal.unmount()
  const vscode = await $.ui.mount({ ...BANDEAU, surface: 'vscode' })
  expect((await vscode.findAll({ type: 'Svg' } as never)).length).toBeGreaterThan(0)
  expect(await vscode.find({ type: 'Button' })).toBeUndefined()
  await vscode.unmount()
  // Bureau : une seule croix, le bouton de fermeture de la zone (l'appli le pose à son bord), discrète, nommée.
  const bureau = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  const boutons = await bureau.findAll({ type: 'Button' }) as { props: { role?: string; label?: string; dimColor?: boolean; plain?: boolean } }[]
  // Le libellé est le glyphe : l'appli dessine toujours le libellé (vu le 28/11, « Fermer le bandeau » en toutes lettres
  // prenait une colonne, même avec role="dismiss" ou un « × » en enfant).
  expect(boutons.map(b => [b.props.label, b.props.dimColor, b.props.plain, b.props.role])).toEqual([['×', true, true, undefined]])
  // La croix reste à part des jauges : une rangée [jauges | croix], la croix en haut, les jauges prennent la place.
  const rangees = await bureau.findAll({ type: 'Box' }) as { props: { flexWrap?: unknown; flexGrow?: unknown; alignItems?: unknown; flexDirection?: unknown } }[]
  const rangeeJauges = rangees.find(b => b.props.flexWrap === 'wrap')?.props as { flexGrow?: unknown; minWidth?: unknown } | undefined
  expect([rangeeJauges?.flexGrow, rangeeJauges?.minWidth]).toEqual([1, 0])
  expect(rangees.some(b => b.props.flexDirection === 'row' && b.props.alignItems === 'flex-start')).toBe(true)
  await bureau.press({ key: 'fermer' })
  await bureau.unmount()
  // Fermé : la zone revient au moteur, le pied reste, un toast dit comment le rouvrir, le choix est dans le store.
  const ferme = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  expect((await ferme.find({ type: 'Text' }))?.text).toBe('(moteur)')
  await ferme.unmount()
  expect(await pied($, 'desktop')).toBe('1,23 $')
  expect(toasts).toEqual(['Bandeau retiré. /sonar bandeau pour le rouvrir.'])
  expect(store.bandeau).toBe(false)
  // Rouvert par la commande, la croix revient.
  await commande($, 'bandeau')
  const rouvert = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  expect(await rouvert.find({ type: 'Button' })).toBeDefined()
  await rouvert.unmount()
})

test('bandeau en anglais : toast en anglais', { options: { language: 'en', clock: '24h', banner: true } }, async ($, on) => {
  moteur(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  await demarrer($)
  const bureau = await $.ui.mount({ ...BANDEAU, surface: 'desktop' })
  await bureau.press({ key: 'fermer' })
  await bureau.unmount()
  expect(toasts).toEqual(['Banner removed. /sonar banner to bring it back.'])
})

// Session chaude silencieuse (issue #35) : une autre session écrit un relevé plus récent dans le store partagé.
test('session silencieuse : le relevé plus récent d’une autre session remplace sa valeur vive, sans « ≥ », avec son âge', FR, async ($, on) => {
  // Store partagé visible du test : ce qu'une autre session y écrit, la session le lit au dessin suivant.
  const horloge = moteur(on, { git: 'hors-depot', storeLibre: true })
  const store = storeVisible(on)
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })
  await demarrer($)
  await attendre()
  // Sa propre écriture ne compte pas pour plus récente.
  expect(await commande($, '')).toMatch(/Limite 5 h 23 % \(reset /)
  // 3 h plus tard, une autre session (même compte) a écrit 75 % il y a 1 h 30.
  await horloge.advance(3 * H)
  const fin5 = iso(T0 + 4 * H).replace('.000Z', 'Z')
  store.releve = { ts: iso(T0 + 90 * 60_000), compte: 'compte-a', five_hour: { pct: 75, resets_at: fin5 }, seven_day: GARDE.seven_day }
  const r = await commande($, '')
  expect(r).toMatch(/Limite 5 h 75 % \(il y a 1 h, .*reset /)
  expect(r).not.toContain('≥')
  expect(r).toMatch(/Semaine 47 % \(il y a 1 h, /)
  // Un autre compte : retour aux valeurs vives (5 h remise entre-temps, sans âge ; semaine vieille de 3 h).
  store.releve = { ts: iso(T0 + 2 * H), compte: 'compte-b', five_hour: { pct: 99, resets_at: fin5 } }
  const b = await commande($, '')
  expect(b).toMatch(/Limite 5 h remis à zéro\nSemaine 41 % \(il y a 3 h, /)
  expect(b).not.toContain('99')
  // La mesure vive suivante reprend la main.
  await $.session.measure({ ...MESURE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 80, resetsAt: fin5 }, QUOTAS[1]!] })
  const v = await commande($, '')
  expect(v).toContain('Limite 5 h 80 %')
  expect(v).not.toContain('il y a')
})

test('relevé gardé : mêmes chiffres 90 min plus tard, l’âge repart de la dernière lecture', FR, async ($, on) => {
  const horloge = moteur(on, { git: 'hors-depot' })
  await demarrer($)
  await attendre()
  await horloge.advance(90 * 60_000)
  await $.session.measure(MESURE)
  await attendre()
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  const r = await commande($, '')
  expect(r).toMatch(/Limite 5 h ≥ 23 % \(reset /)
  expect(r).not.toContain('il y a')
})

test('robustesse : réponse synthétique ignorée, erreur I/O du petit journal repliée sur la fiche, store refusé dans /sonar, session.end/start nettoient', FR, async ($, on) => {
  const horloge = moteur(on, { git: 'hors-depot', storeLibre: true })
  let storePanne = false
  const store: Record<string, unknown> = {}
  on('store.get' as never, ((_: unknown, e: { key: string }) => ({ value: store[e.key] })) as never)
  on('store.set' as never, ((_: unknown, e: { key: string; value: unknown }) => {
    if (storePanne) throw new Error('lecture seule')
    store[e.key] = e.value
    return { value: undefined }
  }) as never)
  on('store.delete' as never, ((_: unknown, e: { key: string }) => {
    if (storePanne) throw new Error('lecture seule')
    delete store[e.key]
    return { value: undefined }
  }) as never)
  on('env.get', (_, e) => {
    if (e.name === 'CLAUDE_CONFIG_DIR') throw new Error('interdit')
    if (e.name === 'USERPROFILE') return { value: 'C:\\Users\\moi' }
    if (e.name === 'LOCALAPPDATA') return { value: APPLI.LOCALAPPDATA }
    if (e.name === 'CLAUDE_CODE_ACCOUNT_UUID') return { value: APPLI.CLAUDE_CODE_ACCOUNT_UUID }
    if (e.name === 'CLAUDE_CODE_ORGANIZATION_UUID') return { value: APPLI.CLAUDE_CODE_ORGANIZATION_UUID }
    if (e.name === 'CLAUDE_CODE_HOST_SESSION_ID') return { value: APPLI.CLAUDE_CODE_HOST_SESSION_ID }
    return { value: undefined }
  })
  const f = `${PROJETS}/C--Code-projet-a/${SESSION}.jsonl`
  let lireJournal = false
  on('session.id', () => ({ value: SESSION }))
  on('session.cwd', () => ({ value: 'C:\\Code\\projet-a' }))
  on('fs.stat', (_, e) => {
    const k = cle(e.path)
    if (k === f) return { value: { kind: 'file' as const, size: 100, mtimeMs: 0, isLink: false } }
    if (k === FICHE) return { value: { kind: 'file' as const, size: 100, mtimeMs: 0, isLink: false } }
    throw new Error('ENOENT')
  })
  on('fs.list', () => ({ value: [{ name: 'claude_x1', kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false }] }))
  on('fs.read', (_, e) => {
    const k = cle(e.path)
    if (k === f) {
      if (!lireJournal) throw new Error('EACCES')
      return { value: '' }
    }
    if (k === FICHE) return { value: fiche(SESSION, T0 - 10 * 60_000) }
    throw new Error('ENOENT')
  })
  let etape = 0
  on('turn.step', async function* (_, e) {
    etape++
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const,
      usage: etape === 2
        ? { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: '<synthetic>' }
        : { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: 90, cache_creation_input_tokens: 10, model: 'claude-opus-5-5' },
    }
  })
  // Petit journal illisible (EACCES) + CLAUDE_CONFIG_DIR refusé → repli sur USERPROFILE et sur la fiche (❔).
  await demarrer($)
  await attendre()
  expect(await pied($, 'desktop')).toBe('❔ 1,23 $')
  // Réponse normale puis réponse <synthetic> : la synthétique ne remplace ni le cache ni le modèle.
  await tour($, 't1')
  expect(await pied($, 'desktop')).toBe('🔥 1,23 $')
  await tour($, 't2')
  expect(await pied($, 'desktop')).toBe('🔥 1,23 $')
  // Durée déduite (1h) après 10 min, puis oubliée sur session.end (contrairement à une durée forcée).
  await horloge.advance(10 * 60_000)
  await tour($, 't3')
  expect(await etat($)).toBe('Sonar : pied, durée du cache 1h.')
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  expect(await etat($)).toBe('Sonar : pied, durée du cache inconnue.')
  // Ré-entrée dans session.start : le cache, masque et ttl non forcé sont réinitialisés.
  await tour($, 't4')
  await commande($, 'masquer')
  expect(await pied($, 'desktop')).toBe('')
  lireJournal = true
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await attendre()
  expect(await commande($, '')).not.toMatch(/Cache (chaud|froid|incertain)/)
  // Store en lecture seule : /sonar bandeau et /sonar ttl ne lèvent pas et n'annoncent pas un changement non gardé.
  storePanne = true
  expect(await commande($, 'bandeau')).toBe('Sonar : pied, durée du cache inconnue.')
  expect(await commande($, 'ttl 1h')).not.toContain('forcée')
  expect(await commande($, 'ttl auto')).not.toContain('déduite')
})
