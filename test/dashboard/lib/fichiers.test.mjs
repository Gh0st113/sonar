// Tests de lib/fichiers.mjs : écriture atomique et verrou exclusif du dossier de données.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, utimesSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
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

test('liberer : renomme le verrou pour permettre une réacquisition immédiate même si un lecteur est ouvert', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-fin-'));
  try {
    const cheminVerrou = join(dossier, NOM_VERROU);
    const libererPremier = acquerirVerrou(dossier);
    let libererSecond;
    const descripteur = openSync(cheminVerrou, 'r');
    try {
      libererPremier();
      libererSecond = acquerirVerrou(dossier);
    } finally {
      closeSync(descripteur);
    }
    libererSecond();
    assert.deepEqual(readdirSync(dossier), []);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('avecVerrou : rejette immédiatement en EISDIR si .agreger.lock est un sous-dossier', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-eisdir-'));
  try {
    mkdirSync(join(dossier, NOM_VERROU));
    const debut = Date.now();
    await assert.rejects(
      avecVerrou(dossier, () => 'jamais', { attenteMs: 5_000 }),
      err => err.code === 'EISDIR',
    );
    assert.ok(Date.now() - debut < 1000);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('avecVerrou : rejette immédiatement en EACCES sur dossier POSIX non inscriptible', {
  skip: process.platform === 'win32' || process.getuid?.() === 0,
}, async () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-ro-posix-'));
  const dossierLectureSeule = join(base, 'ro');
  try {
    mkdirSync(dossierLectureSeule);
    chmodSync(dossierLectureSeule, 0o555);
    const debut = Date.now();
    await assert.rejects(
      avecVerrou(dossierLectureSeule, () => 'jamais', { attenteMs: 5_000 }),
      err => err.code === 'EACCES',
    );
    assert.ok(Date.now() - debut < 1000);
  } finally {
    try {
      chmodSync(dossierLectureSeule, 0o700);
    } catch { /* nettoyage au mieux */ }
    rmSync(base, { recursive: true, force: true });
  }
});

test('avecVerrou : rejette immédiatement en EPERM/EACCES sur dossier Windows non inscriptible', {
  skip: process.platform !== 'win32',
}, async t => {
  const base = mkdtempSync(join(tmpdir(), 'conso-ro-win-'));
  const dossierLectureSeule = join(base, 'ro');
  try {
    mkdirSync(dossierLectureSeule);
    execFileSync('icacls', [dossierLectureSeule, '/deny', '*S-1-1-0:(WD,AD)'], { stdio: 'ignore' });
    const temoin = join(dossierLectureSeule, 'temoin.tmp');
    let ecritureRefusee = false;
    try {
      writeFileSync(temoin, 'x');
    } catch {
      ecritureRefusee = true;
    }
    if (!ecritureRefusee) {
      t.skip('ACL icacls sans effet sur ce système de fichiers');
      return;
    }
    const debut = Date.now();
    await assert.rejects(
      avecVerrou(dossierLectureSeule, () => 'jamais', { attenteMs: 5_000 }),
      err => err.code === 'EPERM' || err.code === 'EACCES',
    );
    assert.ok(Date.now() - debut < 1000);
  } finally {
    try {
      execFileSync('icacls', [dossierLectureSeule, '/reset'], { stdio: 'ignore' });
    } catch { /* nettoyage au mieux */ }
    rmSync(base, { recursive: true, force: true });
  }
});

test('avecVerrou : gère STATUS_DELETE_PENDING sur Windows puis acquiert à la fermeture du dernier descripteur', {
  skip: process.platform !== 'win32',
}, async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-delpend-'));
  const cheminVerrou = join(dossier, NOM_VERROU);
  // Ouvre le verrou en DeleteOnClose + un lecteur concurrent, puis ferme le premier flux : NTFS laisse l'entrée en
  // STATUS_DELETE_PENDING jusqu'à la fermeture du second flux (déclenchée par la fermeture de stdin).
  const script = [
    "$partage = [System.IO.FileShare]'ReadWrite, Delete'",
    '$suppression = $null',
    '$lecteur = $null',
    'try {',
    '  $suppression = [System.IO.FileStream]::new('
      + '$env:CHEMIN_VERROU, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::ReadWrite,'
      + ' $partage, 4096, [System.IO.FileOptions]::DeleteOnClose)',
    '  $lecteur = [System.IO.FileStream]::new('
      + '$env:CHEMIN_VERROU, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, $partage)',
    '  $suppression.Close()',
    "  [Console]::Out.WriteLine('PRET')",
    '  [Console]::Out.Flush()',
    '  $null = [Console]::In.ReadLine()',
    '} finally {',
    '  if ($lecteur) { $lecteur.Dispose() }',
    '  if ($suppression) { $suppression.Dispose() }',
    '}',
  ].join('\n');
  let enfant;
  let sortieEnfant;
  let minuteur;
  try {
    enfant = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, CHEMIN_VERROU: cheminVerrou },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    enfant.stdin.on('error', () => {});
    sortieEnfant = new Promise(resolve => {
      enfant.once('close', resolve);
      enfant.once('error', resolve);
    });
    await new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      const delai = setTimeout(() => {
        reject(new Error(`délai dépassé avant PRET (stderr: ${stderr.trim()})`));
      }, 15_000);
      const terminer = fn => {
        clearTimeout(delai);
        enfant.stdout.off('data', surStdout);
        enfant.stderr.off('data', surStderr);
        enfant.off('error', surErreur);
        enfant.off('exit', surSortie);
        fn();
      };
      const surStdout = morceau => {
        stdout += morceau;
        if (/\bPRET\b/.test(stdout)) terminer(resolve);
      };
      const surStderr = morceau => { stderr += morceau; };
      const surErreur = err => terminer(() => reject(err));
      const surSortie = (code, signal) => terminer(() => {
        reject(new Error(`powershell terminé avant PRET (code=${code}, signal=${signal}, stderr=${stderr.trim()})`));
      });
      enfant.stdout.setEncoding('utf8');
      enfant.stderr.setEncoding('utf8');
      enfant.stdout.on('data', surStdout);
      enfant.stderr.on('data', surStderr);
      enfant.once('error', surErreur);
      enfant.once('exit', surSortie);
    });

    // Précondition noyau : NTFS renvoie STATUS_DELETE_PENDING, traduit en EPERM sur open('wx')
    assert.throws(() => closeSync(openSync(cheminVerrou, 'wx')), { code: 'EPERM' });
    // acquerirVerrou détecte verrouEnSuppression() === true et convertit EPERM en EVERROU
    assert.throws(() => acquerirVerrou(dossier), { code: 'EVERROU' });

    minuteur = setTimeout(() => {
      if (!enfant.stdin.writableEnded) enfant.stdin.end();
    }, 120);
    assert.equal(await avecVerrou(dossier, () => 'acquis', { attenteMs: 5_000 }), 'acquis');
    assert.equal(existsSync(cheminVerrou), false);
  } finally {
    if (minuteur) clearTimeout(minuteur);
    if (enfant) {
      if (!enfant.stdin.writableEnded) enfant.stdin.end();
      if (enfant.exitCode === null && enfant.signalCode === null) {
        const limite = setTimeout(() => {
          try { enfant.kill(); } catch { /* déjà arrêté */ }
        }, 3_000);
        try {
          await sortieEnfant;
        } finally {
          clearTimeout(limite);
        }
      } else {
        await sortieEnfant;
      }
    }
    rmSync(dossier, { recursive: true, force: true });
  }
});
