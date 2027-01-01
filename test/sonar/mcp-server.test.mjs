import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';

import {
  H, D, iso, REPO_ROOT, MANIFEST, withTempDir, callTool, useFakeHome,
} from './antigravity-helpers.mjs';
import { persistQuotaReadings } from '../../plugin/antigravity/lib/quota-log.mjs';
import { USAGE_FILE, loadUserConfig, saveState, saveUserConfig } from '../../plugin/antigravity/lib/store.mjs';
import { fetchAgyUsage } from '../../plugin/antigravity/lib/usage.mjs';
import { PALETTE } from '../../plugin/core/gauge.mjs';
import { handleRpcMessage, TOOLS } from '../../plugin/antigravity/bin/mcp-server.mjs';

useFakeHome();

test('mcp-server.mjs: full MCP App JSON-RPC contract (initialize, tools/list, resources/read, sonar_open, sonar_set_config)', async () => {
  await withTempDir(async (dir) => {
    // Temp home and a pinned language: the result must not depend on the machine's locale or real conversations.
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    saveUserConfig({ language: 'en' }, dir);
    const init = await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, opts);
    assert.equal(init.result.protocolVersion, '2025-03-26');
    assert.ok(init.result.capabilities.tools);
    assert.ok(init.result.capabilities.resources);

    // Notifications return null.
    assert.equal(await handleRpcMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, opts), null);

    const toolsRes = await handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, opts);
    const openTool = toolsRes.result.tools.find((t) => t.name === 'sonar_open');
    const snapTool = toolsRes.result.tools.find((t) => t.name === 'sonar_snapshot');
    const cfgTool = toolsRes.result.tools.find((t) => t.name === 'sonar_set_config');
    assert.equal(openTool._meta.ui.resourceUri, 'ui://sonar/app.html');
    assert.deepEqual(
      openTool._meta['com.google.antigravity/ui'].entrypoints.map((e) => e.type),
      ['aux_pane', 'global'],
    );
    assert.deepEqual(snapTool._meta.ui.visibility, ['app']);
    assert.deepEqual(cfgTool._meta.ui.visibility, ['app']);
    // The schema advertises null as clearly as its type does: strict hosts check enum membership.
    assert.deepEqual(cfgTool.inputSchema.properties.ttlForced.enum, ['auto', '5m', '1h', null]);

    const resRead = await handleRpcMessage({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'ui://sonar/app.html' } }, opts);
    const content = resRead.result.contents[0];
    assert.equal(content.mimeType, 'text/html;profile=mcp-app');
    assert.ok(content.text.startsWith('<!doctype html>'));
    assert.ok(Buffer.byteLength(content.text, 'utf8') < 10 * 1024 * 1024);

    // Seed cached quota so sonar_open({}) returns real gauges even with skipUsageFetch.
    persistQuotaReadings([{ id: 'gemini', quotas: [
      { kind: 'five_hour', percentUsed: 30, resetsAt: iso(Date.now() + 2 * H) },
      { kind: 'seven_day', percentUsed: 45, resetsAt: iso(Date.now() + 3 * D) },
    ] }], Date.now(), {}, dir);

    // Entrypoint launch with empty `{}` must succeed and return structuredContent + content.
    const emptyLaunch = await handleRpcMessage({
      jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'sonar_open', arguments: {} },
    }, opts);
    assert.ok(emptyLaunch.result.content[0].text.length > 0);
    // The panel only draws these: a red end past the time elapsed would mean the colour rule is not the shared one.
    const bars = emptyLaunch.result.structuredContent.gauges.filter((g) => g.bars).map((g) => [g.key, g.color, g.bars]);
    assert.deepEqual(bars, [['five_hour', PALETTE.time, [[30, PALETTE.time]]], ['seven_day', PALETTE.time, [[45, PALETTE.time]]]]);

    // Unknown command shows Antigravity help (not the one for Claude's plugin options).
    const badCmd = await handleRpcMessage({
      jsonrpc: '2.0', id: 50, method: 'tools/call', params: { name: 'sonar_open', arguments: { args: 'bogus' } },
    }, opts);
    assert.match(badCmd.result.structuredContent.message, /\/sonar log on\|off/);
    assert.doesNotMatch(badCmd.result.structuredContent.message, /sonar@sonar-mods/);

    // Command via sonar_open persists settings.
    const cmdRes = await handleRpcMessage({
      jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'sonar_open', arguments: { args: 'lang fr' } },
    }, opts);
    assert.equal(cmdRes.result.structuredContent.lang, 'fr');
    assert.equal(cmdRes.result.structuredContent.message, 'Langue : français.');
    assert.equal(loadUserConfig(dir).language, 'fr');

    // Segments saved under their French names or aliases reach the panel under the ids its checkboxes use.
    const segRes = await handleRpcMessage({
      jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'sonar_set_config', arguments: { segments: 'quotas,depot,cout' } },
    }, opts);
    assert.equal(segRes.result.structuredContent.config.segments, 'quotas,repo,cost');

    // App-only sonar_set_config persists eagerly.
    const setRes = await handleRpcMessage({
      jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'sonar_set_config', arguments: { ttlForced: '1h', banner: true } },
    }, opts);
    assert.equal(setRes.result.structuredContent.ttlKey, '1h');
    assert.equal(setRes.result.structuredContent.bannerOn, true);
    assert.equal(loadUserConfig(dir).ttlForced, '1h');
  });
});

test('mcp-server.mjs stdio smoke test (including through symlink): answers initialize + tools/list', async () => {
  await withTempDir(async (dir) => {
    const linkDir = path.join(dir, 'linked-plugin');
    // A junction needs neither Developer Mode nor admin rights on Windows.
    fs.symlinkSync(path.join(REPO_ROOT, 'plugin'), linkDir, process.platform === 'win32' ? 'junction' : 'dir');
    const serverPath = path.join(linkDir, 'antigravity/bin/mcp-server.mjs');
    const dataDir = path.join(dir, 'data');
    const child = spawn(process.execPath, [serverPath, `--data-dir=${dataDir}`], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, HOME: dir, USERPROFILE: dir },
    });
    const replies = [];
    let buf = '';
    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('MCP server stdio timeout')), 5000);
      child.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line) replies.push(JSON.parse(line));
          if (replies.length === 2) {
            clearTimeout(timer);
            resolve();
          }
        }
      });
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
    child.stdin.end();
    await done;
    child.kill();
    assert.equal(replies[0].result.serverInfo.name, 'sonar');
    assert.equal(replies[1].result.tools.length, 4);
  });
});

test('sonar_dashboard and /sonar dashboard: runs update and opens dashboard.html', async () => {
  await withTempDir(async (dir) => {
    const htmlPath = path.join(dir, '.conso-tokens', 'data', 'dashboard.html');
    const opened = [];
    const opts = {
      dataDir: dir,
      homeDir: dir,
      skipUsageFetch: true,
      runUpdate: async () => htmlPath,
      openFile: async (p) => { opened.push(p); return true; },
    };
    saveUserConfig({ language: 'en' }, dir);

    const direct = await callTool('sonar_dashboard', {}, opts);
    assert.equal(direct.isError, undefined);
    assert.equal(direct.structuredContent.ok, true);
    assert.equal(direct.structuredContent.opened, true);
    assert.equal(direct.structuredContent.path, '~/.conso-tokens/data/dashboard.html');
    assert.match(direct.structuredContent.message, /Dashboard opened: ~\/\.conso-tokens\/data\/dashboard\.html/);
    assert.deepEqual(opened, [htmlPath]);

    // Via /sonar tableau in French.
    saveUserConfig({ language: 'fr' }, dir);
    const viaCmd = await callTool('sonar_open', { args: 'tableau' }, opts);
    assert.match(viaCmd.structuredContent.message, /Tableau de bord ouvert : ~\/\.conso-tokens\/data\/dashboard\.html/);

    // Browser opener fails: path still reported cleanly.
    const noBrowser = await callTool('sonar_dashboard', {}, { ...opts, openFile: async () => false });
    assert.equal(noBrowser.structuredContent.ok, true);
    assert.equal(noBrowser.structuredContent.opened, false);
    assert.match(noBrowser.structuredContent.message, /Tableau de bord généré/);

    // Update error: isError returned without leaking local paths.
    const failed = await callTool('sonar_dashboard', {}, { ...opts, runUpdate: async () => { throw new Error(dir); } });
    assert.equal(failed.isError, true);
    assert.equal(failed.structuredContent.ok, false);
    // Node.js too old: said as such, and nothing is started.
    let started = false;
    const old = { ...opts, nodeVersion: '20.19.4', runUpdate: async () => { started = true; return htmlPath; } };
    const noNode = await callTool('sonar_dashboard', {}, old);
    assert.equal(noNode.isError, true);
    assert.match(noNode.structuredContent.message, /Node\.js 22\+/);
    assert.match((await callTool('sonar_open', { args: 'dashboard' }, old)).structuredContent.message, /Node\.js 22\+/);
    assert.equal(started, false);
    assert.equal((await callTool('sonar_dashboard', {}, { ...opts, nodeVersion: '22.0.0' })).structuredContent.ok, true);
    assert.doesNotMatch(failed.content[0].text, new RegExp(dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  });
});

test('tool arguments: checked against the declared inputSchema (unknown keys dropped, wrong types refused, nothing saved)', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    saveUserConfig({ language: 'en' }, dir);
    const refused = async (name, args, about) => {
      const before = loadUserConfig(dir);
      const res = await callTool(name, args, opts);
      assert.equal(res.isError, true, JSON.stringify(args));
      assert.match(res.content[0].text, about);
      assert.deepEqual(loadUserConfig(dir), before);
    };
    await refused('sonar_open', { forceRefresh: 'false' }, /forceRefresh/);
    await refused('sonar_open', { args: { banner: true } }, /args/);
    await refused('sonar_snapshot', ['x'], /arguments/);
    await refused('sonar_set_config', ['x', 'y'], /arguments/);
    await refused('sonar_open', 'x', /arguments/);
    assert.ok((await callTool('sonar_open', null, opts)).structuredContent);
    await refused('sonar_set_config', { banner: 'false' }, /banner/);
    for (const key of ['otherPools', 'quotaHistory']) await refused('sonar_set_config', { [key]: 'false' }, new RegExp(key));
    await refused('sonar_set_config', { clock: '13h' }, /clock/);
    await refused('sonar_set_config', { ttlForced: '2h' }, /ttlForced/);
    for (const key of ['paceWarn', 'paceAlert', 'quotaWarn', 'quotaAlert']) {
      for (const v of [-1, 101, '20']) await refused('sonar_set_config', { [key]: v }, new RegExp(`^Invalid value for ${key}\\.`));
      for (const v of [0, 100, null]) assert.equal((await callTool('sonar_set_config', { [key]: v }, opts)).isError, undefined);
      // Hand-edited, out of range: the value in use is shown.
      saveUserConfig({ [key]: 101 }, dir);
      assert.ok((await callTool('sonar_snapshot', {}, opts)).structuredContent.config[key] <= 90);
      saveUserConfig({ [key]: null }, dir);
    }
    for (const v of ['5m', '1h', null]) assert.equal((await callTool('sonar_set_config', { ttlForced: v }, opts)).isError, undefined);
    // One bad value refuses the whole call: half a change is never saved.
    await refused('sonar_set_config', { banner: true, quotaWarn: 'x' }, /quotaWarn/);

    // Models often send null for an optional argument: same as absent. Unknown and inherited names are dropped.
    assert.ok((await callTool('sonar_open', { args: null, cwd: null, conversationId: null, forceRefresh: null, extra: 1 }, opts)).structuredContent);
    const res = await callTool('sonar_set_config', JSON.parse('{"evil":1,"__proto__":{"x":1},"constructor":2,"banner":true,"hidden":null,"paceWarn":20}'), opts);
    assert.deepEqual(loadUserConfig(dir), { language: 'en', banner: true, paceWarn: 20 });
    // A valid value shows as saved, even while its pair is not consistent yet (20 > default alert).
    assert.equal(res.structuredContent.config.paceWarn, 20);
    // null resets the settings that declare it.
    await callTool('sonar_set_config', { paceWarn: null, ttlForced: 'auto' }, opts);
    assert.deepEqual(loadUserConfig(dir), { language: 'en', banner: true });

    // Hand-edited nonsense is not shown as if it were in use.
    saveUserConfig({ paceWarn: -5, quotaWarn: '80', clock: '13h', ttlForced: '2h', quotaLogPath: 'q.jsonl' }, dir);
    const shown = (await callTool('sonar_snapshot', {}, opts)).structuredContent.config;
    assert.deepEqual([shown.paceWarn, shown.quotaWarn, shown.clock, shown.ttlForced, shown.quotaLogPath], [5, 70, 'auto', 'auto', '']);

    saveUserConfig({ protectedBranches: 'main, release' }, dir);
    assert.equal((await callTool('sonar_snapshot', {}, opts)).structuredContent.config.protectedBranches, 'main,release');

    // The message follows the panel's language.
    saveUserConfig({ language: 'fr' }, dir);
    assert.match((await callTool('sonar_set_config', { quotaLogPath: 'q.jsonl' }, opts)).content[0].text, /refusée pour quotaLogPath : chemin absolu/);
  });
});

test('answers hold no local path: internal error, usage error stored by an older version', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    saveUserConfig({ language: 'en' }, dir);
    saveState({ lastUsageError: `Command failed: ${path.join(dir, 'agy.exe')} usage --json` }, dir, USAGE_FILE);
    assert.equal((await callTool('sonar_snapshot', {}, opts)).structuredContent.usage.error, 'agy usage failed');
    // Same safety in French, including a forged parenthesized path in usage-cache.json.
    saveUserConfig({ language: 'fr' }, dir);
    assert.equal((await callTool('sonar_snapshot', {}, opts)).structuredContent.usage.error, "échec d'agy usage");
    saveState({ lastUsageError: `agy usage failed (${path.join(dir, 'agy.exe')})` }, dir, USAGE_FILE);
    assert.equal((await callTool('sonar_snapshot', {}, opts)).structuredContent.usage.error, "échec d'agy usage");
    saveUserConfig({ language: 'en' }, dir);
    assert.equal((await callTool('sonar_snapshot', {}, opts)).structuredContent.usage.error, 'agy usage failed');
    // A failing agy: neither its command line nor its folder comes back. force: true is what reaches it here.
    const back = process.env.SONAR_AGY_BIN;
    process.env.SONAR_AGY_BIN = path.join(dir, 'no-such-agy');
    try {
      saveState({ lastUsageError: undefined, usage: { groups: [{ id: 'gemini', name: 'g', quotas: [{ kind: 'five_hour', percentUsed: 1 }] }], fetchedAt: Date.now() } }, dir, USAGE_FILE);
      const live = { ...opts, skipUsageFetch: false };
      assert.equal((await callTool('sonar_open', {}, live)).structuredContent.usage.error, undefined);
      assert.equal((await callTool('sonar_open', { forceRefresh: true }, live)).structuredContent.usage.error, 'agy CLI not found');
      saveUserConfig({ language: 'fr' }, dir);
      assert.equal((await callTool('sonar_open', { forceRefresh: true }, live)).structuredContent.usage.error, 'commande agy introuvable');
      saveUserConfig({ language: 'en' }, dir);
    } finally {
      if (back === undefined) delete process.env.SONAR_AGY_BIN;
      else process.env.SONAR_AGY_BIN = back;
    }
    const failing = (props) => fetchAgyUsage({ force: true, dataDir: dir, runExec: async () => { throw Object.assign(new Error(`Command failed: ${dir}`), props); } });
    assert.equal((await failing({ code: 1 })).error, 'agy usage failed (1)');
    assert.equal((await failing({ killed: true })).error, 'agy usage timed out');

    // Held by another process: the save gives up, and says so.
    fs.writeFileSync(path.join(dir, '.lock'), 'other');
    const res = await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'sonar_open', arguments: { args: 'hide' } } }, opts);
    assert.equal(res.result.isError, true);
    assert.match(res.result.content[0].text, /^(Setting not saved|Réglage non enregistré)/);
    const broken = { get name() { throw new TypeError(dir); } };
    assert.equal((await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: broken }, opts)).error.message, 'Sonar internal error (TypeError)');
  });
});

test('Settings: turning the banner on brings a hidden status line back, as /sonar banner does', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    saveUserConfig({ hidden: true }, dir);
    await callTool('sonar_set_config', { quotaLog: false }, opts);
    await callTool('sonar_set_config', { banner: false }, opts);
    assert.equal(loadUserConfig(dir).hidden, true);
    await callTool('sonar_set_config', { banner: true }, opts);
    assert.deepEqual(loadUserConfig(dir), { quotaLog: false, banner: true });
    await callTool('sonar_set_config', { banner: true, hidden: true }, opts);
    assert.equal(loadUserConfig(dir).hidden, true);
  });
});

test('manifest: skills is a list, agy before 1.4.5 does not load a plugin that gives a string', () => {
  assert.deepEqual(MANIFEST.skills, ['./antigravity/skills']);
});

test('version: both plugins carry the same one', () => {
  const claude = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin/.claude-plugin/plugin.json'), 'utf8'));
  assert.equal(MANIFEST.version, claude.version);
});

test('version: plugin.json is the only place to change', async () => {
  await withTempDir(async (dir) => {
    const copy = path.join(dir, 'plugin');
    for (const part of ['.antigravity-plugin', 'antigravity', 'core']) fs.cpSync(path.join(REPO_ROOT, 'plugin', part), path.join(copy, part), { recursive: true });
    // A byte order mark, which some editors add, changes nothing.
    fs.writeFileSync(path.join(copy, '.antigravity-plugin/plugin.json'), `\uFEFF${JSON.stringify({ ...MANIFEST, version: '9.8.7' })}`);
    const server = await import(pathToFileURL(path.join(copy, 'antigravity/bin/mcp-server.mjs')).href);
    const ask = async (method, params) => (await server.handleRpcMessage({ jsonrpc: '2.0', id: 1, method, params }, { dataDir: dir, homeDir: dir, skipUsageFetch: true })).result;
    assert.equal((await ask('initialize', {})).serverInfo.version, '9.8.7');
    const sent = [];
    const page = (await ask('resources/read', { uri: 'ui://sonar/app.html' })).contents[0].text;
    vm.runInNewContext(page.match(/<script>([\s\S]*)<\/script>/)[1], {
      window: { parent: { postMessage: (msg) => sent.push(msg) }, addEventListener() {} },
      document: { getElementById: () => ({ addEventListener() {}, querySelectorAll: () => [] }) },
      setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0,
    });
    assert.equal(sent[0].params.appInfo.version, '9.8.7');
    // Without it, the server still starts.
    fs.rmSync(path.join(copy, '.antigravity-plugin/plugin.json'));
    const bare = await import(`${pathToFileURL(path.join(copy, 'antigravity/bin/mcp-server.mjs')).href}?bare`);
    assert.equal((await bare.handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { dataDir: dir, homeDir: dir })).result.serverInfo.version, '0');
  });
});

test('text sent to the model with every request: short, and the skill header names what can be set', () => {
  const seen = TOOLS.filter((t) => !t._meta.ui.visibility).map(({ _meta, ...sheet }) => sheet);
  assert.deepEqual(seen.map((t) => t.name), ['sonar_open']);
  const [, header, body] = fs.readFileSync(path.join(REPO_ROOT, 'plugin/antigravity/skills/sonar/SKILL.md'), 'utf8').replaceAll('\r', '').split('---\n');
  assert.ok(JSON.stringify(seen[0]).length + header.length <= 750, 'it was 1,216 characters in an older version');
  for (const topic of ['banner', 'cache lifetime', 'language', 'clock', 'quota log']) assert.ok(header.replace(/\s+/g, ' ').includes(topic), topic);
  // The commands themselves are in the body.
  for (const command of ['banner', 'banner off', 'ttl`', 'ttl 5m', 'hide', 'show', 'lang en|fr|auto', 'clock 12h|24h|auto', 'log on|off', 'refresh']) assert.ok(body.includes(`/sonar ${command}`), command);
});
