// Tests for the Antigravity source: fabricated lines and transcripts, never real ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { antigravity, stepFromLine } from '../../../../plugin/dashboard/lib/sources/antigravity.mjs';
import { scanFiles } from '../../../../plugin/dashboard/lib/sources/scan.mjs';

const CANARY = 'PRIVATE-CANARY-TEXT';
// A step as Antigravity writes it, with conversation text everywhere it can appear
const step = (step_index, created_at, fields = {}) => ({
  step_index, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at,
  model: 'gemini-4-neon-high', input_tokens: 100, cache_read_tokens: 2000, output_tokens: 50,
  content: CANARY, thinking: CANARY, tool_calls: [{ name: CANARY, args: { max_tokens: 5 } }], ...fields,
});
const line = (...args) => JSON.stringify(step(...args));
const parse = (...args) => stepFromLine(line(...args), 'conv');
const T1 = '2026-12-20T10:00:00Z', T2 = '2026-12-20T10:00:01Z';
const newTables = () => ({ reponses: new Map(), compactages: new Map(), fichiers: new Map() });

test('stepFromLine: normalized response, missing counters as null, no text kept', () => {
  assert.deepEqual(parse(3, T1), {
    table: 'reponses', key: `conv:3:${T1}`,
    value: {
      ts: T1, conversation: 'conv', modele: 'gemini-4-neon-high', entree: 100, lectureCache: 2000, sortie: 50,
      ecritureCache: null, reflexion: null, ecriture5m: null, ecriture1h: null,
    },
  });
  // Optional transcript fields: read if they ever appear
  const { value } = parse(3, T1, { cache_creation_tokens: 7, thinking_tokens: 0 });
  assert.equal(value.ecritureCache, 7);
  assert.equal(value.reflexion, 0);
});

test('stepFromLine: missing or invalid counter -> null and not 0; unknown model kept as-is', () => {
  for (const v of [undefined, null, '50', -1, 1.5, {}]) {
    assert.equal(parse(1, T1, { output_tokens: v }).value.sortie, null, JSON.stringify(v));
  }
  assert.equal(parse(1, T1, { output_tokens: 0 }).value.sortie, 0);
  assert.equal(parse(1, T1, { model: 'never-seen-model-9' }).value.modele, 'never-seen-model-9');
  assert.equal(parse(1, T1, { model: undefined }).value.modele, null);
});

test('stepFromLine: ERROR and CANCELED responses counted, their tokens were consumed', () => {
  for (const status of ['ERROR', 'CANCELED']) {
    const { table, value } = parse(1, T1, { status, error: CANARY });
    assert.equal(table, 'reponses');
    assert.equal(value.sortie, 50);
  }
});

test('stepFromLine: CHECKPOINT without model stored separately, with or without tokens', () => {
  const withTokens = parse(8, T1, { type: 'CHECKPOINT', source: 'SYSTEM', model: undefined });
  assert.equal(withTokens.table, 'compactages');
  assert.equal(withTokens.value.modele, null);
  assert.equal(withTokens.value.entree, 100);
  const without = stepFromLine(JSON.stringify({ step_index: 9, type: 'CHECKPOINT', created_at: T1 }), 'conv');
  assert.equal(without.table, 'compactages');
  assert.equal(without.value.entree, null);
});

test('stepFromLine: other step -> null; truncated, keyless or unexpected-token line -> unreadable', () => {
  const other = { step_index: 1, type: 'USER_INPUT', created_at: T1 };
  for (const content of ['hello', '{"type":"PLANNER_RESPONSE","input_tokens":5}']) {
    assert.equal(stepFromLine(JSON.stringify({ ...other, content }), 'conv'), null, content);
  }
  // Key ending in "_tokens" inside tool arguments: line is decoded, but it is not a counter
  assert.equal(stepFromLine(JSON.stringify({ ...other, tool_calls: [{ max_tokens: 5 }] }), 'conv'), null);
  assert.equal(stepFromLine('', 'conv'), null);
  // Name inherited from Object: must not pass as a known type
  assert.equal(stepFromLine('{"type":"constructor","x_tokens":1}', 'conv'), null);

  const unreadableLines = [
    line(1, T1).slice(0, -5), line(undefined, T1), line('1', T1), line(1, undefined), line(1, 'yesterday'),
    line(1, `${T1} ${CANARY}`), line(1, '20 Dec 2026 10:00:00 GMT'),
    line(1, '2026-13-45T10:00:00Z'), line(1, T1, { type: 'NEW_TYPE' }),
  ];
  for (const l of unreadableLines) assert.deepEqual(stepFromLine(l, 'conv'), { unreadable: true }, l.slice(0, 80));
});

// Disposable home with transcripts dated far in the past (outside scanFiles's +/-2 s guard)
async function withHome(fn) {
  const home = mkdtempSync(join(tmpdir(), 'conso-antigravity-'));
  const filePath = (app, conversation, name = 'transcript.jsonl') => join(
    home, '.gemini', app, 'brain', conversation, '.system_generated', 'logs', name,
  );
  const write = (f, lines, t = 1000) => {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, lines.join('\n') + '\n');
    utimesSync(f, t, t);
  };
  const runPass = (tables, options) => scanFiles(
    antigravity.listFiles(home), tables.fichiers, entry => antigravity.readFile(entry, tables), options,
  );
  try {
    await fn({ home, filePath, write, runPass });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test('listFiles: all three apps, only transcript.jsonl; missing or transcript-less folder ignored', async () => {
  await withHome(async ({ home, filePath, write }) => {
    assert.deepEqual(antigravity.listFiles(home), []);
    write(filePath('antigravity', 'c1'), [line(1, T1)]);
    write(filePath('antigravity', 'c1', 'transcript_full.jsonl'), [line(1, T1)]);
    write(join(dirname(filePath('antigravity', 'c1')), 'chunks', 'transcript', '0.jsonl'), [line(1, T1)]);
    write(filePath('antigravity-cli', 'c2'), [line(1, T1)]);
    write(filePath('antigravity-ide', 'c3'), [line(1, T1)]);
    mkdirSync(join(home, '.gemini', 'antigravity', 'brain', 'tempmediaStorage'));
    writeFileSync(join(home, '.gemini', 'antigravity', 'brain', 'note.txt'), 'x');
    assert.deepEqual(antigravity.listFiles(home), [
      { f: filePath('antigravity', 'c1'), conversation: 'c1' },
      { f: filePath('antigravity-cli', 'c2'), conversation: 'c2' },
      { f: filePath('antigravity-ide', 'c3'), conversation: 'c3' },
    ]);
  });
});

test('same step index: two timestamps -> two responses; same second -> one only, flagged', async () => {
  await withHome(async ({ filePath, write, runPass }) => {
    write(filePath('antigravity', 'c1'), [
      line(5, T1, { output_tokens: 10 }), line(5, T2, { output_tokens: 20 }),
      // Same second, different counters: the longer one wins regardless of order
      line(6, T1, { output_tokens: 70 }), line(6, T1, { output_tokens: 30 }),
      line(7, T1, { output_tokens: 30 }), line(7, T1, { output_tokens: 70 }), line(7, T1, { output_tokens: 70 }),
      // Same second, same counters (status rewritten): nothing to flag
      line(8, T1, { status: 'RUNNING' }), line(8, T1),
    ]);
    const tables = newTables();
    await runPass(tables);
    const seen = [...tables.reponses].map(([key, r]) => [key, r.sortie, r.ambigue]);
    assert.deepEqual(seen, [
      [`c1:5:${T1}`, 10, undefined], [`c1:5:${T2}`, 20, undefined],
      [`c1:6:${T1}`, 70, true], [`c1:7:${T1}`, 70, true], [`c1:8:${T1}`, 50, undefined],
    ]);
    // Full re-read: same result, archive must not be rewritten
    const before = structuredClone(tables);
    const summary = await runPass(tables, { full: true });
    assert.equal(summary.rereadFiles, 1);
    assert.equal(summary.modified, false);
    assert.deepEqual(tables, before);
  });
});

test('unchanged second pass, response added, response rewritten longer, transcript deleted', async () => {
  await withHome(async ({ filePath, write, runPass }) => {
    const f1 = filePath('antigravity', 'c1'), f2 = filePath('antigravity-cli', 'c2');
    write(f1, [line(1, T1), line(2, T1).slice(0, 90)]);
    write(f2, [line(1, T1), line(2, T2, { type: 'CHECKPOINT', model: undefined })]);
    const tables = newTables();
    const first = { lines: 4, unreadable: 1, failedFiles: 0, modified: true, rereadFiles: 2 };
    assert.deepEqual(await runPass(tables), first);
    assert.equal(tables.reponses.size, 2);
    assert.equal(tables.compactages.size, 1);
    const before = structuredClone(tables);
    assert.deepEqual(await runPass(tables), { ...first, modified: false, rereadFiles: 0 });
    assert.deepEqual(tables, before);

    writeFileSync(f1, [line(1, T1, { output_tokens: 80 }), ''].join('\n'));
    appendFileSync(f1, line(2, T1) + '\n');
    utimesSync(f1, 2000, 2000);
    unlinkSync(f2);
    const next = await runPass(tables);
    assert.equal(next.rereadFiles, 1);
    assert.equal(tables.fichiers.size, 1);
    assert.equal(tables.compactages.size, 1);
    assert.deepEqual([...tables.reponses].map(([key, r]) => [key, r.sortie]), [
      [`c1:1:${T1}`, 80], [`c2:1:${T1}`, 50], [`c1:2:${T1}`, 50],
    ]);

    // Transcript rewritten with less: archive keeps the longer response and those no longer present
    write(f1, [line(1, T1, { output_tokens: 5 })], 3000);
    await runPass(tables);
    assert.equal(tables.reponses.get(`c1:1:${T1}`).sortie, 80);
    assert.equal(tables.reponses.size, 3);
  });
});

test('missingFields: inferred from responses, a single carrier is enough to provide a counter', () => {
  const a = parse(1, T1).value, b = parse(2, T1, { thinking_tokens: 0 }).value;
  assert.deepEqual(antigravity.missingFields([a]), ['ecritureCache', 'reflexion', 'ecriture5m', 'ecriture1h']);
  assert.deepEqual(antigravity.missingFields([a, b]), ['ecritureCache', 'ecriture5m', 'ecriture1h']);
});
