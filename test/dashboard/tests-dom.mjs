// DOM réduit au strict nécessaire et vrai D3, pour que les tests dessinent les graphiques de la page sans navigateur.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export class Noeud {
  constructor(balise) {
    Object.assign(this, { tagName: balise, enfants: [], attributs: new Map(), ecouteurs: {}, texte: '', dataset: {} });
    this.styles = new Map();
    this.style = { setProperty: (nom, v) => this.styles.set(nom, v), removeProperty: nom => this.styles.delete(nom) };
    this.classList = {
      remove() {}, add() {},
      toggle: (nom, actif) => {
        const autres = this.className.split(' ').filter(c => c && c !== nom);
        this.className = (actif ? [...autres, nom] : autres).join(' ');
      },
    };
    this.clientWidth = this.scrollWidth = 1000;
    this.offsetWidth = this.offsetHeight = this.scrollLeft = 0;
  }
  get ownerDocument() { return globalThis.document; }
  get namespaceURI() { return 'http://www.w3.org/2000/svg'; }
  get isConnected() { return this.racine || Boolean(this.parentNode?.isConnected); }
  get children() { return this.enfants; }
  get childNodes() { return this.enfants; }
  hasChildNodes() { return this.enfants.length > 0; }
  get firstChild() { return this.enfants[0] ?? null; }
  get nextSibling() { return this.parentNode?.enfants[this.parentNode.enfants.indexOf(this) + 1] ?? null; }
  get className() { return this.getAttribute('class') ?? ''; }
  set className(v) { this.setAttribute('class', v); }
  get textContent() { return this.texte + this.enfants.map(e => e.textContent).join(''); }
  set textContent(v) { this.enfants = []; this.texte = String(v); }
  setAttribute(nom, v) {
    this.attributs.set(nom, String(v));
    if (nom.startsWith('data-')) this.dataset[nom.slice(5).replace(/-(.)/g, (_, c) => c.toUpperCase())] = String(v);
  }
  getAttribute(nom) { return this.attributs.get(nom) ?? null; }
  removeAttribute(nom) { this.attributs.delete(nom); }
  hasAttribute(nom) { return this.attributs.has(nom); }
  compareDocumentPosition() { return 4; } // déjà dans l'ordre : D3 n'a rien à déplacer
  addEventListener(type, f) { this.ecouteurs[type] = f; }
  removeEventListener(type) { delete this.ecouteurs[type]; }
  getBoundingClientRect() { return { width: this.clientWidth }; }
  insertBefore(enfant, suivant) {
    enfant.parentNode?.removeChild(enfant);
    enfant.parentNode = this;
    this.enfants.splice(suivant ? this.enfants.indexOf(suivant) : this.enfants.length, 0, enfant);
    return enfant;
  }
  appendChild(enfant) { return this.insertBefore(enfant, null); }
  removeChild(enfant) { this.enfants.splice(this.enfants.indexOf(enfant), 1); enfant.parentNode = null; return enfant; }
  append(...enfants) {
    enfants.forEach(e => this.appendChild(e instanceof Noeud ? e : globalThis.document.createTextNode(String(e))));
  }
  closest(classe) {
    for (let p = this; p; p = p.parentNode) if (p.className === classe.slice(1)) return p;
    return null;
  }
  replaceChildren(...enfants) {
    this.enfants.forEach(e => { e.parentNode = null; });
    this.enfants = [];
    this.texte = '';
    this.append(...enfants);
  }
  contains(cible) { return cible === this || this.tous().includes(cible); }
  tous() { return this.enfants.flatMap(e => [e, ...e.tous()]); }
  // Sélecteurs utilisés par la page et D3 : « balise », « .classe », « [data-x] », et leur descendance « .tick line »
  querySelectorAll(selecteur) {
    const convient = (n, s) => {
      if (s[0] === '[') return n.hasAttribute(s.slice(1, -1));
      return s[0] === '.' ? n.className.split(' ').includes(s.slice(1)) : n.tagName === s;
    };
    const [dernier, ...parents] = selecteur.split(' ').reverse();
    return this.tous().filter(n => {
      if (!convient(n, dernier)) return false;
      return parents.every(s => { for (let p = n.parentNode; p; p = p.parentNode) if (convient(p, s)) return true; });
    });
  }
  querySelector(selecteur) { return this.querySelectorAll(selecteur)[0] ?? null; }
}

export function creerDocument(querySelectorAll = () => []) {
  return {
    documentElement: new Noeud('html'), querySelectorAll,
    createElement: balise => new Noeud(balise), createElementNS: (_, balise) => new Noeud(balise),
    createTextNode: texte => { const n = new Noeud('#text'); n.texte = texte; return n; },
  };
}

export function chargerD3() {
  const bac = {};
  const d3Url = new URL('../../plugin/dashboard/page/vendor/d3.v7.min.js', import.meta.url);
  vm.runInNewContext(readFileSync(d3Url, 'utf8'), bac);
  return bac.d3;
}

// ↺ sous la date, dans le cadre, et dans la zone qui affiche l'infobulle. L'axe est une ligne à 0 : ses dates sont
// écrites jusqu'à 18 px plus bas
export function sousLaDate(noeuds, marques) {
  const nombre = (n, nom) => Number(n.getAttribute(nom));
  const hauteur = Number(noeuds.find(n => n.tagName === 'svg').getAttribute('viewBox').split(' ')[3]);
  const axe = Math.max(...noeuds.filter(n => n.tagName === 'g')
    .map(n => Number(/^translate\(0,([\d.]+)\)$/.exec(n.getAttribute('transform') ?? '')?.[1] ?? 0)));
  const zones = noeuds.filter(n => n.ecouteurs.pointermove);
  for (const marque of marques) {
    const x = nombre(marque, 'x'), y = nombre(marque, 'y');
    assert.ok(y - 12 >= axe + 18 && y + 4 <= hauteur, `repère à ${y}, axe à ${axe}, cadre de ${hauteur}`);
    assert.ok(zones.some(z => x > nombre(z, 'x') && x < nombre(z, 'x') + nombre(z, 'width')
      && y <= nombre(z, 'y') + nombre(z, 'height')), 'pas d\'infobulle sur le repère');
  }
}
