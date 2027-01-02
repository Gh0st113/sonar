// Tests for lib/files.mjs: atomic write and exclusive lock on the data folder.
import '../clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync,
  utimesSync, writeFileSync,
} from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LOCK_NAME, acquireLock, withLock, writeAtomic, isProcessAlive,
} from '../../../plugin/dashboard/lib/files.mjs';

test('writeAtomic: writes full content without leaving a temp file behind', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-atom-'));
  try {
    const target = join(dir, 'donnees.json');
    writeAtomic(target, '{"ok":1}');
    writeAtomic(target, '{"ok":2}');
    assert.equal(readFileSync(target, 'utf8'), '{"ok":2}');
    assert.deepEqual(readdirSync(dir), ['donnees.json']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('writeAtomic: retries a transient rename error, then gives up and removes the temp file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-atom-retry-'));
  try {
    const target = join(dir, 'donnees.json');
    let calls = 0;
    const flaky = (tmp, dest) => {
      calls++;
      if (calls < 3) throw Object.assign(new Error('busy'), { code: 'EPERM' });
      renameSync(tmp, dest);
    };
    writeAtomic(target, '{"ok":1}', flaky);
    assert.equal(calls, 3);
    assert.equal(readFileSync(target, 'utf8'), '{"ok":1}');

    // A persistent error is rethrown after the retries, the old content stays, no temp file is left behind.
    calls = 0;
    const stuck = () => { calls++; throw Object.assign(new Error('denied'), { code: 'EACCES' }); };
    assert.throws(() => writeAtomic(target, '{"ok":2}', stuck), { code: 'EACCES' });
    assert.equal(calls, 4);
    assert.equal(readFileSync(target, 'utf8'), '{"ok":1}');
    assert.deepEqual(readdirSync(dir), ['donnees.json']);

    // A non-transient error is not retried.
    calls = 0;
    const fatal = () => { calls++; throw Object.assign(new Error('gone'), { code: 'ENOENT' }); };
    assert.throws(() => writeAtomic(target, '{"ok":3}', fatal), { code: 'ENOENT' });
    assert.equal(calls, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('withLock: rejects a second acquirer while the process is alive, then releases in finally', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-lock-'));
  try {
    await assert.rejects(
      withLock(dir, async () => {
        const lock = JSON.parse(readFileSync(join(dir, LOCK_NAME), 'utf8'));
        assert.equal(lock.pid, process.pid);
        assert.ok(Number.isFinite(Date.parse(lock.createdAt)));
        assert.throws(() => acquireLock(dir), err => err.code === 'LOCK_BUSY');
        throw new Error('simulated failure');
      }),
      /simulated failure/,
    );
    assert.equal(existsSync(join(dir, LOCK_NAME)), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('withLock: waitMs waits until released, and fails once the timeout elapses', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-lock-'));
  try {
    const release = acquireLock(dir);
    await assert.rejects(withLock(dir, () => 'never', { waitMs: 150 }), { code: 'LOCK_BUSY' });
    setTimeout(release, 150);
    assert.equal(await withLock(dir, () => 'done', { waitMs: 10_000 }), 'done');
    assert.equal(existsSync(join(dir, LOCK_NAME)), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('acquireLock: recovers a stale lock (dead PID, expired, or corrupt)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-stale-'));
  try {
    const lockPath = join(dir, LOCK_NAME);

    // 1) PID of an already-exited child process
    const dead = spawnSync(process.execPath, ['-e', ''], { stdio: 'ignore' });
    assert.ok(dead.pid > 0);
    assert.equal(isProcessAlive(dead.pid), false);
    writeFileSync(lockPath, JSON.stringify({ pid: dead.pid, createdAt: new Date().toISOString(), token: 'old' }));
    const rel1 = acquireLock(dir);
    const current = JSON.parse(readFileSync(lockPath, 'utf8'));
    assert.equal(current.pid, process.pid);
    rel1();
    assert.equal(existsSync(lockPath), false);

    // 2) Alive PID but expired timestamp (simulates OS PID recycling)
    const past = new Date(Date.now() - 10_000).toISOString();
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid, createdAt: past, token: 'expired' }));
    const rel2 = acquireLock(dir, { maxAgeMs: 1000 });
    rel2();
    assert.equal(existsSync(lockPath), false);

    // 3) Empty or corrupt lock just created (wx write window): rejected with LOCK_BUSY
    writeFileSync(lockPath, '');
    assert.throws(() => acquireLock(dir), err => err.code === 'LOCK_BUSY');

    // 4) Old corrupt lock (mtime > grace delay): recovered cleanly
    writeFileSync(lockPath, '{not-json');
    const pastCorrupt = new Date(Date.now() - 10_000);
    utimesSync(lockPath, pastCorrupt, pastCorrupt);
    const rel3 = acquireLock(dir);
    rel3();
    assert.equal(existsSync(lockPath), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('release: an older holder never deletes a lock taken over by another', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-token-'));
  try {
    const lockPath = join(dir, LOCK_NAME);
    const releaseOld = acquireLock(dir);
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString(), token: 'other' }));
    releaseOld();
    assert.equal(existsSync(lockPath), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('release: renames the lock so immediate reacquisition succeeds even with an open reader', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-done-'));
  try {
    const lockPath = join(dir, LOCK_NAME);
    const releaseFirst = acquireLock(dir);
    let releaseSecond;
    const fd = openSync(lockPath, 'r');
    try {
      releaseFirst();
      releaseSecond = acquireLock(dir);
    } finally {
      closeSync(fd);
    }
    releaseSecond();
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('withLock: rejects immediately with EISDIR if .agreger.lock is a subdirectory', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-eisdir-'));
  try {
    mkdirSync(join(dir, LOCK_NAME));
    const start = Date.now();
    await assert.rejects(
      withLock(dir, () => 'never', { waitMs: 5_000 }),
      err => err.code === 'EISDIR',
    );
    assert.ok(Date.now() - start < 1000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('withLock: rejects immediately with EACCES on a non-writable POSIX folder', {
  skip: process.platform === 'win32' || process.getuid?.() === 0,
}, async () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-ro-posix-'));
  const readOnlyDir = join(base, 'ro');
  try {
    mkdirSync(readOnlyDir);
    chmodSync(readOnlyDir, 0o555);
    const start = Date.now();
    await assert.rejects(
      withLock(readOnlyDir, () => 'never', { waitMs: 5_000 }),
      err => err.code === 'EACCES',
    );
    assert.ok(Date.now() - start < 1000);
  } finally {
    try {
      chmodSync(readOnlyDir, 0o700);
    } catch { /* best-effort cleanup */ }
    rmSync(base, { recursive: true, force: true });
  }
});

test('withLock: rejects immediately with EPERM/EACCES on a non-writable Windows folder', {
  skip: process.platform !== 'win32',
}, async t => {
  const base = mkdtempSync(join(tmpdir(), 'conso-ro-win-'));
  const readOnlyDir = join(base, 'ro');
  try {
    mkdirSync(readOnlyDir);
    execFileSync('icacls', [readOnlyDir, '/deny', '*S-1-1-0:(WD,AD)'], { stdio: 'ignore' });
    const probe = join(readOnlyDir, 'probe.tmp');
    let writeDenied = false;
    try {
      writeFileSync(probe, 'x');
    } catch {
      writeDenied = true;
    }
    if (!writeDenied) {
      t.skip('icacls ACL had no effect on this filesystem');
      return;
    }
    const start = Date.now();
    await assert.rejects(
      withLock(readOnlyDir, () => 'never', { waitMs: 5_000 }),
      err => err.code === 'EPERM' || err.code === 'EACCES',
    );
    assert.ok(Date.now() - start < 1000);
  } finally {
    try {
      execFileSync('icacls', [readOnlyDir, '/reset'], { stdio: 'ignore' });
    } catch { /* best-effort cleanup */ }
    rmSync(base, { recursive: true, force: true });
  }
});

// Only the time PowerShell takes to start, not what is tested: 5 to 14 s on a busy GitHub runner, 0.5 s on a PC. If it
// exits or cannot start, the test fails at once.
const POWERSHELL_START_MS = 60_000;
/** Same reason: once told to stop, PowerShell has to wake up and close the file. The lock is free right after. */
const POWERSHELL_STOP_MS = 30_000;

test('withLock: handles STATUS_DELETE_PENDING on Windows then acquires when the last handle closes', {
  skip: process.platform !== 'win32',
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'conso-delpend-'));
  const lockPath = join(dir, LOCK_NAME);
  // Opens the lock with DeleteOnClose + a concurrent reader, then closes the first stream: NTFS keeps the entry in
  // STATUS_DELETE_PENDING until the second stream closes (triggered by closing stdin).
  const script = [
    "$share = [System.IO.FileShare]'ReadWrite, Delete'",
    '$deleter = $null',
    '$reader = $null',
    'try {',
    '  $deleter = [System.IO.FileStream]::new('
      + '$env:LOCK_PATH, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::ReadWrite,'
      + ' $share, 4096, [System.IO.FileOptions]::DeleteOnClose)',
    '  $reader = [System.IO.FileStream]::new('
      + '$env:LOCK_PATH, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, $share)',
    '  $deleter.Close()',
    "  [Console]::Out.WriteLine('READY')",
    '  [Console]::Out.Flush()',
    '  $null = [Console]::In.ReadLine()',
    '} finally {',
    '  if ($reader) { $reader.Dispose() }',
    '  if ($deleter) { $deleter.Dispose() }',
    '}',
  ].join('\n');
  let child;
  let childExit;
  let timer;
  try {
    child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, LOCK_PATH: lockPath },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdin.on('error', () => {});
    childExit = new Promise(resolve => {
      child.once('close', resolve);
      child.once('error', resolve);
    });
    await new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      const timeout = setTimeout(() => {
        reject(new Error(`timed out before READY (stderr: ${stderr.trim()})`));
      }, POWERSHELL_START_MS);
      const finish = fn => {
        clearTimeout(timeout);
        child.stdout.off('data', onStdout);
        child.stderr.off('data', onStderr);
        child.off('error', onError);
        child.off('exit', onExit);
        fn();
      };
      const onStdout = chunk => {
        stdout += chunk;
        if (/\bREADY\b/.test(stdout)) finish(resolve);
      };
      const onStderr = chunk => { stderr += chunk; };
      const onError = err => finish(() => reject(err));
      const onExit = (code, signal) => finish(() => {
        reject(new Error(`powershell exited before READY (code=${code}, signal=${signal}, stderr=${stderr.trim()})`));
      });
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', onStdout);
      child.stderr.on('data', onStderr);
      child.once('error', onError);
      child.once('exit', onExit);
    });

    // Kernel precondition: NTFS returns STATUS_DELETE_PENDING, translated to EPERM on open('wx')
    assert.throws(() => closeSync(openSync(lockPath, 'wx')), { code: 'EPERM' });
    // acquireLock detects isLockPendingDeletion() === true and converts EPERM to LOCK_BUSY
    assert.throws(() => acquireLock(dir), { code: 'LOCK_BUSY' });

    timer = setTimeout(() => {
      if (!child.stdin.writableEnded) child.stdin.end();
    }, 120);
    assert.equal(await withLock(dir, () => 'acquired', { waitMs: POWERSHELL_STOP_MS }), 'acquired');
    assert.equal(existsSync(lockPath), false);
  } finally {
    if (timer) clearTimeout(timer);
    if (child) {
      if (!child.stdin.writableEnded) child.stdin.end();
      if (child.exitCode === null && child.signalCode === null) {
        const limit = setTimeout(() => {
          try { child.kill(); } catch { /* already exited */ }
        }, 3_000);
        try {
          await childExit;
        } finally {
          clearTimeout(limit);
        }
      } else {
        await childExit;
      }
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
