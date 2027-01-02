import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

type Engine = Parameters<TestBody>[0]
// The engine stamps `origin` and `presentation` on a real command; the test does not need them.
const runSonar = async ($: Engine, args: string) => ((await $.command.run({ command: 'sonar', args } as never)) as { text?: string }).text ?? ''

const H = 3_600_000
const T0 = Date.parse('2026-10-27T12:00:00Z')
// Expected texts are in French; a test below checks English.
const FR = { options: { language: 'fr', clock: '24h' } }
const iso = (ms: number) => new Date(ms).toISOString()
// Symbols of the old display: none left in the /sonar text answer (the footer keeps 🔥 ❄️ ❔ ⎇ and « · »; the
// pane draws colored ● legend dots and ▸/▾ section chevrons on the desktop, next to what they explain).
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
// Each gauge <rect>: width (% or px) and color. All start at 0, no mask: a shifted (`x=`) or masked (`mask=`)
// rectangle carries `unexpected`, which fails the comparison.
const rects = (s: string) => [...s.matchAll(/<rect ([^>]*)\/>/g)].map(([, a]) => {
  const n = (k: string) => Number((new RegExp(`(?:^| )${k}="([\\d.]+)%?"`).exec(a!) ?? [])[1] ?? 0)
  return { w: n('width'), fill: /fill="([^"]+)"/.exec(a!)?.[1], ...(/(?:^| )x=|mask=/.test(a!) ? { unexpected: true } : {}) }
})
const HINT = { plugin: 'sonar', component: 'PromptHint', props: { isDraft: false, isWorking: false, hint: '? for shortcuts' } } as const
const PANE = {
  plugin: 'sonar', component: 'Pane', requestId: 'sonar',
  props: { title: 'Sonar', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

// The engine under the plugin: what the test answers to its calls, and each component's default drawing.
// `pane`: what $.ui.open answers (placed or not).
// `tail`: what `tail -c` answers (Linux, macOS); absent, tail is not found (Windows). `argvTail`: its last call.
// `surfaces`: where the session shows (desktop and terminal by default). `gitRuns`: number of `git status`. `openPanes`: what $.ui.panes answers.
// `gitSlow`: git answers after 20 ms. `gitBroken`: git fails mid-test.
// `store`: what the plugin's store already holds (a choice from an older version). `statusCalls`: calls to $.ui.status.
let argvTail: string[] = []
let statusCalls = 0
let gitRuns = 0
let gitBroken = false
let openPanes: { id: string }[] = []
// `ownStore`: no mocked store, the test plugs in its own.
function mockEngine(on: On, opts: { git?: 'ok' | 'main' | 'failing' | 'no-repo'; pane?: boolean; tail?: string; store?: Record<string, unknown>; ownStore?: boolean; surfaces?: ('desktop' | 'terminal')[] | 'failing'; gitSlow?: boolean; rateLimits?: { kind: string; percentUsed: number; resetsAt?: string }[]; onProcess?: (argv: string[], timeoutMs?: number) => Promise<{ exitCode: number; stdout: string; stderr: string } | undefined> | { exitCode: number; stdout: string; stderr: string } | undefined } = {}) {
  const clock = mock.clock(on, { now: T0 })
  // Reset between tests: a call from a previous test must not pass for the current one.
  argvTail = []
  statusCalls = 0
  gitRuns = 0
  openPanes = []
  gitBroken = false
  on('session.surfaces', () => {
    if (opts.surfaces === 'failing') throw new Error('unknown to this engine')
    return { value: opts.surfaces ?? ['terminal', 'desktop'] }
  })
  on('ui.panes' as never, (() => ({ value: openPanes })) as never)
  if (!opts.ownStore) mock.store(on, opts.store)
  on('command.register', () => ({ value: { command: 'sonar' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: T0, context: { window: 200_000 }, rateLimits: opts.rateLimits ?? [] } }))
  on('session.repo', () => ({ value: opts.git === 'no-repo' ? null : { root: 'C:/Code/projet-a', remote: 'git@github.com:octo/projet-a.git', internal: false, name: null } }))
  on('process.run', async (_, e) => {
    if (opts.onProcess) {
      const custom = await opts.onProcess([...e.argv], (e as { init?: { timeoutMs?: number } }).init?.timeoutMs)
      if (custom) return { value: { ...custom, isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (e.argv[0] === 'tail') {
      argvTail = [...e.argv]
      if (opts.tail === undefined) throw new Error('tail not found')
      return { value: { exitCode: 0, stdout: opts.tail, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    // The dashboard refresh after an answer looks for Node.js: not found unless `onProcess` provides it.
    if (e.argv[0] !== 'git') throw new Error(`${e.argv[0]} not found`)
    gitRuns++
    if (opts.gitSlow) await new Promise(r => setTimeout(r, 20))
    if (opts.git === 'failing' || gitBroken) throw new Error('git not found')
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
    return <Text>(engine)</Text>
  })
  return clock
}

// The plugin's store as the test sees it (with `ownStore`): what the plugin writes, and what another session would put there.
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

// Footer text as displayed; empty when the test engine's footer shows nothing (« (rien) »).
async function footer($: Engine, surface: 'terminal' | 'desktop', modes: string[] = []) {
  const ui = await $.ui.mount({ ...FOOTER, props: { modes }, surface })
  const t = (await ui.find({ type: 'Text' }))?.text ?? ''
  await ui.unmount()
  return t === '(rien)' ? '' : t
}

test('footer (default): normal case = cost, and the branch off desktop (the app shows it there), no week, no context, no 5 h %', FR, async ($, on) => {
  mockEngine(on)
  await startSession($)
  expect(await footer($, 'terminal')).toBe('1,23 $ · ⎇ x')
  expect(await footer($, 'desktop')).toBe('1,23 $')
  // On desktop, our drawing replaces the engine's: a native mode stays in front.
  expect(await footer($, 'desktop', ['focus'])).toBe('focus & 1,23 $')
})

test('protected branch: never in the desktop footer, orange in the panel; limits (5 h, week) never in the footer, even on alert', FR, async ($, on) => {
  mockEngine(on, { git: 'main' })
  await startSession($)
  const quiet = await $.ui.mount({ ...FOOTER, surface: 'desktop' })
  expect((await quiet.find({ type: 'Text' }))?.text).toBe('1,23 $')
  // Nothing orange in the footer when all is well.
  expect((await quiet.findAll({ type: 'Text' })).map(t => t.props.color).filter(Boolean)).toEqual([])
  await quiet.unmount()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await pane.find({ type: 'Text', text: /^main$/ }))?.props.color).toBe('warning')
  await pane.unmount()
  // 5 h: 3 h elapsed of 5, 80 % used = 20 points ahead; week at 95 %: neither one in the footer.
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 80 }, { ...QUOTAS[1]!, percentUsed: 95 }] })
  expect(await footer($, 'terminal')).toBe('1,23 $ · ⎇ main')
  const ui = await $.ui.mount({ ...FOOTER, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /rapide|80/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /95/ })).toBeUndefined()
  await ui.unmount()
  expect(await runSonar($, '')).toContain('Semaine 95 %')
})

test('/sonar: the panel opens (gauges on desktop, text on terminal); otherwise the detail as text', FR, async ($, on) => {
  mockEngine(on, { pane: true })
  await startSession($)
  const r = await runSonar($, '')
  expect(r).not.toMatch(/Limite 5 h|semaine/i)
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

test('panel: Antigravity-like sections — uppercased titles, gauge grid with legend, branch and cost as label/value rows', FR, async ($, on) => {
  mockEngine(on)
  await startSession($)
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Section titles, uppercased (the kit has no text-transform).
  expect(await desktop.find({ type: 'Text', text: /^LIMITES ET CACHE$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^DÉPÔT ET SESSION$/ })).toBeDefined()
  // The gauges in a two-per-row grid (45 % columns); the branch and the cost as label-left / value-right rows
  // (the space-between rows without alignItems — the two section headers carry alignItems center).
  const boxes = await desktop.findAll({ type: 'Box' }) as { props: { width?: unknown; justifyContent?: unknown; alignItems?: unknown; borderStyle?: unknown } }[]
  expect(boxes.filter(b => b.props.width === '45%')).toHaveLength(2)
  expect(boxes.filter(b => b.props.width === undefined && b.props.justifyContent === 'space-between' && b.props.alignItems === undefined)).toHaveLength(2)
  // Two distinct blocks: each section is delineated by its own round border (desktop only).
  expect(boxes.filter(b => b.props.borderStyle === 'round')).toHaveLength(2)
  // The legend: one dot per palette color, each with its label.
  const dots = (await desktop.findAll({ type: 'Text', text: /^●$/ }) as { props: { color?: string } }[]).map(t => t.props.color)
  expect(dots).toEqual(['#5b8def', '#3fa66b', '#e0913a', '#e5484d', '#d9480f'])
  expect(await desktop.find({ type: 'Text', text: /écoulé/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /cache chaud/ })).toBeDefined()
  // The rows: the label alone on the left, the value on the right.
  expect(await desktop.find({ type: 'Text', text: /^branche$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^coût$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^feat\/x$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^1,23 \$$/ })).toBeDefined()
  await desktop.unmount()
  // The terminal keeps the plain lines: the titles, but no grid, no legend, no label/value rows.
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await terminal.find({ type: 'Text', text: /^LIMITES ET CACHE$/ })).toBeDefined()
  expect(await terminal.find({ type: 'Text', text: /^DÉPÔT ET SESSION$/ })).toBeDefined()
  expect(await terminal.find({ type: 'Text', text: /^branche feat\/x \(projet-a, 2 modifiés\)$/ })).toBeDefined()
  expect(await terminal.find({ type: 'Text', text: /^●$/ })).toBeUndefined()
  const termBoxes = await terminal.findAll({ type: 'Box' }) as { props: { width?: unknown; borderStyle?: unknown } }[]
  expect(termBoxes.filter(b => b.props.width === '45%')).toHaveLength(0)
  expect(termBoxes.filter(b => b.props.borderStyle === 'round')).toHaveLength(0)
  await terminal.unmount()
})

test('panel sections in English', { options: { language: 'en', clock: '24h' } }, async ($, on) => {
  mockEngine(on)
  await startSession($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^USAGE LIMITS & CACHE$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^WORKSPACE & SESSION$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /room to spare/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^branch$/ })).toBeDefined()
  await ui.unmount()
})

test('panel: a section stays hidden when its segments are off', { options: { language: 'fr', clock: '24h', segments: 'quotas,cache' } }, async ($, on) => {
  mockEngine(on)
  await startSession($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^LIMITES ET CACHE$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^DÉPÔT ET SESSION$/ })).toBeUndefined()
  await ui.unmount()
})

test('panel: each section collapses from its chevron and reopens (desktop); no toggle on the terminal', FR, async ($, on) => {
  mockEngine(on)
  await startSession($)
  const labels = async (ui: Awaited<ReturnType<typeof $.ui.mount>>) =>
    (await ui.findAll({ type: 'Button' }) as { props: { label?: string } }[]).map(b => b.props.label)
  // Both sections open at start: the chevrons point down, the dashboard button last.
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await labels(pane)).toEqual(['▾', '▾', 'Tableau de bord'])
  await pane.press({ key: 'limits' })
  await pane.unmount()
  // Limits collapsed: the title stays in its block, the grid and the legend go; the session section is untouched.
  const collapsed = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await labels(collapsed)).toEqual(['▸', '▾', 'Tableau de bord'])
  expect(await collapsed.find({ type: 'Text', text: /^LIMITES ET CACHE$/ })).toBeDefined()
  expect(await collapsed.find({ type: 'Text', text: /écoulé/ })).toBeUndefined()
  const boxes = await collapsed.findAll({ type: 'Box' }) as { props: { width?: unknown; borderStyle?: unknown } }[]
  expect(boxes.filter(b => b.props.width === '45%')).toHaveLength(0)
  expect(boxes.filter(b => b.props.borderStyle === 'round')).toHaveLength(2)
  expect(await collapsed.find({ type: 'Text', text: /^feat\/x$/ })).toBeDefined()
  // The session section collapses too.
  await collapsed.press({ key: 'session' })
  await collapsed.unmount()
  const both = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await labels(both)).toEqual(['▸', '▸', 'Tableau de bord'])
  expect(await both.find({ type: 'Text', text: /^DÉPÔT ET SESSION$/ })).toBeDefined()
  expect(await both.find({ type: 'Text', text: /^feat\/x$/ })).toBeUndefined()
  // Both reopen.
  await both.press({ key: 'limits' })
  await both.press({ key: 'session' })
  await both.unmount()
  const reopened = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await labels(reopened)).toEqual(['▾', '▾', 'Tableau de bord'])
  expect(await reopened.find({ type: 'Text', text: /écoulé/ })).toBeDefined()
  expect(await reopened.find({ type: 'Text', text: /^feat\/x$/ })).toBeDefined()
  await reopened.unmount()
  // The terminal has no Button: both sections stay open, without chevrons.
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await terminal.findAll({ type: 'Button' })).toHaveLength(0)
  expect(await terminal.find({ type: 'Text', text: /^LIMITES ET CACHE$/ })).toBeDefined()
  expect(await terminal.find({ type: 'Text', text: /^branche feat\/x \(projet-a, 2 modifiés\)$/ })).toBeDefined()
  await terminal.unmount()
})

test('panel: the quota history block when the log holds two readings or more (desktop only)', { options: { ...FR.options, quotaLog: true } }, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, { USERPROFILE: 'C:\\\\Users\\\\moi' })
  // Three readings, the last with the session's figures (with or without the session's own append, the alt is the same).
  const line = (p5: number, p7: number, ts: number) => JSON.stringify({ ts: iso(ts), five_hour: { pct: p5 }, seven_day: { pct: p7 } })
  mockDisk(on, { [LOG_PATH]: `${line(10, 40, T0 - 120_000)}\n${line(18, 44, T0 - 60_000)}\n${line(23, 41, T0)}\n` })
  await startSession($)
  const labels = async (ui: Awaited<ReturnType<typeof $.ui.mount>>) =>
    (await ui.findAll({ type: 'Button' }) as { props: { label?: string } }[]).map(b => b.props.label)
  // Three blocks, the history one last; its sparkline: two polylines, the baseline and the warn threshold (70 %) dashed.
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await labels(pane)).toEqual(['▾', '▾', '▾', 'Tableau de bord'])
  expect(await pane.find({ type: 'Text', text: /^HISTORIQUE DES QUOTAS$/ })).toBeDefined()
  const boxes = await pane.findAll({ type: 'Box' }) as { props: { borderStyle?: unknown } }[]
  expect(boxes.filter(b => b.props.borderStyle === 'round')).toHaveLength(3)
  const spark = (await pane.findAll({ type: 'Svg' } as never) as { props?: { source?: string; alt?: string; height?: number } }[])
    .map(s => s.props ?? {}).find(s => s.source?.includes('<polyline'))
  expect(spark?.source).toContain('viewBox="0 0 320 50"')
  expect(spark?.source).toContain('y1="46"') // the baseline
  expect(spark?.source).toContain('y1="16.6"') // the warn threshold, 70 % used
  expect(spark?.source).toContain('stroke-dasharray="3,3"')
  expect(spark?.source).toContain(`stroke="${'#5b8def'}"`) // the 5 h line, blue
  expect(spark?.source).toContain(`stroke="${'#3fa66b'}"`) // the week line, green
  expect(spark?.alt).toBe('Historique des quotas, Limite 5 h 23 %, Semaine 41 %')
  expect(spark?.height).toBe(50)
  // Collapsed: the chart goes, the title stays in its block.
  await pane.press({ key: 'history' })
  await pane.unmount()
  const collapsed = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await labels(collapsed)).toEqual(['▾', '▾', '▸', 'Tableau de bord'])
  expect(await collapsed.find({ type: 'Text', text: /^HISTORIQUE DES QUOTAS$/ })).toBeDefined()
  const still = (await collapsed.findAll({ type: 'Svg' } as never) as { props?: { source?: string } }[])
    .map(s => s.props?.source ?? '').some(s => s.includes('<polyline'))
  expect(still).toBe(false)
  await collapsed.unmount()
  // The terminal never has the block (no Button, no Svg).
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await terminal.find({ type: 'Text', text: /HISTORIQUE/ })).toBeUndefined()
  await terminal.unmount()
})

test('panel: no history block with a single reading in the log', { options: { ...FR.options, quotaLog: true } }, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, { USERPROFILE: 'C:\\\\Users\\\\moi' })
  // The exact reading the session's measure produces (same key): nothing is appended, the log stays at one line.
  const single = JSON.stringify({
    ts: iso(T0),
    five_hour: { pct: 23, resets_at: iso(T0 + 2 * H).replace('.000Z', 'Z') },
    seven_day: { pct: 41, resets_at: iso(T0 + 72 * H).replace('.000Z', 'Z') },
  })
  const { files: f } = mockDisk(on, { [LOG_PATH]: `${single}\n` })
  await startSession($)
  await waitFor()
  expect(lines(f).length).toBe(1)
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await pane.find({ type: 'Text', text: /HISTORIQUE/ })).toBeUndefined()
  const boxes = await pane.findAll({ type: 'Box' }) as { props: { borderStyle?: unknown } }[]
  expect(boxes.filter(b => b.props.borderStyle === 'round')).toHaveLength(2)
  await pane.unmount()
})

test('/sonar with no placed panel: one line per element, no context or old symbols', FR, async ($, on) => {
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

test('warm cache gauge: blood orange, blue over the last 20 % of its lifetime; cold, empty track', FR, async ($, on) => {
  const clock = mockEngine(on)
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const,
      usage: { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: 92, cache_creation_input_tokens: 4, model: 'claude-opus-5-5' },
    }
  })
  await startSession($)
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 3 })) { /* nothing */ }
  await runSonar($, 'bandeau')
  const bar = async () => {
    const ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
    const s = (await ui.findAll({ type: 'Svg' } as never) as { props?: { source?: string; alt?: string } }[]).map(x => x.props ?? {}).find(x => x.alt?.startsWith('Cache'))
    const text = (await ui.find({ type: 'Text', text: /^(chaud|froid)$/ }))?.props.color
    await ui.unmount()
    // On terminal, no hex: the nearest theme key for the same color.
    const term = await $.ui.mount({ ...BANNER, surface: 'terminal' })
    const theme = (await term.find({ type: 'Text', text: /^(chaud|froid)$/ }))?.props.color
    await term.unmount()
    return { text, theme, bar: rects(s?.source ?? '').slice(1) }
  }
  // Lifetime still unknown: at least 5 min. 3 min later, 40 % left: blood orange, « chaud » too
  // (on terminal, « claude », the rusty orange).
  await clock.advance(3 * 60_000)
  expect(await bar()).toEqual({ text: '#d9480f', theme: 'claude', bar: [{ w: 40, fill: '#d9480f' }] })
  // 4 min 30: 10 % left, under the 20 % threshold: blue, « bientôt froid » (on terminal, « suggestion »).
  await clock.advance(90_000)
  expect(await bar()).toEqual({ text: '#5b8def', theme: 'suggestion', bar: [{ w: 10, fill: '#5b8def' }] })
  // Beyond that, the cache is no longer warm: no colored bar, « froid » keeps the theme color.
  await clock.advance(H)
  expect(await bar()).toEqual({ text: 'warning', theme: 'warning', bar: [] })
})

test('cache: the main-thread answer counts, a sub-agent one does not; cold after 1 h, then in the footer', FR, async ($, on) => {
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
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 3 })) { /* nothing */ }
  for await (const _ of $.turn.step({ turnId: 't2', index: 0, model: 'claude-haiku-5-5', messageCount: 1, agentId: 'a1' })) { /* nothing */ }
  // Warm cache: 🔥 before the cost; the detail (lifetime still unknown: « au moins ») in /sonar.
  expect(await footer($, 'desktop')).toBe('🔥 1,23 $')
  expect(await runSonar($, '')).toMatch(/Cache chaud \(92 % relu, au moins jusqu'à \d\d:\d\d\)/)
  await clock.advance(H + 60_000)
  // Cold: ❄️, in orange.
  expect(await footer($, 'desktop')).toBe('❄️ 1,23 $')
  expect(await footer($, 'terminal')).toBe('❄️ 1,23 $ · ⎇ x')
  const ui = await $.ui.mount({ ...FOOTER, surface: 'desktop' })
  // The frame, then the value: only the value carries the color.
  expect((await ui.findAll({ type: 'Text', text: /^❄️ 1,23 \$$/ })).map(t => t.props.color).filter(Boolean)).toEqual(['warning'])
  await ui.unmount()
  expect(await runSonar($, '')).toContain('Cache froid')
  // Banner active: the cache moves there, the footer keeps the rest without the icon; removed, the icon returns.
  expect(await runSonar($, 'bandeau')).toBe('Bandeau affiché : quotas et cache au-dessus de la saisie, le reste au pied.')
  expect(await footer($, 'desktop')).toBe('1,23 $')
  expect(await footer($, 'terminal')).toBe('1,23 $ · ⎇ x')
  const above = await $.ui.mount({ ...BANNER, surface: 'terminal' })
  expect((await above.find({ type: 'Text', text: /^Limite 5 h/ }))?.text).toMatch(/ {3}Cache froid$/)
  await above.unmount()
  // On desktop, the cache gauge (no elapsed time) has the height of the quotas, each in its own column.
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

// Local log of a session, as Claude Code writes it: one JSON line per event.
const SESSION = 'c0ffee00-1111-2222-3333-444455556666'
const PROJECTS = 'C:/Users/moi/.claude/projects'
const responseJsonl = (a: number) => [
  JSON.stringify({ type: 'user', isSidechain: false, timestamp: iso(a - 2000), message: { role: 'user', content: 'q' } }),
  JSON.stringify({
    type: 'assistant', isSidechain: false, timestamp: iso(a),
    message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 4, cache_read_input_tokens: 900, cache_creation_input_tokens: 96, cache_creation: { ephemeral_1h_input_tokens: 96, ephemeral_5m_input_tokens: 0 } } },
  }),
].join('\n') + '\n'

// Content of a file that exists but cannot be read (locked by another program).
const UNREADABLE = '<unreadable>'

// The projects folder: one subfolder per project, the session log in one of them.
function projects(on: On, rawFiles: Record<string, string>, rawSizes: Record<string, number> = {}, cwd?: string) {
  // On Windows the engine makes « /home/moi/… » absolute on the current drive (« C:\home\moi\… »): the Linux test
  // failed on Windows. Paths are therefore compared without a drive letter, on both sides.
  const p = (x: string) => key(x).replace(/^[A-Za-z]:/, '')
  const withoutDrive = <T,>(o: Record<string, T>) => {
    const r = Object.fromEntries(Object.entries(o).map(([k, v]) => [p(k), v]))
    // Two paths differing only by drive (C:/x, D:/x) would collide: refused rather than overwritten.
    if (Object.keys(r).length !== Object.keys(o).length) throw new Error('projects(): two paths differ only by the drive letter')
    return r
  }
  const files = withoutDrive(rawFiles)
  const sizes = withoutDrive(rawSizes)
  const seen = { list: 0 }
  on('session.id', () => ({ value: SESSION }))
  on('session.cwd', () => {
    if (cwd === undefined) throw new Error('unknown')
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
    if (files[p(e.path)] === UNREADABLE) throw new Error('EBUSY')
    return { value: files[p(e.path)]! }
  })
  return seen
}

test('session opened before the plugin: the cache state comes from its log, without waiting for a message', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, { USERPROFILE: 'C:\\Users\\moi' })
  projects(on, {
    [`${PROJECTS}/C--autre/autre-session.jsonl`]: responseJsonl(T0 - 1000),
    [`${PROJECTS}/C--Code-projet-a/${SESSION}.jsonl`]: responseJsonl(T0 - 10 * 60_000),
  })
  await startSession($)
  await waitFor()
  // An answer from 10 min ago that wrote for 1 h: warm, lifetime deduced from the log.
  const r = await runSonar($, '')
  expect(r).toMatch(/Cache chaud \(90 % relu, jusqu'à \d\d:\d\d\)/)
  expect(r).toContain('durée du cache 1h')
  expect(await footer($, 'desktop')).toBe('🔥 1,23 $')
})

test('session opened before the plugin: the folder deduced from the current folder, without scanning projects/', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, { USERPROFILE: 'C:\\Users\\moi' })
  const seen = projects(on, { [`${PROJECTS}/C--Code-projet-a/${SESSION}.jsonl`]: responseJsonl(T0 - 10 * 60_000) }, {}, 'C:\\Code\\projet-a')
  await startSession($)
  await waitFor()
  expect(await runSonar($, '')).toMatch(/Cache chaud/)
  expect(seen.list).toBe(0)
})

test('session opened before the plugin: log over 4 MiB not read, nothing breaks', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, { USERPROFILE: 'C:\\Users\\moi' })
  const f = `${PROJECTS}/C--Code-projet-a/${SESSION}.jsonl`
  projects(on, { [f]: responseJsonl(T0 - 60_000) }, { [f]: 5 * 1024 * 1024 })
  await startSession($)
  await waitFor()
  expect(await runSonar($, '')).not.toMatch(/^cache /im)
  expect(await footer($, 'desktop')).toBe('1,23 $')
})

test('log over 4 MiB, Linux / macOS: its end read by tail, full state (rate and lifetime)', FR, async ($, on) => {
  // tail cuts mid-line: the first, unreadable, is ignored.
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

// Claude Desktop: session record, at the path its variables give.
const APP_ENV = { USERPROFILE: 'C:\\Users\\moi', LOCALAPPDATA: 'C:\\Users\\moi\\AppData\\Local', CLAUDE_CODE_ACCOUNT_UUID: 'compte-1', CLAUDE_CODE_ORGANIZATION_UUID: 'org-1', CLAUDE_CODE_HOST_SESSION_ID: 'local_abc' }
const RECORD_PATH = 'C:/Users/moi/AppData/Local/Claude-Data/claude_x1/claude-code-sessions/compte-1/org-1/local_abc.json'
const record = (cli: string, t: number) => JSON.stringify({ sessionId: 'local_abc', cliSessionId: cli, model: 'opus', completedTurns: 2, lastActivityAt: t })

test('log over 4 MiB: the time comes from the Claude Desktop record (cold after 1 h, no rate)', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, APP_ENV)
  const f = `${PROJECTS}/C--Code-projet-a/${SESSION}.jsonl`
  projects(on, { [f]: responseJsonl(T0 - 60_000), [RECORD_PATH]: record(SESSION, T0 - 2 * H) }, { [f]: 5 * 1024 * 1024 })
  await startSession($)
  await waitFor()
  expect(await footer($, 'desktop')).toBe('❄️ 1,23 $')
})

// Without the app's variables (the "log over 4 MiB not read" test above): nothing, as before.
test('Claude Desktop record only (log not found), 10 min ago: uncertain, no rate', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, APP_ENV)
  projects(on, { [`${PROJECTS}/C--autre/x.jsonl`]: '', [RECORD_PATH]: record(SESSION, T0 - 10 * 60_000) })
  await startSession($)
  await waitFor()
  expect(await footer($, 'desktop')).toBe('❔ 1,23 $')
  expect(await runSonar($, '')).not.toMatch(/relu/)
})

test('log over 4 MiB whose end holds no answer: fallback to the Claude Desktop record', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo', tail: '{"type":"user"}\n' })
  mock.env(on, APP_ENV)
  const f = `${PROJECTS}/C--Code-projet-a/${SESSION}.jsonl`
  projects(on, { [f]: 'jamais lu', [RECORD_PATH]: record(SESSION, T0 - 10 * 60_000) }, { [f]: 5 * 1024 * 1024 })
  await startSession($)
  await waitFor()
  expect(await footer($, 'desktop')).toBe('❔ 1,23 $')
})

// The record fallback only holds for a log too big or not found: a small log read in full, with no answer,
// says there is still nothing (the record, vaguer, does not contradict it).
test('small log with no answer: no fallback to the Claude Desktop record', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, APP_ENV)
  const f = `${PROJECTS}/C--Code-projet-a/${SESSION}.jsonl`
  projects(on, { [f]: '{"type":"user"}\n', [RECORD_PATH]: record(SESSION, T0 - 10 * 60_000) })
  await startSession($)
  await waitFor()
  expect(await footer($, 'desktop')).toBe('1,23 $')
})

test('Claude Desktop record of another session: nothing', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, APP_ENV)
  projects(on, { [`${PROJECTS}/C--autre/x.jsonl`]: '', [RECORD_PATH]: record('autre-session', T0 - 10 * 60_000) })
  await startSession($)
  await waitFor()
  expect(await footer($, 'desktop')).toBe('1,23 $')
})

// Two claude_* folders (channel switch, reinstall): the first one's record is for another session, or locked.
for (const [what, first] of [['holding another session\'s record', record('autre-session', T0 - 10 * 60_000)], ['whose record cannot be read', UNREADABLE]] as const) {
  test(`Claude Desktop record: a first claude_* folder ${what} does not hide the next one`, FR, async ($, on) => {
    mockEngine(on, { git: 'no-repo' })
    mock.env(on, APP_ENV)
    const stale = 'C:/Users/moi/AppData/Local/Claude-Data/claude_x0/claude-code-sessions/compte-1/org-1/local_abc.json'
    projects(on, {
      [`${PROJECTS}/C--autre/x.jsonl`]: '',
      [stale]: first,
      [RECORD_PATH]: record(SESSION, T0 - 10 * 60_000),
    })
    await startSession($)
    await waitFor()
    expect(await footer($, 'desktop')).toBe('❔ 1,23 $')
  })
}

test('/sonar bandeau: quotas as gauges on desktop, one line on terminal, the footer keeps the rest; masquer then afficher, bandeau off', FR, async ($, on) => {
  mockEngine(on)
  await startSession($)
  // Week far ahead: alert.
  await $.session.measure({ ...USAGE, rateLimits: [QUOTAS[0]!, { ...QUOTAS[1]!, percentUsed: 90 }] })
  await runSonar($, 'bandeau')
  const desktop = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await desktop.find({ type: 'Text', text: /^Semaine/ }))?.text).toMatch(/^Semaine 90 % \(.+\)$/)
  // One color per gauge, the same for the value and the bar end: red on alert, green for an on-time quota.
  expect((await desktop.find({ type: 'Text', text: /^90 %$/ }))?.props.color).toBe('#e5484d')
  expect((await desktop.find({ type: 'Text', text: /^23 %$/ }))?.props.color).toBe('#3fa66b')
  const svg = await desktop.find({ type: 'Svg' } as never) as { props?: { source?: string } } | undefined
  expect(svg?.props?.source).toMatch(/^<svg [^>]*>.*<\/svg>$/)
  // One bar per quota: blue from 0 to where usage and time agree, then colored up to the further of the two, green
  // when time is ahead (5 h: 23 % for 60 % elapsed), orange when usage is ahead, red on alert (week: 90 % for 57.1 %).
  // Past the track, the color runs from 0 to the end with the blue on top: the junction stays clean.
  const svgs = (await desktop.findAll({ type: 'Svg' } as never) as { props?: { source?: string; height?: number; width?: number } }[]).map(s => s.props ?? {})
  expect(svgs).toHaveLength(2)
  const [v5h, vWeek] = [svgs[0]!.source ?? '', svgs[1]!.source ?? '']
  expect(rects(v5h).slice(1)).toEqual([{ w: 60, fill: '#3fa66b' }, { w: 23, fill: '#5b8def' }])
  expect(rects(vWeek).slice(1)).toEqual([{ w: 90, fill: '#e5484d' }, { w: 57.1, fill: '#5b8def' }])
  for (const s of [v5h, vWeek]) expect(s).not.toMatch(/mask|#d4a017/)
  // Width: the column's (no `width`: the drawing, in %, is bounded by the space); a single height.
  for (const s of svgs) {
    expect([s.width, s.height]).toEqual([undefined, 8])
    expect(s.source).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="2000" height="8">/)
    expect(s.source).not.toContain('viewBox')
  }
  // A text that wraps does not shift its bar: each bar sits at the bottom of its column, the columns of a
  // row share the same height (a two-line « semaine … remise dim. » used to push its bar lower).
  const boxes = await desktop.findAll({ type: 'Box' }) as { props: { width?: unknown; flexGrow?: unknown; minWidth?: unknown; justifyContent?: unknown; alignItems?: unknown; flexWrap?: unknown } }[]
  const columns = boxes.filter(b => b.props.width === '30%')
  expect(columns.map(b => [b.props.flexGrow, b.props.minWidth, b.props.justifyContent])).toEqual([[1, 24, 'space-between'], [1, 24, 'space-between']])
  expect(boxes.find(b => b.props.flexWrap === 'wrap')?.props.alignItems).toBe('stretch')
  // A single button: the close cross (dedicated test below).
  expect(await desktop.findAll({ type: 'Button' })).toHaveLength(1)
  // Branch and cost are in the footer, no longer in the banner.
  expect(await desktop.find({ type: 'Text', text: /branche|coût|1,23/ })).toBeUndefined()
  await desktop.unmount()
  expect(await footer($, 'desktop')).toBe('1,23 $')
  // Usage ahead without alert (5 h: 65 % for 60 % elapsed, under the thresholds): orange, never red or green.
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 65 }, QUOTAS[1]!] })
  const ahead = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  const s5h = ((await ahead.findAll({ type: 'Svg' } as never))[0] as { props?: { source?: string } }).props?.source ?? ''
  expect((await ahead.find({ type: 'Text', text: /^65 %$/ }))?.props.color).toBe('#e0913a')
  expect(s5h).toContain('#e0913a')
  expect(s5h).not.toMatch(/#3fa66b|#e5484d/)
  expect(rects(s5h).slice(1)).toEqual([{ w: 65, fill: '#e0913a' }, { w: 60, fill: '#5b8def' }])
  await ahead.unmount()
  // On terminal, the ahead orange becomes « warning ».
  const aheadTerm = await $.ui.mount({ ...BANNER, surface: 'terminal' })
  expect((await aheadTerm.find({ type: 'Text', text: /^65 %$/ }))?.props.color).toBe('warning')
  await aheadTerm.unmount()
  // « attention » level (72 % for 60 %): orange, text and bar; no more yellow.
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 72 }, QUOTAS[1]!] })
  const warn = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  const sWarn = ((await warn.findAll({ type: 'Svg' } as never))[0] as { props?: { source?: string } }).props?.source ?? ''
  expect((await warn.find({ type: 'Text', text: /^72 %$/ }))?.props.color).toBe('#e0913a')
  await warn.unmount()
  expect(sWarn).toContain('#e0913a')
  expect(sWarn).not.toContain('#d4a017')
  // Absolute thresholds beat the pace, even when the bar end is in the margin (lengths unchanged):
  // 92 % for 96 % elapsed, red; week 70 % for 85.7 % elapsed, orange.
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
  // On terminal, the nearest theme keys: green « success », red « error ».
  expect((await terminal.find({ type: 'Text', text: /^23 %$/ }))?.props.color).toBe('success')
  expect((await terminal.find({ type: 'Text', text: /^90 %$/ }))?.props.color).toBe('error')
  expect(await terminal.find({ type: 'Svg' } as never)).toBeUndefined()
  await terminal.unmount()
  expect(await footer($, 'terminal')).toBe('1,23 $ · ⎇ x')
  // masquer hides the banner and the footer; afficher brings both back.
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
  // Banner removed: the zone returns to the engine, the footer stays; « bandeau » during a hiding shows everything again.
  await runSonar($, 'bandeau off')
  const removed = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await removed.find({ type: 'Text' }))?.text).toBe('(engine)')
  await removed.unmount()
  expect(await footer($, 'desktop')).toBe('1,23 $')
  await runSonar($, 'masquer')
  await runSonar($, 'bandeau')
  expect(await footer($, 'desktop')).toBe('1,23 $')
  const restored = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect(await restored.find({ type: 'Text', text: /Semaine/ })).toBeDefined()
  await restored.unmount()
})

test('pied, indice, ligne: no longer /sonar choices (help shown); help line and status line stay with the engine', FR, async ($, on) => {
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

// The location saved by older versions is no longer read.
test('old « bandeau » location: no longer read, footer only', FR, async ($, on) => {
  mockEngine(on, { store: { emplacement: 'bandeau' } })
  await startSession($)
  const ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('(engine)')
  await ui.unmount()
  expect(await runSonar($, '')).toContain('Sonar : pied, ')
})

test('old « indice » location with the banner option: the option decides, banner active', { options: { ...FR.options, banner: true } }, async ($, on) => {
  mockEngine(on, { store: { emplacement: 'indice' } })
  await startSession($)
  const ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Limite 5 h/ })).toBeDefined()
  await ui.unmount()
})

test('git failing or outside a repo: no branch, the rest shows', FR, async ($, on) => {
  mockEngine(on, { git: 'failing' })
  await startSession($)
  expect(await footer($, 'desktop')).toBe('1,23 $')
  expect(await runSonar($, '')).not.toMatch(/^branche /m)
})

test('banner: nothing from sonar until it is activated (no image, no frame), other mods kept', FR, async ($, on) => {
  mockEngine(on)
  await startSession($)
  const view = async () => {
    const ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
    const svgs = await ui.findAll({ type: 'Svg' } as never)
    const text = (await ui.find({ type: 'Text' }))?.text
    await ui.unmount()
    return { svgs: svgs.length, text }
  }
  // By default (footer only): the banner is the engine's, as is (« (engine) » here, the 🐋 whale line
  // in real life). An invisible image for the Windows extension used to stay there and leave an empty frame.
  expect(await view()).toEqual({ svgs: 0, text: '(engine)' })
  // Banner shown: the gauges, then the other mods; sonar hidden: the engine alone.
  await runSonar($, 'bandeau')
  const shown = await view()
  expect(shown.text).toMatch(/^Limite 5 h/)
  expect(shown.svgs).toBeGreaterThan(0)
  await runSonar($, 'masquer')
  expect(await view()).toEqual({ svgs: 0, text: '(engine)' })
  // Hidden, the footer carries nothing from sonar either: a native mode, the engine's drawing.
  expect(await footer($, 'desktop', ['focus'])).toBe('focus')
  // Terminal: no drawn gauge; sonar's banner also keeps the other mods.
  await runSonar($, 'afficher')
  const terminal = await $.ui.mount({ ...BANNER, surface: 'terminal' })
  expect(await terminal.find({ type: 'Svg' } as never)).toBeUndefined()
  expect((await terminal.find({ type: 'Text', text: /engine/ }))?.text).toBe('(engine)')
  await terminal.unmount()
})

// One turn, then the timer: the two moments when git runs in the background.
async function turnAndMinute($: Engine, clock: ReturnType<typeof mockEngine>) {
  const before = gitRuns
  await clock.advance(5_000)
  await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)
  await clock.advance(5_000)
  const runTurn = gitRuns - before
  await clock.advance(60_000)
  return { runTurn, minute: gitRuns - before - runTurn }
}

test('git in background: never on desktop only with the panel closed; while the panel is open, yes', FR, async ($, on) => {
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
  // The panel's cross.
  openPanes = []
  expect(await turnAndMinute($, clock)).toEqual({ runTurn: 0, minute: 0 })
})

for (const [where, surfaces] of [['terminal only', ['terminal']], ['terminal and desktop', ['terminal', 'desktop']], ['if the engine does not say where', 'failing']] as const) {
  test(`git in background: as before, ${where}`, FR, async ($, on) => {
    const clock = mockEngine(on, { surfaces: surfaces as never })
    await startSession($)
    expect(gitRuns).toBe(1)
    expect(await turnAndMinute($, clock)).toEqual({ runTurn: 1, minute: 1 })
  })
}

test('panel reopened later: never the previous branch, even if git fails', FR, async ($, on) => {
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

test('/sonar on desktop, no panel: the answer waits for git', FR, async ($, on) => {
  mockEngine(on, { surfaces: ['desktop'], gitSlow: true })
  await startSession($)
  expect(gitRuns).toBe(0)
  expect(await runSonar($, '')).toContain('branche feat/x (projet-a, 2 modifiés)')
})

test('outside a repo', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  await startSession($)
  expect(await runSonar($, '')).not.toMatch(/^branche /m)
})

test('/clear: quotas and cache forgotten until the next measurement', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  await startSession($)
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  expect(await footer($, 'desktop')).toBe('')
})

// Main-thread answers in sequence: `read` (cache read) or `written` (cache written), in the given order.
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
  for await (const _ of $.turn.step({ turnId: id, index: 0, model: 'claude-opus-5-5', messageCount: 3 })) { /* nothing */ }
}
const switchModel = ($: Engine, cacheTtl: '5m' | '1h') => $.classic.PostModelSwitch({
  from_model: 'claude-opus-5-5', to_model: 'claude-opus-5-5', requested_model: null, source: 'command',
  context_tokens: 0, prompt_cache_warm: true, cache_ttl: cacheTtl,
} as never)
// The /sonar status line: « Sonar : pied, durée du cache … ».
const state = async ($: Engine) => (await runSonar($, '')).split('\n').find(l => l.startsWith('Sonar :'))

// Answers that say what they wrote in the cache, by lifetime, as the engine does: `null` for one that wrote nothing
// (it then leaves both fields out); `mute` for an engine that never gives them.
type Written = { m5?: number; h1?: number; read?: number } | 'mute' | null
function mockWrites(on: On, writes: Written[]) {
  let i = 0
  on('turn.step', async function* (_, e) {
    const w = writes[i++]
    const split = w && w !== 'mute' ? { ephemeral_5m_input_tokens: w.m5 ?? 0, ephemeral_1h_input_tokens: w.h1 ?? 0 } : {}
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const, agentId: e.agentId,
      usage: {
        input_tokens: 4, output_tokens: 1, cache_read_input_tokens: (w && w !== 'mute' ? w.read : undefined) ?? 92,
        cache_creation_input_tokens: w === 'mute' ? 4 : (w?.m5 ?? 0) + (w?.h1 ?? 0), model: 'claude-opus-5-5', ...split,
      },
    }
  })
}

test('cache lifetime: known from the first answer that writes the cache, then kept', FR, async ($, on) => {
  const clock = mockEngine(on)
  mockWrites(on, [{ h1: 96, read: 0 }, null, 'mute'])
  await startSession($)
  expect(await state($)).toBe('Sonar : pied, durée du cache inconnue.')
  await runTurn($, 't1')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
  // No more « au moins »: 30 min later the cache is warm, not uncertain.
  expect(await runSonar($, '')).toMatch(/Cache chaud \(0 % relu, jusqu'à \d\d:\d\d\)/)
  await clock.advance(30 * 60_000)
  expect(await footer($, 'desktop')).toBe('🔥 1,23 $')
  // An answer that writes nothing, then one without the fields: the known lifetime stays.
  await runTurn($, 't2')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
  await runTurn($, 't3')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
})

test('cache lifetime: a drop from 1 h to 5 min is followed at once, mid-turn included, and a read does not undo it', FR, async ($, on) => {
  const clock = mockEngine(on)
  mockWrites(on, [{ h1: 96, read: 0 }, { m5: 4 }, null, { m5: 4 }, { h1: 4 }])
  await startSession($)
  await runTurn($, 't1')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
  // 2nd request of a turn, no pause before it.
  for await (const _ of $.turn.step({ turnId: 't1', index: 1, model: 'claude-opus-5-5', messageCount: 4 })) { /* nothing */ }
  expect(await state($)).toBe('Sonar : pied, durée du cache 5m.')
  // 10 min later, a read of what was written for 1 h before the drop: it proves nothing about the last write.
  await clock.advance(10 * 60_000)
  await runTurn($, 't2')
  expect(await state($)).toBe('Sonar : pied, durée du cache 5m.')
  // The same pause, and an answer that says 5 min: what it says wins over what its read would let deduce (1 h).
  await clock.advance(10 * 60_000)
  await runTurn($, 't3')
  expect(await state($)).toBe('Sonar : pied, durée du cache 5m.')
  await runTurn($, 't4')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
})

for (const second of ['mute', null] as const) {
  test(`cache lifetime: still unknown, deduced from a pause (${second ?? 'nothing written'})`, FR, async ($, on) => {
    const clock = mockEngine(on)
    mockWrites(on, ['mute', second])
    await startSession($)
    await runTurn($, 't1')
    expect(await state($)).toBe('Sonar : pied, durée du cache inconnue.')
    await clock.advance(10 * 60_000)
    await runTurn($, 't2')
    expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
  })
}

test('cache lifetime: what an answer wrote neither replaces a forced lifetime nor comes from a subagent', FR, async ($, on) => {
  mockEngine(on)
  mockWrites(on, [{ m5: 50 }, { h1: 96 }, { h1: 4 }])
  await startSession($)
  for await (const _ of $.turn.step({ turnId: 'a', index: 0, model: 'claude-opus-5-5', messageCount: 1, agentId: 'a1' })) { /* nothing */ }
  expect(await state($)).toBe('Sonar : pied, durée du cache inconnue.')
  await runSonar($, 'ttl 5m')
  await runTurn($, 't1')
  expect(await state($)).toBe('Sonar : pied, durée du cache 5m (forcée).')
  await runSonar($, 'ttl auto')
  await runTurn($, 't2')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
})

test('cache lifetime: a store that cannot be read stops neither the lifetime nor the cache', FR, async ($, on) => {
  mockEngine(on, { ownStore: true })
  on('store.get' as never, (() => { throw new Error('unreadable') }) as never)
  mockWrites(on, [{ h1: 96, read: 0 }])
  await startSession($)
  await runTurn($, 't1')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
  expect(await footer($, 'desktop')).toBe('🔥 1,23 $')
})

test('cache lifetime: one forced in another session is taken up at the next answer, model switch or /clear, and dropped on auto', FR, async ($, on) => {
  mockEngine(on, { ownStore: true })
  const store = visibleStore(on)
  on('classic.PostModelSwitch', () => ({}) as never)
  mockWrites(on, [{ h1: 96, read: 0 }, null, { h1: 4 }, { h1: 4 }])
  await startSession($)
  await runTurn($, 't1')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
  // Another session forces 5 min: taken up even by an answer that wrote nothing, or that wrote for 1 h.
  store.ttl = '5m'
  await runTurn($, 't2')
  expect(await state($)).toBe('Sonar : pied, durée du cache 5m (forcée).')
  await runTurn($, 't3')
  expect(await state($)).toBe('Sonar : pied, durée du cache 5m (forcée).')
  // Back to auto over there: this session follows its own answers again.
  delete store.ttl
  await runTurn($, 't4')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
  // The same at a model switch, and at a /clear.
  store.ttl = '5m'
  await switchModel($, '1h')
  expect(await state($)).toBe('Sonar : pied, durée du cache 5m (forcée).')
  store.ttl = '1h'
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h (forcée).')
  // A value sonar does not know forces nothing.
  store.ttl = '10m'
  await switchModel($, '5m')
  expect(await state($)).toBe('Sonar : pied, durée du cache 5m.')
})

test('cache lifetime: /sonar ttl forces it (neither an answer nor a model switch overwrites it), auto hands it back to deduction', FR, async ($, on) => {
  const clock = mockEngine(on)
  on('classic.PostModelSwitch', () => ({}) as never)
  // 1st answer: cache read; 10 min later, written (which would prove 5 min); 10 min more, read (1 h).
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
  // auto: nothing forced any more; the next hint decides (model switch, then an answer).
  expect(await runSonar($, 'ttl auto')).toBe('Durée du cache : lue ou déduite des réponses.')
  expect(await state($)).toBe('Sonar : pied, durée du cache inconnue.')
  await switchModel($, '5m')
  expect(await state($)).toBe('Sonar : pied, durée du cache 5m.')
  await clock.advance(10 * 60_000)
  await runTurn($, 't3')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
})

test('/sonar ttl alone: states the current lifetime and its origin, changing nothing', FR, async ($, on) => {
  mockEngine(on, { ownStore: true })
  const store = visibleStore(on)
  on('classic.PostModelSwitch', () => ({}) as never)
  await startSession($)
  const rest = '. /sonar ttl 5m | 1h | auto pour la changer.'
  expect(await runSonar($, 'ttl')).toBe(`Durée du cache : inconnue pour l'instant${rest}`)
  await switchModel($, '5m')
  expect(await runSonar($, 'ttl')).toBe(`Durée du cache : 5m (détectée)${rest}`)
  // Asking is not forcing: the engine can still change it.
  await switchModel($, '1h')
  expect(await runSonar($, 'TTL')).toBe(`Durée du cache : 1h (détectée)${rest}`)
  expect(store.ttl).toBeUndefined()
  await runSonar($, 'ttl 5m')
  expect(await runSonar($, 'ttl')).toBe(`Durée du cache : 5m (forcée)${rest}`)
  expect(await runSonar($, 'ttl 10m')).toContain('argument inconnu')
  // Another session forces 1 h: this one's lifetime, detected, does not become « forcée ».
  await runSonar($, 'ttl auto')
  await switchModel($, '5m')
  store.ttl = '1h'
  expect(await runSonar($, 'ttl')).toBe(`Durée du cache : 5m (détectée)${rest}`)
})

test('status line and panel notes: never say forced for a detected or unknown lifetime, and report hidden state', FR, async ($, on) => {
  mockEngine(on, { ownStore: true, pane: true })
  const store = visibleStore(on)
  on('classic.PostModelSwitch', () => ({}) as never)
  await startSession($)
  const paneNote = async () => {
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const line = (await ui.find({ type: 'Text', text: /^Sonar :/ }))?.text
    await ui.unmount()
    return line
  }
  // Another session forces 1h before this session knows its lifetime: never "inconnue (forcée)".
  store.ttl = '1h'
  expect(await state($)).toBe('Sonar : pied, durée du cache inconnue.')
  expect(await paneNote()).toBe('Sonar : pied, durée du cache inconnue.')
  // Detected 5m in this session, then another session forces 1h: stays 5m without "(forcée)".
  delete store.ttl
  await switchModel($, '5m')
  store.ttl = '1h'
  expect(await state($)).toBe('Sonar : pied, durée du cache 5m.')
  expect(await paneNote()).toBe('Sonar : pied, durée du cache 5m.')
  // Forcing 1h in this session marks it forced; another session resetting to auto clears "(forcée)".
  await runSonar($, 'ttl 1h')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h (forcée).')
  delete store.ttl
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
  // Hiding Sonar reports "masqué" even when banner is on, and showing restores "pied + bandeau".
  await runSonar($, 'bandeau')
  await runSonar($, 'masquer')
  expect(await state($)).toBe('Sonar : masqué, durée du cache 1h.')
  expect(await paneNote()).toBe('Sonar : masqué, durée du cache 1h.')
  await runSonar($, 'afficher')
  expect(await state($)).toBe('Sonar : pied + bandeau, durée du cache 1h.')
})

test('/sonar ttl alone, in English', { options: { language: 'en' } }, async ($, on) => {
  mockEngine(on)
  await startSession($)
  await runSonar($, 'ttl 1h')
  expect(await runSonar($, 'ttl')).toBe('Cache lifetime: 1h (forced). /sonar ttl 5m | 1h | auto to change it.')
})

test('cache lifetime forced in a previous session: picked up at startup', FR, async ($, on) => {
  mockEngine(on, { store: { ttl: '1h' } })
  await startSession($)
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h (forcée).')
})

test('compaction: the old cache is forgotten until the next answer', FR, async ($, on) => {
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

test('quota reset while waiting: written out in full on the next tick', FR, async ($, on) => {
  const clock = mockEngine(on, { git: 'no-repo' })
  await startSession($)
  await clock.advance(2 * H + 60_000)
  expect(await footer($, 'desktop')).toBe('1,23 $')
  expect(await runSonar($, '')).toContain('Limite 5 h remis à zéro')
})

test('options: English, chosen segments (« context » ignored), banner active via the option', { options: { language: 'en', clock: '24h', segments: 'context,quotas,cost', banner: true } }, async ($, on) => {
  mockEngine(on)
  await startSession($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BANNER, surface })
    expect((await ui.find({ type: 'Text', text: /^5h/ }))?.text).toMatch(/^5h limit 23%/)
    expect(await ui.find({ type: 'Text', text: /cost|branch|ctx|34/ })).toBeUndefined()
    await ui.unmount()
  }
  // The cost in the footer; no branch (segment not chosen).
  expect(await footer($, 'desktop')).toBe('$1.23')
  expect(await runSonar($, '')).toContain('Sonar: footer + banner')
  expect(await runSonar($, 'footer')).toContain('unknown argument: "footer"')
  expect(await runSonar($, 'banner off')).toBe('Banner removed: footer only.')
  expect(await runSonar($, 'banner')).toBe('Banner shown: limits and cache above the prompt, the rest in the footer.')
})

test('old placement = banner option: no longer read, footer only', { options: { ...FR.options, placement: 'banner' } }, async ($, on) => {
  mockEngine(on)
  await startSession($)
  const ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('(engine)')
  await ui.unmount()
})

// Discriminating where the engine's Intl answers en-US (Linux: proven red on Ubuntu without the fix); on a French
// Windows it would pass without it too.
test('Linux / macOS on terminal: the language comes from LANG (Intl answers en-US there)', { options: { language: 'auto', clock: 'auto' } }, async ($, on) => {
  mockEngine(on)
  mock.env(on, { LANG: 'fr_FR.UTF-8' })
  await startSession($)
  expect(await runSonar($, 'bandeau off')).toBe('Bandeau retiré : le pied seul.')
  expect(await footer($, 'terminal')).toContain('1,23 $')
})

test('LANG in French but « en » option: the option wins', { options: { language: 'en', clock: '24h' } }, async ($, on) => {
  mockEngine(on)
  mock.env(on, { LANG: 'fr_FR.UTF-8' })
  await startSession($)
  expect(await runSonar($, 'banner off')).toBe('Banner removed: footer only.')
})

test('outside a subscription: neither quotas nor cost known, the footer stays empty', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await $.session.measure({ context: { tokens: 20_000, window: 1_000_000, percent: 2 }, rateLimits: [], changed: ['context'] })
  expect(await footer($, 'desktop')).toBe('')
  expect(await runSonar($, '')).toMatch(/^Pas encore de mesure[^\n]*\nSonar : pied/)
})

// The disk under the plugin: a path → text dictionary. The engine makes paths absolute (backslashes on Windows).
// Off Windows (cloud session), « C:/Users/moi/… » is not absolute: the engine puts it under the current folder
// (« /…/C:/Users/moi/… »), which used to fail the quota log test. The key starts over from the drive letter.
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

test('quota log: disabled by default, nothing is written', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, { USERPROFILE: 'C:\\Users\\moi' })
  const { files: f } = mockDisk(on)
  await startSession($)
  await waitFor()
  expect(Object.keys(f)).toEqual([])
  expect(await runSonar($, '')).not.toContain('Relevés')
})

test('quota log: one line per change, default path, named in /sonar', { options: { ...FR.options, quotaLog: true } }, async ($, on) => {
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
  // Same figures: no line; a % that moves: one line.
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

test('quota log: chosen path, a line already written by another session is not duplicated, failing disk without effect', { options: { ...FR.options, quotaLog: true, quotaLogPath: 'D:/releves/q.jsonl' } }, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  const existing = `{"ts":"x","five_hour":{"pct":23,"resets_at":"${iso(T0 + 2 * H).replace('.000Z', 'Z')}"},"seven_day":{"pct":41,"resets_at":"${iso(T0 + 72 * H).replace('.000Z', 'Z')}"}}\n`
  const d = mockDisk(on, { 'D:/releves/q.jsonl': existing })
  await startSession($)
  await waitFor()
  expect(d.files['D:/releves/q.jsonl']).toBe(existing)
  d.failing = true
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 30 }] })
  await waitFor()
  // The display does not suffer from it.
  expect(await runSonar($, '')).toContain('Limite 5 h 30 %')
})

// Cold session (issue #33): the engine gives the quotas only after the 1st answer; the last kept reading replaces them.
const KEPT = { ts: iso(T0 - 2 * H), five_hour: { pct: 87, resets_at: iso(T0 + H).replace('.000Z', 'Z') }, seven_day: { pct: 47, resets_at: iso(T0 + 72 * H).replace('.000Z', 'Z') } }

test('cold session: the last reading from another session shows as a minimum, dimmed, the live value replaces it', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo' })
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })
  // A first session receives quotas: they are kept.
  await startSession($)
  await waitFor()
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  // A fresh session, no answer: the reading, marked « ≥ ».
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  expect(await runSonar($, '')).toMatch(/Limite 5 h ≥ 23 % \(reset \d\d:\d\d\)\nSemaine ≥ 41 % \(reset /)
  await runSonar($, 'bandeau')
  const desktop = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  // Dimmed, and in its bar's color: under the thresholds, the blue.
  expect((await desktop.find({ type: 'Text', text: /^≥ 23 %$/ }))?.props).toMatchObject({ dimColor: true, color: '#5b8def' })
  await desktop.unmount()
  // The 1st answer: the live value, without « ≥ ».
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 30 }, QUOTAS[1]!] })
  const r = await runSonar($, '')
  expect(r).toContain('Limite 5 h 30 %')
  expect(r).not.toContain('≥')
})

test('cold session: reading 2 h old, its age shown; the 5 h window resets while waiting, the week stays', FR, async ($, on) => {
  const clock = mockEngine(on, { git: 'no-repo', store: { releve: KEPT } })
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  expect(await runSonar($, '')).toMatch(/Limite 5 h ≥ 87 % \(il y a 2 h, reset \d\d:\d\d\)\nSemaine ≥ 47 % \(il y a 2 h, reset /)
  await clock.advance(H + 60_000)
  const r = await runSonar($, '')
  expect(r).not.toContain('Limite 5 h')
  expect(r).toMatch(/Semaine ≥ 47 % \(il y a 3 h, reset /)
})

test('cold session: reading from another account, nothing', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo', store: { releve: { ...KEPT, compte: 'compte-b' } } })
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  const r = await runSonar($, '')
  expect(r).not.toContain('Limite 5 h')
  expect(r).not.toMatch(/semaine/i)
})

test('cold session: the live value replaces the reading even when lower; reading gauge dimmed, no time line', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo', store: { releve: KEPT } })
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await runSonar($, 'bandeau')
  const desktop = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  const sources = (await desktop.findAll({ type: 'Svg' } as never) as { props?: { source?: string } }[]).map(s => s.props?.source ?? '')
  const text = (await desktop.find({ type: 'Text', text: /^≥ 87 %$/ }))?.props
  await desktop.unmount()
  expect(sources[0]).toContain('<g opacity="0.5">')
  expect(sources[0]).not.toMatch(/#3fa66b|#e5484d|#5b8def|mask/)
  // Reading kept at 87 % (beyond the 70 % threshold): usage alone, no time; bar and text orange, both dimmed.
  expect(rects(sources[0]!).slice(1)).toEqual([{ w: 87, fill: '#e0913a' }])
  expect(text).toMatchObject({ dimColor: true, color: '#e0913a' })
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 30 }, QUOTAS[1]!] })
  const r = await runSonar($, '')
  expect(r).toContain('Limite 5 h 30 %')
  expect(r).not.toContain('≥')
})

test('kept reading: a session with no known account (terminal) does not overwrite an account’s', FR, async ($, on) => {
  mockEngine(on, { git: 'no-repo', store: { releve: { ...KEPT, compte: 'compte-a' } } })
  await startSession($)
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 30 }, QUOTAS[1]!] })
  await waitFor()
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  // Cold session: still account A's reading (87 %), not the 30 % of the account-less session.
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  expect(await runSonar($, '')).toMatch(/Limite 5 h ≥ 87 % \(il y a 2 h, reset /)
})

// Issue #37: a cross to close the banner from the banner itself, on desktop only.
test('banner: the desktop cross closes it like « bandeau off », says so in a toast, the choice is kept; no cross on terminal', FR, async ($, on) => {
  mockEngine(on, { ownStore: true })
  const store = visibleStore(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  await startSession($)
  await runSonar($, 'bandeau')
  // Terminal: text alone, no button. VS Code has the Svg (drawn gauges) but not the cross: desktop only.
  const terminal = await $.ui.mount({ ...BANNER, surface: 'terminal' })
  expect(await terminal.find({ type: 'Button' })).toBeUndefined()
  await terminal.unmount()
  const vscode = await $.ui.mount({ ...BANNER, surface: 'vscode' })
  expect((await vscode.findAll({ type: 'Svg' } as never)).length).toBeGreaterThan(0)
  expect(await vscode.find({ type: 'Button' })).toBeUndefined()
  await vscode.unmount()
  // Desktop: a single cross, the zone's close button (the app puts it at its edge), discreet, named.
  const desktop = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  const buttons = await desktop.findAll({ type: 'Button' }) as { props: { role?: string; label?: string; dimColor?: boolean; plain?: boolean } }[]
  // The label is the glyph: the app always draws the label (« Fermer le bandeau » spelled out
  // took a column, even with role="dismiss" or a « × » child).
  expect(buttons.map(b => [b.props.label, b.props.dimColor, b.props.plain, b.props.role])).toEqual([['×', true, true, undefined]])
  // The cross stays apart from the gauges: a [gauges | cross] row, the cross on top, the gauges take the space.
  const rows = await desktop.findAll({ type: 'Box' }) as { props: { flexWrap?: unknown; flexGrow?: unknown; alignItems?: unknown; flexDirection?: unknown } }[]
  const gaugeRow = rows.find(b => b.props.flexWrap === 'wrap')?.props as { flexGrow?: unknown; minWidth?: unknown } | undefined
  expect([gaugeRow?.flexGrow, gaugeRow?.minWidth]).toEqual([1, 0])
  expect(rows.some(b => b.props.flexDirection === 'row' && b.props.alignItems === 'flex-start')).toBe(true)
  await desktop.press({ key: 'close' })
  await desktop.unmount()
  // Closed: the zone returns to the engine, the footer stays, a toast says how to reopen it, the choice is in the store.
  const closed = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await closed.find({ type: 'Text' }))?.text).toBe('(engine)')
  await closed.unmount()
  expect(await footer($, 'desktop')).toBe('1,23 $')
  expect(toasts).toEqual(['Bandeau retiré. /sonar bandeau pour le rouvrir.'])
  expect(store.bandeau).toBe(false)
  // Reopened by the command, the cross returns.
  await runSonar($, 'bandeau')
  const reopened = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect(await reopened.find({ type: 'Button' })).toBeDefined()
  await reopened.unmount()
})

test('banner in English: toast in English', { options: { language: 'en', clock: '24h', banner: true } }, async ($, on) => {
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

// Silent warm session (issue #35): another session writes a newer reading in the shared store.
test('silent session: the newer reading from another session replaces its live value, without « ≥ », with its age', FR, async ($, on) => {
  // Shared store visible to the test: what another session writes there, the session reads it at the next drawing.
  const clock = mockEngine(on, { git: 'no-repo', ownStore: true })
  const store = visibleStore(on)
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })
  await startSession($)
  await waitFor()
  // Its own write does not count as newer.
  expect(await runSonar($, '')).toMatch(/Limite 5 h 23 % \(reset /)
  // 3 h later, another session (same account) wrote 75 % 1 h 30 ago.
  await clock.advance(3 * H)
  const end5 = iso(T0 + 4 * H).replace('.000Z', 'Z')
  store.releve = { ts: iso(T0 + 90 * 60_000), compte: 'compte-a', five_hour: { pct: 75, resets_at: end5 }, seven_day: KEPT.seven_day }
  const r = await runSonar($, '')
  expect(r).toMatch(/Limite 5 h 75 % \(il y a 1 h, .*reset /)
  expect(r).not.toContain('≥')
  expect(r).toMatch(/Semaine 47 % \(il y a 1 h, /)
  // Another account: back to the live values (5 h reset meanwhile, no age; week 3 h old).
  store.releve = { ts: iso(T0 + 2 * H), compte: 'compte-b', five_hour: { pct: 99, resets_at: end5 } }
  const b = await runSonar($, '')
  expect(b).toMatch(/Limite 5 h remis à zéro\nSemaine 41 % \(il y a 3 h, /)
  expect(b).not.toContain('99')
  // The next live measurement takes over.
  await $.session.measure({ ...USAGE, rateLimits: [{ ...QUOTAS[0]!, percentUsed: 80, resetsAt: end5 }, QUOTAS[1]!] })
  const v = await runSonar($, '')
  expect(v).toContain('Limite 5 h 80 %')
  expect(v).not.toContain('il y a')
})

test('kept reading: same figures 90 min later, the age restarts from the last read', FR, async ($, on) => {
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

test('robustness: synthetic answer ignored, I/O error of the small log fallen back to the record, store refused in /sonar, session.end/start clean up', FR, async ($, on) => {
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
  // Unreadable small log (EACCES) + CLAUDE_CONFIG_DIR refused → fallback to USERPROFILE and to the record (❔).
  await startSession($)
  await waitFor()
  expect(await footer($, 'desktop')).toBe('❔ 1,23 $')
  // Normal answer then <synthetic> answer: the synthetic one replaces neither the cache nor the model.
  await runTurn($, 't1')
  expect(await footer($, 'desktop')).toBe('🔥 1,23 $')
  await runTurn($, 't2')
  expect(await footer($, 'desktop')).toBe('🔥 1,23 $')
  // Deduced lifetime (1h) after 10 min, then forgotten on session.end (unlike a forced lifetime).
  await clock.advance(10 * 60_000)
  await runTurn($, 't3')
  expect(await state($)).toBe('Sonar : pied, durée du cache 1h.')
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  expect(await state($)).toBe('Sonar : pied, durée du cache inconnue.')
  // Re-entry into session.start: cache, hidden state and non-forced ttl are reset.
  await runTurn($, 't4')
  await runSonar($, 'masquer')
  expect(await footer($, 'desktop')).toBe('')
  readLog = true
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await waitFor()
  expect(await runSonar($, '')).not.toMatch(/Cache (chaud|froid|incertain)/)
  // Read-only store: /sonar bandeau and /sonar ttl do not throw and do not announce an unsaved change.
  storeFailing = true
  expect(await runSonar($, 'bandeau')).toBe('Sonar : pied, durée du cache inconnue.')
  expect(await runSonar($, 'ttl 1h')).not.toContain('forcée')
  expect(await runSonar($, 'ttl auto')).not.toContain('déduite')
})

/** Path as the mod gave it: on Windows the engine hands `/Users/…` to the mocks as `C:\\Users\\…`. */
const enginePath = (p: string) => p.replace(/^[A-Za-z]:/, '').replace(/\\/g, '/')

test('/sonar dashboard and Pane button: runs bundled conso-tokens update and opens dashboard.html', FR, async ($, on) => {
  const ran: string[][] = []
  const toasts: string[] = []
  let nodeFail = false
  let exitCode = 0
  let openFail = false
  mockEngine(on, {
    git: 'no-repo',
    pane: true,
    onProcess: (argv) => {
      ran.push(argv)
      if (argv[0] === 'node') {
        if (nodeFail) throw new Error('ENOENT')
        if (argv[1] === '--version') return { exitCode: 0, stdout: 'v22.11.0\n', stderr: '' }
        return { exitCode, stdout: 'dashboard -> /Users/alice/.conso-tokens/data/dashboard.html\n', stderr: '' }
      }
      if (argv[0] === 'open' || argv[0] === 'xdg-open') {
        return { exitCode: openFail ? 1 : 0, stdout: '', stderr: '' }
      }
      return undefined
    },
  })
  on('env.get', (_, e) => {
    if (e.name === 'CLAUDE_PLUGIN_ROOT') return { value: '/plugins/sonar' }
    if (e.name === 'HOME') return { value: '/Users/alice' }
    return { value: undefined }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  await startSession($)

  // /sonar tableau checks node, runs <plugin>/dashboard/cli.mjs update --sonar and opens dashboard.html.
  expect(await runSonar($, 'tableau')).toBe('Tableau de bord ouvert : /Users/alice/.conso-tokens/data/dashboard.html')
  expect(ran).toEqual([
    ['node', '--version'],
    ['node', '/plugins/sonar/dashboard/cli.mjs', 'update', '--sonar'],
    ['open', '/Users/alice/.conso-tokens/data/dashboard.html'],
  ])

  // Pane on desktop renders a Dashboard button that runs the same flow and shows a toast.
  const desktopPane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const buttons = await desktopPane.findAll({ type: 'Button' }) as { props: { label?: string } }[]
  expect(buttons.map(b => b.props.label)).toEqual(['▾', '▾', 'Tableau de bord'])
  await desktopPane.press({ key: 'dashboard' })
  await desktopPane.unmount()
  expect(toasts.at(-1)).toBe('Tableau de bord ouvert : /Users/alice/.conso-tokens/data/dashboard.html')

  // Browser opener fails: file path is still returned.
  openFail = true
  expect(await runSonar($, 'dashboard')).toContain('Tableau de bord généré')
  expect(await runSonar($, 'dashboard')).toContain('/Users/alice/.conso-tokens/data/dashboard.html')

  // Non-zero exit from node update: clear failure message.
  openFail = false
  exitCode = 1
  expect(await runSonar($, 'dashboard')).toBe('Impossible de générer le tableau de bord local.')

  // Node missing: specific Node 22+ message.
  nodeFail = true
  expect(await runSonar($, 'dashboard')).toContain('Node.js 22+')
})

test('/sonar dashboard on Windows: uses rundll32 opener (&-safe) and distinguishes timeout from missing Node', FR, async ($, on) => {
  const ran: string[][] = []
  let timeoutErr = true
  let silent = false
  const clock = mockEngine(on, {
    git: 'no-repo',
    pane: true,
    onProcess: async (argv) => {
      ran.push(argv)
      if (argv[0] === 'node' || argv[0].endsWith('node.exe')) {
        if (argv[1] === '--version') return { exitCode: 0, stdout: 'v24.1.0\r\n', stderr: '' }
        if (timeoutErr) {
          await clock.advance(120_000)
          throw new Error('process timed out')
        }
        return { exitCode: 0, stdout: silent ? '' : 'dashboard -> C:\\Users\\R&D\\data\\dashboard.html\n', stderr: '' }
      }
      if (argv[0].toLowerCase().endsWith('rundll32.exe')) {
        return { exitCode: 0, stdout: '', stderr: '' }
      }
      return undefined
    },
  })
  on('env.get', (_, e) => {
    if (e.name === 'CLAUDE_PLUGIN_ROOT') return { value: 'C:\\plugins\\sonar' }
    if (e.name === 'USERPROFILE') return { value: 'C:\\Users\\R&D' }
    if (e.name === 'SystemRoot') return { value: 'C:\\Windows' }
    return { value: undefined }
  })
  await startSession($)

  // Timeout error is reported as generation failure, never confused with missing Node.
  expect(await runSonar($, 'dashboard')).toBe('Impossible de générer le tableau de bord local.')
  expect(ran.filter(a => a.includes('update'))).toHaveLength(1)

  // Windows path with '&' opens via rundll32.exe (never cmd.exe /c start).
  timeoutErr = false
  expect(await runSonar($, 'dashboard')).toBe('Tableau de bord ouvert : C:\\Users\\R&D\\data\\dashboard.html')
  expect(ran.at(-1)).toEqual([
    'C:\\Windows\\System32\\rundll32.exe',
    'url.dll,FileProtocolHandler',
    'C:\\Users\\R&D\\data\\dashboard.html',
  ])

  // No path in the output: the usual one, with Windows separators.
  silent = true
  expect(await runSonar($, 'dashboard')).toBe('Tableau de bord ouvert : C:\\Users\\R&D\\.conso-tokens\\data\\dashboard.html')
})

test('/sonar dashboard: skips a Node.js that is too old, stuck or unreadable, and says so when none is left', FR, async ($, on) => {
  const NVM = '/Users/alice/.nvm/versions/node'
  const ran: string[][] = []
  const probeLimits = new Set<number | undefined>()
  // Reply of each executable to --version; undefined: missing.
  let versions: Record<string, string | undefined> = {}
  const clock = mockEngine(on, {
    git: 'no-repo',
    onProcess: async (argv, timeoutMs) => {
      ran.push(argv)
      if (argv[0] === 'open') return { exitCode: 0, stdout: '', stderr: '' }
      if (argv[1] !== '--version') return { exitCode: 0, stdout: 'dashboard -> /Users/alice/d.html\n', stderr: '' }
      probeLimits.add(timeoutMs)
      const version = versions[argv[0]!]
      if (version === undefined) throw new Error('ENOENT')
      if (version === 'stuck') {
        await clock.advance(5_000)
        throw new Error('process timed out')
      }
      return { exitCode: version === 'broken' ? 1 : 0, stdout: `${version}\n`, stderr: '' }
    },
  })
  on('env.get', (_, e) => {
    if (e.name === 'CLAUDE_PLUGIN_ROOT') return { value: '/plugins/sonar' }
    if (e.name === 'HOME') return { value: '/Users/alice' }
    return { value: undefined }
  })
  const known = ['/opt/homebrew/bin/node', '/usr/local/bin/node', `${NVM}/v24.1.0/bin/node`]
  on('fs.exists', (_, e) => ({ value: known.includes(enginePath(e.path)) }))
  on('fs.list', (_, e) => ({ value: enginePath(e.path) === NVM ? [{ name: 'v24.1.0', kind: 'dir' }] : [] }))
  await startSession($)
  const updates = () => ran.filter(a => a.includes('update')).map(a => a[0])

  // v18 in the PATH, one stuck, one that fails: the nvm one runs the update, once.
  versions = { node: 'v18.20.0', '/opt/homebrew/bin/node': 'stuck', '/usr/local/bin/node': 'broken', [`${NVM}/v24.1.0/bin/node`]: 'v24.1.0' }
  expect(await runSonar($, 'dashboard')).toBe('Tableau de bord ouvert : /Users/alice/d.html')
  expect(updates()).toEqual([`${NVM}/v24.1.0/bin/node`])
  expect([...probeLimits]).toEqual([5_000])

  // Only old or unreadable ones: nothing is started.
  ran.length = 0
  versions = { node: 'v21.7.3', '/opt/homebrew/bin/node': 'v18.0.0', '/usr/local/bin/node': 'hello', [`${NVM}/v24.1.0/bin/node`]: undefined }
  expect(await runSonar($, 'dashboard')).toContain('Node.js 22+')
  expect(updates()).toEqual([])
})

test('/sonar dashboard: nvm fallback (>=22), CLAUDE_CONFIG_DIR + --antigravity forwarding, and concurrent deduplication', { options: { ...FR.options, quotaLog: true } }, async ($, on) => {
  const ran: string[][] = []
  let markStarted!: () => void
  const updateStarted = new Promise<void>(r => { markStarted = r })
  let releaseUpdate!: () => void
  const updateGate = new Promise<void>(r => { releaseUpdate = r })
  mockEngine(on, {
    git: 'no-repo',
    pane: true,
    onProcess: async (argv) => {
      ran.push(argv)
      if (argv[0] === 'node') throw new Error('ENOENT')
      if (argv[0] === '/Users/alice/.nvm/versions/node/v24.1.0/bin/node') {
        if (argv[1] === '--version') return { exitCode: 0, stdout: 'v24.1.0\n', stderr: '' }
        markStarted()
        await updateGate
        return { exitCode: 0, stdout: 'dashboard -> /Users/alice/.conso-tokens/data/dashboard.html\n', stderr: '' }
      }
      if (argv[0] === 'open') return { exitCode: 0, stdout: '', stderr: '' }
      return undefined
    },
  })
  on('env.get', (_, e) => {
    if (e.name === 'CLAUDE_PLUGIN_ROOT') return { value: '/plugins/sonar' }
    if (e.name === 'HOME') return { value: '/Users/alice' }
    if (e.name === 'CLAUDE_CONFIG_DIR') return { value: '/Users/alice/.claude-alt' }
    return { value: undefined }
  })
  on('fs.exists', (_, e) => ({
    value: [
      '/Users/alice/.gemini/antigravity-ide',
      '/Users/alice/.nvm/versions/node/v24.1.0/bin/node',
      '/Users/alice/.nvm/versions/node/v22.9.0/bin/node',
    ].includes(enginePath(e.path)),
  }))
  on('fs.list', (_, e) => {
    if (enginePath(e.path) === '/Users/alice/.nvm/versions/node') {
      return {
        value: [
          { name: 'v20.11.0', kind: 'dir' },
          { name: 'v22.9.0', kind: 'dir' },
          { name: 'v24.1.0', kind: 'dir' },
        ],
      }
    }
    return { value: [] }
  })
  await startSession($)

  // Two simultaneous /sonar dashboard triggers share one in-flight Node run.
  const first = runSonar($, 'dashboard')
  await updateStarted
  const second = runSonar($, 'dashboard')
  releaseUpdate()
  const [r1, r2] = await Promise.all([first, second])
  expect(r1).toBe('Tableau de bord ouvert : /Users/alice/.conso-tokens/data/dashboard.html')
  expect(r2).toBe(r1)

  const nvmRuns = ran.filter(a => a[0] === '/Users/alice/.nvm/versions/node/v24.1.0/bin/node' && a[1] !== '--version')
  expect(nvmRuns).toHaveLength(1)
  expect(nvmRuns[0]).toEqual([
    '/Users/alice/.nvm/versions/node/v24.1.0/bin/node',
    '/plugins/sonar/dashboard/cli.mjs',
    'update',
    '--sonar',
    '--claude-dir',
    '/Users/alice/.claude-alt',
    '--antigravity',
  ])
})

test('/sonar dashboard: forwards custom quotaLogPath even when quotaLog is off, with zero log writes in session', { options: { ...FR.options, quotaLog: false, quotaLogPath: '/custom/quotas.jsonl' } }, async ($, on) => {
  const ran: string[][] = []
  mockEngine(on, {
    git: 'no-repo',
    onProcess: (argv) => {
      ran.push(argv)
      if (argv[0] === 'open') return { exitCode: 0, stdout: '', stderr: '' }
      if (argv[0] === 'node' && argv[1] === '--version') return { exitCode: 0, stdout: 'v22.11.0\n', stderr: '' }
      if (argv[0] === 'node') return { exitCode: 0, stdout: 'dashboard -> /Users/alice/d.html\n', stderr: '' }
      return undefined
    },
  })
  on('env.get', (_, e) => ({ value: ({ CLAUDE_PLUGIN_ROOT: '/plugins/sonar', HOME: '/Users/alice' } as Record<string, string>)[e.name] }))
  const { files: f } = mockDisk(on)
  await startSession($)
  await waitFor()

  expect(await runSonar($, 'dashboard')).toBe('Tableau de bord ouvert : /Users/alice/d.html')
  expect(Object.keys(f)).toEqual([])
  const update = ran.find(a => a.includes('update'))
  expect(update).toEqual([
    'node', '/plugins/sonar/dashboard/cli.mjs', 'update', '--sonar', '--quota-log', '/custom/quotas.jsonl',
  ])
})

test('dashboard refresh: runs even when never opened; a click includes the last answer, so nothing runs after it', FR, async ($, on) => {
  const runs: string[] = []
  let exitCode = 3
  let clickCode = 1
  let opened = 0
  const clock = mockEngine(on, {
    git: 'no-repo',
    onProcess: (argv) => {
      if (argv[0] === 'open' || argv[0] === 'xdg-open') { opened++; return { exitCode: 0, stdout: '', stderr: '' } }
      if (argv[0] !== 'node') return undefined
      if (argv[1] === '--version') runs.push('probe')
      else runs.push(argv.includes('--auto') ? 'auto' : 'click')
      if (argv[1] === '--version') return { exitCode: 0, stdout: 'v22.11.0\n', stderr: '' }
      return {
        exitCode: argv.includes('--auto') ? exitCode : clickCode,
        stdout: 'dashboard -> /Users/alice/.conso-tokens/data/dashboard.html\n',
        stderr: '',
      }
    },
  })
  on('env.get', (_, e) => ({ value: ({ CLAUDE_PLUGIN_ROOT: '/plugins/sonar', HOME: '/Users/alice' } as Record<string, string>)[e.name] }))
  on('fs.exists', () => ({ value: false }))
  await startSession($)
  const answer = async () => {
    await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)
    await clock.advance(1_000)
  }

  const since = () => runs.splice(0).filter(r => r !== 'probe')
  // Never opened: the first answer still refreshes the data in the background, and the browser stays closed.
  await answer()
  expect(since()).toEqual(['auto'])
  expect(opened).toBe(0)

  // Asked again later (code 3), then a click fails: the pending refresh still runs, 3 minutes after the click.
  await runSonar($, 'dashboard')
  expect(since()).toEqual(['click'])
  exitCode = 0
  await clock.advance(120_000)
  expect(since()).toEqual([])
  await clock.advance(120_000)
  expect(since()).toEqual(['auto'])

  // Same with a click that works: the pending refresh is dropped.
  await clock.advance(180_000)
  exitCode = 3
  await answer()
  expect(since()).toEqual(['auto'])
  clickCode = 0
  await runSonar($, 'dashboard')
  await clock.advance(600_000)
  expect(since()).toEqual(['click'])

  // An answer right after a click waits for the 3 minutes too.
  exitCode = 0
  await runSonar($, 'dashboard')
  await answer()
  expect(since()).toEqual(['click'])
  await clock.advance(240_000)
  expect(since()).toEqual(['auto'])
})

test('dashboard refresh: after an answer, at most every 3 minutes, and caught up by the timer; browser never opened', FR, async ($, on) => {
  const updates: string[][] = []
  let probes = 0
  let opened = 0
  let exitCode = 0
  const clock = mockEngine(on, {
    git: 'no-repo',
    onProcess: (argv) => {
      if (argv[0] === 'open' || argv[0] === 'xdg-open') opened++
      if (argv[0] !== 'node') return undefined
      if (argv[1] === '--version') {
        probes++
        return { exitCode: 0, stdout: 'v22.11.0\n', stderr: '' }
      }
      updates.push(argv)
      return { exitCode, stdout: 'dashboard -> /Users/alice/.conso-tokens/data/dashboard.html\n', stderr: '' }
    },
  })
  on('env.get', (_, e) => ({ value: ({ CLAUDE_PLUGIN_ROOT: '/plugins/sonar', HOME: '/Users/alice' } as Record<string, string>)[e.name] }))
  await startSession($)
  const answer = async (agentId?: string) => {
    await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false, agentId } as never)
    await clock.advance(1_000)
  }

  // Without an answer the timer starts nothing; a sub-agent's end does not count.
  await clock.advance(60_000)
  await answer('sub')
  expect(updates).toEqual([])

  await answer()
  expect(updates).toEqual([[
    'node', '/plugins/sonar/dashboard/cli.mjs', 'update', '--sonar', '--auto',
    '--auto-gap', '180000', '--auto-delay', '10000',
    '--quota-log', '/Users/alice/.claude/sonar/quota-log.jsonl',
  ]])

  // Two answers during the wait: one refresh, from the timer, once the 3 minutes are over.
  await answer()
  await answer()
  await clock.advance(60_000)
  expect(updates).toHaveLength(1)
  await clock.advance(180_000)
  expect(updates).toHaveLength(2)
  await clock.advance(600_000)
  expect(updates).toHaveLength(2)

  // Code 3 (the other app has just refreshed): asked again a minute later, until it is accepted.
  exitCode = 3
  await answer()
  await answer()
  expect(updates).toHaveLength(3)
  await clock.advance(119_000)
  expect(updates).toHaveLength(4)
  exitCode = 0
  await clock.advance(120_000)
  expect(updates).toHaveLength(5)
  await clock.advance(600_000)
  expect(updates).toHaveLength(5)

  // Any other failure is not retried before the next answer.
  exitCode = 1
  await answer()
  await clock.advance(600_000)
  expect(updates).toHaveLength(6)

  expect(probes).toBe(1)
  expect(opened).toBe(0)
})

test('dashboard refresh: --auto forwards a custom quotaLogPath like a manual open does', { options: { ...FR.options, quotaLog: true, quotaLogPath: '/custom/quotas.jsonl' } }, async ($, on) => {
  const updates: string[][] = []
  const clock = mockEngine(on, {
    git: 'no-repo',
    onProcess: (argv) => {
      if (argv[0] !== 'node') return undefined
      if (argv[1] === '--version') return { exitCode: 0, stdout: 'v22.11.0\n', stderr: '' }
      updates.push(argv)
      return { exitCode: 0, stdout: 'dashboard -> /Users/alice/.conso-tokens/data/dashboard.html\n', stderr: '' }
    },
  })
  on('env.get', (_, e) => ({ value: ({ CLAUDE_PLUGIN_ROOT: '/plugins/sonar', HOME: '/Users/alice' } as Record<string, string>)[e.name] }))
  await startSession($)
  await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)
  await clock.advance(1_000)
  expect(updates).toEqual([[
    'node', '/plugins/sonar/dashboard/cli.mjs', 'update', '--sonar', '--auto',
    '--auto-gap', '180000', '--auto-delay', '10000', '--quota-log', '/custom/quotas.jsonl',
  ]])
})

test('dashboard refresh: --auto forwards the default path when quotaLogPath is cleared', { options: { ...FR.options, quotaLog: true, quotaLogPath: '' } }, async ($, on) => {
  const updates: string[][] = []
  const clock = mockEngine(on, {
    git: 'no-repo',
    onProcess: (argv) => {
      if (argv[0] !== 'node') return undefined
      if (argv[1] === '--version') return { exitCode: 0, stdout: 'v22.11.0\n', stderr: '' }
      updates.push(argv)
      return { exitCode: 0, stdout: 'dashboard -> /Users/alice/.conso-tokens/data/dashboard.html\n', stderr: '' }
    },
  })
  on('env.get', (_, e) => ({ value: ({ CLAUDE_PLUGIN_ROOT: '/plugins/sonar', HOME: '/Users/alice' } as Record<string, string>)[e.name] }))
  await startSession($)
  await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)
  await clock.advance(1_000)
  expect(updates).toEqual([[
    'node', '/plugins/sonar/dashboard/cli.mjs', 'update', '--sonar', '--auto',
    '--auto-gap', '180000', '--auto-delay', '10000',
    '--quota-log', '/Users/alice/.claude/sonar/quota-log.jsonl',
  ]])
})

test('dashboard refresh: --auto resolves ~/ quotaLogPath even when quotaLog is off', { options: { ...FR.options, quotaLog: false, quotaLogPath: '~/custom/quotas.jsonl' } }, async ($, on) => {
  const updates: string[][] = []
  const clock = mockEngine(on, {
    git: 'no-repo',
    onProcess: (argv) => {
      if (argv[0] !== 'node') return undefined
      if (argv[1] === '--version') return { exitCode: 0, stdout: 'v22.11.0\n', stderr: '' }
      updates.push(argv)
      return { exitCode: 0, stdout: 'dashboard -> /Users/alice/.conso-tokens/data/dashboard.html\n', stderr: '' }
    },
  })
  on('env.get', (_, e) => ({ value: ({ CLAUDE_PLUGIN_ROOT: '/plugins/sonar', HOME: '/Users/alice' } as Record<string, string>)[e.name] }))
  await startSession($)
  await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)
  await clock.advance(1_000)
  expect(updates).toEqual([[
    'node', '/plugins/sonar/dashboard/cli.mjs', 'update', '--sonar', '--auto',
    '--auto-gap', '180000', '--auto-delay', '10000',
    '--quota-log', '/Users/alice/custom/quotas.jsonl',
  ]])
})

test('dashboard refresh: dashboardAuto off starts no background run', { options: { ...FR.options, dashboardAuto: false } }, async ($, on) => {
  const updates: string[][] = []
  const clock = mockEngine(on, {
    git: 'no-repo',
    onProcess: (argv) => {
      if (argv[0] !== 'node') return undefined
      if (argv[1] === '--version') return { exitCode: 0, stdout: 'v22.11.0\n', stderr: '' }
      updates.push(argv)
      return { exitCode: 0, stdout: 'dashboard -> /Users/alice/.conso-tokens/data/dashboard.html\n', stderr: '' }
    },
  })
  on('env.get', (_, e) => ({ value: ({ CLAUDE_PLUGIN_ROOT: '/plugins/sonar', HOME: '/Users/alice' } as Record<string, string>)[e.name] }))
  await startSession($)
  await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)
  await clock.advance(600_000)
  expect(updates).toEqual([])
})

test('dashboard refresh: dashboardEveryMin sets the gap passed to cli.mjs and the client throttle', { options: { ...FR.options, dashboardEveryMin: 10 } }, async ($, on) => {
  const updates: string[][] = []
  const clock = mockEngine(on, {
    git: 'no-repo',
    onProcess: (argv) => {
      if (argv[0] !== 'node') return undefined
      if (argv[1] === '--version') return { exitCode: 0, stdout: 'v22.11.0\n', stderr: '' }
      updates.push(argv)
      return { exitCode: 0, stdout: 'dashboard -> /Users/alice/.conso-tokens/data/dashboard.html\n', stderr: '' }
    },
  })
  on('env.get', (_, e) => ({ value: ({ CLAUDE_PLUGIN_ROOT: '/plugins/sonar', HOME: '/Users/alice' } as Record<string, string>)[e.name] }))
  await startSession($)
  const answer = async () => {
    await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)
    await clock.advance(1_000)
  }
  await answer()
  expect(updates).toEqual([[
    'node', '/plugins/sonar/dashboard/cli.mjs', 'update', '--sonar', '--auto',
    '--auto-gap', '600000', '--auto-delay', '10000',
    '--quota-log', '/Users/alice/.claude/sonar/quota-log.jsonl',
  ]])
  // 5 minutes later: past the old 3-minute gap, within the new 10-minute one, so no new run.
  await answer()
  await clock.advance(300_000)
  expect(updates).toHaveLength(1)
  // Past the 10-minute gap, the timer catches the pending answer up.
  await clock.advance(360_000)
  expect(updates).toHaveLength(2)
})

test('dashboard refresh: --auto forwards CLAUDE_CONFIG_DIR and handles code 3 racing with a click (success vs failure)', FR, async ($, on) => {
  const updates: string[][] = []
  let onAutoStart: (() => void) | null = null
  let onClickStart: (() => void) | null = null
  let releaseAuto: (() => void) | null = null
  let releaseClick: (() => void) | null = null
  let autoCode = 3
  let clickCode = 0
  const clock = mockEngine(on, {
    git: 'no-repo',
    onProcess: async (argv) => {
      if (argv[0] === 'open' || argv[0] === 'xdg-open') return { exitCode: 0, stdout: '', stderr: '' }
      if (argv[0] !== 'node') return undefined
      if (argv[1] === '--version') return { exitCode: 0, stdout: 'v22.11.0\n', stderr: '' }
      updates.push(argv)
      if (argv.includes('--auto')) {
        if (onAutoStart) {
          const started = onAutoStart
          onAutoStart = null
          const wait = new Promise<void>(r => { releaseAuto = r })
          started()
          await wait
        }
        return { exitCode: autoCode, stdout: '', stderr: '' }
      }
      if (onClickStart) {
        const started = onClickStart
        onClickStart = null
        const wait = new Promise<void>(r => { releaseClick = r })
        started()
        await wait
      }
      return { exitCode: clickCode, stdout: 'dashboard -> /Users/alice/d.html\n', stderr: '' }
    },
  })
  on('env.get', (_, e) => ({
    value: ({
      CLAUDE_PLUGIN_ROOT: '/plugins/sonar',
      HOME: '/Users/alice',
      CLAUDE_CONFIG_DIR: '/Users/alice/.claude-alt/',
    } as Record<string, string>)[e.name],
  }))
  on('fs.exists', () => ({ value: true }))
  await startSession($)

  // 1) --auto returns code 3 while a concurrent click succeeds: no extra --auto runs afterwards.
  let autoStarted = new Promise<void>(r => { onAutoStart = r })
  let clickStarted = new Promise<void>(r => { onClickStart = r })
  const firstAnswer = $.turn.complete({ turnId: 't1', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)
  await autoStarted
  const clickOk = runSonar($, 'dashboard')
  await clickStarted
  releaseAuto!()
  await waitFor()
  releaseClick!()
  await Promise.all([firstAnswer, clickOk])
  expect(updates[0]).toEqual([
    'node', '/plugins/sonar/dashboard/cli.mjs', 'update', '--sonar', '--auto',
    '--auto-gap', '180000', '--auto-delay', '10000',
    '--claude-dir', '/Users/alice/.claude-alt',
    '--quota-log', '/Users/alice/.claude/sonar/quota-log.jsonl',
  ])
  expect(updates).toHaveLength(2)
  await clock.advance(600_000)
  expect(updates).toHaveLength(2)

  // 2) --auto returns code 3 while a concurrent click fails: retry runs after AUTO_RETRY_MS.
  autoStarted = new Promise<void>(r => { onAutoStart = r })
  clickStarted = new Promise<void>(r => { onClickStart = r })
  clickCode = 1
  const secondAnswer = $.turn.complete({ turnId: 't2', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)
  await autoStarted
  const clickFail = runSonar($, 'dashboard')
  await clickStarted
  releaseAuto!()
  await waitFor()
  releaseClick!()
  await Promise.all([secondAnswer, clickFail])
  expect(updates).toHaveLength(4)
  autoCode = 0
  await clock.advance(120_000)
  expect(updates).toHaveLength(5)
})

// Issue #104: early window reset (% drops back to ~0 while resetsAt stays the same).
test('early reset: banner SVG turns orange after reset, persists across sessions, and keeps 20 %/j', FR, async ($, on) => {
  const clock = mockEngine(on, { git: 'no-repo', ownStore: true })
  const store = visibleStore(on)
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })
  const D = 24 * H
  const end7 = iso(T0 + 4 * D)
  const week = (pct: number) => ({ ...USAGE, rateLimits: [{ kind: 'seven_day', percentUsed: pct, resetsAt: end7 }] })

  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await runSonar($, 'bandeau')
  // Baseline without early reset: 60% with 2 d left of 7 d (71.4% elapsed) is green (#3fa66b).
  await $.session.measure({ ...USAGE, rateLimits: [{ kind: 'seven_day', percentUsed: 60, resetsAt: iso(T0 + 2 * D) }] })
  const bannerColor = async (pattern = /^60 %$/) => {
    const ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
    const svg = ((await ui.findAll({ type: 'Svg' } as never))[0] as { props?: { source?: string } })?.props?.source ?? ''
    const text = (await ui.find({ type: 'Text', text: pattern }))?.props
    await ui.unmount()
    return { textColor: text?.color, dimColor: text?.dimColor, bars: rects(svg).slice(1) }
  }
  expect((await bannerColor()).textColor).toBe('#3fa66b')

  await $.session.measure(week(90))
  await waitFor()
  // Early reset on the same window, then 2 days later 60% used with 2 days left of 4 (50% elapsed -> +10 pts -> orange).
  await clock.advance(60_000)
  const resetAt = T0 + 60_000
  await $.session.measure(week(0))
  await waitFor()
  await clock.advance(2 * D - 60_000)
  await $.session.measure(week(60))
  await waitFor()

  const first = await bannerColor()
  expect(first.textColor).toBe('#e0913a')
  expect(first.bars[0]?.fill).toBe('#e0913a')
  expect(await runSonar($, '')).toContain('20 %/j')
  expect((store.releve as { earlyResets?: { seven_day?: { since?: number } } })?.earlyResets?.seven_day?.since).toBe(resetAt)

  // Persists across a new session: cold session before any measure already draws dimmed orange (`≥ 60 %`).
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  const cold = await bannerColor(/^≥ 60 %$/)
  expect(cold.textColor).toBe('#e0913a')
  expect(cold.dimColor).toBe(true)
  // And after the first live measurement in the new session, still orange.
  await $.session.measure(week(60))
  await waitFor()
  const next = await bannerColor()
  expect(next.textColor).toBe('#e0913a')
  expect(next.bars[0]?.fill).toBe('#e0913a')
})

test('early reset: session.start with stale 90% from session.usage() yields to 2% post-reset in store', FR, async ($, on) => {
  const D = 24 * H
  const end7 = iso(T0 + 2 * D).replace('.000Z', 'Z')
  const resetAt = T0 - 2 * D
  mockEngine(on, {
    git: 'no-repo',
    rateLimits: [{ kind: 'seven_day', percentUsed: 90, resetsAt: end7 }],
    store: {
      releve: {
        ts: iso(resetAt),
        compte: 'compte-a',
        seven_day: { pct: 2, resets_at: end7 },
        earlyResets: { seven_day: { resets_at: end7, since: resetAt } },
      },
    },
  })
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })

  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  const r = await runSonar($, '')
  expect(r).toContain('Semaine 2 %')
  expect(r).not.toContain('90 %')
})

test('early reset: terminal session without account detects reset in memory without overwriting account store', FR, async ($, on) => {
  const end5 = iso(T0 + 4 * H)
  const stored = { ts: iso(T0 - H), compte: 'compte-a', five_hour: { pct: 50, resets_at: end5.replace('.000Z', 'Z') } }
  const clock = mockEngine(on, { git: 'no-repo', ownStore: true })
  const store = visibleStore(on, { releve: stored })
  const five = (pct: number) => ({ ...USAGE, rateLimits: [{ kind: 'five_hour', percentUsed: pct, resetsAt: end5 }] })

  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'terminal', isInteractive: true })
  await runSonar($, 'bandeau')
  await $.session.measure(five(85))
  await clock.advance(60_000)
  await $.session.measure(five(2))
  await clock.advance(H - 60_000)
  await $.session.measure(five(35))
  await waitFor()

  // Account A's kept reading in the store was never overwritten.
  expect(store.releve).toEqual(stored)
  // Yet this terminal session detected its own early reset (35% vs 25% elapsed -> +10 pts -> orange, vs 40% green nominally).
  let ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^35 %$/ }))?.props.color).toBe('#e0913a')
  await ui.unmount()

  // After /clear (session.end without session.start), `sessionReading` still carries the early reset in memory.
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  await $.session.measure(five(35))
  await waitFor()
  expect(store.releve).toEqual(stored)
  ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^35 %$/ }))?.props.color).toBe('#e0913a')
  await ui.unmount()
})

test('early reset: future-dated store reading (clock set back) is repaired on the next measure', FR, async ($, on) => {
  const end5 = iso(T0 + 4 * H)
  const end5z = end5.replace('.000Z', 'Z')
  mockEngine(on, { git: 'no-repo', ownStore: true })
  const store = visibleStore(on, {
    releve: { ts: iso(T0 + 5 * H), compte: 'compte-a', five_hour: { pct: 90, resets_at: end5z } },
  })
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })

  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await $.session.measure({ ...USAGE, rateLimits: [{ kind: 'five_hour', percentUsed: 25, resetsAt: end5 }] })
  await waitFor()

  expect((store.releve as { ts?: string; compte?: string; five_hour?: { pct?: number } })).toMatchObject({
    ts: iso(T0),
    compte: 'compte-a',
    five_hour: { pct: 25, resets_at: end5z },
  })
})

test('early reset: two sessions seeing the same reset keep the earlier T1 in store and recalibrate session B', FR, async ($, on) => {
  const end7 = iso(T0 + 4 * H)
  const end7z = end7.replace('.000Z', 'Z')
  const clock = mockEngine(on, { git: 'no-repo', ownStore: true })
  const store = visibleStore(on)
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })
  const week = (pct: number) => ({ ...USAGE, rateLimits: [{ kind: 'seven_day', percentUsed: pct, resetsAt: end7 }] })

  // Session B sees 90% at T0.
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await runSonar($, 'bandeau')
  await $.session.measure(week(90))
  await waitFor()

  // Meanwhile Session A sees the early reset (0%) at T1 = T0 + 10 min and writes it to store.releve.
  const T1 = T0 + 10 * 60_000
  store.releve = {
    ts: iso(T1),
    compte: 'compte-a',
    seven_day: { pct: 0, resets_at: end7z },
    earlyResets: { seven_day: { resets_at: end7z, since: T1 } },
  }

  // At T2 = T0 + 2 h, Session B sees 2%: store and Session B's own bar must keep T1 (110/230 = 47.8% elapsed), not T2 (0%).
  await clock.advance(2 * H)
  await $.session.measure(week(2))
  await waitFor()

  expect((store.releve as { earlyResets?: { seven_day?: { since?: number } } }).earlyResets?.seven_day?.since).toBe(T1)
  const ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  const svg = ((await ui.findAll({ type: 'Svg' } as never))[0] as { props?: { source?: string } })?.props?.source ?? ''
  await ui.unmount()
  expect(rects(svg).slice(1)).toEqual([{ w: 47.8, fill: '#3fa66b' }, { w: 2, fill: '#5b8def' }])
})

test('early reset: delayed keepReading does not overwrite a newer concurrent store write (now < beforeTs <= curNow)', FR, async ($, on) => {
  const end5 = iso(T0 + 4 * H)
  const end5z = end5.replace('.000Z', 'Z')
  const clock = mockEngine(on, { git: 'no-repo', ownStore: true })
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })
  const store: Record<string, unknown> = {
    releve: { ts: iso(T0 - H), compte: 'compte-a', five_hour: { pct: 20, resets_at: end5z } },
  }
  let releaseGet: (() => void) | undefined
  on('store.get' as never, (async (_: unknown, e: { key: string }) => {
    if (e.key === 'releve' && !releaseGet) {
      await new Promise<void>(r => { releaseGet = r })
    }
    return { value: store[e.key] }
  }) as never)
  on('store.set' as never, ((_: unknown, e: { key: string; value: unknown }) => {
    store[e.key] = e.value
    return { value: undefined }
  }) as never)
  on('store.delete' as never, ((_: unknown, e: { key: string }) => {
    delete store[e.key]
    return { value: undefined }
  }) as never)

  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await $.session.measure({ ...USAGE, rateLimits: [{ kind: 'five_hour', percentUsed: 25, resetsAt: end5 }] })
  await waitFor()
  expect(releaseGet).toBeDefined()

  // While m1's store.get is paused, clock advances 5 min and another session writes 40% at T0 + 3 min.
  const concurrent = { ts: iso(T0 + 3 * 60_000), compte: 'compte-a', five_hour: { pct: 40, resets_at: end5z } }
  store.releve = concurrent
  await clock.advance(5 * 60_000)
  releaseGet!()
  await waitFor()

  // Delayed m1 (now = T0 < beforeTs = T0 + 3 min <= curNow = T0 + 5 min) must NOT overwrite concurrent.
  expect(store.releve).toEqual(concurrent)
})

test('early reset: pendingKeep serializes concurrent store reads so m2 is never clobbered by m1', FR, async ($, on) => {
  const end5 = iso(T0 + 4 * H)
  const end5z = end5.replace('.000Z', 'Z')
  const clock = mockEngine(on, { git: 'no-repo', ownStore: true })
  mock.env(on, { CLAUDE_CODE_ACCOUNT_UUID: 'compte-a' })
  const store: Record<string, unknown> = {
    releve: { ts: iso(T0 - H), compte: 'compte-a', five_hour: { pct: 85, resets_at: end5z }, earlyResets: { five_hour: { resets_at: end5z, high: true } } },
  }
  let releaseFirstGet: (() => void) | undefined
  let releveGets = 0
  on('store.get' as never, (async (_: unknown, e: { key: string }) => {
    if (e.key === 'releve' && ++releveGets === 1) {
      await new Promise<void>(r => { releaseFirstGet = r })
    }
    return { value: store[e.key] }
  }) as never)
  on('store.set' as never, ((_: unknown, e: { key: string; value: unknown }) => {
    store[e.key] = e.value
    return { value: undefined }
  }) as never)
  on('store.delete' as never, ((_: unknown, e: { key: string }) => {
    delete store[e.key]
    return { value: undefined }
  }) as never)

  const five = (pct: number) => ({ ...USAGE, rateLimits: [{ kind: 'five_hour', percentUsed: pct, resetsAt: end5 }] })
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await runSonar($, 'bandeau')

  // m1 (2%) triggers first store.get which pauses; while paused, m2 (35% one hour later) arrives.
  await $.session.measure(five(2))
  await waitFor()
  expect(releaseFirstGet).toBeDefined()
  await clock.advance(H)
  await $.session.measure(five(35))
  // Release m1's delayed store.get: pendingKeep writes m1 then runs m2 without clobbering usage or losing `since`.
  releaseFirstGet!()
  await waitFor()

  expect((store.releve as { five_hour?: { pct?: number }; earlyResets?: { five_hour?: { since?: number } } }).five_hour?.pct).toBe(35)
  expect((store.releve as { earlyResets?: { five_hour?: { since?: number } } }).earlyResets?.five_hour?.since).toBe(T0)
  const ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^35 %$/ }))?.props.color).toBe('#e0913a')
  await ui.unmount()
})

test('early reset: small drop ignored and account switch never leaks previous account state', FR, async ($, on) => {
  const end5 = iso(T0 + 4 * H)
  const clock = mockEngine(on, { git: 'no-repo', ownStore: true })
  const store = visibleStore(on)
  let currentAccount = 'compte-a'
  on('env.get', (_, e) => ({ value: e.name === 'CLAUDE_CODE_ACCOUNT_UUID' ? currentAccount : undefined }))
  const five = (pct: number) => ({ ...USAGE, rateLimits: [{ kind: 'five_hour', percentUsed: pct, resetsAt: end5 }] })

  // Small drop (50% -> 45% -> 35% at 3 h left of 5 h = 40% elapsed): stays green (#3fa66b).
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await runSonar($, 'bandeau')
  await $.session.measure(five(50))
  await clock.advance(60_000)
  await $.session.measure(five(45))
  await clock.advance(H - 60_000)
  await $.session.measure(five(35))
  await waitFor()
  let ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^35 %$/ }))?.props.color).toBe('#3fa66b')
  await ui.unmount()

  // Account A records 85%, then switch to account B at 2% -> 35%: no false early reset for B (stays green).
  await $.session.measure(five(85))
  await waitFor()
  currentAccount = 'compte-b'
  await $.session.start({ cwd: 'C:/Code/projet-a', surface: 'desktop', isInteractive: true })
  await $.session.measure(five(2))
  await waitFor()
  await $.session.measure(five(35))
  await waitFor()
  expect((store.releve as { compte?: string; earlyResets?: { five_hour?: { since?: number } } }).compte).toBe('compte-b')
  expect((store.releve as { earlyResets?: { five_hour?: { since?: number } } }).earlyResets?.five_hour?.since).toBeUndefined()
  ui = await $.ui.mount({ ...BANNER, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^35 %$/ }))?.props.color).toBe('#3fa66b')
  await ui.unmount()
})
