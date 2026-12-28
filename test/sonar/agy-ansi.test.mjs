import { test } from 'node:test';
import assert from 'node:assert/strict';

import { H, D, T0, iso, useFakeHome } from './antigravity-helpers.mjs';
import { renderAnsiStatusLine } from '../../plugin/antigravity/lib/ansi.mjs';
import { parseAgyUsage } from '../../plugin/antigravity/lib/usage.mjs';
import { buildSonarView } from '../../plugin/antigravity/lib/view.mjs';

useFakeHome();

test('buildSonarView & renderAnsiStatusLine: footer-only, banner + footer, hidden, secondary groups', () => {
  const usage = parseAgyUsage({
    groups: [
      {
        name: 'Gemini Models',
        buckets: [
          { id: 'gemini-5h', window: '5h', remaining_fraction: 0.77, reset_time: iso(T0 + 2 * H) },
          { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.59, reset_time: iso(T0 + 3 * D) },
        ],
      },
      {
        name: 'Claude and GPT models',
        buckets: [
          { id: '3p-weekly', window: 'weekly', remaining_fraction: 0.9, reset_time: iso(T0 + 4 * D) },
        ],
      },
    ],
  }, T0);

  const baseInput = {
    groups: usage.groups,
    quotasFetchedAt: T0,
    cache: { at: T0 - 60_000, read: 9200, written: 0, fresh: 800, model: 'gemini-4-neon' },
    inferredTtl: '1h',
    model: 'gemini-4-neon',
    repo: { name: 'sonar', branch: 'main', changed: 2 },
    costUsd: 1.23,
  };

  const vFooter = buildSonarView(baseInput, T0, { language: 'en', clock: '24h', banner: false });
  assert.equal(vFooter.secondaryGroups.length, 1);
  assert.equal(vFooter.secondaryGroups[0].id, '3p');
  assert.equal(renderAnsiStatusLine(vFooter, { color: false }), '🔥 $1.23 · ⎇ main');

  const vBanner = buildSonarView({ ...baseInput, bannerOverride: true }, T0, { language: 'en', clock: '24h' });
  const plainBanner = renderAnsiStatusLine(vBanner, { color: false });
  const lines = plainBanner.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /5h limit 23%/);
  assert.match(lines[0], /Week 41%/);
  assert.match(lines[0], /Cache warm/);
  assert.equal(lines[1], '$1.23 · ⎇ main');

  // ANSI mode includes escape codes.
  assert.match(renderAnsiStatusLine(vBanner, { color: true }), /\x1b\[/);

  // Hidden mode outputs empty string.
  const vHidden = buildSonarView({ ...baseInput, hidden: true }, T0, { language: 'en' });
  assert.equal(renderAnsiStatusLine(vHidden, { color: false }), '');
});

test('status line: control characters in outside names never reach the terminal', () => {
  const view = buildSonarView({ groups: [{ id: 'x', name: 'x', quotas: [{ kind: '\x1b]0;pwn\x07', percentUsed: 10 }] }], bannerOverride: true }, T0, {});
  for (const color of [true, false]) {
    // Sonar's own colour codes aside, only the line break is left.
    const out = renderAnsiStatusLine(view, { color }).replace(/\x1b\[[\d;]*m/g, '');
    assert.match(out, /pwn/);
    assert.doesNotMatch(out, /[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
  }
});
