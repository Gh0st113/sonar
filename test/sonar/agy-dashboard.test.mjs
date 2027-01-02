import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

import { browserOpenCommands, parseDashboardPath } from '../../plugin/core/dashboard.mjs';
import { buildAndOpenDashboard, refreshInBackground } from '../../plugin/antigravity/lib/dashboard.mjs';
import { handleRpcMessage } from '../../plugin/antigravity/bin/mcp-server.mjs';

const CLI_PATH = fileURLToPath(new URL('../../plugin/dashboard/cli.mjs', import.meta.url));

test('parseDashboardPath & browserOpenCommands: custom CONSO_TOKENS_DIR, Windows rundll32 (&/%), Linux without openvt', () => {
  assert.equal(
    parseDashboardPath('tables -> /tmp/x\ndashboard -> /custom/out/dashboard.html\nCONTRÔLES : OK\n', '/home/u'),
    '/custom/out/dashboard.html',
  );
  assert.equal(
    parseDashboardPath('', '/Users/alice', '~/my-conso', path.sep),
    path.join('/Users/alice', 'my-conso', 'data', 'dashboard.html'),
  );
  assert.equal(
    parseDashboardPath('', '/Users/alice', '', path.sep),
    path.join('/Users/alice', '.conso-tokens', 'data', 'dashboard.html'),
  );
  assert.equal(
    parseDashboardPath('', '/Users/alice', '~/my-conso', '\\'),
    path.win32.join('/Users/alice', 'my-conso', 'data', 'dashboard.html'),
  );
  assert.equal(
    parseDashboardPath('', 'C:/Users/alice', '', '\\'),
    path.win32.join('C:/Users/alice', '.conso-tokens', 'data', 'dashboard.html'),
  );

  const winCmds = browserOpenCommands('C:/Users/R&D%TEMP%/data/dashboard.html', { platform: 'win32', systemRoot: 'C:\\Windows' });
  assert.deepEqual(winCmds, [[
    'C:\\Windows\\System32\\rundll32.exe',
    ['url.dll,FileProtocolHandler', 'C:\\Users\\R&D%TEMP%\\data\\dashboard.html'],
  ]]);
  const uncCmds = browserOpenCommands('\\\\nas\\home\\conso//data/dashboard.html', { platform: 'win32', systemRoot: 'C:\\Windows' });
  assert.deepEqual(uncCmds, [[
    'C:\\Windows\\System32\\rundll32.exe',
    ['url.dll,FileProtocolHandler', '\\\\nas\\home\\conso\\data\\dashboard.html'],
  ]]);

  const macCmds = browserOpenCommands('/Users/alice/dashboard.html', { platform: 'darwin' });
  assert.equal(macCmds[0][0], 'open');

  const linuxCmds = browserOpenCommands('/home/alice/dashboard.html', { platform: 'linux', isWsl: false });
  assert.deepEqual(linuxCmds.map(([bin]) => bin), ['xdg-open']);
  const wslCmds = browserOpenCommands('/home/alice/dashboard.html', { platform: 'linux', isWsl: true });
  assert.deepEqual(wslCmds.map(([bin]) => bin), ['wslview', 'xdg-open']);
});

test('buildAndOpenDashboard & end-to-end CLI: forwards custom quotaLogPath/SONAR_DATA_DIR and persists Antigravity across Claude runs', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sonar-agy-dash-'));
  try {
    const home = path.join(tmp, 'home');
    const sonarDir = path.join(tmp, 'custom-sonar-data');
    const customQuota = path.join(tmp, 'custom-quotas.jsonl');
    const consoDir = path.join(tmp, 'conso-store');

    // Minimal Claude + Antigravity logs so both views populate.
    const claudeProj = path.join(home, '.claude', 'projects', 'C--projet');
    fs.mkdirSync(claudeProj, { recursive: true });
    fs.writeFileSync(path.join(claudeProj, 's1.jsonl'), `${JSON.stringify({
      type: 'assistant',
      timestamp: '2026-12-20T10:00:00.000Z',
      message: { id: 'm1', model: 'claude-opus-5-6', usage: { input_tokens: 100, output_tokens: 50 } },
    })}\n`);

    const convId = '11111111-2222-3333-4444-555555555555';
    const agyLogs = path.join(home, '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs');
    fs.mkdirSync(agyLogs, { recursive: true });
    fs.writeFileSync(path.join(agyLogs, 'transcript.jsonl'), `${JSON.stringify({
      type: 'PLANNER_RESPONSE',
      step_index: 1,
      created_at: '2026-12-20T11:00:00.000Z',
      model: 'gemini-4-carbon-medium',
      input_tokens: 200,
      cache_read_tokens: 400,
      output_tokens: 80,
    })}\n`);

    fs.mkdirSync(sonarDir, { recursive: true });
    fs.writeFileSync(path.join(sonarDir, 'config.json'), JSON.stringify({
      language: 'fr',
      quotaLog: true,
      quotaLogPath: customQuota,
    }));
    fs.writeFileSync(path.join(sonarDir, 'sessions-index.jsonl'), `${JSON.stringify({
      conversationId: convId,
      cwd: '/work/sonar-audit',
    })}\n`);
    fs.writeFileSync(customQuota, `${JSON.stringify({
      ts: '2026-12-20T11:05:00.000Z',
      source: 'antigravity',
      pool: 'gemini',
      seven_day: { pct: 42, resets_at: '2026-12-25T10:00:00.000Z' },
    })}\n`);

    let openedPath = null;
    const res = await buildAndOpenDashboard({
      homeDir: home,
      dataDir: sonarDir,
      quotaLogPath: customQuota,
      env: { CONSO_TOKENS_DIR: consoDir },
      openFile: async (p) => { openedPath = p; return true; },
    });

    assert.equal(res.ok, true);
    assert.equal(res.opened, true);
    assert.equal(openedPath, path.join(consoDir, 'data', 'dashboard.html'));
    assert.ok(fs.existsSync(openedPath));

    const firstHtml = fs.readFileSync(openedPath, 'utf8');
    const firstJson = JSON.parse(/<script id="conso-data" type="application\/json">([\s\S]*?)<\/script>/.exec(firstHtml)[1]);
    assert.ok(Array.isArray(firstJson.jours_antigravity) && firstJson.jours_antigravity.length === 1);
    assert.ok(Array.isArray(firstJson.quotas_antigravity) && firstJson.quotas_antigravity.length >= 1, 'custom quotaLogPath was read');

    // Subsequent update as Claude runs it (no Antigravity env vars):
    // 1) Priority of sonar-refresh.json: antigravity.dataDir alone (no ~/.gemini/sonar/config.json) finds customQuota.
    const cleanEnv = { ...process.env, HOME: home, USERPROFILE: home, CONSO_TOKENS_DIR: consoDir };
    for (const name of ['CONSO_TOKENS_ANTIGRAVITY', 'SONAR_DATA_DIR', 'SONAR_AGY_QUOTA_LOG']) delete cleanEnv[name];
    execFileSync(process.execPath, [CLI_PATH, 'update', '--sonar'], { env: cleanEnv, stdio: 'pipe' });

    const secondHtml = fs.readFileSync(openedPath, 'utf8');
    const secondJson = JSON.parse(/<script id="conso-data" type="application\/json">([\s\S]*?)<\/script>/.exec(secondHtml)[1]);
    assert.ok(Array.isArray(secondJson.jours_antigravity) && secondJson.jours_antigravity.length === 1, 'Claude run did not wipe Antigravity tables');
    assert.deepEqual(secondJson.quotas_antigravity, firstJson.quotas_antigravity, 'sonar-refresh.json antigravity.dataDir preserved custom quotaLogPath without ~/.gemini/sonar/config.json');

    // 2) Fallback to ~/.gemini/sonar/config.json when sonar-refresh.json has antigravity.dataDir: null.
    const refreshPath = path.join(consoDir, 'data', 'sonar-refresh.json');
    const refresh = JSON.parse(fs.readFileSync(refreshPath, 'utf8'));
    refresh.antigravity = { dataDir: null };
    fs.writeFileSync(refreshPath, JSON.stringify(refresh));
    const sharedDir = path.join(home, '.gemini', 'sonar');
    fs.mkdirSync(sharedDir, { recursive: true });
    fs.copyFileSync(path.join(sonarDir, 'config.json'), path.join(sharedDir, 'config.json'));
    execFileSync(process.execPath, [CLI_PATH, 'update', '--sonar'], { env: cleanEnv, stdio: 'pipe' });

    const thirdHtml = fs.readFileSync(openedPath, 'utf8');
    const thirdJson = JSON.parse(/<script id="conso-data" type="application\/json">([\s\S]*?)<\/script>/.exec(thirdHtml)[1]);
    assert.deepEqual(thirdJson.quotas_antigravity, firstJson.quotas_antigravity, 'fallback to ~/.gemini/sonar/config.json preserved custom quotaLogPath when dataDir is null');

    // MCP sonar_dashboard forwards dataDir and custom quotaLogPath automatically.
    let forwardedEnv = null;
    await handleRpcMessage(
      { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'sonar_dashboard', arguments: {} } },
      {
        dataDir: sonarDir,
        homeDir: home,
        skipUsageFetch: true,
        runUpdate: async (_h, env) => { forwardedEnv = env; return openedPath; },
        openFile: async () => true,
      },
    );
    assert.equal(forwardedEnv?.SONAR_DATA_DIR, sonarDir);
    assert.equal(path.resolve(forwardedEnv?.SONAR_AGY_QUOTA_LOG ?? ''), path.resolve(customQuota));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// Home folder and CONSO_TOKENS_DIR for one test, put back at its end.
function setDashboardHome(t, vars) {
  const names = ['HOME', 'USERPROFILE', 'CONSO_TOKENS_DIR'];
  const before = names.map(name => [name, process.env[name]]);
  const set = ([name, value]) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; };
  t.after(() => before.forEach(set));
  delete process.env.CONSO_TOKENS_DIR;
  Object.entries(vars).forEach(set);
}

test('refreshInBackground: detached, no window, no browser; nothing on an old Node.js; never throws', t => {
  setDashboardHome(t, { CONSO_TOKENS_DIR: '/custom/conso' });
  const started = [];
  let unrefs = 0;
  const child = Object.assign(new EventEmitter(), { unref: () => { unrefs++; } });
  const start = (...args) => { started.push(args); return child; };
  refreshInBackground({ start });
  assert.deepEqual(started, [[
    process.execPath,
    [CLI_PATH, 'update', '--sonar', '--auto', '--auto-gap', '180000', '--auto-delay', '10000'],
    { detached: true, stdio: 'ignore', windowsHide: true },
  ]]);
  assert.equal(unrefs, 1);
  // The configured interval is forwarded to cli.mjs.
  refreshInBackground({ start, everyMs: 600_000 });
  assert.deepEqual(started[1][1], [CLI_PATH, 'update', '--sonar', '--auto', '--auto-gap', '600000', '--auto-delay', '10000']);
  // Reported after the start: without a listener, it would stop the hook.
  child.emit('error', new Error('EPERM'));
  refreshInBackground({ start, nodeVersion: '20.19.0' });
  assert.equal(started.length, 2);
  refreshInBackground({ start: () => { throw new Error('EPERM'); } });
});

test('refreshInBackground: starts even when the dashboard was never opened', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sonar-agy-never-opened-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  setDashboardHome(t, { HOME: home, USERPROFILE: home });
  let started = 0;
  const start = () => { started++; return Object.assign(new EventEmitter(), { unref() {} }); };
  refreshInBackground({ start });
  assert.equal(started, 1);
});

test('buildAndOpenDashboard: no htmlPath is a failure, and openFile is never called with undefined', async () => {
  let opened = false;
  const res = await buildAndOpenDashboard({
    homeDir: os.tmpdir(),
    runUpdate: async () => undefined,
    openFile: async () => { opened = true; return true; },
  });
  assert.deepEqual(res, { ok: false });
  assert.equal(opened, false);
});
