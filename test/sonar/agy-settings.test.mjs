import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { H, T0, iso, withTempDir, callTool, useFakeHome } from './antigravity-helpers.mjs';
import { persistQuotaReadings, resolveAgyQuotaLogPath } from '../../plugin/antigravity/lib/quota-log.mjs';
import { isSafeLogPath } from '../../plugin/antigravity/lib/settings.mjs';

useFakeHome();

test('quotaLogPath: a relative, network or non-.jsonl path is refused, and never used from a hand-edited config.json', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const bad = ['quota-log.jsonl', './q.jsonl', '../q.jsonl', '~q.jsonl', '//host/share/q.jsonl', '\\\\host\\share\\q.jsonl', '\\/host/q.jsonl', '~/notes.txt', '~', `${dir}/a\0.jsonl`];
    for (const p of bad) {
      assert.equal((await callTool('sonar_set_config', { quotaLogPath: p }, opts)).isError, true, p);
      assert.equal(resolveAgyQuotaLogPath(p, '/Users/test', '/data/sonar'), '/data/sonar/quota-log.jsonl', p);
    }
    const good = ['', '~/logs/q.jsonl', path.join(dir, 'Q.JSONL')];
    for (const p of good) assert.equal((await callTool('sonar_set_config', { quotaLogPath: p }, opts)).isError, undefined, p);

    assert.equal(isSafeLogPath('//host/q.jsonl', 'linux'), false);
    assert.equal(isSafeLogPath(' ~/q.jsonl '), true);
    // What is absolute depends on the system.
    for (const [p, win, posix] of [['/q.jsonl', false, true], ['\\q.jsonl', false, false], ['C:/q.jsonl', true, false], ['C:q.jsonl', false, false], ['C:/notes.txt:q.jsonl', false, false], ['~/notes.txt:q.jsonl', false, true]]) {
      assert.deepEqual([isSafeLogPath(p, 'win32'), isSafeLogPath(p, 'linux')], [win, posix], p);
    }

    // The CLI status line runs in every repository the user visits: it must not leave a log there.
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(repo);
    const back = process.cwd();
    process.chdir(repo);
    try {
      persistQuotaReadings([{ id: 'gemini', quotas: [{ kind: 'five_hour', percentUsed: 30, resetsAt: iso(T0 + H) }] }], T0,
        { quotaLog: true, quotaLogPath: 'quota-log.jsonl' }, dir, dir);
    } finally {
      process.chdir(back);
    }
    assert.deepEqual(fs.readdirSync(repo), []);
    assert.ok(fs.existsSync(path.join(dir, 'quota-log.jsonl')));
  });
});
