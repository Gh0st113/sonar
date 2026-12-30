// Tests de lib/tarifs.mjs (#96) : repli propre sur INTEGRES / PALIERS_INTEGRES si tarifs.json est nul ou malformé.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chargerTarifs, couts, INTEGRES, PALIERS_INTEGRES } from '../../../plugin/dashboard/lib/tarifs.mjs';

const TARIFS_RACINE = new URL('../../../plugin/dashboard/tarifs.json', import.meta.url);

function avecJournalConsole(fn) {
  const origine = console.log;
  const messages = [];
  console.log = (...args) => messages.push(args.join(' '));
  try {
    return { resultat: fn(), messages };
  } finally {
    console.log = origine;
  }
}

test('chargerTarifs (#96) : tarifs.json null ou non-objet replie sans TypeError vers INTEGRES', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-tarifs-'));
  try {
    for (const brut of ['null', '[]', '"texte"', '123', '{"tarifs":null,"paliers":null}',
      '{"tarifs":123,"paliers":"bad"}']) {
      const f = join(dossier, 'tarifs.json');
      writeFileSync(f, brut);
      const { resultat, messages } = avecJournalConsole(() => chargerTarifs([f]));
      assert.deepEqual(resultat.tarifs, INTEGRES, `brut=${brut}`);
      assert.deepEqual(resultat.paliers, PALIERS_INTEGRES, `brut=${brut}`);
      assert.ok(messages.some(m => /ATTENTION/.test(m)), `avertissement attendu pour ${brut}`);
    }

    // Premier fichier nul ignoré : le second fichier valide reste utilisé
    const fNul = join(dossier, 'nul.json');
    const fOk = join(dossier, 'ok.json');
    writeFileSync(fNul, 'null');
    writeFileSync(fOk, JSON.stringify({ tarifs: { 'Opus 5.5': [9, 45, 0.9] }, paliers: {} }));
    const { resultat, messages } = avecJournalConsole(() => chargerTarifs([fNul, fOk]));
    assert.deepEqual(resultat.tarifs['Opus 5.5'], [9, 45, 0.9]);
    assert.ok(messages.some(m => /ATTENTION/.test(m)));
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('Opus 5.6 et Sonnet 5.6 (#131) : présents dans tarifs.json et INTEGRES, hérités sur ancien tarifs.json', () => {
  const livre = JSON.parse(readFileSync(TARIFS_RACINE, 'utf8'));
  assert.deepEqual(livre.tarifs['Opus 5.6'], [4, 20, 0.2]);
  assert.deepEqual(livre.tarifs['Sonnet 5.6'], [2, 10, 0.1]);
  assert.deepEqual(INTEGRES['Opus 5.6'], [4, 20, 0.2]);
  assert.deepEqual(INTEGRES['Sonnet 5.6'], [2, 10, 0.1]);

  const dossier = mkdtempSync(join(tmpdir(), 'conso-tarifs-56-'));
  try {
    const fAncien = join(dossier, 'tarifs.json');
    writeFileSync(fAncien, JSON.stringify({ tarifs: { 'Opus 5.5': [4, 20, 0.2] }, paliers: {} }));
    const charge = chargerTarifs([fAncien]);
    assert.deepEqual(charge.tarifs['Opus 5.6'], [4, 20, 0.2]);
    assert.deepEqual(charge.tarifs['Sonnet 5.6'], [2, 10, 0.1]);

    const unMillionPartout = modele => couts({
      modele, entree: 1e6, ecritureCache: 2e6, ecriture5m: 1e6, ecriture1h: 1e6, lectureCache: 1e6, sortie: 1e6,
    }, charge);
    // Opus 5.6 : 4 (entrée) + 5 (5m) + 8 (1h) + 0,20 (lecture) + 20 (sortie) = 37,20 $
    assert.equal(Math.round(unMillionPartout('Opus 5.6').cout * 100), 3720);
    // Sonnet 5.6 : 2 (entrée) + 2,50 (5m) + 4 (1h) + 0,10 (lecture) + 10 (sortie) = 18,60 $
    assert.equal(Math.round(unMillionPartout('Sonnet 5.6').cout * 100), 1860);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});
