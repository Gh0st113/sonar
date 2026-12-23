// Mod « sonar » : la status line du terminal, pour l'onglet Code de Claude Desktop.
// N'ajoute aucun token : il lit les chiffres que le moteur a déjà (session.measure, turn.step) et git en local.
// Ne répète pas ce que Claude Code affiche déjà (contexte, % des 5 h) : le pied ne garde que l'essentiel,
// le bandeau (option) et le panneau de /sonar montrent le détail en jauges.
// Rien de propre à un abonnement : un chiffre que le moteur n'a pas (quotas hors abonnement, coût) n'est pas affiché,
// et seuils, langue, segments et branches protégées sont des options du plugin. Logique pure (testée) : ../core/logique.mjs.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderInput, SessionRateLimit, Timer } from 'claude-code'

import type { SonarDepot, SonarMesure, SonarReponse } from './types'
import {
  DANS_LE_PIED, TAILLE_MAX_SESSION, TTL, besoinMaison, cheminArchive, cheminJournal, cleReleve, deduireTtl,
  SEP, SEP_PIED, derniereReponse, dossierProjet, reponseFiche, elementsPied, jauges, ligne, lireCommande, lireConfig, lireStatut, langueHote, localeSysteme, majJournal, nomDepot, quotasFrais, quotasGardes, releve, textes,
} from '../core/logique.mjs'

// Plan du fichier : état (atoms, puis variables du module) → constantes → lectures (mesure, relevés, journal de la
// session, fiche) → calcul de ce qui s'affiche → git et minuterie → dessins → choix de l'utilisateur → register (événements du moteur).

// ——— État ———
// Deux mémoires : les atoms valent pour la session (une écriture redessine ce qui les lit) ; $.store garde entre les
// sessions les clés 'bandeau' et 'ttl' (choix de /sonar) et 'releve' (CLE_GARDE). Un atom et une clé du store peuvent
// porter le même nom (bandeau, ttl) : l'atom est la valeur en cours, le store le choix à reprendre à la session suivante.
const mesure = atom({ plugin: 'sonar', key: 'mesure' } as const, null as SonarMesure | null)
const cache = atom({ plugin: 'sonar', key: 'cache' } as const, null as SonarReponse | null)
const depot = atom({ plugin: 'sonar', key: 'depot' } as const, null as SonarDepot | null)
const modele = atom({ plugin: 'sonar', key: 'modele' } as const, null as string | null)
const ttl = atom({ plugin: 'sonar', key: 'ttl' } as const, null as '5m' | '1h' | null)
// Bandeau choisi par /sonar (null : l'option du plugin décide).
const avecBandeau = atom({ plugin: 'sonar', key: 'bandeau' } as const, null as boolean | null)
const masque = atom({ plugin: 'sonar', key: 'masque' } as const, false)
const tic = atom({ plugin: 'sonar', key: 'tic' } as const, 0)

// Ce que logique.mjs renvoie pour le pied (elementsPied) et le détail (jauges).
// `releve` : quota tiré du dernier relevé gardé (session froide), dessiné pâle.
type Morceau = { cle: string; etiquette: string; valeur: string; detail?: string; niveau: 'ok' | 'attention' | 'alerte'; part?: number; repere?: number; releve?: boolean }
type Vue = ReturnType<EngineInterface['ui']['resolve']>

// Variables du module : repartent de zéro à un rechargement (register et session.start sont rejoués).
// `cfg` (réglages) et `txt` (textes dans leur langue) sont relus par register, puis par session.start si la langue du
// système diffère de celle d'Intl (regler).
let cfg = lireConfig()
let txt = textes(cfg.langue)
let minuterie: Timer | undefined
let dernierGit = 0
let gitEnCours = false
// Journal des relevés de quota : chemin résolu une fois, dernier relevé connu, écritures à la file (jamais deux à la fois).
let cheminReleves: string | undefined
let derniereCle = ''
let ecriture: Promise<unknown> = Promise.resolve()
// Compte de la session (donné par l'appli de bureau, jamais affiché) : il signe le relevé gardé (CLE_GARDE).
let compte: string | undefined

// ——— Constantes ———
const PANNEAU = 'sonar'
// Dernier relevé gardé dans le store (session froide, issue #33).
const CLE_GARDE = 'releve'
const GIT_DELAI_MS = 3000
const GIT_ECART_MS = 5000
// Fin d'un gros journal lue par tail : sous les 4 Mio que $.process.run rend, et bien plus qu'une réponse.
const TAILLE_FIN = 3 * 1024 * 1024

// Couleurs. Trois tables, de la plus concrète à la plus abstraite :
// - `TEINTES` : les hex des jauges (bureau, VS Code), une seule couleur par jauge pour la barre et la valeur ;
// - `THEME_TEINTE` : au terminal, sans hex garanti, la clé de thème la plus proche de chaque teinte (`claude`, l'orange
//   rouille, pour l'orange sanguin) ;
// - `THEME_NIVEAU` : hors jauge colorée (pied, branche, cache froid), la clé de thème d'un niveau hors norme.
const TEINTES = { temps: '#5b8def', marge: '#3fa66b', avance: '#e0913a', alerte: '#e5484d', cache: '#d9480f' } as const
type Teinte = (typeof TEINTES)[keyof typeof TEINTES]
const THEME_TEINTE: Record<Teinte, string> = {
  [TEINTES.temps]: 'suggestion', [TEINTES.marge]: 'success', [TEINTES.avance]: 'warning', [TEINTES.alerte]: 'error', [TEINTES.cache]: 'claude',
}
const THEME_NIVEAU = { attention: 'warning', alerte: 'error' } as const
// Le Svg est dessiné comme une image : pas de couleurs du thème, un gris lisible sur fond clair comme sombre.
const GRIS = '#888'
// Part restante de la durée de vie sous laquelle le cache chaud passe au bleu (« bientôt froid »).
const BIENTOT_FROID = 0.2
// Dessin d'une jauge (svgJauge) : large et sans viewBox, ses rectangles en %.
const JAUGE = { largeur: 2000, hauteur: 8 }

// ——— Lectures : mesure, relevés, journal de la session, fiche ———

// Une lecture qui ne doit rien casser, que le moteur lève l'erreur tout de suite ou par la promesse : undefined.
const sansErreur = <T,>(f: () => Promise<T>) => Promise.resolve().then(f).catch(() => undefined)

// Durée du cache forcée par « /sonar ttl 5m|1h » (gardée dans le store) : aucune déduction ne la remplace.
const ttlForce = async ($: EngineInterface) => (await sansErreur(() => $.store.get('ttl'))) !== undefined

function localeHote(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale ?? ''
  } catch {
    return ''
  }
}

// Données partielles tolérées (passerelle, hôte qui omet un champ).
// Le contexte n'est pas gardé : Claude Code l'affiche déjà.
// `a` : heure de la mesure (une session silencieuse la compare au relevé gardé, issue #35).
const versMesure = (u: { rateLimits?: SessionRateLimit[]; cost?: { usd: number } }, a?: number): SonarMesure => ({
  quotas: (u.rateLimits ?? []).map(q => ({ kind: q.kind, percentUsed: q.percentUsed, resetsAt: q.resetsAt })),
  cout: u.cost?.usd,
  a,
})

// Dossier personnel : USERPROFILE sous Windows, HOME ailleurs.
const dossierPersonnel = async ($: EngineInterface) =>
  (await sansErreur(() => $.env.get('USERPROFILE'))) || (await sansErreur(() => $.env.get('HOME')))

async function resoudreJournal($: EngineInterface): Promise<string | undefined> {
  if (cfg.journal === null) return undefined
  const maison = besoinMaison(cfg.journal) ? await dossierPersonnel($) : undefined
  cheminReleves ??= cheminJournal(cfg.journal, maison)
  return cheminReleves
}

// Relevé de quota (option quotaLog) : une ligne ajoutée au journal quand un % ou une heure de remise change.
// Jamais attendu par l'affichage ; erreurs avalées. Le fichier est relu juste avant d'écrire : deux sessions ouvertes
// qui voient le même changement ne l'écrivent qu'une fois (sauf écritures à la même milliseconde, sans verrou possible).
// `r` : le relevé de la mesure (session.measure le calcule une fois pour journaliser et garder).
type Releve = NonNullable<ReturnType<typeof releve>>
function journaliser($: EngineInterface, r: Releve, maintenant: number) {
  if (cfg.journal === null) return
  // L'heure du relevé est celle de la mesure (`maintenant`), pas celle où la file arrive à l'écriture.
  ecriture = ecriture.then(async () => {
    if (cleReleve(r) === derniereCle) return
    const chemin = await resoudreJournal($)
    if (!chemin) return
    const maj = majJournal((await $.fs.exists(chemin)) ? String(await $.fs.read(chemin)) : '', r)
    // $.fs lit et écrit au plus 4 Mio : un journal plein part en archive à côté.
    if (maj?.archive !== undefined) await $.fs.write(cheminArchive(chemin, maintenant), maj.archive)
    if (maj) await $.fs.write(chemin, maj.texte)
    derniereCle = cleReleve(r)
  }).catch(() => undefined)
}

// Le relevé vif est gardé dans le store (pour tous, journal ou non) : une session neuve le ressortira comme minimum tant
// que le moteur n'a rien (logique.mjs, quotasGardes). La valeur vive l'écrase toujours, même plus basse. Plusieurs
// sessions : la dernière écriture gagne, sans verrou (au pire un relevé un peu plus vieux, affiché avec son âge).
// Réécrit à chaque mesure, même chiffres : l'âge affiché est celui de la dernière lecture, pas du dernier changement.
// Une session qui ne connaît pas son compte (terminal) n'écrase pas un relevé qui en porte un : il pourrait être d'un
// autre compte, et la protection « autre compte » sauterait.
function garder($: EngineInterface, r: Releve) {
  void (async () => {
    if (!compte) {
      const avant = await $.store.get(CLE_GARDE) as { compte?: unknown } | undefined
      if (avant?.compte) return
    }
    await $.store.set(CLE_GARDE, compte ? { ...r, compte } : r)
  })().catch(() => undefined)
}

// Session ouverte avant le mod (reprise, appli relancée) : turn.step n'a encore rien vu, le cache resterait vide jusqu'au
// prochain message. On lit sa dernière réponse dans le journal local de la session (logique.mjs, derniereReponse) :
// <dossier de config>/projects/<dossier du projet>/<id de session>.jsonl : d'abord le dossier déduit du dossier courant
// (dossierProjet), sinon le premier dossier qui contient l'id (session ouverte ailleurs, nom d'une autre version).
// Journal de plus de 4 Mio ($.fs.read ne lit pas au-delà) ou introuvable : l'heure seule, prise dans la fiche de
// Claude Desktop (lireFiche) ; sans fiche, vide jusqu'au prochain message. Erreurs : rien.
async function reprendreCache($: EngineInterface) {
  if (!cfg.segments.includes('cache') || (await read($, cache))) return
  const id = await $.session.id()
  if (!/^[\w-]+$/.test(id)) return
  const conf = await sansErreur(() => $.env.get('CLAUDE_CONFIG_DIR'))
  const maison = conf ? undefined : await dossierPersonnel($)
  const base = conf || (maison ? `${maison}/.claude` : undefined)
  if (!base) return
  const projets = `${base.replace(/[\\/]+$/, '')}/projects`
  const statut = (nom: string) => $.fs.stat(`${projets}/${nom}/${id}.jsonl`).catch(() => undefined)
  const devine = dossierProjet(await $.session.cwd().catch(() => undefined))
  let nom = devine
  let s = devine ? await statut(devine) : undefined
  if (s?.kind !== 'file') {
    nom = undefined
    for (const d of await $.fs.list(projets).catch(() => [])) {
      if (d.kind !== 'dir' || d.name === devine) continue
      s = await statut(d.name)
      if (s?.kind === 'file') {
        nom = d.name
        break
      }
    }
  }
  const chemin = `${projets}/${nom}/${id}.jsonl`
  const trouve = nom !== undefined && s !== undefined
  let r: ReturnType<typeof derniereReponse>
  let repliFiche = false
  if (trouve && s!.size <= TAILLE_MAX_SESSION) {
    // Petit journal, lu en entier : sa réponse, ou rien (pas de repli sur la fiche, plus vague, sauf erreur I/O).
    try {
      r = derniereReponse(String(await $.fs.read(chemin)))
    } catch {
      repliFiche = true
    }
  } else {
    // Gros journal : sa fin par tail. Sans réponse lue (introuvable, Windows, fin sans réponse) : l'heure de la fiche.
    if (trouve) r = await lireFin($, chemin)
    repliFiche = !r
  }
  if (repliFiche) {
    r = await lireFiche($, id).then(reponse => (reponse ? { reponse, ttl: undefined } : undefined), () => undefined)
  }
  // Un /clear ou une reprise pendant la lecture : la conversation n'est plus la même, on n'écrit rien.
  if (!r || (await $.session.id()) !== id) return
  // Une réponse arrivée pendant la lecture l'emporte : l'écriture ne remplit qu'un cache encore vide (update compare
  // et réessaie, sans fenêtre entre le test et l'écriture).
  await update($, cache, cur => cur ?? r.reponse)
  const duree = r.ttl
  if (duree && !(await ttlForce($))) await update($, ttl, cur => cur ?? duree)
}

// Journal de plus de 4 Mio : sa fin par `tail -c` (Linux, macOS ; $.fs.read ne lit pas une partie de fichier, et
// $.process.run rend jusqu'à 4 Mio). La première ligne, coupée, est illisible et ignorée. Sans tail (Windows) : rien.
async function lireFin($: EngineInterface, chemin: string) {
  try {
    const p = await $.process.run(['tail', '-c', String(TAILLE_FIN), '--', chemin], { timeoutMs: 10_000 })
    return p.exitCode === 0 ? derniereReponse(p.stdout) : undefined
  } catch {
    return undefined
  }
}

// Journal de plus de 4 Mio ou introuvable : la fiche de la session chez Claude Desktop (logique.mjs, reponseFiche),
// %LOCALAPPDATA%/Claude-Data/claude_*/claude-code-sessions/<compte>/<organisation>/<id de la session côté appli>.json,
// chemin donné par les variables que l'appli passe au moteur. Windows seulement : sans ces variables, rien.
async function lireFiche($: EngineInterface, id: string) {
  const local = await sansErreur(() => $.env.get('LOCALAPPDATA'))
  const morceaux = [
    await sansErreur(() => $.env.get('CLAUDE_CODE_ACCOUNT_UUID')),
    await sansErreur(() => $.env.get('CLAUDE_CODE_ORGANIZATION_UUID')),
    await sansErreur(() => $.env.get('CLAUDE_CODE_HOST_SESSION_ID')),
  ]
  if (!local || !morceaux.every(m => m && /^[\w-]+$/.test(m))) return undefined
  const data = `${local.replace(/[\\/]+$/, '')}/Claude-Data`
  for (const d of await $.fs.list(data)) {
    if (d.kind !== 'dir' || !d.name.startsWith('claude_')) continue
    const fiche = `${data}/${d.name}/claude-code-sessions/${morceaux.join('/')}.json`
    const s = await $.fs.stat(fiche).catch(() => undefined)
    if (s?.kind === 'file' && s.size <= TAILLE_MAX_SESSION) return reponseFiche(String(await $.fs.read(fiche)), id, await $.clock.now())
  }
  return undefined
}

// ——— Calcul de ce qui s'affiche ———

// Le choix de /sonar (gardé dans le store) l'emporte sur l'option du plugin.
async function bandeauActif($: EngineInterface): Promise<boolean> {
  return (await read($, avecBandeau)) ?? cfg.bandeau
}

// Ce que le sonar sait à l'instant (`d`), pour logique.mjs : `piedDe` en tire le minimum (le pied ; sans le cache quand
// le bandeau le montre), `jaugesDe` tout le détail. Chaque dessin ne demande que ce qu'il montre.
async function donnees($: EngineInterface) {
  const m = await read($, mesure)
  const duree = await read($, ttl)
  const maintenant = await $.clock.now()
  // Rien du moteur (session froide) : le dernier relevé gardé, revérifié à chaque dessin (une fenêtre se remet en route).
  // Valeur vive : remplacée fenêtre par fenêtre par un relevé plus récent d'une autre session (issue #35).
  const garde = await sansErreur(() => $.store.get(CLE_GARDE))
  const quotas = m?.quotas.length ? quotasFrais(m.quotas, m.a, garde, maintenant, compte) : quotasGardes(garde, maintenant, compte)
  const d = {
    quotas,
    cout: m?.cout,
    cache: (await read($, cache)) ?? undefined,
    ttlMs: duree ? TTL[duree] : undefined,
    modele: (await read($, modele)) ?? undefined,
    depot: (await read($, depot)) ?? undefined,
  }
  return { d, maintenant }
}
async function piedDe($: EngineInterface, sansDepot: boolean): Promise<Morceau[]> {
  const { d, maintenant } = await donnees($)
  return elementsPied(d, maintenant, cfg, { sansCache: await bandeauActif($), sansDepot })
}
async function jaugesDe($: EngineInterface): Promise<Morceau[]> {
  const { d, maintenant } = await donnees($)
  return jauges(d, maintenant, cfg)
}

// ——— Git et minuterie ———

// Git lancé hors du dessin, au plus toutes les 5 s ; en cas d'échec la dernière valeur reste.
async function rafraichirDepot($: EngineInterface) {
  if (!cfg.segments.includes('depot')) return
  const maintenant = await $.clock.now()
  if (gitEnCours || maintenant - dernierGit < GIT_ECART_MS) return
  gitEnCours = true
  dernierGit = maintenant
  try {
    const repo = await $.session.repo()
    if (!repo) {
      await update($, depot, () => null)
      return
    }
    const nom = nomDepot(repo.remote ?? undefined, repo.root) ?? 'repo'
    const r = await $.process.run(['git', '--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '--branch'], { timeoutMs: GIT_DELAI_MS })
    if (r.exitCode !== 0) return
    const s = lireStatut(r.stdout)
    if (s) await update($, depot, () => ({ nom, branche: s.branche, detachee: s.detachee, modifies: s.modifies }))
  } catch { /* git absent ou trop lent : on garde la dernière valeur */ } finally {
    gitEnCours = false
  }
}

// Git en fond : inutile tant que la session ne s'affiche que sur le bureau, panneau fermé (la branche n'y est pas au pied).
async function entretenirDepot($: EngineInterface) {
  const inutile = await sansErreur(async () =>
    (await $.session.surfaces()).every(s => s === 'desktop') && !(await $.ui.panes()).some(p => p.id === PANNEAU))
  // Oubliée plutôt que périmée : le panneau ne doit pas montrer la branche d'il y a des heures.
  if (inutile) await update($, depot, () => null)
  else await rafraichirDepot($)
}

function demarrerMinuterie($: EngineInterface) {
  minuterie?.cancel()
  minuterie = $.clock.every(60_000, () => {
    void (async () => {
      await update($, tic, n => n + 1)
      await entretenirDepot($)
    })().catch(() => undefined)
  })
}

// ——— Dessins : ligne de texte, jauge, bandeau ———

// Une ligne : étiquette pâle et petite, valeur nette aux chiffres alignés (colorée seulement hors norme), détail pâle.
// Un seul Text parent : des Text côte à côte dans un Box se partageaient la largeur et, la fenêtre étroite,
// chacun passait à la ligne dans sa colonne (vu le 28/10). Pas de dimColor sur le parent : les enfants en hériteraient.
// `sep` : sur le bureau, le texte est dessiné comme du HTML et des espaces à la suite n'en font qu'un (vu le 28/10) :
// on y sépare par un espace cadratin, qui ne se fond pas.
// Valeur d'une jauge : la couleur de sa barre (`teinte`), en hex là où la jauge est dessinée, sinon (terminal) la clé de
// thème la plus proche ; les autres éléments (pied, branche, cache froid) gardent les couleurs du thème.
function phrase(u: Vue, els: Morceau[], sep = SEP, hex = false) {
  const { Text } = u
  const couleur = (el: Morceau) => {
    const c = teinte(el)
    if (c) return hex ? c : THEME_TEINTE[c]
    return el.niveau === 'ok' ? undefined : THEME_NIVEAU[el.niveau]
  }
  return (
    <Text>
      {els.flatMap((el, i) => {
        const c = couleur(el)
        return [
          <Text key={`${el.cle}-e`} dimColor size="caption">{`${i > 0 ? sep : ''}${el.etiquette ? `${el.etiquette} ` : ''}`}</Text>,
          <Text key={`${el.cle}-v`} weight="medium" tabular {...(c ? { color: c } : {})} {...(el.releve ? { dimColor: true } : {})}>{el.valeur}</Text>,
          ...(el.detail ? [<Text key={`${el.cle}-d`} dimColor size="caption">{` (${el.detail})`}</Text>] : []),
        ]
      })}
    </Text>
  )
}

// Jauge : une barre, et UNE couleur (`teinte`) pour la valeur en texte et le bout coloré de la barre.
// Quota (`repere` = part de la fenêtre écoulée) : bleue de 0 jusqu'où usage et temps concordent, puis colorée jusqu'au plus
// avancé des deux ; au-delà, la piste. Couleur : le niveau d'abord (logique.mjs, rythme : seuils absolus et avance, grâce
// comprise), rouge en alerte, orange en attention, même quand le bout de la barre est de la marge ; sinon le rythme, vert
// quand le temps est devant, orange quand l'usage est devant. Relevé gardé (session froide, sans temps) : l'usage seul,
// bleu sous les seuils, toute la jauge à demi-teinte. Cache chaud : le temps qui lui reste, orange sanguin, bleu sur la fin
// (`BIENTOT_FROID`) ; froid, la piste seule ; incertain, pas de jauge.
// Largeur : le dessin est large (`largeur` px) et sans viewBox, ses rectangles en % ; sans `width`, l'appli le borne à la
// place de sa colonne, et les % se calculent sur la largeur dessinée (coins ronds non déformés).
// La couleur d'une jauge ; undefined hors jauge colorée (pied, branche, cache froid ou incertain, fenêtre remise).
function teinte(el: Morceau): Teinte | undefined {
  if (el.part === undefined) return undefined
  const seuil = el.niveau === 'alerte' ? TEINTES.alerte : el.niveau === 'attention' ? TEINTES.avance : undefined
  if (el.releve) return seuil ?? TEINTES.temps
  // Le rythme sur les valeurs brutes ; seuls les dessins sont arrondis.
  if (el.repere !== undefined) return seuil ?? (el.part > el.repere ? TEINTES.avance : TEINTES.marge)
  if (el.cle === 'cache' && el.niveau === 'ok') return el.part <= BIENTOT_FROID ? TEINTES.temps : TEINTES.cache
  return undefined
}
function svgJauge(el: Morceau) {
  const { largeur: L, hauteur: H } = JAUGE
  // Une part (0 à 1) en pourcentage de la largeur, bornée et arrondie au dixième.
  const largeurPc = (x: number) => Math.round(1000 * Math.min(1, Math.max(0, x))) / 10
  const rect = (w: number, fill: string, plus = '') => `<rect y="1" width="${w}%" height="${H - 2}" rx="3" fill="${fill}"${plus}/>`
  const usage = largeurPc(el.part ?? 0)
  const c = teinte(el)
  let barres: [number, string][] = []
  if (c && el.repere !== undefined && !el.releve) {
    const temps = largeurPc(el.repere)
    // La couleur jusqu'au bout, le bleu par-dessus jusqu'à la part commune : la jonction reste nette malgré les coins ronds.
    barres = [[Math.max(usage, temps), c], [Math.min(usage, temps), TEINTES.temps]]
  } else if (c) barres = [[usage, c]]
  const dessin = rect(100, GRIS, ' fill-opacity="0.25"') + barres.filter(([w]) => w > 0).map(([w, col]) => rect(w, col)).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${L}" height="${H}">${el.releve ? `<g opacity="0.5">${dessin}</g>` : dessin}</svg>`
}

// Le Svg là où la surface le dessine : jamais sur le terminal (le kit y laisse la clé, l'appli n'en dessine rien).
const svgDe = (u: Vue, surface: string) => (surface !== 'terminal' && 'Svg' in u ? u.Svg : undefined)

// Un élément du bandeau ou du panneau : sa ligne, et dessous sa jauge là où le Svg existe (pas sur le terminal).
// `colonne` (bandeau) : chaque élément part d'un peu moins d'un tiers de la rangée et grandit pour la remplir ; sous
// `minWidth`, la rangée passe à la ligne. La barre est posée en bas de sa colonne : un texte sur deux lignes ne la décale
// pas (les colonnes d'une rangée ont la même hauteur, `stretch`). Dans le panneau, la jauge prend sa largeur.
const COLONNE = { width: '30%', flexGrow: 1, minWidth: 24, justifyContent: 'space-between' } as const
function bloc(u: Vue, el: Morceau, Svg: ReturnType<typeof svgDe>, colonne = false) {
  const { Box } = u
  return (
    <Box key={el.cle} flexDirection="column" {...(colonne ? COLONNE : {})}>
      {phrase(u, [el], SEP, Boolean(Svg))}
      {Svg && el.part !== undefined ? <Svg source={svgJauge(el)} alt={`${el.etiquette} ${el.valeur}`} height={JAUGE.hauteur} /> : null}
    </Box>
  )
}

// Bandeau : les jauges côte à côte (elles passent à la ligne si la place manque) ; sur le terminal, une ligne de texte.
// Branche et coût n'y sont pas : le pied ou l'appli les montre.
async function bandeau($: EngineInterface, e: RenderInput) {
  const js = (await jaugesDe($)).filter(el => !DANS_LE_PIED.includes(el.cle))
  if (js.length === 0) return undefined
  const u = $.ui.resolve(e)
  const Svg = svgDe(u, e.surface)
  if (!Svg) return phrase(u, js)
  const { Box, Button } = u
  const bureau = e.surface === 'desktop'
  const jauges = <Box flexDirection="row" flexWrap="wrap" alignItems="stretch" {...(bureau ? { flexGrow: 1, flexShrink: 1, minWidth: 0 } : {})} columnGap={3} rowGap={1}>{js.map(el => bloc(u, el, Svg, true))}</Box>
  // La croix (issue #37), sur le bureau seulement : en haut à droite, loin de la saisie juste dessous, à part des jauges
  // (elles se partagent le reste de la rangée et passent à la ligne sans elle). Le libellé est le glyphe « × » lui-même :
  // l'appli de bureau dessine toujours le libellé, ni `role="dismiss"` ni des enfants n'y changent rien (vu le 28/11 :
  // « Fermer le bandeau » écrit en toutes lettres, une colonne de plus). `minWidth={0}` : à côté de la croix, la rangée des jauges
  // rétrécit au lieu de garder la largeur de ses dessins (2000 px).
  if (!bureau) return jauges
  return (
    <Box flexDirection="row" alignItems="flex-start" columnGap={2}>
      {jauges}
      <Button key="fermer" label="×" plain dimColor onPress={async () => {
        // Une écriture refusée : le bandeau reste, sans toast (rien d'annoncé qui ne soit fait).
        try {
          await choisirBandeau($, false)
        } catch {
          return
        }
        $.ui.toast(txt.bandeauFerme)
      }} />
    </Box>
  )
}

// ——— Choix de l'utilisateur et notes de /sonar ———

// Bandeau retiré, par « /sonar bandeau off » ou par sa croix : choix gardé dans le store, pour les sessions suivantes.
// Le store d'abord : s'il refuse, rien ne change à l'écran (pas de bandeau fermé qui reviendrait à la session suivante).
async function choisirBandeau($: EngineInterface, oui: boolean) {
  await $.store.set('bandeau', oui)
  await update($, avecBandeau, () => oui)
  await update($, masque, () => false)
}

// Sous le détail (panneau ou réponse de /sonar) : bandeau ou non, durée du cache, fichier des relevés.
async function notes($: EngineInterface) {
  const etat = txt.etat(await bandeauActif($), (await read($, ttl)) ?? undefined, await ttlForce($))
  return cfg.journal === null ? etat : `${etat}\n${txt.journal(await resoudreJournal($).catch(() => undefined))}`
}

// Réglages et textes, dans la langue donnée (Intl, ou celle du système en terminal) : `cfg` et `txt` ensemble.
function regler(options: Parameters<Register>[1], locale: string) {
  cfg = lireConfig(options, locale)
  txt = textes(cfg.langue)
}

// ——— Événements du moteur ———

export const register: Register = (on, options) => {
  regler(options, localeHote())

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    try {
      // Linux, macOS en terminal : la langue est dans LC_ALL / LC_MESSAGES / LANG, Intl y répond en-US (langueHote).
      // Une variable refusée ou absente ne doit rien casser, que le moteur lève l'erreur tout de suite ou par la promesse.
      const systeme = localeSysteme(
        await sansErreur(() => $.env.get('LC_ALL')),
        await sansErreur(() => $.env.get('LC_MESSAGES')),
        await sansErreur(() => $.env.get('LANG')),
      )
      const intl = localeHote()
      const langue = langueHote(intl, systeme)
      if (langue !== intl) regler(options, langue)
      // Le menu ne propose pas de sous-commandes : `argumentHint` les rappelle en gris après le nom.
      await $.command.register({
        name: 'sonar',
        description: cfg.langue === 'fr' ? 'Sonar : détail complet, bandeau, durée du cache, masquer / afficher' : 'Sonar: full detail, banner, cache lifetime, hide / show',
        argumentHint: cfg.langue === 'fr' ? '[bandeau | bandeau off | ttl [5m|1h|auto] | masquer | afficher]' : '[banner | banner off | ttl [5m|1h|auto] | hide | show]',
      })
      // Le choix de /sonar bandeau, gardé d'une session à l'autre. L'emplacement des versions d'avant la 0.8.0 n'est plus
      // lu depuis la 0.9.0 : sans choix gardé, l'option du plugin décide.
      const garde = await sansErreur(() => $.store.get('bandeau'))
      await update($, avecBandeau, () => (typeof garde === 'boolean' ? garde : null))
      const ttlGarde = await sansErreur(() => $.store.get('ttl'))
      await update($, ttl, () => (ttlGarde === '5m' || ttlGarde === '1h' ? ttlGarde : null))
      await update($, masque, () => false)
      await update($, cache, () => null)
      await update($, modele, () => null)
      await update($, depot, () => null)
      dernierGit = 0
      cheminReleves = undefined
      derniereCle = ''
      const id = await sansErreur(() => $.env.get('CLAUDE_CODE_ACCOUNT_UUID'))
      compte = id && /^[\w-]+$/.test(id) ? id : undefined
      await update($, mesure, () => null)
      const u = await $.session.usage().catch(() => undefined)
      if (u) {
        // Quotas de la dernière réponse de la session (peut-être d'il y a des heures), pas une mesure neuve : sans heure,
        // ni gardés ni journalisés, ils cèdent à tout relevé valide du store (quotasFrais).
        const m = versMesure(u)
        await update($, mesure, () => m)
      }
      demarrerMinuterie($)
      // Lecture du journal de la session à côté : elle ne retarde pas le démarrage.
      void reprendreCache($).catch(() => undefined)
      await entretenirDepot($)
    } catch { /* le sonar ne bloque jamais le démarrage */ }
    return r
  }).catch(($, e, next) => next(e))

  on('session.measure', async ($, e, next) => {
    try {
      const maintenant = await $.clock.now()
      const m = versMesure(e, maintenant)
      await update($, mesure, () => m)
      // Un relevé par mesure, daté de la mesure : la session ne prend jamais son propre relevé pour un plus récent
      // (quotasFrais). Sans quota (hors abonnement), rien à journaliser ni à garder.
      const r = releve(m.quotas, maintenant)
      if (r) {
        journaliser($, r, maintenant)
        garder($, r)
      }
    } catch { /* idem */ }
    return next(e)
  }).catch(($, e, next) => next(e))

  // Chaque requête du fil principal : ce qu'elle a lu / écrit dans le cache. Les sous-agents ont leur propre cache.
  on('turn.step', async function* ($, e, next) {
    // Rien avant `next` ne doit pouvoir échouer : c'est la requête du modèle qui passe ici.
    const debut = await $.clock.now().catch(() => undefined)
    const r = yield* next(e)
    try {
      if (e.agentId === undefined && r.usage && r.usage.model !== '<synthetic>') {
        const avant = await read($, cache)
        // Le cache est lu / prolongé à l'envoi de la requête : c'est de là que court sa durée de vie.
        const apres: SonarReponse = {
          a: debut ?? await $.clock.now(),
          lu: r.usage.cache_read_input_tokens,
          ecrit: r.usage.cache_creation_input_tokens,
          neuf: r.usage.input_tokens,
          modele: r.usage.model,
        }
        // Seule la 1re requête d'un tour suit un vrai silence : c'est elle qui renseigne sur la durée de vie.
        if (e.index === 0 && debut !== undefined && !(await ttlForce($))) {
          const deduit = deduireTtl(avant ?? undefined, apres)
          if (deduit) await update($, ttl, () => deduit)
        }
        await update($, cache, () => apres)
        await update($, modele, () => r.usage!.model)
      }
    } catch { /* idem */ }
    return r
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined) {
      // git peut prendre jusqu'à 3 s : on ne fait pas attendre la fin du tour.
      void entretenirDepot($).catch(() => undefined)
    }
    return r
  }).catch(($, e, next) => next(e))

  // Changement de modèle : le moteur dit lui-même la durée de vie du cache.
  on('classic.PostModelSwitch', async ($, e, next) => {
    try {
      await update($, modele, () => e.to_model)
      if (!(await ttlForce($))) await update($, ttl, () => e.cache_ttl)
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
    await update($, mesure, () => null).catch(() => undefined)
    await update($, modele, () => null).catch(() => undefined)
    if (!(await ttlForce($))) await update($, ttl, () => null).catch(() => undefined)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'sonar' }, async ($, e) => {
    const c = lireCommande(e.args)
    if (c.erreur !== undefined) return { text: `${txt.inconnu(c.erreur)}\n${txt.aide}` }
    if (c.aide) {
      // Le détail complet va dans le panneau ; s'il ne peut pas s'ouvrir, il est écrit ici, une ligne par élément.
      const ouvert = await $.ui.open({ id: PANNEAU, title: 'Sonar' }).then(r => r.isPlaced, () => false)
      // Le panneau se complète quand git a répondu ; une réponse en texte, elle, l'attend.
      const git = rafraichirDepot($).catch(() => undefined)
      if (!ouvert) await git
      const detail = ouvert ? '' : ligne(await jaugesDe($), '\n') || txt.vide
      return { text: `${detail ? `${detail}\n` : ''}${await notes($)}\n${txt.aide}` }
    }
    // lireCommande rend `bandeau` en booléen : true pour « bandeau » ou « bandeau on », false pour « bandeau off ».
    if (c.bandeau !== undefined) {
      // Une écriture refusée : rien ne change à l'écran (comme le bouton ×), ni dans la réponse.
      try {
        await choisirBandeau($, c.bandeau)
      } catch {
        return { text: await notes($) }
      }
      return { text: c.bandeau ? txt.bandeauOui : txt.bandeauNon }
    }
    // Forcée seulement si c'est la durée gardée : une autre session a pu en garder une depuis.
    if (c.etatTtl) return { text: await read($, ttl).then(async t => txt.ttlEtat(t ?? undefined, t === (await sansErreur(() => $.store.get('ttl'))))) }
    if (c.ttl) {
      try {
        if (c.ttl === 'auto') {
          await $.store.delete('ttl')
          await update($, ttl, () => null)
          return { text: txt.ttlAuto }
        }
        await $.store.set('ttl', c.ttl)
        await update($, ttl, () => c.ttl as '5m' | '1h')
        return { text: txt.ttlForce(c.ttl) }
      } catch {
        return { text: await notes($) }
      }
    }
    await update($, masque, () => Boolean(c.masque))
    return { text: c.masque ? txt.masquee : txt.remise }
  })

  // ——— Dessins ———
  // Chaque dessin lit `tic` : la minuterie le fait avancer, ce qui redessine comptes à rebours et cache.

  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    // Le pied, toujours là et court (logique.mjs, elementsPied) : cas normal « 🔥 2,40 $ », et « · ⎇ master » hors du bureau.
    if (await read($, masque)) return next(e)
    await read($, tic)
    const pied = await piedDe($, e.surface === 'desktop')
    if (pied.length === 0) return next(e)
    // L'appli de bureau ne dessine pas les `modes` ajoutés (essai du 27/10) : on y dessine notre propre arbre,
    // les modes natifs devant, joints comme le moteur le fait.
    if (e.surface === 'desktop') {
      const u = $.ui.resolve(e)
      const { Text } = u
      const natifs = e.props.modes.join(' & ')
      return <Text>{natifs ? <Text dimColor>{`${natifs} & `}</Text> : null}{phrase(u, pied, SEP_PIED)}</Text>
    }
    return next({ ...e, props: { ...e.props, modes: [...e.props.modes, ligne(pied, SEP_PIED)] } })
  }).catch(($, e, next) => next(e))

  // Bandeau : seulement s'il est activé ; sinon la zone reste au moteur, sans cadre vide.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await bandeauActif($)) || (await read($, masque))) return next(e)
    await read($, tic)
    const vue = await bandeau($, e)
    if (!vue) return next(e)
    const { Box } = $.ui.resolve(e)
    // Les autres mods de la zone (la ligne 🐋 de baleine…) sont dessinés par next : sans lui, sonar les effaçait (07/11).
    // Une erreur plus bas ne doit pas emporter les jauges.
    let dessous = null
    try {
      dessous = await next(e)
    } catch { /* les jauges restent */ }
    return <Box flexDirection="column">{vue}{dessous ?? null}</Box>
  }).catch(($, e, next) => next(e))

  // Panneau ouvert par /sonar : tout le détail, jauges comprises sur le bureau ; fermé par sa croix.
  on('ui.render', { component: 'Pane', requestId: PANNEAU }, async ($, e) => {
    await read($, tic)
    const js = await jaugesDe($)
    const u = $.ui.resolve(e)
    const { Box, Text } = u
    return (
      <Box flexDirection="column" rowGap={1}>
        {js.length > 0 ? js.map(el => bloc(u, el, svgDe(u, e.surface))) : <Text dimColor>{txt.vide}</Text>}
        <Text dimColor size="caption">{await notes($)}</Text>
      </Box>
    )
  }).catch(($, e, next) => next(e))
}
