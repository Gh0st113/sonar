/// <reference path="./mjs.d.ts" />
// Ce que le mod « sonar » dessine : le calcul de ce qui s'affiche (pied, jauges), les lignes de texte, les jauges SVG
// et le bandeau. Logique pure (testée) : ../core/. Réglages, textes et compte : state.ts.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { SonarRepo, SonarResponse, SonarUsage } from './types'
import { TTL } from '../core/cache.mjs'
import { PALETTE, bars, gaugeColor } from '../core/gauge.mjs'
import { freshQuotas, keptQuotas } from '../core/quotas.mjs'
import { FOOTER_KEYS, SEP, footerItems, gauges } from '../core/view.mjs'
import { KEPT_KEY, account, cfg, orUndefined, txt } from './state.ts'

// Le scan du chargeur ne suit pas les imports : chaque fichier qui lit ou écrit un atom le déclare avec les mêmes
// plugin et clé que register.tsx (l'état est partagé par plugin + clé).
const usage = atom({ plugin: 'sonar', key: 'usage' } as const, null as SonarUsage | null)
const cache = atom({ plugin: 'sonar', key: 'cache' } as const, null as SonarResponse | null)
const repoState = atom({ plugin: 'sonar', key: 'repo' } as const, null as SonarRepo | null)
const model = atom({ plugin: 'sonar', key: 'model' } as const, null as string | null)
const ttl = atom({ plugin: 'sonar', key: 'ttl' } as const, null as '5m' | '1h' | null)
// Bandeau choisi par /sonar (null : l'option du plugin décide).
const bannerChoice = atom({ plugin: 'sonar', key: 'banner' } as const, null as boolean | null)
const hidden = atom({ plugin: 'sonar', key: 'hidden' } as const, false)

// Ce que view.mjs renvoie pour le pied (footerItems) et le détail (gauges).
// `kept` : quota tiré du dernier relevé gardé (session froide), dessiné pâle.
type Item = { key: string; label: string; value: string; detail?: string; level: 'ok' | 'warn' | 'alert'; part?: number; elapsed?: number; kept?: boolean }
type Ui = ReturnType<EngineInterface['ui']['resolve']>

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

// ——— Calcul de ce qui s'affiche ———

// Le choix de /sonar (gardé dans le store) l'emporte sur l'option du plugin.
export async function isBannerOn($: EngineInterface): Promise<boolean> {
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
export async function currentFooter($: EngineInterface, withoutRepo: boolean): Promise<Item[]> {
  const { d, now } = await currentData($)
  return footerItems(d, now, cfg, { withoutCache: await isBannerOn($), withoutRepo })
}
export async function currentGauges($: EngineInterface): Promise<Item[]> {
  const { d, now } = await currentData($)
  return gauges(d, now, cfg)
}

// ——— Dessins : ligne de texte, jauge, bandeau ———

// Une ligne : étiquette pâle et petite, valeur nette aux chiffres alignés (colorée seulement hors norme), détail pâle.
// Un seul Text parent : des Text côte à côte dans un Box se partageaient la largeur et, la fenêtre étroite,
// chacun passait à la ligne dans sa colonne (vu le 28/10). Pas de dimColor sur le parent : les enfants en hériteraient.
// `sep` : sur le bureau, le texte est dessiné comme du HTML et des espaces à la suite n'en font qu'un (vu le 28/10) :
// on y sépare par un espace cadratin, qui ne se fond pas.
// Valeur d'une jauge : la couleur de sa barre (`gaugeColor`), en hex là où la jauge est dessinée, sinon (terminal) la clé de
// thème la plus proche ; les autres éléments (pied, branche, cache froid) gardent les couleurs du thème.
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
export const svgOf = (u: Ui, surface: string) => (surface !== 'terminal' && 'Svg' in u ? u.Svg : undefined)

// Un élément du bandeau ou du panneau : sa ligne, et dessous sa jauge là où le Svg existe (pas sur le terminal).
// `column` (bandeau) : chaque élément part d'un peu moins d'un tiers de la rangée et grandit pour la remplir ; sous
// `minWidth`, la rangée passe à la ligne. La barre est posée en bas de sa colonne : un texte sur deux lignes ne la décale
// pas (les colonnes d'une rangée ont la même hauteur, `stretch`). Dans le panneau, la jauge prend sa largeur.
const COLUMN = { width: '30%', flexGrow: 1, minWidth: 24, justifyContent: 'space-between' } as const
export function block(u: Ui, el: Item, Svg: ReturnType<typeof svgOf>, column = false) {
  const { Box } = u
  return (
    <Box key={el.key} flexDirection="column" {...(column ? COLUMN : {})}>
      {phrase(u, [el], SEP, Boolean(Svg))}
      {Svg && el.part !== undefined ? <Svg source={gaugeSvg(el)} alt={`${el.label} ${el.value}`} height={GAUGE.height} /> : null}
    </Box>
  )
}

// Bandeau retiré, par « /sonar bandeau off » ou par sa croix : choix gardé dans le store, pour les sessions suivantes.
// Le store d'abord : s'il refuse, rien ne change à l'écran (pas de bandeau fermé qui reviendrait à la session suivante).
export async function setBanner($: EngineInterface, on: boolean) {
  await $.store.set('bandeau', on)
  await update($, bannerChoice, () => on)
  await update($, hidden, () => false)
}

// Bandeau : les jauges côte à côte (elles passent à la ligne si la place manque) ; sur le terminal, une ligne de texte.
// Branche et coût n'y sont pas : le pied ou l'appli les montre.
export async function drawBanner($: EngineInterface, e: RenderInput) {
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
