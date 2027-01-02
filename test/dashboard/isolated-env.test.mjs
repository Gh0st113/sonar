// Simulated data must never mix with a real profile: every environment variable the dashboard reads is listed from its
// code, so that a new one cannot be forgotten in simulated-data/isolated-env.mjs.
import './clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolatedEnv } from './simulated-data/isolated-env.mjs';

const TESTS = fileURLToPath(new URL('.', import.meta.url));
const DASHBOARD = fileURLToPath(new URL('../../plugin/dashboard', import.meta.url));
/** Lock waiting time in ms: leads to no data. */
const HARMLESS = ['CONSO_TOKENS_ATTENTE_MS'];

test('isolatedEnv: every variable the dashboard reads is redirected to the fake home or dropped', () => {
  const code = readdirSync(DASHBOARD, { recursive: true })
    .filter(f => f.endsWith('.mjs'))
    .map(f => readFileSync(join(DASHBOARD, f), 'utf8')).join('\n');
  const read = new Set([...code.matchAll(/\benv\??\.([A-Z][A-Z0-9_]*)/g)].map(m => m[1]));
  for (const name of ['CLAUDE_CONFIG_DIR', 'SONAR_DATA_DIR', 'SONAR_AGY_QUOTA_LOG']) {
    assert.ok(read.has(name), `${name} no longer found in the code: fix this search`);
  }
  assert.doesNotMatch(code, /\benv\[['"]|\} = (?:process\.)?env\b/, 'read a variable as env.NAME: this search sees it');
  const names = [...read, 'HOME', 'USERPROFILE'].filter(name => !HARMLESS.includes(name));
  const real = Object.fromEntries(names.map(name => [name, 'real-profile']));
  const env = isolatedEnv('fake-home', undefined, real);
  assert.deepEqual(names.filter(name => env[name] === 'real-profile'), []);
});

/** Code without comments, and the local files it imports. */
function parse(file) {
  const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  const imports = [...code.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g)]
    .map(m => resolve(dirname(file), m[1])).filter(existsSync);
  return { code, imports };
}

// Reaches the environment itself (even through an import), or passes it on to a process
function readsEnvironment(testFile) {
  const seen = new Set(), queue = [testFile];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const { code, imports } = parse(file);
    if (/process\.env\b|node:child_process/.test(code)) return true;
    queue.push(...imports);
  }
  return false;
}

test('clean-env.mjs: first import of every test that reaches the environment', () => {
  const files = readdirSync(TESTS, { recursive: true }).filter(f => f.endsWith('.test.mjs')).map(f => join(TESTS, f));
  const concerned = files.filter(readsEnvironment);
  assert.ok(concerned.length > 10, 'search broken: almost no test found');
  const missing = concerned.filter(f => !/^import '(?:\.{1,2}\/)+clean-env\.mjs';/.test(parse(f).code.trimStart()));
  assert.deepEqual(missing.map(f => f.slice(TESTS.length)), [], "add import 'clean-env.mjs' before the other imports");
});
