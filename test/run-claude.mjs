// Runs `claude plugin test` against a temporary copy of `plugin/` plus `test/claude/sonar.test.tsx`
// so no test files need to live inside `plugin/`.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN_DIR = path.join(ROOT, 'plugin');
const TEST_FILE = path.join(ROOT, 'test', 'claude', 'sonar.test.tsx');
const IGNORED = new Set(['node_modules', '.DS_Store']);
/** Generated files and the dashboard's personal data, all ignored by git: paths relative to `plugin/`. */
const PRIVATE = /^(?:\.claude-plugin\/types|tsconfig\.json|dashboard\/(?:data|donnees|config\.local\.json.*|(?:releves|readings)\.json|page\/index\.doc\.json))$/;

/**
 * Copies `plugin/` (excluding local dev artifacts and personal data) and mounts `sonar.test.tsx` inside a temp folder,
 * then runs `claude plugin test` on it.
 * @param {string[]} extraArgs extra flags forwarded to `claude plugin test`
 * @returns {number} exit status of `claude plugin test`
 */
function run(extraArgs) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sonar-claude-test-'));
  try {
    fs.cpSync(PLUGIN_DIR, tmp, {
      recursive: true,
      filter: (src) => {
        const name = path.basename(src);
        if (IGNORED.has(name)) return false;
        const rel = path.relative(PLUGIN_DIR, src).split(path.sep).join('/');
        return !PRIVATE.test(rel);
      },
    });
    fs.mkdirSync(path.join(tmp, 'test'), { recursive: true });
    fs.copyFileSync(TEST_FILE, path.join(tmp, 'test', 'sonar.test.tsx'));

    const args = ['plugin', 'test', '.', ...extraArgs];
    let res = spawnSync('claude', args, { cwd: tmp, stdio: 'inherit' });
    if (res.error?.code === 'ENOENT' && process.platform === 'win32') {
      res = spawnSync('cmd.exe', ['/d', '/s', '/c', 'claude', ...args], { cwd: tmp, stdio: 'inherit' });
    }
    if (res.error) {
      console.error(`Failed to run claude plugin test: ${res.error.message}`);
      return 1;
    }
    return res.status ?? 1;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

process.exitCode = run(process.argv.slice(2));
