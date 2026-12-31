// Tests for the shared source scanner (scan.mjs) with a fake reader: no log format assumed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { recordEntry, scanFiles } from '../../../../plugin/dashboard/lib/sources/scan.mjs';

test('scanFiles: passes entry to reader, skips unchanged, isolates failure and purges missing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-scan-'));
  const origError = console.error;
  const warnings = [];
  console.error = (...args) => warnings.push(args.join(' '));
  try {
    const [a, b] = ['a.jsonl', 'b.jsonl'].map(name => join(dir, name));
    // Old timestamp: outside the +/-2 s guard, so the file is cached on the first pass
    const write = (f, content, t) => { writeFileSync(f, content); utimesSync(f, t, t); };
    write(a, 'one', 1000);
    write(b, 'two', 1000);
    const index = new Map();
    const read = [];
    const reader = async entry => {
      read.push(entry.label);
      if (entry.label === 'broken') throw new Error('failure');
      return { lines: 2, unreadable: 1, modified: false };
    };
    const entries = [{ f: a, label: 'A' }, { f: b, label: 'B' }];

    assert.deepEqual(await scanFiles(entries, index, reader), {
      lines: 4, unreadable: 2, failedFiles: 0, modified: true, rereadFiles: 2,
    });
    const { size: taille, mtimeMs } = statSync(a);
    assert.deepEqual(index.get(resolve(a)), { taille, mtimeMs, lignes: 2, illisibles: 1 });

    // Nothing changed: no reads, same totals, archive need not be rewritten
    assert.deepEqual(await scanFiles(entries, index, reader), {
      lines: 4, unreadable: 2, failedFiles: 0, modified: false, rereadFiles: 0,
    });
    await scanFiles(entries, index, reader, { full: true });
    assert.deepEqual(read, ['A', 'B', 'A', 'B']);

    // Reader fails on one, other file deleted: both leave the index, scan runs to completion
    write(a, 'longer content', 2000);
    unlinkSync(b);
    const summary = await scanFiles([{ f: a, label: 'broken' }], index, reader);
    assert.deepEqual(summary, { lines: 0, unreadable: 0, failedFiles: 1, modified: true, rereadFiles: 0 });
    assert.equal(index.size, 0);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /WARNING.*failure/);
  } finally {
    console.error = origError;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('recordEntry: true only if value changes', () => {
  const map = new Map();
  assert.equal(recordEntry(map, 'k', { n: 1, d: { x: 1 } }), true);
  assert.equal(recordEntry(map, 'k', { d: { x: 1 }, n: 1 }), false);
  assert.equal(recordEntry(map, 'k', { n: 1, d: { x: 2 } }), true);
  assert.deepEqual(map.get('k'), { n: 1, d: { x: 2 } });
});
