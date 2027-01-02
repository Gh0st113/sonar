// npm package contents: `files` in package.json is a hand-maintained allowlist. A forgotten module breaks the
// published package while the clone still works (the clone has all files): these tests catch it before publish.
// Run: node --test
import './clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATIC_ASSETS } from '../../plugin/dashboard/lib/server.mjs';

const here = fileURLToPath(new URL('../../plugin/dashboard', import.meta.url));
const pkg = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
const files = new Set(pkg.files);
const toPosix = filePath => filePath.split('\\').join('/');

// Static relative imports (`from './x.mjs'`), side-effect imports (`import './x.mjs'`), dynamic imports
// (`import('./x.mjs')`), root files (`here` / `HERE` / `codeDir`) read or spawned via `join(...)`, and scripts
// launched by name in cli.mjs. Comments stripped to ignore examples cited in docs.
function dependencies(file) {
  const code = readFileSync(join(here, file), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  const pattern = /(?:from\s+|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
  const relative = [...code.matchAll(pattern)].map(m => toPosix(normalize(join(dirname(file), m[1]))));
  const rootFiles = [
    ...code.matchAll(/join\(\s*(?:here|HERE|codeDir)\s*,\s*['"]([\w./-]+\.(?:mjs|js|json))['"]\s*\)/g),
  ].map(m => toPosix(normalize(m[1])));
  if (file === 'cli.mjs') rootFiles.push(...[...code.matchAll(/'([\w-]+\.mjs)'/g)].map(m => m[1]));
  return [...relative, ...rootFiles];
}

test('package: every file reached from the conso-tokens CLI is in files', () => {
  const seen = new Set();
  const queue = [pkg.bin['conso-tokens']];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    // Every reached file is checked (including tarifs.json); only JS modules are parsed further.
    if (file.endsWith('.mjs') || file.endsWith('.js')) queue.push(...dependencies(file));
  }
  const missing = [...seen].filter(f => !files.has(f));
  assert.deepEqual(missing, [], `add to files in package.json: ${missing.join(', ')}`);
});

test('package: every module in lib/ (excluding tests), including subdirectories, is in files', () => {
  const modules = readdirSync(join(here, 'lib'), { recursive: true }).map(toPosix)
    .filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs'));
  const missing = modules.map(f => `lib/${f}`).filter(f => !files.has(f));
  assert.deepEqual(missing, [], `add to files in package.json: ${missing.join(', ')}`);
});

test('package: the page and every server-served asset are in files and cover the page/ graph', () => {
  const served = new Set([...STATIC_ASSETS.values()].map(a => toPosix(a.file)));
  const html = readFileSync(join(here, 'page/index.html'), 'utf8');
  const initial = [...html.matchAll(/\b(?:href|src)="([^"#?:]+)"/g)].map(m => toPosix(normalize(m[1])));
  const reached = new Set();
  const queue = [...initial];
  while (queue.length) {
    const rel = queue.pop();
    if (reached.has(rel)) continue;
    reached.add(rel);
    if (rel.endsWith('.js') && !rel.startsWith('vendor/')) {
      queue.push(...dependencies(`page/${rel}`).map(c => c.replace(/^page\//, '')));
    }
  }
  const unserved = [...reached].filter(rel => !served.has(rel));
  assert.deepEqual(unserved, [], `add to STATIC_ASSETS in lib/server.mjs: ${unserved.join(', ')}`);

  const page = ['page/index.html', ...[...served].map(f => `page/${f}`)];
  const missing = page.filter(f => !files.has(f));
  assert.deepEqual(missing, [], `add to files in package.json: ${missing.join(', ')}`);
});

test('package: every entry in files exists (no stale path)', () => {
  const absent = pkg.files.filter(f => !existsSync(join(here, f)));
  assert.deepEqual(absent, [], `entries in files without a matching file: ${absent.join(', ')}`);
});
