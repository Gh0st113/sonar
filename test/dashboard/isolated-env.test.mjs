// Simulated data must never mix with a real profile: every environment variable the dashboard reads is listed from its
// code, so that a new one cannot be forgotten in simulated-data/isolated-env.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolatedEnv } from './simulated-data/isolated-env.mjs';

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
  const names = [...read, 'HOME', 'USERPROFILE'].filter(name => !HARMLESS.includes(name));
  const real = Object.fromEntries(names.map(name => [name, 'real-profile']));
  const env = isolatedEnv('fake-home', undefined, real);
  assert.deepEqual(names.filter(name => env[name] === 'real-profile'), []);
});
