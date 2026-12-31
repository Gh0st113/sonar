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
