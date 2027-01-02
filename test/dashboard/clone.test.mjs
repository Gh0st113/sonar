// Tests for the dashboard run from a sonar clone (plugin/dashboard): base folder, --sonar option, and data
// safety guard. Code is copied into a fake repository with a fake home directory: nothing is read or written
// elsewhere. Run: node --test
import './clean-env.mjs';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const CODE = fileURLToPath(new URL('../../plugin/dashboard', import.meta.url));
const PRICES_PAGE = fileURLToPath(new URL('./test-pricing-20261113.md', import.meta.url));
// Any local personal data: never copied
const PERSONAL = /^(?:data|donnees|config\.local\.json.*|releves\.json|readings\.json)$/;
// Real path: temp dir may be a symlink (macOS) or short name (Windows), which Node resolves for the code
const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'conso-clone-')));
after(() => rmSync(base, { recursive: true, force: true }));

let counter = 0;
// Fresh fake repo per test: { root, here, home, run(script, args, env) }
function fakeRepo({ git = true } = {}) {
  const dir = join(base, String(counter++));
  const root = join(dir, 'sonar');
  const here = join(root, 'plugin', 'dashboard');
  const home = join(dir, 'home');
  const logs = join(home, '.claude', 'projects', 'C--projet');
  mkdirSync(logs, { recursive: true });
  writeFileSync(join(logs, 's1.jsonl'), `${JSON.stringify({
    type: 'assistant',
    timestamp: '2026-11-15T10:00:00.000Z',
    message: { id: 'msg_clone', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 20 } },
  })}\n`);
  cpSync(CODE, here, { recursive: true, filter: f => !PERSONAL.test(relative(CODE, f)) });
  mkdirSync(join(root, 'plugin', '.claude-plugin'));
  writeFileSync(join(root, 'plugin', '.claude-plugin', 'plugin.json'), '{}');
  // A worktree has a .git file: its presence is enough
  if (git) writeFileSync(join(root, '.git'), 'gitdir: absent\n');
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const name of ['CONSO_TOKENS_DIR', 'CONSO_TOKENS_SONAR', 'CONSO_TOKENS_ANTIGRAVITY', 'CLAUDE_CONFIG_DIR'])
    delete env[name];
  const run = (script, args = [], extra = {}) => spawnSync(process.execPath, [join(here, script), ...args],
    { cwd: dir, env: { ...env, ...extra }, encoding: 'utf8' });
  return { root, here, home, run };
}
const archive = dir => join(dir, 'archive-appels.json');

test('clone: update reads and stores archive in plugin/dashboard/data without touching ~/.conso-tokens', () => {
  const { here, home, run } = fakeRepo();
  const r = run('cli.mjs', ['update']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(archive(join(here, 'data'))));
  assert.ok(existsSync(join(here, 'data', 'dashboard.html')));
  assert.equal(existsSync(join(home, '.conso-tokens')), false);
  // First run prints a notice, without suggesting copying tarifs.json over the git-tracked one
  assert.match(r.stdout, /new counter archive/);
  assert.doesNotMatch(r.stdout, /tarifs\.json/);
  assert.doesNotMatch(run('cli.mjs', ['update']).stdout, /new counter archive/);
});

test('installed plugin (no .git): always uses ~/.conso-tokens', () => {
  const { here, home, run } = fakeRepo({ git: false });
  const r = run('cli.mjs', ['update']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(archive(join(home, '.conso-tokens', 'data'))));
  assert.equal(existsSync(join(here, 'data')), false);
  assert.match(r.stdout, /tarifs\.json/);
});

test('clone: update --sonar keeps ~/.conso-tokens for aggregate and export despite every clone marker', () => {
  const { here, home, run } = fakeRepo();
  // Intentionally invalid clone config: reading it would fail the run
  writeFileSync(join(here, 'config.local.json'), 'unreadable');
  mkdirSync(join(here, 'donnees'));
  const r = run('cli.mjs', ['update', '--sonar', '--full']);
  assert.equal(r.status, 0, r.stderr);
  const data = join(home, '.conso-tokens', 'data');
  assert.ok(existsSync(archive(data)));
  assert.ok(existsSync(join(data, 'dashboard.html')));
  assert.equal(existsSync(archive(join(here, 'donnees'))), false);
});

test('clone: each first archive reports the other installation\'s archive, once', () => {
  const { here, home, run } = fakeRepo();
  assert.doesNotMatch(run('cli.mjs', ['update', '--sonar']).stdout, /another archive/);
  const r = run('cli.mjs', ['update']);
  assert.ok(r.stdout.includes(`another archive exists in ${join(home, '.conso-tokens', 'data')}`), r.stdout);
  assert.doesNotMatch(run('cli.mjs', ['update']).stdout, /another archive/);
  rmSync(join(home, '.conso-tokens'), { recursive: true });
  const bySonar = run('cli.mjs', ['update', '--sonar']);
  assert.ok(bySonar.stdout.includes(`another archive exists in ${join(here, 'data')}`), bySonar.stdout);
});

test('--sonar: reserved for update, once only; CONSO_TOKENS_DIR still takes precedence', () => {
  const { home, run } = fakeRepo();
  for (const args of [['aggregate', '--sonar'], ['export', '--sonar'], ['prices', '--sonar'], ['page', '--sonar'],
    ['update', '--sonar', '--sonar']]) {
    const r = run('cli.mjs', args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /unknown option "--sonar"/);
  }
  const elsewhere = join(home, 'elsewhere');
  assert.equal(run('cli.mjs', ['update']).status, 0);
  const forced = run('cli.mjs', ['update', '--sonar'], { CONSO_TOKENS_DIR: elsewhere });
  assert.equal(forced.status, 0, forced.stderr);
  assert.doesNotMatch(forced.stdout, /another archive/);
  assert.ok(existsSync(archive(join(elsewhere, 'data'))));
  assert.equal(existsSync(join(home, '.conso-tokens')), false);
});

test('guard: inside the repo, dataDir only allowed in data/ or donnees/ of the dashboard', () => {
  const { root, here, home, run } = fakeRepo();
  const tryDir = dataDir => {
    writeFileSync(join(here, 'config.local.json'), JSON.stringify({ dataDir }));
    return run('cli.mjs', ['update']);
  };
  for (const allowed of ['data', './donnees', 'data/pc1', join(home, 'conso'), '../../../outside-repo'])
    assert.equal(tryDir(allowed).status, 0, allowed);
  for (const refused of ['../data', '../../data', './other', '.', '..', '../..', '../core', join(root, 'docs')]) {
    const r = tryDir(refused);
    assert.notEqual(r.status, 0, refused);
    assert.match(r.stderr, /dataDir \(or dossierDonnees\).*inside the sonar repository/, refused);
    assert.ok(r.stderr.includes(`A relative path starts from ${here}`), r.stderr);
  }
  for (const d of [join(root, 'data'), join(root, 'plugin', 'data'), join(here, 'other'), join(root, 'docs')])
    assert.equal(existsSync(d), false, d);
});

test('guard: symlinks, different casing, or names with ":" cannot bypass it', () => {
  const { root, here, home, run } = fakeRepo();
  // Junction on Windows: requires no special privileges, unlike a symlink
  const link = join(home, 'link');
  symlinkSync(root, link, 'junction');
  const refusedList = [link, join(link, 'conso', 'new'), join(link, 'docs')];
  // Case-insensitive filesystem? True on Windows and macOS by default
  const uppercase = root.toUpperCase();
  if (existsSync(uppercase)) refusedList.push(join(uppercase, 'conso'));
  if (process.platform !== 'win32') refusedList.push(join(root, 'c:conso'));
  for (const refused of refusedList) for (const args of [['update'], ['prices', '--page', PRICES_PAGE]]) {
    const r = run('cli.mjs', args, { CONSO_TOKENS_DIR: refused });
    assert.notEqual(r.status, 0, `${args[0]} ${refused}`);
    assert.match(r.stderr, /CONSO_TOKENS_DIR .*inside the sonar repository/);
  }
  for (const name of ['data', 'tarifs.json', 'conso', 'docs', 'c:conso'])
    assert.equal(existsSync(join(root, name)), false, name);
  // Through the link too, dashboard's data/ remains allowed; a symlinked data/ pointing elsewhere works as well
  assert.equal(run('cli.mjs', ['update'], { CONSO_TOKENS_DIR: join(link, 'plugin', 'dashboard') }).status, 0);
  rmSync(join(here, 'data'), { recursive: true });
  const elsewhere = join(home, 'elsewhere');
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, join(here, 'data'), 'junction');
  assert.equal(run('cli.mjs', ['update']).status, 0);
  assert.ok(existsSync(archive(elsewhere)));
});

test('guard: CONSO_TOKENS_DIR inside the repo is refused for update (even --sonar) and prices', () => {
  const { root, here, run } = fakeRepo();
  const bundled = readFileSync(join(here, 'tarifs.json'), 'utf8');
  for (const refused of [root, join(root, 'conso'), join(root, 'plugin'), join(here, 'lib')]) {
    const env = { CONSO_TOKENS_DIR: refused };
    for (const args of [['update'], ['update', '--sonar'], ['prices', '--page', PRICES_PAGE]]) {
      const r = run('cli.mjs', args, env);
      assert.notEqual(r.status, 0, `${args[0]} ${refused}`);
      assert.match(r.stderr, /CONSO_TOKENS_DIR .*inside the sonar repository/);
    }
    for (const name of ['data', 'tarifs.json']) assert.equal(existsSync(join(refused, name)), false);
  }
  const allowed = { CONSO_TOKENS_DIR: join(here, 'data') };
  assert.equal(run('cli.mjs', ['update', '--sonar'], allowed).status, 0);
  assert.equal(run('cli.mjs', ['prices', '--page', PRICES_PAGE], allowed).status, 0);
  assert.ok(existsSync(join(here, 'data', 'tarifs.json')));
  assert.equal(readFileSync(join(here, 'tarifs.json'), 'utf8'), bundled);
  // Without env var, a clone updates its own tarifs.json as before
  assert.equal(run('cli.mjs', ['prices', '--page', PRICES_PAGE]).status, 0);
  assert.notEqual(readFileSync(join(here, 'tarifs.json'), 'utf8'), bundled);
});
