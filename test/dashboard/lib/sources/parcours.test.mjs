// Tests du parcours commun aux sources (parcours.mjs) avec un lecteur factice : aucun format de journal supposé.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { enregistrer, parcourir } from '../../../../plugin/dashboard/lib/sources/parcours.mjs';

test('parcourir : transmet l’entrée au lecteur, saute l’inchangé, isole un échec et purge l’absent', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-parcours-'));
  const consoleErreur = console.error;
  const alertes = [];
  console.error = (...args) => alertes.push(args.join(' '));
  try {
    const [a, b] = ['a.jsonl', 'b.jsonl'].map(nom => join(dossier, nom));
    // Date ancienne : hors de la garde de ±2 s, le fichier est mis en cache dès le premier passage
    const ecrire = (f, contenu, t) => { writeFileSync(f, contenu); utimesSync(f, t, t); };
    ecrire(a, 'un', 1000);
    ecrire(b, 'deux', 1000);
    const index = new Map();
    const lus = [];
    const lecteur = async entree => {
      lus.push(entree.etiquette);
      if (entree.etiquette === 'casse') throw new Error('panne');
      return { lignes: 2, illisibles: 1, modifiee: false };
    };
    const entrees = [{ f: a, etiquette: 'A' }, { f: b, etiquette: 'B' }];

    assert.deepEqual(await parcourir(entrees, index, lecteur), {
      lignes: 4, illisibles: 2, fichiersEnEchec: 0, modifiee: true, fichiersRelus: 2,
    });
    const { size: taille, mtimeMs } = statSync(a);
    assert.deepEqual(index.get(resolve(a)), { taille, mtimeMs, lignes: 2, illisibles: 1 });

    // Rien n'a changé : aucune lecture, mêmes totaux, archive à ne pas réécrire
    assert.deepEqual(await parcourir(entrees, index, lecteur), {
      lignes: 4, illisibles: 2, fichiersEnEchec: 0, modifiee: false, fichiersRelus: 0,
    });
    await parcourir(entrees, index, lecteur, { complet: true });
    assert.deepEqual(lus, ['A', 'B', 'A', 'B']);

    // Lecteur en panne sur l'un, fichier supprimé pour l'autre : les deux quittent l'index, le passage va au bout
    ecrire(a, 'plus long', 2000);
    unlinkSync(b);
    const bilan = await parcourir([{ f: a, etiquette: 'casse' }], index, lecteur);
    assert.deepEqual(bilan, { lignes: 0, illisibles: 0, fichiersEnEchec: 1, modifiee: true, fichiersRelus: 0 });
    assert.equal(index.size, 0);
    assert.equal(alertes.length, 1);
    assert.match(alertes[0], /ATTENTION.*panne/);
  } finally {
    console.error = consoleErreur;
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('enregistrer : vrai seulement si la valeur change', () => {
  const map = new Map();
  assert.equal(enregistrer(map, 'k', { n: 1, d: { x: 1 } }), true);
  assert.equal(enregistrer(map, 'k', { d: { x: 1 }, n: 1 }), false);
  assert.equal(enregistrer(map, 'k', { n: 1, d: { x: 2 } }), true);
  assert.deepEqual(map.get('k'), { n: 1, d: { x: 2 } });
});
