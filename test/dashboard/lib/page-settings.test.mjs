// "Read Antigravity" switch, file side: precedence (config.local.json wins), page-settings.json, reloaded state,
// and history preserved when turned off. Temporary folders and simulated data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PAGE_SETTINGS_FILE, writePageSettings, capturePageSettings, readPageSettings,
} from '../../../plugin/dashboard/lib/page-settings.mjs';
import { chooseAntigravity } from '../../../plugin/dashboard/lib/settings.mjs';

const ROOT = fileURLToPath(new URL('../../../plugin/dashboard', import.meta.url));

function runUpdate(env) {
  execFileSync(process.execPath, [join(ROOT, 'aggregate.mjs')], { env, stdio: 'pipe' });
  execFileSync(process.execPath, [join(ROOT, 'export.mjs')], { env, stdio: 'pipe' });
}

// Single process, like the server: config.mjs is evaluated only once. `body` returns the value to inspect.
function withConfig(dir, body) {
  const configUrl = new URL('../../../plugin/dashboard/lib/config.mjs', import.meta.url).href;
  const probe = `
    import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    const [base] = process.argv.slice(1), config = join(base, 'config.local.json');
    const page = join(base, 'data', 'page-settings.json');
    const load = () => import(${JSON.stringify(configUrl)});
    const attempt = fn => { try { return fn(); } catch (e) { return e.message; } };
    console.log(JSON.stringify(await (async () => { ${body} })()));`;
  const env = { ...process.env, CONSO_TOKENS_DIR: dir, HOME: dir, USERPROFILE: dir };
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', probe, dir], {
    env, encoding: 'utf8',
  }));
}

async function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'conso-page-'));
  try { return await fn(dir); } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
}

test('rule: config key wins and locks, otherwise page choice, otherwise off', () => {
  const yes = { enabled: true }, no = { enabled: false };
  assert.deepEqual(chooseAntigravity(undefined, undefined), { enabled: false, locked: false });
  assert.deepEqual(chooseAntigravity(undefined, yes), { enabled: true, locked: false });
  assert.deepEqual(chooseAntigravity(yes, no), { enabled: true, locked: true });
  assert.deepEqual(chooseAntigravity(no, yes), { enabled: false, locked: true });
  assert.throws(() => chooseAntigravity(null, yes), /object/, 'a null key is present: not treated as absent');
});

test('page-settings.json: exact content read back as-is; absent means no choice', () => withDir(dir => {
  assert.equal(readPageSettings(dir), undefined);
  writeFileSync(join(dir, PAGE_SETTINGS_FILE), '{}');
  assert.equal(readPageSettings(dir), undefined, 'without the key, no choice');
  for (const enabled of [true, false]) {
    writePageSettings(dir, enabled);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, PAGE_SETTINGS_FILE), 'utf8')), { antigravity: { enabled } });
    assert.deepEqual(readPageSettings(dir), { enabled });
  }
  assert.deepEqual(readdirSync(dir), [PAGE_SETTINGS_FILE], 'no leftover temp file');
}));

test('corrupt page-settings.json: error names the file and explains how to fix, never silent "off"',
  () => withDir(dir => {
    for (const broken of ['', '{', 'null', '{"antigravity":true}', '{"antigravity":{"enabled":"yes"}}']) {
      writeFileSync(join(dir, PAGE_SETTINGS_FILE), broken);
      assert.throws(() => readPageSettings(dir), /page-settings\.json .*unreadable.*deleting it is enough/s, broken);
    }
    writePageSettings(dir, true);
    assert.deepEqual(readPageSettings(dir), { enabled: true }, 'writing repairs it');
  }));

test('capturePageSettings: absent, valid, or corrupt — restores without ever writing back a corrupt file',
  () => withDir(dir => {
    const file = join(dir, PAGE_SETTINGS_FILE);

    // 1. Absent initially: rollback deletes the file created in the meantime
    const restoreAbsent = capturePageSettings(dir);
    writePageSettings(dir, true);
    assert.equal(existsSync(file), true);
    restoreAbsent();
    assert.equal(existsSync(file), false);
    assert.equal(readPageSettings(dir), undefined);

    // 2. Valid existing file (boolean or empty object): exact content restored
    writePageSettings(dir, false);
    const beforeFalse = readFileSync(file, 'utf8');
    const restoreFalse = capturePageSettings(dir);
    writePageSettings(dir, true);
    restoreFalse();
    assert.equal(readFileSync(file, 'utf8'), beforeFalse);
    assert.deepEqual(readPageSettings(dir), { enabled: false });

    writeFileSync(file, '{}');
    const restoreEmpty = capturePageSettings(dir);
    writePageSettings(dir, true);
    restoreEmpty();
    assert.equal(readFileSync(file, 'utf8'), '{}');
    assert.equal(readPageSettings(dir), undefined);

    // 3. Corrupt: does not throw on capture and removes the file on rollback (never corrupt or stuck at true)
    for (const broken of ['corrupt', '{"antigravity":"yes"}']) {
      writeFileSync(file, broken);
      const restoreBroken = capturePageSettings(dir);
      writePageSettings(dir, true);
      restoreBroken();
      assert.equal(existsSync(file), false, broken);
      assert.equal(readPageSettings(dir), undefined, broken);
    }
  }));

test('state reloaded on every call while server is open: key added, removed, broken files', () => withDir(dir => {
  const states = withConfig(dir, `
    const { reloadAntigravity } = await load();
    const states = [reloadAntigravity()];
    const after = fn => { fn(); states.push(reloadAntigravity()); };
    after(() => writeFileSync(page, '{"antigravity":{"enabled":true}}'));
    after(() => writeFileSync(config, '{"antigravity":{"enabled":false}}'));
    after(() => writeFileSync(page, 'corrupt'));
    after(() => rmSync(config));
    after(() => writeFileSync(config, '{"antigravity":{"enabled":true},}'));
    after(() => writeFileSync(config, '{"antigravity":"yes"}'));
    return states;`);
  const state = (enabled, locked) => ({ enabled, locked });
  assert.deepEqual(states, [
    state(false, false), state(true, false),
    state(false, true), state(false, true), // config key wins even over a corrupt page file, which is not read
    state(false, false), // corrupt and no key: shown off so a click can repair it
    state(null, true), state(null, true), // config.local.json unreadable or invalid: cannot tell what it decides
  ]);
}));

test('corrupt page-settings.json before startup: server starts and can repair it, only computation fails',
  () => withDir(dir => {
    const [shown, compute, repaired] = withConfig(dir, `
      mkdirSync(join(base, 'data'));
      writeFileSync(page, 'corrupt');
      const cfg = await load();
      const seen = [cfg.reloadAntigravity(), attempt(() => cfg.ANTIGRAVITY.enabled)];
      writeFileSync(page, '{"antigravity":{"enabled":true}}');
      return [...seen, cfg.ANTIGRAVITY.enabled];`);
    assert.deepEqual(shown, { enabled: false, locked: false });
    assert.match(compute, /page-settings\.json .*unreadable/);
    assert.equal(repaired, true);
  }));

test('invalid antigravity key in config.local.json: rejected at startup, like all other keys',
  () => withDir(dir => {
    const message = withConfig(dir, `
      writeFileSync(config, '{"antigravity":"yes"}');
      return load().then(() => 'accepted', e => e.message);`);
    assert.match(message, /config\.local\.json: antigravity/);
  }));

test('turning off never erases history: turning back on restores identical figures',
  () => withDir(async home => {
    execFileSync(process.execPath, [join(ROOT, 'demo/generate-demo.mjs'), home], { stdio: 'ignore' });
    const base = join(home, '.conso-tokens'), dataDir = join(base, 'data');
    // Demo enables Antigravity via config key: switch to the page toggle here
    rmSync(join(base, 'config.local.json'));
    mkdirSync(dataDir, { recursive: true });
    const env = {
      ...process.env, HOME: home, USERPROFILE: home, CONSO_TOKENS_DIR: base,
      XDG_CONFIG_HOME: join(home, '.config'), APPDATA: join(home, 'AppData', 'Roaming'),
      LOCALAPPDATA: join(home, 'AppData', 'Local'),
    };
    const update = () => runUpdate(env);
    // Excluding date and already-read file list, which depend on run time
    const archive = () => {
      const read = JSON.parse(readFileSync(join(dataDir, 'archive-antigravity.json'), 'utf8'));
      return [read.reponses, read.compactages, read.conversations];
    };
    // Excluding read timestamp and quotas, which depend on run time
    const tables = () => Object.fromEntries(readdirSync(join(dataDir, 'export'))
      .filter(f => f.includes('_antigravity') && !/^(reglages|quotas)_/.test(f))
      .map(f => [f, readFileSync(join(dataDir, 'export', f), 'utf8')]));

    writePageSettings(dataDir, true);
    await update();
    const [archiveBefore, tablesBefore] = [archive(), tables()];
    assert.ok(archiveBefore.every(part => Object.keys(part).length > 0));
    assert.equal(Object.keys(tablesBefore).length, 6);

    writePageSettings(dataDir, false);
    await update();
    await update();
    assert.deepEqual(tables(), {}, 'the view disappears');
    assert.deepEqual(archive(), archiveBefore, 'history is untouched');

    // Worst case: its logs vanished in the meantime
    renameSync(join(home, '.gemini'), join(home, 'gemini-gone'));
    writePageSettings(dataDir, true);
    await update();
    assert.deepEqual(archive(), archiveBefore);
    assert.deepEqual(tables(), tablesBefore);
    assert.equal(existsSync(join(base, 'config.local.json')), false, 'config.local.json is never written');
  }));
