// Declared resets on the trends chart: every grain (days, weeks, months) must show them, in the
// drawing, legend or tooltip. The 0.10.0 refactor had made them disappear from the default view without
// failing any test: here real D3 draws into a minimal DOM.
// Run: node --test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { claudeView } from '../../plugin/dashboard/page/claude.js';
import { ctx as pageCtx, state } from '../../plugin/dashboard/page/context.js';
import { LANGUAGES } from '../../plugin/dashboard/page/glossary.js';
import { lastDataDay, firstDataDay } from '../../plugin/dashboard/page/data.js';
import { drawCap } from '../../plugin/dashboard/page/charts-caps.js';
import { drawTrends, drawTrendsLegend } from '../../plugin/dashboard/page/charts-trends.js';
import { labels } from '../../plugin/dashboard/page/labels.js';
import { Node, loadD3, createDocument, belowDate } from './test-dom.mjs';

const LEGENDS = ['cycle', 'precis', 'fable', 'complet', 'semaine'].map(name => `cc-reset-${name}`);
let beforeState, legend;
before(() => {
  // The page follows the system locale (English on GitHub): expected phrases here are in French
  state.lang = labels.lang = 'fr';
  labels.formats = LANGUAGES.fr;
  beforeState = {
    document: globalThis.document, d3: globalThis.d3, requestAnimationFrame: globalThis.requestAnimationFrame,
  };
  globalThis.requestAnimationFrame = () => {}; // scrolling of long periods: nothing to check here
  legend = new Node('div');
  globalThis.document = createDocument(s => {
    if (s === '#legJours') return [legend];
    return s.startsWith('#legJours ') ? legend.querySelectorAll(s.slice(10)) : [];
  });
  globalThis.d3 = loadD3();
});
after(() => Object.assign(globalThis, beforeState));

const ok = data => ({ status: 'ok', data });
const detail = (jour, semaine) => ({
  jour, semaine, modele: 'Opus 5.6', appels: 1, cout: 10, jetons: 100, entree: 5, ecritureCache: 5, lectureCache: 80,
  sortie: 10, sansTarif: false,
});
// Default cycle (Sunday 10:00 UTC). Nov 30 23:30 UTC = Dec 1 00:30 in Paris.
const RESETS = [
  { quand: '2026-11-18T17:20', type: 'all', note: 'bouton', semaine: '2026-11-15' },
  { quand: '2026-11-19T12:00', type: 'fable', note: '', semaine: '2026-11-15' },
  { quand: '2026-11-30T23:30', type: 'hebdo', note: 'nuit', semaine: '2026-11-29' },
];
// Expected X in a 1000 px frame with 54 and 22 margins: column index plus fraction of a column
const xPos = (index, fraction, count) => 54 + (index + fraction) * (1000 - 54 - 22) / count;
const close = (node, name, expected) => {
  const actual = Number(node.getAttribute(name));
  assert.ok(Math.abs(actual - expected) < 1e-6, `${name}: ${actual} instead of ${expected}`);
};
function draw(grain, {
  resets = RESETS, source = 'claude', older = [], width = 1000, model = '', days = [],
} = {}) {
  legend.replaceChildren(...LEGENDS.map(cls => {
    const n = new Node('span');
    n.className = cls;
    n.hidden = true;
    return n;
  }));
  const tables = claudeView({
    details: ok([...older, detail('2026-11-16', '2026-11-15'), detail('2026-11-18', '2026-11-15'),
      detail('2026-11-24', '2026-11-22'), detail('2026-12-02', '2026-11-29')]),
    jours: ok(days), sessions: ok([]), resets: ok(resets),
    semaines: ok(['2026-11-15', '2026-11-22', '2026-11-29'].map(debut => (
      { debut, manque: debut === '2026-11-29' ? 'journaux absents' : '' }))),
    mois: ok(['2026-11', '2026-12'].map(mois => ({ mois, manque: '' }))),
  });
  const ctx = Object.create(pageCtx, Object.getOwnPropertyDescriptors({
    source, grain, period: 'tout', sessionsFilter: { model },
    firstDay: () => firstDataDay(tables), lastDay: () => lastDataDay(tables),
    table: name => tables[name] ?? { status: 'error', data: [] },
  }));
  const el = new Node('div');
  el.clientWidth = width;
  drawTrends(el, ctx);
  const nodes = el.all();
  const hover = i => {
    const zones = nodes.filter(n => n.listeners.pointermove);
    zones[i].listeners.pointermove.call(zones[i], {});
    return el.querySelector('.cc-tip').textContent;
  };
  return {
    nodes, hover, marks: nodes.filter(n => n.tagName === 'text' && n.textContent.startsWith('↺')),
    lines: nodes.filter(n => n.tagName === 'line' && n.getAttribute('stroke') === 'var(--color-fg)'),
    legends: legend.children.filter(n => !n.hidden).map(n => n.className),
  };
}

test('days: one line per declared reset, in front of the bars and in foreground color', () => {
  const { nodes, lines, marks, legends, hover } = draw('jours');
  assert.deepEqual(lines.map(l => [l.getAttribute('stroke-width'), l.getAttribute('stroke-dasharray')]).sort(),
    [['1.5', '6 3'], ['1.5', null], ['3', null]].sort());
  const lastBar = nodes.findLastIndex(n => n.tagName === 'path' && /^M.*Q.*Z$/.test(n.getAttribute('d') ?? ''));
  assert.ok(lastBar > 0);
  for (const line of lines) assert.ok(nodes.indexOf(line) > lastBar, 'line hidden behind a bar');
  // Nov 16 to Dec 2: 17 days. In Paris: Nov 18 18:20, and Dec 1 00:30 (previous day in UTC)
  const line = (width, dash) => lines.find(l => (
    l.getAttribute('stroke-width') === width && l.getAttribute('stroke-dasharray') === dash));
  close(line('3', null), 'x1', xPos(2, (18 + 20 / 60) / 24, 17));
  close(line('1.5', null), 'x1', xPos(15, 0.5 / 24, 17));
  assert.equal(marks.length, 0);
  assert.deepEqual(legends, ['cc-reset-cycle', 'cc-reset-precis', 'cc-reset-fable', 'cc-reset-complet']);
  assert.match(hover(2), /reset complet déclaré à 18:20 \(bouton\)/);
  // Same day with both cycle reset (Sunday Nov 29 11:00) and declared reset (14:30): uniform HH:MM in French (#139)
  const sunday = draw('jours', {
    resets: [{ quand: '2026-11-29T13:30', type: 'hebdo', note: '', semaine: '2026-11-29' }],
  });
  assert.match(sunday.hover(13), /\(remise à zéro à 11:00\) ; reset hebdo déclaré à 14:30/);
});

test('days: today has its outline and label, above reset lines and inside the frame', t => {
  const inProgress = nodes => ({
    outline: nodes.filter(n => n.getAttribute('class') === 'cc-en-cours'),
    label: nodes.filter(n => n.tagName === 'text' && n.textContent === 'en cours'),
  });
  // Last day of data: Dec 2
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-02T15:00:00Z') });
  for (const source of ['claude', 'antigravity']) {
    const { nodes } = draw('jours', { source }), { outline, label } = inProgress(nodes);
    assert.deepEqual([outline.length, label.length], [1, 1], source);
    close(outline[0], 'x', xPos(16, 0.5, 17) - 16);
    close(label[0], 'x', xPos(16, 0.5, 17));
    const topLines = Math.min(...nodes.filter(n => n.tagName === 'line' && n.getAttribute('stroke-width'))
      .map(n => Number(n.getAttribute('y1'))));
    const y = Number(label[0].getAttribute('y'));
    assert.ok(y >= 12 && y <= Number(outline[0].getAttribute('y')) - 4, `${source}: label at ${y}`);
    if (source === 'claude') assert.ok(y <= topLines - 8, `label at ${y}, lines from ${topLines}`);
    // "incomplète" stays reserved for weeks and months
    assert.ok(!nodes.some(n => n.tagName === 'text' && n.textContent === 'incomplète'));
  }
  // 91 days: 10 px columns, outline without touching neighbor; centered on bar, the word would overflow the frame
  const quarter = inProgress(draw('jours', { older: [detail('2026-09-03', '2026-08-30')] }).nodes);
  assert.ok(Number(quarter.outline[0].getAttribute('x')) >= xPos(90, 0, 91));
  close(quarter.label[0], 'x', 1000);
  assert.equal(quarter.label[0].getAttribute('text-anchor'), 'end');
  // Phone, then two years: 5 px bars, outline and label still shown
  for (const options of [{ width: 316, older: [detail('2026-11-03', '2026-11-01')] },
    { older: [detail('2024-12-02', '2024-12-01')] }]) {
    const { outline, label } = inProgress(draw('jours', options).nodes);
    assert.deepEqual([outline.length, label.length], [1, 1]);
  }
  // Unpriced model today at the top of the scale: its marker raises the outline, label stays above
  const unpriced = { ...detail('2026-12-02', '2026-11-29'), modele: 'Inconnu 1', cout: 0, sansTarif: true };
  const { nodes } = draw('jours', { older: [unpriced] }), noPrice = inProgress(nodes);
  assert.equal(nodes.filter(n => n.getAttribute('class') === 'cc-vue-inconnu').length, 1);
  assert.ok(Number(noPrice.label[0].getAttribute('y')) <= Number(noPrice.outline[0].getAttribute('y')) - 4);
  // Selected model with no reply today: neither empty outline nor label
  const haiku = { ...detail('2026-11-17', '2026-11-15'), modele: 'Haiku 5.5' };
  const filtered = inProgress(draw('jours', { older: [haiku], model: 'Haiku 5.5' }).nodes);
  assert.deepEqual([filtered.outline.length, filtered.label.length], [0, 0], 'no reply today');
  t.mock.timers.setTime(Date.parse('2026-12-03T15:00:00Z'));
  const { outline, label } = inProgress(draw('jours').nodes);
  assert.deepEqual([outline.length, label.length], [0, 0], 'data ended yesterday');
});

test('days without logs: orange band, without the "incomplète" label of weeks and months', () => {
  const { nodes } = draw('jours', { days: [{ jour: '2026-11-17', manque: 'journaux absents' }] });
  const bands = nodes.filter(n => n.tagName === 'rect' && n.getAttribute('fill') === 'var(--color-warn)');
  assert.equal(bands.length, 1);
  close(bands[0], 'x', xPos(1, 0, 17));
  assert.ok(!nodes.some(n => n.tagName === 'text' && n.textContent === 'incomplète'));
});

test('weeks: one ↺ mark per cut week, legend and detail on hover', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-02T15:00:00Z'));
  const { nodes, lines, marks, legends, hover } = draw('semaines');
  assert.deepEqual(marks.map(m => m.textContent), ['↺×2', '↺'], 'two resets in the same week: one mark');
  close(marks[0], 'x', xPos(0, 0.5, 3));
  close(marks[1], 'x', xPos(2, 0.5, 3));
  belowDate(nodes, marks);
  assert.equal(lines.length, 0);
  assert.deepEqual(legends, ['cc-reset-semaine']);
  assert.match(hover(0), /reset complet déclaré.*18 novembre à 18:20 \(bouton\)/);
  assert.match(hover(0), /reset Fable déclaré.*19 novembre à 13:00/);
  assert.doesNotMatch(hover(1), /déclaré/);
  assert.match(hover(2), /reset hebdo déclaré.*1er décembre à 00:30 \(nuit\)/);
});

test('a reset declared in advance does not show before its time: no mark, count or tooltip', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-18T20:00:00Z'));
  const { marks, hover } = draw('semaines');
  assert.deepEqual(marks.map(m => m.textContent), ['↺']);
  assert.match(hover(0), /reset complet déclaré/);
  assert.doesNotMatch(hover(0), /reset Fable déclaré/);
  assert.doesNotMatch(hover(2), /déclaré/);
  assert.equal(draw('jours').lines.length, 1);
});

test('months: no mark, reset is shown on hover of the Paris month it falls in', () => {
  const { lines, marks, legends, hover } = draw('mois');
  assert.deepEqual([lines.length, marks.length, legends], [0, 0, []]);
  assert.match(hover(0), /reset complet déclaré.*reset Fable déclaré/);
  assert.doesNotMatch(hover(0), /reset hebdo déclaré/);
  assert.match(hover(1), /reset hebdo déclaré/);
});

test('legacy form without time: shown on its week, only known date; nothing for Antigravity', () => {
  const resets = [{ quand: '', type: 'hebdo', note: 'mardi soir', semaine: '2026-11-22' }];
  const weeks = draw('semaines', { resets });
  assert.equal(weeks.marks.length, 1);
  assert.match(weeks.hover(1), /reset hebdo déclaré.*mardi soir/);
  assert.equal(draw('jours', { resets }).lines.length, 0);
  assert.doesNotMatch(draw('mois', { resets }).hover(0), /déclaré/);
  const antigravity = draw('semaines', { source: 'antigravity' });
  assert.deepEqual([antigravity.marks.length, antigravity.legends], [0, []]);
});

test('weekly cap, cut week: one bar and one cap per counter, inside the week band', () => {
  const counter = fields => ({
    semaine: '2026-11-22', etat: 'pasAtteint', pct: 50, enCours: false, promo: null, consomme: 90, plafond: 180,
    horsEstime: null, pctFin: 50, borneBasse: null, forfait: 'Pro', indicatifA: null, coutCredits: 0, ...fields,
  });
  const part = (debutPartie, fields) => counter({ debutPartie, ...fields });
  const parts = [
    part('2026-11-22T10:00', { etat: 'atteint', plafond: 120, horsEstime: 25, pctFin: 100 }),
    part('2026-11-25T12:00', { consomme: 60, plafond: 200, promo: 'pure', multiplicateur: 2 }),
    part('2026-11-27T12:00', { consomme: 10, plafond: null, borneBasse: 90, pct: null, pctFin: null }),
  ];
  const plot = (n, clientWidth) => {
    const cut = counter({
      consomme: 160, plafond: 120, coupeePremier: parts[1].debutPartie, coupeeDepuis: '2026-11-22T10:00',
      parties: parts.slice(0, n),
    });
    const tables = {
      plafondsHebdo: ok([counter({ semaine: '2026-11-15' }), cut]), forfaits: ok([]), promotions: ok([]),
    };
    const ctx = Object.create(pageCtx, Object.getOwnPropertyDescriptors({
      period: 'tout', lastDay: () => '2026-12-05', table: name => tables[name] ?? { status: 'error', data: [] },
    }));
    const el = new Node('div');
    if (clientWidth) Object.defineProperty(el, 'clientWidth', { value: clientWidth });
    drawCap(el, ctx);
    const nodes = el.all(), find = (tag, pred) => nodes.filter(x => x.tagName === tag && pred(x));
    const num = (x, name) => Number(x.getAttribute(name));
    return {
      bars: find('rect', x => x.getAttribute('fill') === 'var(--cc-serie-0)'), dots: find('circle', () => true),
      amounts: find('text', x => x.getAttribute('text-anchor') === 'middle' && /\$/.test(x.textContent))
        .map(x => x.textContent.replace(/\s/g, ' ')),
      promos: find('rect', x => x.getAttribute('fill-opacity') === '0.14').length,
      band: find('rect', x => x.getAttribute('data-semaine') === '2026-11-22')[0],
      mark: find('text', x => x.textContent.startsWith('↺'))[0], num,
    };
  };
  const { bars, dots, amounts, promos, band, mark, num } = plot(2);
  assert.equal(bars.length, 3);
  assert.deepEqual(amounts, ['180 $', '120 $', '200 $']);
  // Two halves of the band, one dot centered in each
  const start = num(band, 'x'), width = num(band, 'width');
  for (const [i, share] of [[1, 0.25], [2, 0.75]]) {
    assert.ok(Math.abs(num(dots[i], 'cx') - (start + width * share)) < 0.01);
    assert.ok(Math.abs(num(bars[i], 'x') + num(bars[i], 'width') / 2 - num(dots[i], 'cx')) < 0.01);
  }
  assert.equal(promos, 1, 'promotion on second part only');
  // ↺ centered in the week, with reset count starting at two
  assert.deepEqual([mark, plot(3).mark].map(m => m.textContent), ['↺', '↺×2']);
  assert.ok(Math.abs(num(mark, 'x') - (start + width / 2)) < 0.01);
  // Three counters, last without cap; narrow band: only the last known cap label
  const narrow = plot(3, 150);
  assert.deepEqual([narrow.bars.length, narrow.dots.length, narrow.amounts], [4, 3, ['180 $', '200 $']]);
  assert.ok(narrow.bars.every(b => narrow.num(b, 'width') >= 1));
});

test('weekly cap: ↺ below the date only for weeks with a reset', () => {
  const row = (semaine, fields) => ({
    semaine, etat: 'pasAtteint', consomme: 100, plafond: 200, pct: 50, coupeePremier: null, coupeeDepuis: null,
    ...fields,
  });
  const tables = {
    plafondsHebdo: ok([
      row('2026-11-15', { consomme: 300, coupeePremier: '2026-11-18T17:20', coupeeDepuis: '2026-11-15T10:00' }),
      row('2026-11-22'), row('2026-11-29', { etat: 'reset', plafond: null, resetNote: 'nuit' }),
    ]),
    forfaits: ok([]), promotions: ok([]),
  };
  const ctx = Object.create(pageCtx, Object.getOwnPropertyDescriptors({
    period: 'tout', lastDay: () => '2026-12-05', table: name => tables[name] ?? { status: 'error', data: [] },
  }));
  const el = new Node('div');
  drawCap(el, ctx);
  const nodes = el.all(), marks = nodes.filter(n => n.textContent === '↺' && n.tagName === 'text');
  assert.equal(marks.length, 2);
  const circle = nodes.find(n => n.tagName === 'circle');
  assert.equal(marks[0].getAttribute('x'), circle.getAttribute('cx'));
  belowDate(nodes, marks);
});

test('trends: model legend sits below subtitle (outside .cc-titre) and empty legend rows are hidden (#139)', () => {
  const html = readFileSync(new URL('../../plugin/dashboard/page/index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../../plugin/dashboard/page/theme.css', import.meta.url), 'utf8');
  const start = html.indexOf('<section class="cc-card" id="tendances">');
  const card = html.slice(start, html.indexOf('</section>', start));
  const header = card.slice(card.indexOf('<div class="cc-titre">'), card.indexOf('<p class="cc-muted"'));
  assert.doesNotMatch(header, /vueLegende/, 'a legend inside .cc-titre pushes .cc-ctrl down when the title grows');
  assert.ok(header.includes('data-draw="vueTitreTendances"') && header.includes('class="cc-ctrl"'));
  const iSubtitle = card.indexOf('data-draw="vueSousTitreTendances"');
  const iLegend = card.indexOf('data-draw="vueLegende"');
  const iResets = card.indexOf('id="legJours"');
  const iChart = card.indexOf('data-draw="vueTendances"');
  assert.ok(iSubtitle < iLegend && iLegend < iResets && iResets < iChart);
  assert.doesNotMatch(html, /cc-vue-legende/);
  assert.doesNotMatch(css, /cc-vue-legende/);

  draw('jours');
  assert.equal(legend.hidden, false);
  draw('mois');
  assert.equal(legend.hidden, true);
  draw('semaines', { resets: [] });
  assert.equal(legend.hidden, true);
  draw('jours', { source: 'antigravity' });
  assert.equal(legend.hidden, true);

  const tables = claudeView({
    details: ok([detail('2026-11-16', '2026-11-15')]),
    jours: ok([]), sessions: ok([]), resets: ok([]),
    semaines: ok([{ debut: '2026-11-15', manque: '' }]),
    mois: ok([{ mois: '2026-11', manque: '' }]),
  });
  const ctxFor = model => Object.create(pageCtx, Object.getOwnPropertyDescriptors({
    source: 'claude', grain: 'semaines', period: 'tout', sessionsFilter: { model },
    firstDay: () => firstDataDay(tables), lastDay: () => lastDataDay(tables),
    table: name => tables[name] ?? { status: 'error', data: [] },
  }));
  const modelsNode = new Node('div');
  drawTrendsLegend(modelsNode, ctxFor(''));
  assert.equal(modelsNode.hidden, false);
  assert.equal(modelsNode.children.length, 1);
  drawTrendsLegend(modelsNode, ctxFor('Haiku 5.5'));
  assert.equal(modelsNode.hidden, true);
  assert.equal(modelsNode.children.length, 0);

  // Boundary week with activity outside selected days: chart draws the whole week, daily CSV button stays disabled
  const csvBtn = new Node('button');
  const prevQsa = globalThis.document.querySelectorAll;
  globalThis.document.querySelectorAll = s => (s === '[data-csv="vueJours"]' ? [csvBtn] : prevQsa(s));
  try {
    const boundaryCtx = Object.create(pageCtx, Object.getOwnPropertyDescriptors({
      source: 'claude', grain: 'semaines', period: '2026-11-17..2026-11-20', sessionsFilter: { model: '' },
      firstDay: () => '2026-11-15', lastDay: () => '2026-11-20',
      table: name => tables[name] ?? { status: 'error', data: [] },
    }));
    const chart = new Node('div');
    drawTrends(chart, boundaryCtx);
    assert.equal(csvBtn.disabled, true);
    drawTrends(chart, ctxFor(''));
    assert.equal(csvBtn.disabled, false);
  } finally {
    globalThis.document.querySelectorAll = prevQsa;
  }
});

test('trends (#139): week/month bar notes clear unknown-cost caps and avoid adjacent collisions', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-02T15:00:00Z') });
  // 1) In-progress week with an unpriced model at the top of the Y scale: "en cours" clears .cc-en-cours
  const unpricedTables = claudeView({
    details: ok([
      { ...detail('2026-12-02', '2026-11-29'), modele: 'Inconnu 1', cout: 0, sansTarif: true },
      detail('2026-12-02', '2026-11-29'),
    ]),
    jours: ok([]), sessions: ok([]), resets: ok([]),
    semaines: ok([{ debut: '2026-11-29', manque: '' }]),
    mois: ok([{ mois: '2026-12', manque: '' }]),
  });
  for (const grain of ['semaines', 'mois']) {
    const chart = new Node('div');
    chart.clientWidth = 420;
    const ctx = Object.create(pageCtx, Object.getOwnPropertyDescriptors({
      source: 'claude', grain, period: 'tout', sessionsFilter: { model: '' },
      firstDay: () => '2026-12-02', lastDay: () => '2026-12-02',
      table: name => unpricedTables[name] ?? { status: 'error', data: [] },
    }));
    drawTrends(chart, ctx);
    const nodes = chart.all();
    const outline = nodes.find(n => n.getAttribute('class') === 'cc-en-cours');
    const cap = nodes.find(n => n.getAttribute('class') === 'cc-vue-inconnu');
    const label = nodes.find(n => n.tagName === 'text' && n.textContent === 'en cours');
    assert.ok(outline && cap && label, grain);
    const labelY = Number(label.getAttribute('y'));
    const outlineY = Number(outline.getAttribute('y'));
    assert.ok(labelY <= outlineY - 8, `${grain}: label (${labelY}) must clear .cc-en-cours (${outlineY})`);
    assert.ok(labelY >= 10, `${grain}: label (${labelY}) must stay inside viewBox`);
  }

  // 2) Narrow 30 px week columns: contiguous missing weeks share one centered label, staggered above "en cours"
  const weekStarts = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 8, 13 + i * 7));
    return d.toISOString().slice(0, 10);
  });
  const narrowTables = claudeView({
    details: ok(weekStarts.map(w => detail(w, w))),
    jours: ok([]), sessions: ok([]), resets: ok([]),
    semaines: ok(weekStarts.map((debut, i) => ({
      debut,
      manque: i >= 6 && i <= 10 ? 'journaux absents' : '',
    }))),
    mois: ok([{ mois: '2026-09', manque: '' }, { mois: '2026-11', manque: '' }]),
  });
  const narrowChart = new Node('div');
  narrowChart.clientWidth = 320;
  const narrowCtx = Object.create(pageCtx, Object.getOwnPropertyDescriptors({
    source: 'claude', grain: 'semaines', period: 'tout', sessionsFilter: { model: '' },
    firstDay: () => weekStarts[0], lastDay: () => '2026-12-02',
    table: name => narrowTables[name] ?? { status: 'error', data: [] },
  }));
  drawTrends(narrowChart, narrowCtx);
  const narrowNodes = narrowChart.all();
  const incompletes = narrowNodes.filter(n => n.tagName === 'text' && n.textContent === 'incomplète');
  const current = narrowNodes.find(n => n.tagName === 'text' && n.textContent === 'en cours');
  assert.equal(incompletes.length, 1, 'five contiguous 30 px missing weeks merge into one centered label');

  // 3) Alternating missing / ok / missing / in-progress at 30 px: three close notes never share a Y slot
  const altTables = claudeView({
    details: ok(weekStarts.map((w, i) => ({ ...detail(w, w), cout: i === 8 ? 14 : 10 }))),
    jours: ok([]), sessions: ok([]), resets: ok([]),
    semaines: ok(weekStarts.map((debut, i) => ({
      debut,
      manque: i === 8 || i === 10 ? 'journaux absents' : '',
    }))),
    mois: ok([{ mois: '2026-09', manque: '' }, { mois: '2026-11', manque: '' }]),
  });
  const altChart = new Node('div');
  altChart.clientWidth = 320;
  const altCtx = Object.create(pageCtx, Object.getOwnPropertyDescriptors({
    source: 'claude', grain: 'semaines', period: 'tout', sessionsFilter: { model: '' },
    firstDay: () => weekStarts[0], lastDay: () => '2026-12-02',
    table: name => altTables[name] ?? { status: 'error', data: [] },
  }));
  drawTrends(altChart, altCtx);
  const altNotes = altChart.all()
    .filter(n => n.tagName === 'text' && ['incomplète', 'en cours'].includes(n.textContent))
    .map(n => ({ x: Number(n.getAttribute('x')), y: Number(n.getAttribute('y')) }));
  assert.equal(altNotes.length, 3);
  for (let i = 0; i < altNotes.length; i++) {
    assert.ok(altNotes[i].y >= 10, `note ${i} (${altNotes[i].y}) stays inside viewBox`);
    for (let j = i + 1; j < altNotes.length; j++) {
      if (Math.abs(altNotes[j].x - altNotes[i].x) < 68) {
        assert.ok(Math.abs(altNotes[j].y - altNotes[i].y) >= 13, `notes ${i} and ${j} do not overlap`);
      }
    }
  }
});
