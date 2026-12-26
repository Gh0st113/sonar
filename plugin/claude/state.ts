/// <reference path="./mjs.d.ts" />
// Shared state of the "sonar" mod: current settings and texts, and the small reads that must break nothing.
// Atoms stay in the files that read or write them: the loader scan does not follow imports, each file declares its
// own with the same plugin and key (state is shared by plugin + key).
import type { EngineInterface, Register } from 'claude-code'

import { readConfig } from '../core/config.mjs'
import { textsFor } from '../core/texts.mjs'

// `cfg` (settings) and `txt` (texts in their language) are reread by register, then by session.start if the system
// language differs from Intl's (configure).
export let cfg = readConfig()
export let txt = textsFor(cfg.language)

// Settings and texts, in the given language (Intl, or the system's on terminal): `cfg` and `txt` together.
export function configure(options: Parameters<Register>[1], locale: string) {
  cfg = readConfig(options, locale)
  txt = textsFor(cfg.language)
}

// A read that must break nothing, whether the engine throws right away or through the promise: undefined.
// Function declarations, not arrow consts: the loader scan follows $ through an import only in a function declaration,
// which a bundle of the module keeps as is.
export function orUndefined<T>(f: () => Promise<T>): Promise<T | undefined> {
  return Promise.resolve().then(f).catch(() => undefined)
}

// Cache lifetime forced by "/sonar ttl 5m|1h" (kept in the store): no deduction replaces it.
export async function isTtlForced($: EngineInterface) {
  return (await orUndefined(() => $.store.get('ttl'))) !== undefined
}

// Home folder: USERPROFILE on Windows, HOME elsewhere.
export async function homeFolder($: EngineInterface) {
  return (await orUndefined(() => $.env.get('USERPROFILE'))) || (await orUndefined(() => $.env.get('HOME')))
}

// Last reading kept in the store (cold session, issue #33). This key, 'bandeau' and the `compte` field stay in
// French: they are already recorded at users'.
export const KEPT_KEY = 'releve'

// Session account (given by the desktop app, never shown): it signs the kept reading (KEPT_KEY).
// Written by session.start (setAccount), read by keepReading and currentData: hence its home here.
export let account: string | undefined
export function setAccount(id: string | undefined) {
  account = id
}
