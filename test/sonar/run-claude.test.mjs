import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUNNER = fileURLToPath(new URL('../run-claude.mjs', import.meta.url));

test('run-claude.mjs: mounts plugin + sonar.test.tsx in a temp dir, forwards exit status, and cleans up', () => {
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sonar-claude-stub-'));
  try {
    const isWin = process.platform === 'win32';
    const stubPath = path.join(binDir, isWin ? 'claude.cmd' : 'claude');
    if (isWin) {
      fs.writeFileSync(stubPath, [
        '@echo off',
        'if not "%1"=="plugin" exit /b 91',
        'if not "%2"=="test" exit /b 92',
        'if not "%3"=="." exit /b 93',
        'if not exist ".claude-plugin\\plugin.json" exit /b 94',
        'if not exist "test\\sonar.test.tsx" exit /b 95',
        'if exist "antigravity\\ui\\node_modules" exit /b 96',
        'echo TMPDIR:%CD%',
        'exit /b %STUB_CODE%',
      ].join('\r\n'));
    } else {
      fs.writeFileSync(stubPath, [
        '#!/bin/sh',
        'set -e',
        '[ "$1" = "plugin" ]',
        '[ "$2" = "test" ]',
        '[ "$3" = "." ]',
        '[ -f ".claude-plugin/plugin.json" ]',
        '[ -f "test/sonar.test.tsx" ]',
        '[ ! -d "antigravity/ui/node_modules" ]',
        'echo "TMPDIR:$(pwd)"',
        'exit "${STUB_CODE:-0}"',
      ].join('\n'));
      fs.chmodSync(stubPath, 0o755);
    }

    const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
    const testPath = isWin
      ? `${binDir};${process.env.SystemRoot || 'C:\\Windows'}\\System32`
      : `${binDir}${path.delimiter}${process.env[pathKey] ?? ''}`;
    const runWith = (code) => spawnSync(process.execPath, [RUNNER], {
      env: { ...process.env, [pathKey]: testPath, STUB_CODE: String(code) },
      encoding: 'utf8',
    });

    const ok = runWith(0);
    assert.equal(ok.status, 0, ok.stderr);
    const tmpOk = /^TMPDIR:(.+)$/m.exec(ok.stdout)?.[1]?.trim();
    assert.ok(tmpOk, `expected TMPDIR marker in stdout: ${ok.stdout}`);
    assert.equal(fs.existsSync(tmpOk), false, 'temp dir removed after success');

    const fail = runWith(2);
    assert.equal(fail.status, 2, fail.stderr);
    const tmpFail = /^TMPDIR:(.+)$/m.exec(fail.stdout)?.[1]?.trim();
    assert.ok(tmpFail);
    assert.equal(fs.existsSync(tmpFail), false, 'temp dir removed after failure');
  } finally {
    fs.rmSync(binDir, { recursive: true, force: true });
  }
});

test('run-claude.mjs: generated files and the personal data of the dashboard are never copied', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sonar-claude-private-'));
  try {
    const isWin = process.platform === 'win32';
    const write = (rel, text = '{}') => {
      const file = path.join(root, ...rel.split('/'));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    const kept = [
      'plugin/.claude-plugin/plugin.json', 'plugin/dashboard/cli.mjs', 'plugin/dashboard/lib/data/kept.mjs',
      'plugin/dashboard/config.example.json', 'plugin/dashboard/page/index.html',
    ];
    const left = [
      'plugin/.claude-plugin/types/engine.d.ts', 'plugin/tsconfig.json', 'plugin/dashboard/data/archive-appels.json',
      'plugin/dashboard/donnees/donnees.json', 'plugin/dashboard/config.local.json', 'plugin/dashboard/config.local.json.old',
      'plugin/dashboard/releves.json', 'plugin/dashboard/readings.json', 'plugin/dashboard/page/index.doc.json',
    ];
    for (const rel of [...kept, ...left, 'test/claude/sonar.test.tsx']) write(rel);
    // The runner takes `plugin/` next to its own folder: a copy of it works on the fake one.
    const runner = path.join(root, 'test', 'run-claude.mjs');
    fs.copyFileSync(RUNNER, runner);
    const bin = path.join(root, 'bin');
    write(isWin ? 'bin/claude.cmd' : 'bin/claude', isWin ? '@echo off\r\ndir /s /b /a-d\r\n' : '#!/bin/sh\nfind . -type f\n');
    if (!isWin) fs.chmodSync(path.join(bin, 'claude'), 0o755);

    const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
    const testPath = isWin
      ? `${bin};${process.env.SystemRoot || 'C:\\Windows'}\\System32`
      : `${bin}${path.delimiter}${process.env[pathKey] ?? ''}`;
    const res = spawnSync(process.execPath, [runner], { env: { ...process.env, [pathKey]: testPath }, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    const copied = res.stdout.split(/\r?\n/).map((l) => l.trim().replaceAll('\\', '/')).filter(Boolean);
    const has = (rel) => copied.some((f) => f.endsWith(rel.replace(/^plugin/, '')));
    for (const rel of kept) assert.ok(has(rel), `${rel} missing:\n${res.stdout}`);
    for (const rel of left) assert.ok(!has(rel), `${rel} copied`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
