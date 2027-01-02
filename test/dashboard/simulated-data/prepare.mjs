// Generates the simulated data and runs the dashboard on it, as the CI does before the tests. Same result every day.
//
// Usage: node prepare.mjs <new directory> [--today]
//   --today: real clock, for screenshots (the page would otherwise say that the data is old)
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolatedEnv } from './isolated-env.mjs';

const [dir, option, ...extra] = process.argv.slice(2);
if (!dir || dir.startsWith('-') || extra.length || (option && option !== '--today')) {
  console.error('Usage: node prepare.mjs <new directory> [--today]');
  process.exit(2);
}
const home = resolve(dir);
const clock = option ? [] : ['--import', new URL('./frozen-clock.mjs', import.meta.url).href];
const script = path => fileURLToPath(new URL(path, import.meta.url));
const steps = [
  [script('./generate.mjs'), home],
  [script('../../../plugin/dashboard/aggregate.mjs')],
  [script('../../../plugin/dashboard/export.mjs')],
];
for (const step of steps) {
  const { status } = spawnSync(process.execPath, [...clock, ...step], { env: isolatedEnv(home), stdio: 'inherit' });
  if (status !== 0) process.exit(status ?? 1);
}
