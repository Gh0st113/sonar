import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { H, D, T0, iso, REPO_ROOT, withTempDir, quota, bucket, useFakeHome } from './antigravity-helpers.mjs';
import { buildLiveSnapshot } from '../../plugin/antigravity/lib/snapshot.mjs';
import { USAGE_FILE, loadState, saveState, saveUserConfig } from '../../plugin/antigravity/lib/store.mjs';
import { buildSonarView } from '../../plugin/antigravity/lib/view.mjs';
import { isGemini, modelSlug } from '../../plugin/antigravity/lib/transcript.mjs';
import { renderFromStatusLinePayload } from '../../plugin/antigravity/bin/statusline.mjs';

useFakeHome();

test('Gemini cache in auto: the status line and the panel both say how long it has already lasted', async () => {
  await withTempDir(async (dir) => {
    const [dataDir, transcript] = [path.join(dir, 'data'), path.join(dir, 'transcript.jsonl')];
    const turn = (min, read) => JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso(T0 - min * 60_000), model: 'gemini-helium-high', input_tokens: 1000, cache_read_tokens: read, output_tokens: 0 });
    fs.writeFileSync(transcript, [turn(130, 9000), turn(100, 10000)].join('\n'));
    saveUserConfig({ language: 'en', banner: true }, dataDir);
    fs.writeFileSync(path.join(dataDir, 'sessions.json'), JSON.stringify([{ conversationId: 's1', transcriptPath: transcript, updatedAt: T0 }]));
    const said = /Cache uncertain \(already reused after 30 min\)/;
    assert.match(await renderFromStatusLinePayload({ transcript_path: transcript }, { dataDir, homeDir: dir, now: T0, color: false, skipGit: true }), said);
    assert.match((await buildLiveSnapshot({ conversationId: 's1', skipUsageFetch: true, dataDir, homeDir: dir, now: T0 })).view.summaryText, said);
  });
});

test('statusline.mjs: renders CLI stdin JSON, shares its readings, and logs nothing itself: it starts a measurement', async () => {
  await withTempDir(async (dir) => {
    const logPath = path.join(dir, 'quota-log.jsonl');
    const txPath = path.join(dir, 'transcript.jsonl');
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
      language: 'en',
      clock: '24h',
      banner: true,
      quotaLog: true,
      quotaLogPath: logPath,
    }));
    fs.writeFileSync(txPath, JSON.stringify({
      type: 'PLANNER_RESPONSE',
      created_at: iso(T0 - 30_000),
      model: 'gemini-4-neon',
      input_tokens: 500,
      cache_read_tokens: 9500,
      output_tokens: 200,
    }) + '\n');

    const payload = {
      session_id: 'cli-sess-1',
      transcript_path: txPath,
      model: { id: 'gemini-4-neon' },
      quota: {
        'gemini-5h': { remaining_fraction: 0.75, reset_time: iso(T0 + 2 * H) },
        'gemini-weekly': { remaining_fraction: 0.6, reset_time: iso(T0 + 3 * D) },
        '3p-weekly': { remaining_fraction: 0.5, reset_time: iso(T0 + 4 * D) },
      },
      cost: { total_usd: 0.42 },
    };

    const measured = [];
    const measure = (...a) => measured.push(a);
    const out = await renderFromStatusLinePayload(payload, { dataDir: dir, now: T0, color: false, skipGit: true, measure });
    assert.match(out, /5h limit 25%/);
    assert.match(out, /Week 40%/);
    assert.match(out, /Cache warm \[#+[-]*\] \(95% reused/);
    assert.match(out, /\$0\.42/);

    // `agy` does not say when these figures were measured: neither the log nor the shared measurement takes them.
    assert.deepEqual(measured, [[dir, T0]]);
    assert.equal(fs.existsSync(logPath), false);
    assert.equal(loadState(dir, USAGE_FILE).usage, undefined);

    // State keeps one reading per pool & lastCliCost for Desktop App sharing.
    const st = loadState(dir);
    assert.equal(st.cachedReadings.gemini.five_hour.pct, 25);
    assert.equal(st.cachedReadings['3p'].seven_day.pct, 50);
    assert.equal(st.lastCliCost.usd, 0.42);
  });
});

// The in-memory test above does not cover the isMainModule guard or stdin/stdout.
test('statusline.mjs: main runs when started as a process', async () => {
  await withTempDir((dir) => {
    const file = path.join(REPO_ROOT, 'plugin/antigravity/bin/statusline.mjs');
    const payload = { session_id: 's', cost: { total_usd: 0.42 } };
    const run = spawnSync(process.execPath, [file], {
      input: JSON.stringify(payload), encoding: 'utf8',
      env: { ...process.env, HOME: dir, USERPROFILE: dir, SONAR_DATA_DIR: dir, NO_COLOR: '1' },
    });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /0[.,]42/, run.stderr);
  });
});

test('a status line that covers some pools only: the others keep their measurement, and never show another one\'s figures', async () => {
  await withTempDir(async (dir) => {
    const at = T0 + 2 * H;
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ language: 'en', banner: true }));
    const usage = { fetchedAt: T0 - 90_000, groups: [{ id: 'gemini', quotas: [quota('five_hour', 10, at)] }, { id: '3p', quotas: [quota('five_hour', 50, at)] }] };
    saveState({ usage }, dir, USAGE_FILE);
    const render = (model, quotaMap) => renderFromStatusLinePayload({ model, quota: quotaMap }, {
      dataDir: dir, homeDir: dir, now: T0, color: false, skipGit: true, measure: () => assert.fail('quotaLog is off'),
    });
    assert.match(await render('claude-opus-5-5', { 'gemini-5h': bucket('', 12, at) }), /5h limit 50%/);
    assert.match(await render('gemini-4-neon', { 'gemini-5h': bucket('', 12, at) }), /5h limit 12%/);
    // The measurement and its date are left alone: the panel refreshes on time.
    assert.deepEqual(loadState(dir, USAGE_FILE).usage, usage);
    // The panel shows the newer figure of the CLI, main pool or not.
    const view = (model) => buildSonarView({ groups: usage.groups, quotasFetchedAt: usage.fetchedAt, cachedReadings: loadState(dir).cachedReadings, model }, T0, {}, 'en');
    assert.equal(view('claude-opus-5-5').secondaryGroups[0].gauges[0].value, view('gemini-4-neon').allGauges[0].value);
    assert.match(view('gemini-4-neon').allGauges[0].value, /^12%/);
    // A single generic quota is shown, and never shared as a pool.
    assert.match(await render('claude-opus-5-5', { '5h': bucket('', 77, at) }), /5h limit 77%/);
    assert.deepEqual(Object.keys(loadState(dir).cachedReadings), ['gemini']);
    // `agy` sends no quota for a moment: the last figures stay, exact, unless a later measurement has them.
    assert.match(await render('claude-opus-5-5'), /5h limit 77%/);
    await render('gemini-4-neon', { 'gemini-5h': bucket('', 12, at) });
    assert.match(await render('gemini-4-neon'), /5h limit 12%/);
    saveState({ usage: { ...usage, fetchedAt: T0 + 1 } }, dir, USAGE_FILE);
    assert.match(await render('gemini-4-neon'), /5h limit 10%/);
    // Nothing from the future (clock set back), and no unknown counter beside a known pool.
    saveState({ usage: { ...usage, fetchedAt: Date.now() + H } }, dir, USAGE_FILE);
    assert.match(await render('gemini-4-neon', { 'gemini-5h': bucket('', 13, at) }), /5h limit 13%/);
    saveState({ usage }, dir, USAGE_FILE);
    assert.match(await render('claude-opus-5-5', { 'gemini-5h': bucket('', 12, at), 'image-5h': bucket('', 3, at) }), /5h limit 50%/);
  });
});

test('modelSlug & isGemini: canonicalizes Antigravity display names and transcript slugs', () => {
  assert.equal(isGemini('Orchestrator (Carbon)'), true);
  assert.equal(isGemini('Orchestrator (Neon)'), true);
  assert.equal(isGemini('claude-opus-5-5-high'), false);

  assert.equal(modelSlug('Gemini Helium (Low)', 'low'), modelSlug('gemini-helium-low'));
  assert.equal(modelSlug('Gemini Helium', 'low'), modelSlug('gemini-helium-low'));
  assert.equal(modelSlug('Gemini Neon (High)', 'high'), modelSlug('gemini-4-neon-high'));
  assert.equal(modelSlug('Gemini Carbon (Medium)', 'medium'), modelSlug('gemini-4-carbon-medium'));
  assert.equal(modelSlug('Gemini Hydrogen (High)', 'high'), modelSlug('gemini-4-hydrogen-high'));
  assert.equal(modelSlug('Gemini Hydrogen (High)', 'high'), modelSlug('gemini-4-hydrogen-tiered-high'));
  assert.equal(modelSlug('Gemini Neon (XHigh)', 'high'), 'gemini-neon-xhigh');
  assert.equal(modelSlug('Claude Opus 4.6 (Thinking)', 'high'), 'claude-opus-4-6-thinking');
  assert.equal(modelSlug('models/gemini-4-neon-high'), 'gemini-neon-high');
  assert.equal(modelSlug('Orchestrator (Carbon)'), 'gemini-pro-orchestrator');
  assert.equal(modelSlug('Orchestrator (Neon)'), 'gemini-pro-orchestrator-neon');
  assert.equal(modelSlug('Claude Opus 5.5 (High)', 'high'), modelSlug('claude-opus-5-5-high'));
  assert.equal(modelSlug('GPT-OSS 120B (Medium)', 'medium'), modelSlug('gpt-oss-120b-medium'));
  assert.equal(modelSlug(''), '');
  assert.equal(modelSlug(undefined), '');
});

test('statusline.mjs: reconciles CLI display names against transcript slugs without false Cache other model', async () => {
  await withTempDir(async (dir) => {
    const txPath = path.join(dir, 'transcript.jsonl');
    saveUserConfig({ language: 'en', clock: '24h', banner: true }, dir);

    const runCase = async (txModel, payloadModel) => {
      fs.writeFileSync(txPath, JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: iso(T0 - 30_000),
        model: txModel,
        input_tokens: 500,
        cache_read_tokens: 9500,
        output_tokens: 200,
      }) + '\n');
      return renderFromStatusLinePayload(
        { transcript_path: txPath, model: payloadModel },
        { dataDir: dir, homeDir: dir, now: T0, color: false, skipGit: true, measure: () => {} },
      );
    };

    // Matching display names / slugs (same model and effort): cache must stay warm.
    for (const [txModel, payloadModel] of [
      ['gemini-helium-low', { id: 'Gemini Helium (Low)', display_name: 'Gemini Helium (Low)', effort: 'low' }],
      ['gemini-helium-low', { id: 'Gemini Helium', effort: 'low' }],
      ['gemini-4-neon-high', { id: 'Gemini Neon (High)', display_name: 'Gemini Neon (High)', effort: 'high' }],
      ['gemini-4-carbon-medium', { id: 'Gemini Carbon (Medium)', effort: 'medium' }],
      ['gemini-4-hydrogen-high', { id: 'Gemini Hydrogen (High)', effort: 'high' }],
      ['gemini-4-hydrogen-tiered-high', { id: 'Gemini Hydrogen (High)', effort: 'high' }],
      ['gemini-4-neon-xhigh', { id: 'Gemini Neon (XHigh)', effort: 'high' }],
      ['claude-opus-4-6-thinking', { id: 'Claude Opus 4.6 (Thinking)', effort: 'high' }],
      ['gemini-2.5-pro', { id: 'Gemini 2.5 Pro', effort: 'high' }],
      ['gemini-pro-orchestrator', { id: 'Orchestrator (Carbon)' }],
      ['gemini-pro-orchestrator-high', { id: 'Orchestrator (Carbon)', effort: 'high' }],
      ['gemini-pro-orchestrator-neon', { id: 'Orchestrator (Neon)' }],
      ['claude-opus-5-5-high', { id: 'Claude Opus 5.5 (High)', display_name: 'Claude Opus 5.5 (High)', effort: 'high' }],
      ['gpt-oss-120b-medium', { id: 'GPT-OSS 120B (Medium)', effort: 'medium' }],
      ['gemini-helium-low', { id: 'auto', display_name: 'Gemini Helium (Low)', effort: 'low' }],
      ['gemini-helium-low', { id: 'auto' }],
      ['gemini-helium-low', { id: 123, display_name: 'Gemini Helium (Low)', effort: 'low' }],
      ['gemini-helium-low', { id: 123 }],
    ]) {
      const out = await runCase(txModel, payloadModel);
      assert.match(out, /Cache warm/, `expected Cache warm for ${txModel} vs ${JSON.stringify(payloadModel)}, got: ${out}`);
      assert.doesNotMatch(out, /Cache other model/, `unexpected Cache other model for ${txModel} vs ${JSON.stringify(payloadModel)}`);
    }

    // Real model or effort switches must still report Cache other model.
    for (const [txModel, payloadModel] of [
      ['gemini-helium-low', { id: 'Gemini Helium', effort: 'high' }],
      ['gemini-helium-low', { id: 'Gemini Helium (High)', effort: 'high' }],
      ['gemini-4-neon-medium', { id: 'Gemini Carbon (Medium)', effort: 'medium' }],
      ['gemini-pro-orchestrator-neon', { id: 'Orchestrator (Carbon)' }],
      ['claude-opus-5-5-high', { id: 'Claude Sonnet 5.5 (High)', effort: 'high' }],
    ]) {
      const out = await runCase(txModel, payloadModel);
      assert.match(out, /Cache other model/, `expected Cache other model for ${txModel} vs ${JSON.stringify(payloadModel)}, got: ${out}`);
    }
  });
});
