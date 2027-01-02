// Hours card drawn twice in the same frame (source then period changed): displayed dates belong
// to the second draw. The deferred sync of the first draw used to overwrite them with its own.
// Run: node --test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ctx as pageCtx, state } from '../../plugin/dashboard/page/context.js';
import { LANGUAGES } from '../../plugin/dashboard/page/glossary.js';
import { VIEW_DRAWS } from '../../plugin/dashboard/page/charts-view.js';
import { applyLabels, drawOne } from '../../plugin/dashboard/page/app.js';
import { labels } from '../../plugin/dashboard/page/labels.js';
import { Node, loadD3, createDocument } from './test-dom.mjs';

let beforeState, frames;
before(() => {
  state.lang = labels.lang = 'fr';
  labels.formats = LANGUAGES.fr;
  beforeState = {
    document: globalThis.document, d3: globalThis.d3, requestAnimationFrame: globalThis.requestAnimationFrame,
  };
  globalThis.document = createDocument();
  globalThis.d3 = loadD3();
  globalThis.requestAnimationFrame = f => frames.push(f);
});
after(() => Object.assign(globalThis, beforeState));

test('hours: a draw replaced before its first frame does not overwrite the next draw dates', () => {
  frames = [];
  const windowEl = new Node('span'), el = new Node('div');
  el.root = true;
  el.clientWidth = 300;
  el.closest = () => ({ querySelector: s => (s === '[data-fenetre-heures]' ? windowEl : null) });
  const draw = (first, last) => {
    const hours = [first, last].map(day => (
      { jour: day, heure: 10, modele: 'Opus 5.6', appels: 1, cout: 1, jetons: 10, sortie: 1 }));
    VIEW_DRAWS.vueHeures(el, Object.create(pageCtx, Object.getOwnPropertyDescriptors({
      source: 'claude', period: 'tout', hoursGrain: 'jours', sessionsFilter: { model: '' },
      firstDay: () => first, lastDay: () => last,
      table: name => (name === 'heures' ? { status: 'ok', data: hours } : { status: 'error', data: [] }),
    })));
  };
  draw('2026-01-05', '2026-04-20');
  const pending = frames;
  frames = [];
  draw('2026-09-01', '2026-12-10');
  // Run the stale draw last: that is the order that showed outdated dates
  for (const frame of [...frames, ...pending]) frame();
  assert.match(windowEl.textContent, /déc/);
  assert.doesNotMatch(windowEl.textContent, /avr/);
});

test('typical week (#139): compact hour axis below 284 px keeps all 7 days visible without hiding Monday', () => {
  const prevMatchMedia = globalThis.matchMedia;
  const hours = [
    { jour: '2026-11-16', heure: 10, modele: 'Opus 5.6', appels: 2, cout: 4, jetons: 40, sortie: 5 },
    { jour: '2026-11-22', heure: 18, modele: 'Opus 5.6', appels: 1, cout: 2, jetons: 20, sortie: 2 },
  ];
  const ctx = Object.create(pageCtx, Object.getOwnPropertyDescriptors({
    source: 'claude', period: 'tout', hoursGrain: 'jours', sessionsFilter: { model: '' },
    firstDay: () => '2026-11-16', lastDay: () => '2026-11-22',
    table: name => (name === 'heures' ? { status: 'ok', data: hours } : { status: 'error', data: [] }),
  }));
  const render = (standalone, clientWidth) => {
    frames = [];
    globalThis.matchMedia = () => ({ matches: standalone });
    const el = new Node('div');
    el.root = true;
    el.clientWidth = clientWidth;
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', 'Carte de chaleur par jour de semaine, en moyenne');
    VIEW_DRAWS.vueSemaine(el, ctx);
    for (const frame of frames) frame();
    const nodes = el.all();
    return {
      el,
      frame: el.querySelector('.cc-defil'),
      svgWidth: Number(el.querySelector('svg').getAttribute('width')),
      periods: nodes.filter(n => n.getAttribute('class') === 'cc-vue-fort'),
      ticks: nodes.filter(n => n.getAttribute('class') === 'cc-heures-tick'),
      days: nodes.filter(n => n.tagName === 'text' && ['lun', 'dim'].includes(n.textContent)),
    };
  };
  try {
    // Above 760 px: shares left heat-map axis (no period words or hour ticks of its own)
    const desktop = render(false, 252);
    assert.equal(desktop.periods.length, 0);
    assert.equal(desktop.ticks.length, 0);
    assert.equal(desktop.svgWidth, 252);

    // 392-760 px (inner width >= 284 px): standalone with both period names and hour ticks, no scroll
    const wideMobile = render(true, 320);
    assert.equal(wideMobile.periods.length, 4);
    assert.equal(wideMobile.ticks.length, 12);
    assert.equal(wideMobile.svgWidth, 320);

    // 360 px phone (inner width 252 px < 284 px): drops redundant period words, keeps 12 hour ticks, fits all 7 days
    const narrowPhone = render(true, 252);
    assert.equal(narrowPhone.periods.length, 0);
    assert.equal(narrowPhone.ticks.length, 12);
    assert.equal(narrowPhone.svgWidth, 252);
    assert.equal(narrowPhone.frame.tabIndex, undefined);
    assert.equal(narrowPhone.days.length, 2);
    assert.ok(Number(narrowPhone.days[0].getAttribute('x')) > 38, 'Monday sits clear of the 38 px hour axis');

    // Extreme sub-300 px fallback (inner width 180 px < 206 px): scrolls with drag and keyboard focus enabled,
    // switching outer role="img" to "group" so .cc-defil[tabindex="0"] is not trapped under childrenArePresentational
    const tiny = render(true, 180);
    assert.equal(tiny.svgWidth, 206);
    assert.equal(tiny.el.getAttribute('role'), 'group');
    assert.equal(tiny.frame.tabIndex, 0);
    assert.equal(tiny.frame.getAttribute('role'), 'region');
    assert.equal(tiny.frame.getAttribute('aria-label'), 'Carte de chaleur par jour de semaine, en moyenne');
    assert.equal(typeof tiny.frame.listeners.pointerdown, 'function');
  } finally {
    globalThis.matchMedia = prevMatchMedia;
  }
});

test('hours overview (#139): non-scrolling strip has no slider role, scrolling track exposes ARIA slider', () => {
  const makeHours = (first, last) => [first, last].map(day => (
    { jour: day, heure: 14, modele: 'Opus 5.6', appels: 2, cout: 3, jetons: 30, sortie: 4 }
  ));
  const renderHours = (first, last, clientWidth) => {
    frames = [];
    const block = new Node('div'), el = new Node('div');
    const windowEl = new Node('p'), overviewEl = new Node('div'), scaleEl = new Node('div');
    block.className = 'cc-heures-bloc';
    block.root = true;
    windowEl.setAttribute('data-fenetre-heures', '');
    overviewEl.setAttribute('data-apercu-heures', '');
    overviewEl.setAttribute('role', 'group');
    overviewEl.setAttribute('aria-label', 'Vue d’ensemble de la période');
    scaleEl.setAttribute('data-echelle-grille', '');
    el.clientWidth = clientWidth;
    block.append(windowEl, el, overviewEl, scaleEl);
    const hours = makeHours(first, last);
    VIEW_DRAWS.vueHeures(el, Object.create(pageCtx, Object.getOwnPropertyDescriptors({
      source: 'claude', period: 'tout', hoursGrain: 'jours', sessionsFilter: { model: '' },
      firstDay: () => first, lastDay: () => last,
      table: name => (name === 'heures' ? { status: 'ok', data: hours } : { status: 'error', data: [] }),
    })));
    const frame = el.querySelector('.cc-defil');
    const svgWidth = Number(el.querySelector('svg').getAttribute('width'));
    frame.clientWidth = clientWidth;
    frame.scrollWidth = svgWidth;
    for (const f of frames) f();
    return { overviewEl, track: overviewEl.querySelector('.cc-heures-apercu-piste'), frame };
  };

  // 1) Short 10-day history in 600 px card (wide === false): group label has no "click or drag", track is inert
  const fixed = renderHours('2026-11-10', '2026-11-19', 600);
  assert.equal(fixed.overviewEl.hidden, false);
  assert.equal(fixed.overviewEl.getAttribute('aria-label'), 'Vue d’ensemble de la période');
  assert.doesNotMatch(fixed.overviewEl.textContent, /cliquer ou glisser/);
  assert.equal(fixed.track.tabIndex, undefined);
  assert.equal(fixed.track.getAttribute('role'), null);
  assert.equal(fixed.track.getAttribute('aria-label'), null);

  // 2) Long 90-day history in 300 px card (wide === true): track is an accessible horizontal slider synced on move
  const wide = renderHours('2026-09-01', '2026-11-29', 300);
  assert.equal(wide.track.tabIndex, 0);
  assert.equal(wide.track.getAttribute('role'), 'slider');
  assert.equal(wide.track.getAttribute('aria-label'), 'Déplacer la fenêtre visible sur la période');
  assert.equal(wide.track.getAttribute('aria-orientation'), 'horizontal');
  assert.equal(wide.track.getAttribute('aria-valuemin'), '0');
  assert.equal(wide.track.getAttribute('aria-valuemax'), '100');
  assert.equal(wide.track.getAttribute('aria-valuenow'), '100');
  assert.match(wide.track.getAttribute('aria-valuetext'), /nov\./);

  wide.track.listeners.keydown({ key: 'Home', preventDefault() {} });
  assert.equal(wide.frame.scrollLeft, 0);
  assert.equal(wide.track.getAttribute('aria-valuenow'), '0');
  assert.match(wide.track.getAttribute('aria-valuetext'), /sept\./);

  wide.track.listeners.keydown({ key: 'ArrowUp', preventDefault() {} });
  assert.ok(wide.frame.scrollLeft > 0);
  const afterStep = Number(wide.track.getAttribute('aria-valuenow'));
  assert.ok(afterStep > 0 && afterStep < 100);

  wide.track.listeners.keydown({ key: 'PageUp', preventDefault() {} });
  assert.ok(Number(wide.track.getAttribute('aria-valuenow')) > afterStep);

  wide.track.listeners.keydown({ key: 'End', preventDefault() {} });
  assert.equal(wide.track.getAttribute('aria-valuenow'), '100');

  wide.track.listeners.keydown({ key: 'PageDown', preventDefault() {} });
  const afterPageDown = Number(wide.track.getAttribute('aria-valuenow'));
  assert.ok(afterPageDown < 100);

  wide.track.listeners.keydown({ key: 'ArrowDown', preventDefault() {} });
  assert.ok(Number(wide.track.getAttribute('aria-valuenow')) < afterPageDown);

  // Live language switch via applyLabels() translates the slider track's data-t-aria="vue.apercuPiste.aria"
  const prevDoc = globalThis.document;
  const prevLang = state.lang;
  globalThis.document = {
    ...prevDoc,
    querySelector: () => null,
    querySelectorAll: sel => (sel === '[data-t-aria]' ? [wide.track] : []),
  };
  try {
    state.lang = labels.lang = 'en';
    labels.formats = LANGUAGES.en;
    applyLabels();
    assert.equal(wide.track.getAttribute('aria-label'), 'Move the visible window across the period');
  } finally {
    globalThis.document = prevDoc;
    state.lang = labels.lang = prevLang;
    labels.formats = LANGUAGES[prevLang];
  }
});

test('typical week (#139): drawOne clears prior [data-absent] suffix before copying aria-label to .cc-defil', () => {
  const prevMatchMedia = globalThis.matchMedia;
  const prevDoc = globalThis.document;
  const prevLoaded = state.loaded;
  const prevTables = state.tables;
  const prevPeriod = state.period;
  const prevFirst = state.firstDay;
  const prevLast = state.lastDay;
  const baseLabel = 'Carte de chaleur par jour de semaine, en moyenne';
  const el = new Node('div');
  el.root = true;
  el.clientWidth = 180;
  el.setAttribute('data-draw', 'vueSemaine');
  el.setAttribute('role', 'img');
  el.setAttribute('data-t-aria', 'vue.semaine.aria');
  el.setAttribute('aria-label', baseLabel);
  globalThis.matchMedia = () => ({ matches: true });
  globalThis.document = {
    ...prevDoc,
    querySelectorAll: sel => (sel === '[data-draw="vueSemaine"]' ? [el] : []),
  };
  try {
    frames = [];
    state.loaded = true;
    state.period = 'tout';
    state.firstDay = '2026-11-16';
    state.lastDay = '2026-11-22';
    state.tables = { heures: { status: 'ok', data: [] } };
    drawOne('vueSemaine');
    assert.equal(el.getAttribute('role'), 'img');
    assert.equal(el.getAttribute('aria-label'), `${baseLabel} — Aucune donnée à afficher`);

    // Data arrives: .cc-defil receives the clean unsuffixed base label and outer role switches to "group"
    state.tables = {
      heures: {
        status: 'ok',
        data: [{ jour: '2026-11-16', heure: 10, modele: 'Opus 5.6', appels: 2, cout: 4, jetons: 40, sortie: 5 }],
      },
    };
    drawOne('vueSemaine');
    for (const f of frames) f();
    assert.equal(el.getAttribute('role'), 'group');
    assert.equal(el.getAttribute('aria-label'), baseLabel);
    assert.equal(el.querySelector('.cc-defil').getAttribute('aria-label'), baseLabel);

    // Wide viewport again: outer role returns to "img"
    el.clientWidth = 320;
    frames = [];
    drawOne('vueSemaine');
    assert.equal(el.getAttribute('role'), 'img');
  } finally {
    globalThis.matchMedia = prevMatchMedia;
    globalThis.document = prevDoc;
    state.loaded = prevLoaded;
    state.tables = prevTables;
    state.period = prevPeriod;
    state.firstDay = prevFirst;
    state.lastDay = prevLast;
  }
});

test('missing hours summary (#139): suggests Refresh only when conso-local-api is present', () => {
  const prevDoc = globalThis.document;
  const prevLang = state.lang;
  const read = (lang, localServer) => {
    state.lang = labels.lang = lang;
    labels.formats = LANGUAGES[lang];
    globalThis.document = {
      ...prevDoc,
      head: localServer ? { querySelector: s => (s.includes('conso-local-api') ? {} : null) } : undefined,
    };
    const el = new Node('p');
    VIEW_DRAWS.vueResumeHeures(el, Object.create(pageCtx, Object.getOwnPropertyDescriptors({
      lang, table: () => ({ status: 'missing', data: [] }),
    })));
    return el.textContent;
  };
  try {
    assert.equal(
      read('fr', false),
      'Données par heure absentes de cet export : lancez /sonar tableau ou conso-tokens update.',
    );
    assert.equal(
      read('en', false),
      'No hourly data in this export: run /sonar dashboard or conso-tokens update.',
    );
    assert.equal(
      read('fr', true),
      'Données par heure absentes de cet export : cliquez sur Actualiser ou lancez conso-tokens update.',
    );
    assert.equal(
      read('en', true),
      'No hourly data in this export: click Refresh or run conso-tokens update.',
    );
  } finally {
    globalThis.document = prevDoc;
    state.lang = labels.lang = prevLang;
    labels.formats = LANGUAGES[prevLang];
  }
});
