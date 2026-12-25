import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../core/config.mjs';
import { needsHome, archivePathOf, resolveLogPath, isoUtc, takeReading } from '../core/quota-log.mjs';

test('journal des quotas : format de ligne, fenêtre absente omise, heure de remise en ISO UTC', () => {
  const ts = Date.parse('2026-10-27T22:42:00Z');
  const quotas = [
    { kind: 'seven_day', percentUsed: 67, resetsAt: '2026-11-01T10:00:00.000Z' },
    { kind: 'five_hour', percentUsed: 66, resetsAt: '2026-10-27T23:00:00Z' },
    { kind: 'spend_limit', percentUsed: 12 }, // hors journal
  ];
  assert.equal(JSON.stringify(takeReading(quotas, ts)),
    '{"ts":"2026-10-27T22:42:00.000Z","five_hour":{"pct":66,"resets_at":"2026-10-27T23:00:00Z"},"seven_day":{"pct":67,"resets_at":"2026-11-01T10:00:00Z"}}');
  // Heure de remise donnée avec un fuseau : ramenée en UTC.
  assert.equal(takeReading([{ kind: 'five_hour', percentUsed: 5, resetsAt: '2026-10-28T01:00:00+02:00' }], ts).five_hour.resets_at, '2026-10-27T23:00:00Z');
  // Une seule fenêtre : l'autre est absente ; heure de remise illisible : champ omis.
  assert.deepEqual(takeReading([{ kind: 'seven_day', percentUsed: 12.5, resetsAt: 'n/a' }], ts), { ts: '2026-10-27T22:42:00.000Z', seven_day: { pct: 12.5 } });
  // Rien de lisible : pas de relevé.
  assert.equal(takeReading([], ts), undefined);
  assert.equal(takeReading([{ kind: 'five_hour', percentUsed: NaN }, { kind: 'spend_limit', percentUsed: 3 }], ts), undefined);
  assert.equal(takeReading(undefined, ts), undefined);
});

test('journal des quotas : chemin du fichier et de l’archive', () => {
  assert.equal(resolveLogPath('', 'C:\\Users\\moi'),'C:/Users/moi/.claude/sonar/quota-log.jsonl');
  assert.equal(resolveLogPath('  ', '/home/moi/'), '/home/moi/.claude/sonar/quota-log.jsonl');
  assert.equal(resolveLogPath('~/notes/q.jsonl', '/home/moi'), '/home/moi/notes/q.jsonl');
  assert.equal(resolveLogPath('D:\\data\\q.jsonl',undefined), 'D:/data/q.jsonl');
  assert.equal(resolveLogPath('', undefined), undefined); // dossier personnel inconnu : pas de journal
  assert.equal(archivePathOf('C:/u/.claude/sonar/quota-log.jsonl', Date.parse('2026-10-27T22:42:00Z')), 'C:/u/.claude/sonar/quota-log.2026-10-27T224200Z.jsonl');
  assert.equal(archivePathOf('/a.b/journal', Date.parse('2026-10-27T22:42:00Z')), '/a.b/journal.2026-10-27T224200Z');
  assert.equal(isoUtc('n/a'), undefined);
  assert.equal(resolveLogPath('', '/'), '/.claude/sonar/quota-log.jsonl'); // dossier personnel à la racine
  assert.equal(resolveLogPath('~', '/home/moi'), '/home/moi');
  // Le dossier personnel n'est demandé que s'il sert.
  assert.deepEqual(['', ' ', '~', '~/q.jsonl', '~\\q.jsonl', 'D:/q.jsonl', '/var/q.jsonl', '~moi/q'].map(needsHome),
    [true, true, true, true, true, false, false, false]);
  // Désactivé par défaut : un chemin seul ne l'active pas.
  assert.equal(readConfig().log, null);
  assert.equal(readConfig({ quotaLogPath: 'D:/q.jsonl' }).log, null);
  assert.equal(readConfig({ quotaLog: true }).log, '');
  assert.equal(readConfig({ quotaLog: true, quotaLogPath: 'D:/q.jsonl' }).log, 'D:/q.jsonl');
});
