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

const STRIPPED_HOOK_ENV = new Set(['CONSO_TOKENS_DIR', 'PLUGIN_DATA', 'SONAR_AGY_BIN', 'HOME', 'USERPROFILE', 'SONAR_DATA_DIR',
  // The Stop hook starts a background `cli.mjs update --sonar --auto`: none of these may lead it to real user data.
  'CLAUDE_CONFIG_DIR', 'SONAR_AGY_QUOTA_LOG', 'CONSO_TOKENS_ANTIGRAVITY', 'CONSO_TOKENS_SONAR']);
const cleanHookEnv = (dir, dataDir = dir) => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !STRIPPED_HOOK_ENV.has(k.toUpperCase()))),
  HOME: dir,
  USERPROFILE: dir,
  SONAR_DATA_DIR: dataDir,
});

test('status line: the hook records a real payload, fails open, and starts the dashboard refresh on Stop', async () => {
  await withTempDir(async (dir) => {
    const installed = path.join(dir, '.gemini/config/plugins/sonar');
    for (const part of ['antigravity/bin', 'antigravity/lib', 'core']) fs.cpSync(path.join(REPO_ROOT, 'plugin', part), path.join(installed, part), { recursive: true });
    const run = (root, dataDir, input) => spawnSync(process.execPath, [path.join(root, 'antigravity/bin/hook.mjs')], {
      input, encoding: 'utf8',
      env: cleanHookEnv(dir, dataDir),
    });

    const repoData = path.join(dir, 'data-repo');
    const installedData = path.join(dir, 'data-installed');
    const invalidData = path.join(dir, 'data-invalid');

    for (const [root, dataDir, conversationId] of [
      [path.join(REPO_ROOT, 'plugin'), repoData, 'c1'],
      [installed, installedData, 'c2'],
    ]) {
      const res = run(root, dataDir, JSON.stringify({ conversationId, cwd: dir, hookEventName: 'Stop' }));
      assert.equal(res.status, 0);
      assert.equal(res.stdout, '{}\n');
      const sessions = loadSessions(dataDir);
      assert.equal(sessions.length, 1);
      assert.equal(sessions[0].conversationId, conversationId);
      assert.equal(sessions[0].cwd, dir);
      assert.equal(sessions[0].event, 'Stop');
      assert.equal(fs.existsSync(path.join(dataDir, 'usage-cache.json')), false);
      assert.equal(fs.existsSync(path.join(dataDir, 'sessions-index.jsonl')), false);
    }
    // The Stop hook starts a background dashboard refresh even when the dashboard was never opened: the first run
    // creates ~/.conso-tokens. The detached child is not awaited and waits out the flush delay first, so poll for
    // the tracker it writes.
    const tracker = path.join(dir, '.conso-tokens', 'data', 'sonar-refresh.json');
    const deadline = Date.now() + 30_000;
    while (!fs.existsSync(tracker) && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
    assert.equal(fs.existsSync(tracker), true, 'the Stop hook refreshes the dashboard even before the first opening');

    const bad = run(installed, invalidData, 'not json');
    assert.equal(bad.status, 0);
    assert.equal(bad.stdout, '{}\n');
    assert.equal(fs.existsSync(path.join(invalidData, 'sessions.json')), false);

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

test('hook.mjs: dashboardAuto off disables the refresh, dashboardEveryMin is forwarded', async () => {
  await withTempDir((dir) => {
    const calls = [];
    const hook = (hookEventName) => processHookPayload(
      { conversationId: 'conv-4', cwd: '/tmp/repo', hookEventName },
      { dataDir: dir, now: T0, measure: () => {}, refresh: (opts) => calls.push(opts) },
    );
    // Default: on, with the 3-minute interval.
    hook('Stop');
    assert.deepEqual(calls, [{ everyMs: 180_000 }]);
    // dashboardAuto off: no refresh at all.
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ dashboardAuto: false }));
    hook('Stop');
    assert.equal(calls.length, 1);
    // dashboardEveryMin sets the interval forwarded to cli.mjs.
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ dashboardEveryMin: 10 }));
    hook('Stop');
    assert.deepEqual(calls[1], { everyMs: 600_000 });
  });
});
