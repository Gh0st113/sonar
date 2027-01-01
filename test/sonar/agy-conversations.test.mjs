import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { H, D, T0, iso, withTempDir, callTool, conversation, useFakeHome } from './antigravity-helpers.mjs';
import { appendSessionIndex } from '../../plugin/antigravity/lib/conversations.mjs';
import { buildLiveSnapshot } from '../../plugin/antigravity/lib/snapshot.mjs';
import { saveUserConfig } from '../../plugin/antigravity/lib/store.mjs';
import { buildSonarView } from '../../plugin/antigravity/lib/view.mjs';
import { renderFromStatusLinePayload } from '../../plugin/antigravity/bin/statusline.mjs';
import { handleRpcMessage } from '../../plugin/antigravity/bin/mcp-server.mjs';

useFakeHome();

test('sessions-index: dedup per conversation and folder, with ids that contain one another', async () => {
  await withTempDir((dir) => {
    const file = path.join(dir, 'sessions-index.jsonl');
    const entry = (conversationId, cwd) => ({ conversationId, cwd });
    assert.equal(appendSessionIndex(entry('abc', '/repo-a'), dir, T0), true);
    assert.equal(appendSessionIndex(entry('abc', '/repo-a'), dir, T0 + 1000), false); // same folder: not written twice
    assert.equal(appendSessionIndex(entry('xabcy', '/repo-a'), dir, T0 + 2000), true); // contains "abc", another conversation
    assert.equal(appendSessionIndex(entry('xabcy', '/repo-a'), dir, T0 + 3000), false); // its own last line dedups it
    assert.equal(appendSessionIndex(entry('abc', '/repo-a'), dir, T0 + 4000), false); // abc's last line is still /repo-a
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => [l.conversationId, l.cwd]), [['abc', '/repo-a'], ['xabcy', '/repo-a']]);
  });
});

test('figures that are a minimum say so: truncated transcript, model with no known price', async () => {
  // In the footer the cost follows the cache icon; alone when the banner takes the cache.
  const view = (extra) => buildSonarView({ model: 'gemini-4-neon', cache: { at: T0, read: 9, written: 0, fresh: 1, model: 'gemini-4-neon' }, costUsd: 1.234, ...extra }, T0, { language: 'en', clock: '24h', ...extra.cfg });
  const shown = (v) => [v.footer[0].value, v.allGauges.find((el) => el.key === 'cost').value];
  assert.deepEqual(shown(view({})), ['🔥 $1.23', '$1.23']);
  assert.deepEqual(shown(view({ costPartial: true })), ['🔥 ≥ $1.23', '≥ $1.23']);
  assert.deepEqual(shown(view({ costPartial: true, bannerOverride: true, cfg: { language: 'fr' } })), ['≥ 1,23 $', '≥ 1,23 $']);
  assert.match(view({ costPartial: true }).summaryText, /cost ≥ \$1\.23/);
  assert.equal(view({ costPartial: true, costUsd: undefined }).footer[0].value, '🔥');

  // End to end, a transcript over 16 MiB: only its end is read.
  await withTempDir(async (dir) => {
    const [dataDir, transcript] = [path.join(dir, 'data'), path.join(dir, 'transcript.jsonl')];
    const turn = JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso(T0), model: 'gemini-4-neon-high', input_tokens: 1_000_000, cache_read_tokens: 0, output_tokens: 0 });
    const filler = `${JSON.stringify({ type: 'TOOL', content: 'x'.repeat(1024 * 1024) })}\n`;
    const payload = { session_id: 's1', transcript_path: transcript, model: 'gemini-4-neon-high' };
    const line = (extra) => renderFromStatusLinePayload({ ...payload, ...extra }, { dataDir, homeDir: dir, now: T0, color: false, skipGit: true });
    saveUserConfig({ language: 'en' }, dataDir);
    fs.writeFileSync(transcript, `${turn}\n`);
    assert.equal(await line(), '$3.00');
    fs.writeFileSync(transcript, `${turn}\n${filler.repeat(17)}${turn}\n`);
    assert.equal(await line(), '≥ $3.00');
    // The panel, by the same path, then its text answer.
    fs.writeFileSync(path.join(dataDir, 'sessions.json'), JSON.stringify([{ conversationId: 's1', transcriptPath: transcript, updatedAt: T0 }]));
    const snap = await buildLiveSnapshot({ conversationId: 's1', skipUsageFetch: true, dataDir, homeDir: dir, now: T0 });
    assert.deepEqual([snap.session.costPartial, snap.session.totals.partial, snap.session.totals.turns], [true, true, 1]);
    const open = async (args) => (await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'sonar_open', arguments: { conversationId: 's1', args } } },
      { skipUsageFetch: true, dataDir, homeDir: dir })).result;
    const answer = await open('ttl auto');
    assert.match(answer.content[0].text, /^Cache lifetime: inferred from responses, except for Gemini\.$/m);
    assert.match(answer.content[0].text, /cost ≥ \$3\.00[^]*tokens: ≥ 1\.0M new · ≥ 0 cached \(0%\) · ≥ 0 out \(≥ 1 turns\)/);
    assert.equal(answer.structuredContent.session.costPartial, true);
    const enFr = (await open('lang fr')).content[0].text;
    assert.match(enFr, /coût ≥ 3,00 \$[^]*jetons : ≥ 1\.0M neufs · ≥ 0 cache \(0 %\) · ≥ 0 sortie \(≥ 1 tours\)/);
    assert.match((await open('ttl auto')).content[0].text, /^Durée du cache : déduite des réponses, sauf pour Gemini\.$/m);
    saveUserConfig({ language: 'en' }, dataDir);
    // The host's own figure is exact, whatever was read of the transcript.
    assert.equal(await line({ cost: { total_usd: 9 } }), '$9.00');
    const exact = await buildLiveSnapshot({ conversationId: 's1', skipUsageFetch: true, dataDir, homeDir: dir, now: T0 });
    assert.deepEqual([exact.session.costUsd, exact.session.costPartial], [9, false]);
  });
});

test('Auto: the panel follows the conversation looked at last, /sonar in a terminal keeps its own', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const active = async (panel = true) => (await buildLiveSnapshot({ ...opts, panel })).session.conversationId;
    // Not a conversation Antigravity ever opened: only what the hooks recorded is left.
    fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify([
      { conversationId: 'hooked', cwd: '/h' }, { conversationId: 'reopened', cwd: '/r' }, { conversationId: 'term', cwd: '/t' },
      { conversationId: 'neighbour', cwd: '/r' },
    ]));
    assert.equal(await active(), 'hooked');

    // No view dates: the one written last, never a sub-agent.
    conversation(dir, 'busy', { written: T0 + H });
    conversation(dir, 'reopened', { written: T0 - D });
    conversation(dir, 'agent', { written: T0 + 2 * H, user: false });
    assert.equal(await active(), 'busy');
    conversation(dir, 'late-user', { written: T0 + 1.5 * H, user: 'later' });
    assert.equal(await active(), 'late-user');
    // The terminal wrote later, but the panel lives in Desktop.
    conversation(dir, 'term', { app: 'antigravity-cli', written: T0 + 4 * H });
    assert.equal(await active(), 'late-user');

    // Reopened without writing: it wins over the ones written since, and brings its own folder.
    conversation(dir, 'busy', { written: T0 + H, seen: T0 + H });
    conversation(dir, 'reopened', { written: T0 - D, seen: T0 + 3 * H, note: 'title:"it\\"s archived:true"' });
    const { session } = await buildLiveSnapshot({ ...opts, panel: true });
    assert.deepEqual([session.conversationId, session.repoName, session.updatedAt], ['reopened', 'r', T0 - D]);

    // Archiving also moves the date; a title may look like a field; a note without its transcript is skipped.
    conversation(dir, 'archived', { seen: T0 + 5 * H, note: 'title:"x" archived: true' });
    conversation(dir, 'trap', { written: T0 - D, seen: T0 - D, note: `title:"last_user_view_time:{seconds:${(T0 + 9 * H) / 1000}}"` });
    fs.writeFileSync(path.join(dir, '.gemini/antigravity/annotations/gone.pbtxt'), `last_user_view_time:  { seconds: ${(T0 + 8 * H) / 1000} }`);
    assert.equal(await active(), 'reopened');
    // Looked at before the clock was set back; a note cut in the middle of a long title.
    conversation(dir, 'future', { written: T0 - D, seen: Math.ceil(Date.now() / 1000) * 1000 + H });
    fs.writeFileSync(path.join(dir, '.gemini/antigravity/annotations/cut.pbtxt'), `title:"${'\\"'.repeat(100_000)}\\`);
    const start = Date.now();
    assert.equal(await active(), 'reopened');
    assert.ok(Date.now() - start < 2_000, 'a cut note must not block the server');

    // A terminal session: never the panel's, but the answer to /sonar when it is the latest.
    conversation(dir, 'term', { app: 'antigravity-cli', written: T0 + 4 * H });
    assert.equal(await active(), 'reopened');
    assert.equal(await active(false), 'term');
    // /sonar names its folder: never the tokens of one conversation with the folder of the other.
    const inFolder = async (cwd) => (await buildLiveSnapshot({ ...opts, cwd })).session;
    assert.deepEqual([(await inFolder('/r')).conversationId, (await inFolder('/r')).repoName], ['reopened', 'r']);
    // An empty id from the model means none.
    assert.equal((await buildLiveSnapshot({ ...opts, panel: true, conversationId: '' })).session.repoName, 'r');
    conversation(dir, 'reopened', { written: T0 - D, seen: T0 + 6 * H });
    assert.equal(await active(false), 'reopened');
    assert.equal((await inFolder('/t')).conversationId, 'term');
    // A long turn goes on writing after the view date.
    conversation(dir, 'reopened', { written: T0 + 6 * H, seen: T0 + 3 * H });
    conversation(dir, 'term', { app: 'antigravity-cli', written: T0 + 5 * H });
    assert.equal(await active(false), 'reopened');
    // Both in the same folder: the latest.
    conversation(dir, 'neighbour', { app: 'antigravity-cli', written: T0 + 6.5 * H });
    assert.equal((await inFolder('/r')).conversationId, 'neighbour');
    const viaTool = async (name) => (await callTool(name, {}, opts)).structuredContent.session.conversationId;
    conversation(dir, 'term', { app: 'antigravity-cli', written: T0 + 7 * H });
    const { repoName, updatedAt } = (await callTool('sonar_snapshot', {}, opts)).structuredContent.session;
    assert.deepEqual([repoName, updatedAt], ['r', T0 + 6 * H]);
    assert.deepEqual([await viaTool('sonar_open'), await viaTool('sonar_snapshot'), await viaTool('sonar_set_config')], ['term', 'reopened', 'reopened']);
  });
  await withTempDir(async (dir) => {
    // Dates noted by the CLI, should it start to, are not Desktop's.
    conversation(dir, 'only', { app: 'antigravity-cli', seen: T0 });
    conversation(dir, 'ide', { app: 'antigravity-ide', written: T0 - D, seen: T0 - D });
    assert.equal((await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true, panel: true })).session.conversationId, 'ide');
  });
  await withTempDir(async (dir) => {
    conversation(dir, 'only', { app: 'antigravity-cli' });
    assert.equal((await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true, panel: true })).session.conversationId, 'only');
  });
});

test('session list: Desktop conversations first, a few terminal ones, no sub-agent', async () => {
  await withTempDir(async (dir) => {
    const entry = (id, given) => ({ conversationId: id, cwd: `/w/${id}`, updatedAt: T0, transcriptPath: conversation(dir, id, given) });
    const sessions = [
      ...Array.from({ length: 5 }, (_, i) => entry(`t${i}`, { app: 'antigravity-cli' })),
      ...Array.from({ length: 10 }, (_, i) => entry(`d${i}`)),
      entry('agent', { user: false }),
      { conversationId: 'unread', cwd: '/w/unread', updatedAt: T0 },
    ];
    fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify(sessions.toReversed()));
    const list = (await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true })).sessions;
    assert.deepEqual(list.map((s) => s.conversationId), ['unread', 'd9', 'd8', 'd7', 'd6', 'd5', 'd4', 'd3', 't4', 't3', 't2']);
    assert.deepEqual(list.map((s) => s.terminal), [...Array(8).fill(false), ...Array(3).fill(true)]);
  });
});

test('Auto: a switch stamps the conversation left and the one opened with the same date, the one saved last is open', async () => {
  await withTempDir(async (dir) => {
    const notes = path.join(dir, '.gemini', 'antigravity', 'annotations');
    const stamp = (id, at, saved) => {
      const file = path.join(notes, `${id}.pbtxt`);
      fs.writeFileSync(file, `last_user_view_time:{seconds:${Math.floor(at / 1000)}${at % 1000 ? ` nanos:${(at % 1000) * 1e6}` : ''}}`);
      fs.utimesSync(file, saved / 1000, saved / 1000);
    };
    for (const id of ['a', 'b', 'c']) conversation(dir, id, { written: T0 - D, seen: T0 - H });
    // [left, opened, date]: switches as Antigravity writes them, two of them within one second.
    for (const [left, opened, at] of [['a', 'c', 1_022], ['c', 'a', 1_565], ['a', 'b', 2_000], ['b', 'c', 3_592], ['c', 'b', 10_791]]) {
      stamp(left, T0 + at, T0 + at + 4);
      stamp(opened, T0 + at, T0 + at + 11);
      const { session } = await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true, panel: true });
      assert.equal(session.conversationId, opened, `${left} -> ${opened}`);
    }
    // The date comes first: a note saved again for another reason (renamed, pinned) is not a visit.
    stamp('a', T0 + 5_000, T0 + 60_000);
    // A note that cannot be examined does not stop the panel.
    const { statSync } = fs;
    fs.statSync = (file, ...rest) => {
      if (String(file).endsWith('.pbtxt')) throw Object.assign(new Error('locked'), { code: 'EPERM' });
      return statSync(file, ...rest);
    };
    try {
      assert.match((await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true, panel: true })).session.conversationId, /^[bc]$/);
    } finally {
      fs.statSync = statSync;
    }
    // Milliseconds count.
    stamp('c', T0 + 10_792, T0 + 10_000);
    assert.equal((await buildLiveSnapshot({ dataDir: dir, homeDir: dir, skipUsageFetch: true, panel: true })).session.conversationId, 'c');
  });
});
