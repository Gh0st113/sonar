// Tests for cli.mjs and root scripts: --help / -h on all commands without writing anything to disk.
import './clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { acquireLock } from '../../plugin/dashboard/lib/files.mjs';

const CLI = fileURLToPath(new URL('../../plugin/dashboard/cli.mjs', import.meta.url));
const ROOT = fileURLToPath(new URL('../../plugin/dashboard', import.meta.url));

test('cli.mjs: --help and -h on all commands (EN and legacy FR) print help and write nothing', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-cli-help-'));
  try {
    const home = join(base, 'home');
    const dataDir = join(base, 'conso');
    const proj = join(home, '.claude', 'projects', 'C--projet');
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, 's1.jsonl'), JSON.stringify({
      type: 'assistant',
      timestamp: '2026-11-15T10:00:00.000Z',
      message: { id: 'msg_help', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 } },
    }) + '\n');

    const env = { ...process.env, HOME: home, USERPROFILE: home, CONSO_TOKENS_DIR: dataDir };
    const cases = [
      ['update', '--help'], ['update', '-h'], ['maj', '--help'], ['maj', '-h'],
      ['aggregate', '--help'], ['agreger', '-h'],
      ['export', '--help'], ['exporter', '-h'],
      ['prices', '--help'], ['tarifs', '-h'],
      ['serve', '--help'], ['servir', '-h'],
      ['page', '--help'], ['page', '-h'],
      ['help'], ['help', '--help'], ['aide', '-h'], ['--help'], ['-h'],
    ];

    for (const args of cases) {
      const r = spawnSync(process.execPath, [CLI, ...args], { env, encoding: 'utf8' });
      assert.equal(r.status, 0, `cli ${args.join(' ')} stderr=${r.stderr}`);
      assert.match(r.stdout, /conso-tokens|Usage/, `missing help for ${args.join(' ')}`);
      assert.equal(existsSync(dataDir), false, `no write allowed for ${args.join(' ')}`);
    }

    // Root scripts invoked directly with --help / -h
    for (const script of ['aggregate.mjs', 'export.mjs', 'update-prices.mjs']) {
      for (const flag of ['--help', '-h']) {
        const r = spawnSync(process.execPath, [join(ROOT, script), flag], { env, encoding: 'utf8' });
        assert.equal(r.status, 0, `${script} ${flag} stderr=${r.stderr}`);
        assert.match(r.stdout, /Usage:/, `${script} ${flag} missing help`);
        assert.equal(existsSync(dataDir), false, `${script} ${flag} must not create anything`);
      }
    }
    assert.deepEqual(readdirSync(base), ['home']);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('cli.mjs: update --unknown fails without running export.mjs', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-cli-err-'));
  try {
    const dataDir = join(base, 'conso');
    const env = { ...process.env, HOME: base, USERPROFILE: base, CONSO_TOKENS_DIR: dataDir };
    const r = spawnSync(process.execPath, [CLI, 'update', '--unknown'], { env, encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /unknown option/);
    assert.equal(existsSync(dataDir), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('cli.mjs: invalid options rejected on export, prices, and page without writing anything', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-cli-opts-'));
  try {
    const dataDir = join(base, 'conso');
    const env = { ...process.env, HOME: base, USERPROFILE: base, CONSO_TOKENS_DIR: dataDir };
    const cases = [
      ['export', '--unknown'], ['prices', '--page'], ['prices', '--unknown'], ['page', '--x'],
      ['update', '--unknown', '--help'], ['page', '--unknown', '--help'],
      ['update', '--full', '--full'], ['aggregate', '--full', '--full'],
    ];
    for (const args of cases) {
      const r = spawnSync(process.execPath, [CLI, ...args], { env, encoding: 'utf8' });
      assert.equal(r.status, 2, `cli ${args.join(' ')}`);
      assert.equal(existsSync(dataDir), false);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('cli.mjs (#99): update --full aggregates and exports; --help documents --full', () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-cli-full-'));
  try {
    const home = join(base, 'home');
    const dataDir = join(base, 'conso');
    const proj = join(home, '.claude', 'projects', 'C--projet');
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, 's1.jsonl'), JSON.stringify({
      type: 'assistant',
      timestamp: '2026-11-15T10:00:00.000Z',
      message: { id: 'msg_full', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 20 } },
    }) + '\n');
    const env = { ...process.env, HOME: home, USERPROFILE: home, CONSO_TOKENS_DIR: dataDir };

    const rHelpUpd = spawnSync(process.execPath, [CLI, 'update', '--help'], { env, encoding: 'utf8' });
    assert.equal(rHelpUpd.status, 0);
    assert.match(rHelpUpd.stdout, /--full/);
    const rHelpAgg = spawnSync(process.execPath, [CLI, 'aggregate', '--help'], { env, encoding: 'utf8' });
    assert.equal(rHelpAgg.status, 0);
    assert.match(rHelpAgg.stdout, /--full/);

    const r = spawnSync(process.execPath, [CLI, 'update', '--full'], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(join(dataDir, 'data', 'donnees.json')), true);
    assert.equal(existsSync(join(dataDir, 'data', 'export', '_tables.json')), true);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// Test home directory: one Claude reply, an alternate "projects" folder, and a relocated quota log
function sonarHome() {
  const base = mkdtempSync(join(tmpdir(), 'conso-cli-auto-'));
  const home = join(base, 'home');
  const writeReply = (dir, id) => {
    mkdirSync(join(dir, 'C--projet'), { recursive: true });
    writeFileSync(join(dir, 'C--projet', `${id}.jsonl`), JSON.stringify({
      type: 'assistant',
      timestamp: '2026-11-15T10:00:00.000Z',
      message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 20 } },
    }) + '\n');
  };
  writeReply(join(home, '.claude', 'projects'), 'msg_a');
  const data = join(home, '.conso-tokens', 'data');
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const name of ['CONSO_TOKENS_DIR', 'CLAUDE_CONFIG_DIR', 'SONAR_DATA_DIR', 'SONAR_AGY_QUOTA_LOG']) {
    delete env[name];
  }
  const tracker = join(data, 'sonar-refresh.json');
  return {
    base, home, data, tracker, writeReply,
    update: (args = [], extra = {}) => spawnSync(process.execPath, [CLI, 'update', '--sonar', ...args], {
      env: { ...env, ...extra }, encoding: 'utf8',
    }),
    readTracker: () => JSON.parse(readFileSync(tracker, 'utf8')),
    patchTracker: patch => {
      writeFileSync(tracker, JSON.stringify({ ...JSON.parse(readFileSync(tracker, 'utf8')), ...patch }));
    },
    readData: () => JSON.parse(readFileSync(join(data, 'donnees.json'), 'utf8')),
  };
}

const MINUTE = 6e4, DAY = 864e5;

test('update --sonar --auto: runs even before the first open, throttled, and rewrites nothing on a no-op', () => {
  const m = sonarHome();
  try {
    // Never opened, no data folder: the background refresh runs and creates everything (no browser involved here).
    let r = m.update(['--auto']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^dashboard -> /m);
    assert.equal(existsSync(join(m.home, '.conso-tokens', 'data', 'dashboard.html')), true);
    const first = m.readTracker();
    assert.equal(first.openedAt, 0, '--auto is not an opening');
    assert.ok(Date.now() - first.lastRunAt < MINUTE);
    const { genereLe } = m.readData();
    const htmlMtime = statSync(join(m.data, 'dashboard.html')).mtimeMs;

    // Too soon: exit code 3, no message and no recalculation
    r = m.update(['--auto']);
    assert.deepEqual([r.status, r.stdout, r.stderr], [3, '', '']);
    assert.equal(m.readData().genereLe, genereLe);

    // After 3 minutes with nothing new: the run happens but rewrites nothing (no export, same date, same file).
    m.patchTracker({ lastRunAt: Date.now() - 3 * MINUTE });
    r = m.update(['--auto']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /\(unchanged: /);
    assert.doesNotMatch(r.stdout, /^dashboard -> /m);
    assert.equal(m.readData().genereLe, genereLe);
    assert.equal(statSync(join(m.data, 'dashboard.html')).mtimeMs, htmlMtime);
    assert.equal(m.readTracker().openedAt, 0);

    // A new reply changes the data: the run recalculates and exports again, still without marking an opening.
    m.writeReply(join(m.home, '.claude', 'projects'), 'msg_b');
    m.patchTracker({ lastRunAt: Date.now() - 3 * MINUTE });
    r = m.update(['--auto']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^dashboard -> /m);
    assert.notEqual(m.readData().genereLe, genereLe);
    assert.equal(m.readTracker().openedAt, 0);

    // Clock moved backwards does not block: a run "in the future" is not recent (nothing new: no export).
    m.patchTracker({ lastRunAt: Date.now() + DAY });
    r = m.update(['--auto']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /unique replies/);

    // Corrupted tracker: the run is not blocked and rebuilds it
    writeFileSync(m.tracker, '{');
    r = m.update(['--auto']);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(m.readTracker().lastRunAt > 0);

    // A manual open records openedAt (older bundled cli.mjs still gate --auto on it) and refreshes the page files.
    m.patchTracker({ lastRunAt: 0 });
    assert.equal(m.update().status, 0);
    const { openedAt } = m.readTracker();
    assert.ok(Math.abs(Date.now() - openedAt) < MINUTE);
    const { genereLe: openedGenereLe } = m.readData();
    assert.equal(readFileSync(join(m.data, 'dashboard-date.js'), 'utf8'),
      `globalThis.consoDateDonnees = "${openedGenereLe}";\n`
      + 'globalThis.consoSourcesDonnees = {"claude":true};\n');
    assert.ok(readFileSync(join(m.data, 'dashboard.html'), 'utf8').includes(openedGenereLe));
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});

test('update --auto without --sonar: unknown option', () => {
  const m = sonarHome();
  try {
    const r = spawnSync(process.execPath, [CLI, 'update', '--auto'], {
      env: { ...process.env, HOME: m.home, USERPROFILE: m.home, CONSO_TOKENS_DIR: join(m.base, 'conso') },
      encoding: 'utf8',
    });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /unknown option "--auto"/);
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});

test('update --sonar --auto: --auto-gap sets the minimum interval, --auto-delay waits before reading', () => {
  const m = sonarHome();
  try {
    // A custom 10-minute gap: a run 3 minutes after the last one is still too soon, 11 minutes is enough.
    assert.equal(m.update(['--auto', '--auto-gap', String(10 * MINUTE)]).status, 0);
    m.patchTracker({ lastRunAt: Date.now() - 3 * MINUTE });
    assert.equal(m.update(['--auto', '--auto-gap', String(10 * MINUTE)]).status, 3);
    m.patchTracker({ lastRunAt: Date.now() - 11 * MINUTE });
    assert.equal(m.update(['--auto', '--auto-gap', String(10 * MINUTE)]).status, 0);
    // Without the option the default 3-minute gap applies again.
    m.patchTracker({ lastRunAt: Date.now() - 2 * MINUTE });
    assert.equal(m.update(['--auto']).status, 3);
    // The delay waits before reading anything: measured on the wall clock.
    m.patchTracker({ lastRunAt: 0 });
    const start = Date.now();
    assert.equal(m.update(['--auto', '--auto-delay', '300']).status, 0);
    assert.ok(Date.now() - start >= 300, 'the run waited before aggregating');
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});

test('update --sonar --auto: --auto-gap and --auto-delay are validated and need --auto', () => {
  const m = sonarHome();
  try {
    const cases = [
      [['--auto', '--auto-gap', 'abc'], /--auto-gap: expected a whole number/],
      [['--auto', '--auto-gap', String(2 * DAY)], /--auto-gap: at most/],
      [['--auto', '--auto-gap', '1000', '--auto-gap', '2000'], /--auto-gap can only be specified once/],
      [['--auto', '--auto-delay', '-5'], /--auto-delay: expected a whole number/],
      [['--auto', '--auto-delay', String(3 * MINUTE)], /--auto-delay: at most/],
      [['--auto-gap', '1000'], /unknown option "--auto-gap"/],
      [['--auto-delay', '1000'], /unknown option "--auto-delay"/],
    ];
    for (const [args, pattern] of cases) {
      const r = m.update(args);
      assert.equal(r.status, 2, `update ${args.join(' ')}`);
      assert.match(r.stderr, pattern);
    }
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});

test('update --sonar: each app keeps the other\'s paths, and --auto picks up both', () => {
  const m = sonarHome();
  try {
    const extraLogs = join(m.base, 'extra', 'projects'), quotas = join(m.base, 'quotas.jsonl');
    const sonarAgy = join(m.base, 'sonar-agy');
    m.writeReply(extraLogs, 'msg_b');
    writeFileSync(quotas, `${JSON.stringify({
      ts: '2026-11-15T10:00:00.000Z', five_hour: { pct: 10, resets_at: '2026-11-15T14:00:00.000Z' },
      seven_day: { pct: 20, resets_at: '2026-11-22T10:00:00.000Z' },
    })}\n`);
    mkdirSync(join(m.home, '.gemini', 'sonar'), { recursive: true });
    mkdirSync(sonarAgy);
    writeFileSync(join(sonarAgy, 'quota-log.jsonl'), `${JSON.stringify({
      ts: new Date().toISOString(), source: 'antigravity', pool: 'gemini',
      seven_day: { pct: 33, resets_at: new Date(Date.now() + 3 * DAY).toISOString() },
    })}\n`);
    const agy = { CONSO_TOKENS_ANTIGRAVITY: '1', SONAR_DATA_DIR: sonarAgy };
    const claudeReadings = output => Number(/(\d+) sonar readings/.exec(output)[1]);
    const quotasTable = join(m.data, 'export', 'quotas_antigravity.json');
    const agyQuotas = () => JSON.parse(readFileSync(quotasTable, 'utf8')).length;

    const claude = m.update(['--logs', extraLogs, '--quota-log', quotas]);
    assert.equal(claude.status, 0, claude.stderr);
    assert.match(claude.stdout, /^2 unique replies/m);
    assert.equal(claudeReadings(claude.stdout), 1);

    // Opened from Antigravity, which does not know Claude's log paths
    const antigravity = m.update([], agy);
    assert.equal(antigravity.status, 0, antigravity.stderr);
    assert.equal(claudeReadings(antigravity.stdout), 1);
    assert.equal(agyQuotas(), 1);
    assert.deepEqual([m.readTracker().claude, m.readTracker().antigravity],
      [{ configDir: null, logs: [extraLogs], quotaLog: quotas }, { dataDir: sonarAgy }]);

    m.patchTracker({ lastRunAt: 0 });
    const auto = m.update(['--auto']);
    assert.equal(claudeReadings(auto.stdout), 1);
    assert.equal(agyQuotas(), 1);

    // Directory deleted since: skipped without blocking update
    rmSync(join(m.base, 'extra'), { recursive: true });
    m.patchTracker({ lastRunAt: 0 });
    assert.equal(m.update(['--auto']).status, 0);

    // Claude reopened without custom paths: old Claude paths cleared, Antigravity path kept
    assert.equal(m.update().status, 0);
    assert.deepEqual([m.readTracker().claude, m.readTracker().antigravity],
      [{ configDir: null, logs: [], quotaLog: null }, { dataDir: sonarAgy }]);
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});

test('update --sonar --auto: a passed --quota-log is used and keeps the tracker current', () => {
  const m = sonarHome();
  try {
    const oldQuotas = join(m.base, 'old-quotas.jsonl'), quotas = join(m.base, 'quotas.jsonl');
    const defaultQuotas = join(m.home, '.claude', 'sonar', 'quota-log.jsonl');
    writeFileSync(quotas, `${JSON.stringify({
      ts: '2026-11-15T10:00:00.000Z', seven_day: { pct: 20, resets_at: '2026-11-22T10:00:00Z' },
    })}\n`);
    // Opened once with an old path, then the setting changed: the background refresh must follow the new one.
    assert.equal(m.update(['--quota-log', oldQuotas]).status, 0);
    assert.equal(m.readTracker().claude.quotaLog, oldQuotas);
    m.patchTracker({ lastRunAt: 0 });
    const auto = m.update(['--auto', '--quota-log', quotas]);
    assert.equal(auto.status, 0, auto.stderr);
    assert.match(auto.stdout, /1 sonar readings/);
    assert.equal(m.readTracker().claude.quotaLog, quotas);
    // A later run without the option (the other app, an older plugin) replays the new path, not the stale one.
    m.patchTracker({ lastRunAt: 0 });
    assert.match(m.update(['--auto']).stdout, /1 sonar readings/);

    // Clearing the custom setting forwards the resolved default explicitly, replacing the tracker override.
    mkdirSync(join(m.home, '.claude', 'sonar'), { recursive: true });
    writeFileSync(defaultQuotas, `${JSON.stringify({
      ts: '2026-11-15T10:00:00.000Z', seven_day: { pct: 30, resets_at: '2026-11-22T10:00:00Z' },
    })}\n${JSON.stringify({
      ts: '2026-11-16T10:00:00.000Z', seven_day: { pct: 40, resets_at: '2026-11-22T10:00:00Z' },
    })}\n`);
    m.patchTracker({ lastRunAt: 0 });
    const cleared = m.update(['--auto', '--quota-log', defaultQuotas]);
    assert.equal(cleared.status, 0, cleared.stderr);
    assert.match(cleared.stdout, /2 sonar readings/);
    assert.equal(m.readTracker().claude.quotaLog, defaultQuotas);
    m.patchTracker({ lastRunAt: 0 });
    assert.match(m.update(['--auto']).stdout, /2 sonar readings/);
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});

test('update --sonar --auto: --quota-log records the default Claude profile when configDir is absent', () => {
  const m = sonarHome();
  try {
    const quotas = join(m.base, 'quotas.jsonl');
    writeFileSync(quotas, `${JSON.stringify({
      ts: '2026-11-15T10:00:00.000Z', seven_day: { pct: 20, resets_at: '2026-11-22T10:00:00Z' },
    })}\n`);
    assert.equal(m.update().status, 0);
    const { configDir: _, ...claude } = m.readTracker().claude;
    m.patchTracker({ claude, lastRunAt: 0 });

    const auto = m.update(['--auto', '--quota-log', quotas]);
    assert.equal(auto.status, 0, auto.stderr);
    assert.match(auto.stdout, /1 sonar readings/);
    assert.equal(m.readTracker().claude.configDir, null);
    assert.equal(m.readTracker().claude.quotaLog, quotas);
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});

test('update --sonar --auto: --quota-log cannot cross Claude profiles', () => {
  const m = sonarHome();
  try {
    const alt = join(m.base, 'claude-alt');
    const quotas = join(m.base, 'quotas.jsonl'), altQuotas = join(m.base, 'alt-quotas.jsonl');
    m.writeReply(join(alt, 'projects'), 'msg_alt');
    writeFileSync(quotas, `${JSON.stringify({
      ts: '2026-11-15T10:00:00.000Z', seven_day: { pct: 20, resets_at: '2026-11-22T10:00:00Z' },
    })}\n`);
    writeFileSync(altQuotas, `${JSON.stringify({
      ts: '2026-11-15T10:00:00.000Z', seven_day: { pct: 30, resets_at: '2026-11-22T10:00:00Z' },
    })}\n`);
    assert.equal(m.update(['--claude-dir', alt, '--quota-log', altQuotas]).status, 0);
    m.patchTracker({ lastRunAt: 0 });

    const blocked = m.update(['--auto', '--quota-log', quotas]);
    assert.deepEqual([blocked.status, blocked.stdout, blocked.stderr], [0, '', '']);
    assert.equal(m.readTracker().claude.configDir, alt);
    assert.equal(m.readTracker().claude.quotaLog, altQuotas);
    assert.equal(m.readTracker().lastRunAt, 0);
    assert.equal(m.readData().reponsesUniques, 1);

    // The bare auto form used by Antigravity still reuses the saved profile and its quota log. A new reply makes
    // the run change something, so it goes all the way to the export.
    m.writeReply(join(alt, 'projects'), 'msg_alt2');
    const autoAgy = m.update(['--auto']);
    assert.equal(autoAgy.status, 0, autoAgy.stderr);
    assert.match(autoAgy.stdout, /^dashboard -> /m);
    assert.equal(m.readTracker().claude.configDir, alt);
    assert.equal(m.readTracker().claude.quotaLog, altQuotas);
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});

test('update --sonar: --claude-dir and claude.configDir isolate ~/.claude across all modes', () => {
  const m = sonarHome();
  try {
    const alt = join(m.base, 'claude-alt');
    m.writeReply(join(alt, 'projects'), 'msg_alt');
    const agy = { CONSO_TOKENS_ANTIGRAVITY: '1' };

    // (a) Claude click with --claude-dir: ~/.claude/projects (msg_a) ignored on click, --auto, and Antigravity click
    const claudeClick = m.update(['--claude-dir', alt]);
    assert.equal(claudeClick.status, 0, claudeClick.stderr);
    assert.equal(m.readData().reponsesUniques, 1);
    assert.equal(m.readTracker().claude.configDir, alt);

    // A 2nd Claude session (profile B) running --auto --claude-dir B exits 0 without touching A's archive
    const otherProfile = join(m.base, 'claude-b');
    m.writeReply(join(otherProfile, 'projects'), 'msg_b');
    m.patchTracker({ lastRunAt: 0 });
    const autoOther = m.update(['--auto', '--claude-dir', otherProfile]);
    assert.deepEqual([autoOther.status, autoOther.stdout, autoOther.stderr], [0, '', '']);
    assert.equal(m.readTracker().lastRunAt, 0);
    assert.equal(m.readData().reponsesUniques, 1, '--auto from another profile must not pollute archive');

    // --auto without --claude-dir (real Antigravity form, no CONSO_TOKENS_ANTIGRAVITY): computes A, not ~/.claude.
    // Nothing changed since the click: the run happens but rewrites nothing (no "dashboard ->" line).
    const autoAgy = m.update(['--auto']);
    assert.equal(autoAgy.status, 0, autoAgy.stderr);
    assert.match(autoAgy.stdout, /unique replies/);
    assert.doesNotMatch(autoAgy.stdout, /^dashboard -> /m);
    assert.equal(m.readData().reponsesUniques, 1, 'Antigravity --auto must not read ~/.claude/projects');

    const agyClick = m.update([], agy);
    assert.equal(agyClick.status, 0, agyClick.stderr);
    assert.equal(m.readData().reponsesUniques, 1, 'Antigravity click must not read ~/.claude/projects');

    // (c) Back to default Claude profile: configDir resets to null and ~/.claude/projects is read again
    const defaultClick = m.update();
    assert.equal(defaultClick.status, 0, defaultClick.stderr);
    assert.equal(m.readTracker().claude.configDir, null);
    assert.equal(m.readData().reponsesUniques, 2);

    // On default profile (configDir: null), an isolated --auto --claude-dir exits 0 without hijacking configDir
    m.patchTracker({ lastRunAt: 0 });
    const autoIsolated = m.update(['--auto', '--claude-dir', otherProfile]);
    assert.deepEqual([autoIsolated.status, autoIsolated.stdout, autoIsolated.stderr], [0, '', '']);
    assert.equal(m.readTracker().claude.configDir, null);
    assert.equal(m.readTracker().lastRunAt, 0);
    assert.equal(m.readData().reponsesUniques, 2);

    // (b) Initial open from Antigravity alone: configDir absent, --auto without --claude-dir leaves it absent,
    // then Claude --auto with --claude-dir records it once
    rmSync(join(m.home, '.conso-tokens'), { recursive: true, force: true });
    const alt2 = join(m.base, 'claude-alt2');
    m.writeReply(join(alt2, 'projects'), 'msg_alt2');
    const agyLogs = join(m.home, '.gemini', 'antigravity', 'brain', 'c1', '.system_generated', 'logs');
    mkdirSync(agyLogs, { recursive: true });
    assert.equal(m.update([], agy).status, 0);
    assert.equal(Object.hasOwn(m.readTracker().claude, 'configDir'), false);
    m.patchTracker({ lastRunAt: 0 });
    assert.equal(m.update(['--auto']).status, 0);
    assert.equal(Object.hasOwn(m.readTracker().claude, 'configDir'), false);
    m.patchTracker({ lastRunAt: 0 });
    const autoClaude = m.update(['--auto', '--claude-dir', alt2]);
    assert.equal(autoClaude.status, 0, autoClaude.stderr);
    assert.equal(m.readTracker().claude.configDir, alt2);
    assert.equal(m.readData().reponsesUniques, 2);

    // (e) Legacy sonar-refresh.json without configDir key: read cleanly and left without key on plain --auto
    const { configDir: _, ...legacyClaude } = m.readTracker().claude;
    m.patchTracker({ claude: legacyClaude, lastRunAt: 0 });
    assert.equal(m.update(['--auto']).status, 0);
    assert.equal(Object.hasOwn(m.readTracker().claude, 'configDir'), false);

    // (d) --claude-dir without value, dash value, duplicated, or without --sonar: exit code 2 without writing
    const errDir = join(m.base, 'conso-err');
    const errCases = [
      ['--sonar', '--claude-dir'],
      ['--sonar', '--claude-dir', '--auto'],
      ['--sonar', '--claude-dir', alt, '--claude-dir', alt2],
      ['--claude-dir', alt],
    ];
    for (const args of errCases) {
      const r = spawnSync(process.execPath, [CLI, 'update', ...args], {
        env: { ...process.env, HOME: m.home, USERPROFILE: m.home, CONSO_TOKENS_DIR: errDir },
        encoding: 'utf8',
      });
      assert.equal(r.status, 2, `update ${args.join(' ')}`);
      assert.equal(existsSync(errDir), false);
    }
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});

test('update: lock busy -> --auto exits silently; manual and click updates wait for the lock', async () => {
  const m = sonarHome();
  try {
    assert.equal(m.update().status, 0);
    m.patchTracker({ lastRunAt: 0 });
    let release = acquireLock(m.data);
    const auto = m.update(['--auto']);
    assert.deepEqual([auto.status, auto.stdout, auto.stderr], [3, '', '']);
    assert.equal(m.readTracker().lastRunAt, 0, 'must retry later: computation did not happen');
    // Nothing to do (another Claude profile): exit 0, so the lock is not even requested (else it would exit 3).
    const { claude } = m.readTracker();
    m.patchTracker({ claude: { ...claude, configDir: join(m.base, 'other-profile') } });
    assert.equal(m.update(['--auto', '--claude-dir', join(m.base, 'this-profile')]).status, 0);
    m.patchTracker({ claude });

    // Without --sonar, a clone would store data in its own folder: pass the test directory explicitly.
    // CONSO_TOKENS_ATTENTE_MS=0 in the parent env must not cut off lock waiting.
    const reacquireLock = async dir => {
      const deadline = Date.now() + 2000;
      for (;;) {
        try {
          return acquireLock(dir);
        } catch (e) {
          if (e.code !== 'LOCK_BUSY' || Date.now() >= deadline) throw e;
          await delay(50);
        }
      }
    };
    for (const [options, dir] of [[['--sonar'], ''], [[], join(m.home, '.conso-tokens')]]) {
      const child = spawn(process.execPath, [CLI, 'update', ...options], {
        env: {
          ...process.env, HOME: m.home, USERPROFILE: m.home, CONSO_TOKENS_DIR: dir,
          CONSO_TOKENS_ATTENTE_MS: '0',
        },
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', chunk => { stderr += chunk; });
      const closed = once(child, 'close');
      // Two Node processes start sequentially before requesting the lock
      await delay(1500);
      assert.equal(child.exitCode, null, `update ${options}: waits for lock\n${stderr}`);
      release();
      assert.deepEqual(await closed, [0, null], `update ${options}\n${stderr}`);
      release = await reacquireLock(m.data);
    }
    release();
  } finally {
    rmSync(m.base, { recursive: true, force: true });
  }
});
