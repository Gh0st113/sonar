// Cap and slope charts: weekly cap, Fable weekly cap, slope scatter plot and 5 h cap.
import { attachOverview, clearOverview } from './overview.js';
import { labels } from './labels.js';
import { formatShortRange, multiYear, tr, weekday } from './glossary.js';
import { momentsInPeriod, weeksInPeriod } from './data.js';
import {
  DAY_MS, capRunsAndBridges, countersOf, groupScatterByDay, isSilent, numberOrNull,
  offPcText, partName, rowPlan, scatterYDomain,
} from './charts-calc.js';
import {
  chartWidth, createScroll, createTooltip, drawResetMarkers, styleAxis,
} from './charts-core.js';
import { viewPhrases } from './view-utils.js';

function capPointFill(r) {
  if (r.changement) return labels.isReached(r) ? 'var(--color-fg-muted)' : 'var(--color-panel)';
  return labels.isReached(r) ? 'var(--cc-serie-0)' : 'var(--color-panel)';
}

/**
 * Shows or hides a card legend (promotions, resets, or whiskers) depending on whether any element of that kind is
 * drawn.
 * @param {Element} el chart container inside the card
 * @param {string} name legend attribute suffix (`'promo'`, `'reset'`, `'moustaches'`)
 * @param {boolean} visible whether the legend should be visible
 */
function toggleLegend(el, name, visible) {
  el.closest?.('.cc-card')?.querySelectorAll(`[data-${name}-legende]`).forEach(node => { node.hidden = !visible; });
}
const togglePromoLegend = (el, visible) => toggleLegend(el, 'promo', visible);

/** Approximate width of a numeric cap label (e.g. "$120" or "2.7M") above a bar, in px. */
const LABEL_WIDTH = 36;
const formatDate = (ctx, multi) => iso => ctx.parisDateTime(new Date(`${iso}:00Z`), multi);
const scatterOverview = el => el.closest?.('.cc-card')?.querySelector('[data-apercu-nuage]');

/**
 * Draws grey promotion backdrop bands behind other layers so a temporary 2x bump does not read as an anomaly.
 * @param {object} svg D3 SVG selection
 * @param {Array<{ x: number, width: number }>} bands horizontal band extents
 * @param {{ top: number, bottom: number }} bounds vertical plot bounds
 */
function drawPromoBands(svg, bands, { top, bottom }) {
  svg.append('g').attr('class', 'cc-promos').selectAll('rect').data(bands).join('rect')
    .attr('x', b => b.x)
    .attr('width', b => b.width)
    .attr('y', top)
    .attr('height', bottom - top)
    .attr('fill', 'var(--color-fg-muted)')
    .attr('fill-opacity', 0.14);
}

/**
 * Returns declared promotions overlapping the `[start, end]` time extent, clipped to its bounds.
 * @param {object} ctx page context
 * @param {[Date, Date]} extent time-axis domain bounds
 * @returns {Array<{ start: number, end: number }>} clipped promotion intervals in ms
 */
function visiblePromos(ctx, [start, end]) {
  const table = ctx.table('promotions');
  if (table?.status !== 'ok') return [];
  return table.data
    .map(p => ({
      start: Math.max(+start, Date.parse(p.debut + ':00Z')), end: Math.min(+end, Date.parse(p.fin + ':00Z')),
    }))
    .filter(p => p.start < p.end);
}

/**
 * Shared renderer for weekly cap charts (all models and Fable): usage bars, cap line/runs, filled or hollow dots,
 * numeric labels, and full-height band tooltips.
 * @param {Element} el chart container
 * @param {object} ctx page context
 * @param {object} opts chart options
 * @param {object[]} opts.rows prepared weekly measure rows
 * @param {number} opts.height SVG height in px
 * @param {number} opts.yTicks approximate Y-axis tick count
 * @param {boolean} opts.withPlans whether to split cap runs across plan changes
 * @param {(r: object, multi: boolean) => { header: string, lines: Array }} opts.tooltipContent tooltip builder
 */
function drawCapChart(el, ctx, { rows, height, yTicks, withPlans, tooltipContent }) {
  const d3 = globalThis.d3;
  const byKey = new Map(rows.map(r => [r.bandKey, r]));
  // Week cut by a reset: one bar and one cap per counter, side by side inside the week's band
  const measures = rows.flatMap(countersOf);
  const cutWeeks = rows.filter(r => !labels.empty(r.coupeePremier) || r.etat === 'reset');
  toggleLegend(el, 'reset', cutWeeks.length > 0);
  const margins = { t: 22, r: 12, b: cutWeeks.length ? 42 : 26, l: 50 };
  const paddingX = 0.3;
  const width = chartWidth(el, rows.length, 44, margins, paddingX);
  const x = d3.scaleBand(rows.map(r => r.bandKey), [margins.l, width - margins.r]).padding(paddingX);
  const yMax = d3.max(measures, r => Math.max(r.used ?? 0, r.plafond ?? 0)) * 1.15 || 1;
  const y = d3.scaleLinear([0, yMax], [height - margins.b, margins.t]).nice();
  const scroll = createScroll(el, width, margins, height);
  const svg = d3.select(scroll.frame).append('svg')
    .attr('width', scroll.width)
    .attr('viewBox', `0 0 ${width} ${height}`);

  styleAxis(
    svg.append('g').attr('transform', `translate(${margins.l},0)`),
    d3.axisLeft(y).ticks(yTicks).tickSize(-(width - margins.l - margins.r)).tickFormat(ctx.fmt),
  );
  svg.select('.domain').remove();
  const multi = multiYear(rows.map(r => r.day));
  const tickWidth = multi ? 86 : 60;
  const bandsWidth = Math.max(1, width - margins.l - margins.r);
  const step = Math.ceil(rows.length / Math.max(1, Math.floor(bandsWidth / tickWidth)));
  const dayOfKey = key => byKey.get(key)?.day ?? key.slice(0, 10);
  styleAxis(
    svg.append('g').attr('transform', `translate(0,${height - margins.b})`),
    d3.axisBottom(x).tickSize(0).tickPadding(8)
      .tickFormat((key, i) => (i % step ? '' : ctx.shortDay(dayOfKey(key), multi))),
  );

  const inPromo = rows.filter(r => countersOf(r).some(m => !labels.empty(m.promo)));
  drawPromoBands(
    svg,
    inPromo.map(r => ({ x: x(r.bandKey) - (x.step() - x.bandwidth()) / 2, width: x.step() })),
    { top: margins.t, bottom: height - margins.b },
  );
  togglePromoLegend(el, inPromo.length > 0);

  // rank, count: slot of the counter inside its week; omitted when the week has only one
  const measureWidth = r => x.bandwidth() / (r.count ?? 1);
  const left = r => x(r.bandKey) + (r.rank ?? 0) * measureWidth(r);
  svg.append('g').selectAll('rect').data(measures).join('rect')
    .attr('x', r => left(r) + (r.count ? 1 : 0))
    .attr('width', r => (r.count ? Math.max(1, measureWidth(r) - 2) : measureWidth(r)))
    .attr('y', r => y(r.used ?? 0))
    .attr('height', r => Math.max(0, y(0) - y(r.used ?? 0)))
    .attr('rx', 3)
    .attr('fill', 'var(--cc-serie-0)')
    .attr('fill-opacity', 0.38);

  if (withPlans) {
    svg.append('g').selectAll('line').data(rows.filter(r => r.changement)).join('line')
      .attr('x1', r => x(r.bandKey)).attr('x2', r => x(r.bandKey))
      .attr('y1', margins.t).attr('y2', height - margins.b)
      .attr('stroke', 'var(--color-fg-muted)')
      .attr('stroke-dasharray', '4 3');
  }

  const capPoints = measures.filter(r => r.plafond != null);
  const centerX = r => left(r) + measureWidth(r) / 2;
  const drawRun = points => {
    svg.append('path').datum(points)
      .attr('fill', 'none')
      .attr('stroke', 'var(--cc-serie-0)')
      .attr('stroke-width', 2)
      .attr('stroke-linejoin', 'round')
      .attr('stroke-linecap', 'round')
      .attr('d', d3.line().x(centerX).y(r => y(r.plafond)));
  };

  if (withPlans) {
    // Cap curve: one solid run per plan, dashed bridge across a plan change.
    const { runs, bridges } = capRunsAndBridges(measures);
    for (const s of runs) drawRun(s.points);
    svg.append('g').selectAll('path').data(bridges).join('path')
      .attr('fill', 'none')
      .attr('stroke', 'var(--color-fg-muted)')
      .attr('stroke-width', 1.5)
      .attr('stroke-dasharray', '4 3')
      .attr('d', ([a, b]) => `M${centerX(a)},${y(a.plafond)}L${centerX(b)},${y(b.plafond)}`);
  } else if (capPoints.length > 1) {
    drawRun(capPoints);
  }

  const pointFill = r => (labels.isReached(r) ? 'var(--cc-serie-0)' : 'var(--color-panel)');
  const pointRadius = r => (r.changement ? 6 : 5);
  const pointStroke = r => (r.changement ? 'var(--color-fg-muted)' : 'var(--cc-serie-0)');
  const labelColor = r => (r.changement ? 'var(--color-fg-muted)' : 'var(--color-fg)');

  svg.append('g').selectAll('circle').data(capPoints).join('circle')
    .attr('cx', centerX)
    .attr('cy', r => y(r.plafond))
    .attr('r', withPlans ? pointRadius : 5)
    .attr('fill', withPlans ? capPointFill : pointFill)
    .attr('stroke', withPlans ? pointStroke : 'var(--cc-serie-0)')
    .attr('stroke-width', 2)
    .attr('stroke-dasharray', r => (r.changement || labels.isMixedPromo(r) ? '5 3' : null));

  // Narrow bars: only label the last cap of the week so amounts do not overlap
  const capLabels = capPoints.filter((r, i) => (
    !r.count || measureWidth(r) >= LABEL_WIDTH || capPoints[i + 1]?.bandKey !== r.bandKey
  ));
  svg.append('g').selectAll('text').data(capLabels).join('text')
    .text(r => ctx.fmt(r.plafond))
    .attr('x', centerX)
    .attr('y', r => y(r.plafond) - 10)
    .attr('text-anchor', 'middle')
    .attr('fill', withPlans ? labelColor : 'var(--color-fg)')
    .style('font-size', 'var(--cds-font-size-caption)');

  // One fewer reset than counters; without parts (old export, reset without time), count is unknown: ↺ alone
  drawResetMarkers(svg, cutWeeks, { x: centerX, height, count: r => (r.parties?.length ?? 0) - 1 });

  const tooltip = createTooltip(el, ctx);
  svg.append('g').selectAll('rect').data(rows).join('rect')
    .attr('data-semaine', r => r.bandKey) // the table highlights the hovered week here
    .attr('x', r => x(r.bandKey))
    .attr('width', x.bandwidth())
    .attr('y', margins.t)
    .attr('height', height - margins.t) // includes date and reset marker
    .attr('fill', 'transparent')
    .on('pointermove', (ev, r) => {
      const { header, lines } = tooltipContent(r, multi);
      tooltip.show(
        header,
        lines,
        scroll.x(centerX(r)),
        scroll.y(y(Math.max(...countersOf(r).map(m => Math.max(m.used ?? 0, m.plafond ?? 0))))),
      );
    })
    .on('pointerleave', () => tooltip.hide());
}

/**
 * Formats the "Cap" tooltip value: the cap itself, or "at least" the export's lower bound (`lib/weekly.mjs`).
 * Returns `null` when no bound is justified so the row is omitted.
 * @param {object} r prepared counter measure
 * @param {object} ctx page context
 * @returns {string | null} formatted cap text, or `null`
 */
function capValue(r, ctx) {
  if (r.plafond != null) return ctx.fmt(r.plafond);
  return r.bound ? `${tr('tip.au.moins')} ${ctx.fmt(r.bound)}` : null; // "at least $0" says nothing
}

/**
 * Formats an optional numeric metric, returning `'—'` when unknown.
 * @param {number | null | undefined} v numeric value
 * @param {(v: number) => string} format formatter callback
 * @returns {string} formatted value or `'—'`
 */
const fmtOrDash = (v, format) => (v == null ? '—' : format(v));

/**
 * Normalizes a counter row into the active display unit, recursively expanding parts of a reset-split week with
 * their slot inside its band.
 * @param {object} r raw weekly or part row
 * @param {string} bandKey X-axis band key
 * @param {object} ctx page context
 * @param {(r: object) => object} [extra] card-specific extra fields callback
 * @returns {object} normalized counter measure
 */
function measure(r, bandKey, ctx, extra = () => ({})) {
  const inTokens = ctx.inTokens();
  return {
    ...r,
    parties: r.parties?.map((p, rank) => ({ ...measure(p, bandKey, ctx, extra), rank, count: r.parties.length })),
    bandKey,
    day: r.semaine,
    usd: numberOrNull(r.consomme),
    used: numberOrNull(inTokens ? r.consommeSortie : r.consomme),
    plafond: numberOrNull(inTokens ? r.sortie : r.plafond),
    bound: numberOrNull(inTokens ? r.borneBasseSortie : r.borneBasse),
    ...extra(r),
  };
}

/**
 * Builds tooltip rows for a reset-split week, placing status before amounts so off-PC usage is not misread.
 * @param {object[]} parts counter parts of the week
 * @param {object} ctx page context
 * @param {boolean} multi whether displayed data spans multiple years
 * @returns {Array<[null, string, string]>} tooltip row tuples
 */
const partLines = (parts, ctx, multi) => parts.flatMap((p, i) => {
  const amounts = `${fmtOrDash(p.used, ctx.fmt)} / ${capValue(p, ctx) ?? '—'}`, off = offPcText(p, ctx);
  const text = [labels.weeklyBadge(p).text, amounts, labels.promo(p)].filter(Boolean).join(' · ');
  return [[null, partName(parts, i, ctx, multi), text], ...(off ? [[null, tr('tip.horsPC'), off]] : [])];
});

/**
 * Draws the all-models weekly cap chart. A plan-change week mixes two caps, so its dot is dashed (indicative) and
 * the cap line breaks across it; each week's plan is read from `plafondsHebdo.forfait`.
 * @param {Element} el chart container
 * @param {object} ctx page context
 */
export function drawCap(el, ctx) {
  const capsTable = ctx.table('plafondsHebdo');
  el.replaceChildren();
  togglePromoLegend(el, false);
  toggleLegend(el, 'reset', false);
  if (capsTable.status !== 'ok') return;
  el.classList.remove('dash-skeleton');
  const raw = weeksInPeriod(capsTable.data, ctx.period, 'semaine', ctx.lastDay());
  if (!raw.length) {
    globalThis.document?.querySelectorAll('[data-forfait-legende]').forEach(s => { s.hidden = true; });
    return;
  }

  const inTokens = ctx.inTokens();
  const weekHeader = (r, multi) => `${tr('tip.semaine')} ${weekday(r.semaine, ctx.lang, multi)}`;
  const plansTable = ctx.table('forfaits');
  const entries = plansTable.status === 'ok' ? plansTable.data : [];
  const changedWeeks = new Set(
    entries.filter(e => e.changement === true || e.changement === 'true').map(e => e.semaine),
  );

  const extra = r => ({
    credits: numberOrNull(inTokens ? r.sortieCredits : r.coutCredits) ?? 0,
    forfait: rowPlan(r),
    changement: changedWeeks.has(r.semaine) || !labels.empty(r.indicatifDe),
  });
  const rows = raw.map(r => measure(r, r.semaine, ctx, extra));
  const hasChange = rows.some(r => r.changement);
  globalThis.document?.querySelectorAll('[data-forfait-legende]').forEach(s => { s.hidden = !hasChange; });

  drawCapChart(el, ctx, {
    rows,
    height: 240,
    yTicks: 5,
    withPlans: true,
    tooltipContent: (r, multi) => {
      const cut = r.parties?.length > 0;
      const lines = cut ? partLines(r.parties, ctx, multi)
        : [[null, tr('tip.100'), labels.weeklyStatus(r, formatDate(ctx, multi))]];
      if (cut && !labels.empty(r.indicatifA)) {
        lines.push([null, tr('detail.indicatif'), `${r.indicatifDe} → ${r.indicatifA}`]);
      }
      if (r.forfait) lines.push([null, tr('tip.forfait'), r.forfait]);
      lines.push([null, inTokens ? tr('tip.consomme.sortie') : tr('tip.consomme'), fmtOrDash(r.used, ctx.fmt)]);
      // "incl.": directly under the spend in the same unit
      if (r.credits > 0) lines.push([null, tr('tip.credits'), ctx.fmt(r.credits)]);
      if (inTokens) lines.push([null, tr('tip.consomme.usd'), fmtOrDash(r.usd, ctx.usd)]);
      if (cut) return { header: weekHeader(r, multi), lines };
      const off = offPcText(r, ctx);
      if (off) lines.push([null, tr('tip.horsPC'), off]);
      const capLabel = (r.changement ? tr('tip.plafond.indicatif') : tr('tip.plafond'))
        + (inTokens ? tr('tip.sortie') : '');
      const capVal = capValue(r, ctx);
      if (capVal != null) lines.push([null, capLabel, capVal]);
      return { header: weekHeader(r, multi), lines };
    },
  });
}

/**
 * Draws the Fable weekly cap chart. Hides the whole card when no Fable window exists in the dataset; keeps the card
 * visible (empty) when windows exist outside the selected period.
 * @param {Element} el chart container
 * @param {object} ctx page context
 */
export function drawFableCap(el, ctx) {
  const fableTable = ctx.table('plafondsFable');
  const card = globalThis.document?.getElementById('plafondFable');
  if (fableTable.status !== 'ok' || !fableTable.data.length) {
    el.replaceChildren();
    if (fableTable.status === 'ok') el.classList.remove('dash-skeleton');
    if (card) card.hidden = true;
    return;
  }
  if (card) card.hidden = false;
  el.replaceChildren();
  togglePromoLegend(el, false);
  toggleLegend(el, 'reset', false);
  el.classList.remove('dash-skeleton');
  const windows = weeksInPeriod(fableTable.data, ctx.period, 'semaine', ctx.lastDay());
  if (!windows.length) return;

  const inTokens = ctx.inTokens();
  const rows = windows.map((r, i) => measure(r, r.debutFenetre || `${r.semaine}-${i}`, ctx));

  drawCapChart(el, ctx, {
    rows,
    height: 200,
    yTicks: 4,
    withPlans: false,
    tooltipContent: (r, multi) => {
      const cut = r.parties?.length > 0;
      const lines = cut ? partLines(r.parties, ctx, multi)
        : [[null, tr('tip.100.fable'), labels.fableStatus(r, formatDate(ctx, multi))]];
      lines.push([null, inTokens ? tr('tip.consomme.sortie') : tr('tip.consomme'), fmtOrDash(r.used, ctx.fmt)]);
      if (inTokens) lines.push([null, tr('tip.consomme.usd'), fmtOrDash(r.usd, ctx.usd)]);
      const capLabel = tr('tip.plafond') + (inTokens ? tr('tip.sortie') : '');
      const capVal = cut ? null : capValue(r, ctx);
      if (capVal != null) lines.push([null, capLabel, capVal]);
      return { header: `${tr('tip.fenetre.fable')} ${weekday(r.semaine, ctx.lang, multi)}`, lines };
    },
  });
}

function formatRange(minVal, maxVal, medVal, fmt) {
  if (medVal == null) return '—';
  const low = fmt(minVal);
  const high = fmt(maxVal);
  return minVal === maxVal || low === high ? fmt(medVal) : `${low} – ${high} (${fmt(medVal)})`;
}

/** Minimum day width in px before scatter plots scroll horizontally instead of crowding points. */
const DAY_WIDTH = 22;

/**
 * Computes noon UTC tick dates for scatter-plot X axes: one day every `step`, counted from the end so the most
 * recent day is always labeled, skipping any leading date that would collide with fixed-axis numbers.
 * @param {object} x D3 UTC time scale
 * @param {number} space minimum spacing between labels in px
 * @returns {Date[]} tick date instances
 */
function datedDays(x, space) {
  const d3 = globalThis.d3, [start, end] = x.domain();
  const days = d3.utcDay.range(start, end), dayWidth = x(d3.utcDay.offset(start, 1)) - x(start);
  const step = Math.max(1, Math.ceil(space / dayWidth)), minX = x(start) + space / 2 - 12;
  return days.filter((day, i) => (days.length - 1 - i) % step === 0)
    .map(day => new Date(+day + DAY_MS / 2)).filter(noon => x(noon) >= minX);
}

/**
 * Shared renderer for UTC scatter plots (slopes between readings and 5 h windows): rescaled Y axis with `//` break,
 * daily whiskers on dense clouds, filled dots on top with priority hit targets, and overview strip when scrollable.
 * @param {Element} el chart container
 * @param {object} ctx page context
 * @param {object} opts scatter configuration
 * @param {object[]} opts.rows point rows with `t` Date and numeric `plafond`
 * @param {boolean} opts.multi whether displayed data spans multiple years
 * @param {number} opts.yMargin upper headroom multiplier for the Y domain
 * @param {(v: number) => string} opts.yFormat Y-axis tick formatter
 * @param {(r: object) => boolean} opts.isFilled predicate for solid foreground points
 * @param {(r: object) => boolean} [opts.isDashed] predicate for dashed hollow points
 * @param {object | null} [opts.groupByDay] optional daily whisker grouping config
 * @param {(r: object) => { header: string, lines: Array }} opts.tooltipContent point tooltip builder
 */
function drawUtcScatter(el, ctx, {
  rows, multi, yMargin, yFormat, isFilled, isDashed = () => false, groupByDay = null, tooltipContent,
}) {
  const d3 = globalThis.d3;
  // Whole days: both the first and last get a date even if all points fall on a single day
  const [first, last] = d3.extent(rows, r => r.t);
  const extent = [d3.utcDay.floor(first), d3.utcDay.offset(d3.utcDay.floor(last), 1)];
  const dayCount = Math.max(1, d3.utcDay.count(...extent));
  // Right: half a date label
  const height = 240, margins = { t: 12, r: multi ? 42 : 26, b: 26, l: 50 };
  const width = chartWidth(el, dayCount, DAY_WIDTH, margins);
  const usableWidth = Math.max(1, width - margins.l - margins.r);
  const x = d3.scaleUtc(extent, [margins.l, width - margins.r]);
  const { domain, broken } = scatterYDomain(rows.map(r => r.plafond), yMargin);
  const y = d3.scaleLinear(domain, [height - margins.b - (broken ? 10 : 0), margins.t]).nice(4);
  const axisCut = y.domain()[0] > 0;
  if (broken && !axisCut && typeof y.range === 'function') y.range([height - margins.b, margins.t]);
  const scroll = createScroll(el, width, margins, height);
  const svg = d3.select(scroll.frame).append('svg')
    .attr('width', scroll.width).attr('viewBox', `0 0 ${width} ${height}`);
  // The vertical axis is the first group: createScroll clones it on the left along with its break mark
  const yAxis = svg.append('g').attr('transform', `translate(${margins.l},0)`);
  styleAxis(yAxis, d3.axisLeft(y).ticks(4).tickSize(-(width - margins.l - margins.r)).tickFormat(yFormat));
  svg.select('.domain').remove();
  const promos = visiblePromos(ctx, x.domain());
  drawPromoBands(
    svg,
    promos.map(p => ({ x: x(p.start), width: x(p.end) - x(p.start) })),
    { top: margins.t, bottom: height - margins.b },
  );
  togglePromoLegend(el, promos.length > 0);
  if (axisCut) {
    // Permanent broken-axis mark below the lowest tick: stays visible inside the cloned fixed axis
    const breakMark = yAxis.append('g')
      .attr('class', 'cc-axe-coupe')
      .attr('transform', `translate(-6,${height - margins.b - 3})`)
      .attr('aria-hidden', 'true');
    breakMark.append('rect')
      .attr('x', -4).attr('y', -4).attr('width', 8).attr('height', 7)
      .attr('fill', 'var(--color-panel)');
    breakMark.append('path')
      .attr('d', 'M-3,-1 L3,-4 M-3,2 L3,-1')
      .attr('fill', 'none')
      .attr('stroke', 'var(--color-fg-muted)')
      .attr('stroke-width', 1.5)
      .attr('stroke-linecap', 'round');
  }
  styleAxis(
    svg.append('g').attr('transform', `translate(0,${height - margins.b})`),
    d3.axisBottom(x).tickValues(datedDays(x, multi ? 100 : 72)).tickSize(0).tickPadding(8)
      .tickFormat(d => ctx.shortDateUTC(d, multi)),
  );

  const hollowCount = rows.filter(r => !isFilled(r)).length;
  const whiskerThreshold = Math.max(18, Math.floor(usableWidth / 9));
  const { filled, singleHollow, whiskers } = groupScatterByDay(rows, {
    isFilled,
    dayOf: groupByDay?.dayOf ?? (() => ''),
    active: Boolean(groupByDay) && hollowCount > whiskerThreshold,
  });

  toggleLegend(el, 'moustaches', whiskers.length > 0);
  const itemCount = filled.length + singleHollow.length + whiskers.length;
  const spacing = usableWidth / Math.max(1, itemCount);
  const widthFactor = Math.min(1, Math.max(0, (usableWidth - 240) / 260));
  const densityFactor = Math.min(1, Math.max(0, (spacing - 6) / 18));
  const hollowRadius = Number((2.8 + 1.4 * Math.min(widthFactor, densityFactor)).toFixed(2));
  const filledRadius = Number(Math.min(5, Math.max(4, hollowRadius + 0.9)).toFixed(2));

  if (whiskers.length) {
    const whiskerLayer = svg.append('g').attr('class', 'cc-nuage-moustaches');
    whiskerLayer.selectAll('line.cc-moustache-tige').data(whiskers).join('line')
      .attr('class', 'cc-moustache-tige')
      .attr('x1', m => x(m.t)).attr('x2', m => x(m.t))
      .attr('y1', m => y(m.max)).attr('y2', m => y(m.min))
      .attr('stroke', 'var(--cc-serie-0)')
      .attr('stroke-width', 1.75)
      .attr('stroke-opacity', 0.55)
      .attr('stroke-linecap', 'round');
    for (const boundKey of ['max', 'min']) {
      whiskerLayer.selectAll(`line.cc-moustache-${boundKey}`).data(whiskers).join('line')
        .attr('class', `cc-moustache-${boundKey}`)
        .attr('x1', m => x(m.t) - 3).attr('x2', m => x(m.t) + 3)
        .attr('y1', m => y(m[boundKey])).attr('y2', m => y(m[boundKey]))
        .attr('stroke', 'var(--cc-serie-0)')
        .attr('stroke-width', 1.25)
        .attr('stroke-opacity', 0.55);
    }
    whiskerLayer.selectAll('line.cc-moustache-med').data(whiskers).join('line')
      .attr('class', 'cc-moustache-med')
      .attr('x1', m => x(m.t) - 5).attr('x2', m => x(m.t) + 5)
      .attr('y1', m => y(m.median)).attr('y2', m => y(m.median))
      .attr('stroke', 'var(--cc-serie-0)')
      .attr('stroke-width', 2.4)
      .attr('stroke-linecap', 'round');
  }

  if (singleHollow.length) {
    svg.append('g').attr('class', 'cc-nuage-creux').selectAll('circle').data(singleHollow).join('circle')
      .attr('cx', r => x(r.t))
      .attr('cy', r => y(r.plafond))
      .attr('r', hollowRadius)
      .attr('fill', 'var(--color-panel)')
      .attr('fill-opacity', r => (isDashed(r) ? null : 0.7))
      .attr('stroke', r => (isDashed(r) ? 'var(--color-fg-muted)' : 'var(--cc-serie-0)'))
      .attr('stroke-opacity', r => (isDashed(r) ? null : 0.65))
      .attr('stroke-width', r => (isDashed(r) ? 1.75 : 1.6))
      .attr('stroke-dasharray', r => (isDashed(r) ? '2.5 2' : null));
  }

  // Filled dots are always drawn after projections and whiskers, with a panel halo to stay legible in clusters.
  if (filled.length) {
    svg.append('g').attr('class', 'cc-nuage-pleins').selectAll('circle').data(filled).join('circle')
      .attr('cx', r => x(r.t))
      .attr('cy', r => y(r.plafond))
      .attr('r', filledRadius)
      .attr('fill', 'var(--cc-serie-0)')
      .attr('stroke', 'var(--color-panel)')
      .attr('stroke-width', 1.5);
  }

  const tooltip = createTooltip(el, ctx);
  // Wide hit targets placed in whiskers -> hollow -> filled order so filled dots win on hover.
  const targetLayer = svg.append('g').attr('class', 'cc-nuage-cibles');
  if (whiskers.length && groupByDay?.tooltipContent) {
    targetLayer.selectAll('rect').data(whiskers).join('rect')
      .attr('x', m => x(m.t) - 8)
      .attr('width', 16)
      .attr('y', m => (y(m.max) + y(m.min)) / 2 - Math.max(24, y(m.min) - y(m.max) + 16) / 2)
      .attr('height', m => Math.max(24, y(m.min) - y(m.max) + 16))
      .attr('fill', 'transparent')
      .on('pointermove', (ev, m) => {
        const { header, lines } = groupByDay.tooltipContent(m);
        tooltip.show(header, lines, scroll.x(x(m.t)), scroll.y(y(m.max)));
      })
      .on('pointerleave', () => tooltip.hide());
  }
  const addPointTargets = (data, cls) => {
    if (!data.length) return;
    targetLayer.selectAll(`circle.${cls}`).data(data).join('circle')
      .attr('class', cls)
      .attr('cx', r => x(r.t))
      .attr('cy', r => y(r.plafond))
      .attr('r', 12)
      .attr('fill', 'transparent')
      .on('pointermove', (ev, r) => {
        const { header, lines } = tooltipContent(r);
        tooltip.show(header, lines, scroll.x(x(r.t)), scroll.y(y(r.plafond)));
      })
      .on('pointerleave', () => tooltip.hide());
  };
  addPointTargets(singleHollow, 'cc-cible-creux');
  addPointTargets(filled, 'cc-cible-plein');

  if (width <= (el.clientWidth || 600)) return;
  const lastMs = extent[1].getTime() - 1;
  const clampDay = ms => new Date(Math.min(lastMs, Math.max(extent[0].getTime(), ms))).toISOString().slice(0, 10);
  const days = [extent[0].getTime(), lastMs].map(clampDay);
  const p = viewPhrases(ctx);
  attachOverview(scatterOverview(el), el, {
    frame: scroll.frame, wide: true, margin: margins.l, width, step: usableWidth / dayCount,
    title: p.hoursOverview(p.hoursColumnCount('jours', dayCount, ctx.int(dayCount)),
      formatShortRange(...days, ctx.lang, ctx.lastDay())),
    // Same points in miniature: shows where readings cluster before scrolling there
    drawBackground: (track, trackWidth, trackHeight) => {
      const xTrack = d3.scaleUtc(extent, [0, trackWidth]);
      const yTrack = d3.scaleLinear(y.domain(), [trackHeight - 1.5, 1.5]);
      track.selectAll('circle').data(rows).join('circle')
        .attr('cx', r => xTrack(r.t)).attr('cy', r => yTrack(r.plafond)).attr('r', 1.2)
        .attr('fill', 'var(--cc-serie-0)').attr('fill-opacity', 0.6);
    },
    onScroll: (scrollPos, visible) => {
      const startDay = clampDay(x.invert(margins.l + scrollPos).getTime());
      const endDay = clampDay(x.invert(margins.l + scrollPos + visible).getTime());
      return formatShortRange(startDay, endDay, ctx.lang, ctx.lastDay());
    },
  });
}

/**
 * Draws the reading-interval slopes scatter plot. Points are filled only when the interval is at most 12 h without
 * silence, as longer or silent intervals yield less reliable slopes.
 * @param {Element} el chart container
 * @param {object} ctx page context
 */
export function drawSlopes(el, ctx) {
  const slopesTable = ctx.table('pentes');
  el.replaceChildren();
  clearOverview(scatterOverview(el));
  togglePromoLegend(el, false);
  if (slopesTable.status !== 'ok') return;
  el.classList.remove('dash-skeleton');
  const raw = momentsInPeriod(slopesTable.data, ctx.period, 'fin', ctx.lastDay(), ctx.timeZone?.());
  if (!raw.length) return;

  const rows = raw.map(r => ({
    ...r,
    tStart: new Date(r.debut + ':00Z'),
    t: new Date(r.fin + ':00Z'),
    plafond: Number(r.plafond),
    hours: Number(r.heures),
  }));
  const multi = multiYear(rows.flatMap(r => [r.debut, r.fin, ctx.parisDay(r.tStart), ctx.parisDay(r.t)]));

  drawUtcScatter(el, ctx, {
    rows,
    multi,
    yMargin: 1.05,
    yFormat: ctx.usd,
    isFilled: r => r.hours <= 12 && !isSilent(r),
    isDashed: r => isSilent(r),
    tooltipContent: r => {
      const deltaTxt = `${r.ecart} ${tr('tip.points')} ${tr('tip.en')} ${ctx.int(Math.round(r.hours))} h`;
      const lines = [
        [null, tr('tip.100'), ctx.usd(r.plafond)],
        [null, tr('tip.ecart'), deltaTxt],
      ];
      if (isSilent(r)) lines.push([null, tr('tip.releves'), tr('tip.prudence')]);
      if (!labels.empty(r.promo)) lines.push([null, tr('tip.promo'), labels.promo(r)]);
      const multiTip = multi || ctx.parisDay(r.tStart).slice(0, 4) !== ctx.parisDay(r.t).slice(0, 4);
      return {
        header: `${ctx.parisDateTime(r.tStart, multiTip)} → ${ctx.parisDateTime(r.t, multiTip)}`,
        lines,
      };
    },
  });
}

export function drawCap5h(el, ctx) {
  const caps5hTable = ctx.table('plafonds5h');
  el.replaceChildren();
  clearOverview(scatterOverview(el));
  togglePromoLegend(el, false);
  toggleLegend(el, 'moustaches', false);
  if (caps5hTable.status !== 'ok') return;
  el.classList.remove('dash-skeleton');
  const raw = momentsInPeriod(caps5hTable.data, ctx.period, 'moment', ctx.lastDay(), ctx.timeZone?.());
  if (!raw.length) return;

  const rows = raw.map(r => ({
    ...r,
    t: new Date(r.moment + ':00Z'),
    usd: labels.empty(r.plafond) ? null : Number(r.plafond),
    plafond: Number(ctx.inTokens() ? r.sortie : r.plafond),
  }));
  const multi = multiYear(rows.flatMap(r => [r.moment, ctx.parisDay(r.t)]));

  drawUtcScatter(el, ctx, {
    rows,
    multi,
    yMargin: 1.1,
    yFormat: ctx.fmt,
    isFilled: r => labels.isReached(r),
    groupByDay: {
      dayOf: r => ctx.parisDay(r.t),
      tooltipContent: m => {
        const status = m.medPct == null
          ? `×${ctx.int(m.count)}`
          : `×${ctx.int(m.count)} · ${labels.status5h({ etat: 'projete', pct: m.medPct })}`;
        return {
          header: ctx.longDay(m.day, multi),
          lines: [
            [null, '', status],
            [null, tr('tip.plafond'), formatRange(m.minUsd, m.maxUsd, m.medUsd, ctx.usd)],
            [null, tr('tip.jetons.sortie'), formatRange(m.minOutput, m.maxOutput, m.medOutput, ctx.compact)],
          ],
        };
      },
    },
    tooltipContent: r => ({
      header: ctx.parisDateTime(r.t, multi),
      lines: [
        [null, '', labels.status5h(r)],
        [null, tr('tip.plafond'), r.usd == null ? '—' : ctx.usd(r.usd)],
        [null, tr('tip.jetons.sortie'), ctx.compact(Number(r.sortie))],
      ],
    }),
  });
}
