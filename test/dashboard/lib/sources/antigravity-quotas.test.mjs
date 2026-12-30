// Lecture du journal de quotas du plugin sonar pour Antigravity. Lancer : node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { isSafeLogPath } from '../../../../plugin/antigravity/lib/settings.mjs';
import {
  cheminJournalPermis, dossierSonar, fichierQuotas, lireQuotas, releveDeLaLigne,
} from '../../../../plugin/dashboard/lib/sources/antigravity-quotas.mjs';

const LIGNE = {
  ts: '2026-12-16T09:00:00.000Z', source: 'antigravity', pool: 'gemini',
  five_hour: { pct: 90, resets_at: '2026-12-16T12:00:00Z' },
  seven_day: { pct: 12.5, resets_at: '2026-12-20T16:00:00Z' },
};
const LU = {
  quota: 'gemini', t: Date.parse(LIGNE.ts), pct: 12.5, remise: Date.parse(LIGNE.seven_day.resets_at),
};

test('fenêtre hebdo seule ; une ligne « presence » est un vrai relevé', () => {
  assert.deepEqual(releveDeLaLigne(LIGNE), LU);
  assert.deepEqual(releveDeLaLigne({ ...LIGNE, presence: true }), LU);
  assert.deepEqual(releveDeLaLigne({ ...LIGNE, seven_day: { pct: 0 } }), { ...LU, pct: 0, remise: null });
});

test('écartés : autre source, sans quota, sans date, sans % hebdo valide', () => {
  for (const champs of [
    { source: undefined }, { source: 'claude-code' }, { pool: undefined }, { pool: '' }, { ts: 'hier' }, { ts: 5 },
    { seven_day: undefined }, { seven_day: { pct: null } }, { seven_day: { pct: '12' } }, { seven_day: { pct: -1 } },
    { seven_day: { pct: 101 } },
  ]) assert.equal(releveDeLaLigne({ ...LIGNE, ...champs }), null, JSON.stringify(champs));
  assert.equal(releveDeLaLigne(null), null);
});

test('journal absent : aucun relevé ; ligne coupée : ignorée et signalée, les autres gardées', t => {
  const maison = mkdtempSync(join(tmpdir(), 'conso-quotas-'));
  const erreurs = t.mock.method(console, 'error', () => {});
  try {
    assert.deepEqual(lireQuotas(maison), []);
    assert.equal(erreurs.mock.callCount(), 0);
    const dossier = join(maison, '.gemini', 'sonar');
    mkdirSync(dossier, { recursive: true });
    writeFileSync(join(dossier, 'quota-log.jsonl'), `${JSON.stringify(LIGNE)}\r\n\n{"ts":"2026-12-16T09:0`);
    assert.deepEqual(lireQuotas(maison), [LU]);
    assert.match(erreurs.mock.calls[0].arguments[0], /1 ligne\(s\) illisible\(s\)/);
    // Journal ouvert puis enregistré par un éditeur de Windows : la première ligne reste lue
    writeFileSync(join(dossier, 'quota-log.jsonl'), `\uFEFF${JSON.stringify(LIGNE)}\n`);
    assert.deepEqual(lireQuotas(maison), [LU]);
    assert.equal(erreurs.mock.callCount(), 1);
  } finally {
    rmSync(maison, { recursive: true, force: true });
  }
});

// Maison jetable dont le config.json du plugin sonar contient `contenu` (texte brut) ; rend le fichier choisi
function choisirAvec(contenu, { env = {}, dossier = ['.gemini', 'sonar'] } = {}) {
  const maison = mkdtempSync(join(tmpdir(), 'conso-quotas-'));
  try {
    mkdirSync(join(maison, ...dossier), { recursive: true });
    if (contenu !== null) writeFileSync(join(maison, ...dossier, 'config.json'), contenu);
    const f = fichierQuotas(maison, typeof env === 'function' ? env(maison) : env);
    // Séparateur du système seulement : un « \ » resté dans un nom sous Linux ou macOS est un défaut, à voir ici
    const enBarres = chemin => chemin.split(sep).join('/');
    return enBarres(f).replace(enBarres(maison), '<maison>');
  } finally {
    rmSync(maison, { recursive: true, force: true });
  }
}
const HABITUEL = '<maison>/.gemini/sonar/quota-log.jsonl';
const reglage = quotaLogPath => JSON.stringify({ language: 'fr', quotaLogPath });

test('journal des quotas : variable, puis réglage du plugin sonar, puis emplacement habituel', () => {
  const absolu = process.platform === 'win32' ? 'D:/journaux/q.jsonl' : '/journaux/q.jsonl';
  assert.equal(choisirAvec(reglage(absolu), { env: { SONAR_AGY_QUOTA_LOG: ' /v/q.jsonl ' } }), '/v/q.jsonl');
  assert.equal(choisirAvec(reglage(absolu)), absolu);
  assert.equal(choisirAvec(reglage(` ${absolu} `)), absolu);
  assert.equal(choisirAvec(reglage('~/mes/q.jsonl')), '<maison>/mes/q.jsonl');
  assert.equal(choisirAvec(reglage('~\\q.jsonl')), '<maison>/q.jsonl');
  assert.equal(choisirAvec(reglage('~\\mes\\q.jsonl')), '<maison>/mes/q.jsonl');
  assert.equal(choisirAvec(reglage(absolu.replace('/q', '\\q'))), absolu);
  assert.equal(choisirAvec(`\uFEFF${reglage('~/q.jsonl')}`), '<maison>/q.jsonl');
  assert.equal(choisirAvec(null), HABITUEL);
  for (const abime of ['', '{', 'null', '[]', '"texte"', '{}']) assert.equal(choisirAvec(abime), HABITUEL, abime);
  for (const refuse of ['', '  ', 5, null, ['~/q.jsonl'], '//serveur/q.jsonl', '\\\\serveur\\q.jsonl', 'q.jsonl',
    './q.jsonl', '~', '~autre/q.jsonl', '~/q.txt', '~/q\0.jsonl']) {
    assert.equal(choisirAvec(reglage(refuse)), HABITUEL, JSON.stringify(refuse));
  }
});

test('journal des quotas : SONAR_DATA_DIR déplace réglages et journal, sauf relatif ou plugin_data', () => {
  const dossier = ['sonar-ailleurs'];
  const env = maison => ({ SONAR_DATA_DIR: join(maison, ...dossier) });
  assert.equal(choisirAvec('{}', { env, dossier }), '<maison>/sonar-ailleurs/quota-log.jsonl');
  assert.equal(choisirAvec(reglage('~/q.jsonl'), { env, dossier }), '<maison>/q.jsonl');
  for (const ignore of ['', 'relatif', '${PLUGIN_DATA}', join(tmpdir(), 'plugin_data', 'sonar')])
    assert.equal(dossierSonar('/moi', { SONAR_DATA_DIR: ignore }), join('/moi', '.gemini', 'sonar'), ignore);
});

test('cheminJournalPermis : mêmes réponses que isSafeLogPath du plugin sonar', () => {
  const chemins = [
    '~/q.jsonl', '~\\q.jsonl', '~q.jsonl', '/q.jsonl', '//h/q.jsonl', '\\\\h\\q.jsonl', '/\\h/q.jsonl', 'C:/q.jsonl',
    'c:\\d\\Q.JSONL', 'C:q.jsonl', 'C:/a.txt:q.jsonl', 'q.jsonl', '../q.jsonl', '/q.txt', '/q.jsonl/', '/a\0.jsonl',
    '~', '/', ' ~/q.jsonl ', '\t/q.jsonl', ' //h/q.jsonl',
  ];
  for (const systeme of ['win32', 'darwin', 'linux']) for (const c of chemins)
    assert.equal(cheminJournalPermis(c, systeme), isSafeLogPath(c, systeme), `${systeme} ${JSON.stringify(c)}`);
});
