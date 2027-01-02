// "Read Antigravity" switch, server side: POST /api/update with a choice, rejections, lock and state meta tag.
import '../clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PAGE_SETTINGS_FILE, writePageSettings, capturePageSettings, readPageSettings,
} from '../../../plugin/dashboard/lib/page-settings.mjs';
import { chooseAntigravity } from '../../../plugin/dashboard/lib/settings.mjs';
import { createServer, injectLocalApi } from '../../../plugin/dashboard/lib/server.mjs';

const TURN_ON = { antigravity: { enabled: true } }, TURN_OFF = { antigravity: { enabled: false } };

// Server over a temp directory; `key`: antigravity key from config.local.json, mutable mid-test
async function withServer(fn, { toggle = true, update = async () => ({ ok: true }), write, capture = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'conso-antigravity-srv-'));
  mkdirSync(join(dir, 'export'));
  const world = { key: undefined, unreadable: false, updates: 0, file: join(dir, PAGE_SETTINGS_FILE) };
  const settings = {
    read: () => {
      if (world.unreadable) return { enabled: null, locked: true };
      if (world.key !== undefined) return chooseAntigravity(world.key, undefined);
      let pageChoice;
      try { pageChoice = readPageSettings(dir); }
      catch { return { enabled: false, locked: false }; }
      return chooseAntigravity(undefined, pageChoice);
    },
    write: write ?? (enabled => writePageSettings(dir, enabled)),
  };
  if (capture === true) settings.capture = () => capturePageSettings(dir);
  else if (typeof capture === 'function') settings.capture = capture;
  const server = createServer({
    pageDir: fileURLToPath(new URL('../../../plugin/dashboard/page', import.meta.url)),
    dataDir: dir, port: 0,
    settings: toggle ? settings : undefined,
    runUpdate: async () => { world.updates++; return update(); },
  });
  try {
    const { port } = await server.start(), url = `http://127.0.0.1:${port}`;
    const post = async (body, headers = {}) => {
      const r = await fetch(`${url}/api/update`, {
        method: 'POST', body: JSON.stringify(body),
        headers: { Origin: url, 'Content-Type': 'application/json', ...headers },
      });
      return { status: r.status, body: await r.json() };
    };
    const metaTag = async () => {
      const html = await (await fetch(url)).text();
      return html.match(/<meta name="conso-antigravity" content="(.*?)">/)?.[1];
    };
    const choiceFile = () => (existsSync(world.file) ? readFileSync(world.file, 'utf8') : null);
    await fn({ world, post, metaTag, choiceFile });
  } finally {
    await server.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

test('choice: written before update, echoed in response and on reloaded page', () => withServer(
  async ({ world, post, metaTag }) => {
    assert.equal(await metaTag(), 'off');
    for (const [body, enabled, text] of [[TURN_ON, true, 'on'], [TURN_OFF, false, 'off'], [TURN_ON, true, 'on']]) {
      const r = await post(body);
      assert.deepEqual([r.status, r.body.antigravity], [200, { enabled, locked: false }]);
      assert.equal(await metaTag(), text);
    }
    assert.equal(world.updates, 3);
  },
));

test('ordinary Refresh: empty body, unknown fields accepted as before, no choice written',
  () => withServer(async ({ world, post, choiceFile }) => {
    for (const body of [{}, { other: 1 }]) assert.equal((await post(body)).status, 200);
    assert.deepEqual([choiceFile(), world.updates], [null, 2]);
  }));

test('config.local.json key: 403 rejection with actual state, nothing written, both directions', () => withServer(
  async ({ world, post, metaTag, choiceFile }) => {
    await post(TURN_OFF);
    const before = choiceFile();
    // Tab opened before the key was added
    for (const [key, body, text] of [[true, TURN_OFF, 'on locked'], [false, TURN_ON, 'off locked']]) {
      world.key = { enabled: key };
      const r = await post(body);
      assert.equal(r.status, 403);
      assert.match(r.body.message, /config\.local\.json/);
      assert.deepEqual(r.body.antigravity, { enabled: key, locked: true });
      assert.equal(await metaTag(), text);
    }
    assert.deepEqual([choiceFile(), world.updates], [before, 1]);
    // Key removed manually: switch unlocks without restarting the server
    world.key = undefined;
    assert.equal(await metaTag(), 'off');
    assert.equal((await post(TURN_ON)).status, 200);
  },
));

test('rejections: bad values, foreign origin, bad content-type, unreadable config; nothing written or run',
  () => withServer(async ({ world, post, metaTag, choiceFile }) => {
    for (const antigravity of [true, null, [], {}, { enabled: 'yes' }, { enabled: true, other: 1 }]) {
      const r = await post({ antigravity });
      assert.deepEqual([r.status, r.body.antigravity], [400, { enabled: false, locked: false }]);
    }
    const foreign = await post(TURN_ON, { Origin: 'http://example.test' });
    assert.equal(foreign.status, 403);
    assert.equal('antigravity' in foreign.body, false, 'state not leaked to another origin');
    assert.equal((await post(TURN_ON, { 'Content-Type': 'text/plain' })).status, 415);
    world.unreadable = true;
    const rejected = await post(TURN_ON);
    assert.deepEqual([rejected.status, rejected.body.antigravity], [403, { enabled: null, locked: true }]);
    assert.match(rejected.body.message, /unreadable/);
    assert.equal(await metaTag(), 'unknown locked', 'page still opens and can explain why it cannot toggle');
    assert.deepEqual([choiceFile(), world.updates], [null, 0]);
  }));

test('aggregate failure: restores previous state (absent or on), for both 500 and 409 busy', async () => {
  for (const [expectedStatus, updateResponse] of [
    [500, { ok: false, step: 'aggregate', message: 'failure' }],
    [409, { ok: false, step: 'aggregate', error: 'busy', message: 'lock held' }],
  ]) {
    await withServer(async ({ post, metaTag, choiceFile }) => {
      const r = await post(TURN_ON);
      assert.deepEqual([r.status, r.body.antigravity], [expectedStatus, { enabled: false, locked: false }]);
      assert.equal(await metaTag(), 'off');
      assert.equal(choiceFile(), null, 'file absent initially: removed instead of left on disk');
    }, { update: async () => updateResponse });
  }

  let response = { ok: true };
  await withServer(async ({ post, metaTag, choiceFile }) => {
    assert.equal((await post(TURN_ON)).status, 200);
    response = { ok: false, step: 'aggregate', message: 'failure' };
    const r = await post(TURN_OFF);
    assert.deepEqual([r.status, r.body.antigravity], [500, { enabled: true, locked: false }]);
    assert.equal(await metaTag(), 'on');
    assert.deepEqual(JSON.parse(choiceFile()), TURN_ON);
  }, { update: async () => response });
});

test('export failure: keeps new choice in both directions since aggregate already aligned data', async () => {
  await withServer(async ({ post, metaTag, choiceFile }) => {
    const r = await post(TURN_ON);
    assert.deepEqual([r.status, r.body.antigravity], [500, { enabled: true, locked: false }]);
    assert.equal(await metaTag(), 'on');
    assert.deepEqual(JSON.parse(choiceFile()), TURN_ON);
  }, { update: async () => ({ ok: false, step: 'export', message: 'export failure' }) });

  let response = { ok: true };
  await withServer(async ({ post, metaTag, choiceFile }) => {
    assert.equal((await post(TURN_ON)).status, 200);
    response = { ok: false, step: 'export', message: 'export failure' };
    const r = await post(TURN_OFF);
    assert.deepEqual([r.status, r.body.antigravity], [500, { enabled: false, locked: false }]);
    assert.equal(await metaTag(), 'off');
    assert.deepEqual(JSON.parse(choiceFile()), TURN_OFF);
  }, { update: async () => response });
});

test('runUpdate throws, settings without capture, corrupt file and EACCES on write/capture', async () => {
  await withServer(async ({ post, metaTag, choiceFile }) => {
    const r = await post(TURN_ON);
    assert.deepEqual([r.status, r.body.antigravity], [500, { enabled: false, locked: false }]);
    assert.match(r.body.message, /boom/);
    assert.equal(await metaTag(), 'off');
    assert.equal(choiceFile(), null);
  }, { update: async () => { throw new Error('boom'); } });

  // Custom settings without capture function: falls back to settings.write(state.enabled)
  await withServer(async ({ post, metaTag, choiceFile }) => {
    const r = await post(TURN_ON);
    assert.deepEqual([r.status, r.body.antigravity], [500, { enabled: false, locked: false }]);
    assert.equal(await metaTag(), 'off');
    assert.deepEqual(JSON.parse(choiceFile()), TURN_OFF);
  }, { capture: false, update: async () => ({ ok: false, step: 'aggregate', message: 'failure' }) });

  // Corrupt page-settings.json: aggregate failure cleans up file (back to off); a succeeding TURN_ON repairs it
  let response = { ok: false, step: 'aggregate', message: 'failure' };
  await withServer(async ({ world, post, metaTag, choiceFile }) => {
    writeFileSync(world.file, 'corrupt');
    const r = await post(TURN_ON);
    assert.deepEqual([r.status, r.body.antigravity], [500, { enabled: false, locked: false }]);
    assert.equal(await metaTag(), 'off');
    assert.equal(choiceFile(), null);

    response = { ok: true };
    const ok = await post(TURN_ON);
    assert.deepEqual([ok.status, ok.body.antigravity], [200, { enabled: true, locked: false }]);
    assert.equal(await metaTag(), 'on');
    assert.deepEqual(JSON.parse(choiceFile()), TURN_ON);
  }, { update: async () => response });

  const eaccesError = () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); };
  await withServer(async ({ world, post }) => {
    const r = await post(TURN_ON);
    assert.deepEqual([r.status, world.updates], [500, 0]);
    assert.match(r.body.message, /EACCES/);
    assert.equal((await post({})).status, 200, 'lock released');
  }, { write: eaccesError });
  await withServer(async ({ world, post }) => {
    const r = await post(TURN_ON);
    assert.deepEqual([r.status, world.updates], [500, 0]);
    assert.match(r.body.message, /EACCES/);
    assert.equal((await post({})).status, 200, 'lock released');
  }, { capture: eaccesError });
});

test('two rapid clicks: second gets 409 and actual state, its choice is not written', async () => {
  let finish;
  const pending = new Promise(r => { finish = r; });
  await withServer(async ({ world, post, metaTag }) => {
    const first = post(TURN_ON);
    while (!world.updates) await new Promise(r => { setTimeout(r, 5); });
    const second = await post(TURN_OFF);
    assert.deepEqual([second.status, second.body.antigravity], [409, { enabled: true, locked: false }]);
    finish({ ok: true });
    assert.equal((await first).status, 200);
    assert.equal(await metaTag(), 'on');
  }, { update: () => pending });
});

test('no settings hooks: no meta tag and no choice allowed, Refresh works', () => withServer(
  async ({ post, metaTag, choiceFile }) => {
    assert.equal(await metaTag(), undefined);
    assert.equal((await post(TURN_ON)).status, 400);
    const r = await post({});
    assert.deepEqual([r.status, 'antigravity' in r.body, choiceFile()], [200, false, null]);
  }, { toggle: false },
));

test('meta tag: only emitted with a known state', () => {
  assert.doesNotMatch(injectLocalApi('<head></head>', '1.2.3', null), /conso-antigravity/);
  const html = injectLocalApi('<head></head>', '1.2.3', { enabled: true, locked: true });
  assert.match(html, /<meta name="conso-antigravity" content="on locked">/);
});
