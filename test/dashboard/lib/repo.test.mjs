// Tests for repoStatus: only files inside the given folder count, not the rest of the enclosing repository.
import '../clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repoStatus } from '../../../plugin/dashboard/lib/repo.mjs';

// When run from a git hook, these env vars would target the real repo instead of the throwaway one
for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) delete process.env[name];

test('repoStatus: change outside dashboard ignored, change inside reported', () => {
  const root = mkdtempSync(join(tmpdir(), 'conso-repo-'));
  try {
    const here = join(root, 'plugin', 'dashboard');
    mkdirSync(here, { recursive: true });
    // Settings for this throwaway repo only: no machine identity, signing, or hooks
    const settings = ['user.name=test', 'user.email=test@invalid', 'commit.gpgsign=false', 'core.hooksPath=']
      .flatMap(r => ['-c', r]);
    const git = (...args) => execFileSync('git', ['-C', root, ...settings, ...args], { stdio: 'pipe' });
    git('init', '--quiet');
    assert.deepEqual(repoStatus(here), ['REPO: no commits yet, check failed']);
    writeFileSync(join(root, 'README.md'), 'a');
    writeFileSync(join(here, 'tarifs.json'), '{}');
    writeFileSync(join(root, '.gitignore'), 'plugin/dashboard/data/\n');
    git('add', '-A');
    git('commit', '--quiet', '-m', 'test');
    assert.deepEqual(repoStatus(here), []);

    writeFileSync(join(root, 'README.md'), 'b');
    writeFileSync(join(root, 'new.txt'), 'b');
    mkdirSync(join(here, 'data'));
    writeFileSync(join(here, 'data', 'donnees.json'), '{}');
    assert.deepEqual(repoStatus(here), []);

    writeFileSync(join(here, 'tarifs.json'), '{"a":1}');
    const [line, ...rest] = repoStatus(here);
    assert.equal(rest.length, 0);
    assert.match(line, /^REPO: 1 modified, new or deleted file\(s\).*plugin\/dashboard\/tarifs\.json \(modified\)$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
