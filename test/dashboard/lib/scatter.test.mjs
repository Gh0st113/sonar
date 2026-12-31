// Unit tests for issue #9: Y rescaling with "//" break, daily whisker grouping,
// visual layer hierarchy of scatter plots (#pentes, #plafond5h), and left padding of .cc-axe-fixe (#plafond).
// Run: node --test lib/scatter.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labels } from '../../../plugin/dashboard/page/labels.js';
import { LANGUAGES, longDay, shortDateUTC, parisDateTime } from '../../../plugin/dashboard/page/glossary.js';
import { scatterYDomain, groupScatterByDay } from '../../../plugin/dashboard/page/charts-calc.js';
import { drawSlopes, drawCap5h, drawCap, drawFableCap } from '../../../plugin/dashboard/page/charts.js';
import { loadD3 } from '../test-dom.mjs';

// In-memory mini-DOM and mini-D3 to verify actual SVG layer order, attributes, and tooltips
// without a browser or external dependency.
function createNode(tag) {
  const node = {
    tag,
    attrs: {},
    style: {},
    dataset: {},
    listeners: {},
    children: [],
    parent: null,
    textContent: '',
    hidden: false,
    clientWidth: 400,
    offsetWidth: 160,
    offsetHeight: 60,
    scrollLeft: 0,
    scrollWidth: 600,
    classes: new Set(),
    get className() { return [...this.classes].join(' '); },
    set className(v) {
      this.classes = new Set(String(v).split(/\s+/).filter(Boolean));
      this.attrs.class = this.className;
    },
    classList: {
      remove(c) { node.classes.delete(c); },
      add(c) { node.classes.add(c); },
      contains(c) { return node.classes.has(c); },
    },
    setAttribute(k, v) {
      if (v == null) delete this.attrs[k];
      else this.attrs[k] = String(v);
      if (k === 'class') this.classes = new Set(String(v ?? '').split(/\s+/).filter(Boolean));
    },
    getAttribute(k) { return this.attrs[k] ?? null; },
    append(...items) {
      for (const item of items) {
        if (typeof item === 'object' && item) item.parent = this;
        this.children.push(item);
      }
    },
    insertBefore(item, ref) {
      if (typeof item === 'object' && item) item.parent = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, item);
      else this.children.push(item);
    },
    replaceChildren(...items) {
      this.children = [];
      this.append(...items);
    },
    remove() {
      if (!this.parent) return;
      const idx = this.parent.children.indexOf(this);
      if (idx >= 0) this.parent.children.splice(idx, 1);
      this.parent = null;
    },
    addEventListener(ev, fn) { this.listeners[ev] = fn; },
    cloneNode() {
      const copy = createNode(this.tag);
      copy.attrs = { ...this.attrs };
      copy.classes = new Set(this.classes);
      copy.textContent = this.textContent;
      for (const e of this.children) copy.append(typeof e?.cloneNode === 'function' ? e.cloneNode(true) : e);
      return copy;
    },
    getBoundingClientRect() { return { width: this.clientWidth }; },
    querySelector(sel) { return findAll(this, sel)[0] ?? null; },
    querySelectorAll(sel) { return findAll(this, sel); },
  };
  return node;
}

function matches(node, sel) {
  if (!node || typeof node !== 'object' || !node.tag) return false;
  if (sel.includes('>')) {
    const [parentSel, childSel] = sel.split('>').map(s => s.trim());
    return matches(node, childSel) && matches(node.parent, parentSel);
  }
  const [tagPart, ...classes] = sel.split('.');
  if (tagPart && node.tag !== tagPart) return false;
  return classes.every(c => node.classes.has(c));
}

function findAll(root, sel) {
  const res = [];
  const visit = n => {
    for (const e of n.children ?? []) {
      if (matches(e, sel)) res.push(e);
      if (e && typeof e === 'object' && e.children) visit(e);
    }
  };
  visit(root);
  return res;
}

function selectNodes(nodes, data = null) {
  const sel = {
    _nodes: nodes,
    _data: data,
    append(tag) {
      const created = [];
      for (const n of this._nodes) {
        const e = createNode(tag);
        n.append(e);
        created.push(e);
      }
      return selectNodes(created);
    },
    insert(tag, beforeSel) {
      const created = [];
      for (const n of this._nodes) {
        const ref = beforeSel ? n.querySelector(beforeSel) : null;
        const e = createNode(tag);
        n.insertBefore(e, ref);
        created.push(e);
      }
      return selectNodes(created);
    },
    select(s) {
      const found = this._nodes.map(n => n.querySelector(s)).filter(Boolean);
      return selectNodes(found);
    },
    selectAll(s) {
      const found = this._nodes.flatMap(n => n.querySelectorAll(s));
      const parent = this._nodes[0] ?? null;
      const sub = selectNodes(found);
      sub._parent = parent;
      return sub;
    },
    data(arr) {
      const parent = this._parent ?? this._nodes[0];
      return {
        join(tag) {
          const created = arr.map(d => {
            const e = createNode(tag);
            e.__data__ = d;
            parent.append(e);
            return e;
          });
          return selectNodes(created, arr);
        },
      };
    },
    datum(d) {
      for (const n of this._nodes) n.__data__ = d;
      return this;
    },
    attr(k, v) {
      this._nodes.forEach((n, i) => {
        const val = typeof v === 'function' ? v(n.__data__, i) : v;
        n.setAttribute(k, val);
      });
      return this;
    },
    style(k, v) {
      this._nodes.forEach((n, i) => {
        n.style[k] = typeof v === 'function' ? v(n.__data__, i) : v;
      });
      return this;
    },
    text(v) {
      this._nodes.forEach((n, i) => {
        n.textContent = String(typeof v === 'function' ? v(n.__data__, i) : v);
      });
      return this;
    },
    on(ev, fn) {
      for (const n of this._nodes) n.listeners[ev] = e => fn(e, n.__data__);
      return this;
    },
    call(fn) {
      fn(this);
      return this;
    },
    remove() {
      for (const n of this._nodes) n.remove();
      return this;
    },
    node() { return this._nodes[0] ?? null; },
  };
  return sel;
}

function createFakeD3() {
  const scaleLinear = (dom = [0, 1], rng = [0, 1]) => {
    let d = [...dom];
    let r = [...rng];
    const fn = v => (d[1] === d[0] ? r[0] : r[0] + ((v - d[0]) / (d[1] - d[0])) * (r[1] - r[0]));
    fn.domain = x => (x ? ((d = [...x]), fn) : [...d]);
    fn.range = x => (x ? ((r = [...x]), fn) : [...r]);
    fn.nice = () => {
      // Mild d3.nice-like rounding: preserves a strictly positive lower bound when low > 0.
      const step = Math.max(1, Math.pow(10, Math.floor(Math.log10(Math.max(1e-6, d[1] - d[0])))) / 2);
      if (d[0] > 0) d[0] = Math.max(0, Math.floor(d[0] / step) * step);
      d[1] = Math.ceil(d[1] / step) * step;
      return fn;
    };
    return fn;
  };
  const scaleUtc = (dom, rng) => {
    const t0 = dom[0].getTime();
    const t1 = dom[1].getTime();
    const lin = scaleLinear([t0, t1], rng);
    const fn = d => lin(d instanceof Date ? d.getTime() : Number(d));
    fn.domain = () => dom;
    fn.range = () => rng;
    return fn;
  };
  const scaleBand = (dom, rng) => {
    let pad = 0;
    const calc = () => {
      const n = dom.length || 1;
      const step = (rng[1] - rng[0]) / (n + pad);
      const bw = step * (1 - pad);
      const start = rng[0] + step * pad;
      return { step, bw, start };
    };
    const fn = key => {
      const idx = dom.indexOf(key);
      const { step, start } = calc();
      return idx < 0 ? undefined : start + idx * step;
    };
    fn.padding = p => { pad = p; return fn; };
    fn.bandwidth = () => calc().bw;
    fn.step = () => calc().step;
    fn.range = () => [...rng];
    fn.domain = () => [...dom];
    return fn;
  };
  const fakeAxis = () => {
    const a = g => {
      g.append('path').attr('class', 'domain');
      const tick = g.append('g').attr('class', 'tick');
      tick.append('line');
      tick.append('text').text('0');
    };
    a.ticks = () => a;
    a.tickValues = () => a;
    a.tickSize = () => a;
    a.tickPadding = () => a;
    a.tickFormat = () => a;
    return a;
  };
  return {
    select: el => selectNodes([el]),
    scaleLinear,
    scaleUtc,
    utcDay: loadD3().utcDay, // real one: counting days is not what this test mocks
    scaleBand,
    axisLeft: fakeAxis,
    axisBottom: fakeAxis,
    extent: (rows, fn) => {
      const vals = rows.map(fn);
      return [new Date(Math.min(...vals.map(v => v.getTime()))), new Date(Math.max(...vals.map(v => v.getTime())))];
    },
    max: (rows, fn) => Math.max(...rows.map(fn)),
    line: () => {
      let fx = d => d[0];
      let fy = d => d[1];
      const gen = pts => pts.map((p, i) => `${i ? 'L' : 'M'}${fx(p)},${fy(p)}`).join('');
      gen.x = f => { fx = f; return gen; };
      gen.y = f => { fy = f; return gen; };
      return gen;
    },
  };
}

function withSvgEnv(fn) {
  const prevDoc = globalThis.document;
  const prevD3 = globalThis.d3;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevLang = labels.lang;
  const prevFormats = labels.formats;
  const rafs = [];
  globalThis.document = {
    createElement: createNode,
    createTextNode: text => ({ text: String(text) }),
    getElementById: () => null,
    querySelectorAll: () => [],
  };
  globalThis.d3 = createFakeD3();
  globalThis.requestAnimationFrame = cb => { rafs.push(cb); };
  labels.lang = 'fr';
  labels.formats = LANGUAGES.fr;
  try {
    return fn({ flushRafs: () => { while (rafs.length) rafs.shift()(); } });
  } finally {
    globalThis.document = prevDoc;
    globalThis.d3 = prevD3;
    globalThis.requestAnimationFrame = prevRaf;
    labels.lang = prevLang;
    labels.formats = prevFormats;
  }
}

function createCtx({ tables, inTokens = false, lastDay = '2026-11-20' }) {
  const fmtUsd = v => `${Math.round(v)} $`;
  const fmtCompact = v => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(v));
  return {
    lang: 'fr',
    period: 'tout',
    lastDay: () => lastDay,
    timeZone: () => 'Europe/Paris',
    inTokens: () => inTokens,
    table: name => (tables[name] ? { status: 'ok', data: tables[name] } : { status: 'ok', data: [] }),
    usd: fmtUsd,
    compact: fmtCompact,
    fmt: v => (inTokens ? fmtCompact(v) : fmtUsd(v)),
    int: v => String(v),
    dec: v => String(v).replace('.', ','),
    shortDay: d => d.slice(5),
    longDay: (d, multi) => longDay(d, 'fr', multi),
    parisDay: d => d.toISOString().slice(0, 10),
    shortDateUTC: (d, multi) => shortDateUTC(d, 'fr', multi),
    parisDateTime: (d, multi) => parisDateTime(d, 'fr', multi, 'Europe/Paris'),
  };
}

function nodeText(node) {
  if (typeof node === 'string') return node;
  if (node && typeof node.text === 'string') return node.text;
  if (!node) return '';
  return (node.textContent || '') + (node.children ?? []).map(nodeText).join('');
}

test('scatterYDomain: high cluster rescaling, single value, near-zero band, and empty array', () => {
  // Tight high band (e.g. #pentes around $180): breaks the axis to show relief.
  const high = scatterYDomain([172, 180, 188]);
  assert.equal(high.broken, true);
  assert.ok(high.domain[0] > 100, `expected low > 100, got ${high.domain[0]}`);
  assert.ok(high.domain[0] < 172 && high.domain[1] > 188);

  // Single value: breathing band around the point (no flat [180, 180] domain).
  const single = scatterYDomain([180]);
  assert.equal(single.broken, true);
  assert.ok(single.domain[0] > 0 && single.domain[0] < 180 && single.domain[1] > 180);

  // Wide values reaching near zero: starts from 0 with no break.
  const spread = scatterYDomain([10, 180]);
  assert.equal(spread.broken, false);
  assert.equal(spread.domain[0], 0);
  assert.equal(spread.domain[1], 180 * 1.08);

  // Exact 45% threshold: 45/100 does not break, 46/100 breaks.
  assert.equal(scatterYDomain([45, 100], 1.1).broken, false);
  assert.ok(Math.abs(scatterYDomain([45, 100], 1.1).domain[1] - 110) < 1e-9);
  assert.equal(scatterYDomain([46, 100]).broken, true);

  // A zero point prevents an axis break (must not be dropped or fall outside the frame).
  const withZero = scatterYDomain([0, 180]);
  assert.equal(withZero.broken, false);
  assert.equal(withZero.domain[0], 0);
  assert.equal(withZero.domain[1], 180 * 1.08);

  // Empty array or no positive finite value: clean [0, 1] fallback.
  assert.deepEqual(scatterYDomain([]), { domain: [0, 1], broken: false });
  assert.deepEqual(scatterYDomain([0, -5, NaN, Infinity, null]), { domain: [0, 1], broken: false });
});

test('groupScatterByDay: preserves filled dots and single-point days, computes exact whiskers', () => {
  const rows = [
    // Day 1: 4 projections + 1 reached cap (must stay in filled)
    { t: new Date('2026-11-10T08:00:00Z'), etat: 'projete', pct: 55, plafond: 40, usd: 40, sortie: 1000 },
    { t: new Date('2026-11-10T10:00:00Z'), etat: 'projete', pct: 62, plafond: 42, usd: 42, sortie: 1200 },
    { t: new Date('2026-11-10T14:00:00Z'), etat: 'projete', pct: 71, plafond: 46, usd: 46, sortie: 1600 },
    { t: new Date('2026-11-10T18:00:00Z'), etat: 'projete', pct: 80, plafond: 50, usd: 50, sortie: 2000 },
    { t: new Date('2026-11-10T19:00:00Z'), etat: 'atteint', pct: null, plafond: 44, usd: 44, sortie: 1400 },
    // Day 2: 1 single projection -> stays in singleHollow
    { t: new Date('2026-11-11T12:00:00Z'), etat: 'projete', pct: 60, plafond: 41, usd: 41, sortie: 1100 },
    // Day 3: 3 projections (odd count)
    { t: new Date('2026-11-12T09:00:00Z'), etat: 'projete', pct: 50, plafond: 38, usd: 38, sortie: 900 },
    { t: new Date('2026-11-12T12:00:00Z'), etat: 'projete', pct: 65, plafond: 43, usd: 43, sortie: 1300 },
    { t: new Date('2026-11-12T15:00:00Z'), etat: 'projete', pct: 75, plafond: 49, usd: 49, sortie: 1900 },
  ];
  const opts = { isFilled: r => r.etat === 'atteint', dayOf: r => r.t.toISOString().slice(0, 10) };

  const inactive = groupScatterByDay(rows, { ...opts, active: false });
  assert.equal(inactive.filled.length, 1);
  assert.equal(inactive.singleHollow.length, 8);
  assert.deepEqual(inactive.whiskers, []);

  const active = groupScatterByDay(rows, { ...opts, active: true });
  assert.equal(active.filled.length, 1);
  assert.equal(active.filled[0].plafond, 44);
  assert.equal(active.singleHollow.length, 1);
  assert.equal(active.singleHollow[0].plafond, 41);
  assert.equal(active.whiskers.length, 2);

  const [w1, w2] = active.whiskers;
  assert.equal(w1.day, '2026-11-10');
  assert.equal(w1.count, 4);
  assert.equal(w1.min, 40);
  assert.equal(w1.max, 50);
  assert.equal(w1.median, 44);
  assert.equal(w1.minUsd, 40);
  assert.equal(w1.maxUsd, 50);
  assert.equal(w1.medUsd, 44);
  assert.equal(w1.minOutput, 1000);
  assert.equal(w1.maxOutput, 2000);
  assert.equal(w1.medOutput, 1400);
  assert.equal(w1.medPct, 67);
  assert.equal(w1.t.toISOString(), '2026-11-10T13:00:00.000Z');

  assert.equal(w2.day, '2026-11-12');
  assert.equal(w2.count, 3);
  assert.equal(w2.min, 38);
  assert.equal(w2.max, 49);
  assert.equal(w2.median, 43);
  assert.equal(w2.medPct, 65);

  // Missing or invalid values (pct: null/'', usd: null in token mode, NaN): never turned into 0 or $ tokens.
  const invalid = groupScatterByDay([
    { t: new Date('2026-11-13T08:00:00Z'), etat: 'projete', pct: null, plafond: 10000, usd: null, sortie: 10000 },
    { t: new Date('2026-11-13T12:00:00Z'), etat: 'projete', pct: '', plafond: 14000, usd: NaN, sortie: 14000 },
    { t: new Date('2026-11-13T16:00:00Z'), etat: 'projete', pct: 'null', plafond: NaN, usd: null, sortie: NaN },
  ], { ...opts, active: true });
  assert.equal(invalid.whiskers.length, 1);
  const [wInv] = invalid.whiskers;
  assert.equal(wInv.medPct, null);
  assert.equal(wInv.minUsd, null);
  assert.equal(wInv.maxUsd, null);
  assert.equal(wInv.medUsd, null);
  assert.equal(wInv.min, 10000);
  assert.equal(wInv.max, 14000);
  assert.equal(wInv.median, 12000);
  assert.equal(wInv.medOutput, 12000);
});

test('drawSlopes: Y break "//", distinct silence style, and filled dots in front', () => {
  withSvgEnv(() => {
    const el = createNode('div');
    el.clientWidth = 400;
    const slopes = [
      { debut: '2026-11-10T08:00', fin: '2026-11-10T14:00', heures: 6, ecart: 10, plafond: 180, silence: false },
      { debut: '2026-11-11T08:00', fin: '2026-11-12T10:00', heures: 26, ecart: 15, plafond: 175, silence: false },
      { debut: '2026-11-13T08:00', fin: '2026-11-13T15:00', heures: 7, ecart: 12, plafond: 186, silence: true },
    ];
    drawSlopes(el, createCtx({ tables: { pentes: slopes } }));

    const svg = el.querySelector('svg');
    assert.ok(svg);
    // Axis break present since [175, 186] is far above zero, below tick values, inside the copied left axis.
    const axisBreak = svg.querySelector('g.cc-axe-coupe');
    assert.ok(axisBreak, 'expected // symbol on high band');
    assert.equal(axisBreak.attrs['aria-hidden'], 'true');
    assert.equal(axisBreak.attrs.transform, 'translate(-6,211)');
    assert.ok(axisBreak.querySelector('rect'));
    assert.equal(axisBreak.querySelector('path').attrs.d, 'M-3,-1 L3,-4 M-3,2 L3,-1');

    // Layer order: hollow (normal + silence) before filled, and filled hit targets after hollow targets.
    const layerClasses = svg.children.map(g => g.attrs.class).filter(Boolean);
    assert.ok(layerClasses.indexOf('cc-nuage-creux') < layerClasses.indexOf('cc-nuage-pleins'));
    assert.ok(layerClasses.indexOf('cc-nuage-pleins') < layerClasses.indexOf('cc-nuage-cibles'));

    const hollowCircles = svg.querySelector('g.cc-nuage-creux').children;
    assert.equal(hollowCircles.length, 2);
    const [normal, silence] = hollowCircles;
    assert.equal(normal.attrs.stroke, 'var(--cc-serie-0)');
    assert.equal(normal.attrs['stroke-dasharray'], undefined);
    assert.equal(normal.attrs['fill-opacity'], '0.7');
    assert.equal(silence.attrs.stroke, 'var(--color-fg-muted)');
    assert.equal(silence.attrs['stroke-dasharray'], '2.5 2');
    assert.equal(silence.attrs['stroke-width'], '1.75');

    const filledCircles = svg.querySelector('g.cc-nuage-pleins').children;
    assert.equal(filledCircles.length, 1);
    assert.equal(filledCircles[0].attrs.fill, 'var(--cc-serie-0)');
    assert.equal(filledCircles[0].attrs.stroke, 'var(--color-panel)');
    assert.ok(Number(filledCircles[0].attrs.r) > Number(normal.attrs.r));

    const targets = svg.querySelector('g.cc-nuage-cibles').children;
    assert.deepEqual(targets.map(c => c.attrs.class), ['cc-cible-creux', 'cc-cible-creux', 'cc-cible-plein']);

    // Without a high band ([5, 180]): no // symbol should appear.
    const elLow = createNode('div');
    elLow.clientWidth = 400;
    drawSlopes(elLow, createCtx({
      tables: {
        pentes: [
          { debut: '2026-11-10T08:00', fin: '2026-11-10T14:00', heures: 6, ecart: 10, plafond: 5, silence: false },
          { debut: '2026-11-11T08:00', fin: '2026-11-11T14:00', heures: 6, ecart: 10, plafond: 180, silence: false },
        ],
      },
    }));
    assert.equal(elLow.querySelector('g.cc-axe-coupe'), null);
  });
});

test('drawCap5h: whiskers at narrow width, filled dots on top, and daily tooltip', () => {
  withSvgEnv(() => {
    const el = createNode('div');
    el.clientWidth = 400;
    const plafonds5h = [];
    // 5 days * 8 projections = 40 projections (> threshold at 400 px), plus 1 isolated day and 2 reached caps.
    for (let d = 10; d <= 14; d++) {
      for (let h = 8; h < 16; h++) {
        plafonds5h.push({
          moment: `2026-11-${d}T${String(h).padStart(2, '0')}:00`,
          etat: 'projete',
          pct: 52 + h,
          plafond: 38 + (h % 4) * 2,
          sortie: 10000 + (h % 4) * 1000,
        });
      }
    }
    plafonds5h.push({ moment: '2026-11-15T11:00', etat: 'projete', pct: 70, plafond: 42, sortie: 12000 });
    plafonds5h.push({ moment: '2026-11-12T18:00', etat: 'atteint', pct: null, plafond: 41, sortie: 11500 });
    plafonds5h.push({ moment: '2026-11-14T19:00', etat: 'atteint', pct: null, plafond: 43, sortie: 12500 });

    drawCap5h(el, createCtx({ tables: { plafonds5h } }));

    const svg = el.querySelector('svg');
    assert.ok(svg.querySelector('g.cc-axe-coupe'));
    const whiskerLayer = svg.querySelector('g.cc-nuage-moustaches');
    assert.ok(whiskerLayer, 'whiskers expected on dense scatter');
    assert.equal(whiskerLayer.querySelectorAll('line.cc-moustache-tige').length, 5);
    assert.equal(whiskerLayer.querySelectorAll('line.cc-moustache-med').length, 5);

    // 1 isolated hollow dot (Nov 15) + 2 filled dots always drawn on top.
    assert.equal(svg.querySelector('g.cc-nuage-creux').children.length, 1);
    assert.equal(svg.querySelector('g.cc-nuage-pleins').children.length, 2);

    const layerClasses = svg.children.map(g => g.attrs.class).filter(Boolean);
    assert.ok(layerClasses.indexOf('cc-nuage-moustaches') < layerClasses.indexOf('cc-nuage-pleins'));

    // Hover target order: whiskers (rect), then hollow dots, then filled dots last.
    const targets = svg.querySelector('g.cc-nuage-cibles').children;
    assert.equal(targets.filter(c => c.tag === 'rect').length, 5);
    assert.equal(targets[targets.length - 1].attrs.class, 'cc-cible-plein');
    assert.equal(targets[targets.length - 2].attrs.class, 'cc-cible-plein');

    // Hovering a whisker: daily tooltip with x8, projected, $ range, and output token range.
    const firstWhisker = targets.find(c => c.tag === 'rect');
    firstWhisker.listeners.pointermove({});
    const tip = el.querySelector('div.cc-tip');
    assert.equal(tip.hidden, false);
    const tipLines = tip.children.map(nodeText);
    assert.match(tipLines[0], /10 novembre/);
    assert.match(tipLines[1], /^×8 · projeté \(\d+ %\)$/);
    assert.match(tipLines[2], /^Plafond : 38 \$ – 44 \$ \(41 \$\)$/);
    assert.match(tipLines[3], /^Jetons de sortie : 10k – 13k \(11\.5k\)$/);

    // Token mode: whiskers plot output tokens and the tooltip keeps dollars and tokens clearly separate.
    const elTokens = createNode('div');
    elTokens.clientWidth = 400;
    drawCap5h(elTokens, createCtx({ tables: { plafonds5h }, inTokens: true }));
    assert.equal(elTokens.querySelectorAll('line.cc-moustache-tige').length, 5);
    assert.ok(elTokens.querySelector('g.cc-axe-coupe'));
    const tokenTarget = elTokens.querySelector('g.cc-nuage-cibles').children.find(c => c.tag === 'rect');
    tokenTarget.listeners.pointermove({});
    const tokenLines = elTokens.querySelector('div.cc-tip').children.map(nodeText);
    assert.match(tokenLines[2], /^Plafond : 38 \$ – 44 \$ \(41 \$\)$/);
    assert.match(tokenLines[3], /^Jetons de sortie : 10k – 13k \(11\.5k\)$/);

    // Token mode with missing $ cap: tooltip shows "—" instead of tokens labeled as $.
    const noUsd = plafonds5h.map(r => ({ ...r, plafond: null }));
    const elNoUsd = createNode('div');
    elNoUsd.clientWidth = 400;
    drawCap5h(elNoUsd, createCtx({ tables: { plafonds5h: noUsd }, inTokens: true }));
    const noUsdTarget = elNoUsd.querySelector('g.cc-nuage-cibles').children.find(c => c.tag === 'rect');
    noUsdTarget.listeners.pointermove({});
    const noUsdLines = elNoUsd.querySelector('div.cc-tip').children.map(nodeText);
    assert.equal(noUsdLines[2], 'Plafond : —');
    assert.match(noUsdLines[3], /^Jetons de sortie : 10k – 13k \(11\.5k\)$/);

    // Sparse scatter: no whiskers, all projections stay individual hollow dots.
    const elSparse = createNode('div');
    elSparse.clientWidth = 520;
    drawCap5h(elSparse, createCtx({ tables: { plafonds5h: plafonds5h.slice(0, 6) } }));
    assert.equal(elSparse.querySelector('g.cc-nuage-moustaches'), null);
    assert.equal(elSparse.querySelector('g.cc-nuage-creux').children.length, 6);
  });
});

// Tooltip lines of the first bar on a cap card (single-row table)
function capTooltipLines(draw, tableName, row, inTokens = false) {
  const el = createNode('div');
  el.clientWidth = 520;
  draw(el, createCtx({ tables: { [tableName]: [row], forfaits: [] }, inTokens }));
  const target = el.querySelectorAll('rect').find(r => r.listeners?.pointermove);
  target.listeners.pointermove({});
  return el.querySelector('div.cc-tip').children.map(nodeText);
}

test('drawCap (#135): Fable credits share in tooltip, and "at least" excludes those credits', () => {
  withSvgEnv(() => {
    const tipLines = (fields, inTokens = false) => capTooltipLines(drawCap, 'plafondsHebdo', {
      semaine: '2026-11-22', etat: 'enCours', consomme: 140, plafond: null, sortie: null, consommeSortie: 45000,
      borneBasse: 140, borneBasseSortie: 45000, ...fields,
    }, inTokens);
    const credits = { coutCredits: 100, sortieCredits: 25000, borneBasse: 40, borneBasseSortie: 20000 };
    const withCredits = tipLines(credits);
    assert.ok(withCredits.includes('Consommé : 140 $'), withCredits.join(' | '));
    assert.ok(withCredits.includes('dont Fable sur crédits : 100 $'), withCredits.join(' | '));
    assert.ok(withCredits.includes('Plafond : au moins 40 $'), withCredits.join(' | '));
    assert.ok(tipLines(credits, true).includes('dont Fable sur crédits : 25k'));
    // Without the key (columns absent) or with zero Fable credits that week: previous tooltip
    for (const fields of [{}, { coutCredits: 0, sortieCredits: 0 }]) {
      const without = tipLines(fields);
      assert.ok(!without.some(l => l.includes('crédits')), without.join(' | '));
      assert.ok(without.includes('Plafond : au moins 140 $'), without.join(' | '));
    }
  });
});

test('cap tooltips: "at least" follows the exported lower bound, not total weekly usage', () => {
  withSvgEnv(() => {
    const cards = [[drawCap, 'plafondsHebdo'], [drawFableCap, 'plafondsFable']];
    for (const [draw, table] of cards) {
      const lines = (fields, inTokens) => capTooltipLines(draw, table, {
        semaine: '2026-11-22', debutFenetre: '2026-11-22T10:00', etat: 'pasAtteint', plafond: null, sortie: null,
        consomme: 270, consommeSortie: 240000, coupeePremier: '2026-11-24T01:00', coupeeDepuis: '2026-11-24T01:00',
        borneBasse: 180, borneBasseSortie: 150000, ...fields,
      }, inTokens);
      const dollars = lines({});
      assert.ok(dollars.includes('Consommé : 270 $'), dollars.join(' | '));
      assert.ok(dollars.includes('Plafond : au moins 180 $'), dollars.join(' | '));
      const tokens = lines({}, true);
      assert.ok(tokens.some(l => l.endsWith(' : au moins 150k')), tokens.join(' | '));
      // Undated reset: no justified bound, so no cap line
      const without = lines({ borneBasse: null, borneBasseSortie: null });
      assert.ok(!without.some(l => l.includes('au moins') || l.startsWith('Plafond')), without.join(' | '));
    }
  });
});

test('drawCap: .cc-axe-fixe at margins.l - 1 and integer scroll step (zero clipped labels)', () => {
  withSvgEnv(({ flushRafs }) => {
    // Real #plafond container width at 400x850 (312 px) with 8 weeks: right-aligned scroll
    // must hide 100% of the last hidden bar under .cc-axe-fixe (49 px) and clear the 1st visible bar.
    const el = createNode('div');
    el.clientWidth = 312;
    const plafondsHebdo = Array.from({ length: 8 }, (_, i) => ({
      semaine: `2026-10-${String(1 + i * 2).padStart(2, '0')}`,
      etat: 'atteint',
      consomme: 150,
      plafond: 185,
      sortie: 50000,
      consommeSortie: 40000,
      forfait: 'Max 5x',
    }));

    drawCap(el, createCtx({ tables: { plafondsHebdo, forfaits: [] } }));
    flushRafs();

    const fixedAxis = el.querySelector('svg.cc-axe-fixe');
    assert.ok(fixedAxis, 'fixed axis expected when chart scrolls');
    assert.equal(fixedAxis.attrs.width, '49');
    assert.equal(fixedAxis.attrs.viewBox, '0 0 49 240');

    const svg = el.querySelector('div.cc-defil').querySelector('svg');
    const [, , svgWidth] = svg.attrs.viewBox.split(' ').map(Number);
    const valueLabels = svg.querySelectorAll('text').filter(t => t.textContent === '185 $');
    assert.equal(valueLabels.length, 8);
    const centers = valueLabels.map(t => Number(t.attrs.x));
    const maxScroll = svgWidth - el.clientWidth;
    const halfLabelWidth = 15;
    // Bars 0..2 hidden, bars 3..7 visible: bar 2 ends under 49 px and bar 3 starts with breathing room.
    assert.ok(
      centers[2] - maxScroll + halfLabelWidth <= 49,
      `hidden bar overflows: ${centers[2] - maxScroll + halfLabelWidth} > 49`,
    );
    assert.ok(
      centers[3] - maxScroll - halfLabelWidth >= 60,
      `1st visible bar too close to .cc-axe-fixe: ${centers[3] - maxScroll - halfLabelWidth}`,
    );
    assert.ok(
      svgWidth - (centers[7] + halfLabelWidth) >= 20,
      `last label too close to right edge (${svgWidth})`,
    );
  });
});
