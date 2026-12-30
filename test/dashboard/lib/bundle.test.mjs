// Tests du générateur dashboard.html autonome (lib/bundle.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { construireHtmlAutonome } from '../../../plugin/dashboard/lib/bundle.mjs';

const PAGE = fileURLToPath(new URL('../../../plugin/dashboard/page', import.meta.url));

test('construireHtmlAutonome : un seul fichier sans dépendance externe, JSON échappé et version injectée', () => {
  const tables = {
    reglages: [{ jour: 'dimanche', heureUTC: '10:00', fuseau: 'UTC', timeZone: 'Europe/Paris' }],
    jours: [{ jour: '2026-12-20', cout: 1.5, totalJetons: 1000, appels: 2 }],
    projets: [{ jour: '2026-12-20', projet: 'test</script><img onerror=alert(1)>', cout: 1.5, totalJetons: 1000 }],
  };
  const html = construireHtmlAutonome({ dossierPage: PAGE, tables, version: '0.17.0' });

  assert.ok(html.startsWith('<!doctype html>'));
  assert.doesNotMatch(html, /<link\s+rel="stylesheet"\s+href="theme\.css"/i);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.match(html, /<meta name="conso-version" content="0\.17\.0">/);
  assert.doesNotMatch(html, /<meta name="conso-local-api"/i, 'sans serveur local, Actualiser reste caché');

  // Le payload embarqué ne contient jamais de « </script » brut et se relit à l'identique.
  const dataMatch = /<script id="conso-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(dataMatch, 'bloc JSON embarqué présent');
  assert.doesNotMatch(dataMatch[1], /<\/script/i);
  assert.deepEqual(JSON.parse(dataMatch[1]), tables);
});

test('construireHtmlAutonome : le bundle JS s\'exécute et charge les tables embarquées sans fetch()', async () => {
  const tables = {
    reglages: [{ jour: 'dimanche', heureUTC: '10:00', fuseau: 'UTC', timeZone: 'Europe/Paris' }],
    jours: [{ jour: '2026-12-20', cout: 2.5, totalJetons: 5000, appels: 3 }],
  };
  const html = construireHtmlAutonome({ dossierPage: PAGE, tables, version: '0.17.0' });
  const dataText = /<script id="conso-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html)[1];
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  // 0 = theme-init.js, 1 = d3.v7.min.js, 2 = app bundle
  assert.equal(scripts.length, 3);

  let fetchAppele = false;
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
    fetch: () => { fetchAppele = true; return Promise.reject(new Error('no fetch')); },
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

  // Vérifie que le registre de modules (cycles tableaux.js ↔ graphiques-tendances.js inclus) s'évalue sans erreur
  // et que donnees.js lit directement #conso-data sans toucher à fetch().
  const wrapped = scripts[2].replace('_req("app.js");', 'globalThis.__donnees = _req("donnees.js"); _req("app.js");');
  vm.runInNewContext(wrapped, win);
  const lot = await win.__donnees.chargerLot();
  assert.equal(fetchAppele, false);
  assert.equal(lot.jours.status, 'ok');
  assert.deepEqual(lot.jours.data, tables.jours);
  assert.equal(lot.reglages.status, 'ok');

  // JSON embarqué abîmé : pas d'exception synchrone, chargerLot retombe proprement sur l'état d'erreur.
  const docAbime = { ...doc, getElementById: id => (id === 'conso-data' ? { textContent: '{corrompu' } : null) };
  win.document = docAbime;
  const repli = await win.__donnees.chargerLot();
  assert.equal(fetchAppele, true);
  assert.ok(Object.values(repli).every(t => t.status === 'error'));
});
