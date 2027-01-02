// Tests for Antigravity folders and sub-agents: fabricated databases, indexes and paths, never real ones.
import '../../clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  attachConversations, folderFromUri, foldersFromUris, NO_FOLDER, refreshConversations,
} from '../../../../plugin/dashboard/lib/sources/antigravity-folders.mjs';

const CANARY = 'PRIVATE-CANARY-TEXT';
const CREATE_SQL = 'CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, preview TEXT, '
  + 'workspace_uris TEXT, parent_conversation_id TEXT)';
const INSERT_SQL = `INSERT INTO conversation_summaries VALUES (?, '${CANARY}', '${CANARY}', ?, ?)`;
const uris = (...list) => JSON.stringify(list);

test('folderFromUri: same result on Windows and Linux, single spelling per folder', () => {
  const cases = [
    ['file:///c%3A/Code/my%20project', 'C:\\Code\\my project'],
    ['file:///C:/Code/my%20project/', 'C:\\Code\\my project'],
    ['file:///c%3a/Code/%C3%A9t%C3%A9', 'C:\\Code\\été'], ['file:///d%3A/', 'D:\\'], ['file:///d:', 'D:'],
    ['file://server/share/project', '\\\\server\\share\\project'],
    ['file:///home/me/project/', '/home/me/project'], ['file:///', '/'],
    ['file://localhost/home/me/project', '/home/me/project'], ['file://localhost/c%3A/Code', 'C:\\Code'],
  ];
  for (const [uri, expected] of cases) assert.equal(folderFromUri(uri), expected, uri);
  // %2F: hidden path separator inside a name, rejected by fileURLToPath
  for (const uri of [null, 5, '', 'project', 'https://example.test/a', 'file:///home/a%2Fb', 'file:///c%3A/a%5Cb']) {
    assert.equal(folderFromUri(uri), null, String(uri));
  }
});

test('foldersFromUris: 0, 1 or 2 folders, duplicates removed, unexpected shape counted', () => {
  const [a, b] = ['file:///home/me/a', 'file:///home/me/b'];
  const cases = [
    [null, [], 0], ['', [], 0], ['[]', [], 0], [uris(a), ['/home/me/a'], 0],
    [uris(a, b), ['/home/me/a', '/home/me/b'], 0],
    [uris(a, `${a}/`), ['/home/me/a'], 0], [uris('vscode-remote://x/y', b), ['/home/me/b'], 1],
    [`["${CANARY}`, [], 1], ['{}', [], 1], [7, [], 1],
  ];
  for (const [raw, folders, unreadable] of cases) {
    assert.deepEqual(foldersFromUris(raw), { folders, unreadable }, String(raw));
  }
});

// { path: size, mtime and content }: "nothing created or modified" verified byte for byte
function snapshot(dir) {
  return Object.fromEntries(readdirSync(dir, { recursive: true }).sort().map(name => {
    const f = join(dir, name), info = statSync(f);
    return [name, info.isFile() ? `${info.mtimeMs} ${readFileSync(f, 'base64')}` : 'dir'];
  }));
}

// Disposable home. read(conversations): one refresh that must not alter .gemini or leak the canary
async function withHome(t, fn) {
  const home = mkdtempSync(join(tmpdir(), 'conso-folders-'));
  const gemini = join(home, '.gemini');
  const dbPath = (app = 'antigravity') => join(gemini, app, 'conversation_summaries.db');
  const errors = [];
  // Node 22 prints an experimental warning for node:sqlite on console.error once per process: not our message
  t.mock.method(console, 'error', message => {
    if (!/ExperimentalWarning/.test(message)) errors.push(message);
  });
  mkdirSync(gemini);
  try {
    await fn({
      home, dbPath, errors,
      createDb(rows, app) {
        mkdirSync(dirname(dbPath(app)), { recursive: true });
        rmSync(dbPath(app), { force: true });
        const db = new DatabaseSync(dbPath(app));
        db.exec('PRAGMA journal_mode = WAL');
        db.exec(CREATE_SQL);
        for (const [id, folders, parent = ''] of rows) db.prepare(INSERT_SQL).run(id, folders, parent);
        db.close();
      },
      writeIndex(...lines) {
        mkdirSync(join(gemini, 'sonar'), { recursive: true });
        writeFileSync(join(gemini, 'sonar', 'sessions-index.jsonl'), lines.map(l => `${l}\n`).join(''));
      },
      async read(conversations = new Map()) {
        const before = snapshot(gemini);
        const summary = await refreshConversations(conversations, home);
        assert.deepEqual(snapshot(gemini), before);
        assert.ok(!JSON.stringify([...conversations]).includes(CANARY));
        assert.ok(!errors.join('').includes(CANARY));
        return { ...summary, conversations };
      },
    });
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
}

const indexLine = (conversationId, cwd) => JSON.stringify({ ts: '2026-12-20T10:00:00Z', conversationId, cwd });

test('closed database: folders and parent read, second pass unchanged, no file created', async t => {
  await withHome(t, async ({ createDb, read, errors }) => {
    createDb([
      ['c1', uris('file:///c%3A/a', 'file:///c%3A/b')], ['c2', '', 'c1'], ['c3', uris('file:///home/x'), 'c3'],
    ]);
    const { conversations, modified, databases } = await read();
    assert.deepEqual([...conversations], [
      ['c1', { dossiers: ['C:\\a', 'C:\\b'], parent: null }], ['c2', { dossiers: [], parent: 'c1' }],
      ['c3', { dossiers: ['/home/x'], parent: null }],
    ]);
    assert.deepEqual([modified, databases], [true, 1]);
    assert.equal((await read(conversations)).modified, false);
    assert.deepEqual(errors, []);
  });
});

// Another process holding the database open, its last row still in -wal, until it exits
async function openElsewhere(dbFile) {
  const code = `
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(process.argv[1]);
    db.prepare(process.argv[2]).run('recent', '["file:///home/recent"]', '');
    console.log('ready');
    process.stdin.once('data', () => { db.close(); process.exit(0); });`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code, dbFile, INSERT_SQL], {
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const [out] = await once(child.stdout, 'data');
  assert.match(String(out), /ready/);
  const wait = async action => {
    const done = once(child, 'exit');
    action();
    await done;
  };
  return { close: () => wait(() => child.stdin.write('end')), kill: () => wait(() => child.kill('SIGKILL')) };
}

test('database open in another process, then hard kill: recent conversation seen, nothing written', async t => {
  await withHome(t, async ({ createDb, dbPath, read, errors }) => {
    createDb([['old', uris('file:///home/old')]]);
    const elsewhere = await openElsewhere(dbPath());
    try {
      const { conversations } = await read();
      assert.deepEqual(conversations.get('recent')?.dossiers, ['/home/recent']);
      assert.equal(conversations.size, 2);
    } finally {
      await elsewhere.kill();
    }
    assert.deepEqual(readdirSync(dirname(dbPath())).length, 3, '-wal and -shm remain after a hard kill');
    assert.deepEqual((await read()).conversations.get('recent')?.dossiers, ['/home/recent']);
    assert.deepEqual(errors, []);
  });
});

test('only one of -wal and -shm present: database not opened, reported, known folders kept', async t => {
  await withHome(t, async ({ createDb, dbPath, read, errors }) => {
    for (const missing of ['-shm', '-wal']) {
      createDb([['old', uris('file:///home/old')]]);
      await (await openElsewhere(dbPath())).kill();
      unlinkSync(dbPath() + missing);
      const known = new Map([['old', { dossiers: ['/home/known'], parent: null }]]);
      const { modified, databases } = await read(known);
      assert.deepEqual([modified, databases], [false, 0]);
      assert.match(errors.pop(), /not read.*only one of the -wal and -shm/);
      assert.deepEqual(errors, []);
      for (const suffix of ['-shm', '-wal']) rmSync(dbPath() + suffix, { force: true });
    }
  });
});

test('missing, unreadable or unknown-schema database: reported without aborting, falls back to sonar index',
  async t => {
  await withHome(t, async ({ dbPath, writeIndex, read, errors }) => {
    writeIndex(indexLine('c1', 'c:\\Code\\a\\'));
    const expected = [['c1', { dossiers: ['C:\\Code\\a'], parent: null }]];
    const missing = await read();
    assert.equal(missing.databases, 0);
    assert.deepEqual([...missing.conversations], expected);
    assert.deepEqual(errors, []);

    mkdirSync(dirname(dbPath()));
    writeFileSync(dbPath(), `${CANARY} `.repeat(500));
    assert.deepEqual([...(await read()).conversations], expected);
    assert.match(errors.pop(), /Antigravity conversations database not read/);

    rmSync(dbPath());
    const db = new DatabaseSync(dbPath());
    db.exec('CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT)');
    db.close();
    assert.deepEqual([...(await read()).conversations], expected);
    assert.match(errors.pop(), /not read.*no such column/);
    assert.deepEqual(errors, []);
  });
});

test('precedence: database, then already-known folder, then index; nothing known is lost', async t => {
  await withHome(t, async ({ createDb, writeIndex, read }) => {
    createDb([
      ['db', uris('file:///home/db')], ['index', ''], ['known', ''], ['two', ''],
    ]);
    const indexOf = name => indexLine(name, '/home/index');
    writeIndex(
      indexOf('db'), indexLine('index', '/home/old'), indexOf('index'), indexOf('known'), indexOf('not in db'),
      indexLine('two', '/home/b'),
    );
    const knownEntry = (...dossiers) => ({ dossiers, parent: 'p' });
    const { conversations } = await read(new Map([
      ['db', knownEntry('/home/known')], ['index', knownEntry()], ['known', knownEntry('/home/known')],
      ['two', knownEntry('/home/a', '/home/b')], ['gone', knownEntry('/home/gone')],
      ['not in db', knownEntry('/home/known')],
    ]));
    assert.deepEqual([...conversations], [
      ['db', knownEntry('/home/db')], ['index', knownEntry('/home/index')], ['known', knownEntry('/home/known')],
      ['two', knownEntry('/home/a', '/home/b')], ['gone', knownEntry('/home/gone')],
      ['not in db', knownEntry('/home/known')],
    ]);
  });
});

test('multiple apps: desktop database wins, CLI fills gaps, broken database is skipped', async t => {
  await withHome(t, async ({ createDb, dbPath, read, errors }) => {
    createDb([['c1', uris('file:///home/desktop')], ['c2', '']]);
    const cliRows = [['c1', uris('file:///home/cli')], ['c2', uris('file:///home/cli')], ['c3', '', 'c2']];
    createDb(cliRows, 'antigravity-cli');
    const { conversations, databases } = await read();
    assert.equal(databases, 2);
    assert.deepEqual([...conversations.values()], [
      { dossiers: ['/home/desktop'], parent: null }, { dossiers: ['/home/cli'], parent: null },
      { dossiers: [], parent: 'c2' },
    ]);
    writeFileSync(dbPath(), 'not a database'.repeat(100));
    const next = await read();
    assert.equal(next.databases, 1);
    assert.equal(next.conversations.size, 3);
    assert.equal(errors.length, 1);
  });
});

test('sonar index: unreadable lines counted without printing, unreadable folder URI too', async t => {
  await withHome(t, async ({ createDb, writeIndex, read, errors }) => {
    createDb([['c1', uris(`https://${CANARY}`)]]);
    writeIndex(`{"cwd":"${CANARY}`, '', 'null', indexLine('c2', `relative/${CANARY}`), indexLine('c3', '/home/c'));
    const { conversations } = await read();
    assert.deepEqual([...conversations.keys()], ['c1', 'c3']);
    assert.equal(errors.length, 2);
    assert.match(errors[0], /1 unreadable folder URI\(s\)/);
    assert.match(errors[1], /3 unreadable line\(s\)/);
  });
});

test('attachConversations: session, sub-agent, agent and folder; no folder -> explicit label, never null', () => {
  const conversations = new Map([
    ['parent', { dossiers: ['C:\\Users\\me\\Code\\a.b', 'D:\\other'], parent: null }],
    ['child', { dossiers: ['/home/me/x'], parent: 'parent' }], ['grandchild', { dossiers: [], parent: 'child' }],
    ['b1', { dossiers: [], parent: 'b2' }], ['b2', { dossiers: [], parent: 'b1' }],
  ]);
  const responses = ['parent', 'child', 'grandchild', 'unknown', 'b1']
    .map(conversation => ({ conversation, sortie: 5 }));
  const before = structuredClone(responses);
  const views = attachConversations(responses, conversations, key => `<${key}>`);
  assert.deepEqual(views.map(r => [r.session, r.sousAgent, r.agent, r.cleProjet]), [
    ['parent', false, null, 'C--Users-me-Code-a-b'], ['parent', true, 'child', '-home-me-x'],
    ['parent', true, 'grandchild', NO_FOLDER], ['unknown', false, null, NO_FOLDER],
    // Parent cycle: terminates cleanly
    ['b2', true, 'b1', NO_FOLDER],
  ]);
  assert.ok(views.every(r => r.projet === `<${r.cleProjet}>` && r.sortie === 5));
  assert.deepEqual(responses, before, 'archive responses not mutated');
});
