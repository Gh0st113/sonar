/// <reference path="./mjs.d.ts" />
// État partagé du mod « sonar » : réglages et textes courants, et les petites lectures qui ne doivent rien casser.
// Les atoms restent dans les fichiers qui les lisent ou les écrivent : le scan du chargeur ne suit pas les imports,
// chaque fichier déclare les siens avec les mêmes plugin et clé (l'état est partagé par plugin + clé).
import type { EngineInterface, Register } from 'claude-code'

import { readConfig } from '../core/config.mjs'
import { textsFor } from '../core/texts.mjs'

// `cfg` (réglages) et `txt` (textes dans leur langue) sont relus par register, puis par session.start si la langue du
// système diffère de celle d'Intl (configure).
export let cfg = readConfig()
export let txt = textsFor(cfg.language)

// Réglages et textes, dans la langue donnée (Intl, ou celle du système en terminal) : `cfg` et `txt` ensemble.
export function configure(options: Parameters<Register>[1], locale: string) {
  cfg = readConfig(options, locale)
  txt = textsFor(cfg.language)
}

// Une lecture qui ne doit rien casser, que le moteur lève l'erreur tout de suite ou par la promesse : undefined.
// Déclarations de fonctions, pas de const fléchées : le scan du chargeur ne suit $ à travers un import que dans une
// déclaration de fonction, qu'un bundle du module garde telle quelle.
export function orUndefined<T>(f: () => Promise<T>): Promise<T | undefined> {
  return Promise.resolve().then(f).catch(() => undefined)
}

// Durée du cache forcée par « /sonar ttl 5m|1h » (gardée dans le store) : aucune déduction ne la remplace.
export async function isTtlForced($: EngineInterface) {
  return (await orUndefined(() => $.store.get('ttl'))) !== undefined
}

// Dossier personnel : USERPROFILE sous Windows, HOME ailleurs.
export async function homeFolder($: EngineInterface) {
  return (await orUndefined(() => $.env.get('USERPROFILE'))) || (await orUndefined(() => $.env.get('HOME')))
}

// Dernier relevé gardé dans le store (session froide, issue #33). Cette clé, 'bandeau' et le champ `compte` restent en
// français : ils sont déjà enregistrés chez les utilisateurs.
export const KEPT_KEY = 'releve'

// Compte de la session (donné par l'appli de bureau, jamais affiché) : il signe le relevé gardé (KEPT_KEY).
// Écrit par session.start (setAccount), lu par keepReading et currentData : d'où son foyer ici.
export let account: string | undefined
export function setAccount(id: string | undefined) {
  account = id
}
