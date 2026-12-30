import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { H, REPO_ROOT, withTempDir, quota, bucket, useFakeHome } from './antigravity-helpers.mjs';
import { USAGE_FILE, saveState } from '../../plugin/antigravity/lib/store.mjs';

useFakeHome();

test('refresh-usage.mjs: measures even with a fresh cache, and logs every pool', async () => {
  await withTempDir((dir) => {
    // `agy usage --json` played by Node running a file called `usage`.
    const now = Date.now();
    const groups = [{ name: 'Gemini Models', buckets: [bucket('gemini-5h', 30, now + H)] }, { name: 'Claude and GPT models', buckets: [bucket('3p-5h', 5, now + H)] }];
    fs.writeFileSync(path.join(dir, 'usage'), `console.log(${JSON.stringify(JSON.stringify({ data: { groups } }))})`);
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ quotaLog: true }));
    saveState({ usage: { fetchedAt: now, groups: [{ id: 'gemini', quotas: [quota('five_hour', 1, now + H)] }] } }, dir, USAGE_FILE);
    const r = spawnSync(process.execPath, [path.join(REPO_ROOT, 'plugin/antigravity/bin/refresh-usage.mjs'), `--data-dir=${dir}`], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, SONAR_AGY_BIN: process.execPath },
    });
    assert.equal(r.status, 0, r.stderr);
    const log = fs.readFileSync(path.join(dir, 'quota-log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(log.map((l) => [l.pool, l.five_hour.pct]), [['gemini', 30], ['3p', 5]]);
  });
});
