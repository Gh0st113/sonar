// Tests de etatDepot : seuls les fichiers du dossier donné comptent, pas le reste du dépôt qui le contient.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { etatDepot } from '../../../plugin/dashboard/lib/depot.mjs';

// Lancé depuis un crochet git, ces variables feraient viser le vrai dépôt au lieu du dépôt jetable
for (const nom of Object.keys(process.env)) if (nom.startsWith('GIT_')) delete process.env[nom];

test('etatDepot : changement hors du tableau de bord ignoré, changement dedans signalé', () => {
  const racine = mkdtempSync(join(tmpdir(), 'conso-depot-'));
  try {
    const ici = join(racine, 'plugin', 'dashboard');
    mkdirSync(ici, { recursive: true });
    // Réglages de ce dépôt jetable seulement : ni identité, ni signature, ni crochets de la machine
    const reglages = ['user.name=essai', 'user.email=essai@invalid', 'commit.gpgsign=false', 'core.hooksPath=']
      .flatMap(r => ['-c', r]);
    const git = (...args) => execFileSync('git', ['-C', racine, ...reglages, ...args], { stdio: 'pipe' });
    git('init', '--quiet');
    assert.deepEqual(etatDepot(ici), ['DÉPÔT : aucun commit encore, contrôle impossible']);
    writeFileSync(join(racine, 'README.md'), 'a');
    writeFileSync(join(ici, 'tarifs.json'), '{}');
    writeFileSync(join(racine, '.gitignore'), 'plugin/dashboard/data/\n');
    git('add', '-A');
    git('commit', '--quiet', '-m', 'essai');
    assert.deepEqual(etatDepot(ici), []);

    writeFileSync(join(racine, 'README.md'), 'b');
    writeFileSync(join(racine, 'nouveau.txt'), 'b');
    mkdirSync(join(ici, 'data'));
    writeFileSync(join(ici, 'data', 'donnees.json'), '{}');
    assert.deepEqual(etatDepot(ici), []);

    writeFileSync(join(ici, 'tarifs.json'), '{"a":1}');
    const [ligne, ...reste] = etatDepot(ici);
    assert.equal(reste.length, 0);
    assert.match(ligne, /^DÉPÔT : 1 fichier\(s\).*plugin\/dashboard\/tarifs\.json \(modifié\)$/);
  } finally {
    rmSync(racine, { recursive: true, force: true });
  }
});
