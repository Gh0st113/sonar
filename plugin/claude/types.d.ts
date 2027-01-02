/**
 * One usage-limit quota for the display.
 * @remarks
 * `keptAt`: time (ms) of a kept reading taken out in a cold session (a minimum);
 * `readAt`: read time of an exact value (live, or a more recent reading from another session);
 * `since`: time (ms) of an early reset detected within the current window, used as the pace origin.
 */
export type SonarQuota = { kind: string; percentUsed: number; resetsAt?: string; keptAt?: number; readAt?: number; since?: number }

/** usage of the session: quotas, time (ms) of the measure, estimated cost in USD */
export type SonarUsage = {
  quotas: SonarQuota[]
  /** time (ms) of the measure */
  at?: number
  /** estimated cost of the session in USD (catalog price) */
  cost?: number
}

/** last answer of the main thread: time, cache tokens read / written / fresh, model */
export type SonarResponse = { at: number; read: number; written: number; fresh: number; model?: string; approx?: boolean }

/** git repo of the session: name, branch, detached flag, number of changed entries */
export type SonarRepo = { name: string; branch?: string; detached?: boolean; changed: number }

declare module 'claude-code' {
  /** plugin state, shared by plugin + key (each file declares its own atoms) */
  interface PluginState {
    sonar: {
      usage: SonarUsage | null
      cache: SonarResponse | null
      repo: SonarRepo | null
      /** current model according to the last model change */
      model: string | null
      /** cache lifetime: written by the last answer that says it, told on a model switch, deduced or forced */
      ttl: '5m' | '1h' | null
      /** banner chosen by /sonar; null: the plugin option decides */
      banner: boolean | null
      hidden: boolean
      /** pane sections open (the desktop collapse chevrons); both true until collapsed */
      limitsOpen: boolean
      sessionOpen: boolean
      historyOpen: boolean
      /** redraw counter (timer) */
      tick: number
    }
  }
}
