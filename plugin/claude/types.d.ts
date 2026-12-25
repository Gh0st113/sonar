/** `keptAt` : heure (ms) d'un relevé gardé ressorti en session froide (un minimum) ; `readAt` : heure de lecture d'une
 * valeur exacte (vive, ou relevé plus récent d'une autre session) */
export type SonarQuota = { kind: string; percentUsed: number; resetsAt?: string; keptAt?: number; readAt?: number }

export type SonarUsage = {
  quotas: SonarQuota[]
  /** heure (ms) de la mesure */
  at?: number
  /** coût estimé de la session en USD (prix catalogue) */
  cost?: number
}

/** dernière réponse du fil principal : heure, jetons lus / écrits / neufs du cache, modèle */
export type SonarResponse = { at: number; read: number; written: number; fresh: number; model?: string; approx?: boolean }

export type SonarRepo = { name: string; branch?: string; detached?: boolean; changed: number }

declare module 'claude-code' {
  interface PluginState {
    sonar: {
      usage: SonarUsage | null
      cache: SonarResponse | null
      repo: SonarRepo | null
      /** modèle en cours d'après le dernier changement de modèle */
      model: string | null
      /** durée de vie du cache, déduite ou forcée */
      ttl: '5m' | '1h' | null
      /** bandeau choisi par /sonar ; null : l'option du plugin décide */
      banner: boolean | null
      hidden: boolean
      /** compteur de redessin (minuterie) */
      tick: number
    }
  }
}
