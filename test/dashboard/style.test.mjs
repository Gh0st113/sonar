// 120-character rule (AGENTS.md, "Code style") as a ratchet: pre-existing long lines are counted per file here and
// may only decrease. A file that gains one, or a new file that has any, fails. After shortening lines, lower the
// file's ceiling (the test reminds you) so they cannot creep back in.
// Counted in characters (code points), not bytes: "…" or "é" counts as 1.
// Run: node --test
import './clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const MAX_LENGTH = 120;
// Per-file ceilings for strings that cannot be split without altering them (messages, test titles).
const CEILINGS = {
  'plugin/dashboard/page/index.html': 1,
};

// Tracked (and new non-ignored) files only: no local data or generated files. Outside a git clone (copy without
// .git), skip rather than counting files that do not belong to the repository.
// `.git` is a directory in a clone and a file in a worktree: existsSync handles both.
function hasGit(dir) {
  let current = dir;
  for (;;) {
    if (existsSync(join(current, '.git'))) return true;
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

function codeFiles() {
  if (!hasGit(root)) return null;
  const output = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'plugin/dashboard', 'test/dashboard'],
    { cwd: root, encoding: 'utf8' },
  );
  return [...new Set(output.split('\0'))].filter(f => (
    /\.(?:mjs|js|css|html)$/.test(f) && !f.startsWith('plugin/dashboard/page/vendor/') && existsSync(join(root, f))
  ));
}

const files = codeFiles();

test('style: no more lines over 120 characters than each file\'s ceiling', {
  skip: files ? false : 'not a git clone',
}, () => {
  const overages = [];
  const toLower = [];
  for (const file of files) {
    const lines = readFileSync(join(root, file), 'utf8').split(/\r?\n/);
    const longLines = lines.flatMap((line, i) => ([...line].length > MAX_LENGTH ? [i + 1] : []));
    const ceiling = CEILINGS[file] ?? 0;
    if (longLines.length > ceiling) {
      overages.push(`${file}: ${longLines.length} > ${ceiling} (lines ${longLines.join(', ')})`);
    } else if (longLines.length < ceiling) {
      toLower.push(`${file}: ${ceiling} -> ${longLines.length}`);
    }
  }
  assert.deepEqual(overages, [], `lines over ${MAX_LENGTH} characters:\n${overages.join('\n')}`);
  assert.deepEqual(toLower, [], `nice, lower CEILINGS in style.test.mjs:\n${toLower.join('\n')}`);
});

test('style: every ceiling targets a tracked file', { skip: files ? false : 'not a git clone' }, () => {
  const stale = Object.keys(CEILINGS).filter(f => !files.includes(f));
  assert.deepEqual(stale, [], `ceilings to remove from style.test.mjs: ${stale.join(', ')}`);
});
