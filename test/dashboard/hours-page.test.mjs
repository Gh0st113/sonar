// Hours card drawn twice in the same frame (source then period changed): displayed dates belong
// to the second draw. The deferred sync of the first draw used to overwrite them with its own.
// Run: node --test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ctx as pageCtx, state } from '../../plugin/dashboard/page/context.js';
import { LANGUAGES } from '../../plugin/dashboard/page/glossary.js';
import { VIEW_DRAWS } from '../../plugin/dashboard/page/charts-view.js';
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

    // Extreme sub-300 px fallback (inner width 180 px < 206 px): scrolls with drag and keyboard focus enabled
    const tiny = render(true, 180);
    assert.equal(tiny.svgWidth, 206);
    assert.equal(tiny.frame.tabIndex, 0);
    assert.equal(tiny.frame.getAttribute('role'), 'region');
    assert.equal(tiny.frame.getAttribute('aria-label'), 'Carte de chaleur par jour de semaine, en moyenne');
    assert.equal(typeof tiny.frame.listeners.pointerdown, 'function');
  } finally {
    globalThis.matchMedia = prevMatchMedia;
  }
});
