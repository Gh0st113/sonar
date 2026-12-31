// Tests for the local HTTP server (lib/server.mjs), CSS variables (page/theme.css) and page/data.js.
// Ephemeral port (0) on 127.0.0.1 and temp directories: no effect on real data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import childProcess, { spawn } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import {
  createServer, injectLocalApi, extractChecks, parseServerOptions, readVersion, isValidExportName, validateHost,
  validateOrigin,
  errorMessage, runDefaultUpdate, prepareDemo,
} from '../../../plugin/dashboard/lib/server.mjs';
import { LOCK_NAME } from '../../../plugin/dashboard/lib/files.mjs';
import {
  DEFAULT_TABLES, FIXED_PERIODS, DEFAULT_PERIOD, isValidPeriod, isValidIsoDay, parseDateRange,
  dataTimeZone, parisDayOfMoment, firstDataDay, lastDataDay, dataYears, periodBounds,
  loadBatch,
  inPeriod, weeksInPeriod, monthsInPeriod, momentsInPeriod, runUpdate,
} from '../../../plugin/dashboard/page/data.js';

const PAGE_PATH = fileURLToPath(new URL('../../../plugin/dashboard/page', import.meta.url));
const EXPECTED_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; "
  + "img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; "
  + "form-action 'none'; frame-ancestors 'none'";

function request({ port, method = 'GET', path = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        text: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function createExportDir(tables = { semaines: [{ debut: '2026-10-18', cout: 42 }] }) {
  const base = mkdtempSync(join(tmpdir(), 'conso-server-'));
  const exp = join(base, 'export');
  mkdirSync(exp, { recursive: true });
  for (const [name, rows] of Object.entries(tables)) {
    writeFileSync(join(exp, `${name}.json`), JSON.stringify(rows));
  }
  writeFileSync(join(exp, '_tables.json'), JSON.stringify(Object.keys(tables).sort()));
  writeFileSync(join(base, 'donnees.json'), '{"secret":"never-serve"}');
  return base;
}

test('theme.css: defines every CSS variable var(--...) referenced in theme.css and page/*.js', async () => {
  const { readdirSync: readDir } = await import('node:fs');
  const css = readFileSync(new URL('../../../plugin/dashboard/page/theme.css', import.meta.url), 'utf8');
  const scripts = readDir(PAGE_PATH)
    .filter(f => f.endsWith('.js'))
    .map(f => readFileSync(join(PAGE_PATH, f), 'utf8'))
    .join('\n');
  const vars = [
    ...[...css.matchAll(/var\((--[a-zA-Z0-9-]+)\)/g)].map(m => m[1]),
    ...[...scripts.matchAll(/var\((--[a-zA-Z0-9-]+)\)/g)].map(m => m[1]),
  ];
  const unique = [...new Set(vars)].sort();
  assert.ok(unique.length >= 30, `${unique.length} variables found`);
  const missing = unique.filter(v => !css.includes(`${v}:`));
  assert.deepEqual(missing, []);
});

test('errorMessage: picks exception message rather than stack trace or Node version', () => {
  // Real aggregate.mjs output on an unreadable archive (08/12), path shortened
  const crash = [
    'file:///C:/conso-tokens/lib/reading.mjs:61',
    '    if (e.code !== \'ENOENT\') throw new Error(`unreadable archive...`);',
    '                                   ^',
    '',
    'Error: unreadable archive, nothing written: C:\\data\\archive-appels.json (Unexpected token)',
    '    at readArchive (file:///C:/conso-tokens/lib/reading.mjs:61:36)',
    '    at file:///C:/conso-tokens/aggregate.mjs:40:3',
    '',
    'Node.js v26.12.1',
  ].join('\r\n');
  assert.equal(errorMessage(crash),
    'unreadable archive, nothing written: C:\\data\\archive-appels.json (Unexpected token)');
  assert.equal(errorMessage('TypeError: x is not a function\n    at f (a.mjs:1:1)'), 'x is not a function');
  // Internal Node error with code and property block (real output of missing import, 08/12)
  const missingModule = [
    'node:internal/modules/esm/resolve:241',
    '    throw new ERR_MODULE_NOT_FOUND(',
    '          ^',
    '',
    'Error [ERR_MODULE_NOT_FOUND]: Cannot find module \'C:\\x\\missing.mjs\' imported from C:\\x\\aggregate.mjs',
    '    at finalizeResolution (node:internal/modules/esm/resolve:241:11)',
    '  code: \'ERR_MODULE_NOT_FOUND\',',
    '  url: \'file:///C:/x/missing.mjs\'',
    '}',
    '',
    'Node.js v26.12.1',
  ].join('\n');
  assert.equal(errorMessage(missingModule),
    'Cannot find module \'C:\\x\\missing.mjs\' imported from C:\\x\\aggregate.mjs');
  // Clean script exit (console.error message): last useful line, unchanged
  assert.equal(errorMessage('--logs: folder not found\n'), '--logs: folder not found');
  assert.equal(errorMessage('    at f (a.mjs:1:1)\nNode.js v26.12.1'), '');
  assert.equal(errorMessage(''), '');
});

test('pure helpers: host, origin, export name, checks, options and HTML injection', () => {
  assert.equal(validateHost('127.0.0.1:8421', 8421), true);
  assert.equal(validateHost('localhost:8421', 8421), true);
  assert.equal(validateHost('LOCALHOST:8421', 8421), true);
  assert.equal(validateHost('localhost.evil.com:8421', 8421), false);
  assert.equal(validateHost('evil.localhost:8421', 8421), false);
  assert.equal(validateHost('evil.example:8421', 8421), false);
  assert.equal(validateHost('127.0.0.1:9999', 8421), false);
  assert.equal(validateHost('localhost:9999', 8421), false);
  assert.equal(validateHost('localhost', 8421), false);
  assert.equal(validateHost(undefined, 8421), false);

  assert.equal(validateOrigin('http://127.0.0.1:8421', 8421), true);
  assert.equal(validateOrigin('http://localhost:8421', 8421), true);
  assert.equal(validateOrigin('http://LOCALHOST:8421', 8421), true);
  assert.equal(validateOrigin('https://localhost:8421', 8421), false);
  assert.equal(validateOrigin('http://localhost.evil.com:8421', 8421), false);
  assert.equal(validateOrigin('http://localhost:9999', 8421), false);
  assert.equal(validateOrigin('null', 8421), false);
  assert.equal(validateOrigin(undefined, 8421), false);

  assert.equal(isValidExportName('_tables.json'), true);
  assert.equal(isValidExportName('plafondsHebdo.json'), true);
  assert.equal(isValidExportName('../donnees.json'), false);
  assert.equal(isValidExportName('%2e%2e/donnees.json'), false);
  assert.equal(isValidExportName('sub/table.json'), false);
  assert.equal(isValidExportName('table.txt'), false);

  assert.deepEqual(extractChecks('weeks: 2\nCHECKS: OK\n'), { summary: 'OK', details: [] });
  assert.deepEqual(extractChecks(
    'CHECKS: 0 anomaly(ies), 1 to verify\n  TO VERIFY: sonar silent?\nREPO: 1 file\n',
  ), { summary: '0 anomaly(ies), 1 to verify', details: ['TO VERIFY: sonar silent?'] });
  assert.deepEqual(extractChecks('no check line'), { summary: null, details: [] });

  assert.deepEqual(
    parseServerOptions([]),
    { port: 8421, noOpen: false, help: false, updateTimeoutS: null, demo: false },
  );
  assert.deepEqual(
    parseServerOptions(['--port', '0', '--no-open']),
    { port: 0, noOpen: true, help: false, updateTimeoutS: null, demo: false },
  );
  assert.deepEqual(
    parseServerOptions(['--sans-ouvrir']),
    { port: 8421, noOpen: true, help: false, updateTimeoutS: null, demo: false },
  );
  assert.deepEqual(
    parseServerOptions(['--demo']),
    { port: 8421, noOpen: false, help: false, updateTimeoutS: null, demo: true },
  );
  assert.throws(() => parseServerOptions(['--demo', '--demo']), /--demo can only be specified once/);
  assert.throws(() => parseServerOptions(['--no-open', '--sans-ouvrir']), /two names/);
  assert.throws(() => parseServerOptions(['--port', '70000']), /0 and 65535/);
  assert.throws(() => parseServerOptions(['--port', 'abc']), /0 and 65535/);
  assert.throws(() => parseServerOptions(['--unknown']), /unknown option/);

  assert.equal(
    injectLocalApi('<!doctype html><html><head><title>t</title>\n</head><body></body></html>'),
    '<!doctype html><html><head><title>t</title>\n'
      + '  <meta name="conso-local-api" content="1">\n</head><body></body></html>',
  );
  assert.equal(
    injectLocalApi('<html><HEAD></head ></html>'),
    '<html><HEAD>  <meta name="conso-local-api" content="1">\n</head ></html>',
  );
  assert.equal(
    injectLocalApi('<head></head>', '1.2.3-beta.1'),
    '<head>  <meta name="conso-version" content="1.2.3-beta.1">\n  <meta name="conso-local-api" content="1">\n</head>',
  );
  for (const bad of ['', '"><script>', '1.2', 'undefined']) {
    assert.doesNotMatch(injectLocalApi('<head></head>', bad), /conso-version|<script>/, bad);
  }
  const pkgPath = new URL('../../../plugin/dashboard/package.json', import.meta.url);
  assert.equal(readVersion(), JSON.parse(readFileSync(pkgPath, 'utf8')).version);
  assert.equal(readVersion(new URL('missing.json', import.meta.url)), '');
  assert.throws(
    () => injectLocalApi('<html><body>no head</body></html>'),
    { message: '</head> tag not found in page/index.html' },
  );
});

test('valid routes, port 0, strict CSP, COOP/CORP, allowlisted assets and excluded 404s', async () => {
  const data = createExportDir();
  const srv = createServer({
    pageDir: PAGE_PATH, dataDir: data, runUpdate: async () => ({ ok: true }), port: 0,
  });
  try {
    const { port, url } = await srv.start();
    assert.ok(port > 0);
    assert.equal(url, `http://127.0.0.1:${port}/`);

    for (const path of ['/', '/index.html']) {
      const home = await request({ port, path });
      assert.equal(home.status, 200, path);
      assert.match(home.headers['content-type'], /text\/html/);
      assert.equal(home.headers['cache-control'], 'no-store');
      assert.equal(home.headers['x-content-type-options'], 'nosniff');
      assert.equal(home.headers['x-frame-options'], 'DENY');
      assert.equal(home.headers['referrer-policy'], 'no-referrer');
      assert.equal(home.headers['cross-origin-opener-policy'], 'same-origin');
      assert.equal(home.headers['cross-origin-resource-policy'], 'same-origin');
      assert.equal(home.headers['access-control-allow-origin'], undefined);
      assert.equal(home.headers['content-security-policy'], EXPECTED_CSP);
      assert.ok(home.text.includes('  <meta name="conso-local-api" content="1">\n</head>'));
      assert.ok(home.text.includes(`<meta name="conso-version" content="${readVersion()}">`));
      assert.ok(home.text.trimEnd().endsWith('</html>'), 'page truncated');
    }

    const assets = [
      ['/theme.css', /text\/css/],
      ['/theme-init.js', /text\/javascript/],
      ['/app.js', /text\/javascript/],
      ['/data.js', /text\/javascript/],
      ['/charts.js', /text\/javascript/],
      ['/labels.js', /text\/javascript/],
      ['/glossary.js', /text\/javascript/],
      ['/vendor/d3.v7.min.js', /text\/javascript/],
    ];
    for (const [p, mime] of assets) {
      const r = await request({ port, path: p });
      assert.equal(r.status, 200, p);
      assert.match(r.headers['content-type'], mime, p);
      assert.equal(r.headers['cache-control'], 'no-store', p);
      assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin', p);
    }

    for (const p of ['/package.json', '/page/package.json', '/shim-dash.js', '/local-api.js', '/vendor/d3.LICENSE']) {
      const r = await request({ port, path: p });
      assert.equal(r.status, 404, `must be 404: ${p}`);
    }

    const exp = await request({ port, path: '/export/semaines.json' });
    assert.equal(exp.status, 200);
    assert.equal(exp.headers['cross-origin-resource-policy'], 'same-origin');
    assert.ok(exp.headers['x-conso-gen']);
    assert.deepEqual(JSON.parse(exp.text), [{ debut: '2026-10-18', cout: 42 }]);

    const expSameOrigin = await request({
      port, path: '/export/semaines.json', headers: { 'Sec-Fetch-Site': 'same-origin' },
    });
    assert.equal(expSameOrigin.status, 200);

    const fav = await request({ port, path: '/favicon.ico' });
    assert.equal(fav.status, 204);
  } finally {
    await srv.stop();
    rmSync(data, { recursive: true, force: true });
  }
});

test('GET /: explicit 500 without </head> and generic 500 without OS path leak if readFile fails', async () => {
  const data = createExportDir();
  const tmpPage = mkdtempSync(join(tmpdir(), 'conso-page-'));
  const srv = createServer({
    pageDir: tmpPage, dataDir: data, runUpdate: async () => ({ ok: true }), port: 0,
  });
  try {
    const { port } = await srv.start();

    // 1) Missing file (ENOENT): generic 500 without OS path.
    const rMissing = await request({ port, path: '/' });
    assert.equal(rMissing.status, 500);
    assert.equal(rMissing.text, 'Page not found');
    assert.ok(!rMissing.text.includes(tmpPage));

    // 2) Directory named index.html (EISDIR): generic 500 without OS path.
    mkdirSync(join(tmpPage, 'index.html'));
    const rDir = await request({ port, path: '/' });
    assert.equal(rDir.status, 500);
    assert.equal(rDir.text, 'Page not found');
    assert.ok(!rDir.text.includes(tmpPage));
    rmSync(join(tmpPage, 'index.html'), { recursive: true, force: true });

    // 3) index.html without </head>: explicit 500 from injectLocalApi.
    writeFileSync(join(tmpPage, 'index.html'), '<!doctype html><html><body>invalid</body></html>');
    const rNoHead = await request({ port, path: '/' });
    assert.equal(rNoHead.status, 500);
    assert.equal(rNoHead.text, '</head> tag not found in page/index.html');
  } finally {
    await srv.stop();
    rmSync(tmpPage, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  }
});

test('security: Host/Origin/Sec-Fetch-Site/Content-Type/method/size/traversal', async () => {
  const data = createExportDir();
  let updateCalls = 0;
  const srv = createServer({
    pageDir: PAGE_PATH, dataDir: data,
    runUpdate: async () => { updateCalls++; return { ok: true }; }, port: 0,
  });
  try {
    const { port } = await srv.start();
    const okHeaders = {
      Host: `127.0.0.1:${port}`,
      Origin: `http://127.0.0.1:${port}`,
      'Content-Type': 'application/json',
    };

    // DNS rebinding: forged Host or wrong port rejected on GET and POST.
    const badHosts = [
      `evil.test:${port}`, `localhost.evil.com:${port}`, `localhost:${port + 1}`,
      `127.0.0.1:${port + 1}`, 'localhost',
    ];
    for (const badHost of badHosts) {
      const hostGet = await request({ port, path: '/export/semaines.json', headers: { Host: badHost } });
      assert.equal(hostGet.status, 403, badHost);
    }

    // GET /export/*: cross-site rejected via Sec-Fetch-Site.
    const expCross = await request({
      port, path: '/export/semaines.json', headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(expCross.status, 403);
    assert.equal(expCross.headers.connection, 'close');

    // POST /api/update: reject missing/bad Origin, Sec-Fetch-Site, Content-Type, method, oversized body, bad JSON.
    const noOrigin = await request({
      port, method: 'POST', path: '/api/update',
      headers: { Host: `127.0.0.1:${port}`, 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(noOrigin.status, 403);

    const originNull = await request({
      port, method: 'POST', path: '/api/update', headers: { ...okHeaders, Origin: 'null' }, body: '{}',
    });
    assert.equal(originNull.status, 403);

    for (const badOrigin of [
      `http://127.0.0.1:${port + 1}`,
      `http://localhost:${port + 1}`,
      'http://localhost',
      `http://localhost.evil.com:${port}`,
      `http://evil.com:${port}`,
      `https://localhost:${port}`,
    ]) {
      const originRejected = await request({
        port, method: 'POST', path: '/api/update',
        headers: { ...okHeaders, Origin: badOrigin }, body: '{}',
      });
      assert.equal(originRejected.status, 403, badOrigin);
    }

    const crossSite = await request({
      port, method: 'POST', path: '/api/update',
      headers: { ...okHeaders, 'Sec-Fetch-Site': 'cross-site' }, body: '{}',
    });
    assert.equal(crossSite.status, 403);

    const badCt = await request({
      port, method: 'POST', path: '/api/update',
      headers: { ...okHeaders, 'Content-Type': 'text/plain' }, body: '{}',
    });
    assert.equal(badCt.status, 415);
    assert.equal(badCt.headers.connection, 'close');

    const postExport = await request({
      port, method: 'POST', path: '/export/semaines.json', headers: okHeaders, body: '{}',
    });
    assert.equal(postExport.status, 405);
    assert.equal(postExport.headers.connection, 'close');

    const getApi = await request({ port, method: 'GET', path: '/api/update', headers: okHeaders });
    assert.equal(getApi.status, 405);
    assert.equal(getApi.headers.allow, 'POST');

    const tooLarge = await request({
      port, method: 'POST', path: '/api/update', headers: okHeaders, body: 'x'.repeat(2048),
    });
    assert.equal(tooLarge.status, 413);

    const invalidJson = await request({
      port, method: 'POST', path: '/api/update', headers: okHeaders, body: '[1,2]',
    });
    assert.equal(invalidJson.status, 400);

    // Path traversal: never leak donnees.json or package.json.
    for (const p of ['/export/../donnees.json', '/export/%2e%2e/donnees.json', '/package.json', '/config.local.json']) {
      const r = await request({ port, path: p });
      assert.equal(r.status, 404, p);
      assert.ok(!r.text.includes('never-serve'), p);
    }

    assert.equal(updateCalls, 0);
  } finally {
    await srv.stop();
    rmSync(data, { recursive: true, force: true });
  }
});

test('concurrency: 2nd POST -> 409, GET /export waits for update end and receives new generation', async () => {
  const data = createExportDir({ semaines: [{ debut: '2026-10-18', cout: 10 }] });
  let unblock;
  const updateStarted = new Promise(r => { unblock = r; });
  let finishUpdate;
  const waitContinue = new Promise(r => { finishUpdate = r; });

  const srv = createServer({
    pageDir: PAGE_PATH, dataDir: data, port: 0,
    runUpdate: async () => {
      unblock();
      await waitContinue;
      writeFileSync(join(data, 'export', 'semaines.json'), JSON.stringify([{ debut: '2026-10-18', cout: 99 }]));
      return { ok: true, checks: '0 anomaly(ies), 1 to verify', checksDetails: ['TO VERIFY: sonar silent?'] };
    },
  });
  try {
    const { port } = await srv.start();
    const headers = {
      Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`,
      'Content-Type': 'application/json; charset=utf-8', 'Sec-Fetch-Site': 'same-origin',
    };

    const before = await request({ port, path: '/export/semaines.json' });
    const genBefore = before.headers['x-conso-gen'];

    const pUpd1 = request({ port, method: 'POST', path: '/api/update', headers, body: '{}' });
    await updateStarted;

    const upd2 = await request({ port, method: 'POST', path: '/api/update', headers, body: '{}' });
    assert.equal(upd2.status, 409);
    assert.equal(JSON.parse(upd2.text).error, 'busy');

    let getDone = false;
    const pGet = request({ port, path: '/export/semaines.json' }).then(r => { getDone = true; return r; });
    await new Promise(r => setTimeout(r, 40));
    assert.equal(getDone, false, 'GET /export must not read while update is in flight');

    finishUpdate();
    const [upd1, after] = await Promise.all([pUpd1, pGet]);
    assert.equal(upd1.status, 200);
    const body1 = JSON.parse(upd1.text);
    assert.equal(body1.checks, '0 anomaly(ies), 1 to verify');
    assert.deepEqual(body1.checksDetails, ['TO VERIFY: sonar silent?']);
    assert.equal(after.status, 200);
    assert.deepEqual(JSON.parse(after.text), [{ debut: '2026-10-18', cout: 99 }]);
    assert.notEqual(after.headers['x-conso-gen'], genBefore);
  } finally {
    await srv.stop();
    rmSync(data, { recursive: true, force: true });
  }
});

test('runUpdate failure: returns 500 and releases lock for the next POST', async () => {
  const data = createExportDir();
  let call = 0;
  const srv = createServer({
    pageDir: PAGE_PATH, dataDir: data, port: 0,
    runUpdate: async () => (++call === 1
      ? { ok: false, step: 'aggregate', message: 'unreadable archive' }
      : { ok: true, checks: 'OK' }),
  });
  try {
    const { port } = await srv.start();
    const headers = {
      Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json',
    };
    const r1 = await request({ port, method: 'POST', path: '/api/update', headers, body: '{}' });
    assert.equal(r1.status, 500);
    assert.equal(JSON.parse(r1.text).message, 'unreadable archive');

    const r2 = await request({ port, method: 'POST', path: '/api/update', headers, body: '{}' });
    assert.equal(r2.status, 200);
    assert.equal(JSON.parse(r2.text).ok, true);
  } finally {
    await srv.stop();
    rmSync(data, { recursive: true, force: true });
  }
});

test('stop(): sends abort signal to the update in flight', async () => {
  const data = createExportDir();
  let aborted = false;
  let started;
  const updateReady = new Promise(r => { started = r; });
  const srv = createServer({
    pageDir: PAGE_PATH, dataDir: data, port: 0,
    runUpdate: ({ signal }) => new Promise(resolve => {
      started();
      signal.addEventListener('abort', () => {
        aborted = true;
        resolve({ ok: false, step: 'aggregate', message: 'aborted' });
      }, { once: true });
    }),
  });
  try {
    const { port } = await srv.start();
    const headers = {
      Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json',
    };
    const pReq = request({ port, method: 'POST', path: '/api/update', headers, body: '{}' }).catch(() => null);
    await updateReady;
    await srv.stop();
    await pReq;
    assert.equal(aborted, true);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test('page/data.js: static loadBatch (0 retries), mixed X-Conso-Gen (1 retry), DEFAULT_TABLES fallback', async () => {
  // 1) Static mode without X-Conso-Gen: no retry, relative URLs, deduplication and __proto__ / traversal rejected.
  const staticUrls = [];
  const staticBatch = await loadBatch(async (url, opts) => {
    staticUrls.push([url, opts.cache]);
    const headers = new Map();
    if (url === 'export/_tables.json') {
      return { ok: true, headers, json: async () => ['semaines', 'semaines', '../evil', '__proto__'] };
    }
    return { ok: true, headers, json: async () => [{ debut: '2026-10-18', cout: 12 }] };
  });
  assert.deepEqual(staticUrls, [['export/_tables.json', 'no-store'], ['export/semaines.json', 'no-store']]);
  assert.equal(Object.getPrototypeOf(staticBatch), null);
  assert.deepEqual({ ...staticBatch }, { semaines: { status: 'ok', data: [{ debut: '2026-10-18', cout: 12 }] } });

  // 2) Mixed X-Conso-Gen between _tables.json and a table: retries exactly once.
  let calls = 0;
  const retryBatch = await loadBatch(async url => {
    calls++;
    if (url === 'export/_tables.json') {
      const gen = calls === 1 ? '1-100' : '2-200';
      return { ok: true, headers: new Map([['X-Conso-Gen', gen]]), json: async () => ['semaines'] };
    }
    const cost = calls === 2 ? 10 : 77;
    return { ok: true, headers: new Map([['X-Conso-Gen', '2-200']]), json: async () => [{ cout: cost }] };
  });
  assert.equal(calls, 4);
  assert.deepEqual(retryBatch.semaines, { status: 'ok', data: [{ cout: 77 }] });

  // 3) Generation still inconsistent on 2nd attempt: does not loop (max 1 retry).
  let loopCalls = 0;
  await loadBatch(async url => {
    loopCalls++;
    const gen = url === 'export/_tables.json' ? `a-${loopCalls}` : `b-${loopCalls}`;
    const body = url.includes('_tables') ? ['semaines'] : [];
    return { ok: true, headers: new Map([['X-Conso-Gen', gen]]), json: async () => body };
  });
  assert.equal(loopCalls, 4);

  // 4) Fallback to DEFAULT_TABLES if export/_tables.json fails.
  const loadedTables = [];
  const fallbackBatch = await loadBatch(async url => {
    if (url === 'export/_tables.json') return { ok: false, headers: new Map(), json: async () => [] };
    loadedTables.push(url);
    return { ok: true, headers: new Map(), json: async () => [] };
  });
  assert.equal(loadedTables.length, DEFAULT_TABLES.length);
  assert.equal(fallbackBatch.resets.status, 'ok');
});

test('page/data.js: inPeriod and runUpdate', async () => {
  const days = [
    { jour: '2026-10-01', jourFin: '2026-10-02' },
    { jour: '2026-10-20', jourFin: '2026-10-22' },
    { jour: '2026-10-26', jourFin: '2026-10-26' },
  ];
  assert.equal(inPeriod(days, 'tout').length, 3);
  assert.deepEqual(inPeriod(days, '7').map(r => r.jour), ['2026-10-20', '2026-10-26']);
  assert.deepEqual(inPeriod(days, '30').map(r => r.jour), ['2026-10-01', '2026-10-20', '2026-10-26']);
  assert.deepEqual(inPeriod(days, '7', 'jourFin').map(r => r.jour), ['2026-10-20', '2026-10-26']);

  // runUpdate: POST api/update + reads status / body, tolerates non-JSON response.
  let seen;
  const okUpd = await runUpdate(async (url, opts) => {
    seen = { url, opts };
    return { ok: true, status: 200, json: async () => ({ ok: true, checks: 'OK' }) };
  });
  assert.equal(seen.url, 'api/update');
  assert.equal(seen.opts.method, 'POST');
  assert.equal(seen.opts.headers['Content-Type'], 'application/json');
  assert.equal(seen.opts.body, '{}');
  assert.equal(seen.opts.cache, 'no-store');
  assert.deepEqual(okUpd, { ok: true, status: 200, body: { ok: true, checks: 'OK' } });

  const errUpd = await runUpdate(async () => ({
    ok: false, status: 500, json: async () => { throw new Error('non json'); },
  }));
  assert.deepEqual(errUpd, { ok: false, status: 500, body: {} });
});

test('page/data.js (#68): 3-year dataset, single Paris anchor and 7 / 30 / 90 / 365 / YYYY / tout filters', () => {
  assert.equal(DEFAULT_TABLES.length, 19);
  assert.ok(DEFAULT_TABLES.includes('mois'));
  assert.equal(DEFAULT_PERIOD, '90');
  assert.deepEqual([...FIXED_PERIODS], ['7', '30', '90', '365', 'tout']);
  for (const p of ['7', '30', '90', '365', 'tout', '2025', '2027']) assert.equal(isValidPeriod(p), true, p);
  for (const p of ['', '14', '999', '20265', 'abc', null]) assert.equal(isValidPeriod(p), false, String(p));

  // Usage only in Jan 2026 whose first week starts Sun 28/12/2025 must not show 2025
  assert.deepEqual(dataYears({
    jours: [{ jour: '2026-01-02' }, { jour: '2026-01-05' }],
    mois: [{ mois: '2026-01' }],
    semaines: [{ debut: '2025-12-28' }, { debut: '2026-01-04' }],
  }), ['2026']);

  // Multi-year dataset (2025, 2026, 2027) anchored on 2027-02-10 (Paris time)
  const raw = {
    jours: [
      { jour: '2025-11-20', cout: 5 },
      { jour: '2026-02-15', cout: 8 },
      { jour: '2026-11-20', cout: 12 },
      { jour: '2027-01-20', cout: 9 },
      { jour: '2027-02-05', cout: 4 },
      { jour: '2027-02-10', cout: 6 },
    ],
    // Sparse table (old last event): must never silently widen the 7d / 30d window
    reconstructions: [
      { jour: '2025-11-20', cause: 'pause', cout: 1 },
      { jour: '2026-11-20', cause: 'pause', cout: 2 },
    ],
    sessions: [
      { session: 's-2025', jour: '2025-11-20', jourFin: '2025-11-20', cout: 5 },
      // Session straddling New Year: attached to 2026 via jourFin
      { session: 's-cross', jour: '2025-12-31', jourFin: '2026-01-01', cout: 7 },
      { session: 's-90d', jour: '2026-11-18', jourFin: '2026-11-20', cout: 12 },
      { session: 's-7d', jour: '2027-02-01', jourFin: '2027-02-05', cout: 4 },
    ],
    semaines: [
      { debut: '2025-11-16', cout: 5 },
      { debut: '2025-12-28', cout: 7 }, // 28/12/2025 -> 03/01/2026: overlaps 2025 AND 2026
      { debut: '2026-02-08', cout: 8 }, // 08/02/2026 -> 14/02/2026: overlaps 365d bound (2026-02-11)
      { debut: '2026-11-08', cout: 3 }, // end 2026-11-14 > 2026-11-13 (90d bound) -> included in 90d
      { debut: '2026-11-01', cout: 1 }, // end 2026-11-07 < 2026-11-13 -> excluded in 90d
      { debut: '2027-01-31', cout: 4 }, // end 2027-02-06 >= 2027-02-04 (7d bound) -> included in 7d
    ],
    mois: [
      { mois: '2025-11' }, { mois: '2025-12' }, { mois: '2026-01' }, { mois: '2026-02' },
      { mois: '2026-11' }, { mois: '2027-01' }, { mois: '2027-02' },
    ],
    pentes: [
      // 2025-12-31T23:30 UTC = 2026-01-01 00:30 in Paris -> year 2026, not 2025
      { debut: '2025-12-31T20:00', fin: '2025-12-31T23:30', plafond: 180 },
      { debut: '2027-02-04T08:00', fin: '2027-02-04T12:00', plafond: 175 },
    ],
    plafonds5h: [
      { moment: '2025-11-20T15:00', plafond: 40 },
      { moment: '2027-01-20T10:00', plafond: 42 },
    ],
    contexte: [
      { jour: '2025-11-20', tranche: '250k+', appels: 4 },
      { jour: '2026-11-20', tranche: '0-50k', appels: 6 },
      { jour: '2027-02-05', tranche: '150-250k', appels: 2 },
      { jour: '2027-02-10', tranche: '0-50k', appels: 2 },
    ],
  };

  assert.equal(parisDayOfMoment('2025-12-31T23:30'), '2026-01-01');
  const last = lastDataDay(raw);
  assert.equal(last, '2027-02-10');
  assert.deepEqual(dataYears(raw), ['2025', '2026', '2027']);

  assert.deepEqual(periodBounds('7', last), ['2027-02-04', '2027-02-10']);
  assert.deepEqual(periodBounds('30', last), ['2027-01-12', '2027-02-10']);
  assert.deepEqual(periodBounds('90', last), ['2026-11-13', '2027-02-10']);
  assert.deepEqual(periodBounds('365', last), ['2026-02-11', '2027-02-10']);
  assert.deepEqual(periodBounds('2026', last), ['2026-01-01', '2026-12-31']);
  assert.equal(periodBounds('tout', last), null);

  // Days and sparse table (reconstructions empty over 7d and 30d, present over 90d)
  assert.deepEqual(inPeriod(raw.jours, '7', 'jour', last).map(r => r.jour), ['2027-02-05', '2027-02-10']);
  assert.deepEqual(
    inPeriod(raw.jours, '30', 'jour', last).map(r => r.jour),
    ['2027-01-20', '2027-02-05', '2027-02-10'],
  );
  assert.deepEqual(
    inPeriod(raw.jours, '90', 'jour', last).map(r => r.jour),
    ['2026-11-20', '2027-01-20', '2027-02-05', '2027-02-10'],
  );
  assert.equal(inPeriod(raw.jours, '365', 'jour', last).length, 5);
  assert.deepEqual(inPeriod(raw.jours, '2026', 'jour', last).map(r => r.jour), ['2026-02-15', '2026-11-20']);
  assert.equal(inPeriod(raw.jours, 'tout', 'jour', last).length, 6);
  assert.deepEqual(inPeriod(raw.reconstructions, '30', 'jour', last), []);
  assert.equal(inPeriod(raw.reconstructions, '90', 'jour', last).length, 1);

  // Sessions filtered by jourFin
  assert.deepEqual(inPeriod(raw.sessions, '7', 'jourFin', last).map(s => s.session), ['s-7d']);
  assert.deepEqual(inPeriod(raw.sessions, '2025', 'jourFin', last).map(s => s.session), ['s-2025']);
  assert.deepEqual(inPeriod(raw.sessions, '2026', 'jourFin', last).map(s => s.session), ['s-cross', 's-90d']);

  // Weeks: 7-day range overlap
  assert.deepEqual(weeksInPeriod(raw.semaines, '7', 'debut', last).map(s => s.debut), ['2027-01-31']);
  assert.deepEqual(
    weeksInPeriod(raw.semaines, '90', 'debut', last).map(s => s.debut),
    ['2026-11-08', '2027-01-31'],
  );
  assert.deepEqual(
    weeksInPeriod(raw.semaines, '365', 'debut', last).map(s => s.debut),
    ['2026-02-08', '2026-11-08', '2026-11-01', '2027-01-31'],
  );
  assert.deepEqual(
    weeksInPeriod(raw.semaines, '2025', 'debut', last).map(s => s.debut),
    ['2025-11-16', '2025-12-28'],
  );
  assert.deepEqual(
    weeksInPeriod(raw.semaines, '2026', 'debut', last).map(s => s.debut),
    ['2025-12-28', '2026-02-08', '2026-11-08', '2026-11-01'],
  );

  // Months: YYYY-MM overlap
  assert.deepEqual(monthsInPeriod(raw.mois, '7', last).map(m => m.mois), ['2027-02']);
  assert.deepEqual(monthsInPeriod(raw.mois, '30', last).map(m => m.mois), ['2027-01', '2027-02']);
  assert.deepEqual(monthsInPeriod(raw.mois, '90', last).map(m => m.mois), ['2026-11', '2027-01', '2027-02']);
  assert.deepEqual(
    monthsInPeriod(raw.mois, '2026', last).map(m => m.mois),
    ['2026-01', '2026-02', '2026-11'],
  );

  // Events (slopes and 5h caps) in Paris calendar day
  assert.equal(momentsInPeriod(raw.pentes, '2025', 'fin', last).length, 0);
  assert.equal(momentsInPeriod(raw.pentes, '2026', 'fin', last).length, 1);
  assert.equal(momentsInPeriod(raw.pentes, '7', 'fin', last).length, 1);
  assert.equal(momentsInPeriod(raw.plafonds5h, '30', 'moment', last).length, 1);
  assert.equal(momentsInPeriod(raw.plafonds5h, '7', 'moment', last).length, 0);
});

test('page/data.js (#98): timeZone configured in reglages on 2026-01-01T03:30Z (NY vs Paris)', () => {
  assert.equal(parisDayOfMoment('2026-01-01T03:30'), '2026-01-01');
  assert.equal(parisDayOfMoment('2026-01-01T03:30', 'America/New_York'), '2025-12-31');
  assert.equal(dataTimeZone({ reglages: [{ timeZone: 'america/new_york' }] }), 'America/New_York');
  assert.equal(dataTimeZone({ reglages: [{ timeZone: 'Mars/Olympus' }] }), 'Europe/Paris');

  const slopes = [{ debut: '2026-01-01T01:00', fin: '2026-01-01T03:30', plafond: 180 }];
  const rawNy = { reglages: [{ timeZone: 'America/New_York' }], pentes: slopes };
  const rawParis = { reglages: [{ timeZone: 'Europe/Paris' }], pentes: slopes };

  assert.equal(lastDataDay(rawNy), '2025-12-31');
  assert.deepEqual(dataYears(rawNy), ['2025']);
  assert.equal(lastDataDay(rawParis), '2026-01-01');
  assert.deepEqual(dataYears(rawParis), ['2026']);

  assert.equal(momentsInPeriod(slopes, '2025', 'fin', '2025-12-31', 'America/New_York').length, 1);
  assert.equal(momentsInPeriod(slopes, '2026', 'fin', '2025-12-31', 'America/New_York').length, 0);
  assert.equal(momentsInPeriod(slopes, '2025', 'fin', '2026-01-01', 'Europe/Paris').length, 0);
  assert.equal(momentsInPeriod(slopes, '2026', 'fin', '2026-01-01', 'Europe/Paris').length, 1);
});

test('page/data.js (#104): custom range YYYY-MM-DD..YYYY-MM-DD, validation and filters', () => {
  // 1) Strict calendar validation (reject 2026-02-30, 2025-02-29, etc.) and range parsing
  for (const ok of ['2026-11-15', '2024-02-29', '2026-01-01', '2026-12-31']) {
    assert.equal(isValidIsoDay(ok), true, ok);
  }
  for (const ko of ['2026-02-30', '2025-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-1-5', '', null, 123]) {
    assert.equal(isValidIsoDay(ko), false, String(ko));
  }

  assert.deepEqual(parseDateRange('2026-11-10..2026-11-18'), ['2026-11-10', '2026-11-18']);
  assert.deepEqual(parseDateRange('2026-11-15..2026-11-15'), ['2026-11-15', '2026-11-15']);
  for (const ko of [
    '2026-11-18..2026-11-10',
    '2026-02-30..2026-03-01',
    '2026-02-01..2026-02-30',
    '2026-11-10..2026-11-12..2026-11-15',
    '2026-11-10',
    '',
    null,
  ]) {
    assert.equal(parseDateRange(ko), null, String(ko));
    assert.equal(isValidPeriod(ko), false, String(ko));
  }
  assert.equal(isValidPeriod('2026-11-10..2026-11-18'), true);
  assert.equal(isValidPeriod('2026-11-15..2026-11-15'), true);

  // periodBounds returns the range directly without depending on lastDay
  assert.deepEqual(periodBounds('2026-11-10..2026-11-18'), ['2026-11-10', '2026-11-18']);
  assert.deepEqual(periodBounds('2026-11-15..2026-11-15', ''), ['2026-11-15', '2026-11-15']);

  // 2) firstDataDay: days, timeZone, then fallback to months / weeks / plafondsHebdo / empty
  assert.equal(firstDataDay({
    jours: [{ jour: '2026-11-18' }, { jour: '2026-11-10' }],
    sessions: [{ jour: '2026-11-05', jourFin: '2026-11-06' }],
  }), '2026-11-05');
  assert.equal(firstDataDay({
    reglages: [{ timeZone: 'America/New_York' }],
    pentes: [{ debut: '2026-01-01T01:00', fin: '2026-01-01T03:30' }],
  }), '2025-12-31');
  assert.equal(firstDataDay({ mois: [{ mois: '2026-03' }, { mois: '2025-11' }] }), '2025-11-01');
  assert.equal(firstDataDay({ semaines: [{ debut: '2026-04-12' }, { debut: '2026-02-01' }] }), '2026-02-01');
  assert.equal(firstDataDay({ plafondsHebdo: [{ semaine: '2026-05-03' }] }), '2026-05-03');
  assert.equal(firstDataDay({}), '');

  // 3) Filters on a custom week and on a single day
  const tables = {
    jours: {
      status: 'ok',
      data: [
        { jour: '2026-10-30', cout: 50, jetons: 500, appels: 10 },
        { jour: '2026-11-10', cout: 20, jetons: 200, appels: 4 },
        { jour: '2026-11-15', cout: 30, jetons: 300, appels: 6 },
        { jour: '2026-11-22', cout: 40, jetons: 400, appels: 8 },
      ],
    },
    semaines: [
      { debut: '2026-10-25' }, // 25/10..31/10 -> out of range
      { debut: '2026-11-08' }, // 08/11..14/11 -> overlaps 10..18, outside 15..15
      { debut: '2026-11-15' }, // 15/11..21/11 -> overlaps 10..18 and 15..15
      { debut: '2026-11-22' }, // 22/11..28/11 -> out of range
    ],
    mois: [{ mois: '2026-10' }, { mois: '2026-11' }, { mois: '2026-12' }],
    pentes: [
      { fin: '2026-11-09T20:00', plafond: 180 },
      { fin: '2026-11-15T12:00', plafond: 175 },
      { fin: '2026-11-19T12:00', plafond: 170 },
    ],
  };

  const weekRange = '2026-11-10..2026-11-18';
  const dayRange = '2026-11-15..2026-11-15';

  assert.deepEqual(inPeriod(tables.jours.data, weekRange).map(r => r.jour), ['2026-11-10', '2026-11-15']);
  assert.deepEqual(inPeriod(tables.jours.data, dayRange).map(r => r.jour), ['2026-11-15']);
  assert.deepEqual(
    weeksInPeriod(tables.semaines, weekRange).map(s => s.debut),
    ['2026-11-08', '2026-11-15'],
  );
  assert.deepEqual(weeksInPeriod(tables.semaines, dayRange).map(s => s.debut), ['2026-11-15']);
  assert.deepEqual(monthsInPeriod(tables.mois, weekRange).map(m => m.mois), ['2026-11']);
  assert.deepEqual(monthsInPeriod(tables.mois, '2026-10-30..2026-11-15').map(m => m.mois), ['2026-10', '2026-11']);
  assert.deepEqual(momentsInPeriod(tables.pentes, weekRange, 'fin').map(p => p.plafond), [175]);
  assert.deepEqual(momentsInPeriod(tables.pentes, dayRange, 'fin').map(p => p.plafond), [175]);
});

test('POST /api/update + active CLI lock: waits, then returns 409 busy without deadlock', async () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-srv-lock-'));
  const oldEnv = {
    HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CONSO_TOKENS_DIR: process.env.CONSO_TOKENS_DIR,
  };
  const home = join(base, 'home');
  const consoDir = join(base, 'conso');
  const dataDir = join(consoDir, 'data');
  mkdirSync(join(home, '.claude', 'projects', 'C--project'), { recursive: true });
  mkdirSync(join(dataDir, 'export'), { recursive: true });
  writeFileSync(join(dataDir, 'export', '_tables.json'), '["semaines"]');
  writeFileSync(join(dataDir, 'export', 'semaines.json'), '[]');
  writeFileSync(join(home, '.claude', 'projects', 'C--project', 's1.jsonl'), JSON.stringify({
    type: 'assistant',
    timestamp: '2026-11-15T10:00:00.000Z',
    message: { id: 'msg_1', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 } },
  }) + '\n');

  const blocker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const codeDir = fileURLToPath(new URL('../../../plugin/dashboard', import.meta.url));
  const srv = createServer({
    pageDir: PAGE_PATH,
    dataDir,
    port: 0,
    runUpdate: opts => runDefaultUpdate(codeDir, opts),
  });
  try {
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    process.env.CONSO_TOKENS_DIR = consoDir;
    writeFileSync(join(dataDir, LOCK_NAME), JSON.stringify({
      pid: blocker.pid, createdAt: new Date().toISOString(), token: 'cli-running',
    }));
    const { port } = await srv.start();
    const refresh = () => request({
      port,
      method: 'POST',
      path: '/api/update',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: `http://127.0.0.1:${port}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    const start = Date.now();
    const r = await refresh();
    assert.equal(r.status, 409);
    assert.ok(Date.now() - start >= 4000, 'waits 4 s before giving up');
    const body = JSON.parse(r.text);
    assert.equal(body.ok, false);
    assert.equal(body.error, 'busy');
    assert.match(body.message, /already running/);

    // Background sonar refresh finishes while waiting: the click succeeds
    const response = refresh();
    setTimeout(() => rmSync(join(dataDir, LOCK_NAME)), 700);
    assert.equal((await response).status, 200);

    // Short timeout: wait takes half of it, otherwise "timed out" (500) would replace "already running"
    writeFileSync(join(dataDir, LOCK_NAME), JSON.stringify({
      pid: blocker.pid, createdAt: new Date().toISOString(), token: 'cli-running',
    }));
    const shortRun = await runDefaultUpdate(codeDir, { timeoutMs: 2000 });
    assert.equal(shortRun.error, 'busy', shortRun.message);

    // CONSO_TOKENS_ATTENTE_MS=0 in parent env does not cancel the server's own wait
    const envWait = runDefaultUpdate(codeDir, {
      env: { ...process.env, CONSO_TOKENS_ATTENTE_MS: '0' },
    });
    const unlock = setTimeout(() => rmSync(join(dataDir, LOCK_NAME), { force: true }), 700);
    try {
      assert.equal((await envWait).ok, true, 'server enforces its own wait despite CONSO_TOKENS_ATTENTE_MS=0');
    } finally {
      clearTimeout(unlock);
    }
  } finally {
    blocker.kill();
    await srv.stop();
    for (const [k, v] of Object.entries(oldEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(base, { recursive: true, force: true });
  }
});

test('localhost: GET /, GET /export and POST /api/update accepted with Host and Origin localhost:<port>', async () => {
  const data = createExportDir();
  let updateCalls = 0;
  const srv = createServer({
    pageDir: PAGE_PATH, dataDir: data,
    runUpdate: async () => { updateCalls++; return { ok: true, checks: 'OK' }; }, port: 0,
  });
  try {
    const { port } = await srv.start();
    const page = await request({ port, path: '/', headers: { Host: `localhost:${port}` } });
    assert.equal(page.status, 200);

    const exp = await request({
      port, path: '/export/semaines.json', headers: { Host: `localhost:${port}` },
    });
    assert.equal(exp.status, 200);

    const upd = await request({
      port,
      method: 'POST',
      path: '/api/update',
      headers: {
        Host: `localhost:${port}`,
        Origin: `http://localhost:${port}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(upd.status, 200);
    assert.equal(JSON.parse(upd.text).ok, true);
    assert.equal(updateCalls, 1);
  } finally {
    await srv.stop();
    rmSync(data, { recursive: true, force: true });
  }
});

test('safety net: unexpected error before and after headers without crashing server', async () => {
  const data = createExportDir();
  const srv = createServer({
    pageDir: PAGE_PATH, dataDir: data, runUpdate: async () => ({ ok: true }), port: 0,
  });
  const origError = console.error;
  const loggedErrors = [];
  console.error = (...args) => loggedErrors.push(args);
  try {
    const { port } = await srv.start();

    const makeRes = done => ({
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      status: null,
      headers: null,
      body: '',
      wasDestroyed: false,
      writeHead(status, hdrs) {
        this.status = status;
        this.headers = hdrs;
        this.headersSent = true;
      },
      end(text) {
        this.body = text ?? '';
        this.writableEnded = true;
        done();
      },
      destroy() {
        this.wasDestroyed = true;
        this.destroyed = true;
        done();
      },
    });

    // 1) Async rejections in serveExport and handleUpdate before headers sent -> clean HTTP 500.
    for (const [method, url, extraHeaders] of [
      ['GET', '/export/semaines.json', {}],
      ['POST', '/api/update', { origin: `http://localhost:${port}` }],
    ]) {
      let done;
      const wait = new Promise(r => { done = r; });
      const req = {
        method,
        url,
        headers: {
          host: `localhost:${port}`,
          ...extraHeaders,
          get 'sec-fetch-site'() { throw new Error(`unexpected failure ${url}`); },
        },
      };
      const res = makeRes(done);
      srv.server.emit('request', req, res);
      await wait;
      await new Promise(r => setImmediate(r));
      assert.equal(res.status, 500, url);
      assert.equal(res.body, 'Internal error', url);
      assert.equal(res.headers.Connection, 'close', url);
      assert.equal(res.wasDestroyed, false, url);
    }

    // 2) Exception after writeHead() (headersSent = true) -> destroys response without a second writeHead.
    let doneAfter;
    const waitAfter = new Promise(r => { doneAfter = r; });
    let writeHeadCalls = 0;
    const reqAfter = { method: 'GET', url: '/', headers: { host: `127.0.0.1:${port}` } };
    const resAfter = {
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      wasDestroyed: false,
      writeHead() {
        writeHeadCalls++;
        this.headersSent = true;
      },
      end() {
        throw new Error('broken after headers sent');
      },
      destroy() {
        this.wasDestroyed = true;
        this.destroyed = true;
        doneAfter();
      },
    };
    srv.server.emit('request', reqAfter, resAfter);
    await waitAfter;
    await new Promise(r => setImmediate(r));
    assert.equal(writeHeadCalls, 1);
    assert.equal(resAfter.wasDestroyed, true);
    assert.equal(loggedErrors.length, 3);

    // 3) Server remains operational after these errors.
    const after = await request({ port, path: '/' });
    assert.equal(after.status, 200);
  } finally {
    console.error = origError;
    await srv.stop();
    rmSync(data, { recursive: true, force: true });
  }
});

test('#92: --update-timeout, timeout messages and CLI > config.local.json > default priority', async () => {
  // 1) CLI option --update-timeout: bounds, duplicate, invalid formats and null vs 120 distinction
  assert.equal(parseServerOptions([]).updateTimeoutS, null);
  assert.equal(parseServerOptions(['--update-timeout', '5']).updateTimeoutS, 5);
  assert.equal(parseServerOptions(['--update-timeout', '120']).updateTimeoutS, 120);
  assert.equal(parseServerOptions(['--update-timeout', '3600']).updateTimeoutS, 3600);
  assert.throws(
    () => parseServerOptions(['--update-timeout', '60', '--update-timeout', '120']),
    /--update-timeout can only be specified once/,
  );
  for (const args of [
    ['--update-timeout', '4'],
    ['--update-timeout', '3601'],
    ['--update-timeout', '0'],
    ['--update-timeout', '-5'],
    ['--update-timeout', '12.5'],
    ['--update-timeout', 'abc'],
    ['--update-timeout', ''],
    ['--update-timeout', '120s'],
    ['--update-timeout', '0x10'],
    ['--update-timeout', '1e2'],
    ['--update-timeout'],
  ]) {
    assert.throws(() => parseServerOptions(args), /--update-timeout expects an integer between 5 and 3600/,
      args.join(' '));
  }

  // 2) Explicit timeout messages on aggregate (in seconds) and export (in milliseconds)
  const fakeCode = mkdtempSync(join(tmpdir(), 'conso-timeout-'));
  try {
    writeFileSync(join(fakeCode, 'aggregate.mjs'), 'setInterval(() => {}, 1000);\n');
    writeFileSync(join(fakeCode, 'export.mjs'), 'process.exit(0);\n');
    const resAgg = await runDefaultUpdate(fakeCode, { timeoutMs: 1000 });
    assert.equal(resAgg.ok, false);
    assert.equal(resAgg.step, 'aggregate');
    assert.match(resAgg.message, /aggregate/);
    assert.match(resAgg.message, /1 s/);
    assert.match(resAgg.message, /updateTimeoutSeconds/);
    assert.match(resAgg.message, /--update-timeout/);

    writeFileSync(join(fakeCode, 'aggregate.mjs'), 'process.exit(0);\n');
    writeFileSync(join(fakeCode, 'export.mjs'), 'setInterval(() => {}, 1000);\n');
    const resExp = await runDefaultUpdate(fakeCode, { timeoutMs: 600 });
    assert.equal(resExp.ok, false);
    assert.equal(resExp.step, 'export');
    assert.match(resExp.message, /export/);
    assert.match(resExp.message, /600 ms/);
    assert.match(resExp.message, /updateTimeoutSeconds/);
    assert.match(resExp.message, /--update-timeout/);
  } finally {
    rmSync(fakeCode, { recursive: true, force: true });
  }

  // 3) Priority CLI > config.local.json > default (120 s) and invalid config rejection
  const execNode = (args, env) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    p.stdout.on('data', d => out.push(d));
    p.stderr.on('data', d => err.push(d));
    p.on('error', reject);
    p.on('close', code => resolve({
      code,
      stdout: Buffer.concat(out).toString('utf8'),
      stderr: Buffer.concat(err).toString('utf8'),
    }));
  });

  const base = mkdtempSync(join(tmpdir(), 'conso-prio-'));
  const configUrl = new URL('../../../plugin/dashboard/lib/config.mjs', import.meta.url).href;
  const serverUrl = new URL('../../../plugin/dashboard/lib/server.mjs', import.meta.url).href;
  const servePath = fileURLToPath(new URL('../../../plugin/dashboard/serve.mjs', import.meta.url));
  const probe = `import { UPDATE_TIMEOUT_S } from ${JSON.stringify(configUrl)};`
    + `import { parseServerOptions } from ${JSON.stringify(serverUrl)};`
    + 'const o = parseServerOptions(process.argv.slice(1));'
    + 'console.log(JSON.stringify({ config: UPDATE_TIMEOUT_S, effective: o.updateTimeoutS ?? UPDATE_TIMEOUT_S }));';
  try {
    const defaultDir = join(base, 'default');
    mkdirSync(defaultDir, { recursive: true });
    const baseEnv = { ...process.env, HOME: base, USERPROFILE: base };

    const rDefault = await execNode(['--input-type=module', '-e', probe], { ...baseEnv, CONSO_TOKENS_DIR: defaultDir });
    assert.equal(rDefault.code, 0, rDefault.stderr);
    assert.deepEqual(JSON.parse(rDefault.stdout), { config: 120, effective: 120 });

    const cfgDir = join(base, 'cfg');
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(join(cfgDir, 'config.local.json'), JSON.stringify({ updateTimeoutSeconds: 300 }));
    const cfgEnv = { ...baseEnv, CONSO_TOKENS_DIR: cfgDir };

    const rCfgOnly = await execNode(['--input-type=module', '-e', probe], cfgEnv);
    assert.equal(rCfgOnly.code, 0, rCfgOnly.stderr);
    assert.deepEqual(JSON.parse(rCfgOnly.stdout), { config: 300, effective: 300 });

    // CLI at 120 (default value) still overrides config.local.json (300)
    const rCli120 = await execNode(['--input-type=module', '-e', probe, '--', '--update-timeout', '120'], cfgEnv);
    assert.equal(rCli120.code, 0, rCli120.stderr);
    assert.deepEqual(JSON.parse(rCli120.stdout), { config: 300, effective: 120 });

    const rCli45 = await execNode(['--input-type=module', '-e', probe, '--', '--update-timeout', '45'], cfgEnv);
    assert.equal(rCli45.code, 0, rCli45.stderr);
    assert.deepEqual(JSON.parse(rCli45.stdout), { config: 300, effective: 45 });

    const badDir = join(base, 'bad');
    mkdirSync(badDir, { recursive: true });
    writeFileSync(join(badDir, 'config.local.json'), JSON.stringify({ updateTimeoutSeconds: 2 }));
    const rBad = await execNode(['--input-type=module', '-e', probe], { ...baseEnv, CONSO_TOKENS_DIR: badDir });
    assert.notEqual(rBad.code, 0);
    assert.match(rBad.stderr, /config\.local\.json: updateTimeoutSeconds.*5 and 3600/);

    // serve.mjs --help documents --update-timeout and rejects an invalid value (exit code 2)
    const rHelp = await execNode([servePath, '--help'], { ...baseEnv, CONSO_TOKENS_DIR: join(base, 'missing') });
    assert.equal(rHelp.code, 0, rHelp.stderr);
    assert.match(rHelp.stdout, /--update-timeout/);
    const rInvalid = await execNode(
      [servePath, '--update-timeout', '2'],
      { ...baseEnv, CONSO_TOKENS_DIR: join(base, 'missing') },
    );
    assert.equal(rInvalid.code, 2);
    assert.match(rInvalid.stderr, /--update-timeout expects an integer between 5 and 3600/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('#105: serve --demo isolates data, serves demo, handles /api/update and cleans up', async () => {
  const codePath = fileURLToPath(new URL('../../../plugin/dashboard', import.meta.url));
  const servePath = fileURLToPath(new URL('../../../plugin/dashboard/serve.mjs', import.meta.url));
  const realDir = mkdtempSync(join(tmpdir(), 'conso-real-canary-'));
  const realData = join(realDir, 'data');
  mkdirSync(realData, { recursive: true });
  const brokenConfig = '{ broken';
  const canaryContent = 'never-touch';
  writeFileSync(join(realDir, 'config.local.json'), brokenConfig);
  writeFileSync(join(realData, 'canary.txt'), canaryContent);

  const oldEnv = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    CONSO_TOKENS_DIR: process.env.CONSO_TOKENS_DIR,
  };
  let demo = null;
  let srv = null;
  let blocker = null;
  try {
    process.env.HOME = realDir;
    process.env.USERPROFILE = realDir;
    process.env.CONSO_TOKENS_DIR = realDir;

    // 1) End-to-end: prepareDemo + createServer + GET /export/* + POST /api/update + cleanup()
    demo = await prepareDemo(codePath);
    assert.equal(existsSync(demo.root), true);
    assert.equal(existsSync(join(demo.dataDir, 'export', '_tables.json')), true);

    srv = createServer({
      pageDir: PAGE_PATH,
      dataDir: demo.dataDir,
      port: 0,
      runUpdate: updOpts => runDefaultUpdate(codePath, { ...updOpts, env: demo.env }),
    });
    const { port } = await srv.start();

    const tablesRes = await request({ port, path: '/export/_tables.json' });
    assert.equal(tablesRes.status, 200);
    const tables = JSON.parse(tablesRes.text);
    assert.ok(Array.isArray(tables) && tables.includes('semaines'));

    const wkRes = await request({ port, path: '/export/semaines.json' });
    assert.equal(wkRes.status, 200);
    const genBefore = wkRes.headers['x-conso-gen'];
    const weeks = JSON.parse(wkRes.text);
    assert.equal(weeks.length, 8);

    const updRes = await request({
      port,
      method: 'POST',
      path: '/api/update',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: `http://127.0.0.1:${port}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(updRes.status, 200, updRes.text);
    const updBody = JSON.parse(updRes.text);
    assert.equal(updBody.ok, true);

    const wkAfter = await request({ port, path: '/export/semaines.json' });
    assert.equal(wkAfter.status, 200);
    assert.notEqual(wkAfter.headers['x-conso-gen'], genBefore);
    assert.equal(JSON.parse(wkAfter.text).length, 8);

    await srv.stop();
    srv = null;

    const demoRoot = demo.root;
    demo.cleanup();
    assert.equal(existsSync(demoRoot), false);
    assert.doesNotThrow(() => demo.cleanup());
    demo = null;

    // 2) Generation failure or abort: prepareDemo cleans up its temp folder before rejecting
    const fakeCode = mkdtempSync(join(tmpdir(), 'conso-demo-err-'));
    try {
      mkdirSync(join(fakeCode, 'demo'), { recursive: true });
      writeFileSync(join(fakeCode, 'demo', 'generate-demo.mjs'), 'console.error("demo failure"); process.exit(1);\n');
      const before = new Set(readdirSync(tmpdir()).filter(n => n.startsWith('conso-tokens-demo-')));
      await assert.rejects(() => prepareDemo(fakeCode), /demo failure/);
      const leftover = readdirSync(tmpdir()).filter(n => n.startsWith('conso-tokens-demo-') && !before.has(n));
      assert.deepEqual(leftover, []);

      // Already-aborted signal: no temp folder left behind
      await assert.rejects(() => prepareDemo(codePath, { signal: AbortSignal.abort() }), /Server shutting down/);
      const abortLeftover = readdirSync(tmpdir()).filter(n => n.startsWith('conso-tokens-demo-') && !before.has(n));
      assert.deepEqual(abortLeftover, []);

      // Mid-run abort: kills child and removes temp folder
      writeFileSync(join(fakeCode, 'demo', 'generate-demo.mjs'), 'setInterval(() => {}, 1000);\n');
      const ctrl = new AbortController();
      setTimeout(() => ctrl.abort(), 50);
      await assert.rejects(() => prepareDemo(fakeCode, { signal: ctrl.signal }));
      const ctrlLeftover = readdirSync(tmpdir()).filter(n => n.startsWith('conso-tokens-demo-') && !before.has(n));
      assert.deepEqual(ctrlLeftover, []);
    } finally {
      rmSync(fakeCode, { recursive: true, force: true });
    }

    // 3) serve.mjs: --help documents --demo, duplicate rejected, and --demo ignores broken config.local.json
    const execNode = (args, env) => new Promise((resolve, reject) => {
      const p = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
      const out = [];
      const err = [];
      p.stdout.on('data', d => out.push(d));
      p.stderr.on('data', d => err.push(d));
      p.on('error', reject);
      p.on('close', code => resolve({
        code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      }));
    });
    const canaryEnv = { ...process.env, HOME: realDir, USERPROFILE: realDir, CONSO_TOKENS_DIR: realDir };

    const rHelp = await execNode([servePath, '--help'], canaryEnv);
    assert.equal(rHelp.code, 0, rHelp.stderr);
    assert.match(rHelp.stdout, /--demo/);

    const rDup = await execNode([servePath, '--demo', '--demo'], canaryEnv);
    assert.equal(rDup.code, 2);
    assert.match(rDup.stderr, /--demo can only be specified once/);

    // Busy port: serve.mjs --demo ignores broken config.local.json, prepares demo, fails EADDRINUSE and cleans up
    blocker = http.createServer();
    await new Promise(r => blocker.listen(0, '127.0.0.1', r));
    const busyPort = blocker.address().port;
    const beforeCli = new Set(readdirSync(tmpdir()).filter(n => n.startsWith('conso-tokens-demo-')));
    const rBusy = await execNode([servePath, '--demo', '--no-open', '--port', String(busyPort)], canaryEnv);
    assert.equal(rBusy.code, 1);
    assert.match(rBusy.stderr, /already in use/);
    assert.doesNotMatch(rBusy.stderr, /config\.local\.json/);
    const cliLeftover = readdirSync(tmpdir()).filter(n => n.startsWith('conso-tokens-demo-') && !beforeCli.has(n));
    assert.deepEqual(cliLeftover, []);

    // 4) Real canary folder was neither modified nor had any file created
    assert.deepEqual(readdirSync(realDir).sort(), ['config.local.json', 'data']);
    assert.deepEqual(readdirSync(realData), ['canary.txt']);
    assert.equal(readFileSync(join(realDir, 'config.local.json'), 'utf8'), brokenConfig);
    assert.equal(readFileSync(join(realData, 'canary.txt'), 'utf8'), canaryContent);
  } finally {
    if (blocker) await new Promise(r => blocker.close(() => r()));
    if (srv) await srv.stop();
    demo?.cleanup();
    for (const [k, v] of Object.entries(oldEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(realDir, { recursive: true, force: true });
  }
});

test('update: aggregate and export are launched with windowsHide (no console flash on Windows)', async t => {
  // A console-less server (launched in background) would otherwise flash a window per script on every Refresh
  const fakeCode = mkdtempSync(join(tmpdir(), 'conso-windows-'));
  const spawned = [];
  const realSpawn = childProcess.spawn;
  const mock = t.mock.method(childProcess, 'spawn', (cmd, args, options) => {
    spawned.push({ script: args[0], windowsHide: options?.windowsHide });
    return realSpawn(cmd, args, options);
  });
  try {
    syncBuiltinESMExports();
    writeFileSync(join(fakeCode, 'aggregate.mjs'), '');
    writeFileSync(join(fakeCode, 'export.mjs'), '');
    assert.equal((await runDefaultUpdate(fakeCode)).ok, true);
    assert.deepEqual(spawned, [
      { script: join(fakeCode, 'aggregate.mjs'), windowsHide: true },
      { script: join(fakeCode, 'export.mjs'), windowsHide: true },
    ]);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
    rmSync(fakeCode, { recursive: true, force: true });
  }
});
