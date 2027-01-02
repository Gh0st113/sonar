import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  H, T0, iso, REPO_ROOT, MANIFEST, withTempDir, inProcess, oldApp, callTool, useFakeHome,
} from './antigravity-helpers.mjs';
import { TOOLS } from '../../plugin/antigravity/bin/mcp-server.mjs';
import { loadSessions } from '../../plugin/antigravity/lib/conversations.mjs';
import { setLockWait, withLock } from '../../plugin/antigravity/lib/io.mjs';
import { persistQuotaReadings } from '../../plugin/antigravity/lib/quota-log.mjs';
import {
  USAGE_FILE, loadUserConfig, saveState, saveUserConfig,
} from '../../plugin/antigravity/lib/store.mjs';
import { processHookPayload } from '../../plugin/antigravity/bin/hook.mjs';

useFakeHome();

test('data folder: Desktop and CLI share ~/.gemini/sonar whatever the host passes', async () => {
  await withTempDir(async (home) => {
    const shared = path.join(home, '.gemini', 'sonar');
    const cli = path.join(home, '.gemini', 'antigravity-cli', 'plugin_data', 'sonar');
    const dir = (args, env) => inProcess(home, 'return rt.getDataDir();', args, env);
    assert.deepEqual(await Promise.all([
      dir(), dir([`--data-dir=${cli}`]), dir(['--data-dir=${PLUGIN_DATA}']), dir(['--data-dir=relative']), dir([], { PLUGIN_DATA: cli }), dir([], { SONAR_DATA_DIR: 'relative' }), dir([], { PLUGIN_DATA: path.join(home, 'own') }),
    ]), Array(7).fill(shared));
    const own = path.join(home, 'own');
    assert.deepEqual(await Promise.all([dir([`--data-dir=${own}`]), dir(['--data-dir', own]), dir([], { SONAR_DATA_DIR: own })]), [own, own, own]);
    assert.equal(fs.existsSync(path.join(shared, '.data-dir')), false);
    // The host starts the panel server with no folder of its own.
    const mcp = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin/mcp_config.json'), 'utf8'));
    assert.deepEqual(Object.keys(mcp.mcpServers), ['panel']);
    assert.deepEqual(mcp.mcpServers.panel.args, ['${PLUGIN_ROOT}/antigravity/bin/mcp-server.mjs']);
  });
});

test('plugin manifests and skill: panel server, sonar-session hooks, SKILL.md server name, and no telemetry wording', () => {
  const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
  const mcpText = read('plugin/mcp_config.json');
  const hooksText = read('plugin/hooks.json');
  const skillText = read('plugin/antigravity/skills/sonar/SKILL.md');
  const mcp = JSON.parse(mcpText);
  const hooks = JSON.parse(hooksText);

  assert.deepEqual(Object.keys(mcp.mcpServers), ['panel']);
  assert.deepEqual(Object.keys(hooks), ['sonar-session']);

  // Antigravity namespaces a plugin MCP server as `<plugin.name>_<serverKey>`.
  const [serverKey] = Object.keys(mcp.mcpServers);
  const namespacedServer = `${MANIFEST.name}_${serverKey}`;
  assert.equal(namespacedServer, 'sonar_panel');
  assert.ok(skillText.includes(`\`${namespacedServer}\``));

  for (const [file, content] of [
    ['plugin/mcp_config.json', mcpText],
    ['plugin/hooks.json', hooksText],
    ['plugin/antigravity/skills/sonar/SKILL.md', skillText],
  ]) {
    assert.doesNotMatch(content, /telemetry/i, file);
  }
  for (const tool of TOOLS) {
    assert.doesNotMatch(tool.description ?? '', /telemetry/i, tool.name);
  }
});

test('data folder: what the old per-app folders kept is taken over once, by processes starting together', async () => {
  await withTempDir(async (home) => {
    const shared = path.join(home, '.gemini', 'sonar');
    const old = (app, files, at) => {
      const d = path.join(home, '.gemini', app, 'plugin_data', 'sonar');
      fs.mkdirSync(d, { recursive: true });
      for (const [f, v] of Object.entries(files)) {
        fs.writeFileSync(path.join(d, f), JSON.stringify(v));
        fs.utimesSync(path.join(d, f), new Date(at), new Date(at));
      }
      return d;
    };
    const desktop = { quotaLog: true, banner: true, paceWarn: 7 };
    const desktopDir = old('antigravity', { 'config.json': desktop, 'sessions.json': [{ conversationId: 'd1', cwd: '/d1', updatedAt: T0 + 2 }] }, T0);
    old('antigravity-cli', { 'config.json': { banner: false }, 'sessions.json': [{ conversationId: 'c2', cwd: '/c2', updatedAt: T0 + 3 }, { conversationId: 'c1', cwd: '/c1', updatedAt: T0 + 1 }] }, T0 + H);
    fs.mkdirSync(shared, { recursive: true });
    fs.writeFileSync(path.join(shared, '.data-dir'), 'x\n');
    // Last line cut by an interrupted write: the next one starts on its own line.
    const logged = `${JSON.stringify({ ts: iso(T0), source: 'antigravity', conversationId: 'd1', cwd: '/d1' })}\n{"ts":"2026`;
    fs.writeFileSync(path.join(shared, 'sessions-index.jsonl'), logged);

    // Newest file first for each key, and a small CLI file does not erase the Desktop settings.
    const merged = { ...desktop, banner: false };
    const seen = await Promise.all(Array.from({ length: 6 }, () => inProcess(home, 'return rt.loadUserConfig();')));
    for (const s of seen) assert.deepEqual(s, merged);
    assert.deepEqual(loadSessions(shared).map((s) => s.conversationId), ['c2', 'd1', 'c1']);
    const indexText = fs.readFileSync(path.join(shared, 'sessions-index.jsonl'), 'utf8');
    assert.ok(indexText.startsWith(`${logged}\n`));
    const index = indexText.trim().split('\n').filter((l) => l.endsWith('}')).map((l) => JSON.parse(l));
    assert.deepEqual(index.map((o) => [o.conversationId, o.ts]), [['d1', iso(T0)], ['c1', iso(T0 + 1)], ['c2', iso(T0 + 3)]]);
    assert.deepEqual(fs.readdirSync(shared).sort(), ['config.json', 'sessions-index.jsonl', 'sessions.json']);
    assert.deepEqual(loadUserConfig(desktopDir), desktop);

    // Only once: a later change to an old folder is not read, and a reset setting stays reset.
    await inProcess(home, 'rt.saveUserConfig({ paceWarn: null });');
    fs.writeFileSync(path.join(desktopDir, 'config.json'), JSON.stringify({ paceWarn: 9 }));
    assert.deepEqual(await inProcess(home, 'return rt.loadUserConfig();'), { quotaLog: true, banner: false });
  });
});

test('data folder: a first setting saved before the takeover keeps the old ones; with nothing old, defaults', async () => {
  await withTempDir(async (home) => {
    const d = path.join(home, '.gemini', 'antigravity', 'plugin_data', 'sonar');
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'config.json'), '\uFEFF{"quotaLog":true}');
    const shared = path.join(home, '.gemini', 'sonar');
    assert.deepEqual(await inProcess(home, `return rt.saveUserConfig({ banner: true }, ${JSON.stringify(shared)});`), { quotaLog: true, banner: true });
    const empty = path.join(home, 'empty');
    fs.mkdirSync(empty);
    assert.deepEqual(await inProcess(empty, 'return [rt.loadUserConfig(), rt.loadSessions(rt.getDataDir())];'), [{}, []]);
  });
});

test('lock: writers in several processes lose nothing', async () => {
  await withTempDir(async (dir) => {
    const code = `const d = process.cwd(); const me = process.argv.at(-1);
      for (let i = 0; i < 15; i++) {
        // The lock is not fair: on a slow disk a save can miss its turn, and says so.
        for (let left = 20; ;) { try { rt.saveUserConfig({ [me + i]: i }, d); break; } catch (err) { if (err.code !== 'EBUSY' || !left--) throw err; } }
        rt.withLock(d, () => rt.recordSession({ conversationId: me + i, updatedAt: i }, d), 5000); }`;
    await Promise.all(['a', 'b', 'c', 'd'].map((me) => inProcess(dir, code, [me])));
    assert.equal(Object.keys(loadUserConfig(dir)).length, 60);
    assert.equal(new Set(loadSessions(dir).map((s) => s.conversationId)).size, 50);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['config.json', 'sessions.json']);
  });
});

test('lock: while another process holds it nothing is written, and a lock left by a killed process is dropped', async () => {
  await withTempDir(async (dir) => {
    const lock = path.join(dir, '.lock');
    const groups = [{ id: 'gemini', quotas: [{ kind: 'five_hour', percentUsed: 30, resetsAt: iso(T0 + H) }] }];
    fs.writeFileSync(lock, '');
    saveState({ x: 1 }, dir);
    assert.equal(persistQuotaReadings(groups, T0, { quotaLog: true }, dir, dir).written, false);
    processHookPayload({ conversationId: 'c1', cwd: dir, hookEventName: 'SessionStart' }, { dataDir: dir, now: T0 });
    // A setting the user asked for is not dropped in silence.
    assert.throws(() => saveUserConfig({ banner: true }, dir), { code: 'EBUSY' });
    assert.deepEqual(fs.readdirSync(dir), ['.lock']);

    // Stale either way: the clock may have been set back.
    for (const at of [-60, 60]) {
      fs.writeFileSync(lock, '');
      fs.utimesSync(lock, Date.now() / 1000 + at, Date.now() / 1000 + at);
      assert.equal(withLock(dir, () => 'ran'), 'ran');
      assert.equal(fs.existsSync(lock), false);
    }
    // Released after an error, and nested calls do not wait for themselves.
    assert.throws(() => withLock(dir, () => { throw new Error('x'); }), /x/);
    assert.equal(withLock(dir, () => withLock(dir, () => 'inner')), 'inner');
    // A nested call on a DIFFERENT directory must take its own lock, not run unprotected.
    await withTempDir(async (other) => {
      assert.equal(withLock(dir, () => withLock(other, () => fs.existsSync(path.join(other, '.lock')))), true);
      assert.equal(fs.existsSync(path.join(other, '.lock')), false);
      // The outer lock is still held after the inner call on another directory returns.
      assert.equal(withLock(dir, () => {
        assert.equal(withLock(other, () => 'inner'), 'inner');
        return withLock(dir, () => 'still-in-dir');
      }), 'still-in-dir');
    });
    assert.equal(persistQuotaReadings(groups, T0, { quotaLog: true }, dir, dir).written, true);
  });
});

test('takeover: merges sessions already in the shared folder, keeps one entry per conversation, drops damaged ones', async () => {
  await withTempDir(async (home) => {
    const shared = path.join(home, '.gemini', 'sonar');
    const at = (id, cwd, n) => ({ conversationId: id, cwd, updatedAt: T0 + n });
    fs.mkdirSync(shared, { recursive: true });
    fs.writeFileSync(path.join(shared, 'sessions.json'), JSON.stringify([at('first', '/f', 1)]));
    oldApp(home, 'antigravity', { 'config.json': { quotaLog: false }, 'sessions.json': [null, 'x', { conversationId: 'bad', updatedAt: 'x' }, at('both', '/new', 5)] });
    oldApp(home, 'antigravity-cli', { 'config.json': '{"cut', 'sessions.json': [at('both', '/old', 2)] });
    oldApp(home, 'antigravity-ide', { 'config.json': '[1]', 'sessions.json': Array.from({ length: 60 }, (_, i) => at(`ide${i}`, '/i', 10 + i)) });
    await inProcess(home, 'return rt.loadUserConfig();');
    const sessions = loadSessions(shared);
    assert.equal(sessions.length, 50);
    assert.equal(sessions[0].conversationId, 'ide59');
    assert.deepEqual(loadUserConfig(shared), { quotaLog: false });
    assert.equal(fs.existsSync(path.join(shared, 'sessions-index.jsonl')), false);

    const small = path.join(home, 'small');
    fs.mkdirSync(path.join(small, '.gemini', 'sonar'), { recursive: true });
    fs.writeFileSync(path.join(small, '.gemini', 'sonar', 'sessions.json'), JSON.stringify([at('first', '/f', 1)]));
    oldApp(small, 'antigravity', { 'sessions.json': [null, { conversationId: 'bad', updatedAt: 'x' }, { conversationId: 'far', updatedAt: 1.7e18 }, at('both', '/new', 5)] });
    oldApp(small, 'antigravity-cli', { 'sessions.json': [at('both', '/old', 2)] });
    assert.deepEqual((await inProcess(small, 'return rt.loadSessions(rt.getDataDir());')).map((s) => [s.conversationId, s.cwd]), [['both', '/new'], ['first', '/f']]);
  });
});

test('takeover: an old file that cannot be read now postpones it, and no setting is saved over the old ones', async () => {
  await withTempDir(async (home) => {
    const shared = path.join(home, '.gemini', 'sonar');
    const d = oldApp(home, 'antigravity', { 'sessions.json': [{ conversationId: 'a', cwd: '/a', updatedAt: T0 }] });
    // Present but unreadable: a folder under that name.
    fs.mkdirSync(path.join(d, 'config.json'));
    assert.deepEqual(await inProcess(home, "try { rt.saveUserConfig({ clock: '12h' }); } catch (err) { return err.code; }"), 'EOLDDATA');
    const mcp = pathToFileURL(path.join(REPO_ROOT, 'plugin/antigravity/bin/mcp-server.mjs')).href;
    const said = await inProcess(home, `const { handleRpcMessage } = await import('${mcp}');
      return (await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'sonar_open', arguments: { args: 'lang en' } } }, { skipUsageFetch: true })).result;`);
    assert.equal(said.isError, true);
    assert.match(said.content[0].text, /plugin_data/);
    assert.equal(fs.existsSync(path.join(shared, 'config.json')), false);
    fs.rmdirSync(path.join(d, 'config.json'));
    oldApp(home, 'antigravity', { 'config.json': { quotaLog: true } });
    assert.deepEqual(await inProcess(home, "return rt.saveUserConfig({ clock: '12h' });"), { quotaLog: true, clock: '12h' });

    // Killed just before its last write: starting again adds no index line.
    const index = () => fs.readFileSync(path.join(shared, 'sessions-index.jsonl'), 'utf8');
    const before = index();
    fs.appendFileSync(path.join(shared, 'sessions-index.jsonl'), `${JSON.stringify({ conversationId: 'a', cwd: '/later' })}\n`);
    const after = index();
    fs.rmSync(path.join(shared, 'config.json'));
    await inProcess(home, 'return rt.loadUserConfig();');
    assert.equal(before.trim().split('\n').length, 1);
    assert.equal(index(), after);
  });
});

test('lock: a holder that lost it leaves the new one alone, one failure is enough to stop waiting, a read-only folder fails fast', async () => {
  await withTempDir(async (dir) => {
    const lock = path.join(dir, '.lock');
    withLock(dir, () => fs.writeFileSync(lock, 'taken by another process'));
    assert.equal(fs.readFileSync(lock, 'utf8'), 'taken by another process');
    const wait = (fn) => { const t = Date.now(); fn(); return Date.now() - t; };
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    assert.ok(wait(() => withLock(dir, () => 0)) >= 150);
    assert.ok(wait(() => { for (let i = 0; i < 5; i++) withLock(dir, () => 0); }) < 800);
    // A hook has one chance to write: it waits longer.
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    setLockWait(600);
    assert.ok(wait(() => withLock(dir, () => 0)) >= 550);
    setLockWait(200);
    // Another process is already dropping the old lock: left to it, unless it died too.
    const old = Date.now() / 1000 - 60;
    fs.utimesSync(lock, old, old);
    fs.writeFileSync(`${lock}.stale`, '');
    assert.equal(withLock(dir, () => 'ran'), undefined);
    fs.utimesSync(`${lock}.stale`, old, old);
    assert.equal(withLock(dir, () => 'ran', 1_000), 'ran');
    assert.deepEqual(fs.readdirSync(dir), []);
    // No folder can be made here: no wait at all.
    fs.writeFileSync(path.join(dir, 'file'), '');
    assert.ok(wait(() => assert.equal(withLock(path.join(dir, 'file', 'x'), () => 0, 1_000), undefined)) < 500);
  });
});

test('usage-cache.json: a damaged one is ignored, not shown as an error until it is deleted by hand', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const now = Date.now() - 1000;
    const groups = [{ id: 'gemini', name: 'Gemini Models', quotas: [{ id: 'g5', kind: 'five_hour', percentUsed: 42, resetsAt: now + H }] }];
    const gauges = async (saved) => {
      fs.rmSync(path.join(dir, 'state.json'), { force: true });
      fs.writeFileSync(path.join(dir, USAGE_FILE), JSON.stringify(saved));
      return (await callTool('sonar_snapshot', {}, opts)).structuredContent.gauges.filter((g) => g.key === 'five_hour').length;
    };
    assert.equal(await gauges({ usage: { groups, fetchedAt: now } }), 1);
    for (const bad of [{ groups: [null], fetchedAt: now }, { groups: 'x', fetchedAt: now }, { groups, fetchedAt: 'x' }, { groups, fetchedAt: -1e300 }, { groups, fetchedAt: String(now) }, { groups, fetchedAt: '' },
      { groups: [{ id: 'gemini', quotas: 'x' }], fetchedAt: now }, { groups: [{ id: 'gemini' }, { id: '3p' }], fetchedAt: now }, 'x']) {
      assert.equal(await gauges({ usage: bad }), 0, JSON.stringify(bad));
      // The figures of the status line, still sound, are used.
      assert.equal(await gauges({ usage: bad, cliUsage: { groups, fetchedAt: now } }), 1, JSON.stringify(bad));
      assert.equal(await gauges({ cliUsage: bad }), 0, JSON.stringify(bad));
    }
  });
});
