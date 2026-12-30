// Tests de maj-tarifs.mjs (13/11) : node --test maj-tarifs.test.mjs
// Partent d'une copie de la page Pricing (tests-pricing-20261113.md), puis la cassent d'une seule façon par test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DELAI_TELECHARGEMENT_MS, lireTarifs, majTarifs, telechargerPage } from '../../plugin/dashboard/maj-tarifs.mjs';
import { chargerTarifs, couts } from '../../plugin/dashboard/lib/tarifs.mjs';

const page = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'tests-pricing-20261113.md'), 'utf8');
const ligne = nom => page.split('\n').find(l => l.startsWith(`| Claude ${nom} `));

test('page réelle : tarifs des modèles utilisés et palier Haiku 5.5', () => {
  const { tarifs, paliers } = lireTarifs(page);
  assert.deepEqual(tarifs['Opus 5.5'], [4, 20, 0.2]);
  assert.deepEqual(tarifs['Sonnet 5.5'], [2, 10, 0.1]);
  assert.deepEqual(tarifs['Fable 5.2'], [8, 40, 0.2]);
  assert.deepEqual(tarifs['Opus 4.6'], [5, 25, 0.5]);
  assert.deepEqual(tarifs['Haiku 5.5'], [0.1, 0.5, 0.01]);       // ligne « up to » = tarif de base
  assert.deepEqual(paliers['Haiku 5.5'], { seuil: 100000, tarif: [0.5, 2.5, 0.05] });
  assert.equal(tarifs['Opus 4.1'][0], 15);                        // nom « (retired, …) » nettoyé
});

test('colonnes réordonnées : lues par en-tête, mêmes prix', () => {
  const echange = l => { const c = l.split('|'); [c[2], c[6]] = [c[6], c[2]]; return c.join('|'); };
  const lignes = page.split('\n'), i = lignes.findIndex(l => l.startsWith('| Model'));
  let j = i; while (lignes[j]?.startsWith('|')) { lignes[j] = echange(lignes[j]); j++; }
  assert.deepEqual(lireTarifs(lignes.join('\n')).tarifs['Opus 5.5'], [4, 20, 0.2]);
});

test('colonne inconnue : refus', () => {
  assert.throws(() => lireTarifs(page.replace('| Output tokens', '| Output tokens (batch)').replace('Output tokens (batch)', 'Sortie')), /colonne inconnue/);
});

test('écriture cache hors 1,25 × / 2 × : refus', () => {
  const l = ligne('Opus 5.5');
  assert.throws(() => lireTarifs(page.replace(l, l.replace('$8 / MTok', '$6 / MTok'))), /écriture cache/);
});

test('palier écrit autrement (« over 100K ») : refus, pas d’écrasement du tarif de base', () => {
  const l = ligne('Haiku 5.5 (for prompts over');
  assert.throws(() => lireTarifs(page.replace(l, l.replace('100,000', '100K'))), /palier non reconnu/);
});

test('prix illisible : refus', () => {
  const l = ligne('Sonnet 5.5');
  assert.throws(() => lireTarifs(page.replace(l, l.replace('$10 / MTok', 'TBD'))), /prix illisible/);
});

test('modèle en double : refus', () => {
  const l = ligne('Opus 4.8');
  assert.throws(() => lireTarifs(page.replace(l, l + '\n' + l)), /en double/);
});

test('note <sup> dans le nom : nettoyée', () => {
  const l = ligne('Opus 4.7');
  assert.deepEqual(lireTarifs(page.replace(l, l.replace('Claude Opus 4.7', 'Claude Opus 4.7<sup>4</sup>'))).tarifs['Opus 4.7'], [5, 25, 0.5]);
});

test('section absente : refus', () => {
  assert.throws(() => lireTarifs(page.replace('## Model pricing', '## Prices')), /introuvable/);
});

test('délai dépassé : message français clair sans écraser tarifs.json existant', async () => {
  assert.equal(DELAI_TELECHARGEMENT_MS, 15_000);
  const dossier = mkdtempSync(join(tmpdir(), 'conso-tarifs-timeout-'));
  const fichierTarifs = join(dossier, 'tarifs.json');
  const contenuInitial = JSON.stringify({ tarifs: { 'Opus 5.5': [99, 99, 99] } });
  writeFileSync(fichierTarifs, contenuInitial);

  // Serveur local silencieux pour déclencher AbortSignal.timeout sans attendre 15 s.
  const srv = http.createServer((_req, _res) => {});
  try {
    await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
    const { port } = srv.address();
    await assert.rejects(
      () => majTarifs({ dossier, url: `http://127.0.0.1:${port}/pricing.md`, delaiMs: 30 }),
      /délai de téléchargement dépassé.*page Pricing/i,
    );
    assert.equal(readFileSync(fichierTarifs, 'utf8'), contenuInitial);
  } finally {
    srv.closeAllConnections?.();
    await new Promise(resolve => srv.close(resolve));
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('telechargerPage et CLI : erreur HTTP et page introuvable sortent en code 1 sans écraser', async () => {
  await assert.rejects(
    () => telechargerPage('https://exemple.invalide/pricing.md', {
      delaiMs: 100,
      recuperer: async () => ({ ok: false, status: 503 }),
    }),
    /page Pricing : HTTP 503/,
  );

  const dossier = mkdtempSync(join(tmpdir(), 'conso-tarifs-cli-'));
  const fichierTarifs = join(dossier, 'tarifs.json');
  const contenuInitial = JSON.stringify({ tarifs: { 'Opus 5.5': [99, 99, 99] } });
  writeFileSync(fichierTarifs, contenuInitial);
  try {
    const script = fileURLToPath(new URL('../../plugin/dashboard/maj-tarifs.mjs', import.meta.url));
    const r = spawnSync(
      process.execPath,
      [script, '--page', join(dossier, 'absent.md')],
      { env: { ...process.env, CONSO_TOKENS_DIR: dossier }, encoding: 'utf8' },
    );
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^conso-tokens prices : fichier introuvable/);
    assert.equal(readFileSync(fichierTarifs, 'utf8'), contenuInitial);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('modèle retiré (#208) : tarif de base et palier long contexte gardés et facturés', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-tarifs-208-'));
  const fichierPage = join(dossier, 'pricing.md');
  const fichierTarifs = join(dossier, 'tarifs.json');
  const pageSansHaiku55 = page.split('\n')
    .filter(l => !l.startsWith('| Claude Haiku 5.5 '))
    .join('\n');
  writeFileSync(fichierPage, pageSansHaiku55);
  writeFileSync(fichierTarifs, JSON.stringify({
    tarifs: { 'Haiku 5.5': [0.1, 0.5, 0.01] },
    paliers: { 'Haiku 5.5': { seuil: 100000, tarif: [0.5, 2.5, 0.05] } },
  }));
  try {
    const res = await majTarifs({ page: fichierPage, dossier });
    assert.deepEqual(res.partis, ['Haiku 5.5']);
    assert.deepEqual(res.tarifs['Haiku 5.5'], [0.1, 0.5, 0.01]);
    assert.deepEqual(res.paliers['Haiku 5.5'], { seuil: 100000, tarif: [0.5, 2.5, 0.05] });

    const ecrit = JSON.parse(readFileSync(res.sortie, 'utf8'));
    assert.deepEqual(ecrit.tarifs['Haiku 5.5'], [0.1, 0.5, 0.01]);
    assert.deepEqual(ecrit.paliers['Haiku 5.5'], { seuil: 100000, tarif: [0.5, 2.5, 0.05] });

    const charge = chargerTarifs([res.sortie]);
    const appelHaut = {
      modele: 'Haiku 5.5', entree: 200_000, ecritureCache: 0,
      ecriture5m: 0, ecriture1h: 0, lectureCache: 0, sortie: 100_000,
    };
    // Au-delà de 100 000 jetons : 0,2 M × 0,50 $ + 0,1 M × 2,50 $ = 0,35 $ (0,07 $ au tarif de base)
    assert.equal(Math.round(couts(appelHaut, charge).cout * 100), 35);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('modèle encore sur la page sans sa ligne de palier : ancien palier retiré', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-tarifs-sans-palier-'));
  const fichierPage = join(dossier, 'pricing.md');
  const fichierTarifs = join(dossier, 'tarifs.json');
  const pageSansPalier = page.split('\n')
    .filter(l => !l.startsWith('| Claude Haiku 5.5 (for prompts over'))
    .join('\n');
  writeFileSync(fichierPage, pageSansPalier);
  writeFileSync(fichierTarifs, JSON.stringify({
    tarifs: { 'Haiku 5.5': [0.1, 0.5, 0.01] },
    paliers: { 'Haiku 5.5': { seuil: 100000, tarif: [0.5, 2.5, 0.05] } },
  }));
  try {
    const res = await majTarifs({ page: fichierPage, dossier });
    assert.deepEqual(res.partis, []);
    assert.deepEqual(res.tarifs['Haiku 5.5'], [0.1, 0.5, 0.01]);
    assert.equal(res.paliers['Haiku 5.5'], undefined);

    const ecrit = JSON.parse(readFileSync(res.sortie, 'utf8'));
    assert.equal(ecrit.paliers['Haiku 5.5'], undefined);

    const charge = chargerTarifs([res.sortie]);
    const appelHaut = {
      modele: 'Haiku 5.5', entree: 200_000, ecritureCache: 0,
      ecriture5m: 0, ecriture1h: 0, lectureCache: 0, sortie: 100_000,
    };
    // Sans palier, même au-delà de 100 000 jetons : tarif de base = 0,07 $
    assert.equal(Math.round(couts(appelHaut, charge).cout * 100), 7);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('modèle retiré avec palier ou tarif invalide dans ancien fichier : filtré sans planter la CLI', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-tarifs-invalides-'));
  const fichierPage = join(dossier, 'pricing.md');
  const fichierTarifs = join(dossier, 'tarifs.json');
  writeFileSync(fichierPage, page);
  writeFileSync(fichierTarifs, JSON.stringify({
    tarifs: {
      'Ancien A': [1, 5, 0.1],
      'Ancien B': [2, 10, 0.2],
      'Ancien C': [3, 15, 0.3],
      'Tarif Casse': [1, 2],
      'Tarif Nul': null,
      'Tarif Negatif': [-1, 5, 0.1],
    },
    paliers: {
      'Ancien A': { seuil: 0, tarif: [5, 25, 0.5] },
      'Ancien B': { seuil: 100000, tarif: [5, 25] },
      'Ancien C': null,
      'Tarif Casse': { seuil: 100000, tarif: [5, 25, 0.5] },
      'Tarif Nul': { seuil: 100000, tarif: [5, 25, 0.5] },
    },
  }));
  try {
    const res = await majTarifs({ page: fichierPage, dossier });
    assert.deepEqual(res.partis, ['Ancien A', 'Ancien B', 'Ancien C']);
    assert.deepEqual(res.tarifs['Ancien A'], [1, 5, 0.1]);
    assert.deepEqual(res.tarifs['Ancien B'], [2, 10, 0.2]);
    assert.deepEqual(res.tarifs['Ancien C'], [3, 15, 0.3]);
    assert.equal(res.paliers['Ancien A'], undefined);
    assert.equal(res.paliers['Ancien B'], undefined);
    assert.equal(res.paliers['Ancien C'], undefined);
    assert.equal(res.tarifs['Tarif Casse'], undefined);
    assert.equal(res.paliers['Tarif Casse'], undefined);
    assert.equal(res.tarifs['Tarif Nul'], undefined);
    assert.equal(res.paliers['Tarif Nul'], undefined);
    assert.equal(res.tarifs['Tarif Negatif'], undefined);

    // La CLI ne plante pas sur un ancien fichier contenant des entrées malformées
    writeFileSync(fichierTarifs, JSON.stringify({
      tarifs: { 'Tarif Casse': 'invalide', 'Ancien A': [1, 5, 0.1] },
      paliers: { 'Tarif Casse': { seuil: 100000, tarif: [5, 25, 0.5] } },
    }));
    const script = fileURLToPath(new URL('../../plugin/dashboard/maj-tarifs.mjs', import.meta.url));
    const r = spawnSync(
      process.execPath,
      [script, '--page', fichierPage],
      { env: { ...process.env, CONSO_TOKENS_DIR: dossier }, encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Ancien A : 1 \/ 5 \/ 0\.1/);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('non-mélange [sortie, livre] : pas de pioche dans livre si sortie objet, repli sinon', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-tarifs-repli-'));
  const fichierPage = join(dossier, 'pricing.md');
  const fichierSortie = join(dossier, 'tarifs.json');
  const fichierLivre = join(dossier, 'livre.json');
  const pageSansHaiku55 = page.split('\n')
    .filter(l => !l.startsWith('| Claude Haiku 5.5 '))
    .join('\n');
  writeFileSync(fichierPage, pageSansHaiku55);
  writeFileSync(fichierLivre, JSON.stringify({
    tarifs: { 'Haiku 5.5': [0.1, 0.5, 0.01] },
    paliers: { 'Haiku 5.5': { seuil: 100000, tarif: [0.5, 2.5, 0.05] } },
  }));
  try {
    // Sortie absente : repli sur livre pour tarifs et paliers
    const absent = await majTarifs({ page: fichierPage, dossier, livre: fichierLivre });
    assert.deepEqual(absent.partis, ['Haiku 5.5']);
    assert.deepEqual(absent.tarifs['Haiku 5.5'], [0.1, 0.5, 0.01]);
    assert.deepEqual(absent.paliers['Haiku 5.5'], { seuil: 100000, tarif: [0.5, 2.5, 0.05] });

    // Sortie objet valide sans palier : ne pioche pas le palier dans livre
    writeFileSync(fichierSortie, JSON.stringify({
      tarifs: { 'Haiku 5.5': [0.2, 1, 0.02] },
    }));
    const sansMelange = await majTarifs({ page: fichierPage, dossier, livre: fichierLivre });
    assert.deepEqual(sansMelange.tarifs['Haiku 5.5'], [0.2, 1, 0.02]);
    assert.equal(sansMelange.paliers['Haiku 5.5'], undefined);

    // Sortie corrompue, null ou tableau : repli sur livre pour tarifs ET paliers
    for (const brut of ['{invalide', 'null', '[]']) {
      writeFileSync(fichierSortie, brut);
      const repli = await majTarifs({ page: fichierPage, dossier, livre: fichierLivre });
      assert.deepEqual(repli.partis, ['Haiku 5.5'], `brut=${brut}`);
      assert.deepEqual(repli.tarifs['Haiku 5.5'], [0.1, 0.5, 0.01], `brut=${brut}`);
      assert.deepEqual(repli.paliers['Haiku 5.5'], { seuil: 100000, tarif: [0.5, 2.5, 0.05] }, `brut=${brut}`);
    }
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});
