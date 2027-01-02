// Shared SVG / DOM foundation for all charts: horizontal scrolling with fixed axis, tooltip,
// axis styling, reset markers, horizontal bars, and empty/error states.
import { GLOSSARY, LANGUAGES, tr } from './glossary.js';
import { labels } from './labels.js';

/**
 * Computes chart SVG width: with many weeks or days, each bar keeps `perBar` px so the chart scrolls instead of
 * shrinking bars into unreadable slivers. With `padding > 0` (e.g. `#plafond`), aligns the step to an integer count
 * of visible bars so no centered label overlaps `.cc-axe-fixe` at the end of scrolling.
 * @param {Element} el card container element
 * @param {number} barCount number of bars or slots
 * @param {number} perBar minimum width per bar in pixels
 * @param {{ l: number, r: number }} margins horizontal chart margins
 * @param {number} [padding=0] outer band padding ratio
 * @returns {number} computed SVG width in pixels
 */
export function chartWidth(el, barCount, perBar, margins, padding = 0) {
  const frameWidth = el.clientWidth || 600;
  const available = frameWidth - margins.l - margins.r;
  if (padding > 0 && available >= perBar * (1 + padding) && barCount * perBar > available) {
    const k = Math.max(1, Math.floor(available / perBar - padding));
    const step = available / (k + padding);
    return Math.max(frameWidth, Math.round(margins.l + margins.r + (barCount + padding) * step));
  }
  return Math.max(frameWidth, Math.ceil(margins.l + margins.r + barCount * perBar));
}

// Original French HTML `aria-label` per `[data-t-aria]` element, kept as fallback because `GLOSSARY` omits `fr`
// on static HTML entries.
const originalAria = new WeakMap();

/**
 * Synchronizes a `[data-t-aria]` element's `aria-label` with the active language, appending any `[data-absent]`
 * empty/error message on `[role="img"]` charts so `childrenArePresentational` never hides it from screen readers.
 * @param {Element} el target DOM element
 * @param {string} [lang] active language code
 */
export function syncAriaLabel(el, lang = labels.lang) {
  const key = el.dataset?.tAria;
  if (!key) return;
  if (!originalAria.has(el)) originalAria.set(el, el.getAttribute?.('aria-label'));
  const base = GLOSSARY[key]?.[lang] ?? originalAria.get(el);
  if (!base) return;
  const absent = el.dataset?.absent;
  const full = absent && el.getAttribute?.('role') === 'img' ? `${base} — ${absent}` : base;
  el.setAttribute?.('aria-label', full);
}

export function markMissing(el, missing, isError = false) {
  if (!missing) {
    delete el.dataset.absent;
    delete el.dataset.erreur;
    syncAriaLabel(el);
    return;
  }
  el.classList.remove('dash-skeleton');
  if (isError) {
    el.dataset.erreur = '1';
    el.dataset.absent = tr('etat.erreur');
  } else {
    delete el.dataset.erreur;
    el.dataset.absent = tr('etat.absent');
  }
  syncAriaLabel(el);
}

/**
 * Creates a horizontal scroll frame that opens scrolled to the end (recent data first) and clones the vertical axis
 * on the left so values remain readable while scrolling.
 * @param {Element} el card container element
 * @param {number} svgWidth total SVG width in pixels
 * @param {{ l: number }} margins chart margins (`l` sets the fixed axis width)
 * @param {number} svgHeight total SVG height in pixels
 * @returns {{ frame: HTMLDivElement, width: number | string, x: (v: number) => number, y: (v: number) => number }}
 *   scroll frame and coordinate helpers
 */
export function createScroll(el, svgWidth, margins, svgHeight) {
  const d3 = globalThis.d3;
  const frame = document.createElement('div');
  frame.className = 'cc-defil';
  el.append(frame);
  const wide = svgWidth > (el.clientWidth || 600);
  if (wide) {
    frame.addEventListener('scroll', () => {
      const tipEl = el.querySelector('.cc-tip');
      if (tipEl) tipEl.hidden = true;
    }, { passive: true });
    requestAnimationFrame(() => {
      if (frame.isConnected === false) return; // drawing already replaced: its axis would sit on top of the new one
      frame.scrollLeft = frame.scrollWidth;
      const axis = frame.querySelector('svg > g');
      if (!axis) return;
      // Numbers of an axisLeft shifted by margins.l end at margins.l - 9: margins.l - 1 hides the scrolled bar
      // without overflowing onto the first visible label.
      const axisWidth = Math.max(0, margins.l - 1);
      const layer = d3.select(el).insert('svg', '.cc-tip')
        .attr('class', 'cc-axe-fixe')
        .attr('width', axisWidth)
        .attr('height', svgHeight)
        .attr('viewBox', `0 0 ${axisWidth} ${svgHeight}`)
        .attr('aria-hidden', 'true');
      layer.node().append(axis.cloneNode(true));
    });
  }
  const scale = () => {
    const svgEl = frame.querySelector('svg');
    return svgEl ? svgEl.getBoundingClientRect().width / svgWidth || 1 : 1;
  };
  return {
    frame,
    width: wide ? svgWidth : '100%',
    x: v => v * scale() - frame.scrollLeft,
    y: v => v * scale(),
  };
}

export function createTooltip(el, ctx) {
  let tipEl = el.querySelector('.cc-tip');
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'cc-tip';
    tipEl.hidden = true;
    el.append(tipEl);
  }
  return {
    show(header, rows, x, y) {
      tipEl.replaceChildren();
      const headEl = document.createElement('div');
      headEl.className = 'cc-tip-head';
      headEl.textContent = header;
      tipEl.append(headEl);
      const sep = LANGUAGES[ctx.lang].sep;
      for (const [color, name, val] of rows) {
        const line = document.createElement('div');
        if (color) {
          const swatch = document.createElement('i');
          swatch.style.background = color;
          line.append(swatch);
        }
        line.append(document.createTextNode(name ? `${name}${sep}${val}` : val));
        tipEl.append(line);
      }
      tipEl.hidden = false;
      const tipWidth = tipEl.offsetWidth;
      const cardWidth = el.clientWidth;
      tipEl.style.left = Math.max(0, Math.min(cardWidth - tipWidth, x - tipWidth / 2)) + 'px';
      tipEl.style.top = Math.max(0, y - tipEl.offsetHeight - 8) + 'px';
    },
    hide() {
      tipEl.hidden = true;
    },
  };
}

/**
 * Renders a D3 axis and clears D3's default font and colors so it follows the light/dark theme.
 * @param {Object} group D3 selection for the axis `<g>` element
 * @param {Function} axis D3 axis generator
 */
export function styleAxis(group, axis) {
  group.call(axis).attr('font-size', null).attr('font-family', null);
  group.selectAll('text')
    .attr('fill', 'var(--color-fg-muted)')
    .style('font-size', 'var(--cds-font-size-caption)');
  group.selectAll('.domain').attr('stroke', 'var(--cds-chart-axis)');
  group.selectAll('.tick line').attr('stroke', 'var(--cds-chart-grid)');
}

/**
 * Draws the `↺` marker for weeks with a declared reset (and `×4` when there are several), placed under the date so
 * bars, amounts and notes never touch it. Uses a smaller font when a count is shown (narrow mobile columns).
 * @param {Object} svg D3 SVG selection
 * @param {Object[]} weeks week rows carrying resets
 * @param {{ x: (w: Object) => number, height: number, count: (w: Object) => number }} opts placement and count getter
 */
export function drawResetMarkers(svg, weeks, { x, height, count }) {
  svg.append('g').selectAll('text').data(weeks).join('text')
    .text(w => (count(w) > 1 ? `↺×${count(w)}` : '↺'))
    .attr('x', x).attr('y', height - 6)
    .attr('text-anchor', 'middle').attr('fill', 'var(--color-fg)')
    .style('font-size', w => (count(w) > 1 ? 'var(--cds-font-size-caption)' : '16px'));
}

/**
 * Draws horizontal bars: one row per item, label on the left (or above on narrow screens), value at the end.
 * @param {Element} el container element
 * @param {Object[]} rows data rows
 * @param {string} key row label property name
 * @param {string} val row value property name
 * @param {(v: number) => string} fmt value formatter
 * @param {string} color CSS fill color
 */
export function drawHorizontalBars(el, rows, key, val, fmt, color) {
  const d3 = globalThis.d3;
  el.replaceChildren();
  el.classList.remove('dash-skeleton');
  if (!rows.length) return;
  const width = el.clientWidth || 320;
  const rowHeight = 28;
  const svg = d3.select(el).append('svg').attr('width', '100%');
  const labelNodes = svg.append('g').selectAll('text').data(rows).join('text')
    .text(d => d[key])
    .attr('y', (d, i) => i * rowHeight + 18)
    .attr('fill', 'var(--color-fg)')
    .style('font-size', 'var(--cds-font-size-caption)');
  let left = 0;
  labelNodes.each(function () { left = Math.max(left, this.getComputedTextLength()); });

  const valueNodes = svg.append('g').selectAll('text').data(rows).join('text')
    .text(d => fmt(d[val]))
    .attr('fill', 'var(--color-fg-muted)')
    .style('font-size', 'var(--cds-font-size-caption)');
  let right = 0;
  valueNodes.each(function () { right = Math.max(right, this.getComputedTextLength()); });

  // If labels leave less than 80 px for the bars, move them above the bars instead of truncating.
  const above = left + 10 + right + 80 > width;
  left = above ? 0 : left + 10;
  const lineCounts = rows.map(() => 1);
  if (above) {
    labelNodes.each(function (d, i) {
      if (this.getComputedTextLength() <= width) return;
      const svgText = d3.select(this).text(null);
      // A temporary tspan measures each candidate line with the real font.
      const measurer = svgText.append('tspan');
      const textWidth = s => measurer.text(s).node().getComputedTextLength();
      const lines = [''];
      for (const word of String(d[key]).split(' ')) {
        const lastIdx = lines.length - 1;
        const trial = lines[lastIdx] ? lines[lastIdx] + ' ' + word : word;
        if (textWidth(trial) <= width) { lines[lastIdx] = trial; continue; }
        if (lines[lastIdx]) lines.push('');
        // A word wider than the card (e.g. a path without spaces) is wrapped character by character.
        for (const ch of word) {
          const curIdx = lines.length - 1;
          if (lines[curIdx] && textWidth(lines[curIdx] + ch) > width) lines.push(ch);
          else lines[curIdx] += ch;
        }
      }
      measurer.remove();
      lines.forEach((line, j) => svgText.append('tspan').attr('x', 0).attr('dy', j ? 14 : null).text(line));
      lineCounts[i] = lines.length;
    });
  }

  const starts = [0];
  rows.forEach((d, i) => starts.push(starts[i] + (above ? 44 + (lineCounts[i] - 1) * 14 : rowHeight)));
  const barY = i => starts[i] + (above ? 22 + (lineCounts[i] - 1) * 14 : 6);
  svg.attr('viewBox', `0 0 ${width} ${starts[rows.length] + 4}`);
  labelNodes.attr('y', (d, i) => starts[i] + (above ? 14 : 18));

  const x = d3.scaleLinear(
    [0, d3.max(rows, d => d[val]) || 1],
    [0, Math.max(10, width - left - right - 10)],
  );
  svg.append('g').selectAll('rect').data(rows).join('rect')
    .attr('x', left)
    .attr('y', (d, i) => barY(i))
    .attr('width', d => Math.max(1, x(d[val])))
    .attr('height', 16)
    .attr('rx', 4)
    .attr('fill', color);
  valueNodes.attr('x', d => left + x(d[val]) + 6).attr('y', (d, i) => barY(i) + 12);
}
