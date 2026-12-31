// Publishing safety net: a data update must NEVER change anything in the repository. Any modified, new or deleted file
// (excluding git-ignored files) yields a "REPO" line to quote verbatim; no line if everything is clean. Only checks
// the given folder (the dashboard, not the rest of the sonar repo), nor a data folder placed elsewhere.
import { execFileSync } from 'node:child_process';

/**
 * Checks git working-tree cleanliness inside `dir` and returns `REPO: ...` warning lines (empty if clean).
 * @param {string} dir directory inside a git repository
 * @returns {string[]} warning lines to print verbatim, or an empty array
 */
export function repoStatus(dir) {
  const git = (...args) => execFileSync('git', ['-C', dir, ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 2 ** 20 });
  const firstLine = e => String(e.stderr || e.message).trim().split(/\r?\n/)[0];
  try {
    if (git('rev-parse', '--is-inside-work-tree').trim() !== 'true') return [];
  } catch (e) {
    // Copy without .git, or git unavailable: nothing to check; any other failure is reported
    if (e.code === 'ENOENT' || /not a git repository/i.test(String(e.stderr))) return [];
    return [`REPO: check failed (${firstLine(e)})`];
  }
  try {
    git('rev-parse', '--verify', '--quiet', 'HEAD');
  } catch {
    return ['REPO: no commits yet, check failed'];
  }
  try {
    // -uall: list every untracked file even if status.showUntrackedFiles=no is configured
    const lines = git('status', '--porcelain', '-uall', '--', '.').split(/\r?\n/).filter(Boolean);
    if (!lines.length) return [];
    const status = xy => {
      if (xy === '??') return 'new';
      return xy.includes('D') ? 'deleted' : 'modified';
    };
    const files = lines.map(l => `${l.slice(3)} (${status(l.slice(0, 2))})`).join(', ');
    return [`REPO: ${lines.length} modified, new or deleted file(s), `
      + `do not commit without review: ${files}`];
  } catch (e) {
    return [`REPO: check failed (${firstLine(e)})`];
  }
}
