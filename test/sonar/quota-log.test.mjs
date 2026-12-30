import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../../plugin/core/config.mjs';
import { needsHome, archivePathOf, resolveLogPath, isoUtc, takeReading } from '../../plugin/core/quota-log.mjs';

test('quota log: line format, absent window omitted, reset time in ISO UTC', () => {
  const ts = Date.parse('2026-10-27T22:42:00Z');
  const quotas = [
    { kind: 'seven_day', percentUsed: 67, resetsAt: '2026-11-01T10:00:00.000Z' },
    { kind: 'five_hour', percentUsed: 66, resetsAt: '2026-10-27T23:00:00Z' },
    { kind: 'spend_limit', percentUsed: 12 }, // out of the log
  ];
  assert.equal(JSON.stringify(takeReading(quotas, ts)),
    '{"ts":"2026-10-27T22:42:00.000Z","five_hour":{"pct":66,"resets_at":"2026-10-27T23:00:00Z"},"seven_day":{"pct":67,"resets_at":"2026-11-01T10:00:00Z"}}');
  // Reset time given with a timezone: brought back to UTC.
  assert.equal(takeReading([{ kind: 'five_hour', percentUsed: 5, resetsAt: '2026-10-28T01:00:00+02:00' }], ts).five_hour.resets_at, '2026-10-27T23:00:00Z');
  // A single window: the other is absent; unreadable reset time: field omitted.
  assert.deepEqual(takeReading([{ kind: 'seven_day', percentUsed: 12.5, resetsAt: 'n/a' }], ts), { ts: '2026-10-27T22:42:00.000Z', seven_day: { pct: 12.5 } });
  // Nothing readable: no reading.
  assert.equal(takeReading([], ts), undefined);
  assert.equal(takeReading([{ kind: 'five_hour', percentUsed: NaN }, { kind: 'spend_limit', percentUsed: 3 }], ts), undefined);
  assert.equal(takeReading(undefined, ts), undefined);
});

test('quota log: file and archive paths', () => {
  assert.equal(resolveLogPath('', 'C:\\Users\\moi'),'C:/Users/moi/.claude/sonar/quota-log.jsonl');
  assert.equal(resolveLogPath('  ', '/home/moi/'), '/home/moi/.claude/sonar/quota-log.jsonl');
  assert.equal(resolveLogPath('~/notes/q.jsonl', '/home/moi'), '/home/moi/notes/q.jsonl');
  assert.equal(resolveLogPath('D:\\data\\q.jsonl',undefined), 'D:/data/q.jsonl');
  assert.equal(resolveLogPath('', undefined), undefined); // unknown home directory: no log
  assert.equal(archivePathOf('C:/u/.claude/sonar/quota-log.jsonl', Date.parse('2026-10-27T22:42:00Z')), 'C:/u/.claude/sonar/quota-log.2026-10-27T224200Z.jsonl');
  assert.equal(archivePathOf('/a.b/journal', Date.parse('2026-10-27T22:42:00Z')), '/a.b/journal.2026-10-27T224200Z');
  assert.equal(isoUtc('n/a'), undefined);
  assert.equal(resolveLogPath('', '/'), '/.claude/sonar/quota-log.jsonl'); // home directory at the root
  assert.equal(resolveLogPath('~', '/home/moi'), '/home/moi');
  // The home directory is only requested when it is needed.
  assert.deepEqual(['', ' ', '~', '~/q.jsonl', '~\\q.jsonl', 'D:/q.jsonl', '/var/q.jsonl', '~moi/q'].map(needsHome),
    [true, true, true, true, true, false, false, false]);
  // Disabled by default: a path alone does not enable it.
  assert.equal(readConfig().log, null);
  assert.equal(readConfig({ quotaLogPath: 'D:/q.jsonl' }).log, null);
  assert.equal(readConfig({ quotaLog: true }).log, '');
  assert.equal(readConfig({ quotaLog: true, quotaLogPath: 'D:/q.jsonl' }).log, 'D:/q.jsonl');
});
