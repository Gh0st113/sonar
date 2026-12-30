// Contenu du paquet npm : `files` de package.json est une liste blanche tenue à la main. Un module oublié donne un
// paquet cassé alors que le clone marche (le clone a tous les fichiers) : ces tests le voient avant la publication.
// Lancer : node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSETS_STATIQUES } from '../../plugin/dashboard/lib/serveur.mjs';

const ici = fileURLToPath(new URL('../../plugin/dashboard', import.meta.url));
const paquet = JSON.parse(readFileSync(join(ici, 'package.json'), 'utf8'));
const fichiers = new Set(paquet.files);
const versPosix = chemin => chemin.split('\\').join('/');

// Imports relatifs statiques (`from './x.mjs'`), à effet de bord (`import './x.mjs'`), dynamiques
// (`import('./x.mjs')`), fichiers à la racine du paquet (`ici` / `dossierCode`) lus ou lancés par `join(...)` et
// scripts lancés par nom dans cli.mjs. Commentaires retirés pour ignorer les exemples cités en documentation.
function dependances(fichier) {
  const code = readFileSync(join(ici, fichier), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  const motif = /(?:from\s+|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
  const relatifs = [...code.matchAll(motif)].map(m => versPosix(normalize(join(dirname(fichier), m[1]))));
  const racines = [...code.matchAll(/join\(\s*(?:ici|dossierCode)\s*,\s*['"]([\w./-]+\.(?:mjs|js|json))['"]\s*\)/g)]
    .map(m => versPosix(normalize(m[1])));
  if (fichier === 'cli.mjs') racines.push(...[...code.matchAll(/'([\w-]+\.mjs)'/g)].map(m => m[1]));
  return [...relatifs, ...racines];
}

test('paquet : chaque fichier atteint depuis la commande conso-tokens est dans files', () => {
  const vus = new Set();
  const aVoir = [paquet.bin['conso-tokens']];
  while (aVoir.length) {
    const fichier = aVoir.pop();
    if (vus.has(fichier)) continue;
    vus.add(fichier);
    // Tout fichier atteint est vérifié (tarifs.json compris) ; seuls les modules JS sont lus pour aller plus loin.
    if (fichier.endsWith('.mjs') || fichier.endsWith('.js')) aVoir.push(...dependances(fichier));
  }
  const manquants = [...vus].filter(f => !fichiers.has(f));
  assert.deepEqual(manquants, [], `à ajouter à files dans package.json : ${manquants.join(', ')}`);
});

test('paquet : chaque module de lib/ (hors tests), sous-dossiers compris, est dans files', () => {
  const modules = readdirSync(join(ici, 'lib'), { recursive: true }).map(versPosix)
    .filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs'));
  const manquants = modules.map(f => `lib/${f}`).filter(f => !fichiers.has(f));
  assert.deepEqual(manquants, [], `à ajouter à files dans package.json : ${manquants.join(', ')}`);
});

test('paquet : la page et chaque fichier servi par le serveur sont dans files et couvrent le graphe de page/', () => {
  const servis = new Set([...ASSETS_STATIQUES.values()].map(a => versPosix(a.fichier)));
  const html = readFileSync(join(ici, 'page/index.html'), 'utf8');
  const initiaux = [...html.matchAll(/\b(?:href|src)="([^"#?:]+)"/g)].map(m => versPosix(normalize(m[1])));
  const atteints = new Set();
  const aVoir = [...initiaux];
  while (aVoir.length) {
    const rel = aVoir.pop();
    if (atteints.has(rel)) continue;
    atteints.add(rel);
    if (rel.endsWith('.js') && !rel.startsWith('vendor/')) {
      aVoir.push(...dependances(`page/${rel}`).map(c => c.replace(/^page\//, '')));
    }
  }
  const nonServis = [...atteints].filter(rel => !servis.has(rel));
  assert.deepEqual(nonServis, [], `à ajouter à ASSETS_STATIQUES dans lib/serveur.mjs : ${nonServis.join(', ')}`);

  const page = ['page/index.html', ...[...servis].map(f => `page/${f}`)];
  const manquants = page.filter(f => !fichiers.has(f));
  assert.deepEqual(manquants, [], `à ajouter à files dans package.json : ${manquants.join(', ')}`);
});

test('paquet : chaque entrée de files existe (pas de nom périmé)', () => {
  const absents = paquet.files.filter(f => !existsSync(join(ici, f)));
  assert.deepEqual(absents, [], `entrées de files sans fichier : ${absents.join(', ')}`);
});
