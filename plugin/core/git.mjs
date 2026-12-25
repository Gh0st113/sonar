// Dépôt et branche, d'après les sorties de git.

// Nom court d'un dépôt : la fin de l'URL du remote, sinon le dernier dossier de la racine.
export function repoNameOf(remote, root) {
  const source = (remote || root || '').replace(/[\\/]+$/, '').replace(/\.git$/i, '');
  const m = /([^/\\:]+)$/.exec(source);
  return m ? m[1] : undefined;
}

// Sortie de `git status --porcelain=v1 --branch` : branche (ou tête détachée) et nombre de fichiers touchés.
export function parseGitStatus(output) {
  if (typeof output !== 'string') return undefined;
  const lines = output.split(/\r?\n/).filter(Boolean);
  const head = lines[0]?.startsWith('## ') ? lines.shift().slice(3) : '';
  if (/^HEAD \(no branch\)/.test(head)) return { detached: true, changed: lines.length };
  const branch = /^No commits yet on /.test(head) ? head.slice('No commits yet on '.length).split('...')[0] : head.split('...')[0] || undefined;
  return { branch, changed: lines.length };
}

// Nom de branche pour le pied : le dernier segment après « / », sans suffixe d'empreinte (« -79d924 » : au moins
// 6 caractères hexadécimaux dont un chiffre, pour garder « new-facade »), 20 caractères
// au plus, « … » compris : fix/cache-reprise-fiche → cache-reprise-fiche (entier).
export function shortBranch(branch, max = 20) {
  if (typeof branch !== 'string' || !branch) return undefined;
  const end = branch.split('/').filter(Boolean).pop() ?? branch;
  const name = end.replace(/-(?=[0-9a-f]*\d)[0-9a-f]{6,}$/i, '') || end;
  const chars = [...name];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : name;
}
