// Environment for running the dashboard scripts on simulated data, out of reach of the real profile.
import { join } from 'node:path';

/** Variables that point straight at real logs, whatever the home folder is. */
const REAL_DATA_VARIABLES = ['CLAUDE_CONFIG_DIR', 'SONAR_DATA_DIR', 'SONAR_AGY_QUOTA_LOG'];

/**
 * Builds an environment where every path the dashboard reads or writes stays inside a fake home folder.
 * @param {string} home fake home folder
 * @param {string} [base] dashboard base folder (default: `<home>/.conso-tokens`, where the generator puts its config)
 * @returns {Object} environment to pass to child processes
 */
export function isolatedEnv(home, base = join(home, '.conso-tokens')) {
  const env = {
    ...process.env, HOME: home, USERPROFILE: home, CONSO_TOKENS_DIR: base,
    XDG_CONFIG_HOME: join(home, '.config'), APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
  };
  for (const name of REAL_DATA_VARIABLES) delete env[name];
  return env;
}
