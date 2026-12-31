// Small helpers for shared-page drawings: known/unknown values, HTML elements, model element tile.
import { labels } from './labels.js';
import { tr } from './glossary.js';
import { modelElement } from './models.js';

export const ifKnown = (v, format, fallback) => (v === null ? fallback : format(v));
export const costText = (v, ctx) => ifKnown(v, ctx.usd, tr('valeur.inconnue'));
export const tokensText = (v, ctx) => ifKnown(v, ctx.compact, tr('valeur.nonFournie'));
export const outputText = (v, ctx) => `${ctx.compact(v)} ${labels.PHRASES[ctx.lang].outputTokens(v)}`;
export const valueText = (v, ctx) => (ctx.inTokens() ? tokensText(v, ctx) : costText(v, ctx));
/**
 * Builds the secondary unit tooltip row, beneath the unit selected by the dollars / tokens toggle.
 * @param {number | null} v value in the secondary unit
 * @param {Object} ctx page context
 * @returns {[null, string, string]} tooltip row tuple
 */
export const otherUnitRow = (v, ctx) => (ctx.inTokens()
  ? [null, tr('tip.cout'), costText(v, ctx)] : [null, tr('tip.jetons'), tokensText(v, ctx)]);
export const viewPhrases = ctx => labels.PHRASES[ctx.lang].view;

export function el(tag, className = '', ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

export const prepareZone = node => { node.replaceChildren(); node.classList.remove('dash-skeleton'); };

/**
 * Creates a decorative model element tile (the model name is always printed next to it).
 * @param {string} model model identifier
 * @param {string} className CSS class name
 * @returns {HTMLSpanElement} decorative badge element
 */
export function elementTile(model, className) {
  const { symbol, version, color } = modelElement(model);
  const node = el('span', className, ...(version ? [el('sup', '', version)] : []), symbol);
  node.style.setProperty('--cc-vue-c', color);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

/**
 * Creates a proportion track and bar, using at least a hairline so a tiny share never looks like zero.
 * @param {number} share ratio in `[0, 1]`
 * @param {string} [className=''] optional CSS class for the inner bar
 * @returns {HTMLElement} track element containing the proportion bar
 */
export function proportionBar(share, className = '') {
  const bar = el('i', className);
  bar.style.width = `${share > 0 ? Math.max(0.4, Math.min(1, share) * 100) : 0}%`;
  return el('u', 'cc-vue-piste', bar);
}
