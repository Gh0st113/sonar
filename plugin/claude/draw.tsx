/// <reference path="./mjs.d.ts" />
// What the "sonar" plugin draws: what is displayed (footer, gauges), text lines, SVG gauges, the banner and the
// pane's sections. Pure logic (tested): ../core/. Settings, texts and account: state.ts.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { SonarRepo, SonarResponse, SonarUsage } from './types'
import { TTL } from '../core/cache.mjs'
import { PALETTE, bars, gaugeColor } from '../core/gauge.mjs'
import { LOG_WINDOWS } from '../core/quota-log.mjs'
import { freshQuotas, keptQuotas } from '../core/quotas.mjs'
import { FOOTER_KEYS, SEP, footerItems, gauges } from '../core/view.mjs'
import { KEPT_KEY, account, cfg, orUndefined, txt } from './state.ts'

/**
 * The loader scan does not follow imports: each file that reads or writes an atom declares it with the same
 * plugin and key as register.tsx (state is shared by plugin + key).
 */
const usage = atom({ plugin: 'sonar', key: 'usage' } as const, null as SonarUsage | null)
const cache = atom({ plugin: 'sonar', key: 'cache' } as const, null as SonarResponse | null)
const repoState = atom({ plugin: 'sonar', key: 'repo' } as const, null as SonarRepo | null)
const model = atom({ plugin: 'sonar', key: 'model' } as const, null as string | null)
const ttl = atom({ plugin: 'sonar', key: 'ttl' } as const, null as '5m' | '1h' | null)
/** Banner chosen by /sonar (null: the plugin option decides). */
const bannerChoice = atom({ plugin: 'sonar', key: 'banner' } as const, null as boolean | null)
const hidden = atom({ plugin: 'sonar', key: 'hidden' } as const, false)

/**
 * What view.mjs returns for the footer (footerItems) and the detail (gauges).
 * @remarks
 * `kept`: quota taken from the last kept reading (cold session), drawn pale.
 */
type Item = { key: string; label: string; value: string; detail?: string; level: 'ok' | 'warn' | 'alert'; part?: number; elapsed?: number; kept?: boolean }
type Ui = ReturnType<EngineInterface['ui']['resolve']>

/**
 * Colors: three tables, from the most concrete to the most abstract.
 * @remarks
 * - `PALETTE` (gauge.mjs): the gauge hexes (desktop, VS Code), one color per gauge for the bar and the value;
 * - `GAUGE_THEME`: on the terminal, with no guaranteed hex, the theme key closest to each shade (`claude`, a rusty
 *   orange, for the blood orange);
 * - `LEVEL_THEME`: outside colored gauges (footer, branch, cold cache), the theme key of an out-of-norm level.
 */
const GAUGE_THEME: Record<string, string> = {
  [PALETTE.time]: 'suggestion', [PALETTE.spare]: 'success', [PALETTE.ahead]: 'warning', [PALETTE.alert]: 'error', [PALETTE.cache]: 'claude',
}
const LEVEL_THEME = { warn: 'warning', alert: 'error' } as const
/** Svg is drawn as an image: no theme colors, a grey readable on light and dark backgrounds. */
const GREY = '#888'
/** A pane section block, where the surface has a Button (desktop): a round border delineates the section, like the
 * Antigravity cards. No background fill: the app's own background shows through, on light and dark themes alike.
 * The terminal and VS Code keep the plain stack. */
export const BLOCK = { borderStyle: 'round', borderColor: GREY, paddingX: 2, paddingY: 1 } as const
/** Drawing of a gauge (gaugeSvg): wide and without viewBox, its rectangles in %. */
const GAUGE = { width: 2000, height: 8 }

// ——— What is displayed ———

/**
 * The /sonar choice (kept in the store) wins over the plugin option.
 * @param $ engine interface
 * @returns whether the banner is shown
 */
export async function isBannerOn($: EngineInterface): Promise<boolean> {
  return (await read($, bannerChoice)) ?? cfg.banner
}

/**
 * What sonar knows right now (`d`), for view.mjs.
 * @remarks
 * `currentFooter` takes the minimum from it (the footer; without the cache when the banner shows it),
 * `currentGauges` the full detail. Each drawing asks only for what it shows.
 * @param $ engine interface
 * @returns the data `d` and the current time `now`
 */
async function currentData($: EngineInterface) {
  const m = await read($, usage)
  const lifetime = await read($, ttl)
  const now = await $.clock.now()
  // Nothing from the engine (cold session): the last kept reading, rechecked at each drawing (a window starts over).
  // Live value: replaced window by window by a more recent reading from another session (issue #35).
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
/**
 * Footer items of the current data: without the cache when the banner shows it, without the repo when asked.
 * @param $ engine interface
 * @param withoutRepo exclude the repo item
 * @returns the footer items
 */
export async function currentFooter($: EngineInterface, withoutRepo: boolean): Promise<Item[]> {
  const { d, now } = await currentData($)
  return footerItems(d, now, cfg, { withoutCache: await isBannerOn($), withoutRepo })
}
/**
 * Detail gauge items of the current data.
 * @param $ engine interface
 * @returns the gauge items
 */
export async function currentGauges($: EngineInterface): Promise<Item[]> {
  const { d, now } = await currentData($)
  return gauges(d, now, cfg)
}

// ——— Drawings: text line, gauge, banner ———

/**
 * One line: pale small label, crisp value with aligned digits (colored only when out of norm), pale detail.
 * @remarks
 * A single parent Text: side-by-side Texts in a Box shared the width and, in a narrow window, each wrapped within
 * its column. No dimColor on the parent: children would inherit it. `sep`: on the desktop, text is drawn as HTML
 * and consecutive spaces collapse into one: separate with an em space, which does not collapse. Value of a gauge:
 * the color of its bar (`gaugeColor`), as hex where the gauge is drawn, otherwise (terminal) the closest theme key;
 * the other elements (footer, branch, cold cache) keep the theme colors.
 * @param u resolved UI kit
 * @param els items to draw, in order
 * @param sep separator between two items
 * @param hex gauge value colors as hex, instead of the closest theme key
 * @returns the line element
 */
export function phrase(u: Ui, els: Item[], sep = SEP, hex = false) {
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

/**
 * Gauge: the track, and over it the bars of gauge.mjs (lengths and colors); a kept reading is half-tinted.
 * @remarks
 * Width: the drawing is wide (`width` px) and without viewBox, its rectangles in %; without `width`, the app bounds
 * it to its column's place, and the % are computed on the drawn width (round corners not distorted).
 * @param el gauge item
 * @returns the gauge as an SVG string
 */
function gaugeSvg(el: Item) {
  const { width: W, height: H } = GAUGE
  const rect = (w: number, fill: string, extra = '') => `<rect y="1" width="${w}%" height="${H - 2}" rx="3" fill="${fill}"${extra}/>`
  const drawing = rect(100, GREY, ' fill-opacity="0.25"') + bars(el).map(([w, col]: [number, string]) => rect(w, col)).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${el.kept ? `<g opacity="0.5">${drawing}</g>` : drawing}</svg>`
}

/**
 * Svg where the surface draws it: never on the terminal (the kit leaves the key there, the app draws nothing).
 * @param u resolved UI kit
 * @param surface surface name
 * @returns the Svg component, undefined where the surface does not draw it
 */
export const svgOf = (u: Ui, surface: string) => (surface !== 'terminal' && 'Svg' in u ? u.Svg : undefined)

/** Banner column layout, used by block when column is 'banner': a bit less than a third of the row, growing to fill it. */
const COLUMN = { width: '30%', flexGrow: 1, minWidth: 24, justifyContent: 'space-between' } as const
/** Pane grid column ('grid'): two gauges per row where the banner has three, the bar at the bottom of the column. */
const GRID_COLUMN = { width: '45%', flexGrow: 1, minWidth: 24, justifyContent: 'space-between' } as const
/**
 * An element of the banner or the panel: its line, and below it its gauge where Svg exists (not on the terminal).
 * @remarks
 * `column`: 'banner' starts each element at a bit less than a third of the row, 'grid' at two per row (the pane's
 * gauge grid); both grow to fill the row and wrap under `minWidth`. The bar sits at the bottom of its column: a
 * two-line text does not shift it (the columns of a row have the same height, `stretch`). Without `column` (the
 * panel's plain lines), the gauge takes its width.
 * @param u resolved UI kit
 * @param el item to draw
 * @param Svg Svg component where the surface draws gauges, undefined otherwise
 * @param column column layout: 'banner' (COLUMN), 'grid' (GRID_COLUMN), none for a full-width element
 * @returns the block element
 */
export function block(u: Ui, el: Item, Svg: ReturnType<typeof svgOf>, column?: 'banner' | 'grid') {
  const { Box } = u
  return (
    <Box key={el.key} flexDirection="column" {...(column === 'banner' ? COLUMN : column === 'grid' ? GRID_COLUMN : {})}>
      {phrase(u, [el], SEP, Boolean(Svg))}
      {Svg && el.part !== undefined ? <Svg source={gaugeSvg(el)} alt={`${el.label} ${el.value}`} height={GAUGE.height} /> : null}
    </Box>
  )
}

/**
 * A section title of the pane: the Antigravity card titles, dim and small; uppercased here, the kit having no
 * text-transform.
 * @param u resolved UI kit
 * @param text the title in its language
 * @returns the title element
 */
export function sectionTitle(u: Ui, text: string) {
  const { Text } = u
  return <Text dimColor size="caption" weight="medium">{text.toUpperCase()}</Text>
}

/**
 * A pane section header: the title on the left, the collapse toggle on the right, where the surface has a Button
 * (not on the terminal nor VS Code, which keep both sections open).
 * @param u resolved UI kit
 * @param title the section title in its language
 * @param open whether the body is shown: the chevron points down when open, to the right when closed
 * @param Button the Button component, undefined where the surface has none
 * @param toggleKey the Button's key, pressed in tests
 * @param onToggle toggles the section body
 * @returns the header row element
 */
export function sectionHeader(u: Ui, title: string, open: boolean, Button: Ui['Button'] | undefined, toggleKey: string, onToggle: () => Promise<void>) {
  const { Box } = u
  return (
    <Box flexDirection="row" justifyContent="space-between" alignItems="center" columnGap={2}>
      {sectionTitle(u, title)}
      {Button ? <Button key={toggleKey} label={open ? '▾' : '▸'} plain dimColor onPress={onToggle} /> : null}
    </Box>
  )
}

/**
 * The pane's gauge grid: the gauges side by side, two per row, wrapping when the pane is narrow, each bar at the
 * bottom of its column. Where Svg exists (not on the terminal).
 * @param u resolved UI kit
 * @param els gauge items to draw
 * @param Svg Svg component where the surface draws gauges
 * @returns the grid element
 */
export function gaugeGrid(u: Ui, els: Item[], Svg: ReturnType<typeof svgOf>) {
  const { Box } = u
  return (
    <Box flexDirection="row" flexWrap="wrap" alignItems="stretch" columnGap={3} rowGap={1}>
      {els.map(el => block(u, el, Svg, 'grid'))}
    </Box>
  )
}

/**
 * The legend under the pane's gauges: what each bar color means, as the Antigravity card's legend (a colored dot
 * and its label). Where Svg exists: the terminal draws no bar to explain.
 * @param u resolved UI kit
 * @returns the legend row element
 */
export function legendRow(u: Ui) {
  const { Box, Text } = u
  const items: [string, string][] = [
    [PALETTE.time, txt.legend.pace],
    [PALETTE.spare, txt.legend.spare],
    [PALETTE.ahead, txt.legend.fast],
    [PALETTE.alert, txt.legend.alert],
    [PALETTE.cache, txt.legend.cache],
  ]
  return (
    <Box flexDirection="row" flexWrap="wrap" columnGap={3} rowGap={1}>
      {items.map(([color, label]) => (
        <Text key={label}>
          <Text color={color}>●</Text>
          <Text dimColor size="caption">{` ${label}`}</Text>
        </Text>
      ))}
    </Box>
  )
}

/**
 * A row of the pane's session section (branch, cost): the label on the left, dim, the value and its detail on the
 * right — the Antigravity panel's meta rows. Where Svg exists: the terminal keeps the plain line (block), its kit
 * drawing no flex row.
 * @remarks
 * The value goes through `phrase` without its label: repo and cost have no gauge (no `part`), so the value keeps
 * the color of its level, as in the panel's plain lines.
 * @param u resolved UI kit
 * @param el item to draw (repo or cost)
 * @returns the row element
 */
export function metaRow(u: Ui, el: Item) {
  const { Box, Text } = u
  return (
    <Box key={el.key} flexDirection="row" justifyContent="space-between" columnGap={2}>
      <Text dimColor size="caption">{el.label}</Text>
      {phrase(u, [{ ...el, label: '' }])}
    </Box>
  )
}

/** One logged reading, as historyEntries returns it. */
type LogEntry = { ts?: string; five_hour?: { pct?: number }; seven_day?: { pct?: number } }

/**
 * The quota history sparkline of the pane: one polyline per logged window over the entries (x by index, like the
 * Antigravity panel), the baseline and the warn threshold dashed. viewBox and points in px, like the kit's other
 * images: the drawing scales to the drawn width. Undefined without two plottable points.
 * @param entries log entries, oldest first
 * @returns the drawing (SVG source, alt text, height), undefined when there is nothing to plot
 */
export function historyDrawing(entries: LogEntry[]) {
  const W = 320, H = 50, pad = 4
  if (entries.length < 2) return undefined
  const windows: Array<'five_hour' | 'seven_day'> = LOG_WINDOWS
  const y = (pct: number) => H - pad - (Math.min(100, Math.max(0, pct)) / 100) * (H - pad * 2)
  const pts = (key: 'five_hour' | 'seven_day') => entries.map((e, i) => {
    const v = e[key]?.pct
    if (typeof v !== 'number' || !Number.isFinite(v)) return null
    const x = pad + (i / (entries.length - 1)) * (W - pad * 2)
    return `${x.toFixed(1)},${y(v).toFixed(1)}`
  }).filter((p): p is string => p !== null)
  const colors: Record<string, string> = { five_hour: PALETTE.time, seven_day: PALETTE.spare }
  const series = windows.map((k) => ({ k, points: pts(k) })).filter((s) => s.points.length > 1)
  if (series.length === 0) return undefined
  const warnY = y(cfg.quota.warn).toFixed(1)
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">`
    + `<line x1="${pad}" y1="${H - pad}" x2="${W - pad}" y2="${H - pad}" stroke="${GREY}" stroke-opacity="0.25" stroke-width="1"/>`
    + `<line x1="${pad}" y1="${warnY}" x2="${W - pad}" y2="${warnY}" stroke="${PALETTE.ahead}" stroke-opacity="0.25" stroke-dasharray="3,3" stroke-width="1"/>`
    + series.map((s) => `<polyline fill="none" stroke="${colors[s.k] ?? GREY}" stroke-width="1.8" points="${s.points.join(' ')}"/>`).join('')
    + `</svg>`
  const last = entries[entries.length - 1] ?? {}
  const alt = [txt.paneHistory, ...windows.flatMap((k) => {
    const pct = last[k]?.pct
    return typeof pct === 'number' ? [`${txt.names[k] ?? k} ${Math.round(pct)} %`] : []
  })].join(', ')
  return { source, alt, height: H }
}

/**
 * Banner removed, by "/sonar bandeau off" or its cross: choice kept in the store, for the next sessions.
 * @remarks
 * The store first: if it refuses, nothing changes on screen (no closed banner that would come back next session).
 * @param $ engine interface
 * @param on whether the banner is shown
 */
export async function setBanner($: EngineInterface, on: boolean) {
  await $.store.set('bandeau', on)
  await update($, bannerChoice, () => on)
  await update($, hidden, () => false)
}

/**
 * Banner: the gauges side by side (they wrap if space runs out); on the terminal, one text line.
 * @remarks
 * Branch and cost are not in it: the footer or the app shows them.
 * @param $ engine interface
 * @param e render input (surface, UI kit)
 * @returns the banner element, undefined when there is nothing to show
 */
export async function drawBanner($: EngineInterface, e: RenderInput) {
  const js = (await currentGauges($)).filter(el => !FOOTER_KEYS.includes(el.key))
  if (js.length === 0) return undefined
  const u = $.ui.resolve(e)
  const Svg = svgOf(u, e.surface)
  if (!Svg) return phrase(u, js)
  const { Box, Button } = u
  const desktop = e.surface === 'desktop'
  const gauges = <Box flexDirection="row" flexWrap="wrap" alignItems="stretch" {...(desktop ? { flexGrow: 1, flexShrink: 1, minWidth: 0 } : {})} columnGap={3} rowGap={1}>{js.map(el => block(u, el, Svg, 'banner'))}</Box>
  // The cross (issue #37), on the desktop only: top right, away from the input just below, apart from the gauges
  // (they share the rest of the row and wrap without it). The label is the glyph "×" itself: the desktop app always
  // draws the label, neither `role="dismiss"` nor children change that. `minWidth={0}`: next to the cross, the gauges
  // row shrinks instead of keeping the width of its drawings (2000 px).
  if (!desktop) return gauges
  return (
    <Box flexDirection="row" alignItems="flex-start" columnGap={2}>
      {gauges}
      <Button key="close" label="×" plain dimColor onPress={async () => {
        // A refused write: the banner stays, without toast (nothing announced that is not done).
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
