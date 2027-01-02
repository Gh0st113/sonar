// Shared-page trends (#152): stacked bars by model, by day, week or month, and their legend.
import { labels } from './labels.js';
import { LANGUAGES, multiYear, tr } from './glossary.js';
import { DAY_MS } from './charts-calc.js';
import {
  chartWidth, createScroll, createTooltip, drawResetMarkers, styleAxis,
} from './charts-core.js';
import { syncCsvButton } from './tables.js';
import { modelElement, modelLegend } from './models.js';
import { computeTrends, hasDaysCsv, trendsGrain } from './view-calc.js';
import { el, otherUnitRow, prepareZone, valueText, viewPhrases } from './view-utils.js';

const hasPlan = ctx => ctx.source !== 'antigravity';

export function drawTrendsTitle(node, ctx) {
  node.textContent = viewPhrases(ctx).trendsTitle(trendsGrain(ctx), ctx.inTokens(), hasPlan(ctx));
}

export function drawTrendsSubtitle(node, ctx) {
  node.textContent = viewPhrases(ctx).trendsSubtitle(trendsGrain(ctx), hasPlan(ctx), ctx.timeZone());
}

/**
 * Renders the model colour swatches for the trends chart and hides the container when no model is present.
 * @param {HTMLElement} node legend container element
 * @param {object} ctx page context
 */
export function drawTrendsLegend(node, ctx) {
  const models = modelLegend(computeTrends(ctx).models);
  // An empty flex container would still add a grid gap between the subtitle and the chart
  node.hidden = !models.length;
  node.replaceChildren(...models.map(({ color, name }) => {
    const swatch = el('i');
    swatch.style.background = color;
    return el('span', '', swatch, name);
  }));
}

/**
 * Builds SVG path segments for a stacked bar from bottom to top, with a 2 px gap between models and rounded top
 * corners only on the topmost segment.
 * @param {object} column trend column data
 * @param {(v: number) => number} y vertical D3 scale
 * @param {number} x bar left coordinate
 * @param {number} width bar width in px
 * @returns {Array<{ color: string, path: string }>} segment colors and SVG paths
 */
function segments(column, y, x, width) {
  let cumulative = 0;
  const visible = column.shares.filter(p => p.v > 0);
  return visible.map(({ model, v }, i) => {
    const bottom = y(cumulative), fullTop = y(cumulative += v), last = i === visible.length - 1;
    const top = fullTop + (last ? 0 : Math.min(2, (bottom - fullTop) / 2));
    const r = last ? Math.min(3, bottom - top, width / 2) : 0;
    const right = x + width;
    return {
      color: modelElement(model).color,
      path: `M${x} ${bottom}V${top + r}Q${x} ${top} ${x + r} ${top}H${right - r}`
        + `Q${right} ${top} ${right} ${top + r}V${bottom}Z`,
    };
  });
}

// Lines for manually declared resets, one style and legend per type (the cycle-computed reset stays dashed grey).
// All in the text color: the accent blended into Opus bars.
const RESET_COLOR = 'var(--color-fg)';
const WEEKLY_RESET = { legend: 'cc-reset-precis', width: 1.5, dash: null, label: () => tr('reset.decl') };
const FABLE_RESET = {
  legend: 'cc-reset-fable', width: 1.5, dash: '6 3', label: () => tr('reset.fable.decl'),
};
const FULL_RESET = {
  legend: 'cc-reset-complet', width: 3, dash: null, label: () => tr('reset.complet.decl'),
};
const RESET_STYLES = [WEEKLY_RESET, FABLE_RESET, FULL_RESET];
function resetStyle(r) {
  if (labels.isFullReset(r)) return FULL_RESET;
  return labels.isFableReset(r) ? FABLE_RESET : WEEKLY_RESET;
}

/**
 * Maps a declared reset to its column key for the active grain; older exports without a timestamp (`t === null`)
 * map only in week grain.
 * @param {{ t: Date | null, week: string }} reset reset timestamp and week key
 * @param {'jours' | 'semaines' | 'mois'} grain active time grain
 * @param {object} ctx page context
 * @returns {string | null} column key, or `null` if not mappable
 */
function resetKey({ t, week }, grain, ctx) {
  if (grain === 'semaines') return week;
  if (!t) return null;
  return grain === 'mois' ? ctx.parisDay(t).slice(0, 7) : ctx.parisDay(t);
}

/**
 * Collects resets falling within the displayed columns (declared resets, plus cycle resets in day view) using the
 * axis time zone. Future declared resets are hidden until their time arrives; empty for Antigravity.
 * @param {object} ctx page context
 * @param {'jours' | 'semaines' | 'mois'} grain active time grain
 * @param {Array<{ key: string }>} columns displayed columns
 * @returns {{ resets: Map<string, Date>, declared: object[] }} cycle resets map and declared reset list
 */
function columnResets(ctx, grain, columns) {
  if (!hasPlan(ctx)) return { resets: new Map(), declared: [] };
  const resets = new Map((grain === 'jours' ? columns : [])
    .map(c => [c.key, ctx.resetsOnParisDay(c.key)[0]]).filter(([, t]) => t));
  const table = ctx.table('resets'), shown = new Set(columns.map(c => c.key));
  const declared = (table.status === 'ok' ? table.data : []).map(r => {
    const t = r.quand ? new Date(Date.parse(`${r.quand}:00Z`)) : null;
    return { t, key: resetKey({ t, week: r.semaine }, grain, ctx), style: resetStyle(r), note: r.note || '' };
  }).filter(r => shown.has(r.key) && !(r.t > Date.now()));
  return { resets, declared };
}

/**
 * Shows each reset legend entry only when at least one line or marker of that type is drawn, and hides `#legJours`
 * when none applies.
 * @param {{ resets: Map<string, Date>, declared: object[] }} data reset lines and markers for the chart
 * @param {'jours' | 'semaines' | 'mois'} grain active time grain
 */
function syncResetLegends({ resets, declared }, grain) {
  const show = (cls, visible) => {
    globalThis.document?.querySelectorAll(`#legJours .${cls}`).forEach(node => { node.hidden = !visible; });
  };
  const cycle = resets.size > 0, week = grain === 'semaines' && declared.length > 0;
  let day = false;
  show('cc-reset-cycle', cycle);
  for (const style of RESET_STYLES) {
    const visible = grain === 'jours' && declared.some(r => r.style === style);
    show(style.legend, visible);
    day ||= visible;
  }
  show('cc-reset-semaine', week);
  globalThis.document?.querySelectorAll('#legJours').forEach(node => { node.hidden = !(cycle || day || week); });
}

export function isInProgress(key, grain, ctx, now = Date.now()) {
  const today = ctx.parisDay(new Date(now));
  if (grain === 'mois') return key === today.slice(0, 7);
  if (grain === 'jours') return key === today;
  if (hasPlan(ctx)) return ctx.resetOf(key).getTime() + 7 * DAY_MS > now;
  return Date.parse(`${key}T12:00:00Z`) + 6 * DAY_MS >= Date.parse(`${today}T12:00:00Z`);
}

function weekHeader(key, ctx, multi) {
  if (!hasPlan(ctx)) {
    const sunday = new Date(Date.parse(`${key}T12:00:00Z`) + 6 * DAY_MS).toISOString().slice(0, 10);
    const withYear = multi || multiYear([key, sunday]);
    return `${tr('mot.du')} ${ctx.longDay(key, withYear)} ${tr('mot.au')} ${ctx.longDay(sunday, withYear)}`;
  }
  const start = ctx.resetOf(key), end = new Date(start.getTime() + 7 * DAY_MS);
  const days = [ctx.parisDay(start), ctx.parisDay(end)], withYear = multi || multiYear(days);
  return `${tr('mot.du')} ${ctx.longDay(days[0], withYear)} ${ctx.parisTime(start)} `
    + `${tr('mot.au')} ${ctx.longDay(days[1], withYear)} ${ctx.parisTime(end)} (${ctx.timeZone()})`;
}

function dayHeader(key, { resets, declared }, ctx, multi) {
  const reset = resets.get(key);
  const cycle = reset ? ` (${tr('remise')} ${tr('mot.a')} ${ctx.parisTime(reset)})` : '';
  const notes = declared.filter(r => r.key === key).map(r => (
    ` ; ${r.style.label()} ${tr('mot.a')} ${ctx.timeText(r.t)}${r.note ? ` (${r.note})` : ''}`
  ));
  return ctx.longDay(key, multi) + cycle + notes.join('');
}

/**
 * Formats tooltip lines for every declared reset in a week or month column.
 * @param {string} key week or month column key
 * @param {{ declared: object[] }} resets declared resets data
 * @param {object} ctx page context
 * @param {boolean} multi whether displayed data spans multiple years
 * @returns {Array<[null, string, string]>} tooltip row tuples
 */
function resetLines(key, { declared }, ctx, multi) {
  return declared.filter(r => r.key === key).map(({ t, style, note }) => {
    if (!t) return [null, style.label(), note];
    const date = `${ctx.longDay(ctx.parisDay(t), multi)} ${tr('mot.a')} ${ctx.timeText(t)}`;
    return [null, style.label(), note ? `${date} (${note})` : date];
  });
}

/**
 * Formats tooltip/detail lines for resets that split the all-models counter of a week (excluding Fable resets).
 * @param {string} week week key (`YYYY-MM-DD`)
 * @param {object} ctx page context
 * @param {boolean} multi whether displayed data spans multiple years
 * @returns {Array<[null, string, string]>} reset detail tuples
 */
export function weekResetLines(week, ctx, multi) {
  const { declared } = columnResets(ctx, 'semaines', [{ key: week }]);
  return resetLines(week, { declared: declared.filter(r => r.style !== FABLE_RESET) }, ctx, multi);
}

/**
 * Per-grain bar geometry: `perBar` minimum column width before scrolling, `date` label widths without/with year,
 * `fill` bar share of column width, and `max` maximum bar width.
 */
const SIZES = {
  jours: { perBar: 7, date: [84, 110], fill: 0.7, max: 24 },
  semaines: { perBar: 30, date: [66, 92], fill: 0.76, max: 72 },
  mois: { perBar: 42, date: [56, 76], fill: 0.76, max: 96 },
};
/** Half width of the widest bar note ("in progress") with breathing room, in px. */
const HALF_LABEL = 34;
/** Baseline Y coordinate of the current-day note in the top margin, in px. */
const CURRENT_DAY_Y = 16;
/** Vertical offsets above `y(total)` for the in-progress outline, unknown-cost cap, and stacked bar notes, in px. */
const OUTLINE_PAD = 4, UNKNOWN_CAP_TOP = 11, UNKNOWN_OUTLINE_TOP = 14, NOTE_STEP_Y = 14;

/**
 * Picks which column keys receive X-axis date labels: one reset day every `step` when cycle resets exist, otherwise
 * one column every `step`, counted from the end so the most recent column is always labeled.
 * @param {Array<{ key: string }>} columns displayed columns
 * @param {'jours' | 'semaines' | 'mois'} grain active time grain
 * @param {{ resets: Map<string, Date> }} resets cycle resets map
 * @param {number} slots maximum number of labels that fit
 * @returns {Set<string>} labeled column keys
 */
function axisLabels(columns, grain, resets, slots) {
  const marks = columns.map((c, i) => i).filter(i => !resets.resets.size || resets.resets.has(columns[i].key));
  const step = Math.max(1, Math.ceil(marks.length / slots));
  return new Set(marks.filter((_, rank) => (marks.length - 1 - rank) % step === 0).map(i => columns[i].key));
}

const hasUnknownValue = column => column.shares.some(p => p.v === null);

/**
 * Returns the extra pixel height drawn above a bar's `y(total)` by its in-progress outline or unknown-cost cap.
 * @param {object} column trend bar column
 * @returns {number} ornament offset above `y(total)` in px
 */
function ornamentOffset(column) {
  if (hasUnknownValue(column)) return column.inProgress && column.calls ? UNKNOWN_OUTLINE_TOP : UNKNOWN_CAP_TOP;
  return column.inProgress && column.calls ? OUTLINE_PAD : 0;
}

/**
 * Groups week/month bar annotations ("in progress", "incomplete") and merges contiguous missing-log runs when narrow
 * columns would make adjacent "incomplete" labels collide horizontally.
 * @param {object[]} columns displayed columns
 * @param {'jours' | 'semaines' | 'mois'} grain active time grain
 * @param {number} step horizontal column pitch in px
 * @param {(key: string) => number} mid column center X helper
 * @returns {Array<{ x: number, text: string, inProgress: boolean }>} horizontal bar notes
 */
function buildBarNotes(columns, grain, step, mid) {
  if (grain === 'jours') return [];
  const incomplete = grain === 'mois' ? tr('bar.incomplet') : tr('bar.incomplete');
  const mergeMissing = step < 2 * HALF_LABEL;
  const notes = [];
  for (let i = 0; i < columns.length;) {
    const c = columns[i];
    if (c.inProgress) {
      notes.push({ x: mid(c.key), text: tr('en.cours'), inProgress: true });
      i++;
      continue;
    }
    if (!c.missing) { i++; continue; }
    let end = i;
    while (
      mergeMissing
      && end + 1 < columns.length
      && columns[end + 1].missing
      && !columns[end + 1].inProgress
    ) end++;
    notes.push({ x: (mid(columns[i].key) + mid(columns[end].key)) / 2, text: incomplete, inProgress: false });
    i = end + 1;
  }
  return notes;
}

/**
 * Computes baseline Y positions for week/month bar notes, clearing spanned bars/ornaments and staggering any
 * horizontally overlapping neighbors.
 * @param {Array<{ x: number, text: string, inProgress: boolean }>} notes horizontal notes
 * @param {object[]} columns displayed columns
 * @param {number} step horizontal column pitch in px
 * @param {(key: string) => number} mid column center X helper
 * @param {(v: number) => number} y vertical D3 scale
 * @returns {Array<{ x: number, y: number, text: string, inProgress: boolean }>} positioned notes
 */
function layoutBarNotes(notes, columns, step, mid, y) {
  const reach = HALF_LABEL + step / 2;
  const positioned = notes.map(n => {
    const spanned = columns.filter(col => Math.abs(mid(col.key) - n.x) < reach);
    const targets = spanned.length ? spanned : columns;
    const topY = Math.min(...targets.map(col => (
      y(col.total ?? 0) - Math.max(NOTE_STEP_Y, ornamentOffset(col) + 8)
    )));
    return { ...n, y: topY };
  });
  for (let i = positioned.length - 1; i >= 0; i--) {
    const cur = positioned[i];
    const close = positioned.slice(i + 1).filter(other => other.x - cur.x < 2 * HALF_LABEL);
    while (close.some(other => Math.abs(other.y - cur.y) < NOTE_STEP_Y - 1)) {
      cur.y -= NOTE_STEP_Y;
    }
  }
  return positioned;
}

/**
 * Computes the top margin in day view so the current-day note clears bars, outlines, and unknown-value caps.
 * @param {object[]} columns daily trend columns
 * @returns {number} top margin in px
 */
function daysTopMargin(columns) {
  if (!columns.some(c => c.inProgress && c.calls)) return 12;
  return CURRENT_DAY_Y + (columns.some(hasUnknownValue) ? 22 : 12);
}

export function drawTrends(container, ctx) {
  const d3 = globalThis.d3, { grain, columns: raw } = computeTrends(ctx);
  prepareZone(container);
  syncCsvButton('vueJours', hasDaysCsv(ctx));
  const resets = columnResets(ctx, grain, raw);
  syncResetLegends(resets, grain);
  if (!raw.length) return;
  const now = Date.now();
  const columns = raw.map(c => ({ ...c, inProgress: isInProgress(c.key, grain, ctx, now) }));
  const sizes = SIZES[grain], multi = multiYear(columns.map(c => c.key));
  const cutWeeks = new Set(grain === 'semaines' ? resets.declared.map(r => r.key) : []);
  const hMargins = { l: 54, r: multi ? 42 : 22 };
  const width = chartWidth(container, columns.length, sizes.perBar, hMargins);
  const x = d3.scaleBand(columns.map(c => c.key), [hMargins.l, width - hMargins.r]);
  const barWidth = Math.min(sizes.max, x.step() * sizes.fill);
  const left = key => x(key) + (x.step() - barWidth) / 2, mid = key => x(key) + x.step() / 2;
  const rawNotes = buildBarNotes(columns, grain, x.step(), mid);
  const maxOverlap = rawNotes.reduce((m, n, i) => (
    Math.max(m, rawNotes.slice(i + 1).filter(other => other.x - n.x < 2 * HALF_LABEL).length)
  ), 0);
  const extraTop = (rawNotes.length && columns.some(hasUnknownValue) ? 8 : 0) + maxOverlap * NOTE_STEP_Y;
  // Right: half the last date; top: space for "in progress" and "incomplete" notes; bottom: dates and reset marker
  const top = grain === 'jours' ? daysTopMargin(columns) : 24 + extraTop;
  const margins = { t: top, r: hMargins.r, b: cutWeeks.size ? 42 : 26, l: hMargins.l }, height = 260;
  const y = d3.scaleLinear([0, d3.max(columns, c => c.total) || 1], [height - margins.b, margins.t]).nice(4);
  const scroll = createScroll(container, width, margins, height);
  const svg = d3.select(scroll.frame).append('svg')
    .attr('width', scroll.width).attr('viewBox', `0 0 ${width} ${height}`);
  styleAxis(
    svg.append('g').attr('transform', `translate(${margins.l},0)`),
    d3.axisLeft(y).ticks(4).tickSize(-(width - margins.l - margins.r)).tickFormat(ctx.axisFormat(y.ticks(4))),
  );
  svg.select('.domain').remove();
  const slots = Math.max(1, Math.floor((width - margins.l) / sizes.date[multi ? 1 : 0]));
  const labeled = axisLabels(columns, grain, resets, slots);
  const axisDate = key => (grain === 'mois' ? ctx.shortMonth(key, multi) : ctx.shortDay(key, multi));
  styleAxis(
    svg.append('g').attr('transform', `translate(0,${height - margins.b})`),
    d3.axisBottom(x).tickSize(0).tickPadding(8).tickFormat(key => (labeled.has(key) ? axisDate(key) : '')),
  );

  // The line falls at the exact time within the day band, not at the start of the band
  const drawLines = (data, color, { width: strokeWidth, dash }) => svg.append('g').selectAll('line').data(data)
    .join('line')
    .attr('x1', r => x(r.key) + x.step() * ctx.parisTimeDec(r.t) / 24)
    .attr('x2', r => x(r.key) + x.step() * ctx.parisTimeDec(r.t) / 24)
    .attr('y1', margins.t).attr('y2', height - margins.b)
    .attr('stroke', color).attr('stroke-width', strokeWidth).attr('stroke-dasharray', dash);
  const cycleResets = [...resets.resets].map(([key, t]) => ({ key, t }));
  drawLines(cycleResets, 'var(--cds-chart-reference)', { width: 1.5, dash: '4 3' });

  // Days without logs: full-height tint so a short bar does not read like a quiet day
  svg.append('g').selectAll('rect').data(grain === 'jours' ? columns.filter(c => c.missing) : []).join('rect')
    .attr('x', c => x(c.key)).attr('width', x.step())
    .attr('y', margins.t).attr('height', height - margins.t - margins.b)
    .attr('fill', 'var(--color-warn)').attr('fill-opacity', 0.25);

  svg.append('g').selectAll('path')
    .data(columns.flatMap(c => segments(c, y, left(c.key), barWidth))).join('path')
    .attr('d', s => s.path).attr('fill', s => s.color);
  // Day, week or month in progress: dashed outline because its total is not final. No dimmed fill: a model's tint
  // would look like an older version.
  const outlineTop = c => y(c.total ?? 0) - (hasUnknownValue(c) ? UNKNOWN_OUTLINE_TOP : OUTLINE_PAD);
  // Narrow daily bars: the outline stops halfway to the neighbor
  const pad = grain === 'jours' ? Math.min(OUTLINE_PAD, (x.step() - barWidth) / 2) : OUTLINE_PAD;
  svg.append('g').selectAll('rect').data(columns.filter(c => c.inProgress && c.calls)).join('rect')
    .attr('class', 'cc-en-cours').attr('fill', 'none').attr('rx', 4)
    .attr('stroke', 'var(--color-fg-muted)').attr('stroke-width', 1.5).attr('stroke-dasharray', '4 3')
    .attr('x', c => left(c.key) - pad).attr('width', barWidth + 2 * pad)
    .attr('y', outlineTop).attr('height', c => height - margins.b - outlineTop(c));
  // Unknown value: dashed cap above the known total so it never looks like a column with no replies
  svg.append('g').selectAll('rect').data(columns.filter(hasUnknownValue)).join('rect')
    .attr('class', 'cc-vue-inconnu').attr('fill', 'none').attr('rx', 2)
    .attr('x', c => left(c.key)).attr('width', barWidth)
    .attr('y', c => y(c.total ?? 0) - UNKNOWN_CAP_TOP).attr('height', 9);
  // Declared resets in front of the bars: a heavy usage day would hide the line
  if (grain === 'jours') {
    for (const style of RESET_STYLES) {
      drawLines(resets.declared.filter(r => r.style === style), RESET_COLOR, style);
    }
  }
  // Note wider than its column: sit above the tallest bar and ornament it spans
  const notes = layoutBarNotes(rawNotes, columns, x.step(), mid, y);
  svg.append('g').selectAll('text').data(notes)
    .join('text').text(n => n.text)
    .attr('x', n => n.x).attr('y', n => n.y)
    .attr('text-anchor', 'middle').style('font-size', 'var(--cds-font-size-caption)')
    .attr('fill', n => (n.inProgress ? 'var(--color-fg-muted)' : 'var(--color-warn)'));
  // Current day: in the top margin, since lower down a multi-day-wide label would cover reset lines.
  // It sits at the far right: if centering would clip, right-align to the frame edge.
  const atEdge = c => mid(c.key) > width - HALF_LABEL;
  svg.append('g').selectAll('text').data(grain === 'jours' ? columns.filter(c => c.inProgress && c.calls) : [])
    .join('text').text(tr('en.cours'))
    .attr('x', c => (atEdge(c) ? width : mid(c.key))).attr('y', CURRENT_DAY_Y)
    .attr('text-anchor', c => (atEdge(c) ? 'end' : 'middle')).style('font-size', 'var(--cds-font-size-caption)')
    .attr('fill', 'var(--color-fg-muted)');
  drawResetMarkers(svg, columns.filter(c => cutWeeks.has(c.key)), {
    x: c => mid(c.key), height, count: c => resets.declared.filter(r => r.key === c.key).length,
  });

  const header = key => {
    if (grain === 'mois') return ctx.longMonth(key);
    return grain === 'jours' ? dayHeader(key, resets, ctx, multi) : weekHeader(key, ctx, multi);
  };
  const tooltip = createTooltip(container, ctx), sep = LANGUAGES[ctx.lang].sep;
  // Full-height transparent hit targets: tooltips work even above short bars or on the reset marker
  svg.append('g').selectAll('rect').data(columns).join('rect')
    .attr('x', c => x(c.key)).attr('width', x.step())
    .attr('y', margins.t).attr('height', height - margins.t)
    .attr('fill', 'transparent')
    .on('pointermove', (ev, c) => {
      const lines = [
        [null, tr('tip.total'), valueText(c.total, ctx)],
        ...c.shares.map(p => [modelElement(p.model).color, ctx.modelName(p.model), valueText(p.v, ctx)]),
        otherUnitRow(c.other, ctx), [null, tr('tip.reponses'), ctx.int(c.calls)],
      ];
      const incompleteTip = grain === 'semaines' ? tr('tip.incomplete') : tr('tip.incomplet');
      if (c.missing) lines.push([null, null, `${incompleteTip}${sep}${c.missing}`]);
      if (grain !== 'jours') lines.push(...resetLines(c.key, resets, ctx, multi));
      tooltip.show(header(c.key), lines, scroll.x(mid(c.key)), scroll.y(y(c.total ?? 0)));
    })
    .on('pointerleave', () => tooltip.hide());
}
