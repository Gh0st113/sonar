// Tests for the self-contained dashboard.html builder (lib/bundle.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { buildStandaloneHtml } from '../../../plugin/dashboard/lib/bundle.mjs';

const PAGE = fileURLToPath(new URL('../../../plugin/dashboard/page', import.meta.url));

test('buildStandaloneHtml: single file with no external dependencies, escaped JSON, and injected version', () => {
  const tables = {
    reglages: [{ jour: 'dimanche', heureUTC: '10:00', fuseau: 'UTC', timeZone: 'Europe/Paris' }],
    jours: [{ jour: '2026-12-20', cout: 1.5, totalJetons: 1000, appels: 2 }],
    projets: [{ jour: '2026-12-20', projet: 'test</script><img onerror=alert(1)>', cout: 1.5, totalJetons: 1000 }],
  };
  const html = buildStandaloneHtml({ pageDir: PAGE, tables, version: '0.17.0' });

  assert.ok(html.startsWith('<!doctype html>'));
  assert.doesNotMatch(html, /<link\s+rel="stylesheet"\s+href="theme\.css"/i);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.match(html, /<meta name="conso-version" content="0\.17\.0">/);
  assert.doesNotMatch(html, /<meta name="conso-local-api"/i, 'without local server, Refresh stays hidden');

  // Embedded payload never contains raw "</script" and parses back identically.
  const dataMatch = /<script id="conso-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(dataMatch, 'embedded JSON block present');
  assert.doesNotMatch(dataMatch[1], /<\/script/i);
  assert.deepEqual(JSON.parse(dataMatch[1]), tables);
});

test('buildStandaloneHtml: JS bundle executes and loads embedded tables without calling fetch()', async () => {
  const tables = {
    reglages: [{ jour: 'dimanche', heureUTC: '10:00', fuseau: 'UTC', timeZone: 'Europe/Paris' }],
    jours: [{ jour: '2026-12-20', cout: 2.5, totalJetons: 5000, appels: 3 }],
  };
  const html = buildStandaloneHtml({ pageDir: PAGE, tables, version: '0.17.0' });
  const dataText = /<script id="conso-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html)[1];
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  // 0 = theme-init.js, 1 = d3.v7.min.js, 2 = app bundle
  assert.equal(scripts.length, 3);

  let fetchCalled = false;
  const noopEl = () => ({
    hidden: false,
    dataset: {},
    style: { setProperty() {} },
    classList: { toggle() {}, add() {}, remove() {} },
    setAttribute() {},
    getAttribute: () => null,
    removeAttribute() {},
    addEventListener() {},
    replaceChildren() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ width: 800, height: 40, top: 0 }),
    hasChildNodes: () => false,
  });
  const doc = {
    readyState: 'loading',
    documentElement: noopEl(),
    head: noopEl(),
    body: noopEl(),
    addEventListener() {},
    getElementById: id => (id === 'conso-data' ? { textContent: dataText } : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: noopEl,
  };
  const win = {
    document: doc,
    addEventListener() {},
    fetch: () => { fetchCalled = true; return Promise.reject(new Error('no fetch')); },
    Intl,
    Date,
    Object,
    Array,
    Map,
    Set,
    WeakMap,
    Promise,
    Math,
    Number,
    String,
    Boolean,
    JSON,
    RegExp,
    Error,
    TypeError,
    setTimeout,
    clearTimeout,
    setInterval: () => ({ unref() {} }),
    clearInterval() {},
    console,
  };
  win.window = win;
  win.globalThis = win;

  // Verifies that the module registry (including tables.js <-> charts-trends.js cycles) evaluates cleanly
  // and that data.js reads #conso-data directly without touching fetch().
  const wrapped = scripts[2].replace('_req("app.js");', 'globalThis.__data = _req("data.js"); _req("app.js");');
  vm.runInNewContext(wrapped, win);
  const batch = await win.__data.loadBatch();
  assert.equal(fetchCalled, false);
  assert.equal(batch.jours.status, 'ok');
  assert.deepEqual(batch.jours.data, tables.jours);
  assert.equal(batch.reglages.status, 'ok');

  // Corrupt embedded JSON: no synchronous exception, loadBatch cleanly falls back to error status.
  const brokenDoc = { ...doc, getElementById: id => (id === 'conso-data' ? { textContent: '{corrupt' } : null) };
  win.document = brokenDoc;
  const fallback = await win.__data.loadBatch();
  assert.equal(fetchCalled, true);
  assert.ok(Object.values(fallback).every(t => t.status === 'error'));
});
