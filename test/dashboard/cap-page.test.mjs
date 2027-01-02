// Plan caps on the page: weekly table (states, sorting, detail, link with chart) and scatter plots
// (axis dates, scrolling and overview strip), drawn with real D3 in a minimal DOM.
// Run: node --test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ctx as pageCtx, state } from '../../plugin/dashboard/page/context.js';
import { LANGUAGES } from '../../plugin/dashboard/page/glossary.js';
import {
  drawSlopes, drawCap, drawCap5h, drawFableCap,
} from '../../plugin/dashboard/page/charts-caps.js';
import { labels } from '../../plugin/dashboard/page/labels.js';
import {
  drawCapTable, drawFableCapTable, sortCaps,
} from '../../plugin/dashboard/page/tables.js';
import { Node, loadD3, createDocument, belowDate } from './test-dom.mjs';

let beforeState;
const setLang = code => { state.lang = labels.lang = code; labels.formats = LANGUAGES[code]; };
before(() => {
  beforeState = {
    document: globalThis.document, d3: globalThis.d3, requestAnimationFrame: globalThis.requestAnimationFrame,
  };
  globalThis.document = createDocument();
  globalThis.d3 = loadD3();
  globalThis.requestAnimationFrame = f => f();
});
beforeEach(() => { setLang('fr'); state.unit = 'usd'; });
after(() => Object.assign(globalThis, beforeState));

const ok = data => ({ status: 'ok', data });
const row = (semaine, fields) => ({
  semaine, etat: 'pasAtteint', pct: null, enCours: false, consomme: 100, consommeSortie: 1000, plafond: null,
  sortie: null, fourchetteMin: null, fourchetteMax: null, horsEstime: null, pctFin: null, coupeePremier: null,
  coupeeDepuis: null, borneBasse: null, borneBasseSortie: null, coutCredits: 0, forfait: 'Pro', promo: null, ...fields,
});
const ROWS = [
  row('2026-11-15', { consomme: 220 }),
  row('2026-11-22', { etat: 'depasse', pct: 40, consomme: 100, borneBasse: 100 }),
  row('2026-11-29', { pct: 80, consomme: 320, plafond: 250, sortie: 3_000_000, horsEstime: 8.5, pctFin: 80 }),
  row('2026-12-20', {
    etat: 'atteint', enCours: true, consomme: 450, plafond: 500, sortie: 6_000_000, fourchetteMin: 480,
    fourchetteMax: 520, horsEstime: 15.5, pctFin: 100,
    coupeePremier: '2026-12-23T23:20', coupeeDepuis: '2026-12-20T10:00',
  }),
];
const RESETS = [
  { quand: '2026-12-23T23:20', type: 'all', note: 'bouton', semaine: '2026-12-20' },
  { quand: '2026-12-21T12:00', type: 'fable', note: '', semaine: '2026-12-20' },
];
const makeCtx = (tables, fields = {}) => Object.create(pageCtx, Object.getOwnPropertyDescriptors({
  source: 'claude', period: 'tout', lastDay: () => '2026-12-24', capSort: { field: 'semaine', dir: -1 },
  table: name => tables[name] ?? { status: 'error', data: [] }, ...fields,
}));

function buildTable(fields) {
  const card = new Node('section'), chart = new Node('div'), body = new Node('tbody');
  card.className = 'cc-card';
  card.append(chart, body);
  const ctx = makeCtx({
    plafondsHebdo: ok(ROWS), resets: ok(RESETS), forfaits: ok([]), promotions: ok([]),
  }, fields);
  drawCap(chart, ctx);
  drawCapTable(body, ctx);
  const rows = body.children.filter(n => n.className === 'cc-plafond-ligne');
  return { card, body, rows, detail: i => body.children[body.children.indexOf(rows[i]) + 1] };
}
const texts = node => node.children.map(n => n.textContent);

test('table: most recent week on top, two-word state, reset dated in page time zone', () => {
  const { rows } = buildTable();
  assert.deepEqual(rows.map(l => l.dataset.key), ['2026-12-20', '2026-11-29', '2026-11-22', '2026-11-15']);
  assert.deepEqual(rows.map(l => l.querySelector('.cc-pastille').textContent),
    ['atteint', 'fini à 80 %', 'non mesurable', 'sans relevé']);
  // Dec 23 23:20 UTC: Dec 24 in Paris
  assert.deepEqual(texts(rows[0]).map(t => t.replace(/\s/g, ' ')),
    ['20 déc.en cours', 'atteint↺ reset le 24 déc.', '', '450 $', '500 $480 $ à 520 $', '≈ 15,5 pts']);
  assert.deepEqual(texts(rows[3]).slice(3).map(t => t.replace(/\s/g, ' ')), ['220 $', '—', '—']);
  assert.equal(rows[0].children.at(-1).className, 'cc-num cc-hide-narrow'); // off PC, hidden under 520 px
});

test('table: bar and cap line share the same scale across all rows', () => {
  const { rows } = buildTable();
  const shares = rows.map(l => ['conso', 'trait'].map(name => {
    const n = l.querySelector(`.cc-plafond-${name}`);
    return n && Math.round(Number.parseFloat(name === 'trait' ? n.style.left : n.style.width));
  }));
  // Maximum: the $500 cap
  assert.deepEqual(shares, [[90, 100], [64, 50], [20, null], [44, null]]);
});

test('table: sort by column in both directions, unknown values always at bottom', () => {
  const ctx = makeCtx({}), order = (field, dir) => sortCaps(ROWS, { field, dir }, ctx)
    .map(r => r.semaine.slice(5));
  assert.deepEqual(order('consomme', -1), ['12-20', '11-29', '11-15', '11-22']);
  assert.deepEqual(order('consomme', 1), ['11-22', '11-15', '11-29', '12-20']);
  assert.deepEqual(order('plafond', 1), ['11-29', '12-20', '11-22', '11-15']);
  assert.deepEqual(order('plafond', -1), ['12-20', '11-29', '11-22', '11-15']);
  assert.deepEqual(order('etat', 1), ['11-29', '12-20', '11-22', '11-15']);
  assert.deepEqual(order('horsPC', -1), ['12-20', '11-29', '11-22', '11-15']);
  assert.deepEqual(order('semaine', 1), ['11-15', '11-22', '11-29', '12-20']);
});

test('table: clicking a row toggles its detail, preserved across redraws', () => {
  let { rows, detail } = buildTable();
  const button = rows[0].querySelector('button');
  assert.deepEqual([detail(0).hidden, button.getAttribute('aria-expanded')], [true, 'false']);
  assert.equal(button.getAttribute('aria-controls'), detail(0).id);
  rows[0].listeners.click({ detail: 1 });
  assert.deepEqual([detail(0).hidden, button.getAttribute('aria-expanded')], [false, 'true']);
  const read = detail(0).textContent.replace(/\s/g, ' ');
  assert.match(read, /reset complet déclaré.*24 décembre à 00:20 \(bouton\)/);
  assert.doesNotMatch(read, /Fable/);
  assert.match(read, /Segment retenu depuis20 déc\., 11:00/);
  assert.match(read, /Fourchette du plafond480 \$ à 520 \$/);
  assert.match(read, /Plafond en jetons de sortie6 M/);
  assert.match(read, /≈ 15,5 pts sur 100 %/);
  ({ rows, detail } = buildTable());
  assert.equal(detail(0).hidden, false);
  rows[0].listeners.click({ detail: 1 });
  assert.equal(detail(0).hidden, true);
  assert.match(detail(2).textContent.replace(/\s/g, ' '),
    /100 % hebdopas atteint \(projection à 40 % dépassée\).*Plafondau moins 100 \$/);
});

test('table: text selection blocks mouse click, not keyboard activation', t => {
  const { rows, detail } = buildTable();
  globalThis.getSelection = () => 'copied text';
  t.after(() => { delete globalThis.getSelection; });
  rows[1].listeners.click({ detail: 1 });
  assert.equal(detail(1).hidden, true);
  rows[1].listeners.click({ detail: 0 });
  assert.equal(detail(1).hidden, false);
  rows[1].listeners.click({ detail: 0 });
});

test('state badge: every state has its badge in both languages', () => {
  const cases = [
    [{ etat: 'plein' }, 'atteint', 'reached'], [{ etat: 'projete', pct: 40 }, 'à 40 %', 'at 40 %'],
    [{ etat: 'enCours', pct: null }, 'en cours', 'in progress'], [{ etat: 'enCours', pct: 8 }, 'à 8 %', 'at 8 %'],
    [{ etat: 'pasAtteint', pct: null }, 'sans relevé', 'no reading'],
    [{ etat: 'pasAtteint', pct: 56 }, 'fini à 56 %', 'ended at 56 %'],
    [{ etat: 'depasse', pct: 62 }, 'non mesurable', 'not measurable'], [{ etat: 'reset' }, 'reset', 'reset'],
    [{ statut: 'atteint (ancien export)' }, 'atteint (ancien export)', 'atteint (ancien export)'],
  ];
  for (const [r, fr, en] of cases) {
    setLang('fr');
    assert.equal(labels.weeklyBadge(r).text, fr);
    setLang('en');
    assert.equal(labels.weeklyBadge(r).text, en);
  }
});

test('table in tokens: output tokens in columns, dollars in detail', () => {
  state.unit = 'jetons';
  const { rows, detail } = buildTable();
  assert.deepEqual(texts(rows[0]).slice(3, 5).map(t => t.replace(/\s/g, ' ')),
    ['1 k', '6 M5,8 M à 6,2 M']); // cut week: 480 and 520 × 6 M ÷ 500
  assert.match(detail(0).textContent.replace(/\s/g, ' '), /Plafond en \$500 \$.*Consommé en \$450 \$/);
});

test('range under cap: converted to tokens alongside cap, omitted if bounds look identical', () => {
  const read = (fields, unit, lang = 'fr') => {
    setLang(lang);
    state.unit = unit;
    const body = new Node('tbody');
    drawCapTable(body, makeCtx({ plafondsHebdo: ok([row('2026-11-29', fields)]) }));
    const [tr, detail] = body.children;
    return [texts(tr)[4], detail.textContent].map(t => t.replace(/\s/g, ' '));
  };
  const base = { plafond: 200, sortie: 1_000_000, fourchetteMin: 190, fourchetteMax: 220 };
  const cases = [
    ['190 and 220 × 1 M ÷ 200', {}, '200 $190 $ à 220 $', '1 M950 k à 1,1 M'],
    ['promotion', { plafond: 300, sortie: 1_500_000, fourchetteMin: 285, fourchetteMax: 315, promo: 1.5 },
      '300 $285 $ à 315 $', '1,5 M1,4 M à 1,6 M'],
    ['unknown upper bound', { fourchetteMax: null }, '200 $190 $ à ?', '1 M950 k à ?'],
    ['bounds format identically in tokens', { sortie: 1_200_000, fourchetteMin: 199, fourchetteMax: 201 },
      '200 $199 $ à 201 $', '1,2 M'],
    ['bounds format identically in dollars', { sortie: 1_100_000, fourchetteMin: 199.8, fourchetteMax: 200.2 },
      '200 $', '1,1 M'],
    ['integer tokens: 80 × 1000 ÷ 95 = 842.1', { plafond: 95, sortie: 1000, fourchetteMin: 80, fourchetteMax: 99 },
      '95 $80 $ à 99 $', '1 k842 à 1 k'],
    ['token cap absent', { sortie: null }, '200 $190 $ à 220 $', '—'],
    ['0 token cap', { sortie: 0 }, '200 $190 $ à 220 $', '0'],
    ['dollar cap absent', { plafond: null }, '—', '1 M'],
    ['$0 cap', { plafond: 0 }, '0 $', '1 M'],
    ['no range', { fourchetteMin: null, fourchetteMax: null }, '200 $', '1 M'],
  ];
  for (const [name, fields, usd, tokens] of cases) {
    assert.equal(read({ ...base, ...fields }, 'usd')[0], usd, name);
    assert.equal(read({ ...base, ...fields }, 'jetons')[0], tokens, name);
  }
  assert.equal(read(base, 'jetons', 'en')[0], '1M950K to 1.1M');
  // Detail keeps dollars, even when the row hides the range
  assert.match(read({ ...base, ...cases[3][1] }, 'jetons')[1], /Fourchette du plafond199 \$ à 201 \$/);
});

// Week of Dec 20 cut on Dec 23 at 16:10 Paris time: $90 of $120 reached, then $60 of $200
const part = (debutPartie, fields) => row('2026-12-20', { debutPartie, etat: 'pasAtteint', ...fields });
const PARTS = [
  part('2026-12-20T10:00', {
    etat: 'atteint', consomme: 90, consommeSortie: 900_000, plafond: 120, sortie: 1_200_000, horsEstime: 25,
    pctFin: 100, fourchetteMin: 118, fourchetteMax: 122, promo: 'mixte',
  }),
  part('2026-12-23T15:10', {
    etat: 'projete', enCours: true, pct: 30, consomme: 60, consommeSortie: 600_000, plafond: 200, sortie: 2_000_000,
    promo: 'pure', multiplicateur: 2,
  }),
];
const CUT = row('2026-12-20', {
  etat: 'atteint', enCours: true, consomme: 150, consommeSortie: 1_500_000, plafond: 120, sortie: 1_200_000,
  horsEstime: 25, pctFin: 100, coupeePremier: '2026-12-23T15:10', coupeeDepuis: '2026-12-20T10:00', parties: PARTS,
});
const CUT_RESETS = [{ ...RESETS[0], quand: '2026-12-23T15:10' }];
const clean = t => t.replace(/\s/g, ' ');
function readCut(r = CUT, others = [], fields = {}) {
  const body = new Node('tbody');
  drawCapTable(body, makeCtx({ plafondsHebdo: ok([...others, r]), resets: ok(CUT_RESETS) }, fields));
  return body.children;
}

test('cut week: total in header row, then one gauge per counter, in both units and languages', () => {
  const read = () => readCut().slice(0, 3).map(l => texts(l).map(clean));
  assert.deepEqual(read(), [
    ['20 déc.en cours', '2 compteurs', '', '150 $au total', '', ''],
    ['avant le reset du 23 déc.', 'atteint', '', '90 $', '120 $118 $ à 122 $', '≈ 25 pts'],
    ['depuis le reset du 23 déc.', 'à 30 %', '', '60 $', '200 $', '—'],
  ]);
  // Scale: highest cap ($200), not the total; header row has no gauge
  const trs = readCut(), gauge = l => l.querySelector('.cc-plafond-conso')?.style.width;
  assert.deepEqual(trs.slice(0, 3).map(gauge), [undefined, '45%', '30%']);
  state.unit = 'jetons';
  setLang('en');
  assert.deepEqual(read().map(l => [l[0], l[1], l[3], l[4]]), [
    ['Dec 20in progress', '2 counters', '1.5Min total', ''],
    ['before the reset on Dec 23', 'reached', '900K', '1.2M'],
    ['since the reset on Dec 23', 'at 30 %', '600K', '2M'],
  ]);
});

test('cut week: clicking a part opens the detail, week first then each counter', () => {
  const trs = readCut(), detail = trs[3];
  assert.equal(trs.length, 4);
  assert.equal(detail.hidden, true);
  trs[2].listeners.click({ detail: 1 });
  assert.equal(detail.hidden, false);
  trs[0].listeners.click({ detail: 1 });
  assert.equal(detail.hidden, true);
  const read = clean(detail.textContent);
  assert.match(read, new RegExp('^reset complet déclaré.*23 décembre à 16:10.*Consommé \\(sortie\\)1,5 M.*ForfaitPro'
    + 'avant le reset du 23 déc\\..*atteint.*118 \\$ à 122 \\$.*≈ 25 pts sur 100 %.*promo partielle'
    + 'depuis le reset du 23 déc\\..*projeté \\(30 %\\).*promo ×2$'));
  assert.doesNotMatch(read, /Segment retenu/);
  assert.equal(read.split('Forfait').length, 2, 'plan shown only once');
});

test('cut week: Fable credits in header, three-part labels, year, pre-parts export', () => {
  const credits = { ...CUT, consomme: 190, coutCredits: 40, sortieCredits: 400_000 };
  assert.equal(clean(texts(readCut(credits)[0])[3]), '190 $au totaldont Fable sur crédits 40 $');
  const names = parts => readCut({ ...CUT, parties: parts }).slice(1, -1).map(l => clean(texts(l)[0]));
  // Two resets on the same day: time distinguishes them
  const third = { ...PARTS[1], debutPartie: '2026-12-23T20:00' };
  const [one, two, three] = names([PARTS[0], { ...PARTS[1], enCours: false }, third]);
  assert.match(one, /^avant le reset du 23 déc\..*16:10$/);
  assert.match(two, /^du 23 déc\..*16:10 au 23 déc\..*21:00$/);
  assert.match(three, /^depuis le reset du 23 déc\..*21:00$/);
  const january = names([PARTS[0], { ...PARTS[1], enCours: false, debutPartie: '2027-01-02T09:00' }]);
  assert.match(january[1], /^après le reset du 2 janv\. 2027$/);
  // Dec 31 23:30 UTC: already 2027 in Paris
  const midnight = [{ ...PARTS[0], debutPartie: '2026-12-27T10:00' },
    { ...PARTS[1], enCours: false, debutPartie: '2026-12-31T23:30' }];
  assert.match(names(midnight)[0], /^avant le reset du 1.* janv\. 2027$/);
  setLang('en');
  assert.match(names([PARTS[0], { ...PARTS[1], enCours: false }, third])[1], /^from Dec 23.* to Dec 23/);
  assert.equal(names([PARTS[0], { ...PARTS[1], enCours: false }])[1], 'after the reset on Dec 23');
  setLang('fr');
  const { parties: _, ...legacy } = CUT;
  const [single, detail, ...rest] = readCut(legacy);
  assert.deepEqual([texts(single).map(clean).slice(1, 5), rest.length],
    [['atteint↺ reset le 23 déc.', '', '150 $', '120 $'], 0]);
  assert.match(clean(detail.textContent), /Segment retenu depuis/);
});

test('cut week: chart tooltip lists each counter, then the weekly total', () => {
  const read = r => {
    const el = new Node('div');
    drawCap(el, makeCtx({
      plafondsHebdo: ok([r]), resets: ok(CUT_RESETS), forfaits: ok([]), promotions: ok([]),
    }));
    const zone = el.querySelectorAll('[data-semaine]').at(-1);
    zone.listeners.pointermove.call(zone, {});
    return el.querySelector('.cc-tip').children.map(n => clean(n.textContent));
  };
  assert.deepEqual(read(CUT).slice(1), [
    'avant le reset du 23 déc. : atteint · 90 $ / 120 $ · plafond indicatif : promo partielle',
    'Hors PC (repéré) : ≈ 25 pts sur 100 %',
    'depuis le reset du 23 déc. : à 30 % · 60 $ / 200 $ · promo ×2',
    'Forfait : Pro', 'Consommé : 150 $',
  ]);
  state.unit = 'jetons';
  assert.match(read(CUT)[1], /900 k \/ 1,2 M/);
});

test('uncertain range without bounds: no row in detail', () => {
  const detail = readCut(row('2026-12-20', { fourchetteIncertaine: true }))[1];
  assert.doesNotMatch(detail.textContent, /Fourchette|incertaine/);
});

test('cut week: sorted by the highest value written across its rows', () => {
  const other = row('2026-12-13', { pct: 50, plafond: 150, horsEstime: 10, pctFin: 50 });
  // Week row itself would sort behind the other: only its parts put it ahead
  const cut = { ...CUT, plafond: null, horsEstime: 5, etat: 'projete', pct: 10, pctFin: 10 };
  for (const field of ['plafond', 'horsPC', 'etat', 'consomme']) {
    const ctx = makeCtx({}), sort = dir => sortCaps([other, cut], { field, dir }, ctx);
    assert.deepEqual(sort(-1).map(r => r.semaine), ['2026-12-20', '2026-12-13'], field);
    assert.deepEqual(sort(1).map(r => r.semaine), ['2026-12-13', '2026-12-20'], field);
  }
});

// Invented Dec 20 Fable window: $50 reached, then $30 at 40% ($75 projected)
const fableCounter = fields => ({
  semaine: '2026-12-20', debutFenetre: '2026-12-20T10:00', etat: 'atteint', pct: null, enCours: false, plafond: 50,
  sortie: 500_000, promo: null, multiplicateur: null, consomme: 50, consommeSortie: 500_000, borneBasse: null,
  borneBasseSortie: null, ...fields,
});
const WINDOW = fableCounter({
  enCours: true, consomme: 80, consommeSortie: 800_000, coupeePremier: '2026-12-23T15:10',
  coupeeDepuis: '2026-12-20T10:00', parties: [
    fableCounter({ debutPartie: '2026-12-20T10:00' }),
    fableCounter({
      debutPartie: '2026-12-23T15:10', etat: 'projete', pct: 40, enCours: true, consomme: 30, consommeSortie: 300_000,
      plafond: 75, sortie: 750_000,
    }),
  ],
});
const SINGLE = fableCounter({ semaine: '2026-12-13', debutFenetre: '2026-12-13T10:00', parties: [] });

test('Fable table, cut window: total in header row, then one row per counter', () => {
  const buildBody = (...windows) => {
    const body = new Node('tbody');
    drawFableCapTable(body, makeCtx({ plafondsFable: ok(windows) }));
    return body;
  };
  const read = (...windows) => buildBody(...windows).children.map(l => texts(l).map(clean));
  const expected = [
    ['20 déc.', '2 compteurs', '80 $au total', '', ''],
    ['avant le reset du 23 déc.', 'atteint', '50 $', '50 $', '500 k'],
    ['depuis le reset du 23 déc.', 'à 40 %', '30 $', '75 $', '750 k'],
  ];
  const single = ['13 déc.', 'atteint', '50 $', '50 $', '500 k'];
  assert.deepEqual(read(SINGLE, WINDOW), [single, ...expected]);
  // Normal and reset-split rows share the exact same .cc-pastille badge and promo sub-label styling (#139)
  const projectedSingle = fableCounter({
    semaine: '2025-12-28', debutFenetre: '2025-12-28T10:00', etat: 'projete', pct: 40, promo: 'pure',
    multiplicateur: 2, parties: [],
  });
  const multiBody = buildBody(projectedSingle, WINDOW);
  assert.deepEqual(multiBody.children.map(l => texts(l)[0]).map(clean), [
    '28 déc. 2025', '20 déc. 2026', 'avant le reset du 23 déc. 2026', 'depuis le reset du 23 déc. 2026',
  ]);
  const singleBadge = multiBody.children[0].children[1].querySelector('.cc-pastille');
  const partBadge = multiBody.children[3].children[1].querySelector('.cc-pastille');
  assert.deepEqual([singleBadge.className, singleBadge.textContent], [partBadge.className, partBadge.textContent]);
  assert.equal(clean(texts(multiBody.children[0])[1]), 'à 40 %promo ×2');
  state.unit = 'jetons';
  assert.deepEqual(read(WINDOW), expected, 'table usage stays in dollars');
  setLang('en');
  const [, silent] = WINDOW.parties;
  const noCap = {
    ...silent, etat: 'pasAtteint', pct: null, enCours: false, plafond: null, sortie: null, promo: 'pure',
    multiplicateur: 2,
  };
  assert.deepEqual(read({ ...WINDOW, parties: [WINDOW.parties[0], noCap] }), [
    ['Dec 20', '2 counters', '$80in total', '', ''],
    ['before the reset on Dec 23', 'reached', '$50', '$50', '500K'],
    ['after the reset on Dec 23', 'no readingpromo ×2', '$30', '', ''],
  ]);
  setLang('fr');
  const { parties: _, ...legacy } = WINDOW;
  const legacyBody = buildBody(legacy);
  assert.equal(legacyBody.children[0].children[1].querySelector('.cc-pastille')?.textContent, 'atteint');
  assert.match(read(legacy)[0][1], /coupée par un reset le 23 déc.*segment retenu/, 'pre-parts export');
  // Abbreviated states (exceeded projection, 100% projected, reset) keep their statusOnly sub-note; statut-only
  // rows never append duplicate notes (#139)
  const extraRows = [
    fableCounter({ semaine: '2026-12-06', etat: 'depasse', pct: 62, enCours: true, plafond: null, sortie: null }),
    fableCounter({ semaine: '2026-11-29', etat: 'pasAtteint', pct: 56, projete100: true, plafond: null, sortie: null }),
    { semaine: '2026-11-22', debutFenetre: '2026-11-22T10:00', statut: 'atteint (ancien)', promo: 'pure',
      multiplicateur: 2, coupeePremier: '2026-11-24T10:00', coupeeDepuis: '2026-11-24T10:00', consomme: 20 },
  ];
  assert.deepEqual(read(...extraRows).map(l => l[1]), [
    'non mesurableen cours (projection à 62 % dépassée)',
    'fini à 56 %pas atteint (fini à 56 %, 100 % projeté)',
    'atteint (ancien)',
  ]);
});

test('Fable chart, cut window: one bar and cap per counter in chosen unit, plus ↺', () => {
  globalThis.document.getElementById = () => null; // without the card that this draw toggles
  const read = (...windows) => {
    const card = new Node('section'), el = new Node('div'), legend = new Node('span');
    card.className = 'cc-card';
    legend.setAttribute('data-reset-legende', '');
    card.append(legend, el);
    drawFableCap(el, makeCtx({ plafondsFable: ok(windows), promotions: ok([]) }));
    const nodes = el.all(), zone = nodes.filter(n => n.listeners?.pointermove).at(-1);
    zone.listeners.pointermove.call(zone, {});
    const marks = nodes.filter(n => n.tagName === 'text' && n.textContent.startsWith('↺'));
    belowDate(nodes, marks);
    return {
      heights: nodes.filter(n => n.tagName === 'rect' && n.getAttribute('fill') === 'var(--cc-serie-0)')
        .map(n => Number(n.getAttribute('height'))),
      dots: nodes.filter(n => n.tagName === 'circle').length,
      curves: nodes.filter(n => n.tagName === 'path' && n.getAttribute('stroke') === 'var(--cc-serie-0)')
        .map(n => n.getAttribute('d').split('L').map(p => Number.parseFloat(p.replace('M', '')))),
      marks: marks.length,
      legend: !legend.hidden, tip: el.querySelector('.cc-tip').children.slice(1).map(n => clean(n.textContent)),
    };
  };
  const { heights, tip, curves, ...rest } = read(SINGLE, WINDOW);
  assert.equal(curves.length, 1);
  assert.equal(curves[0].length, 3, 'curve passes through each counter');
  assert.deepEqual(curves[0], curves[0].toSorted((a, b) => a - b), 'in order');
  assert.deepEqual(rest, { dots: 3, marks: 1, legend: true });
  assert.equal(heights.length, 3);
  assert.ok(Math.abs(heights[1] / heights[2] - 50 / 30) < 0.01, '$50 and $30 bars');
  assert.deepEqual(tip, [
    'avant le reset du 23 déc. : atteint · 50 $ / 50 $', 'depuis le reset du 23 déc. : à 40 % · 30 $ / 75 $',
    'Consommé : 80 $',
  ]);
  state.unit = 'jetons';
  assert.deepEqual(read(WINDOW).tip, [
    'avant le reset du 23 déc. : atteint · 500 k / 500 k', 'depuis le reset du 23 déc. : à 40 % · 300 k / 750 k',
    'Consommé (sortie) : 800 k', 'Consommé en $ : 80 $',
  ]);
  state.unit = 'usd';
  // Unknown cap: no dot; "at least" the costliest counter, except $0 which says nothing
  const unknown = fields => fableCounter({ plafond: null, sortie: null, etat: 'pasAtteint', pct: 40, ...fields });
  const elsewhere = read({ ...WINDOW, parties: [
    unknown({ debutPartie: '2026-12-20T10:00', consomme: 0, borneBasse: 30 }), WINDOW.parties[1],
  ] });
  assert.equal(elsewhere.dots, 1);
  assert.equal(elsewhere.tip[0], 'avant le reset du 23 déc. : fini à 40 % · 0 $ / au moins 30 $');
  for (const [borneBasse, expected] of [[0, false], [0.4, true]]) {
    const { tip: shown } = read(unknown({ consomme: borneBasse, borneBasse, parties: [] }));
    assert.equal(shown.some(l => l.includes('au moins')), expected, shown.join(' | '));
    const detail = readCut(row('2026-12-20', { borneBasse }))[1];
    assert.equal(detail.textContent.includes('au moins'), expected);
  }
  const full = read(SINGLE);
  assert.deepEqual([full.heights.length, full.dots, full.marks, full.legend], [1, 1, 0, false]);
  assert.deepEqual(full.tip, ['100 % Fable : atteint', 'Consommé : 50 $', 'Plafond : 50 $']);
  const { parties: _, ...legacy } = WINDOW;
  const old = read(legacy);
  assert.match(old.tip[0], /coupée par un reset le/);
  assert.deepEqual([old.heights.length, old.dots], [1, 1]);
});

test('Fable credits: in the same unit as usage right above, table and tooltip', () => {
  const read = (fields, unit, lang = 'fr') => {
    setLang(lang);
    state.unit = unit;
    const chart = new Node('div'), body = new Node('tbody');
    const ctx = makeCtx({
      plafondsHebdo: ok([row('2026-12-13', fields)]), resets: ok([]), forfaits: ok([]), promotions: ok([]),
    });
    drawCap(chart, ctx);
    drawCapTable(body, ctx);
    const zone = chart.querySelectorAll('[data-semaine]').at(-1);
    zone.listeners.pointermove.call(zone, {});
    const lines = nodes => nodes.map(n => n.textContent.replace(/\s/g, ' '))
      .filter(l => /Fable|Consommé|Used/.test(l));
    return {
      tip: lines(chart.querySelector('.cc-tip').children),
      detail: lines(body.children[1].querySelector('dl').children),
    };
  };
  const withCredits = { coutCredits: 40, sortieCredits: 500 };
  assert.deepEqual(read(withCredits, 'usd'), {
    tip: ['Consommé : 100 $', 'dont Fable sur crédits : 40 $'],
    detail: ['Consommé (sortie)1 k', 'dont Fable sur crédits40 $ (500 jetons de sortie)'],
  });
  assert.deepEqual(read(withCredits, 'jetons'), {
    tip: ['Consommé (sortie) : 1 k', 'dont Fable sur crédits : 500', 'Consommé en $ : 100 $'],
    detail: ['Consommé en $100 $', 'dont Fable sur crédits40 $ (500 jetons de sortie)'],
  });
  const one = read({ ...withCredits, sortieCredits: 1 }, 'usd', 'en');
  assert.equal(one.detail[1], 'incl. Fable on credits$40 (1 output token)');
  // Credits without output tokens, export without those tokens, no credits
  assert.equal(read({ ...withCredits, sortieCredits: 0 }, 'usd').detail[1],
    'dont Fable sur crédits40 $ (0 jeton de sortie)');
  assert.equal(read({ ...withCredits, sortieCredits: 0 }, 'jetons').tip.length, 2);
  assert.equal(read({ coutCredits: 40 }, 'usd').detail[1], 'dont Fable sur crédits40 $');
  assert.deepEqual([read({}, 'usd').tip.length, read({}, 'usd').detail.length], [1, 1]);
});

test('table: hovering a row highlights the same week on the chart, and only that week', () => {
  const { card, rows } = buildTable();
  const highlighted = () => card.querySelectorAll('[data-semaine]')
    .filter(n => n.className.includes('cc-semaine-survolee')).map(n => n.dataset.semaine);
  rows[1].listeners.pointerenter();
  assert.deepEqual(highlighted(), ['2026-11-29']);
  rows[1].listeners.pointerleave();
  assert.deepEqual(highlighted(), []);
});

test('cap tooltip: reset includes the year when the period spans two years', () => {
  const el = new Node('div');
  const cut = { coupeePremier: '2027-01-05T12:00', coupeeDepuis: '2027-01-05T12:00' };
  drawCap(el, makeCtx({
    plafondsHebdo: ok([row('2026-12-27'), row('2027-01-03', cut)]), forfaits: ok([]), promotions: ok([]),
  }, { lastDay: () => '2027-01-08' }));
  const zone = el.querySelectorAll('[data-semaine]').at(-1);
  zone.listeners.pointermove.call(zone, {});
  assert.match(el.querySelector('.cc-tip').textContent, /coupée par un reset le 5 janv\. 2027/);
});

const addDays = (start, n) => new Date(Date.parse(`${start}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
function scatter(draw, dayCount, width = 1000, then = () => {}) {
  const card = new Node('section'), el = new Node('div'), overview = new Node('div');
  card.className = 'cc-card';
  overview.setAttribute('data-apercu-nuage', '');
  el.clientWidth = width;
  card.root = true; // attached: overview does not follow a drawing detached from the page
  card.append(el, overview);
  const days = Array.from({ length: dayCount }, (_, i) => addDays('2026-08-25', i));
  draw(el, makeCtx({
    pentes: ok(days.map(j => ({
      debut: `${j}T08:00`, fin: `${j}T14:00`, plafond: 200, heures: 6, ecart: 10, promo: null, silence: false,
    }))),
    plafonds5h: ok(days.map(j => ({ moment: `${j}T14:00`, etat: 'atteint', plafond: 40, sortie: 1000, promo: null }))),
    promotions: ok([]),
  }, { lastDay: () => days.at(-1) }));
  const svg = el.querySelector('.cc-defil').children[0];
  then({ el, overview });
  const dates = svg.children[2].querySelectorAll('.tick').map(n => (
    { x: Number(/\(([\d.]+)/.exec(n.getAttribute('transform'))[1]), text: n.textContent }));
  const frame = el.querySelector('.cc-defil');
  return { overview, dates, frame, svgWidth: Number(svg.getAttribute('viewBox').split(' ')[2]) };
}

for (const [name, draw] of [['slopes', drawSlopes], ['5h windows', drawCap5h]]) {
  test(`${name}: dates neither clipped nor overlapping, most recent always shown`, () => {
    for (const [dayCount, width] of [[1, 1000], [7, 1000], [30, 1000], [7, 320], [120, 320], [120, 1000]]) {
      const { dates, svgWidth } = scatter(draw, dayCount, width), label = `${dayCount} d, ${width} px`;
      assert.ok(dates.length > 0, label);
      assert.equal(new Set(dates.map(d => d.text)).size, dates.length, `${label}: duplicate date`);
      const last = new Date(`${addDays('2026-08-25', dayCount - 1)}T00:00:00Z`);
      assert.equal(dates.at(-1).text, pageCtx.shortDateUTC(last), label);
      assert.ok(dates.at(-1).x + 26 <= svgWidth, `${label}: last date clipped`);
      assert.ok(dates[0].x - 26 >= 48, `${label}: first date over axis`);
      dates.slice(1).forEach((d, i) => assert.ok(d.x - dates[i].x >= 60, `${label}: overlapping dates`));
    }
  });

  test(`${name}: overview strip only when the chart scrolls`, () => {
    assert.equal(scatter(draw, 7).overview.hidden, true);
    const { overview, svgWidth } = scatter(draw, 120);
    assert.equal(overview.hidden, false);
    assert.ok(svgWidth > 2600);
    assert.match(overview.textContent, /Vue d’ensemble · 120 jours/);
    assert.equal(overview.querySelectorAll('circle').length, 120);
    assert.ok(Number.parseFloat(overview.querySelector('.cc-heures-apercu-cadre').style.width) < 40);
  });

  test(`${name}: unreadable table hides the overview along with the chart`, () => {
    const { overview } = scatter(draw, 120, 1000, ({ el }) => draw(el, makeCtx({})));
    assert.deepEqual([overview.hidden, overview.children.length], [true, 0]);
  });

  test(`${name}: overview track only responds to the primary button`, () => {
    const { overview, frame } = scatter(draw, 120);
    const track = overview.querySelector('.cc-heures-apercu-piste');
    assert.equal(track.getAttribute('role'), 'slider');
    assert.equal(track.getAttribute('aria-label'), 'Déplacer la fenêtre visible sur la période');
    frame.scrollWidth = 2700;
    track.listeners.pointerdown({ button: 2, clientX: 900 });
    assert.equal(frame.scrollLeft, 1000); // initial position
    track.getBoundingClientRect = () => ({ left: 0, width: 1000 });
    track.listeners.pointerdown({ button: 0, clientX: 0 });
    assert.equal(frame.scrollLeft, 0);
    assert.equal(track.getAttribute('aria-valuenow'), '0');
    assert.match(track.getAttribute('aria-valuetext'), /25 août/);
  });
}

test('cap chart and table (#139): missing consommeSortie in tokens view shows "—" instead of 0 or NaN', () => {
  state.unit = 'jetons';
  const legacyRow = row('2026-11-29', { consomme: 120, consommeSortie: undefined, plafond: 200, sortie: 2_000_000 });
  const ctx = makeCtx({ plafondsHebdo: ok([legacyRow]), forfaits: ok([]), promotions: ok([]) });
  const chart = new Node('div'), body = new Node('tbody');
  drawCap(chart, ctx);
  drawCapTable(body, ctx);
  const zones = chart.all().filter(n => n.listeners.pointermove);
  zones[0].listeners.pointermove.call(zones[0], {});
  const tip = chart.querySelector('.cc-tip').textContent.replace(/\s/g, ' ');
  assert.match(tip, /Consommé \(sortie\) : —/);
  assert.doesNotMatch(tip, /NaN/);
  assert.equal(texts(body.children[0])[3], '—');
});
