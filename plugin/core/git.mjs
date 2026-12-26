// Repo and branch, from git output.

/**
 * Short name of a repo: the end of the remote URL, else the last folder of the root.
 * @param {string | undefined} remote remote URL
 * @param {string | undefined} root repo root path
 * @returns {string | undefined} the short name, undefined if none
 */
export function repoNameOf(remote, root) {
  const source = (remote || root || '').replace(/[\\/]+$/, '').replace(/\.git$/i, '');
  const m = /([^/\\:]+)$/.exec(source);
  return m ? m[1] : undefined;
}

/**
 * Output of `git status --porcelain=v1 --branch`: branch (or detached head) and number of touched files.
 * @param {string} output raw `git status` output
 * @returns {{ branch?: string, detached?: boolean, changed: number } | undefined} parsed status, undefined if not a string
 */
export function parseGitStatus(output) {
  if (typeof output !== 'string') return undefined;
  const lines = output.split(/\r?\n/).filter(Boolean);
  const head = lines[0]?.startsWith('## ') ? lines.shift().slice(3) : '';
  if (/^HEAD \(no branch\)/.test(head)) return { detached: true, changed: lines.length };
  const branch = /^No commits yet on /.test(head) ? head.slice('No commits yet on '.length).split('...')[0] : head.split('...')[0] || undefined;
  return { branch, changed: lines.length };
}

/**
 * Branch name for the footer: the last segment after "/", without a fingerprint suffix ("-79d924": at least
 * 6 hex chars including a digit, to keep "new-facade"), 20 chars at most, "…" included:
 * fix/cache-reprise-fiche → cache-reprise-fiche (whole).
 * @param {string | undefined} branch full branch name
 * @param {number} [max] maximum length, "…" included
 * @returns {string | undefined} the shortened name, undefined if not a usable string
 */
export function shortBranch(branch, max = 20) {
  if (typeof branch !== 'string' || !branch) return undefined;
  const end = branch.split('/').filter(Boolean).pop() ?? branch;
  const name = end.replace(/-(?=[0-9a-f]*\d)[0-9a-f]{6,}$/i, '') || end;
  const chars = [...name];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : name;
}
