/// <reference path="./mjs.d.ts" />
// Shared state of the "sonar" plugin: current settings and texts, and the small reads that must break nothing.
// Atoms stay in the files that read or write them: the loader scan does not follow imports, each file declares its
// own with the same plugin and key (state is shared by plugin + key).
import type { EngineInterface, Register } from 'claude-code'

import { readConfig } from '../core/config.mjs'
import { textsFor } from '../core/texts.mjs'

/** Settings, reread by register then by session.start if the system language differs from Intl's (configure). */
export let cfg = readConfig()
/** Texts in their language, reread together with `cfg`. */
export let txt = textsFor(cfg.language)

/**
 * Settings and texts, in the given language (Intl, or the system's on terminal): `cfg` and `txt` together.
 * @param options plugin options given to register
 * @param locale host locale (Intl, or the system's on terminal)
 */
export function configure(options: Parameters<Register>[1], locale: string) {
  cfg = readConfig(options, locale)
  txt = textsFor(cfg.language)
}

/**
 * A read that must break nothing, whether the engine throws right away or through the promise: undefined.
 * @remarks
 * Function declaration, not an arrow const: the loader scan follows $ through an import only in a function
 * declaration, which a bundle of the module keeps as is.
 * @param f the read to attempt
 * @returns the read's value, undefined on any error
 */
export function orUndefined<T>(f: () => Promise<T>): Promise<T | undefined> {
  return Promise.resolve().then(f).catch(() => undefined)
}

/**
 * Cache lifetime forced by "/sonar ttl 5m|1h", in this session or another one (kept in the store): it wins over
 * what the answers say.
 * @param $ engine interface
 * @returns the forced lifetime, undefined if none is
 */
export async function forcedTtl($: EngineInterface): Promise<'5m' | '1h' | undefined> {
  const kept = await orUndefined(() => $.store.get('ttl'))
  return kept === '5m' || kept === '1h' ? kept : undefined
}

/**
 * Home folder: USERPROFILE on Windows, HOME elsewhere.
 * @param $ engine interface
 * @returns the home folder path, undefined if neither variable is set
 */
export async function homeFolder($: EngineInterface) {
  return (await orUndefined(() => $.env.get('USERPROFILE'))) || (await orUndefined(() => $.env.get('HOME')))
}

/** Last reading kept in the store (cold session, issue #33). This key, 'bandeau' and the `compte` field stay in French: already recorded at users'. */
export const KEPT_KEY = 'releve'

/** Session account (given by the desktop app, never shown): signs the kept reading (KEPT_KEY), written by session.start (setAccount), read by keepReading and currentData. */
export let account: string | undefined
/**
 * Sets the session account.
 * @param id account id, undefined to clear it
 */
export function setAccount(id: string | undefined) {
  account = id
}
