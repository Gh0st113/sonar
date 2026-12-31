// Minimal DOM and real D3, so tests can draw the page charts without a browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export class Node {
  constructor(tag) {
    Object.assign(this, { tagName: tag, children: [], attrs: new Map(), listeners: {}, text: '', dataset: {} });
    this.styles = new Map();
    this.style = {
      setProperty: (name, v) => this.styles.set(name, v),
      removeProperty: name => this.styles.delete(name),
    };
    this.classList = {
      remove() {}, add() {},
      toggle: (name, active) => {
        const others = this.className.split(' ').filter(c => c && c !== name);
        this.className = (active ? [...others, name] : others).join(' ');
      },
    };
    this.clientWidth = this.scrollWidth = 1000;
    this.offsetWidth = this.offsetHeight = this.scrollLeft = 0;
  }
  get ownerDocument() { return globalThis.document; }
  get namespaceURI() { return 'http://www.w3.org/2000/svg'; }
  get isConnected() { return this.root || Boolean(this.parentNode?.isConnected); }
  get childNodes() { return this.children; }
  hasChildNodes() { return this.children.length > 0; }
  get firstChild() { return this.children[0] ?? null; }
  get nextSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] ?? null; }
  get className() { return this.getAttribute('class') ?? ''; }
  set className(v) { this.setAttribute('class', v); }
  get textContent() { return this.text + this.children.map(e => e.textContent).join(''); }
  set textContent(v) { this.children = []; this.text = String(v); }
  setAttribute(name, v) {
    this.attrs.set(name, String(v));
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-(.)/g, (_, c) => c.toUpperCase())] = String(v);
  }
  getAttribute(name) { return this.attrs.get(name) ?? null; }
  removeAttribute(name) { this.attrs.delete(name); }
  hasAttribute(name) { return this.attrs.has(name); }
  compareDocumentPosition() { return 4; } // already in order: D3 has nothing to move
  addEventListener(type, f) { this.listeners[type] = f; }
  removeEventListener(type) { delete this.listeners[type]; }
  getBoundingClientRect() { return { width: this.clientWidth }; }
  insertBefore(child, next) {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    this.children.splice(next ? this.children.indexOf(next) : this.children.length, 0, child);
    return child;
  }
  appendChild(child) { return this.insertBefore(child, null); }
  removeChild(child) {
    this.children.splice(this.children.indexOf(child), 1);
    child.parentNode = null;
    return child;
  }
  append(...children) {
    children.forEach(e => this.appendChild(e instanceof Node ? e : globalThis.document.createTextNode(String(e))));
  }
  closest(classSel) {
    for (let p = this; p; p = p.parentNode) if (p.className === classSel.slice(1)) return p;
    return null;
  }
  replaceChildren(...children) {
    this.children.forEach(e => { e.parentNode = null; });
    this.children = [];
    this.text = '';
    this.append(...children);
  }
  contains(target) { return target === this || this.all().includes(target); }
  all() { return this.children.flatMap(e => [e, ...e.all()]); }
  // Selectors used by the page and D3: "tag", ".class", "[data-x]", and descendants ".tick line"
  querySelectorAll(selector) {
    const matches = (n, s) => {
      if (s[0] === '[') return n.hasAttribute(s.slice(1, -1));
      return s[0] === '.' ? n.className.split(' ').includes(s.slice(1)) : n.tagName === s;
    };
    const [last, ...parents] = selector.split(' ').reverse();
    return this.all().filter(n => {
      if (!matches(n, last)) return false;
      return parents.every(s => { for (let p = n.parentNode; p; p = p.parentNode) if (matches(p, s)) return true; });
    });
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

export function createDocument(querySelectorAll = () => []) {
  return {
    documentElement: new Node('html'), querySelectorAll,
    createElement: tag => new Node(tag), createElementNS: (_, tag) => new Node(tag),
    createTextNode: text => { const n = new Node('#text'); n.text = text; return n; },
  };
}

export function loadD3() {
  const sandbox = {};
  const d3Url = new URL('../../plugin/dashboard/page/vendor/d3.v7.min.js', import.meta.url);
  vm.runInNewContext(readFileSync(d3Url, 'utf8'), sandbox);
  return sandbox.d3;
}

// ↺ below the date, inside the frame, and inside the tooltip hover area. The axis is a line at 0: its dates are
// drawn up to 18 px lower
export function belowDate(nodes, marks) {
  const num = (n, name) => Number(n.getAttribute(name));
  const height = Number(nodes.find(n => n.tagName === 'svg').getAttribute('viewBox').split(' ')[3]);
  const axis = Math.max(...nodes.filter(n => n.tagName === 'g')
    .map(n => Number(/^translate\(0,([\d.]+)\)$/.exec(n.getAttribute('transform') ?? '')?.[1] ?? 0)));
  const zones = nodes.filter(n => n.listeners.pointermove);
  for (const mark of marks) {
    const x = num(mark, 'x'), y = num(mark, 'y');
    assert.ok(y - 12 >= axis + 18 && y + 4 <= height, `mark at ${y}, axis at ${axis}, frame height ${height}`);
    assert.ok(zones.some(z => x > num(z, 'x') && x < num(z, 'x') + num(z, 'width')
      && y <= num(z, 'y') + num(z, 'height')), 'no tooltip over the mark');
  }
}
