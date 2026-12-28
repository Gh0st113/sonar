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
