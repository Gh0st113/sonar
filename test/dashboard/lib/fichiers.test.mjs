// Tests de lib/fichiers.mjs : écriture atomique et verrou exclusif du dossier de données.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  NOM_VERROU, acquerirVerrou, avecVerrou, ecrireAtomique, estProcessusVivant,
} from '../../../plugin/dashboard/lib/fichiers.mjs';

test('ecrireAtomique : écrit le contenu complet sans laisser de fichier temporaire', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-atom-'));
  try {
    const cible = join(dossier, 'donnees.json');
    ecrireAtomique(cible, '{"ok":1}');
    ecrireAtomique(cible, '{"ok":2}');
    assert.equal(readFileSync(cible, 'utf8'), '{"ok":2}');
    assert.deepEqual(readdirSync(dossier), ['donnees.json']);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('avecVerrou : refuse un second acquéreur tant que le processus est vivant, puis libère dans finally', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-lock-'));
  try {
    await assert.rejects(
      avecVerrou(dossier, async () => {
        const verrou = JSON.parse(readFileSync(join(dossier, NOM_VERROU), 'utf8'));
        assert.equal(verrou.pid, process.pid);
        assert.ok(Number.isFinite(Date.parse(verrou.creeLe)));
        assert.throws(() => acquerirVerrou(dossier), err => err.code === 'EVERROU');
        throw new Error('échec simulé');
      }),
      /échec simulé/,
    );
    assert.equal(existsSync(join(dossier, NOM_VERROU)), false);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('avecVerrou : attenteMs patiente jusqu\'à la libération, et échoue une fois le délai passé', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-lock-'));
  try {
    const liberer = acquerirVerrou(dossier);
    await assert.rejects(avecVerrou(dossier, () => 'jamais', { attenteMs: 150 }), { code: 'EVERROU' });
    setTimeout(liberer, 150);
    assert.equal(await avecVerrou(dossier, () => 'fait', { attenteMs: 10_000 }), 'fait');
    assert.equal(existsSync(join(dossier, NOM_VERROU)), false);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('acquerirVerrou : récupère un verrou périmé (PID mort, expiré ou corrompu)', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-stale-'));
  try {
    const cheminVerrou = join(dossier, NOM_VERROU);

    // 1) PID d'un processus fils déjà terminé
    const mort = spawnSync(process.execPath, ['-e', ''], { stdio: 'ignore' });
    assert.ok(mort.pid > 0);
    assert.equal(estProcessusVivant(mort.pid), false);
    writeFileSync(cheminVerrou, JSON.stringify({ pid: mort.pid, creeLe: new Date().toISOString(), jeton: 'vieux' }));
    const lib1 = acquerirVerrou(dossier);
    const courant = JSON.parse(readFileSync(cheminVerrou, 'utf8'));
    assert.equal(courant.pid, process.pid);
    lib1();
    assert.equal(existsSync(cheminVerrou), false);

    // 2) PID vivant mais horodatage expiré (simule une réattribution d'OS)
    const passe = new Date(Date.now() - 10_000).toISOString();
    writeFileSync(cheminVerrou, JSON.stringify({ pid: process.pid, creeLe: passe, jeton: 'expire' }));
    const lib2 = acquerirVerrou(dossier, { ageMaxMs: 1000 });
    lib2();
    assert.equal(existsSync(cheminVerrou), false);

    // 3) Verrou vide ou corrompu tout juste créé (fenêtre d'écriture wx) : refusé en EVERROU
    writeFileSync(cheminVerrou, '');
    assert.throws(() => acquerirVerrou(dossier), err => err.code === 'EVERROU');

    // 4) Verrou corrompu ancien (mtime > délai de grâce) : récupéré proprement
    writeFileSync(cheminVerrou, '{pas-du-json');
    const passeCorrompu = new Date(Date.now() - 10_000);
    utimesSync(cheminVerrou, passeCorrompu, passeCorrompu);
    const lib3 = acquerirVerrou(dossier);
    lib3();
    assert.equal(existsSync(cheminVerrou), false);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('liberer : un ancien détenteur ne supprime pas le verrou repris par un autre', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-jeton-'));
  try {
    const cheminVerrou = join(dossier, NOM_VERROU);
    const libererAncien = acquerirVerrou(dossier);
    writeFileSync(cheminVerrou, JSON.stringify({ pid: process.pid, creeLe: new Date().toISOString(), jeton: 'autre' }));
    libererAncien();
    assert.equal(existsSync(cheminVerrou), true);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});
