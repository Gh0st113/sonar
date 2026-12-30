// Tests du tableau de bord lancé depuis un clone de sonar (plugin/dashboard) : dossier de base, option --sonar et
// garde-fou des données. Le code est copié dans un faux dépôt, avec un faux dossier personnel : rien n'est lu ni écrit
// ailleurs. Lancer : node --test
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const CODE = fileURLToPath(new URL('../../plugin/dashboard', import.meta.url));
const PAGE_TARIFS = fileURLToPath(new URL('./tests-pricing-20261113.md', import.meta.url));
// Données locales éventuelles : jamais copiées
const PERSONNELS = /^(?:data|donnees|config\.local\.json.*|releves\.json|readings\.json)$/;
// Chemin réel : le dossier temporaire peut être un lien (macOS) ou un nom court (Windows), que Node résout pour le code
const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'conso-clone-')));
after(() => rmSync(base, { recursive: true, force: true }));

let rang = 0;
// Un dépôt neuf par test : { racine, ici, maison, lancer(script, args, env) }
function fauxDepot({ git = true } = {}) {
  const dossier = join(base, String(rang++));
  const racine = join(dossier, 'sonar');
  const ici = join(racine, 'plugin', 'dashboard');
  const maison = join(dossier, 'maison');
  const journaux = join(maison, '.claude', 'projects', 'C--projet');
  mkdirSync(journaux, { recursive: true });
  writeFileSync(join(journaux, 's1.jsonl'), `${JSON.stringify({
    type: 'assistant',
    timestamp: '2026-11-15T10:00:00.000Z',
    message: { id: 'msg_clone', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 20 } },
  })}\n`);
  cpSync(CODE, ici, { recursive: true, filter: f => !PERSONNELS.test(relative(CODE, f)) });
  mkdirSync(join(racine, 'plugin', '.claude-plugin'));
  writeFileSync(join(racine, 'plugin', '.claude-plugin', 'plugin.json'), '{}');
  // Un worktree a un fichier .git : la présence suffit
  if (git) writeFileSync(join(racine, '.git'), 'gitdir: absent\n');
  const env = { ...process.env, HOME: maison, USERPROFILE: maison };
  for (const nom of ['CONSO_TOKENS_DIR', 'CONSO_TOKENS_SONAR', 'CONSO_TOKENS_ANTIGRAVITY', 'CLAUDE_CONFIG_DIR'])
    delete env[nom];
  const lancer = (script, args = [], plus = {}) => spawnSync(process.execPath, [join(ici, script), ...args],
    { cwd: dossier, env: { ...env, ...plus }, encoding: 'utf8' });
  return { racine, ici, maison, lancer };
}
const archive = dossier => join(dossier, 'archive-appels.json');

test('clone : update lit et garde l’archive de plugin/dashboard/data, sans toucher à ~/.conso-tokens', () => {
  const { ici, maison, lancer } = fauxDepot();
  const r = lancer('cli.mjs', ['update']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(archive(join(ici, 'data'))));
  assert.ok(existsSync(join(ici, 'data', 'dashboard.html')));
  assert.equal(existsSync(join(maison, '.conso-tokens')), false);
  // Le premier passage prévient, sans proposer de copier tarifs.json par-dessus celui que git suit
  assert.match(r.stdout, /nouvelle archive des compteurs/);
  assert.doesNotMatch(r.stdout, /tarifs\.json/);
  assert.doesNotMatch(lancer('cli.mjs', ['update']).stdout, /nouvelle archive/);
});

test('plugin installé (sans .git) : toujours ~/.conso-tokens', () => {
  const { ici, maison, lancer } = fauxDepot({ git: false });
  const r = lancer('cli.mjs', ['update']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(archive(join(maison, '.conso-tokens', 'data'))));
  assert.equal(existsSync(join(ici, 'data')), false);
  assert.match(r.stdout, /tarifs\.json/);
});

test('clone : update --sonar garde ~/.conso-tokens pour agreger et exporter, malgré chaque indice de clone', () => {
  const { ici, maison, lancer } = fauxDepot();
  // Config du clone volontairement fausse : la lire arrêterait tout
  writeFileSync(join(ici, 'config.local.json'), 'illisible');
  mkdirSync(join(ici, 'donnees'));
  const r = lancer('cli.mjs', ['update', '--sonar', '--full']);
  assert.equal(r.status, 0, r.stderr);
  const donnees = join(maison, '.conso-tokens', 'data');
  assert.ok(existsSync(archive(donnees)));
  assert.ok(existsSync(join(donnees, 'dashboard.html')));
  assert.equal(existsSync(archive(join(ici, 'donnees'))), false);
});

test('clone : chaque première archive signale celle de l’autre lancement, une fois', () => {
  const { ici, maison, lancer } = fauxDepot();
  assert.doesNotMatch(lancer('cli.mjs', ['update', '--sonar']).stdout, /autre archive/);
  const r = lancer('cli.mjs', ['update']);
  assert.ok(r.stdout.includes(`une autre archive existe dans ${join(maison, '.conso-tokens', 'data')}`), r.stdout);
  assert.doesNotMatch(lancer('cli.mjs', ['update']).stdout, /autre archive/);
  rmSync(join(maison, '.conso-tokens'), { recursive: true });
  const parSonar = lancer('cli.mjs', ['update', '--sonar']);
  assert.ok(parSonar.stdout.includes(`une autre archive existe dans ${join(ici, 'data')}`), parSonar.stdout);
});

test('--sonar : réservé à update, une seule fois ; CONSO_TOKENS_DIR reste prioritaire', () => {
  const { maison, lancer } = fauxDepot();
  for (const args of [['aggregate', '--sonar'], ['export', '--sonar'], ['prices', '--sonar'], ['page', '--sonar'],
    ['update', '--sonar', '--sonar']]) {
    const r = lancer('cli.mjs', args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /option inconnue « --sonar »/);
  }
  const ailleurs = join(maison, 'ailleurs');
  assert.equal(lancer('cli.mjs', ['update']).status, 0);
  const force = lancer('cli.mjs', ['update', '--sonar'], { CONSO_TOKENS_DIR: ailleurs });
  assert.equal(force.status, 0, force.stderr);
  assert.doesNotMatch(force.stdout, /autre archive/);
  assert.ok(existsSync(archive(join(ailleurs, 'data'))));
  assert.equal(existsSync(join(maison, '.conso-tokens')), false);
});

test('garde-fou : dans le dépôt, dataDir seulement dans data/ ou donnees/ du tableau de bord', () => {
  const { racine, ici, maison, lancer } = fauxDepot();
  const essayer = dataDir => {
    writeFileSync(join(ici, 'config.local.json'), JSON.stringify({ dataDir }));
    return lancer('cli.mjs', ['update']);
  };
  for (const permis of ['data', './donnees', 'data/pc1', join(maison, 'conso'), '../../../hors-depot'])
    assert.equal(essayer(permis).status, 0, permis);
  for (const refuse of ['../data', '../../data', './autre', '.', '..', '../..', '../core', join(racine, 'docs')]) {
    const r = essayer(refuse);
    assert.notEqual(r.status, 0, refuse);
    assert.match(r.stderr, /dataDir \(ou dossierDonnees\).*dans le dépôt sonar/, refuse);
    assert.ok(r.stderr.includes(`Un chemin relatif part de ${ici}`), r.stderr);
  }
  for (const d of [join(racine, 'data'), join(racine, 'plugin', 'data'), join(ici, 'autre'), join(racine, 'docs')])
    assert.equal(existsSync(d), false, d);
});

test('garde-fou : un lien, une autre casse ou un nom avec « : » ne le contournent pas', () => {
  const { racine, ici, maison, lancer } = fauxDepot();
  // Jonction sous Windows : aucun droit particulier, contrairement à un lien symbolique
  const lien = join(maison, 'lien');
  symlinkSync(racine, lien, 'junction');
  const refuses = [lien, join(lien, 'conso', 'neuf'), join(lien, 'docs')];
  // Même dossier pour le disque ? Vrai sous Windows, et sous macOS par défaut
  const majuscules = racine.toUpperCase();
  if (existsSync(majuscules)) refuses.push(join(majuscules, 'conso'));
  if (process.platform !== 'win32') refuses.push(join(racine, 'c:conso'));
  for (const refuse of refuses) for (const args of [['update'], ['prices', '--page', PAGE_TARIFS]]) {
    const r = lancer('cli.mjs', args, { CONSO_TOKENS_DIR: refuse });
    assert.notEqual(r.status, 0, `${args[0]} ${refuse}`);
    assert.match(r.stderr, /CONSO_TOKENS_DIR .*dans le dépôt sonar/);
  }
  for (const nom of ['data', 'tarifs.json', 'conso', 'docs', 'c:conso'])
    assert.equal(existsSync(join(racine, nom)), false, nom);
  // Par le lien aussi, data/ du tableau de bord reste permis ; un data/ placé ailleurs par un lien l'est également
  assert.equal(lancer('cli.mjs', ['update'], { CONSO_TOKENS_DIR: join(lien, 'plugin', 'dashboard') }).status, 0);
  rmSync(join(ici, 'data'), { recursive: true });
  const ailleurs = join(maison, 'ailleurs');
  mkdirSync(ailleurs);
  symlinkSync(ailleurs, join(ici, 'data'), 'junction');
  assert.equal(lancer('cli.mjs', ['update']).status, 0);
  assert.ok(existsSync(archive(ailleurs)));
});

test('garde-fou : CONSO_TOKENS_DIR dans le dépôt refusé, pour update (même par sonar) et prices', () => {
  const { racine, ici, lancer } = fauxDepot();
  const livre = readFileSync(join(ici, 'tarifs.json'), 'utf8');
  for (const refuse of [racine, join(racine, 'conso'), join(racine, 'plugin'), join(ici, 'lib')]) {
    const env = { CONSO_TOKENS_DIR: refuse };
    for (const args of [['update'], ['update', '--sonar'], ['prices', '--page', PAGE_TARIFS]]) {
      const r = lancer('cli.mjs', args, env);
      assert.notEqual(r.status, 0, `${args[0]} ${refuse}`);
      assert.match(r.stderr, /CONSO_TOKENS_DIR .*dans le dépôt sonar/);
    }
    for (const nom of ['data', 'tarifs.json']) assert.equal(existsSync(join(refuse, nom)), false);
  }
  const permis = { CONSO_TOKENS_DIR: join(ici, 'data') };
  assert.equal(lancer('cli.mjs', ['update', '--sonar'], permis).status, 0);
  assert.equal(lancer('cli.mjs', ['prices', '--page', PAGE_TARIFS], permis).status, 0);
  assert.ok(existsSync(join(ici, 'data', 'tarifs.json')));
  assert.equal(readFileSync(join(ici, 'tarifs.json'), 'utf8'), livre);
  // Sans variable, un clone met à jour son propre tarifs.json, comme avant
  assert.equal(lancer('cli.mjs', ['prices', '--page', PAGE_TARIFS]).status, 0);
  assert.notEqual(readFileSync(join(ici, 'tarifs.json'), 'utf8'), livre);
});
