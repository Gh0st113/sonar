import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { H, T0, REPO_ROOT, withTempDir, useFakeHome } from './antigravity-helpers.mjs';
import { getGitRepoInfo } from '../../plugin/antigravity/lib/git.mjs';
import { loadState, saveState } from '../../plugin/antigravity/lib/store.mjs';

useFakeHome();

test('getGitRepoInfo: outside a git repository the miss is cached, so git is not spawned again at once', async () => {
  await withTempDir(async (dir) => {
    const cwd = path.join(dir, 'not-a-repo');
    fs.mkdirSync(cwd);
    // Keep git from finding a repository above the temp dir.
    const before = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = fs.realpathSync(dir);
    try {
      const opts = { useDiskCache: true, dataDir: dir };
      assert.equal(await getGitRepoInfo(cwd, { ...opts, now: T0 }), undefined);
      assert.equal(loadState(dir, 'git-cache.json')[path.resolve(cwd)].at, T0);
      // Within the cache window the record is reused, not rewritten.
      assert.equal(await getGitRepoInfo(cwd, { ...opts, now: T0 + 1000 }), undefined);
      assert.equal(loadState(dir, 'git-cache.json')[path.resolve(cwd)].at, T0);
    } finally {
      if (before === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
      else process.env.GIT_CEILING_DIRECTORIES = before;
    }
  });
});

test('getGitRepoInfo: a save drops disk records that are no longer fresh', async () => {
  await withTempDir(async (dir) => {
    const a = path.join(dir, 'a'), b = path.join(dir, 'b');
    for (const repo of [a, b]) {
      fs.mkdirSync(repo);
      assert.equal(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo }).status, 0);
    }
    const opts = (now) => ({ useDiskCache: true, dataDir: dir, now });
    await getGitRepoInfo(a, opts(T0));
    await getGitRepoInfo(b, opts(T0 + 10_000)); // a's record is now older than the 5 s window
    assert.deepEqual(Object.keys(loadState(dir, 'git-cache.json')), [path.resolve(b)]);
  });
});

test('getGitRepoInfo: a cache dated in the future (clock set back since) is not used', async () => {
  await withTempDir(async (dir) => {
    const git = (...args) => assert.equal(spawnSync('git', args, { cwd: dir }).status, 0);
    const branchAt = async (now, runExec) => (await getGitRepoInfo(dir, { useDiskCache: true, dataDir: dir, now, runExec }))?.branch;
    const failedGit = async () => { throw Object.assign(new Error('git unavailable'), { code: 'ENOENT' }); };
    git('init', '-q', '-b', 'main');
    // On disk, left by another process.
    saveState({ [path.resolve(dir)]: { at: T0 + H, value: { branch: 'old' } } }, dir, 'git-cache.json');
    assert.equal(await branchAt(T0), 'main');
    // A future memory entry is not used as an error fallback either.
    assert.equal(await branchAt(T0 - H, failedGit), undefined);
    // In memory.
    git('checkout', '-q', '-b', 'next');
    assert.equal(await branchAt(T0 - H), 'next');
    // An older entry remains the fallback when git fails.
    assert.equal(await branchAt(T0 - H + 60_000, failedGit), 'next');
  });
});

test('git is never taken from the workspace folder (Windows looks there first)', async () => {
  await withTempDir(async (dir) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'));
    const run = (cmd, args) => spawnSync(cmd, args, { cwd: dir, env: { ...env, SONAR_DATA_DIR: dir }, encoding: 'utf8' });
    assert.equal(run('git', ['init', '-q', '-b', 'main']).status, 0);
    // A harmless Windows program under git's name: it knows none of git's options, so no branch would come back.
    if (process.platform === 'win32') fs.copyFileSync(path.join(process.env.SystemRoot, 'System32', 'whoami.exe'), path.join(dir, 'git.exe'));
    const url = pathToFileURL(path.join(REPO_ROOT, 'plugin/antigravity/lib/git.mjs')).href;
    const child = run(process.execPath, ['--input-type=module', '-e', `import { getGitRepoInfo } from '${url}'; console.log((await getGitRepoInfo(process.cwd()))?.branch);`]);
    assert.equal(child.stdout.trim(), 'main', child.stderr);
  });
});
