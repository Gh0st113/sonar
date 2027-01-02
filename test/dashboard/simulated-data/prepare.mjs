// Generates the simulated data and runs the dashboard on it, as the CI does before the tests. Same result every day.
//
// Usage: node prepare.mjs <new directory> [--now <date>]
//   --now: instant where the data ends (ISO date), or "today" for screenshots (the page would otherwise say that the
//   data is old, and Refresh would add empty weeks)
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frozenEnv, isolatedEnv } from './isolated-env.mjs';

const [dir, option, now, ...extra] = process.argv.slice(2);
const validNow = option === undefined || (option === '--now' && (now === 'today' || !Number.isNaN(Date.parse(now))));
if (!dir || dir.startsWith('-') || !validNow || extra.length) {
  console.error('Usage: node prepare.mjs <new directory> [--now <ISO date>|today]');
  process.exit(2);
}
const home = resolve(dir);
const env = now === 'today' ? isolatedEnv(home) : frozenEnv(home, { now });
const script = path => fileURLToPath(new URL(path, import.meta.url));
const steps = [
  [script('./generate.mjs'), home],
  [script('../../../plugin/dashboard/aggregate.mjs')],
  [script('../../../plugin/dashboard/export.mjs')],
];
for (const step of steps) {
  const { status } = spawnSync(process.execPath, step, { env, stdio: 'inherit' });
  if (status !== 0) process.exit(status ?? 1);
}
