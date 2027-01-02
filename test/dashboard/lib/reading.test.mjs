// Tests for log reading (reading.mjs) on hand-written lines, with no message content:
// advisor tokens (#14), 5m/1h cache write breakdown, archive corrected by a log still on disk.
import '../clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, statSync, utimesSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
  callsFromLine, readLogs, listFiles, rotatedArchivesOf, compactionFromLine, shapeFromLine, readArchive, writeArchive,
  limitFromText, appReadings, readSonar, readManualReadings, detectFormatDrift, modelFamily,
  readAntigravityArchive, writeAntigravityArchive,
} from '../../../plugin/dashboard/lib/reading.mjs';
import { computeCosts, BUILTIN_PRICES } from '../../../plugin/dashboard/lib/prices.mjs';
import { HOUR_MS, DAY_MS, MINUTE_MS } from '../../../plugin/dashboard/lib/time.mjs';

const LOCATION = { project: 'p1', session: 's1', subAgent: false };
const makeLine = (usage, extra = {}) => ({
  type: 'assistant', timestamp: '2026-11-15T10:00:00.000Z',
  message: { id: 'msg_1', model: 'claude-opus-5-5', usage }, ...extra,
});
const cache = (fiveMin, oneHour) => ({ ephemeral_5m_input_tokens: fiveMin, ephemeral_1h_input_tokens: oneHour });
// Reply with advisor, Claude Code log shape (invented numbers): two main-model "message" iterations around one
// advisor iteration; the top-level breakdown covers only the first "message" iteration
const WITH_ADVISOR = {
  input_tokens: 4, output_tokens: 244, cache_creation_input_tokens: 12323, cache_read_input_tokens: 140030,
  cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 11142 },
  iterations: [
    { type: 'message', input_tokens: 2, cache_creation: cache(0, 11142) },
    {
      type: 'advisor_message', model: 'claude-fable-5-2', input_tokens: 77025, output_tokens: 1500,
      cache_creation_input_tokens: 2000, cache_read_input_tokens: 0, cache_creation: cache(2000, 0),
    },
    { type: 'message', input_tokens: 2, cache_creation: cache(1181, 0) },
  ],
};

test('without iterations: single reply, top-level counters, unsplit cache write counted as 5m', () => {
  const calls = callsFromLine(makeLine({ input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 30 }),
    LOCATION);
  assert.deepEqual(calls, [['msg_1', {
    ts: '2026-11-15T10:00:00.000Z', projet: 'p1', session: 's1', sousAgent: false, agent: null, modele: 'Opus 5.5',
    entree: 10, ecritureCache: 30, ecriture1h: 0, ecriture5m: 30, lectureCache: 0, sortie: 20, reflexion: 0,
  }]]);
});

test('advisor: extra reply under its model, key <id>:advisor:<n>; "message" iterations not double-counted', () => {
  const calls = callsFromLine(makeLine(WITH_ADVISOR), LOCATION);
  assert.deepEqual(calls.map(([id, a]) => [id, a.modele, a.entree, a.sortie]), [
    ['msg_1', 'Opus 5.5', 4, 244],
    ['msg_1:advisor:0', 'Fable 5.2', 77025, 1500],
  ]);
  const [, advisor] = calls[1];
  assert.deepEqual([advisor.ecritureCache, advisor.ecriture5m, advisor.ecriture1h], [2000, 2000, 0]);
});

test('Fable and Mythos advisor, all versions: each with its own model and price', () => {
  const step = model => ({ type: 'advisor_message', model, input_tokens: 1000000, output_tokens: 0 });
  const usage = {
    input_tokens: 1, output_tokens: 1,
    iterations: ['claude-fable-5-2', 'claude-mythos-5-2', 'claude-fable-5-1', 'claude-mythos-5-1', 'claude-fable-5',
      'claude-mythos-5'].map(step),
  };
  const calls = callsFromLine(makeLine(usage), LOCATION).slice(1);
  assert.deepEqual(calls.map(([id, a]) => [id, a.modele]), [
    ['msg_1:advisor:0', 'Fable 5.2'], ['msg_1:advisor:1', 'Mythos 5.2'], ['msg_1:advisor:2', 'Fable 5.1'],
    ['msg_1:advisor:3', 'Mythos 5.1'], ['msg_1:advisor:4', 'Fable 5'], ['msg_1:advisor:5', 'Mythos 5'],
  ]);
  // 1 million input tokens = the model's input price, even using only built-in prices (without tarifs.json)
  const prices = calls.map(([, a]) => computeCosts(a, { prices: BUILTIN_PRICES, tiers: {} }).cout);
  assert.deepEqual(prices, [8, 8, 10, 10, 10, 10]);
});

test('advisor iteration without model, or of another type: ignored', () => {
  const usage = {
    input_tokens: 1, output_tokens: 1,
    iterations: [{ type: 'advisor_message', input_tokens: 5 }, { type: 'other', model: 'claude-fable-5-2' }],
  };
  assert.equal(callsFromLine(makeLine(usage), LOCATION).length, 1);
});

test('cache write: 5m / 1h breakdown = sum of "message" iterations (advisor iteration separate)', () => {
  const [[, main]] = callsFromLine(makeLine(WITH_ADVISOR), LOCATION);
  assert.equal(main.ecritureCache, 12323);
  assert.equal(main.ecriture1h, 11142);
  assert.equal(main.ecriture5m, 1181);
});

test('cache write: a "message" iteration without breakdown -> top-level breakdown', () => {
  const usage = {
    ...WITH_ADVISOR, cache_creation: cache(500, 9000),
    iterations: [WITH_ADVISOR.iterations[0], { type: 'message', cache_creation_input_tokens: 1181 }],
  };
  const [[, main]] = callsFromLine(makeLine(usage), LOCATION);
  assert.equal(main.ecriture1h, 9000);
  assert.equal(main.ecriture5m, 500);
});

test('cache write: breakdown missing 5m key -> 0 for 5m (not the total), matching ccusage', () => {
  const usage = {
    input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 30,
    cache_creation: { ephemeral_1h_input_tokens: 30 },
  };
  const [[, main]] = callsFromLine(makeLine(usage), LOCATION);
  assert.deepEqual([main.ecriture5m, main.ecriture1h], [0, 30]);
});

test('cache write: missing total -> sum of breakdown (tokens and cost agree)', () => {
  const usage = {
    input_tokens: 1, output_tokens: 1,
    iterations: [{ type: 'message', cache_creation: cache(10, 0) }, { type: 'message', cache_creation: cache(0, 20) }],
  };
  const [[, main]] = callsFromLine(makeLine(usage), LOCATION);
  assert.deepEqual([main.ecritureCache, main.ecriture5m, main.ecriture1h], [30, 10, 20]);
});

// readLogs on a real temp file: <root>/<folder key>/<session>.jsonl
async function readTempLog(lines, archive = new Map()) {
  const root = mkdtempSync(join(tmpdir(), 'conso-reading-'));
  try {
    const f = join(root, 'C--project', 'session-1.jsonl');
    mkdirSync(join(root, 'C--project'));
    writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
    const tables = { calls: archive, limits: new Map(), readings: new Map() };
    await readLogs([{ f, root, cowork: false }], tables, key => key);
    return tables.calls;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('archive: on equal output, reply re-read from a present log replaces the old one', async () => {
  const old = {
    ...callsFromLine(makeLine(WITH_ADVISOR), LOCATION)[0][1], ecriture5m: 0, projet: 'old', session: 's-old',
  };
  // Reply spans two lines: the first, with smaller output count, must not block the second
  const start = makeLine({ ...WITH_ADVISOR, output_tokens: 10 });
  const calls = await readTempLog([start, makeLine(WITH_ADVISOR)], new Map([['msg_1', old]]));
  assert.equal(calls.get('msg_1').ecriture5m, 1181);
  assert.equal(calls.get('msg_1').projet, 'old'); // original attachment kept, counters re-read
  assert.equal(calls.get('msg_1').cleProjet, undefined); // pre-#69 archive: does not adopt new folder key
  // New advisor iteration follows its main reply's attachment
  const advisor = calls.get('msg_1:advisor:0');
  assert.deepEqual([advisor.modele, advisor.projet, advisor.session], ['Fable 5.2', 'old', 's-old']);
  assert.equal(advisor.cleProjet, undefined);
});

test('archive (#69): raw cleProjet stored, preserved on resumed session, null for Cowork', async () => {
  const root = mkdtempSync(join(tmpdir(), 'conso-reading-'));
  try {
    const fOrig = join(root, 'C--Users-me-orig', 's-orig.jsonl');
    const fResumed = join(root, 'C--Users-me-resumed', 's-resumed.jsonl');
    const fCw = join(root, 'account', 'org', 'local_abc', 'cw.jsonl');
    mkdirSync(join(root, 'C--Users-me-orig'), { recursive: true });
    mkdirSync(join(root, 'C--Users-me-resumed'), { recursive: true });
    mkdirSync(join(root, 'account', 'org', 'local_abc'), { recursive: true });
    writeFileSync(fOrig, JSON.stringify(makeLine(WITH_ADVISOR)) + '\n');
    writeFileSync(fResumed, JSON.stringify(makeLine(WITH_ADVISOR)) + '\n');
    const cwLine = makeLine(
      { input_tokens: 5, output_tokens: 10 },
      { message: { id: 'msg_cw', model: 'claude-opus-5-5', usage: { input_tokens: 5, output_tokens: 10 } } },
    );
    writeFileSync(fCw, JSON.stringify(cwLine) + '\n');
    const tables = { calls: new Map(), limits: new Map(), readings: new Map() };
    await readLogs([
      { f: fOrig, root, cowork: false },
      { f: fResumed, root, cowork: false },
      { f: fCw, root, cowork: true },
    ], tables, key => `name:${key}`);
    const main = tables.calls.get('msg_1');
    const advisor = tables.calls.get('msg_1:advisor:0');
    assert.equal(main.projet, 'name:C--Users-me-orig');
    assert.equal(main.cleProjet, 'C--Users-me-orig');
    assert.equal(main.session, 's-orig');
    assert.equal(advisor.cleProjet, 'C--Users-me-orig');
    assert.equal(advisor.projet, 'name:C--Users-me-orig');
    const cw = tables.calls.get('msg_cw');
    assert.equal(cw.projet, 'Cowork');
    assert.equal(cw.cleProjet, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('archive (#69): pre-#69 entry backfills cleProjet on same session, not on resumed session', async () => {
  const root = mkdtempSync(join(tmpdir(), 'conso-reading-'));
  try {
    const fSame = join(root, 'C--Users-me-orig', 's-orig.jsonl');
    const fOther = join(root, 'C--Users-me-other', 's-resumed.jsonl');
    mkdirSync(join(root, 'C--Users-me-orig'), { recursive: true });
    mkdirSync(join(root, 'C--Users-me-other'), { recursive: true });
    const msg2 = makeLine(WITH_ADVISOR, { message: { ...makeLine(WITH_ADVISOR).message, id: 'msg_2' } });
    const msg3 = makeLine(WITH_ADVISOR, { message: { ...makeLine(WITH_ADVISOR).message, id: 'msg_3' } });
    writeFileSync(fSame, [JSON.stringify(makeLine(WITH_ADVISOR)), JSON.stringify(msg3)].join('\n') + '\n');
    writeFileSync(fOther, [JSON.stringify(makeLine(WITH_ADVISOR)), JSON.stringify(msg2)].join('\n') + '\n');
    const withoutKey = (id, project, session) => [id, {
      ...callsFromLine(makeLine(WITH_ADVISOR), { project, session, subAgent: false })[0][1],
    }];
    const calls = new Map([
      withoutKey('msg_1', 'name:C--Users-me-orig', 's-orig'),
      withoutKey('msg_2', 'name:C--Users-me-elsewhere', 's-elsewhere'),
      // Same session, but name archived under an old rule: raw key must still be backfilled
      withoutKey('msg_3', 'OldName', 's-orig'),
    ]);
    await readLogs([
      { f: fSame, root, cowork: false },
      { f: fOther, root, cowork: false },
    ], { calls, limits: new Map(), readings: new Map() }, key => `name:${key}`);
    // Same project (fSame): cleProjet filled on reply and advisor, then kept when fOther is read
    assert.equal(calls.get('msg_1').projet, 'name:C--Users-me-orig');
    assert.equal(calls.get('msg_1').cleProjet, 'C--Users-me-orig');
    assert.equal(calls.get('msg_1:advisor:0').cleProjet, 'C--Users-me-orig');
    // Different archived name, same session: original attachment kept, raw key backfilled (retroactive rename)
    assert.equal(calls.get('msg_3').projet, 'OldName');
    assert.equal(calls.get('msg_3').cleProjet, 'C--Users-me-orig');
    // Resumed in another folder (fOther): neither projet nor cleProjet from the new folder is adopted
    assert.equal(calls.get('msg_2').projet, 'name:C--Users-me-elsewhere');
    assert.equal(calls.get('msg_2').cleProjet, undefined);
    assert.equal(calls.get('msg_2:advisor:0').projet, 'name:C--Users-me-elsewhere');
    assert.equal(calls.get('msg_2:advisor:0').cleProjet, undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('archive: already-archived advisor follows its main reply when its attachment changes', async () => {
  const [[, main], [, advisor]] = callsFromLine(makeLine(WITH_ADVISOR), LOCATION);
  const archive = new Map([
    ['msg_1', { ...main, sortie: 10, projet: 'old', session: 's-old' }],
    ['msg_1:advisor:0', { ...advisor, projet: 'old', session: 's-old' }],
  ]);
  const calls = await readTempLog([makeLine(WITH_ADVISOR)], archive);
  assert.deepEqual([calls.get('msg_1').projet, calls.get('msg_1').sortie], ['C--project', 244]);
  const reread = calls.get('msg_1:advisor:0');
  assert.deepEqual([reread.projet, reread.session, reread.sortie], ['C--project', 'session-1', 1500]);
});

test('archive: larger output in archive stays; same pass keeps first line', async () => {
  const larger = { ...callsFromLine(makeLine(WITH_ADVISOR), LOCATION)[0][1], sortie: 999, projet: 'old' };
  const calls = await readTempLog([makeLine(WITH_ADVISOR)], new Map([['msg_1', larger]]));
  assert.deepEqual([calls.get('msg_1').sortie, calls.get('msg_1').projet], [999, 'old']);
  assert.equal(calls.get('msg_1:advisor:0').projet, 'old');

  const duplicate = makeLine(WITH_ADVISOR, { isSidechain: true });
  const two = await readTempLog([makeLine(WITH_ADVISOR), duplicate]);
  assert.equal(two.get('msg_1').sousAgent, false);
});

// Compactions (24/11): only time, trigger and sizes are kept; subagent ones too, with their agent
const COMPACT = {
  type: 'system', subtype: 'compact_boundary', timestamp: '2026-11-16T10:30:00.000Z', uuid: 'c-1',
  compactMetadata: { trigger: 'auto', preTokens: 300000, postTokens: 30000, durationMs: 9 },
};
// Request shape (24/11): field order of Claude Code 2.1.3xx; the shape body itself is never read
const SHAPE = (ts, hash) => `{"type":"api-request-shape","sessionId":"session-1","shapeHash":"${hash}",`
  + `"timestamp":"${ts}","version":"2.1.321","shape":{"system":[{"type":"text","text":"prompt \\"usage\\""}]}}`;

test('compaction: compact_boundary line -> time, agent, trigger, sizes; other line -> null', () => {
  assert.deepEqual(compactionFromLine(COMPACT, 's1'),
    { ts: '2026-11-16T10:30:00.000Z', session: 's1', agent: null, declencheur: 'auto', avant: 300000, apres: 30000 });
  const weird = { ...COMPACT, compactMetadata: { trigger: 'x' } };
  assert.deepEqual(compactionFromLine(weird, 's1', 'agent-1'),
    { ts: COMPACT.timestamp, session: 's1', agent: 'agent-1', declencheur: 'inconnu', avant: null, apres: null });
  assert.equal(compactionFromLine({ ...COMPACT, subtype: 'other' }, 's1'), null);
  assert.equal(compactionFromLine({ ...COMPACT, timestamp: 'not a date' }, 's1'), null);
});

test('shape: time and hash read from line head; other line or invalid field -> null', () => {
  assert.deepEqual(shapeFromLine(SHAPE('2026-11-16T10:30:00.000Z', 'ee04036777dc7766'), 's1', 'agent-1'),
    { ts: '2026-11-16T10:30:00.000Z', session: 's1', agent: 'agent-1', empreinte: 'ee04036777dc7766' });
  assert.equal(shapeFromLine(SHAPE('not a date', 'ee04036777dc7766'), 's1'), null);
  assert.equal(shapeFromLine(SHAPE('2026-11-16T10:30:00.000Z', 'not-hex'), 's1'), null);
  // A message quoting the word does not start with the exact prefix
  assert.equal(shapeFromLine('{"type":"user","text":"{\\"type\\":\\"api-request-shape\\"}"}', 's1'), null);
});

test('compaction and shape: read in main conversation and subagent; neighboring reply counted', async () => {
  const root = mkdtempSync(join(tmpdir(), 'conso-reading-'));
  try {
    const main = join(root, 'C--project', 'session-1.jsonl');
    const sub = join(root, 'C--project', 'session-1', 'subagents', 'agent-1.jsonl');
    mkdirSync(join(root, 'C--project', 'session-1', 'subagents'), { recursive: true });
    writeFileSync(main, [
      JSON.stringify(COMPACT), SHAPE('2026-11-16T10:31:00.000Z', 'aaaa0000'), JSON.stringify(makeLine(WITH_ADVISOR)),
    ].join('\n') + '\n');
    writeFileSync(sub, [
      JSON.stringify({ ...COMPACT, uuid: 'c-2' }), SHAPE('2026-11-16T10:32:00.000Z', 'bbbb1111'),
    ].join('\n') + '\n');
    const tables = {
      calls: new Map(), limits: new Map(), readings: new Map(), compactions: new Map(), shapes: new Map(),
    };
    const { lines } = await readLogs(
      [main, sub].map(f => ({ f, root, cowork: false })), tables, key => key,
    );
    assert.deepEqual([...tables.compactions.keys()], ['c-1', 'c-2']);
    assert.deepEqual(
      [...tables.compactions.values()].map(c => [c.session, c.agent]),
      [['session-1', null], ['session-1', 'agent-1']],
    );
    assert.deepEqual(
      [...tables.shapes.values()].map(f => [f.agent, f.empreinte]),
      [[null, 'aaaa0000'], ['agent-1', 'bbbb1111']],
    );
    assert.equal(lines, 1); // the shape line, which mentions "usage", is not counted as a counter line
    assert.ok(tables.calls.has('msg_1'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('archive: pre-24/11 archive (without compactions) reads fine; malformed compactions -> error', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-archive-'));
  try {
    const f = join(dir, 'archive-appels.json');
    writeFileSync(f, JSON.stringify({ appels: {}, limites: {}, releves: {} }));
    assert.equal(readArchive(f).compactions.size, 0);
    assert.equal(readArchive(f).shapes.size, 0);
    // Shapes survive a write and re-read of the archive
    const shapes = new Map([['s/ /t', { ts: '2026-11-16T10:00:00Z', session: 's', agent: null, empreinte: 'aaaa' }]]);
    writeArchive(f, { calls: new Map(), limits: new Map(), readings: new Map(), shapes });
    assert.deepEqual([...readArchive(f).shapes.values()], [...shapes.values()]);
    writeFileSync(f, JSON.stringify({ appels: {}, limites: {}, releves: {}, compactages: [] }));
    assert.throws(() => readArchive(f), /unexpected archive shape/);
    writeFileSync(f, JSON.stringify({ appels: {}, limites: {}, releves: {}, formes: [] }));
    assert.throws(() => readArchive(f), /unexpected archive shape/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('<synthetic> limits: session (5h), all-models weekly and Fable weekly recognized', async () => {
  const ts = '2026-11-18T14:00:00.000Z';
  assert.deepEqual(limitFromText("You've hit your session limit · resets 5pm", ts), {
    key: ts + 'session', value: { ts, type: '5h', h: 17, min: 0 },
  });
  assert.deepEqual(limitFromText("You've hit your weekly limit · resets 11am", ts), {
    key: ts + 'weekly', value: { ts, type: 'hebdo', h: 11, min: 0 },
  });
  assert.deepEqual(limitFromText("You've hit your Fable weekly limit · resets 11:30am", ts), {
    key: ts + 'fable', value: { ts, type: 'fable', h: 11, min: 30 },
  });
  assert.deepEqual(limitFromText("You've hit your weekly Fable limit · resets Nov 22, 11pm", ts), {
    key: ts + 'fable', value: { ts, type: 'fable', h: 23, min: 0, mois: 11, jour: 22 },
  });
  assert.deepEqual(limitFromText("You've hit your Fable 5.2 limit · resets Nov 22 at 12am", ts), {
    key: ts + 'fable', value: { ts, type: 'fable', h: 0, min: 0, mois: 11, jour: 22 },
  });

  // Full read from a temp log: <synthetic> Fable banner + rate_limit_event with seven_day_fable
  const root = mkdtempSync(join(tmpdir(), 'conso-fable-'));
  try {
    const f = join(root, 'C--project', 'session-1.jsonl');
    mkdirSync(join(root, 'C--project'));
    const lines = [
      {
        type: 'assistant', timestamp: ts,
        message: {
          model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 },
          content: [{ type: 'text', text: "You've hit your Fable weekly limit · resets 11am (Europe/Paris)" }],
        },
      },
      {
        type: 'rate_limit_event', uuid: 'rl-1', timestamp: '2026-11-18T10:00:00.000Z',
        rate_limit_info: {
          unifiedWindows: {
            five_hour: { utilization: 0.25, resetsAt: 1763470800 },
            seven_day: { utilization: 0.4, resetsAt: 1763805600 },
            seven_day_fable: { utilization: 0.55, resetsAt: 1763805600 },
          },
        },
      },
    ];
    writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
    const tables = { calls: new Map(), limits: new Map(), readings: new Map() };
    await readLogs([{ f, root, cowork: false }], tables, key => key);
    assert.deepEqual(tables.limits.get(ts + 'fable'), { ts, type: 'fable', h: 11, min: 0 });
    const [rel] = appReadings(tables.readings);
    assert.equal(rel.fable, 55);
    assert.equal(rel.fableReset, new Date(1763805600 * 1000).toISOString());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Fable readings: rate_limit_event (canonical key or variant), sonar and readings.json', () => {
  // Key variant in unifiedWindows + missing Fable window -> null without error
  const map = new Map([
    ['r1', { ts: '2026-11-18T10:00:00Z', w: { fable_weekly: { utilization: 0.3, resetsAt: 1763805600 } } }],
    ['r2', { ts: '2026-11-18T11:00:00Z', w: { seven_day: { utilization: 0.2, resetsAt: 1763805600 } } }],
  ]);
  const [withFable, withoutFable] = appReadings(map);
  assert.equal(withFable.fable, 30);
  assert.equal(withFable.fableReset, new Date(1763805600 * 1000).toISOString());
  assert.equal(withoutFable.fable, null);
  assert.equal(withoutFable.fableReset, null);

  const dir = mkdtempSync(join(tmpdir(), 'conso-sonar-'));
  try {
    const fSonar = join(dir, 'quota-log.jsonl');
    writeFileSync(fSonar, [
      JSON.stringify({
        ts: '2026-11-18T12:00:00Z',
        five_hour: { pct: 20, resets_at: '2026-11-18T15:00:00Z' },
        seven_day: { pct: 35, resets_at: '2026-11-22T10:00:00Z' },
        seven_day_fable: { pct: 50, resets_at: '2026-11-22T10:00:00Z' },
      }),
      JSON.stringify({
        ts: '2026-11-18T13:00:00Z',
        seven_day: { pct: 36, resets_at: '2026-11-22T10:00:00Z' },
      }),
    ].join('\n') + '\n');
    const sonarRead = readSonar(fSonar);
    assert.equal(sonarRead.length, 2);
    assert.deepEqual([sonarRead[0].fable, sonarRead[0].fableReset], [50, '2026-11-22T10:00:00Z']);
    assert.deepEqual([sonarRead[1].fable, sonarRead[1].fableReset], [null, null]);

    const fManual = join(dir, 'readings.json');
    writeFileSync(fManual, JSON.stringify([
      { ts: '2026-11-18T14:00:00Z', fable: 65, fableReset: '2026-11-22T10:00:00Z' },
    ]));
    const manualRead = readManualReadings(fManual);
    assert.deepEqual([manualRead[0].fable, manualRead[0].fableReset], [65, '2026-11-22T10:00:00Z']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readLogs: unreadable or missing file is reported without losing other logs', async () => {
  const root = mkdtempSync(join(tmpdir(), 'conso-tol-'));
  const origError = console.error;
  const warnings = [];
  console.error = (...args) => warnings.push(args.join(' '));
  try {
    const fValid = join(root, 'C--project', 'valid.jsonl');
    const fMissing = join(root, 'C--project', 'deleted.jsonl');
    const fDir = join(root, 'C--project', 'trap.jsonl');
    mkdirSync(fDir, { recursive: true });
    writeFileSync(fValid, JSON.stringify(makeLine({ input_tokens: 10, output_tokens: 20 })) + '\n');

    const tables = { calls: new Map(), limits: new Map(), readings: new Map() };
    const res = await readLogs(
      [fMissing, fDir, fValid].map(f => ({ f, root, cowork: false })),
      tables,
      key => key,
    );
    assert.equal(res.failedFiles, 2);
    assert.equal(res.lines, 1);
    assert.equal(tables.calls.size, 1);
    assert.ok(tables.calls.has('msg_1'));
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /deleted\.jsonl/);
    assert.match(warnings[1], /trap\.jsonl/);
  } finally {
    console.error = origError;
    rmSync(root, { recursive: true, force: true });
  }
});

test('listFiles: ignores broken symlinks and directory loops without crashing', t => {
  const root = mkdtempSync(join(tmpdir(), 'conso-sym-'));
  try {
    const sub = join(root, 'project');
    mkdirSync(sub);
    const real = join(sub, 'ok.jsonl');
    writeFileSync(real, '{}\n');
    try {
      symlinkSync(join(root, 'missing.jsonl'), join(sub, 'broken.jsonl'), 'file');
      symlinkSync(root, join(sub, 'loop'), 'dir');
    } catch (e) {
      if (e.code === 'EPERM') {
        t.skip('Symlink creation denied by the OS (EPERM)');
        return;
      }
      throw e;
    }
    const found = listFiles(root);
    assert.deepEqual(found, [real]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('readArchive: corrupted archive still aborts immediately before any write', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-arch-err-'));
  try {
    const f = join(dir, 'archive-appels.json');
    writeFileSync(f, '{corrupt');
    assert.throws(() => readArchive(f), /unreadable archive, nothing written/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function withConsoleError(fn) {
  const orig = console.error;
  const warnings = [];
  console.error = (...args) => warnings.push(args.join(' '));
  try {
    return { result: fn(), warnings };
  } finally {
    console.error = orig;
  }
}

async function withConsoleErrorAsync(fn) {
  const orig = console.error;
  const warnings = [];
  console.error = (...args) => warnings.push(args.join(' '));
  try {
    return { result: await fn(), warnings };
  } finally {
    console.error = orig;
  }
}

test('readManualReadings (#96): skips invalid percentages with a warning', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-rel-val-'));
  try {
    const f = join(dir, 'readings.json');
    writeFileSync(f, JSON.stringify([
      { ts: '2026-11-18T10:00:00Z', hebdo: 40, cinqH: 0, fable: 100 },
      { ts: '2026-11-18T11:00:00Z', hebdo: '50' },
      { ts: '2026-11-18T12:00:00Z', hebdo: -5, cinqH: 25 },
      { ts: '2026-11-18T13:00:00Z', fable: 101 },
      { ts: '2026-11-18T14:00:00Z', hebdo: null, cinqH: 15 },
      { ts: 'not-a-date', hebdo: 30 },
    ]));
    const { result, warnings } = withConsoleError(() => readManualReadings(f));
    assert.equal(result.length, 2);
    assert.equal(result[0].hebdo, 40);
    assert.equal(result[0].cinqH, 0);
    assert.equal(result[0].fable, 100);
    assert.equal(result[1].hebdo, null);
    assert.equal(result[1].cinqH, 15);
    assert.ok(warnings.some(a => /hebdo/.test(a)));
    assert.ok(warnings.some(a => /fable/.test(a)));
    assert.ok(warnings.some(a => /ts/.test(a)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readSonar (#96): ENOENT silent, other errors reported, malformed lines counted', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-sonar-err-'));
  try {
    const missing = withConsoleError(() => readSonar(join(dir, 'missing.jsonl')));
    assert.deepEqual(missing.result, []);
    assert.deepEqual(missing.warnings, []);

    const trapDir = join(dir, 'trap.jsonl');
    mkdirSync(trapDir);
    const failed = withConsoleError(() => readSonar(trapDir));
    assert.deepEqual(failed.result, []);
    assert.equal(failed.warnings.length, 1);
    assert.match(failed.warnings[0], /WARNING.*sonar/);

    const fMalformed = join(dir, 'quota-log.jsonl');
    writeFileSync(fMalformed, [
      JSON.stringify({ ts: '2026-11-18T12:00:00Z', seven_day: { pct: 35, resets_at: '2026-11-22T10:00:00Z' } }),
      '{broken-json',
      JSON.stringify({ noTs: true }),
      '',
    ].join('\n'));
    const partial = withConsoleError(() => readSonar(fMalformed));
    assert.equal(partial.result.length, 1);
    assert.equal(partial.warnings.length, 1);
    assert.match(partial.warnings[0], /WARNING.*2 unreadable line/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readSonar: rotated archives are read oldest first, before the active log', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-sonar-rot-'));
  try {
    const f = join(dir, 'quota-log.jsonl');
    const reading = (ts, pct) => `${JSON.stringify({ ts, seven_day: { pct, resets_at: '2026-11-22T10:00:00Z' } })}\n`;
    // archivePathOf naming: quota-log.<yyyy-MM-ddTHHmmssZ>.jsonl
    writeFileSync(join(dir, 'quota-log.2026-11-08T100000Z.jsonl'), reading('2026-11-08T10:00:00Z', 80));
    writeFileSync(join(dir, 'quota-log.2026-11-15T100000Z.jsonl'), reading('2026-11-15T10:00:00Z', 60));
    writeFileSync(f, reading('2026-11-18T12:00:00Z', 35));
    // Files that only look like archives are ignored.
    writeFileSync(join(dir, 'quota-log.notes.jsonl'), reading('2026-11-01T10:00:00Z', 99));
    writeFileSync(join(dir, 'other-log.2026-11-01T100000Z.jsonl'), reading('2026-11-01T10:00:00Z', 98));

    const readings = readSonar(f);
    assert.deepEqual(readings.map(r => r.hebdo), [80, 60, 35]);
    assert.deepEqual(readings.map(r => r.ts), ['2026-11-08T10:00:00Z', '2026-11-15T10:00:00Z', '2026-11-18T12:00:00Z']);

    // The active file may be gone (deleted, or not yet restarted): the archives still count.
    rmSync(f);
    assert.deepEqual(readSonar(f).map(r => r.hebdo), [80, 60]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readSonar (#137): deduplicates identical readings across interrupted rotations and strips UTF-8 BOM', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-sonar-dedup-'));
  try {
    const f = join(dir, 'quota-log.jsonl');
    const line = (ts, pct, resets = '2026-11-22T10:00:00Z') =>
      JSON.stringify({ ts, seven_day: { pct, resets_at: resets } });
    // Interrupted rotation or carried-over baseline: archive and active log overlap on the first two readings
    writeFileSync(
      join(dir, 'quota-log.2026-11-15T100000Z.jsonl'),
      `\uFEFF${[line('2026-11-14T10:00:00.000Z', 40), line('2026-11-15T10:00:00Z', 60)].join('\n')}\n`,
    );
    writeFileSync(
      f,
      `\uFEFF${[
        line('2026-11-14T10:00:00Z', 40, '2026-11-22T10:00:00.000Z'),
        line('2026-11-15T10:00:00.000Z', 60),
        line('2026-11-16T10:00:00Z', 75),
      ].join('\n')}\n`,
    );
    const { result, warnings } = withConsoleError(() => readSonar(f));
    assert.deepEqual(warnings, []);
    assert.deepEqual(result.map(r => r.hebdo), [40, 60, 75]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rotatedArchivesOf (#137): folds stem/extension case on win32 only and sorts strictly by timestamp', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-rot-case-'));
  try {
    writeFileSync(join(dir, 'Q.2026-11-15T100000Z.JSONL'), '');
    writeFileSync(join(dir, 'q.2026-11-08T100000Z.jsonl'), '');
    writeFileSync(join(dir, 'q.2026-11-20t100000z.jsonl'), '');
    const target = join(dir, 'q.jsonl');
    assert.deepEqual(rotatedArchivesOf(target, 'win32'), [
      join(dir, 'q.2026-11-08T100000Z.jsonl'),
      join(dir, 'Q.2026-11-15T100000Z.JSONL'),
    ]);
    assert.deepEqual(rotatedArchivesOf(target, 'linux'), [
      join(dir, 'q.2026-11-08T100000Z.jsonl'),
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readSonar (#130): keeps only Claude Code readings, with or without source field', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-sonar-src-'));
  const origLog = console.log;
  const infos = [];
  console.log = (...args) => infos.push(args.join(' '));
  try {
    const f = join(dir, 'quota-log.jsonl');
    const reading = (pct, extra) => JSON.stringify({
      ts: '2026-11-18T12:00:00Z', ...extra, seven_day: { pct, resets_at: '2026-11-22T10:00:00Z' },
    });
    writeFileSync(f, [reading(10), reading(11, { source: 'claude-code' })].join('\n'));
    assert.deepEqual(readSonar(f).map(r => r.hebdo), [10, 11]);
    assert.deepEqual(infos, []);

    writeFileSync(f, [
      reading(10),
      reading(90, { source: 'antigravity', pool: 'gemini' }),
      reading(80, { source: 'antigravity', pool: '3p' }),
      reading(70, { source: 'unknown' }),
      reading(60, { source: '' }),
      reading(50, { source: null }),
      reading(12),
    ].join('\n'));
    const { result, warnings } = withConsoleError(() => readSonar(f));
    assert.deepEqual(result.map(r => r.hebdo), [10, 12]);
    assert.deepEqual(result.map(r => r.source), ['sonar', 'sonar']);
    assert.deepEqual(warnings, []);
    assert.equal(infos.length, 1);
    assert.match(infos[0], /5 reading\(s\) from another source/);
  } finally {
    console.log = origLog;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('format drift (#96): warns on recent volume without shape/compaction, silent on small set',
  async () => {
    const t0 = Date.parse('2026-12-10T10:00:00.000Z');
    const call = (i, ageDays = 0) => ({
      ts: new Date(t0 - ageDays * DAY_MS + i * MINUTE_MS).toISOString(),
      cleProjet: 'C--project',
    });

    // Small set of 2 messages: no warning
    assert.equal(detectFormatDrift({
      calls: new Map([['a', call(0)], ['b', call(1)]]), now: t0 + HOUR_MS,
    }), null);

    // Significant recent volume (60 replies) without shape or compaction: warning triggered
    const many = new Map(Array.from({ length: 60 }, (_, i) => [`m${i}`, call(i)]));
    const warning = detectFormatDrift({
      calls: many, compactions: new Map(), shapes: new Map(), now: t0 + 2 * HOUR_MS,
    });
    assert.match(warning, /^WARNING:/);

    // One recent shape present: no warning
    const recentShapes = new Map([['f1', { ts: new Date(t0).toISOString() }]]);
    assert.equal(detectFormatDrift({
      calls: many, compactions: new Map(), shapes: recentShapes, now: t0 + 2 * HOUR_MS,
    }), null);

    // Old shape (> 14 d) but no recent one despite 60 recent replies: warning triggered
    const oldShapes = new Map([['f0', { ts: new Date(t0 - 20 * DAY_MS).toISOString() }]]);
    assert.match(detectFormatDrift({
      calls: many, compactions: new Map(), shapes: oldShapes, now: t0 + 2 * HOUR_MS,
    }), /^WARNING:/);

    // Inactive archive (> 14 d before now) or Cowork only (even without cleProjet): no warning
    assert.equal(detectFormatDrift({
      calls: many, compactions: new Map(), shapes: new Map(), now: t0 + 30 * DAY_MS,
    }), null);
    const coworkOnly = new Map(Array.from({ length: 60 }, (_, i) => [`c${i}`, {
      ts: new Date(t0 + i * MINUTE_MS).toISOString(), projet: 'Cowork',
    }]));
    assert.equal(detectFormatDrift({
      calls: coworkOnly, compactions: new Map(), shapes: new Map(), now: t0 + 2 * HOUR_MS,
    }), null);

    // Real trigger via readLogs on 60 recent messages without shape or compaction
    const root = mkdtempSync(join(tmpdir(), 'conso-drift-'));
    try {
      const f = join(root, 'C--project', 'session-1.jsonl');
      mkdirSync(join(root, 'C--project'));
      const recentStart = Date.now() - 2 * HOUR_MS;
      const content = Array.from({ length: 60 }, (_, i) => JSON.stringify(makeLine(
        { input_tokens: 1, output_tokens: 2 },
        {
          timestamp: new Date(recentStart + i * MINUTE_MS).toISOString(),
          message: { id: `msg_${i}`, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 2 } },
        },
      ))).join('\n') + '\n';
      writeFileSync(f, content);
      const tables = { calls: new Map(), limits: new Map(), readings: new Map() };
      const { warnings } = await withConsoleErrorAsync(() =>
        readLogs([{ f, root, cowork: false }], tables, key => key));
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /^WARNING:/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

test('attachment (#96): resumed session copying a subagent keeps agent and sousAgent', async () => {
  const root = mkdtempSync(join(tmpdir(), 'conso-att-agent-'));
  try {
    const fSub = join(root, 'C--project', 's-orig', 'subagents', 'agent-1.jsonl');
    const fResumed = join(root, 'C--project', 's-resumed.jsonl');
    mkdirSync(join(root, 'C--project', 's-orig', 'subagents'), { recursive: true });
    const msg = makeLine(WITH_ADVISOR);
    writeFileSync(fSub, JSON.stringify(msg) + '\n');
    writeFileSync(fResumed, JSON.stringify(msg) + '\n');

    const tables = { calls: new Map(), limits: new Map(), readings: new Map() };
    await readLogs([
      { f: fSub, root, cowork: false },
      { f: fResumed, root, cowork: false },
    ], tables, key => key);

    const main = tables.calls.get('msg_1');
    const advisor = tables.calls.get('msg_1:advisor:0');
    assert.equal(main.session, 's-orig');
    assert.equal(main.sousAgent, true);
    assert.equal(main.agent, 'agent-1');
    assert.equal(advisor.session, 's-orig');
    assert.equal(advisor.sousAgent, true);
    assert.equal(advisor.agent, 'agent-1');

    // Older archive without agent field: backfilled on same session, not on resumed session
    const withoutAgent = (session, subAgent) => ({
      ...callsFromLine(msg, { project: 'C--project', session, subAgent })[0][1],
    });
    const mOrig = withoutAgent('s-orig', true);
    const mResumed = withoutAgent('s-other', false);
    delete mOrig.agent;
    delete mResumed.agent;
    const oldArchive = new Map([['msg_1', mOrig], ['msg_2', mResumed]]);
    const fOrigSub = join(root, 'C--project', 's-orig', 'subagents', 'agent-9.jsonl');
    writeFileSync(fOrigSub, JSON.stringify(msg) + '\n');
    const msg2 = makeLine(WITH_ADVISOR, { message: { ...msg.message, id: 'msg_2' } });
    writeFileSync(fResumed, JSON.stringify(msg2) + '\n');
    await readLogs([
      { f: fOrigSub, root, cowork: false },
      { f: fResumed, root, cowork: false },
    ], { calls: oldArchive, limits: new Map(), readings: new Map() }, key => key);
    assert.equal(oldArchive.get('msg_1').agent, 'agent-9');
    assert.equal(oldArchive.get('msg_2').agent, undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('archive (#99): fichiers field backward-compatible, persisted and strictly validated', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-arch-files-'));
  try {
    const f = join(dir, 'archive-appels.json');
    // Old archive without fichiers: empty Map
    writeFileSync(f, JSON.stringify({ appels: {}, limites: {}, releves: {} }));
    assert.equal(readArchive(f).files.size, 0);

    // Persistence of files (mtimeMs can be fractional; taille/lignes/illisibles are integers >= 0)
    const files = new Map([
      ['/tmp/a.jsonl', { taille: 120, mtimeMs: 1700000000000.25, lignes: 3, illisibles: 1 }],
    ]);
    writeArchive(f, { calls: new Map(), limits: new Map(), readings: new Map(), files });
    assert.deepEqual([...readArchive(f).files.entries()], [...files.entries()]);

    // Null root archive: shape error (never a raw TypeError)
    writeFileSync(f, 'null');
    assert.throws(() => readArchive(f), /unexpected archive shape/);

    // Invalid shapes rejected (including floats on taille/lignes/illisibles)
    const invalid = [
      [],
      null,
      { '/a': null },
      { '/a': [] },
      { '/a': { taille: -1, mtimeMs: 1, lignes: 0, illisibles: 0 } },
      { '/a': { taille: 10.5, mtimeMs: 1, lignes: 0, illisibles: 0 } },
      { '/a': { taille: 10, mtimeMs: 1, lignes: 1.5, illisibles: 0 } },
      { '/a': { taille: 10, mtimeMs: 1, lignes: 0, illisibles: 0.5 } },
      { '/a': { taille: 10, mtimeMs: 1, lignes: 0 } },
      { '/a': { taille: '10', mtimeMs: 1, lignes: 0, illisibles: 0 } },
    ];
    for (const bad of invalid) {
      writeFileSync(f, JSON.stringify({ appels: {}, limites: {}, releves: {}, fichiers: bad }));
      assert.throws(() => readArchive(f), /unexpected archive shape/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readLogs (#99): incremental, hot-file guard, edit, truncation, purge and --full', async () => {
  const root = mkdtempSync(join(tmpdir(), 'conso-inc-'));
  try {
    const dir = join(root, 'C--project');
    mkdirSync(dir, { recursive: true });
    const f1 = join(dir, 's1.jsonl');
    const f2 = join(dir, 's2.jsonl');
    const msg = (id, out = 20) => JSON.stringify(makeLine(
      { input_tokens: 10, output_tokens: out },
      { message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: out } } },
    ));
    writeFileSync(f1, [msg('m1'), '{"usage":truncated}'].join('\n') + '\n');
    writeFileSync(f2, msg('m2') + '\n');
    const cold = new Date(Date.now() - 60_000);
    utimesSync(f1, cold, cold);
    utimesSync(f2, cold, cold);
    const now = Date.now();

    const tables = {
      calls: new Map(), limits: new Map(), readings: new Map(),
      compactions: new Map(), shapes: new Map(), files: new Map(),
    };
    const entries = [f1, f2].map(f => ({ f, root, cowork: false }));

    // 1st pass: reads everything and populates files
    const r1 = await readLogs(entries, tables, key => key, { now });
    assert.deepEqual(
      { lines: r1.lines, unreadable: r1.unreadable, modified: r1.modified, rereadFiles: r1.rereadFiles },
      { lines: 3, unreadable: 1, modified: true, rereadFiles: 2 },
    );
    assert.equal(tables.files.size, 2);

    // 2nd pass unchanged: 0 files re-read, same counters, modified === false
    const r2 = await readLogs(entries, tables, key => key, { now });
    assert.deepEqual(
      { lines: r2.lines, unreadable: r2.unreadable, modified: r2.modified, rereadFiles: r2.rereadFiles },
      { lines: 3, unreadable: 1, modified: false, rereadFiles: 0 },
    );

    // Append to f2 (cold): only f2 is re-read
    writeFileSync(f2, [msg('m2'), msg('m3', 30)].join('\n') + '\n');
    const cold2 = new Date(Date.now() - 30_000);
    utimesSync(f2, cold2, cold2);
    const r3 = await readLogs(entries, tables, key => key, { now });
    assert.equal(r3.rereadFiles, 1);
    assert.equal(r3.modified, true);
    assert.equal(r3.lines, 4);
    assert.ok(tables.calls.has('m3'));

    // Truncation of f2 (smaller size, cold): only f2 is re-read
    writeFileSync(f2, msg('m4', 40) + '\n');
    const cold3 = new Date(Date.now() - 20_000);
    utimesSync(f2, cold3, cold3);
    const r4 = await readLogs(entries, tables, key => key, { now });
    assert.equal(r4.rereadFiles, 1);
    assert.equal(r4.modified, true);
    assert.ok(tables.calls.has('m4'));
    assert.ok(tables.calls.has('m2')); // old counters remain in archive

    // Hot file (mtime === now): replies counted but entry removed from tables.files
    writeFileSync(f2, [msg('m4', 40), msg('m5', 50)].join('\n') + '\n');
    const hotStat = statSync(f2);
    const rHot = await readLogs(entries, tables, key => key, { now: hotStat.mtimeMs });
    assert.equal(rHot.rereadFiles, 1);
    assert.equal(rHot.modified, true);
    assert.ok(tables.calls.has('m5'));
    assert.equal(tables.files.has(resolve(f2)), false);

    // Once cooled (+5 s), f2 is re-read and cached in tables.files
    const rCooled = await readLogs(entries, tables, key => key, { now: hotStat.mtimeMs + 5000 });
    assert.equal(rCooled.rereadFiles, 1);
    assert.equal(rCooled.modified, true);
    assert.equal(tables.files.has(resolve(f2)), true);

    // Entry already cached but within the hot window (+/-2 s): NOT skipped and evicted from cache
    const rCachedHot = await readLogs(entries, tables, key => key, { now: hotStat.mtimeMs });
    assert.equal(rCachedHot.rereadFiles, 1);
    assert.equal(rCachedHot.modified, true);
    assert.equal(tables.files.has(resolve(f2)), false);

    // Cool again before the purge test
    await readLogs(entries, tables, key => key, { now: hotStat.mtimeMs + 5000 });
    assert.equal(tables.files.has(resolve(f2)), true);

    // Purge: f2 absent from listing -> removed from tables.files while counters are kept
    const rPurge = await readLogs([{ f: f1, root, cowork: false }], tables, key => key, {
      now: hotStat.mtimeMs + 5000,
    });
    assert.equal(rPurge.rereadFiles, 0);
    assert.equal(rPurge.modified, true);
    assert.equal(tables.files.has(resolve(f2)), false);
    assert.ok(tables.calls.has('m5'));

    // Full mode (--full): re-reads f1 even unchanged
    const rFull = await readLogs([{ f: f1, root, cowork: false }], tables, key => key, {
      full: true, now: hotStat.mtimeMs + 5000,
    });
    assert.equal(rFull.rereadFiles, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('modelFamily (#131): Opus 5.6 and Sonnet 5.6 IDs with date, [1m] or suffix', () => {
  assert.equal(modelFamily('claude-opus-5-6'), 'Opus 5.6');
  assert.equal(modelFamily('claude-opus-5-6-20261221'), 'Opus 5.6');
  assert.equal(modelFamily('claude-opus-5-6-20261221[1m]'), 'Opus 5.6');
  assert.equal(modelFamily('claude-sonnet-5-6'), 'Sonnet 5.6');
  assert.equal(modelFamily('claude-sonnet-5-6-20261221:beta'), 'Sonnet 5.6');
});

test('Antigravity archive (#130): round-trip, missing -> isNew, unreadable or unexpected -> error', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-archive-antigravity-'));
  try {
    const f = join(dir, 'archive-antigravity.json');
    const empty = readAntigravityArchive(f);
    assert.equal(empty.isNew, true);
    assert.equal(empty.reponses.size, 0);

    const tables = {
      reponses: new Map([['c:1:t', { ts: 't', sortie: 5, reflexion: null }]]),
      compactages: new Map([['c:2:t', { ts: 't', entree: 9 }]]),
      conversations: new Map([['c', { dossiers: ['/x'], parent: null }], ['d', { dossiers: [], parent: 'c' }]]),
      fichiers: new Map([['/x/transcript.jsonl', { taille: 10, mtimeMs: 5, lignes: 2, illisibles: 0 }]]),
    };
    writeAntigravityArchive(f, tables);
    assert.deepEqual(readAntigravityArchive(f), { ...tables, isNew: false });

    writeFileSync(f, '{"reponses":{');
    assert.throws(() => readAntigravityArchive(f), /unreadable archive, nothing written/);
    const ok = { reponses: {}, compactages: {}, fichiers: {} };
    // Archive from before the conversations table: read with empty map
    writeFileSync(f, JSON.stringify(ok));
    assert.deepEqual(readAntigravityArchive(f).conversations, new Map());
    const conversation = c => ({ ...ok, conversations: { a: c } });
    const unexpected = [
      { ...ok, conversations: null }, { ...ok, conversations: [] }, conversation(null), conversation({ parent: null }),
      conversation({ dossiers: [3], parent: null }), conversation({ dossiers: [] }),
      null, [], {}, { ...ok, reponses: undefined }, { ...ok, reponses: [] }, { ...ok, reponses: { a: null } },
      { ...ok, compactages: undefined }, { ...ok, compactages: { a: 3 } }, { ...ok, fichiers: undefined },
      { ...ok, fichiers: { a: { taille: -1, mtimeMs: 0, lignes: 0, illisibles: 0 } } },
      // Claude Code archive copied under this name
      { appels: {}, limites: {}, releves: {}, fichiers: {} },
    ];
    for (const content of unexpected) {
      writeFileSync(f, JSON.stringify(content));
      assert.throws(() => readAntigravityArchive(f), /unexpected archive shape/, JSON.stringify(content));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('callsFromLine (#210): without non-empty string id -> [], else fallback id -> requestId -> uuid', () => {
  assert.deepEqual(callsFromLine({}, LOCATION), []);
  assert.deepEqual(callsFromLine({ message: {} }, LOCATION), []);
  const usage = { input_tokens: 10, output_tokens: 20 };
  const withoutId = (msgId, extra = {}, u = usage) => ({
    type: 'assistant', timestamp: '2026-11-15T10:00:00.000Z',
    message: { ...(msgId === undefined ? {} : { id: msgId }), model: 'claude-opus-5-5', usage: u }, ...extra,
  });
  for (const invalid of [undefined, null, '', '   ', 'undefined', ' undefined ', 123, {}]) {
    assert.deepEqual(callsFromLine(withoutId(invalid), LOCATION), []);
    const withAdvisor = withoutId(invalid, { requestId: invalid, uuid: invalid }, WITH_ADVISOR);
    assert.deepEqual(callsFromLine(withAdvisor, LOCATION), []);
  }
  // Valid id surrounded by spaces: preserved verbatim without trimming (archive key compatibility)
  const withSpaces = callsFromLine(withoutId(' msg_1 '), LOCATION);
  assert.deepEqual(withSpaces.map(([id]) => id), [' msg_1 ']);
  // Fallback empty/invalid message.id -> valid requestId, then empty/invalid requestId -> valid uuid
  const viaReq = callsFromLine(withoutId('   ', { requestId: 'req_42', uuid: 'uuid_99' }), LOCATION);
  assert.deepEqual(viaReq.map(([id]) => id), ['req_42']);
  const viaReqLiteral = callsFromLine(withoutId('undefined', { requestId: 'req_44' }), LOCATION);
  assert.deepEqual(viaReqLiteral.map(([id]) => id), ['req_44']);
  const viaReqNonString = callsFromLine(withoutId(123, { requestId: 'req_43' }), LOCATION);
  assert.deepEqual(viaReqNonString.map(([id]) => id), ['req_43']);
  const viaUuid = callsFromLine(withoutId(null, { requestId: '  ', uuid: 'uuid_77' }, WITH_ADVISOR), LOCATION);
  assert.deepEqual(viaUuid.map(([id]) => id), ['uuid_77', 'uuid_77:advisor:0']);
  const viaUuidNonString = callsFromLine(withoutId('', { requestId: {}, uuid: 'uuid_78' }), LOCATION);
  assert.deepEqual(viaUuidNonString.map(([id]) => id), ['uuid_78']);
});

test('readLogs (#210): assistant lines without id counted as unreadable and purged from archive',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'conso-no-id-'));
    try {
      const dir = join(root, 'C--project');
      mkdirSync(dir, { recursive: true });
      const f = join(dir, 's1.jsonl');
      const noId1 = {
        type: 'assistant', timestamp: '2026-11-15T10:00:00.000Z',
        message: { model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 20 } },
      };
      const noId2 = {
        type: 'assistant', timestamp: '2026-11-15T10:01:00.000Z', requestId: '   ', uuid: 'undefined',
        message: { id: '', model: 'claude-opus-5-5', usage: WITH_ADVISOR },
      };
      const valid = {
        type: 'assistant', timestamp: '2026-11-15T10:02:00.000Z',
        message: { id: 'msg_ok', model: 'claude-opus-5-5', usage: { input_tokens: 5, output_tokens: 15 } },
      };
      writeFileSync(f, [noId1, noId2, valid].map(o => JSON.stringify(o)).join('\n') + '\n');
      const cold = new Date(Date.now() - 60_000);
      utimesSync(f, cold, cold);
      const st = statSync(f);
      const now = Date.now();
      const old = callsFromLine(makeLine({ input_tokens: 1, output_tokens: 2 }), LOCATION)[0][1];

      // Legacy archive polluted by 'undefined' / 'undefined:advisor:0', with an old off-disk reply
      // and a cold index at illisibles: 0: purge cleans it, keeps msg_old and forces re-reading the cold file
      const tables = {
        calls: new Map([
          ['undefined', old],
          ['undefined:advisor:0', old],
          ['msg_old', old],
        ]),
        limits: new Map(), readings: new Map(),
        compactions: new Map(), shapes: new Map(),
        files: new Map([[resolve(f), { taille: st.size, mtimeMs: st.mtimeMs, lignes: 3, illisibles: 0 }]]),
      };
      const entries = [{ f, root, cowork: false }];

      const r1 = await readLogs(entries, tables, key => key, { now });
      assert.equal(r1.rereadFiles, 1);
      assert.equal(r1.modified, true);
      assert.equal(r1.lines, 3);
      assert.equal(r1.unreadable, 2);
      assert.equal(tables.calls.size, 2);
      assert.deepEqual([...tables.calls.keys()], ['msg_old', 'msg_ok']);
      assert.equal(tables.calls.has(undefined), false);
      assert.equal(tables.calls.has('undefined'), false);
      assert.equal(tables.calls.has('undefined:advisor:0'), false);
      assert.equal(tables.files.get(resolve(f)).illisibles, 2);

      // Next unchanged pass: incremental index skips the cold file and keeps illisibles: 2
      const r2 = await readLogs(entries, tables, key => key, { now });
      assert.equal(r2.rereadFiles, 0);
      assert.equal(r2.modified, false);
      assert.equal(r2.lines, 3);
      assert.equal(r2.unreadable, 2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
