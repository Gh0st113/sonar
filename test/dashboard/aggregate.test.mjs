// Tests for aggregate.mjs: strict option validation, active lock refusal, dead lock recovery, --help.
import './clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, utimesSync,
  writeFileSync,
} from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAggregateOptions } from '../../plugin/dashboard/aggregate.mjs';
import { LOCK_NAME } from '../../plugin/dashboard/lib/files.mjs';

const AGGREGATE = fileURLToPath(new URL('../../plugin/dashboard/aggregate.mjs', import.meta.url));

function isolatedEnv(home, dataDir) {
  return {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    XDG_CONFIG_HOME: home,
    CLAUDE_CONFIG_DIR: '',
    CONSO_TOKENS_DIR: dataDir,
  };
}

function createMinimalLog(home, id = 'msg_ok') {
  const proj = join(home, '.claude', 'projects', 'C--projet');
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(proj, 's1.jsonl'), JSON.stringify({
    type: 'assistant',
    timestamp: '2026-11-15T10:00:00.000Z',
    message: {
      id,
      model: 'claude-opus-5-5',
      usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  }) + '\n');
}

test('parseAggregateOptions: valid options, repeatable --logs, and strict rejections', () => {
  assert.deepEqual(parseAggregateOptions([]), {
    output: null, quotaLog: null, logDirs: [], full: false, help: false,
  });
  assert.deepEqual(
    parseAggregateOptions(['--output', 'out.json', '--logs', 'a', '--logs', 'b', '--quota-log', 'q.jsonl', '--full']),
    { output: 'out.json', quotaLog: 'q.jsonl', logDirs: ['a', 'b'], full: true, help: false },
  );
  assert.deepEqual(
    parseAggregateOptions(['--sortie', 'out.json', '--journaux', 'a', '--journal-quota', 'q.jsonl', '-h']),
    { output: 'out.json', quotaLog: 'q.jsonl', logDirs: ['a'], full: false, help: true },
  );

  assert.throws(() => parseAggregateOptions(['--output']), /missing/);
  assert.throws(() => parseAggregateOptions(['--output', '--logs', 'x']), /missing/);
  assert.throws(() => parseAggregateOptions(['--logs']), /missing/);
  assert.throws(() => parseAggregateOptions(['--quota-log']), /missing/);
  assert.throws(() => parseAggregateOptions(['--unknown']), /unknown option/);
  assert.throws(() => parseAggregateOptions(['positional']), /unknown option/);
  assert.throws(() => parseAggregateOptions(['--output', 'a', '--output', 'b']), /only be specified once/);
  assert.throws(() => parseAggregateOptions(['--quota-log', 'a', '--quota-log', 'b']), /only be specified once/);
  assert.throws(() => parseAggregateOptions(['--full', '--full']), /only be specified once/);
  assert.throws(() => parseAggregateOptions(['--output', 'a', '--sortie', 'b']), /two names/);
  assert.throws(() => parseAggregateOptions(['--logs', 'a', '--journaux', 'b']), /two names/);
  assert.throws(() => parseAggregateOptions(['--quota-log', 'a', '--journal-quota', 'b']), /two names/);
});

test('aggregate.mjs: invalid option fails BEFORE creating any directory, lock, or archive', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-opt-'));
  try {
    const home = join(base, 'home');
    const dataDir = join(base, 'conso');
    createMinimalLog(home);

    const outputDir = join(base, 'output-dir');
    mkdirSync(outputDir);
    const invalid = [
      ['--output'], ['--output', '--logs', home], ['--unknown'], ['--output', 'a', '--sortie', 'b'],
      ['--output', join(base, 'absent', 'donnees.json')],
      ['--output', outputDir],
    ];
    for (const args of invalid) {
      const r = spawnSync(process.execPath, [AGGREGATE, ...args], {
        env: isolatedEnv(home, dataDir),
        encoding: 'utf8',
      });
      assert.equal(r.status, 2, `args=${args.join(' ')}`);
      assert.equal(existsSync(dataDir), false, `no directory should be created for ${args.join(' ')}`);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test(
  'aggregate.mjs: refuses a 2nd run if lock is active without touching archive, and recovers dead lock',
  async () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-lock-'));
  try {
    const home = join(base, 'home');
    const dataDir = join(base, 'conso');
    const dataSubdir = join(dataDir, 'data');
    createMinimalLog(home, 'msg_initial');

    // First run: creates a clean archive
    const r0 = spawnSync(process.execPath, [AGGREGATE], { env: isolatedEnv(home, dataDir), encoding: 'utf8' });
    assert.equal(r0.status, 0, r0.stderr);
    const archiveFile = join(dataSubdir, 'archive-appels.json');
    const archiveBefore = readFileSync(archiveFile, 'utf8');

    // Lock held by another live process
    const blocker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    try {
      writeFileSync(join(dataSubdir, LOCK_NAME), JSON.stringify({
        pid: blocker.pid, createdAt: new Date().toISOString(), token: 'blocker',
      }));
      const rBlocked = spawnSync(process.execPath, [AGGREGATE], { env: isolatedEnv(home, dataDir), encoding: 'utf8' });
      assert.equal(rBlocked.status, 3);
      assert.match(rBlocked.stderr, /already running/);
      assert.equal(readFileSync(archiveFile, 'utf8'), archiveBefore);
    } finally {
      blocker.kill();
    }

    // Lock left by a dead PID: must be recovered automatically
    const dead = spawnSync(process.execPath, ['-e', ''], { stdio: 'ignore' });
    writeFileSync(join(dataSubdir, LOCK_NAME), JSON.stringify({
      pid: dead.pid, createdAt: new Date().toISOString(), token: 'dead',
    }));
    createMinimalLog(home, 'msg_after');
    const rRecover = spawnSync(process.execPath, [AGGREGATE], { env: isolatedEnv(home, dataDir), encoding: 'utf8' });
    assert.equal(rRecover.status, 0, rRecover.stderr);
    assert.equal(existsSync(join(dataSubdir, LOCK_NAME)), false);
    const archiveAfter = JSON.parse(readFileSync(archiveFile, 'utf8'));
    assert.ok(archiveAfter.appels.msg_initial);
    assert.ok(archiveAfter.appels.msg_after);
    assert.deepEqual(
      readdirSync(dataSubdir).filter(n => n.endsWith('.tmp') || n.endsWith('.stale') || n.endsWith('.done')),
      [],
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('aggregate.mjs: refuses a corrupted archive without writing or leaving a lock', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-arch-'));
  try {
    const home = join(base, 'home');
    const dataDir = join(base, 'conso');
    const dataSubdir = join(dataDir, 'data');
    createMinimalLog(home, 'msg_arch');
    mkdirSync(dataSubdir, { recursive: true });
    const archiveFile = join(dataSubdir, 'archive-appels.json');
    writeFileSync(archiveFile, '{broken-archive');

    const r = spawnSync(process.execPath, [AGGREGATE], { env: isolatedEnv(home, dataDir), encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /unreadable archive/);
    assert.equal(readFileSync(archiveFile, 'utf8'), '{broken-archive');
    assert.equal(existsSync(join(dataSubdir, 'donnees.json')), false);
    assert.equal(existsSync(join(dataSubdir, LOCK_NAME)), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('aggregate.mjs (#96): invalid gaps refuses before any write; sonar error warns without losing archive', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-val-'));
  try {
    const home = join(base, 'home');
    const dataDir = join(base, 'conso');
    createMinimalLog(home, 'msg_sonar');

    // config.local.json with an impossible gap date: must fail cleanly
    mkdirSync(dataDir, { recursive: true });
    const cfg = join(dataDir, 'config.local.json');
    writeFileSync(cfg, JSON.stringify({ gaps: [['2026-02-30', '2026-03-01', 'impossible']] }));
    const rBadGap = spawnSync(process.execPath, [AGGREGATE], { env: isolatedEnv(home, dataDir), encoding: 'utf8' });
    assert.notEqual(rBadGap.status, 0);
    assert.match(rBadGap.stderr, /gaps/);
    assert.equal(existsSync(join(dataDir, 'data', 'archive-appels.json')), false);

    // Valid config + --quota-log pointing at a directory (EISDIR): archive written and warning emitted
    writeFileSync(cfg, JSON.stringify({ gaps: [['2026-01-10', '2026-01-12', 'lost']] }));
    const quotaDir = join(base, 'quota-dir');
    mkdirSync(quotaDir);
    const rSonar = spawnSync(process.execPath, [AGGREGATE, '--quota-log', quotaDir], {
      env: isolatedEnv(home, dataDir),
      encoding: 'utf8',
    });
    assert.equal(rSonar.status, 0, rSonar.stderr);
    assert.match(rSonar.stderr, /WARNING.*sonar/);
    assert.equal(existsSync(join(dataDir, 'data', 'archive-appels.json')), true);
    assert.equal(existsSync(join(dataDir, 'data', 'donnees.json')), true);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

function writeCold(file, content, ageSec = 60) {
  writeFileSync(file, content);
  const t = new Date(Date.now() - ageSec * 1000);
  utimesSync(file, t, t);
}

function stripGenDate(jsonText) {
  return jsonText.replace(/"genereLe": "[^"]+"/, '"genereLe": "FIXED"');
}

function usageLine(id, ts, model = 'claude-opus-5-5', output = 50) {
  return JSON.stringify({
    type: 'assistant',
    timestamp: ts,
    message: {
      id,
      model,
      usage: { input_tokens: 100, output_tokens: output, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  });
}

test('aggregate.mjs (#99): incremental without rewriting archive, modification, deletion, and --full', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-inc-'));
  try {
    const home = join(base, 'home');
    const dataDir = join(base, 'conso');
    const dataSubdir = join(dataDir, 'data');
    const proj = join(home, '.claude', 'projects', 'C--projet');
    mkdirSync(proj, { recursive: true });
    const f1 = join(proj, 'a-session.jsonl');
    const f2 = join(proj, 'b-session.jsonl');
    writeCold(f1, [usageLine('m1', '2026-11-15T10:00:00.000Z'), '{"usage":broken}'].join('\n') + '\n');
    writeCold(f2, usageLine('m2', '2026-11-15T11:00:00.000Z', 'claude-haiku-5-5', 80) + '\n');

    const env = isolatedEnv(home, dataDir);
    const archiveFile = join(dataSubdir, 'archive-appels.json');
    const dataFile = join(dataSubdir, 'donnees.json');

    // 1st run: populates archive.fichiers
    const r1 = spawnSync(process.execPath, [AGGREGATE], { env, encoding: 'utf8' });
    assert.equal(r1.status, 0, r1.stderr);
    assert.match(r1.stdout, /2\/2 files read/);
    const arch1 = JSON.parse(readFileSync(archiveFile, 'utf8'));
    assert.equal(Object.keys(arch1.fichiers).length, 2);
    const data1 = stripGenDate(readFileSync(dataFile, 'utf8'));

    // Backdate the archive to verify the 2nd run does not rewrite it
    const oldTime = new Date(Date.now() - 120_000);
    utimesSync(archiveFile, oldTime, oldTime);
    const mtimeBefore = statSync(archiveFile).mtimeMs;

    // 2nd unchanged run: no file re-read, archive untouched, donnees.json byte-for-byte identical
    const r2 = spawnSync(process.execPath, [AGGREGATE], { env, encoding: 'utf8' });
    assert.equal(r2.status, 0, r2.stderr);
    assert.match(r2.stdout, /0\/2 files read/);
    assert.match(r2.stdout, /unchanged/);
    assert.equal(statSync(archiveFile).mtimeMs, mtimeBefore);
    assert.equal(stripGenDate(readFileSync(dataFile, 'utf8')), data1);

    // --full: re-reads everything, rewrites archive, donnees.json byte-for-byte identical
    const rFull = spawnSync(process.execPath, [AGGREGATE, '--full'], { env, encoding: 'utf8' });
    assert.equal(rFull.status, 0, rFull.stderr);
    assert.match(rFull.stdout, /2\/2 files read/);
    assert.notEqual(statSync(archiveFile).mtimeMs, mtimeBefore);
    assert.equal(stripGenDate(readFileSync(dataFile, 'utf8')), data1);

    // Modify one file: only that file is re-read
    writeCold(f2, [
      usageLine('m2', '2026-11-15T11:00:00.000Z', 'claude-haiku-5-5', 80),
      usageLine('m3', '2026-11-15T12:00:00.000Z', 'claude-opus-5-5', 90),
    ].join('\n') + '\n', 50);
    const rMod = spawnSync(process.execPath, [AGGREGATE], { env, encoding: 'utf8' });
    assert.equal(rMod.status, 0, rMod.stderr);
    assert.match(rMod.stdout, /1\/2 files read/);
    const archMod = JSON.parse(readFileSync(archiveFile, 'utf8'));
    assert.ok(archMod.appels.m3);

    // Delete f2: counters preserved, entry removed from archive.fichiers
    unlinkSync(f2);
    const rDel = spawnSync(process.execPath, [AGGREGATE], { env, encoding: 'utf8' });
    assert.equal(rDel.status, 0, rDel.stderr);
    const archDel = JSON.parse(readFileSync(archiveFile, 'utf8'));
    assert.ok(archDel.appels.m2);
    assert.ok(archDel.appels.m3);
    assert.equal(Object.keys(archDel.fichiers).length, 1);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('aggregate.mjs (#99): adding files in reverse order -> donnees.json byte-for-byte identical to --full', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-det-'));
  try {
    const home = join(base, 'home');
    const dataInc = join(base, 'conso-inc');
    const dataFull = join(base, 'conso-full');
    const proj = join(home, '.claude', 'projects', 'C--projet');
    mkdirSync(proj, { recursive: true });
    const fA = join(proj, 'a.jsonl');
    const fB = join(proj, 'b.jsonl');
    const contentA = [
      usageLine('mA1', '2026-11-15T10:00:00.000Z', 'claude-opus-5-5', 50),
      usageLine('mA2', '2026-11-15T10:05:00.000Z', 'claude-haiku-5-5', 70),
    ].join('\n') + '\n';
    const contentB = [
      usageLine('mB1', '2026-11-15T10:00:00.000Z', 'claude-opus-5-5', 60),
      usageLine('mB2', '2026-11-15T11:00:00.000Z', 'claude-fable-5-2', 40),
    ].join('\n') + '\n';

    // Incremental: b.jsonl seen first, then a.jsonl added on 2nd run (reversed order in archive.appels)
    writeCold(fB, contentB);
    let r = spawnSync(process.execPath, [AGGREGATE], { env: isolatedEnv(home, dataInc), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    writeCold(fA, contentA);
    r = spawnSync(process.execPath, [AGGREGATE], { env: isolatedEnv(home, dataInc), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);

    // Fresh full read (a.jsonl then b.jsonl)
    r = spawnSync(process.execPath, [AGGREGATE, '--full'], { env: isolatedEnv(home, dataFull), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);

    const dInc = stripGenDate(readFileSync(join(dataInc, 'data', 'donnees.json'), 'utf8'));
    const dFull = stripGenDate(readFileSync(join(dataFull, 'data', 'donnees.json'), 'utf8'));
    assert.equal(dInc, dFull);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// { relative path: content + mtime } of everything under dir
function snapshot(dir) {
  return Object.fromEntries(readdirSync(dir, { recursive: true }).sort().map(name => {
    const info = statSync(join(dir, name));
    return [name, `${info.mtimeMs} ${info.isFile() ? readFileSync(join(dir, name), 'utf8') : 'dir'}`];
  }));
}

const CANARY = 'PRIVATE-CANARY-TEXT';
const antigravityStep = (step_index, fields = {}) => JSON.stringify({
  step_index, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-20T10:00:00Z',
  model: 'gemini-4-neon-high', input_tokens: 100, cache_read_tokens: 2000, output_tokens: 50,
  content: CANARY, thinking: CANARY, tool_calls: [{ name: 'tool', args: { text: CANARY } }], ...fields,
});

// Home with one Claude Code log and two Antigravity transcripts; run(args) returns the spawnSync result
function withAntigravity(fn) {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-source-'));
  try {
    const home = join(base, 'home'), dataDir = join(base, 'conso'), data = join(dataDir, 'data');
    createMinimalLog(home);
    mkdirSync(dataDir);
    const transcript = (app, conversation) => join(
      home, '.gemini', app, 'brain', conversation, '.system_generated', 'logs', 'transcript.jsonl',
    );
    const [f1, f2] = [transcript('antigravity', 'c1'), transcript('antigravity-cli', 'c2')];
    for (const f of [f1, f2]) mkdirSync(dirname(f), { recursive: true });
    writeCold(f1, [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', created_at: '2026-12-20T09:59:00Z', content: CANARY }),
      antigravityStep(1), antigravityStep(2, { status: 'ERROR', error: CANARY, output_tokens: undefined }),
      antigravityStep(3), antigravityStep(3, { output_tokens: 60 }),
      antigravityStep(4, { type: 'CHECKPOINT', model: undefined }),
      `{"type":"PLANNER_RESPONSE","content":"${CANARY}`,
    ].join('\n') + '\n');
    writeCold(f2, antigravityStep(1, { model: 'never-seen-model' }) + '\n');
    const runWith = (env, ...args) => spawnSync(process.execPath, [AGGREGATE, ...args], {
      env: { ...isolatedEnv(home, dataDir), ...env }, encoding: 'utf8',
    });
    fn({
      home, data, f1, archive: join(data, 'archive-antigravity.json'),
      configure: config => writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify(config)),
      run: (...args) => runWith({}, ...args), runWith,
    });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

test('aggregate.mjs (#130): Antigravity source off -> ~/.gemini not opened, no archive, no message', () => {
  withAntigravity(({ home, data, configure, run }) => {
    // brain replaced with a file: opening it would produce a warning
    rmSync(join(home, '.gemini'), { recursive: true });
    mkdirSync(join(home, '.gemini', 'antigravity'), { recursive: true });
    writeFileSync(join(home, '.gemini', 'antigravity', 'brain'), 'trap');
    for (const config of [{}, { antigravity: { enabled: false } }]) {
      configure(config);
      const r = run();
      assert.equal(r.status, 0, r.stderr);
      assert.doesNotMatch(r.stdout + r.stderr, /antigravity/i);
      assert.deepEqual(readdirSync(data).sort(), ['archive-appels.json', 'donnees.json']);
    }
    // Counter-proof: when enabled, the same trap is reported without halting the run
    configure({ antigravity: { enabled: true } });
    const r = run();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /unreadable Antigravity folder/);
  });
});

test('aggregate.mjs (#130): no Claude Code log -> Antigravity suffices if enabled, else refused', () => {
  withAntigravity(({ home, data, configure, run }) => {
    rmSync(join(home, '.claude'), { recursive: true });
    configure({});
    const refused = run();
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /No Claude Code logs/);
    configure({ antigravity: { enabled: true } });
    const r = run();
    assert.equal(r.status, 0, r.stderr);
    // 3 Neon replies: 0.0003 + 0.0003 + 0.00075; 0.0006 without output; 0.0003 + 0.0003 + 0.0009 -> $0.00345
    const { total, sansTarif } = JSON.parse(readFileSync(join(data, 'donnees-antigravity.json'), 'utf8'));
    assert.equal(total.cout.toFixed(8), '0.00345000');
    assert.deepEqual([total.appels, total.appelsSansTarif, sansTarif], [4, 1, ['never-seen-model']]);
    assert.match(r.stdout, /WARNING: Antigravity: unpriced model\(s\).*never-seen-model/);
    // Without ~/.gemini, refusal happens before any directory is created
    rmSync(join(home, '.gemini'), { recursive: true });
    rmSync(data, { recursive: true });
    assert.equal(run().status, 1);
    assert.ok(!existsSync(data));
  });
});

test('aggregate.mjs: no logs and Antigravity turned off by a choice -> refused even if requested by sonar', () => {
  withAntigravity(({ home, data, configure, run, runWith }) => {
    rmSync(join(home, '.claude'), { recursive: true });
    const settingsFile = join(data, 'page-settings.json');
    const expectRefusal = reason => {
      for (const r of [run('--antigravity'), runWith({ CONSO_TOKENS_ANTIGRAVITY: '1' })]) {
        assert.equal(r.status, 1, reason);
        assert.match(r.stderr, /No Claude Code logs/, reason);
        for (const name of ['donnees.json', 'archive-appels.json', LOCK_NAME])
          assert.equal(existsSync(join(data, name)), false, `${reason}: ${name}`);
      }
    };
    configure({ antigravity: { enabled: false } });
    expectRefusal('turned off by config.local.json');
    assert.equal(existsSync(settingsFile), false);
    configure({});
    writeFileSync(settingsFile, JSON.stringify({ antigravity: { enabled: false } }));
    expectRefusal('turned off in page');
    assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')), { antigravity: { enabled: false } });
    // No choice saved: sonar's request succeeds and persists itself
    rmSync(settingsFile);
    const r = run('--antigravity');
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')), { antigravity: { enabled: true } });
  });
});

test('aggregate.mjs (#130): Antigravity archive, 2nd run, deletion; no private text, ~/.gemini untouched', () => {
  withAntigravity(({ home, data, f1, archive, configure, run }) => {
    configure({ antigravity: { enabled: true } });
    const before = snapshot(join(home, '.gemini'));
    const outputs = [];
    const pass = (...args) => {
      const r = run(...args);
      assert.equal(r.status, 0, r.stderr);
      outputs.push(r.stdout + r.stderr);
      return r.stdout;
    };

    const first = pass();
    assert.match(first, /Antigravity: 4 replies, including 4 new, and 1 compactions counted separately, 2\/2 trans/);
    assert.match(first, /1 unreadable lines/);
    assert.match(first, /not provided by transcripts: ecritureCache, reflexion, ecriture5m, ecriture1h/);
    assert.match(first, /1 reply\(ies\) missing model or a required counter/);
    assert.match(first, /1 step\(s\) with the same index and timestamp/);
    const { reponses, compactages } = JSON.parse(readFileSync(archive, 'utf8'));
    assert.deepEqual(Object.values(reponses).map(r => [r.modele, r.sortie]), [
      ['gemini-4-neon-high', 50], ['gemini-4-neon-high', null], ['gemini-4-neon-high', 60], ['never-seen-model', 50],
    ]);
    assert.equal(Object.values(compactages).length, 1);

    // Second run: nothing re-read, archive not rewritten, warnings still printed
    const bytes = readFileSync(archive, 'utf8');
    const second = pass();
    assert.match(second, /including 0 new.*0\/2 transcripts read \(1 unreadable lines\) \(unchanged/);
    assert.match(second, /1 step\(s\) with the same index and timestamp/);
    assert.equal(readFileSync(archive, 'utf8'), bytes);
    // --full: all re-read, same counters
    assert.match(pass('--full'), /2\/2 transcripts read/);
    assert.deepEqual(JSON.parse(readFileSync(archive, 'utf8')).reponses, reponses);
    assert.deepEqual(snapshot(join(home, '.gemini')), before);

    // Canary is in the transcripts, but in no produced file or console output
    assert.ok(readFileSync(f1, 'utf8').includes(CANARY));
    for (const [name, content] of Object.entries(snapshot(data))) assert.ok(!content.includes(CANARY), name);
    assert.ok(!outputs.join('').includes(CANARY));

    unlinkSync(f1);
    pass();
    const after = JSON.parse(readFileSync(archive, 'utf8'));
    assert.deepEqual(after.reponses, reponses);
    assert.deepEqual(after.compactages, compactages);
    assert.equal(Object.keys(after.fichiers).length, 1);
  });
});

test('aggregate.mjs (#130): unreadable Antigravity archive -> stops before any write, nothing overwritten', () => {
  withAntigravity(({ data, archive, configure, run }) => {
    configure({ antigravity: { enabled: true } });
    mkdirSync(data, { recursive: true });
    for (const content of ['{broken-archive', '{"reponses":[]}']) {
      writeFileSync(archive, content);
      const r = run();
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /(?:unreadable archive|unexpected archive shape), nothing written/);
      assert.equal(readFileSync(archive, 'utf8'), content);
      assert.deepEqual(readdirSync(data), ['archive-antigravity.json']);
    }
    // Once the source is off, the broken archive no longer blocks Claude Code and stays in place
    configure({});
    assert.equal(run().status, 0);
    assert.equal(readFileSync(archive, 'utf8'), '{"reponses":[]}');
  });
});

test('aggregate.mjs (#130): folders arriving later, lost from database, node:sqlite missing', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  withAntigravity(({ home, data, archive, configure, runWith }) => {
    // Two folders renamed identically: summary only counts one
    configure({ antigravity: { enabled: true }, renameProjects: [['secret-folder', 'Hidden']] });
    const gemini = join(home, '.gemini'), dbPath = join(gemini, 'antigravity', 'conversation_summaries.db');
    const createDb = rows => {
      rmSync(dbPath, { force: true });
      const db = new DatabaseSync(dbPath);
      db.exec('PRAGMA journal_mode = WAL');
      db.exec('CREATE TABLE conversation_summaries (conversation_id, title, preview, workspace_uris, '
        + 'parent_conversation_id)');
      const insert = db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?)');
      for (const [id, uri, parent] of rows) insert.run(id, CANARY, CANARY, JSON.stringify([uri]), parent);
      db.close();
    };
    const readJson = () => JSON.parse(readFileSync(archive, 'utf8'));
    const pass = (env = {}) => {
      const before = snapshot(gemini);
      const r = runWith(env);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(snapshot(gemini), before);
      assert.doesNotMatch(r.stdout + r.stderr, new RegExp(`${CANARY}|secret-folder|Hidden`));
      for (const [name, content] of Object.entries(snapshot(data))) assert.ok(!content.includes(CANARY), name);
      return r.stdout + r.stderr;
    };

    const withoutDb = pass();
    assert.match(withoutDb, /Antigravity: 0 folder\(s\), 0 subagent\(s\), 4 reply\(ies\) without folder/);
    assert.match(withoutDb, /no conversations database read/);
    const { reponses, conversations: empty, ...rest } = readJson();
    assert.deepEqual(empty, {});
    // Archive written before conversations table existed: still readable
    writeFileSync(archive, JSON.stringify({ reponses, ...rest }));

    createDb([
      ['c1', 'file:///c%3A/secret-folder-1', ''], ['c2', 'file:///home/secret-folder-2', 'c1'],
    ]);
    const withDb = pass();
    assert.match(withDb, /0\/2 transcripts read/);
    assert.match(withDb, /Antigravity: 1 folder\(s\), 1 subagent\(s\), 0 reply\(ies\) without folder/);
    assert.doesNotMatch(withDb, /no conversations database/);
    const complete = readJson();
    assert.deepEqual(complete.reponses, reponses);
    assert.deepEqual(complete.conversations, {
      c1: { dossiers: ['C:\\secret-folder-1'], parent: null },
      c2: { dossiers: ['/home/secret-folder-2'], parent: 'c1' },
    });

    const bytes = readFileSync(archive, 'utf8');
    const unchanged = () => assert.equal(readFileSync(archive, 'utf8'), bytes);
    createDb([]);
    assert.match(pass(), /Antigravity: 1 folder\(s\), 1 subagent\(s\), 0 reply\(ies\) without folder/);
    unchanged();
    // Node.js flag removing node:sqlite, simulating an older runtime without it
    const withoutSqlite = pass({ NODE_OPTIONS: '--no-experimental-sqlite' });
    assert.match(withoutSqlite, /node:sqlite missing/);
    assert.match(withoutSqlite, /Antigravity: 1 folder\(s\), 1 subagent\(s\), 0 reply\(ies\) without folder/);
    unchanged();
  });
});

test('aggregate.mjs: CLAUDE_CONFIG_DIR reads logs there but keeps quota-log under ~/.claude/sonar', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-cfg-dir-'));
  try {
    const home = join(base, 'home');
    const claudeAlt = join(base, 'claude-work');
    const dataDir = join(base, 'conso');
    const proj = join(claudeAlt, 'projects', 'C--work');
    const sonarDir = join(home, '.claude', 'sonar');
    mkdirSync(proj, { recursive: true });
    mkdirSync(sonarDir, { recursive: true });
    writeFileSync(join(proj, 's1.jsonl'), JSON.stringify({
      type: 'assistant',
      timestamp: '2026-12-20T10:00:00.000Z',
      message: {
        id: 'm_alt',
        model: 'claude-opus-5-6',
        usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      },
    }) + '\n');
    writeFileSync(join(sonarDir, 'quota-log.jsonl'), JSON.stringify({
      ts: '2026-12-20T10:05:00.000Z',
      seven_day: { pct: 33, resets_at: '2026-12-27T10:00:00.000Z' },
    }) + '\n');
    const env = {
      ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: claudeAlt, CONSO_TOKENS_DIR: dataDir,
    };
    const r = spawnSync(process.execPath, [AGGREGATE], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /1 unique replies.*1 sonar readings/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test(
  'aggregate.mjs (#209): unpriced Helium cache write from 2027-01-12 reported and counted incomplete',
  () => {
    const base = mkdtempSync(join(tmpdir(), 'conso-agr-helium-'));
    try {
      const home = join(base, 'home');
      const dataDir = join(base, 'conso');
      const data = join(dataDir, 'data');
      createMinimalLog(home);
      mkdirSync(dataDir);
      writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify({ antigravity: { enabled: true } }));
      const f = join(
        home, '.gemini', 'antigravity', 'brain', 'c-helium', '.system_generated', 'logs', 'transcript.jsonl',
      );
      mkdirSync(dirname(f), { recursive: true });
      writeCold(f, antigravityStep(1, {
        created_at: '2027-02-01T10:00:00Z',
        model: 'gemini-helium-high',
        input_tokens: 1000,
        cache_read_tokens: 2000,
        output_tokens: 500,
        cache_creation_tokens: 5000,
      }) + '\n');
      const env = {
        ...isolatedEnv(home, dataDir), APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home,
      };
      const r = spawnSync(process.execPath, [AGGREGATE], { env, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      assert.match(
        r.stdout,
        /WARNING: Antigravity: 1 reply\(ies\) with unpriced cache write, cost underestimated/,
      );
      const agy = JSON.parse(readFileSync(join(data, 'donnees-antigravity.json'), 'utf8'));
      assert.equal(agy.total.appelsIncomplets, 1);
      assert.equal(agy.ecrituresSansTarif, 1);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  },
);

test('aggregate.mjs (#207): custom --output with --logs, --full, and active lock keeps DATA_DIR intact', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-207-c1-'));
  try {
    const home = join(base, 'home');
    const dataDir = join(base, 'conso');
    const data = join(dataDir, 'data');
    const elsewhere = join(base, 'elsewhere');
    const externalLogs = join(base, 'external-logs');
    createMinimalLog(home, 'msg_local');
    mkdirSync(dataDir);
    mkdirSync(elsewhere);
    mkdirSync(join(externalLogs, 'C--other-pc'), { recursive: true });
    writeFileSync(
      join(externalLogs, 'C--other-pc', 'ext.jsonl'),
      usageLine('msg_external', '2026-11-16T10:00:00.000Z') + '\n',
    );
    writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify({ antigravity: { enabled: true } }));
    const fAgy = join(
      home, '.gemini', 'antigravity', 'brain', 'c1', '.system_generated', 'logs', 'transcript.jsonl',
    );
    mkdirSync(dirname(fAgy), { recursive: true });
    writeCold(fAgy, antigravityStep(1) + '\n');

    const env = isolatedEnv(home, dataDir);
    const r0 = spawnSync(process.execPath, [AGGREGATE], { env, encoding: 'utf8' });
    assert.equal(r0.status, 0, r0.stderr);
    assert.deepEqual(
      readdirSync(data).sort(),
      ['archive-antigravity.json', 'archive-appels.json', 'donnees-antigravity.json', 'donnees.json'],
    );
    const snapBefore = snapshot(data);

    const externalOutput = join(elsewhere, 'test.json');
    const blocker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    const lockPath = join(data, LOCK_NAME);
    try {
      writeFileSync(lockPath, JSON.stringify({
        pid: blocker.pid, createdAt: new Date().toISOString(), token: 'blocker-207',
      }));
      const r1 = spawnSync(
        process.execPath,
        [AGGREGATE, '--logs', externalLogs, '--output', externalOutput, '--full'],
        { env, encoding: 'utf8' },
      );
      assert.equal(r1.status, 0, r1.stderr);
      assert.match(r1.stdout, /in memory, custom --output/);
      assert.doesNotMatch(r1.stdout, /Antigravity/);
      const result = JSON.parse(readFileSync(externalOutput, 'utf8'));
      assert.equal(result.reponsesUniques, 2);
    } finally {
      blocker.kill();
      rmSync(lockPath, { force: true });
    }
    assert.deepEqual(snapshot(data), snapBefore);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('aggregate.mjs (#207): custom --output without archive, with --antigravity, and without logs', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-207-c2-'));
  try {
    const home = join(base, 'home');
    const dataDir = join(base, 'conso');
    const data = join(dataDir, 'data');
    const elsewhere = join(base, 'elsewhere');
    createMinimalLog(home, 'msg_local');
    mkdirSync(elsewhere);
    const env = isolatedEnv(home, dataDir);

    // Clean DATA_DIR + --antigravity: no archive, no page-settings, no new archive announcement
    const cleanOutput = join(elsewhere, 'clean.json');
    const r1 = spawnSync(process.execPath, [AGGREGATE, '--antigravity', '--output', cleanOutput], {
      env, encoding: 'utf8',
    });
    assert.equal(r1.status, 0, r1.stderr);
    assert.equal(JSON.parse(readFileSync(cleanOutput, 'utf8')).reponsesUniques, 1);
    assert.equal(existsSync(join(data, 'archive-appels.json')), false);
    assert.equal(existsSync(join(data, 'page-settings.json')), false);
    assert.doesNotMatch(r1.stdout, /new counter archive/);
    assert.match(r1.stdout, /in memory/);

    // Antigravity off with an older donnees-antigravity.json: does not delete it
    const oldAgy = '{"marker":"kept"}';
    const agyFile = join(data, 'donnees-antigravity.json');
    writeFileSync(agyFile, oldAgy);
    const testOutput = join(elsewhere, 'test.json');
    const r2 = spawnSync(process.execPath, [AGGREGATE, '--antigravity', '--output', testOutput], {
      env, encoding: 'utf8',
    });
    assert.equal(r2.status, 0, r2.stderr);
    assert.equal(readFileSync(agyFile, 'utf8'), oldAgy);
    assert.equal(existsSync(join(data, 'archive-appels.json')), false);
    assert.equal(existsSync(join(data, 'page-settings.json')), false);
    assert.doesNotMatch(r2.stdout, /new counter archive/);

    // No Claude logs with Antigravity enabled in config.local.json: clean exit code 1
    rmSync(join(home, '.claude'), { recursive: true, force: true });
    writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify({ antigravity: { enabled: true } }));
    const fAgy = join(
      home, '.gemini', 'antigravity', 'brain', 'c1', '.system_generated', 'logs', 'transcript.jsonl',
    );
    mkdirSync(dirname(fAgy), { recursive: true });
    writeCold(fAgy, antigravityStep(1) + '\n');
    const emptyOutput = join(elsewhere, 'empty.json');
    const r3 = spawnSync(process.execPath, [AGGREGATE, '--output', emptyOutput], { env, encoding: 'utf8' });
    assert.equal(r3.status, 1);
    assert.match(r3.stderr, /No Claude Code logs/);
    assert.equal(existsSync(emptyOutput), false);
    assert.equal(readFileSync(agyFile, 'utf8'), oldAgy);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('aggregate.mjs (#207): --output pointing to default target (relative and win32 case) writes archive', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-207-c3-'));
  try {
    const home = join(base, 'home');
    const dataDir = join(base, 'conso');
    const data = join(dataDir, 'data');
    createMinimalLog(home, 'msg_rel');
    mkdirSync(data, { recursive: true });

    const rRel = spawnSync(
      process.execPath,
      [AGGREGATE, '--output', join('conso', 'data', 'donnees.json')],
      { cwd: base, env: isolatedEnv(home, dataDir), encoding: 'utf8' },
    );
    assert.equal(rRel.status, 0, rRel.stderr);
    assert.equal(existsSync(join(data, 'archive-appels.json')), true);
    assert.equal(existsSync(join(data, 'donnees.json')), true);
    assert.doesNotMatch(rRel.stdout, /in memory/);

    if (process.platform === 'win32') {
      const dataDirCase = join(base, 'conso-case');
      const dataCase = join(dataDirCase, 'data');
      mkdirSync(dataCase, { recursive: true });
      const rCase = spawnSync(
        process.execPath,
        [AGGREGATE, '--output', join(dataCase, 'DONNEES.JSON')],
        { env: isolatedEnv(home, dataDirCase), encoding: 'utf8' },
      );
      assert.equal(rCase.status, 0, rCase.stderr);
      assert.equal(existsSync(join(dataCase, 'archive-appels.json')), true);
      assert.equal(existsSync(join(dataCase, 'donnees.json')), true);
      assert.doesNotMatch(rCase.stdout, /in memory/);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('aggregate.mjs (#207): --output refuses any other file in DATA_DIR and fails if archive is corrupt', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-agr-207-c4-'));
  try {
    const home = join(base, 'home');
    const dataDir = join(base, 'conso');
    const data = join(dataDir, 'data');
    const elsewhere = join(base, 'elsewhere');
    createMinimalLog(home, 'msg_local');
    mkdirSync(dataDir);
    mkdirSync(elsewhere);
    writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify({ antigravity: { enabled: true } }));
    const fAgy = join(
      home, '.gemini', 'antigravity', 'brain', 'c1', '.system_generated', 'logs', 'transcript.jsonl',
    );
    mkdirSync(dirname(fAgy), { recursive: true });
    writeCold(fAgy, antigravityStep(1) + '\n');

    const env = isolatedEnv(home, dataDir);
    const r0 = spawnSync(process.execPath, [AGGREGATE], { env, encoding: 'utf8' });
    assert.equal(r0.status, 0, r0.stderr);
    const snapBefore = snapshot(data);

    for (const forbiddenTarget of ['archive-appels.json', 'donnees-antigravity.json']) {
      const rRefused = spawnSync(process.execPath, [AGGREGATE, '--output', join(data, forbiddenTarget)], {
        env, encoding: 'utf8',
      });
      assert.equal(rRefused.status, 2, forbiddenTarget);
      assert.match(rRefused.stderr, /only donnees\.json/, forbiddenTarget);
      assert.deepEqual(snapshot(data), snapBefore, forbiddenTarget);
    }

    // Main archive corrupted with --output elsewhere: clean failure without writing output
    const archiveFile = join(data, 'archive-appels.json');
    writeFileSync(archiveFile, '{broken-archive');
    const corruptOutput = join(elsewhere, 'corrupt.json');
    const rCorr = spawnSync(process.execPath, [AGGREGATE, '--output', corruptOutput], { env, encoding: 'utf8' });
    assert.notEqual(rCorr.status, 0);
    assert.match(rCorr.stderr, /unreadable archive/);
    assert.equal(existsSync(corruptOutput), false);
    assert.equal(readFileSync(archiveFile, 'utf8'), '{broken-archive');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('aggregate.mjs (#124): Antigravity console cost unknown if null, mixed assumed, and true $0.00', () => {
  const step = (step_index, fields) => JSON.stringify({
    step_index, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE',
    created_at: '2026-12-20T10:00:00Z', ...fields,
  });
  const runCase = (name, lines) => {
    const base = mkdtempSync(join(tmpdir(), `conso-agr-124-${name}-`));
    try {
      const home = join(base, 'home');
      const dataDir = join(base, 'conso');
      const data = join(dataDir, 'data');
      mkdirSync(dataDir);
      writeFileSync(join(dataDir, 'config.local.json'), JSON.stringify({ antigravity: { enabled: true } }));
      const f = join(
        home, '.gemini', 'antigravity', 'brain', 'c1', '.system_generated', 'logs', 'transcript.jsonl',
      );
      mkdirSync(dirname(f), { recursive: true });
      writeCold(f, lines.join('\n') + '\n');
      const r = spawnSync(process.execPath, [AGGREGATE], { env: isolatedEnv(home, dataDir), encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      const agy = JSON.parse(readFileSync(join(data, 'donnees-antigravity.json'), 'utf8'));
      const agyLines = r.stdout.split(/\r?\n/).filter(l => l.includes('Antigravity'));
      return { stdout: r.stdout, agyLines, agy };
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  };

  // 1. Only unpriced model: total.cout === null
  const c1 = runCase('unpriced', [
    step(1, { model: 'never-seen-model', input_tokens: 100, cache_read_tokens: 2000, output_tokens: 50 }),
  ]);
  assert.equal(c1.agy.total.cout, null);
  assert.match(c1.stdout, /Antigravity: unknown cost, compactions excluded -> /);
  assert.equal(c1.agyLines.some(l => l.includes('$0.00')), false, c1.agyLines.join('\n'));

  // 2. total.cout === null with post-2027-01-12 Helium cache write without other counters + assumed without counters
  const c2 = runCase('helium-assumed', [
    step(1, {
      created_at: '2027-02-01T10:00:00Z',
      model: 'gemini-helium-high',
      cache_creation_tokens: 5000,
    }),
    step(2, { model: 'gemini-4-hydrogen-tiered-high' }),
  ]);
  assert.equal(c2.agy.total.cout, null);
  assert.equal(c2.agy.ecrituresSansTarif, 1);
  assert.match(c2.stdout, /Antigravity: unknown cost, compactions excluded -> /);
  assert.match(
    c2.stdout,
    /Antigravity: assumed price \(not on Google's page\) for gemini-4-hydrogen-tiered: unknown cost/,
  );
  assert.match(
    c2.stdout,
    /WARNING: Antigravity: 1 reply\(ies\) with unpriced cache write, cost unknown/,
  );
  assert.equal(c2.agyLines.some(l => l.includes('$0.00')), false, c2.agyLines.join('\n'));

  // 3. Mixed case: Neon (cost > 0) + assumed without counters -> unknown cost; then with counters -> $X.XX of total
  const c3a = runCase('mixed-unknown', [
    step(1, { model: 'gemini-4-neon-high', input_tokens: 100000, cache_read_tokens: 0, output_tokens: 0 }),
    step(2, { model: 'gemini-4-hydrogen-tiered-high' }),
  ]);
  assert.equal(c3a.agy.total.cout.toFixed(2), '0.30');
  assert.match(c3a.stdout, /Antigravity: \$0\.30 at API price, compactions excluded -> /);
  assert.match(
    c3a.stdout,
    /Antigravity: assumed price \(not on Google's page\) for gemini-4-hydrogen-tiered: unknown cost/,
  );
  assert.doesNotMatch(c3a.stdout, /\$0\.00 of total/);

  const c3b = runCase('mixed-known', [
    step(1, { model: 'gemini-4-neon-high', input_tokens: 100000, cache_read_tokens: 0, output_tokens: 0 }),
    step(2, { model: 'gemini-4-hydrogen-tiered-high' }),
    step(3, {
      model: 'gemini-4-hydrogen-tiered-high',
      input_tokens: 100000,
      cache_read_tokens: 0,
      output_tokens: 0,
    }),
  ]);
  assert.equal(c3b.agy.total.cout.toFixed(2), '0.45');
  assert.match(c3b.stdout, /Antigravity: \$0\.45 at API price, compactions excluded -> /);
  assert.match(
    c3b.stdout,
    /Antigravity: assumed price \(not on Google's page\) for gemini-4-hydrogen-tiered: \$0\.15 of total/,
  );

  // 4. True zero: priced model with 0 counters -> total.cout === 0 and $0.00 at API price
  const c4 = runCase('true-zero', [
    step(1, { model: 'gemini-4-neon-high', input_tokens: 0, cache_read_tokens: 0, output_tokens: 0 }),
  ]);
  assert.equal(c4.agy.total.cout, 0);
  assert.match(c4.stdout, /Antigravity: \$0\.00 at API price, compactions excluded -> /);
});
