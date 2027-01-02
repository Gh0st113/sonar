// Environment for running the dashboard scripts on simulated data, out of reach of the real profile.
import { join } from 'node:path';

/**
 * Variables to drop: the first three point straight at real logs whatever the home folder is, the last two (set by
 * sonar) change which sources are read and where the dashboard writes.
 */
export const DROPPED_VARIABLES = [
  'CLAUDE_CONFIG_DIR', 'SONAR_DATA_DIR', 'SONAR_AGY_QUOTA_LOG', 'CONSO_TOKENS_ANTIGRAVITY', 'CONSO_TOKENS_SONAR',
];

/**
 * Builds an environment where every path the dashboard reads or writes stays inside a fake home folder.
 * @param {string} home fake home folder
 * @param {string} [base] dashboard base folder (default: `<home>/.conso-tokens`, where the generator puts its config)
 * @param {Object} [source=process.env] environment to start from
 * @returns {Object} environment to pass to child processes
 */
export function isolatedEnv(home, base = join(home, '.conso-tokens'), source = process.env) {
  const env = {
    ...source, HOME: home, USERPROFILE: home, CONSO_TOKENS_DIR: base,
    XDG_CONFIG_HOME: join(home, '.config'), APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
  };
  for (const name of DROPPED_VARIABLES) delete env[name];
  return env;
}

/** Friday evening: the plan week in progress is well filled, so the checks have a real cap, pace and % to look at. */
const DEFAULT_NOW = '2026-12-18T18:00:00.000Z';

/**
 * Same as `isolatedEnv`, with a clock that never moves in every Node.js process started with it.
 * @param {string} home fake home folder
 * @param {{ base?: string, now?: string }} [options] dashboard base folder, and the instant that "now" stands for
 * @returns {Object} environment to pass to child processes
 */
export function frozenEnv(home, { base, now = DEFAULT_NOW } = {}) {
  const clock = new URL('./frozen-clock.mjs', import.meta.url).href;
  return { ...isolatedEnv(home, base), NODE_OPTIONS: `--import ${clock}`, SIMULATED_NOW: now };
}
