// The simulated data ends on a fixed day: these runs bring back the days that matter for a week that starts on Sunday
// at 10:00 UTC and days counted in Europe/Paris. Whole chain each time: generate, aggregate, export, checks.
import './clean-env.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const PREPARE = fileURLToPath(new URL('./simulated-data/prepare.mjs', import.meta.url));
/** [what, instant, start of the plan week in progress, read on a calendar] */
const DAYS = [
  ['Sunday, before the weekly reset', '2026-12-20T09:30:00Z', '2026-12-13'],
  ['Sunday, just after the weekly reset', '2026-12-20T10:05:00Z', '2026-12-20'],
  ['week of the change to winter time', '2026-10-28T18:00:00Z', '2026-10-25'],
  ['week of the change to summer time', '2027-04-01T18:00:00Z', '2027-03-28'],
  ['after the new year', '2027-01-14T18:00:00Z', '2027-01-10'],
];

describe('simulated data on days that matter', { concurrency: 3 }, () => {
  for (const [what, now, weekStart] of DAYS) {
    test(`${what} (${now}): no anomaly, right week in progress`, async () => {
      const root = mkdtempSync(join(tmpdir(), 'conso-calendar-'));
      try {
        const home = join(root, 'home');
        const { stdout } = await run(process.execPath, [PREPARE, home, '--now', now]);
        assert.match(stdout, /^CHECKS: (?:OK$|0 anomaly)/m, stdout);
        const weeks = JSON.parse(
          readFileSync(join(home, '.conso-tokens', 'data', 'export', 'plafondsHebdo.json'), 'utf8'),
        );
        assert.equal(weeks.length, 8);
        assert.equal(weeks.at(-1).semaine, weekStart);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});
