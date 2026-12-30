import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { T0, REPO_ROOT, withTempDir, useFakeHome } from './antigravity-helpers.mjs';
import { loadSessions } from '../../plugin/antigravity/lib/conversations.mjs';
import { processHookPayload } from '../../plugin/antigravity/bin/hook.mjs';

useFakeHome();

test('hook.mjs: records session metadata and fails open on invalid payloads', async () => {
  await withTempDir((dir) => {
    const res = processHookPayload({
      conversationId: 'conv-1',
      transcriptPath: '/tmp/t.jsonl',
      cwd: '/tmp/my-repo',
      modelName: 'gemini-4-neon-xhigh',
      hookEventName: 'SessionStart',
    }, { dataDir: dir, homeDir: dir, now: T0, measure: () => assert.fail('quotaLog is off'), refresh: () => assert.fail('no answer yet') });
    assert.deepEqual(res, {});
    const sessions = loadSessions(dir);
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].conversationId, 'conv-1');
    assert.equal(sessions[0].cwd, '/tmp/my-repo');
    // quotaLog off: no sessions-index.jsonl.
    const indexPath = path.join(dir, 'sessions-index.jsonl');
    assert.equal(fs.existsSync(indexPath), false);

    assert.deepEqual(processHookPayload(null, { dataDir: dir }), {});
  });
});

test('hook.mjs: with quotaLog on, appends sessions-index.jsonl once per conversation folder', async () => {
  await withTempDir((dir) => {
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ quotaLog: true }));
    const measured = [];
    const transcriptPath = path.join(dir, '.gemini', 'antigravity-cli', 'brain', 'conv-2', 'transcript.jsonl');
    const hook = (event, cwd, now) => processHookPayload(
      { conversationId: 'conv-2', transcriptPath, cwd, hookEventName: event },
      { dataDir: dir, homeDir: dir, now, measure: (...a) => measured.push(a), refresh: () => {} },
    );
    hook('SessionStart', '/tmp/repo-a', T0);
    hook('Stop', '/tmp/repo-a', T0 + 60_000);
    hook('Stop', '/tmp/repo-b', T0 + 120_000);
    const lines = fs.readFileSync(path.join(dir, 'sessions-index.jsonl'), 'utf8')
      .trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => [l.source, l.app, l.conversationId, l.cwd]), [
      ['antigravity', 'antigravity-cli', 'conv-2', '/tmp/repo-a'],
      ['antigravity', 'antigravity-cli', 'conv-2', '/tmp/repo-b'],
    ]);
    // Measured before the conversation and after each turn; the end of a turn waits less after another measurement.
    assert.deepEqual(measured, [[dir, T0], [dir, T0 + 60_000, 5_000], [dir, T0 + 120_000, 5_000]]);
  });
});

test('status line: the hook no longer creates the legacy root path', async () => {
  await withTempDir(async (dir) => {
    const installed = path.join(dir, '.gemini/config/plugins/sonar');
    for (const part of ['antigravity/bin', 'antigravity/lib', 'core']) fs.cpSync(path.join(REPO_ROOT, 'plugin', part), path.join(installed, part), { recursive: true });
    const run = (root) => spawnSync(process.execPath, [path.join(root, 'antigravity/bin/hook.mjs')], {
      input: '{}', encoding: 'utf8',
      env: { ...process.env, HOME: dir, USERPROFILE: dir, SONAR_DATA_DIR: dir },
    });
    assert.equal(run(path.join(REPO_ROOT, 'plugin')).stdout, '{}\n');
    assert.equal(run(installed).stdout, '{}\n');
    // claude.ai refuses a plugin with a bin/ at its root: a checkout must not get one.
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'plugin/bin')), false);
    assert.equal(fs.existsSync(path.join(installed, 'bin')), false);
  });
});

test('hook.mjs: the end of a turn refreshes the dashboard, even with quotaLog off', async () => {
  await withTempDir((dir) => {
    let refreshed = 0;
    const hook = (hookEventName) => processHookPayload(
      { conversationId: 'conv-3', cwd: '/tmp/repo', hookEventName },
      { dataDir: dir, now: T0, measure: () => assert.fail('quotaLog is off'), refresh: () => { refreshed++; } },
    );
    hook('SessionStart');
    assert.equal(refreshed, 0);
    hook('Stop');
    assert.equal(refreshed, 1);
  });
});
