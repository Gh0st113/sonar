// Lecture du journal de quotas du plugin sonar pour Antigravity. Lancer : node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lireQuotas, releveDeLaLigne } from '../../../../plugin/dashboard/lib/sources/antigravity-quotas.mjs';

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
  } finally {
    rmSync(maison, { recursive: true, force: true });
  }
});
