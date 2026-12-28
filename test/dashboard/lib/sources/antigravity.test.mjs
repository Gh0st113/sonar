// Tests de la source Antigravity : lignes et transcripts inventés, jamais de vrais.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { antigravity, etapeDeLaLigne } from '../../../../plugin/dashboard/lib/sources/antigravity.mjs';
import { parcourir } from '../../../../plugin/dashboard/lib/sources/parcours.mjs';

const TEMOIN = 'TEXTE-TEMOIN-PRIVE';
// Une étape telle qu'Antigravity l'écrit, avec du texte de conversation partout où il en met
const etape = (step_index, created_at, champs = {}) => ({
  step_index, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at,
  model: 'gemini-4-neon-high', input_tokens: 100, cache_read_tokens: 2000, output_tokens: 50,
  content: TEMOIN, thinking: TEMOIN, tool_calls: [{ name: TEMOIN, args: { max_tokens: 5 } }], ...champs,
});
const ligne = (...args) => JSON.stringify(etape(...args));
const lire = (...args) => etapeDeLaLigne(ligne(...args), 'conv');
const T1 = '2026-12-20T10:00:00Z', T2 = '2026-12-20T10:00:01Z';
const nouvellesTables = () => ({ reponses: new Map(), compactages: new Map(), fichiers: new Map() });

test('etapeDeLaLigne : réponse normalisée, compteurs non fournis à null, aucun texte gardé', () => {
  assert.deepEqual(lire(3, T1), {
    table: 'reponses', cle: `conv:3:${T1}`,
    valeur: {
      ts: T1, conversation: 'conv', modele: 'gemini-4-neon-high', entree: 100, lectureCache: 2000, sortie: 50,
      ecritureCache: null, reflexion: null, ecriture5m: null, ecriture1h: null,
    },
  });
  // Champs facultatifs du transcript : lus s'ils apparaissent
  const { valeur } = lire(3, T1, { cache_creation_tokens: 7, thinking_tokens: 0 });
  assert.equal(valeur.ecritureCache, 7);
  assert.equal(valeur.reflexion, 0);
});

test('etapeDeLaLigne : compteur absent ou invalide → null et non 0 ; modèle inconnu gardé tel quel', () => {
  for (const v of [undefined, null, '50', -1, 1.5, {}]) {
    assert.equal(lire(1, T1, { output_tokens: v }).valeur.sortie, null, JSON.stringify(v));
  }
  assert.equal(lire(1, T1, { output_tokens: 0 }).valeur.sortie, 0);
  assert.equal(lire(1, T1, { model: 'modele-jamais-vu-9' }).valeur.modele, 'modele-jamais-vu-9');
  assert.equal(lire(1, T1, { model: undefined }).valeur.modele, null);
});

test('etapeDeLaLigne : réponses ERROR et CANCELED comptées, leurs jetons ont été consommés', () => {
  for (const status of ['ERROR', 'CANCELED']) {
    const { table, valeur } = lire(1, T1, { status, error: TEMOIN });
    assert.equal(table, 'reponses');
    assert.equal(valeur.sortie, 50);
  }
});

test('etapeDeLaLigne : CHECKPOINT sans modèle rangé à part, avec ou sans jetons', () => {
  const avec = lire(8, T1, { type: 'CHECKPOINT', source: 'SYSTEM', model: undefined });
  assert.equal(avec.table, 'compactages');
  assert.equal(avec.valeur.modele, null);
  assert.equal(avec.valeur.entree, 100);
  const sans = etapeDeLaLigne(JSON.stringify({ step_index: 9, type: 'CHECKPOINT', created_at: T1 }), 'conv');
  assert.equal(sans.table, 'compactages');
  assert.equal(sans.valeur.entree, null);
});

test('etapeDeLaLigne : autre étape → null ; ligne tronquée, sans clé ou à jetons inattendus → illisible', () => {
  const autre = { step_index: 1, type: 'USER_INPUT', created_at: T1 };
  for (const contenu of ['bonjour', '{"type":"PLANNER_RESPONSE","input_tokens":5}']) {
    assert.equal(etapeDeLaLigne(JSON.stringify({ ...autre, content: contenu }), 'conv'), null, contenu);
  }
  // Clé en « _tokens » dans les arguments d'un outil : la ligne est décodée, mais ce n'est pas un compteur
  assert.equal(etapeDeLaLigne(JSON.stringify({ ...autre, tool_calls: [{ max_tokens: 5 }] }), 'conv'), null);
  assert.equal(etapeDeLaLigne('', 'conv'), null);
  // Nom hérité d'Object : ne doit pas passer pour un type connu
  assert.equal(etapeDeLaLigne('{"type":"constructor","x_tokens":1}', 'conv'), null);

  const illisibles = [
    ligne(1, T1).slice(0, -5), ligne(undefined, T1), ligne('1', T1), ligne(1, undefined), ligne(1, 'hier'),
    ligne(1, `${T1} ${TEMOIN}`), ligne(1, '20 Dec 2026 10:00:00 GMT'),
    ligne(1, '2026-13-45T10:00:00Z'), ligne(1, T1, { type: 'NOUVEAU_TYPE' }),
  ];
  for (const l of illisibles) assert.deepEqual(etapeDeLaLigne(l, 'conv'), { illisible: true }, l.slice(0, 80));
});

// Maison jetable avec des transcripts datés d'il y a longtemps (hors de la garde de ±2 s de parcourir)
async function avecMaison(fn) {
  const maison = mkdtempSync(join(tmpdir(), 'conso-antigravity-'));
  const chemin = (appli, conversation, nom = 'transcript.jsonl') => join(
    maison, '.gemini', appli, 'brain', conversation, '.system_generated', 'logs', nom,
  );
  const ecrire = (f, lignes, t = 1000) => {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, lignes.join('\n') + '\n');
    utimesSync(f, t, t);
  };
  const passage = (tables, options) => parcourir(
    antigravity.lister(maison), tables.fichiers, entree => antigravity.lireFichier(entree, tables), options,
  );
  try {
    await fn({ maison, chemin, ecrire, passage });
  } finally {
    rmSync(maison, { recursive: true, force: true });
  }
}

test('lister : les trois applis, seulement transcript.jsonl ; dossier absent ou sans transcript ignoré', async () => {
  await avecMaison(async ({ maison, chemin, ecrire }) => {
    assert.deepEqual(antigravity.lister(maison), []);
    ecrire(chemin('antigravity', 'c1'), [ligne(1, T1)]);
    ecrire(chemin('antigravity', 'c1', 'transcript_full.jsonl'), [ligne(1, T1)]);
    ecrire(join(dirname(chemin('antigravity', 'c1')), 'chunks', 'transcript', '0.jsonl'), [ligne(1, T1)]);
    ecrire(chemin('antigravity-cli', 'c2'), [ligne(1, T1)]);
    ecrire(chemin('antigravity-ide', 'c3'), [ligne(1, T1)]);
    mkdirSync(join(maison, '.gemini', 'antigravity', 'brain', 'tempmediaStorage'));
    writeFileSync(join(maison, '.gemini', 'antigravity', 'brain', 'note.txt'), 'x');
    assert.deepEqual(antigravity.lister(maison), [
      { f: chemin('antigravity', 'c1'), conversation: 'c1' },
      { f: chemin('antigravity-cli', 'c2'), conversation: 'c2' },
      { f: chemin('antigravity-ide', 'c3'), conversation: 'c3' },
    ]);
  });
});

test('même numéro d’étape : deux heures → deux réponses ; même seconde → une seule, signalée', async () => {
  await avecMaison(async ({ chemin, ecrire, passage }) => {
    ecrire(chemin('antigravity', 'c1'), [
      ligne(5, T1, { output_tokens: 10 }), ligne(5, T2, { output_tokens: 20 }),
      // Même seconde, compteurs différents : la plus longue reste, dans un ordre comme dans l'autre
      ligne(6, T1, { output_tokens: 70 }), ligne(6, T1, { output_tokens: 30 }),
      ligne(7, T1, { output_tokens: 30 }), ligne(7, T1, { output_tokens: 70 }), ligne(7, T1, { output_tokens: 70 }),
      // Même seconde, mêmes compteurs (statut réécrit) : rien à signaler
      ligne(8, T1, { status: 'RUNNING' }), ligne(8, T1),
    ]);
    const tables = nouvellesTables();
    await passage(tables);
    const vues = [...tables.reponses].map(([cle, r]) => [cle, r.sortie, r.ambigue]);
    assert.deepEqual(vues, [
      [`c1:5:${T1}`, 10, undefined], [`c1:5:${T2}`, 20, undefined],
      [`c1:6:${T1}`, 70, true], [`c1:7:${T1}`, 70, true], [`c1:8:${T1}`, 50, undefined],
    ]);
    // Relu en entier : même résultat, archive à ne pas réécrire pour autant
    const avant = structuredClone(tables);
    const bilan = await passage(tables, { complet: true });
    assert.equal(bilan.fichiersRelus, 1);
    assert.equal(bilan.modifiee, false);
    assert.deepEqual(tables, avant);
  });
});

test('second passage inchangé, réponse ajoutée, réponse réécrite plus longue, transcript supprimé', async () => {
  await avecMaison(async ({ chemin, ecrire, passage }) => {
    const f1 = chemin('antigravity', 'c1'), f2 = chemin('antigravity-cli', 'c2');
    ecrire(f1, [ligne(1, T1), ligne(2, T1).slice(0, 90)]);
    ecrire(f2, [ligne(1, T1), ligne(2, T2, { type: 'CHECKPOINT', model: undefined })]);
    const tables = nouvellesTables();
    const premier = { lignes: 4, illisibles: 1, fichiersEnEchec: 0, modifiee: true, fichiersRelus: 2 };
    assert.deepEqual(await passage(tables), premier);
    assert.equal(tables.reponses.size, 2);
    assert.equal(tables.compactages.size, 1);
    const avant = structuredClone(tables);
    assert.deepEqual(await passage(tables), { ...premier, modifiee: false, fichiersRelus: 0 });
    assert.deepEqual(tables, avant);

    writeFileSync(f1, [ligne(1, T1, { output_tokens: 80 }), ''].join('\n'));
    appendFileSync(f1, ligne(2, T1) + '\n');
    utimesSync(f1, 2000, 2000);
    unlinkSync(f2);
    const suite = await passage(tables);
    assert.equal(suite.fichiersRelus, 1);
    assert.equal(tables.fichiers.size, 1);
    assert.equal(tables.compactages.size, 1);
    assert.deepEqual([...tables.reponses].map(([cle, r]) => [cle, r.sortie]), [
      [`c1:1:${T1}`, 80], [`c2:1:${T1}`, 50], [`c1:2:${T1}`, 50],
    ]);

    // Transcript réécrit avec moins : l'archive garde la réponse la plus longue et celles qui n'y sont plus
    ecrire(f1, [ligne(1, T1, { output_tokens: 5 })], 3000);
    await passage(tables);
    assert.equal(tables.reponses.get(`c1:1:${T1}`).sortie, 80);
    assert.equal(tables.reponses.size, 3);
  });
});

test('champsAbsents : déduits des réponses, un seul porteur suffit à fournir un compteur', () => {
  const a = lire(1, T1).valeur, b = lire(2, T1, { thinking_tokens: 0 }).valeur;
  assert.deepEqual(antigravity.champsAbsents([a]), ['ecritureCache', 'reflexion', 'ecriture5m', 'ecriture1h']);
  assert.deepEqual(antigravity.champsAbsents([a, b]), ['ecritureCache', 'ecriture5m', 'ecriture1h']);
});
