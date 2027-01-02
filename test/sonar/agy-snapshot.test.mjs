import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  H, T0, iso, withTempDir, callTool, quota, useFakeHome,
} from './antigravity-helpers.mjs';
import { persistQuotaReadings } from '../../plugin/antigravity/lib/quota-log.mjs';
import { buildLiveSnapshot } from '../../plugin/antigravity/lib/snapshot.mjs';
import { USAGE_FILE, loadState, saveState } from '../../plugin/antigravity/lib/store.mjs';
import { processHookPayload } from '../../plugin/antigravity/bin/hook.mjs';
import { handleRpcMessage } from '../../plugin/antigravity/bin/mcp-server.mjs';

useFakeHome();

test('buildLiveSnapshot: a requested conversation is never swapped for the newest one on disk', async () => {
  await withTempDir(async (dir) => {
    const write = (id, mtime) => {
      const p = path.join(dir, '.gemini', 'antigravity', 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, '{}\n');
      fs.utimesSync(p, mtime, mtime);
      return p;
    };
    const wanted = write('wanted', new Date(T0));
    const newest = write('newest', new Date(T0 + H));
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };

    // No hook recorded either conversation: with no id the newest wins, with an id that conversation is used.
    assert.equal((await buildLiveSnapshot(opts)).session.transcriptPath, newest);
    const snap = await buildLiveSnapshot({ ...opts, conversationId: 'wanted' });
    assert.equal(snap.session.conversationId, 'wanted');
    assert.equal(snap.session.transcriptPath, wanted);
    // Unknown id: nothing, rather than someone else's figures.
    fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify([{ conversationId: 'newest', transcriptPath: newest, cwd: '/n' }]));
    const missing = (await buildLiveSnapshot({ ...opts, conversationId: 'missing' })).session;
    assert.deepEqual([missing.conversationId, missing.transcriptPath, missing.cwd], ['missing', undefined, undefined]);
  });
});

test('buildLiveSnapshot: a cached fetch does not put an older reading back over a newer one', async () => {
  await withTempDir(async (dir) => {
    const now = Date.now();
    const quotas = (pct) => [{ kind: 'five_hour', percentUsed: pct, resetsAt: iso(now + 2 * H) }];
    // The CLI status line saved gemini a moment ago; the cached fetch is one minute older and also knows claude.
    persistQuotaReadings([{ id: 'gemini', quotas: quotas(30) }], now, {}, dir);
    const fresh = loadState(dir).cachedReadings.gemini;
    saveState((cur) => ({ ...cur, usage: {
      groups: [{ id: 'gemini', quotas: quotas(10) }, { id: 'claude', quotas: quotas(50) }],
      fetchedAt: now - 60_000,
    } }), dir, USAGE_FILE);

    await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true, now });
    const kept = loadState(dir).cachedReadings;
    assert.deepEqual(kept.gemini, fresh);
    assert.equal(kept.claude.ts, iso(now - 60_000));
  });
});

test('sonar_open: no transcript path from the model, and cwd only for a workspace the hooks recorded', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const open = (await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, opts)).result.tools.find((t) => t.name === 'sonar_open');
    assert.equal('transcriptPath' in open.inputSchema.properties, false);

    const known = path.join(dir, 'known');
    const second = path.join(dir, 'second');
    const other = path.join(dir, 'other');
    const older = path.join(dir, 'older');
    for (const d of [known, second, other, older, path.join(known, 'nested')]) fs.mkdirSync(d);
    for (const [d, branch] of [[second, 'known-branch'], [other, 'hidden-branch']]) spawnSync('git', ['init', '-q', '-b', branch], { cwd: d });
    processHookPayload({ conversationId: 'c1', cwd: known, workspacePaths: [known, second], hookEventName: 'SessionStart' }, { dataDir: dir, homeDir: dir, now: T0 });
    const used = async (cwd) => (await buildLiveSnapshot({ ...opts, cwd })).session.cwd;
    assert.equal(await used(second), second);
    assert.equal(await used(`${second}${path.sep}`), second);
    // Known only from an older session, or recorded with no list of workspaces; a session without a folder is harmless.
    // refresh: no-op — these Stop calls must not start the real background dashboard refresh (fake home stays empty).
    const noRefresh = { refresh: () => {} };
    processHookPayload({ conversationId: 'c2', cwd: older, hookEventName: 'Stop' }, { dataDir: dir, homeDir: dir, now: T0 - H, ...noRefresh });
    processHookPayload({ conversationId: 'c1', cwd: known, workspacePaths: [known, second], hookEventName: 'Stop' }, { dataDir: dir, homeDir: dir, now: T0, ...noRefresh });
    processHookPayload({ conversationId: 'c3', hookEventName: 'Stop' }, { dataDir: dir, homeDir: dir, now: T0 - 2 * H, ...noRefresh });
    processHookPayload({ conversationId: 'c1', cwd: known, workspacePaths: [known, second], hookEventName: 'Stop' }, { dataDir: dir, homeDir: dir, now: T0, ...noRefresh });
    assert.equal(await used(older), older);
    assert.equal(await used(undefined), known);
    // Anything else shows nothing, not the latest session's folder; a named conversation keeps its own.
    for (const cwd of [other, path.join(known, 'nested'), '.', '//host/share', '\\\\host\\share']) {
      assert.equal(await used(cwd), undefined, cwd);
      assert.equal((await buildLiveSnapshot({ ...opts, cwd, conversationId: 'c2' })).session.cwd, older, cwd);
    }
    assert.equal(await used(second.toUpperCase()), process.platform === 'win32' ? second : undefined);

    // Through both tools, with real repositories: the branch shows for a known workspace only.
    for (const tool of ['sonar_open', 'sonar_snapshot']) {
      assert.match(JSON.stringify((await callTool(tool, { cwd: second }, opts)).structuredContent.gauges), /known-branch/);
      assert.doesNotMatch(JSON.stringify(await callTool(tool, { cwd: other }, opts)), /hidden-branch/);
    }

    // A transcript the model names is not read, and the answer lists no folder path.
    const secret = path.join(dir, 'secret.jsonl');
    fs.writeFileSync(secret, `${JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso(T0), model: 'claude-opus-5-5', input_tokens: 123456, output_tokens: 7 })}\n`);
    const res = await callTool('sonar_open', { transcriptPath: secret, args: 'log on' }, opts);
    assert.equal(res.structuredContent.quotaLog.path, '~/quota-log.jsonl');
    assert.equal(res.structuredContent.session.totals, null);
    assert.deepEqual(res.structuredContent.sessions.map((s) => s.repoName), ['known', undefined, 'older']);
    for (const d of [dir, dir.split(path.sep).join('/')]) assert.ok(!JSON.stringify(res).includes(JSON.stringify(d).slice(1, -1)));
  });
});

test('panel: only a real false hides the other pools or the history, whatever a hand-edited config.json holds', async () => {
  await withTempDir(async (dir) => {
    const shown = async (config) => {
      fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config));
      const { config: c } = (await callTool('sonar_snapshot', {}, { dataDir: dir, homeDir: dir, skipUsageFetch: true })).structuredContent;
      return [c.otherPools, c.quotaHistory];
    };
    assert.deepEqual(await shown({}), [true, true]);
    for (const v of ['false', 0, null]) assert.deepEqual(await shown({ otherPools: v, quotaHistory: v }), [true, true]);
    assert.deepEqual(await shown({ otherPools: false }), [false, true]);
    assert.deepEqual(await shown({ quotaHistory: false }), [true, false]);
  });
});

test('panel: with no measurement at all, shows what the CLI status line last had, and does not log it', async () => {
  await withTempDir(async (dir) => {
    const now = Date.now();
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ quotaLog: true, language: 'en' }));
    // What a failing `agy usage` leaves.
    saveState({ usage: { groups: [] }, cliUsage: { fetchedAt: now - 1_000, groups: [{ id: 'gemini', quotas: [quota('five_hour', 12, now + H)] }] } }, dir, USAGE_FILE);
    const snap = await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true, now });
    assert.match(snap.view.allGauges[0].value, /^12%/);
    assert.equal(fs.existsSync(path.join(dir, 'quota-log.jsonl')), false);
  });
});
