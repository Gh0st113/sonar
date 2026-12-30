// Tests unitaires de l’issue #9 : recadrage Y avec coupure « // », regroupement journalier en moustaches,
// hiérarchie visuelle des nuages (#pentes, #plafond5h) et coussin gauche de .cc-axe-fixe (#plafond).
// Lancer : node --test lib/nuages.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { libelles } from '../../../plugin/dashboard/page/libelles.js';
import { LANGUES, jourLong, dateCourteUTC, dateHeureParis } from '../../../plugin/dashboard/page/dico.js';
import { domaineYNuage, grouperNuageParJour } from '../../../plugin/dashboard/page/graphiques-calcul.js';
import {
  dessinerPentes, dessinerPlafond5h, dessinerPlafond, dessinerPlafondFable,
} from '../../../plugin/dashboard/page/graphiques.js';
import { chargerD3 } from '../tests-dom.mjs';

// Mini-DOM et mini-D3 en mémoire pour vérifier l’ordre réel des calques SVG, les attributs et les infobulles
// sans navigateur ni dépendance externe.
function creerNoeud(tag) {
  const noeud = {
    tag,
    attrs: {},
    style: {},
    dataset: {},
    listeners: {},
    enfants: [],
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
      remove(c) { noeud.classes.delete(c); },
      add(c) { noeud.classes.add(c); },
      contains(c) { return noeud.classes.has(c); },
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
        this.enfants.push(item);
      }
    },
    insertBefore(item, ref) {
      if (typeof item === 'object' && item) item.parent = this;
      const idx = ref ? this.enfants.indexOf(ref) : -1;
      if (idx >= 0) this.enfants.splice(idx, 0, item);
      else this.enfants.push(item);
    },
    replaceChildren(...items) {
      this.enfants = [];
      this.append(...items);
    },
    remove() {
      if (!this.parent) return;
      const idx = this.parent.enfants.indexOf(this);
      if (idx >= 0) this.parent.enfants.splice(idx, 1);
      this.parent = null;
    },
    addEventListener(ev, fn) { this.listeners[ev] = fn; },
    cloneNode() {
      const copie = creerNoeud(this.tag);
      copie.attrs = { ...this.attrs };
      copie.classes = new Set(this.classes);
      copie.textContent = this.textContent;
      for (const e of this.enfants) copie.append(typeof e?.cloneNode === 'function' ? e.cloneNode(true) : e);
      return copie;
    },
    getBoundingClientRect() { return { width: this.clientWidth }; },
    querySelector(sel) { return chercherTous(this, sel)[0] ?? null; },
    querySelectorAll(sel) { return chercherTous(this, sel); },
  };
  return noeud;
}

function correspond(noeud, sel) {
  if (!noeud || typeof noeud !== 'object' || !noeud.tag) return false;
  if (sel.includes('>')) {
    const [parentSel, enfantSel] = sel.split('>').map(s => s.trim());
    return correspond(noeud, enfantSel) && correspond(noeud.parent, parentSel);
  }
  const [tagPart, ...classes] = sel.split('.');
  if (tagPart && noeud.tag !== tagPart) return false;
  return classes.every(c => noeud.classes.has(c));
}

function chercherTous(racine, sel) {
  const res = [];
  const visiter = n => {
    for (const e of n.enfants ?? []) {
      if (correspond(e, sel)) res.push(e);
      if (e && typeof e === 'object' && e.enfants) visiter(e);
    }
  };
  visiter(racine);
  return res;
}

function selectionner(noeuds, donnees = null) {
  const sel = {
    _noeuds: noeuds,
    _donnees: donnees,
    append(tag) {
      const crees = [];
      for (const n of this._noeuds) {
        const e = creerNoeud(tag);
        n.append(e);
        crees.push(e);
      }
      return selectionner(crees);
    },
    insert(tag, beforeSel) {
      const crees = [];
      for (const n of this._noeuds) {
        const ref = beforeSel ? n.querySelector(beforeSel) : null;
        const e = creerNoeud(tag);
        n.insertBefore(e, ref);
        crees.push(e);
      }
      return selectionner(crees);
    },
    select(s) {
      const trouves = this._noeuds.map(n => n.querySelector(s)).filter(Boolean);
      return selectionner(trouves);
    },
    selectAll(s) {
      const trouves = this._noeuds.flatMap(n => n.querySelectorAll(s));
      const parent = this._noeuds[0] ?? null;
      const sous = selectionner(trouves);
      sous._parent = parent;
      return sous;
    },
    data(arr) {
      const parent = this._parent ?? this._noeuds[0];
      return {
        join(tag) {
          const crees = arr.map(d => {
            const e = creerNoeud(tag);
            e.__data__ = d;
            parent.append(e);
            return e;
          });
          return selectionner(crees, arr);
        },
      };
    },
    datum(d) {
      for (const n of this._noeuds) n.__data__ = d;
      return this;
    },
    attr(k, v) {
      this._noeuds.forEach((n, i) => {
        const val = typeof v === 'function' ? v(n.__data__, i) : v;
        n.setAttribute(k, val);
      });
      return this;
    },
    style(k, v) {
      this._noeuds.forEach((n, i) => {
        n.style[k] = typeof v === 'function' ? v(n.__data__, i) : v;
      });
      return this;
    },
    text(v) {
      this._noeuds.forEach((n, i) => {
        n.textContent = String(typeof v === 'function' ? v(n.__data__, i) : v);
      });
      return this;
    },
    on(ev, fn) {
      for (const n of this._noeuds) n.listeners[ev] = e => fn(e, n.__data__);
      return this;
    },
    call(fn) {
      fn(this);
      return this;
    },
    remove() {
      for (const n of this._noeuds) n.remove();
      return this;
    },
    node() { return this._noeuds[0] ?? null; },
  };
  return sel;
}

function creerD3Factice() {
  const scaleLinear = (dom = [0, 1], rng = [0, 1]) => {
    let d = [...dom];
    let r = [...rng];
    const fn = v => (d[1] === d[0] ? r[0] : r[0] + ((v - d[0]) / (d[1] - d[0])) * (r[1] - r[0]));
    fn.domain = x => (x ? ((d = [...x]), fn) : [...d]);
    fn.range = x => (x ? ((r = [...x]), fn) : [...r]);
    fn.nice = () => {
      // Arrondi léger façon d3.nice : préserve un domaine strictement positif quand bas > 0.
      const pas = Math.max(1, Math.pow(10, Math.floor(Math.log10(Math.max(1e-6, d[1] - d[0])))) / 2);
      if (d[0] > 0) d[0] = Math.max(0, Math.floor(d[0] / pas) * pas);
      d[1] = Math.ceil(d[1] / pas) * pas;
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
    const calcul = () => {
      const n = dom.length || 1;
      const step = (rng[1] - rng[0]) / (n + pad);
      const bw = step * (1 - pad);
      const debut = rng[0] + step * pad;
      return { step, bw, debut };
    };
    const fn = cle => {
      const idx = dom.indexOf(cle);
      const { step, debut } = calcul();
      return idx < 0 ? undefined : debut + idx * step;
    };
    fn.padding = p => { pad = p; return fn; };
    fn.bandwidth = () => calcul().bw;
    fn.step = () => calcul().step;
    fn.range = () => [...rng];
    fn.domain = () => [...dom];
    return fn;
  };
  const axeFactice = () => {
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
    select: el => selectionner([el]),
    scaleLinear,
    scaleUtc,
    utcDay: chargerD3().utcDay, // le vrai : compter des jours n'est pas ce que ce test simule
    scaleBand,
    axisLeft: axeFactice,
    axisBottom: axeFactice,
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

function avecEnvironnementSvg(fn) {
  const docAvant = globalThis.document;
  const d3Avant = globalThis.d3;
  const rafAvant = globalThis.requestAnimationFrame;
  const langueAvant = libelles.langue;
  const formatsAvant = libelles.formats;
  const rafs = [];
  globalThis.document = {
    createElement: creerNoeud,
    createTextNode: texte => ({ texte: String(texte) }),
    getElementById: () => null,
    querySelectorAll: () => [],
  };
  globalThis.d3 = creerD3Factice();
  globalThis.requestAnimationFrame = cb => { rafs.push(cb); };
  libelles.langue = 'fr';
  libelles.formats = LANGUES.fr;
  try {
    return fn({ executerRafs: () => { while (rafs.length) rafs.shift()(); } });
  } finally {
    globalThis.document = docAvant;
    globalThis.d3 = d3Avant;
    globalThis.requestAnimationFrame = rafAvant;
    libelles.langue = langueAvant;
    libelles.formats = formatsAvant;
  }
}

function creerCtx({ tables, enJetons = false, dernierJour = '2026-11-20' }) {
  const fmtUsd = v => `${Math.round(v)} $`;
  const fmtCompact = v => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(v));
  return {
    langue: 'fr',
    periode: 'tout',
    dernierJour: () => dernierJour,
    fuseau: () => 'Europe/Paris',
    enJetons: () => enJetons,
    table: nom => (tables[nom] ? { status: 'ok', data: tables[nom] } : { status: 'ok', data: [] }),
    usd: fmtUsd,
    compact: fmtCompact,
    fmt: v => (enJetons ? fmtCompact(v) : fmtUsd(v)),
    int: v => String(v),
    dec: v => String(v).replace('.', ','),
    jourCourt: j => j.slice(5),
    jourLong: (j, multi) => jourLong(j, 'fr', multi),
    jourParis: d => d.toISOString().slice(0, 10),
    dateCourteUTC: (d, multi) => dateCourteUTC(d, 'fr', multi),
    dateHeureParis: (d, multi) => dateHeureParis(d, 'fr', multi, 'Europe/Paris'),
  };
}

function texteNoeud(noeud) {
  if (typeof noeud === 'string') return noeud;
  if (noeud && typeof noeud.texte === 'string') return noeud.texte;
  if (!noeud) return '';
  return (noeud.textContent || '') + (noeud.enfants ?? []).map(texteNoeud).join('');
}

test('domaineYNuage : recadrage haut, valeur unique, bande proche de zéro et tableau vide', () => {
  // Bande serrée haute (ex. #pentes autour de 180 $) : coupe l’axe pour dégager le relief.
  const haut = domaineYNuage([172, 180, 188]);
  assert.equal(haut.brise, true);
  assert.ok(haut.domaine[0] > 100, `bas attendu > 100, reçu ${haut.domaine[0]}`);
  assert.ok(haut.domaine[0] < 172 && haut.domaine[1] > 188);

  // Valeur unique : bande respirante autour du point (pas de domaine plat [180, 180]).
  const unique = domaineYNuage([180]);
  assert.equal(unique.brise, true);
  assert.ok(unique.domaine[0] > 0 && unique.domaine[0] < 180 && unique.domaine[1] > 180);

  // Valeurs étalées proches de zéro : repart de 0 sans coupure.
  const etale = domaineYNuage([10, 180]);
  assert.equal(etale.brise, false);
  assert.equal(etale.domaine[0], 0);
  assert.equal(etale.domaine[1], 180 * 1.08);

  // Seuil exact des 45 % : 45/100 ne coupe pas, 46/100 coupe.
  assert.equal(domaineYNuage([45, 100], 1.1).brise, false);
  assert.ok(Math.abs(domaineYNuage([45, 100], 1.1).domaine[1] - 110) < 1e-9);
  assert.equal(domaineYNuage([46, 100]).brise, true);

  // Un point à zéro empêche la coupure d’axe (ne doit pas être écarté ni sortir du cadre).
  const avecZero = domaineYNuage([0, 180]);
  assert.equal(avecZero.brise, false);
  assert.equal(avecZero.domaine[0], 0);
  assert.equal(avecZero.domaine[1], 180 * 1.08);

  // Tableau vide ou sans valeur positive finie : repli propre [0, 1].
  assert.deepEqual(domaineYNuage([]), { domaine: [0, 1], brise: false });
  assert.deepEqual(domaineYNuage([0, -5, NaN, Infinity, null]), { domaine: [0, 1], brise: false });
});

test('grouperNuageParJour : conserve les pleins et jours seuls, calcule les moustaches exactes', () => {
  const rows = [
    // Jour 1 : 4 projections + 1 limite atteinte (doit rester dans pleins)
    { t: new Date('2026-11-10T08:00:00Z'), etat: 'projete', pct: 55, plafond: 40, usd: 40, sortie: 1000 },
    { t: new Date('2026-11-10T10:00:00Z'), etat: 'projete', pct: 62, plafond: 42, usd: 42, sortie: 1200 },
    { t: new Date('2026-11-10T14:00:00Z'), etat: 'projete', pct: 71, plafond: 46, usd: 46, sortie: 1600 },
    { t: new Date('2026-11-10T18:00:00Z'), etat: 'projete', pct: 80, plafond: 50, usd: 50, sortie: 2000 },
    { t: new Date('2026-11-10T19:00:00Z'), etat: 'atteint', pct: null, plafond: 44, usd: 44, sortie: 1400 },
    // Jour 2 : 1 seule projection → reste dans creuxIndividuels
    { t: new Date('2026-11-11T12:00:00Z'), etat: 'projete', pct: 60, plafond: 41, usd: 41, sortie: 1100 },
    // Jour 3 : 3 projections (nombre impair)
    { t: new Date('2026-11-12T09:00:00Z'), etat: 'projete', pct: 50, plafond: 38, usd: 38, sortie: 900 },
    { t: new Date('2026-11-12T12:00:00Z'), etat: 'projete', pct: 65, plafond: 43, usd: 43, sortie: 1300 },
    { t: new Date('2026-11-12T15:00:00Z'), etat: 'projete', pct: 75, plafond: 49, usd: 49, sortie: 1900 },
  ];
  const opts = { estPlein: r => r.etat === 'atteint', jourDe: r => r.t.toISOString().slice(0, 10) };

  const inactif = grouperNuageParJour(rows, { ...opts, actif: false });
  assert.equal(inactif.pleins.length, 1);
  assert.equal(inactif.creuxIndividuels.length, 8);
  assert.deepEqual(inactif.moustaches, []);

  const actif = grouperNuageParJour(rows, { ...opts, actif: true });
  assert.equal(actif.pleins.length, 1);
  assert.equal(actif.pleins[0].plafond, 44);
  assert.equal(actif.creuxIndividuels.length, 1);
  assert.equal(actif.creuxIndividuels[0].plafond, 41);
  assert.equal(actif.moustaches.length, 2);

  const [m1, m2] = actif.moustaches;
  assert.equal(m1.jour, '2026-11-10');
  assert.equal(m1.nb, 4);
  assert.equal(m1.min, 40);
  assert.equal(m1.max, 50);
  assert.equal(m1.mediane, 44);
  assert.equal(m1.minUsd, 40);
  assert.equal(m1.maxUsd, 50);
  assert.equal(m1.medUsd, 44);
  assert.equal(m1.minSortie, 1000);
  assert.equal(m1.maxSortie, 2000);
  assert.equal(m1.medSortie, 1400);
  assert.equal(m1.medPct, 67);
  assert.equal(m1.t.toISOString(), '2026-11-10T13:00:00.000Z');

  assert.equal(m2.jour, '2026-11-12');
  assert.equal(m2.nb, 3);
  assert.equal(m2.min, 38);
  assert.equal(m2.max, 49);
  assert.equal(m2.mediane, 43);
  assert.equal(m2.medPct, 65);

  // Valeurs absentes ou invalides (pct: null/'', usd: null en mode jetons, NaN) : jamais converties en 0 ou jetons $.
  const invalides = grouperNuageParJour([
    { t: new Date('2026-11-13T08:00:00Z'), etat: 'projete', pct: null, plafond: 10000, usd: null, sortie: 10000 },
    { t: new Date('2026-11-13T12:00:00Z'), etat: 'projete', pct: '', plafond: 14000, usd: NaN, sortie: 14000 },
    { t: new Date('2026-11-13T16:00:00Z'), etat: 'projete', pct: 'null', plafond: NaN, usd: null, sortie: NaN },
  ], { ...opts, actif: true });
  assert.equal(invalides.moustaches.length, 1);
  const [mInv] = invalides.moustaches;
  assert.equal(mInv.medPct, null);
  assert.equal(mInv.minUsd, null);
  assert.equal(mInv.maxUsd, null);
  assert.equal(mInv.medUsd, null);
  assert.equal(mInv.min, 10000);
  assert.equal(mInv.max, 14000);
  assert.equal(mInv.mediane, 12000);
  assert.equal(mInv.medSortie, 12000);
});

test('dessinerPentes : coupure Y « // », style distinct des silences et pleins au premier plan', () => {
  avecEnvironnementSvg(() => {
    const el = creerNoeud('div');
    el.clientWidth = 400;
    const pentes = [
      { debut: '2026-11-10T08:00', fin: '2026-11-10T14:00', heures: 6, ecart: 10, plafond: 180, silence: false },
      { debut: '2026-11-11T08:00', fin: '2026-11-12T10:00', heures: 26, ecart: 15, plafond: 175, silence: false },
      { debut: '2026-11-13T08:00', fin: '2026-11-13T15:00', heures: 7, ecart: 12, plafond: 186, silence: true },
    ];
    dessinerPentes(el, creerCtx({ tables: { pentes } }));

    const svg = el.querySelector('svg');
    assert.ok(svg);
    // Coupure d’axe présente car [175, 186] est loin de zéro, sous les montants, dans l'axe recopié à gauche.
    const brisure = svg.querySelector('g.cc-axe-coupe');
    assert.ok(brisure, 'symbole // attendu sur bande haute');
    assert.equal(brisure.attrs['aria-hidden'], 'true');
    assert.equal(brisure.attrs.transform, 'translate(-6,211)');
    assert.ok(brisure.querySelector('rect'));
    assert.equal(brisure.querySelector('path').attrs.d, 'M-3,-1 L3,-4 M-3,2 L3,-1');

    // Ordre des calques : creux (normal + silence) avant pleins, et cibles pleins après cibles creux.
    const classesCalques = svg.enfants.map(g => g.attrs.class).filter(Boolean);
    assert.ok(classesCalques.indexOf('cc-nuage-creux') < classesCalques.indexOf('cc-nuage-pleins'));
    assert.ok(classesCalques.indexOf('cc-nuage-pleins') < classesCalques.indexOf('cc-nuage-cibles'));

    const cerclesCreux = svg.querySelector('g.cc-nuage-creux').enfants;
    assert.equal(cerclesCreux.length, 2);
    const [normal, silence] = cerclesCreux;
    assert.equal(normal.attrs.stroke, 'var(--cc-serie-0)');
    assert.equal(normal.attrs['stroke-dasharray'], undefined);
    assert.equal(normal.attrs['fill-opacity'], '0.7');
    assert.equal(silence.attrs.stroke, 'var(--color-fg-muted)');
    assert.equal(silence.attrs['stroke-dasharray'], '2.5 2');
    assert.equal(silence.attrs['stroke-width'], '1.75');

    const cerclesPleins = svg.querySelector('g.cc-nuage-pleins').enfants;
    assert.equal(cerclesPleins.length, 1);
    assert.equal(cerclesPleins[0].attrs.fill, 'var(--cc-serie-0)');
    assert.equal(cerclesPleins[0].attrs.stroke, 'var(--color-panel)');
    assert.ok(Number(cerclesPleins[0].attrs.r) > Number(normal.attrs.r));

    const cibles = svg.querySelector('g.cc-nuage-cibles').enfants;
    assert.deepEqual(cibles.map(c => c.attrs.class), ['cc-cible-creux', 'cc-cible-creux', 'cc-cible-plein']);

    // Sans bande haute ([5, 180]) : aucun symbole // ne doit apparaître.
    const elBas = creerNoeud('div');
    elBas.clientWidth = 400;
    dessinerPentes(elBas, creerCtx({
      tables: {
        pentes: [
          { debut: '2026-11-10T08:00', fin: '2026-11-10T14:00', heures: 6, ecart: 10, plafond: 5, silence: false },
          { debut: '2026-11-11T08:00', fin: '2026-11-11T14:00', heures: 6, ecart: 10, plafond: 180, silence: false },
        ],
      },
    }));
    assert.equal(elBas.querySelector('g.cc-axe-coupe'), null);
  });
});

test('dessinerPlafond5h : moustaches à faible largeur, pleins prioritaires et infobulle journalière', () => {
  avecEnvironnementSvg(() => {
    const el = creerNoeud('div');
    el.clientWidth = 400;
    const plafonds5h = [];
    // 5 jours × 8 projections = 40 projections (> seuil à 400 px), plus 1 jour isolé et 2 limites atteintes.
    for (let j = 10; j <= 14; j++) {
      for (let h = 8; h < 16; h++) {
        plafonds5h.push({
          moment: `2026-11-${j}T${String(h).padStart(2, '0')}:00`,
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

    dessinerPlafond5h(el, creerCtx({ tables: { plafonds5h } }));

    const svg = el.querySelector('svg');
    assert.ok(svg.querySelector('g.cc-axe-coupe'));
    const calqueMoustaches = svg.querySelector('g.cc-nuage-moustaches');
    assert.ok(calqueMoustaches, 'moustaches attendues sur nuage dense');
    assert.equal(calqueMoustaches.querySelectorAll('line.cc-moustache-tige').length, 5);
    assert.equal(calqueMoustaches.querySelectorAll('line.cc-moustache-med').length, 5);

    // 1 point creux isolé (le 15/11) + 2 points pleins toujours dessinés au-dessus.
    assert.equal(svg.querySelector('g.cc-nuage-creux').enfants.length, 1);
    assert.equal(svg.querySelector('g.cc-nuage-pleins').enfants.length, 2);

    const classesCalques = svg.enfants.map(g => g.attrs.class).filter(Boolean);
    assert.ok(classesCalques.indexOf('cc-nuage-moustaches') < classesCalques.indexOf('cc-nuage-pleins'));

    // Ordre des cibles de survol : moustaches (rect), puis creux, puis pleins en dernier.
    const cibles = svg.querySelector('g.cc-nuage-cibles').enfants;
    assert.equal(cibles.filter(c => c.tag === 'rect').length, 5);
    assert.equal(cibles[cibles.length - 1].attrs.class, 'cc-cible-plein');
    assert.equal(cibles[cibles.length - 2].attrs.class, 'cc-cible-plein');

    // Survol d’une moustache : infobulle journalière avec ×8, projeté, fourchette $ et fourchette jetons.
    const premiereMoustache = cibles.find(c => c.tag === 'rect');
    premiereMoustache.listeners.pointermove({});
    const tip = el.querySelector('div.cc-tip');
    assert.equal(tip.hidden, false);
    const lignesTip = tip.enfants.map(texteNoeud);
    assert.match(lignesTip[0], /10 novembre/);
    assert.match(lignesTip[1], /^×8 · projeté \(\d+ %\)$/);
    assert.match(lignesTip[2], /^Plafond : 38 \$ – 44 \$ \(41 \$\)$/);
    assert.match(lignesTip[3], /^Jetons de sortie : 10k – 13k \(11\.5k\)$/);

    // Mode jetons : les moustaches tracent les jetons de sortie et l’infobulle garde dollars et jetons sans confusion.
    const elJetons = creerNoeud('div');
    elJetons.clientWidth = 400;
    dessinerPlafond5h(elJetons, creerCtx({ tables: { plafonds5h }, enJetons: true }));
    assert.equal(elJetons.querySelectorAll('line.cc-moustache-tige').length, 5);
    assert.ok(elJetons.querySelector('g.cc-axe-coupe'));
    const cibleJet = elJetons.querySelector('g.cc-nuage-cibles').enfants.find(c => c.tag === 'rect');
    cibleJet.listeners.pointermove({});
    const lignesJet = elJetons.querySelector('div.cc-tip').enfants.map(texteNoeud);
    assert.match(lignesJet[2], /^Plafond : 38 \$ – 44 \$ \(41 \$\)$/);
    assert.match(lignesJet[3], /^Jetons de sortie : 10k – 13k \(11\.5k\)$/);

    // Mode jetons avec plafond $ absent : l’infobulle affiche « — » plutôt que des jetons en $.
    const sansUsd = plafonds5h.map(r => ({ ...r, plafond: null }));
    const elSansUsd = creerNoeud('div');
    elSansUsd.clientWidth = 400;
    dessinerPlafond5h(elSansUsd, creerCtx({ tables: { plafonds5h: sansUsd }, enJetons: true }));
    const cibleSansUsd = elSansUsd.querySelector('g.cc-nuage-cibles').enfants.find(c => c.tag === 'rect');
    cibleSansUsd.listeners.pointermove({});
    const lignesSansUsd = elSansUsd.querySelector('div.cc-tip').enfants.map(texteNoeud);
    assert.equal(lignesSansUsd[2], 'Plafond : —');
    assert.match(lignesSansUsd[3], /^Jetons de sortie : 10k – 13k \(11\.5k\)$/);

    // Nuage peu dense : pas de moustaches, toutes les projections restent des points creux individuels.
    const elClair = creerNoeud('div');
    elClair.clientWidth = 520;
    dessinerPlafond5h(elClair, creerCtx({ tables: { plafonds5h: plafonds5h.slice(0, 6) } }));
    assert.equal(elClair.querySelector('g.cc-nuage-moustaches'), null);
    assert.equal(elClair.querySelector('g.cc-nuage-creux').enfants.length, 6);
  });
});

// Lignes de l’infobulle de la première barre d’une carte de plafond (table à une ligne)
function lignesInfobullePlafond(dessiner, nomTable, ligne, enJetons = false) {
  const el = creerNoeud('div');
  el.clientWidth = 520;
  dessiner(el, creerCtx({ tables: { [nomTable]: [ligne], forfaits: [] }, enJetons }));
  const cible = el.querySelectorAll('rect').find(r => r.listeners?.pointermove);
  cible.listeners.pointermove({});
  return el.querySelector('div.cc-tip').enfants.map(texteNoeud);
}

test('dessinerPlafond (#135) : part de Fable sur crédits dans l’infobulle, et « au moins » sans ces crédits', () => {
  avecEnvironnementSvg(() => {
    const lignesTip = (champs, enJetons = false) => lignesInfobullePlafond(dessinerPlafond, 'plafondsHebdo', {
      semaine: '2026-11-22', etat: 'enCours', consomme: 140, plafond: null, sortie: null, consommeSortie: 45000,
      borneBasse: 140, borneBasseSortie: 45000, ...champs,
    }, enJetons);
    const credits = { coutCredits: 100, sortieCredits: 25000, borneBasse: 40, borneBasseSortie: 20000 };
    const avec = lignesTip(credits);
    assert.ok(avec.includes('Consommé : 140 $'), avec.join(' | '));
    assert.ok(avec.includes('dont Fable sur crédits : 100 $'), avec.join(' | '));
    assert.ok(avec.includes('Plafond : au moins 40 $'), avec.join(' | '));
    assert.ok(lignesTip(credits, true).includes('dont Fable sur crédits : 25k'));
    // Sans la clé (colonnes absentes) ou sans Fable cette semaine-là : infobulle d'avant
    for (const champs of [{}, { coutCredits: 0, sortieCredits: 0 }]) {
      const sans = lignesTip(champs);
      assert.ok(!sans.some(l => l.includes('crédits')), sans.join(' | '));
      assert.ok(sans.includes('Plafond : au moins 140 $'), sans.join(' | '));
    }
  });
});

test('infobulle des plafonds : « au moins » suit la borne basse exportée, pas le consommé de la semaine', () => {
  avecEnvironnementSvg(() => {
    const cartes = [[dessinerPlafond, 'plafondsHebdo'], [dessinerPlafondFable, 'plafondsFable']];
    for (const [dessiner, table] of cartes) {
      const lignes = (champs, enJetons) => lignesInfobullePlafond(dessiner, table, {
        semaine: '2026-11-22', debutFenetre: '2026-11-22T10:00', etat: 'pasAtteint', plafond: null, sortie: null,
        consomme: 270, consommeSortie: 240000, coupeePremier: '2026-11-24T01:00', coupeeDepuis: '2026-11-24T01:00',
        borneBasse: 180, borneBasseSortie: 150000, ...champs,
      }, enJetons);
      const dollars = lignes({});
      assert.ok(dollars.includes('Consommé : 270 $'), dollars.join(' | '));
      assert.ok(dollars.includes('Plafond : au moins 180 $'), dollars.join(' | '));
      const jetons = lignes({}, true);
      assert.ok(jetons.some(l => l.endsWith(' : au moins 150k')), jetons.join(' | '));
      // Reset sans heure : aucune borne justifiée, donc aucune ligne de plafond
      const sans = lignes({ borneBasse: null, borneBasseSortie: null });
      assert.ok(!sans.some(l => l.includes('au moins') || l.startsWith('Plafond')), sans.join(' | '));
    }
  });
});

test('dessinerPlafond : .cc-axe-fixe à marges.l - 1 et pas entier au défilement (zéro étiquette rognée)', () => {
  avecEnvironnementSvg(({ executerRafs }) => {
    // Largeur réelle du conteneur #plafond en 400×850 (312 px) avec 8 semaines : le défilement calé à droite
    // doit masquer 100 % de la dernière barre cachée sous .cc-axe-fixe (49 px) et dégager la 1re barre visible.
    const el = creerNoeud('div');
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

    dessinerPlafond(el, creerCtx({ tables: { plafondsHebdo, forfaits: [] } }));
    executerRafs();

    const axeFixe = el.querySelector('svg.cc-axe-fixe');
    assert.ok(axeFixe, 'axe fixe attendu quand le graphe défile');
    assert.equal(axeFixe.attrs.width, '49');
    assert.equal(axeFixe.attrs.viewBox, '0 0 49 240');

    const svg = el.querySelector('div.cc-defil').querySelector('svg');
    const [, , largeurSvg] = svg.attrs.viewBox.split(' ').map(Number);
    const etiquettes = svg.querySelectorAll('text').filter(t => t.textContent === '185 $');
    assert.equal(etiquettes.length, 8);
    const centres = etiquettes.map(t => Number(t.attrs.x));
    const maxScroll = largeurSvg - el.clientWidth;
    const demiLargeurEtiquette = 15;
    // Barres 0..2 cachées, barres 3..7 visibles : la barre 2 finit sous 49 px et la barre 3 démarre avec de l’air.
    assert.ok(
      centres[2] - maxScroll + demiLargeurEtiquette <= 49,
      `barre cachée déborde : ${centres[2] - maxScroll + demiLargeurEtiquette} > 49`,
    );
    assert.ok(
      centres[3] - maxScroll - demiLargeurEtiquette >= 60,
      `1re barre visible trop près de .cc-axe-fixe : ${centres[3] - maxScroll - demiLargeurEtiquette}`,
    );
    assert.ok(
      largeurSvg - (centres[7] + demiLargeurEtiquette) >= 20,
      `dernière étiquette trop proche du bord droit (${largeurSvg})`,
    );
  });
});
