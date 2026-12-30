// Règle des 120 caractères (AGENTS.md, « Code style ») en cliquet : les lignes trop longues d'avant la règle sont
// comptées ici par fichier et ne peuvent que diminuer. Un fichier qui en gagne, ou un nouveau fichier qui en a, échoue.
// Après avoir raccourci des lignes, baisser le plafond du fichier (le test le demande) pour ne pas les laisser revenir.
// Comptage en caractères (points de code), pas en octets : « … » ou « é » comptent pour 1.
// Lancer : node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const racine = fileURLToPath(new URL('../..', import.meta.url));
const LONGUEUR_MAX = 120;
// État du 2026-12-09. Les chaînes qu'on ne peut pas couper sans les changer (messages, titres de test) y restent.
const PLAFONDS = {
  'plugin/dashboard/demo/generer-demo.mjs': 11,
  'plugin/dashboard/lib/config.mjs': 2,
  'plugin/dashboard/maj-tarifs.mjs': 10,
  'plugin/dashboard/page/index.html': 1,
  'test/dashboard/comparer-ccusage.test.mjs': 2,
  'test/dashboard/lib/agregats.test.mjs': 8,
  'test/dashboard/lib/controles.test.mjs': 1,
  'test/dashboard/lib/lecture.test.mjs': 7,
  'test/dashboard/lib/reglages.test.mjs': 4,
  'test/dashboard/lib/tables.test.mjs': 1,
  'test/dashboard/maj-tarifs.test.mjs': 2,
};

// Fichiers suivis (et nouveaux fichiers non ignorés) seulement : ni données locales ni fichiers générés. Hors d'un
// clone (copie sans .git), le test est ignoré plutôt que de compter des fichiers qui ne sont pas ceux du dépôt.
// `.git` est un dossier dans un clone et un fichier dans un worktree : existsSync couvre les deux.
function possedeGit(dossier) {
  let courant = dossier;
  for (;;) {
    if (existsSync(join(courant, '.git'))) return true;
    const parent = dirname(courant);
    if (parent === courant) return false;
    courant = parent;
  }
}

function fichiersDeCode() {
  if (!possedeGit(racine)) return null;
  const sortie = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'plugin/dashboard', 'test/dashboard'],
    { cwd: racine, encoding: 'utf8' },
  );
  return [...new Set(sortie.split('\0'))].filter(f => (
    /\.(?:mjs|js|css|html)$/.test(f) && !f.startsWith('plugin/dashboard/page/vendor/') && existsSync(join(racine, f))
  ));
}

const fichiers = fichiersDeCode();

test('style : pas plus de lignes de plus de 120 caractères que le plafond de chaque fichier', {
  skip: fichiers ? false : 'pas un clone git',
}, () => {
  const depassements = [];
  const aBaisser = [];
  for (const fichier of fichiers) {
    const lignes = readFileSync(join(racine, fichier), 'utf8').split(/\r?\n/);
    const longues = lignes.flatMap((ligne, i) => ([...ligne].length > LONGUEUR_MAX ? [i + 1] : []));
    const plafond = PLAFONDS[fichier] ?? 0;
    if (longues.length > plafond) {
      depassements.push(`${fichier} : ${longues.length} > ${plafond} (lignes ${longues.join(', ')})`);
    } else if (longues.length < plafond) {
      aBaisser.push(`${fichier} : ${plafond} → ${longues.length}`);
    }
  }
  assert.deepEqual(depassements, [], `lignes de plus de ${LONGUEUR_MAX} caractères :\n${depassements.join('\n')}`);
  assert.deepEqual(aBaisser, [], `bravo, baisser PLAFONDS dans style.test.mjs :\n${aBaisser.join('\n')}`);
});

test('style : chaque plafond vise un fichier suivi', { skip: fichiers ? false : 'pas un clone git' }, () => {
  const perimes = Object.keys(PLAFONDS).filter(f => !fichiers.includes(f));
  assert.deepEqual(perimes, [], `plafonds à retirer de style.test.mjs : ${perimes.join(', ')}`);
});
