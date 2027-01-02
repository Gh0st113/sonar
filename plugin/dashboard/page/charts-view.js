// Drawings for the page shared by both sources (#152): plan week, key figures, model tiles, hours heat maps,
// token types, context, folders, sessions and data quality. Calculations live in view-calc.js,
// trends in charts-trends.js.
import { attachDrag, attachOverview, clearOverview } from './overview.js';
import { labels } from './labels.js';
import { LANGUAGES, tr, multiYear, formatShortRange } from './glossary.js';
import { WEEK_MS } from './charts-calc.js';
import { createScroll, createTooltip } from './charts-core.js';
import {
  drawTrendsLegend, drawTrendsSubtitle, drawTrends, drawTrendsTitle,
} from './charts-trends.js';
import { onLocalServer } from './update.js';
import { syncCsvButton, syncSessionsTools } from './tables.js';
import { modelElement } from './models.js';
import {
  HOURS_PER_SLOT, computeAge, computeKeyFigures, computeContext, computeFolders, computePlan,
  computeHours, computeDay, computeModels, computeQuality, computeClaudeQuality, computeQuota, computeSummary,
  computePace, computeTypes, countUnpriced, sessionDate, readSessions, sessionNotes, filterModel, familyShare,
} from './view-calc.js';
import {
  proportionBar, elementTile, costText, tokensText, otherUnitRow, el, viewPhrases, prepareZone, ifKnown, outputText,
  valueText,
} from './view-utils.js';

/**
 * Formats a per-reply average, using tenths of a cent in dollars mode since a reply often costs under one cent.
 * @param {number | null} v average value
 * @param {object} ctx page context
 * @returns {string} formatted average
 */
const average = (v, ctx) => (ctx.inTokens() ? tokensText(v, ctx) : ifKnown(v, ctx.usdMilli, tr('valeur.inconnue')));
const isAntigravity = ctx => ctx.source === 'antigravity';

function badge([text, severe]) {
  return el('span', `cc-pastille ${severe ? 'cc-ko' : 'cc-info'} cc-sans-tarif`, text);
}

/**
 * Replaces a container's buttons while restoring focus to the matching replacement so keyboard navigation continues.
 * @param {Element} node container element
 * @param {HTMLButtonElement[]} buttons replacement buttons with `dataset.cle`
 */
function fillButtons(node, buttons) {
  const key = node.contains(document.activeElement) ? document.activeElement.dataset.cle : undefined;
  node.replaceChildren(...buttons);
  if (key !== undefined) buttons.find(b => b.dataset.cle === key)?.focus({ preventScroll: true });
}

function drawSummary(node, ctx) {
  const r = computeSummary(ctx);
  if (!r || r.total === undefined) { node.textContent = '—'; return; }
  const multi = multiYear([r.start, r.end]);
  const total = valueText(r.total, ctx), prev = r.prev === null ? null : valueText(r.prev, ctx);
  // $ is already inside a cost amount; "tokens" follows the first known amount once the two are compared
  const unit = v => (ctx.inTokens() && v !== null ? ` ${labels.PHRASES[ctx.lang].tokens(v)}` : '');
  const chunks = viewPhrases(ctx).summary({
    start: ctx.shortDay(r.start, multi), end: ctx.shortDay(r.end, multi), oneDay: r.n === 1, n: ctx.int(r.n),
    total: total + unit(r.total), prev: r.total === null && prev !== null ? prev + unit(r.prev) : prev,
    model: r.model ? ctx.modelName(r.model) : null,
    // Two amounts formatted identically: a percentage delta next to them would look wrong
    delta: r.delta === null || total === prev ? '' : ctx.delta(r.delta),
  });
  node.replaceChildren(...chunks.map(([text, bold]) => (bold ? el('b', '', text) : text)));
}

/**
 * Renders the displayed data's age so a stale total frozen yesterday does not pass for current.
 * @param {Element} node target container
 * @param {object} ctx page context
 * @param {number} [now] current timestamp in ms
 */
export function drawAge(node, ctx, now = Date.now()) {
  const age = computeAge(ctx, now);
  node.hidden = !age;
  if (!age) { node.replaceChildren(); return; }
  node.classList.toggle('cc-age-ancien', age.stale);
  let text;
  if (age.stale) {
    const instant = new Date(age.generatedAt), day = ctx.parisDay(instant);
    const date = ctx.shortDay(day, multiYear([day, ctx.parisDay(new Date(now))]));
    // Without the local server, there is no button to click
    text = viewPhrases(ctx).staleAge(`${date} ${tr('mot.a')} ${ctx.parisTime(instant)}`, onLocalServer());
  } else {
    text = viewPhrases(ctx).age(age.minutes);
  }
  const dot = el('i');
  dot.setAttribute('aria-hidden', 'true'); // color alone adds no information beyond the text
  node.replaceChildren(dot, text);
}

/**
 * Builds the footer row of the hero key-figure tile: today's spend, or the last active day when data is older.
 * @param {object} ctx page context
 * @returns {HTMLElement[]} zero or one footer element
 */
function dayRow(ctx) {
  const now = Date.now(), d = computeDay(ctx, now);
  if (!d) return [];
  const years = multiYear([d.day, ctx.parisDay(new Date(now))]);
  const text = d.inProgress ? tr('vue.aujourdhui') : viewPhrases(ctx).lastDay(ctx.shortDay(d.day, years));
  return [el('span', 'cc-vue-jour', text, el('b', '', valueText(d.value, ctx)))];
}

/**
 * Renders the key-figures panel with the primary figure enlarged as the hero tile.
 * @param {Element} node target container
 * @param {object} ctx page context
 */
function drawKeyFigures(node, ctx) {
  const s = computeKeyFigures(ctx);
  node.classList.remove('dash-skeleton');
  if (!s) { node.replaceChildren(); return; }
  const p = viewPhrases(ctx), inTokens = ctx.inTokens();
  // Without a value, no phrase: "unknown per million" or "partial total" of an unknown total would say nothing
  const perMillion = s.perMillion === null ? '' : p.perMillion(ctx.usd(s.perMillion));
  const partial = s.partial && s.cost !== null ? tr('vue.partiel') : '';
  const tokensCostSub = perMillion ? perMillion + partial : partial.replace(/^\s*;\s*/, '');
  let subReply = s.perReply === null ? '' : tr('vue.sansSession');
  if (s.model && s.perReplyAll !== null) subReply = p.allModels(average(s.perReplyAll, ctx));
  else if (s.calls && s.sessions && s.perSession !== null) subReply = p.perSession(valueText(s.perSession, ctx));
  const subSessions = s.sessionsWithSubagents === null
    ? '' : p.subagents(s.sessionsWithSubagents, ctx.int(s.sessionsWithSubagents));
  const blocks = [
    inTokens
      ? [tr('vue.jetonsConsommes'), tokensText(s.tokens, ctx), tr('vue.jetonsConsommes.sous')]
      : [tr('vue.equivalent'), costText(s.cost, ctx), tr('vue.equivalent.sous') + partial],
    [tr('tip.reponses'), ifKnown(s.calls, ctx.int, '—'),
      s.model ? ctx.modelName(s.model) : tr('vue.sousAgentsCompris')],
    // With a model selected, its other sessions (where it is not the main model) are not counted: the title says so
    [s.model ? tr('vue.sessionsPrincipal') : tr('vue.sessions'), s.sessionsLoaded ? ctx.int(s.sessions) : '—',
      s.sessionsLoaded ? subSessions : ''],
    inTokens ? [tr('vue.equivalent'), costText(s.cost, ctx), tokensCostSub]
      : [tr('tip.jetons'), tokensText(s.tokens, ctx), perMillion],
    [inTokens ? tr('vue.jetonsParReponse') : tr('vue.parReponse'),
      s.calls ? average(s.perReply, ctx) : '—', subReply],
    [tr('vue.relu'), s.calls ? ifKnown(s.cacheReadShare, ctx.pctFine, tr('valeur.nonFournie')) : '—',
      s.cacheReadShare === null ? '' : tr('vue.relu.sous')],
    [inTokens ? tr('vue.jetonsParJour') : tr('vue.parJour'), s.activeDays ? valueText(s.perActiveDay, ctx) : '—',
      p.activeDays(s.activeDays, ctx.int(s.activeDays), ctx.int(s.days))],
  ];
  node.replaceChildren(...blocks.map(([title, figure, sub], i) => el(
    'div', i ? 'cc-vue-cle' : 'cc-vue-cle cc-vue-grand',
    el('span', '', title), el('strong', 'cc-vue-chiffre', figure), el('span', '', sub),
    ...(i ? [] : dayRow(ctx)),
  )));
}

function drawSparkline(values) {
  const d3 = globalThis.d3;
  const step = 100 / values.length, max = Math.max(...values) || 1;
  const svg = d3.create('svg').attr('viewBox', '0 0 100 34').attr('preserveAspectRatio', 'none')
    .attr('aria-hidden', 'true');
  svg.append('line').attr('x2', 100).attr('y1', 33.5).attr('y2', 33.5).attr('stroke', 'var(--color-border-line)');
  svg.selectAll('rect').data(values).join('rect')
    .attr('x', (v, i) => i * step + step * 0.15).attr('width', step * 0.7)
    .attr('y', v => 33 - v / max * 31).attr('height', v => v / max * 31)
    .attr('fill', 'var(--cc-vue-c)');
  return svg.node();
}

function modelCard(m, ctx) {
  const selected = filterModel(ctx);
  const button = el('button', selected && selected !== m.model ? 'cc-vue-element cc-vue-efface' : 'cc-vue-element');
  button.setAttribute('type', 'button');
  button.dataset.cle = m.model;
  button.setAttribute('aria-pressed', String(selected === m.model));
  button.style.setProperty('--cc-vue-c', modelElement(m.model).color);
  button.addEventListener('click', () => ctx.selectModel?.(m.model));
  const share = el(
    'span', 'cc-vue-part', el('b', '', ifKnown(m.share, ctx.pctFine, '—')),
    ctx.inTokens() ? tr('vue.desJetons') : tr('vue.duCout'),
  );
  // Keep any pricing caveat near the cost: on the share in dollars, or on the Cost row in tokens.
  // Never under the name: neighboring cards keep their rows aligned.
  const caveats = [];
  if (m.unpriced) caveats.push(badge([tr('modele.sansTarif'), true]));
  else if (m.estimated) caveats.push(badge([tr('prix.suppose'), false]));
  if (!ctx.inTokens()) share.append(...caveats);
  const other = ctx.inTokens()
    ? [tr('tip.cout'), costText(m.cost, ctx), caveats] : [tr('tip.jetons'), tokensText(m.tokens, ctx)];
  const facts = [
    [tr('tip.reponses'), ctx.int(m.calls)], other, [tr('vue.sortie'), tokensText(m.output, ctx)],
    [tr('vue.parReponseCourt'), m.calls ? average(m.perReply, ctx) : '—'],
  ];
  button.append(
    el('span', 'cc-vue-tete', elementTile(m.model, 'cc-vue-case'), share),
    el('span', 'cc-vue-valeur', el('span', 'cc-vue-nom', ctx.modelName(m.model)),
      el('span', 'cc-vue-chiffre', valueText(m.value, ctx))),
    drawSparkline(m.sparkline),
    // A button only accepts phrasing content: spans rather than a definition list
    el('span', 'cc-vue-faits', ...facts.map(([title, v, notes = []]) => el(
      'span', '', el('span', '', `${title} `, ...notes), el('span', '', v),
    ))),
  );
  return button;
}

function drawModels(node, ctx) {
  node.classList.remove('dash-skeleton');
  fillButtons(node, computeModels(ctx).map(m => modelCard(m, ctx)));
}

function drawShowAll(node, ctx) {
  node.hidden = !filterModel(ctx);
}

/**
 * Renders a chip reminding the user which model filter is active inside cards far from the model tiles.
 * @param {Element} node target container
 * @param {object} ctx page context
 */
function drawReminder(node, ctx) {
  const model = filterModel(ctx);
  node.hidden = !model;
  node.replaceChildren(...(model ? [elementTile(model, 'cc-vue-puce'), ctx.modelName(model)] : []));
}

/**
 * Renders the combined share of all Opus versions (whereas the tiles split them by version).
 * @param {Element} node target element
 * @param {object} ctx page context
 */
function drawOpusShare(node, ctx) {
  const share = familyShare(ctx, 'Opus');
  node.hidden = share === null;
  node.textContent = share === null ? '' : viewPhrases(ctx).familyShare('Opus', ctx.pctFine(share), ctx.inTokens());
}

const HOUR_MS = 36e5, TEN_MINUTES_MS = 6e5;
const dayAndTime = (instant, ctx) => (
  `${ctx.longDay(ctx.parisDay(instant))} ${tr('mot.a')} ${ctx.parisTime(instant)}`
);

/**
 * Formats the pace-forecast badge text and alert state.
 * @param {object} r pace metrics from `computePace` / `computeQuota`
 * @param {object} ctx page context
 * @returns {[string, boolean]} `[phrase, alert]` tuple
 */
function pacePhrase(r, ctx) {
  const p = viewPhrases(ctx).pace;
  if (r.exceeded) return [p.exceeded(onLocalServer()), true];
  if (r.capAt === null) {
    // From 1 to 99 %: "about 100 %" in green would contradict the color, and 0 % is reserved for nothing at all
    const clamped = Math.min(0.99, Math.max(0.01, Math.round(r.forecast * 100) / 100));
    return [p.forecast(ctx.pct(r.forecast === 0 ? 0 : clamped)), false];
  }
  // Within ten minutes of the reset, rounding would announce an early cap that does not exist
  if (r.end - r.capAt < TEN_MINUTES_MS) return [p.forecast(ctx.pct(1)), true];
  // A round hour suffices from afar; close to reset, it could fall past the reset
  const step = r.end - r.capAt > 3 * HOUR_MS ? HOUR_MS : TEN_MINUTES_MS;
  let around = step === HOUR_MS ? Math.round(r.capAt / step) * step : Math.floor(r.capAt / step) * step;
  // Imminent cap: flooring would format a time already in the past
  if (around < Date.now()) around = Math.ceil(r.capAt / TEN_MINUTES_MS) * TEN_MINUTES_MS;
  const instant = new Date(around);
  return [p.cap(ctx.longDay(ctx.parisDay(instant)), ctx.parisTime(instant), p.duration(r.end - around)), true];
}

/**
 * Builds the row beneath a gauge showing elapsed week share, time remaining until reset, and pace forecast (omitted
 * on the first day).
 * @param {number} end reset timestamp in ms
 * @param {object | null} r pace metrics
 * @param {object} ctx page context
 * @returns {HTMLDivElement} pace row element
 */
function paceRow(end, r, ctx) {
  const p = viewPhrases(ctx).pace;
  const text = el('p', 'cc-muted');
  if (r) {
    const marker = el('i', 'cc-forfait-repere');
    marker.setAttribute('aria-hidden', 'true');
    text.append(marker, `${p.elapsed(ctx.pct(r.elapsed), r.sinceReset, r.shifted)} `);
  }
  text.append(p.reset(dayAndTime(new Date(end), ctx)), el('b', '', p.duration(end - Date.now())), '.');
  const row = el('div', 'cc-forfait-rythme', text);
  if (r && r.forecast !== null) {
    const [phrase, alert] = pacePhrase(r, ctx);
    row.append(el('span', `cc-pastille ${alert ? 'cc-ko' : 'cc-ok'}`, phrase));
  }
  return row;
}

/**
 * Builds a horizontal gauge bar from `[className, share]` segments, an optional elapsed-time marker, and total text.
 * @param {Array<[string, number]>} segments segment class names and 0..1 shares
 * @param {number | null} elapsed elapsed share in 0..1, or `null` to omit the marker
 * @param {string} total formatted total displayed beside the bar
 * @returns {HTMLDivElement} gauge row element
 */
function gaugeRow(segments, elapsed, total) {
  const bar = el('div', 'cc-forfait-barre', ...segments.map(([className, share]) => {
    const segment = el('i', className);
    segment.style.width = `${share * 100}%`;
    return segment;
  }));
  const track = el('div', 'cc-forfait-piste', bar);
  track.setAttribute('aria-hidden', 'true'); // same figures written out beside and below
  if (elapsed !== null) {
    const marker = el('i', 'cc-forfait-repere');
    marker.style.left = `${elapsed * 100}%`;
    track.append(marker);
  }
  return el('div', 'cc-forfait-ligne', track, el('strong', 'cc-vue-chiffre', total));
}

/**
 * Renders the empty/error state of the plan card, keeping its heading because the card also carries cycle details.
 * @param {Element} node target container
 * @param {object} ctx page context
 */
function drawNoPlan(node, ctx) {
  const { status } = ctx.table('plafondsHebdo');
  if (status === 'loading') { node.replaceChildren(); return; }
  const reason = status === 'error' ? tr('etat.erreur') : tr('etat.absent');
  node.replaceChildren(el('h2', '', viewPhrases(ctx).noPlanTitle), el('p', 'cc-muted', reason));
}

/**
 * Renders the current plan-week card with a two-tone gauge (this PC plus off-PC usage spotted in readings) whose sum
 * matches the `/usage` percentage.
 * @param {Element} node target container
 * @param {object} ctx page context
 */
function drawPlan(node, ctx) {
  const f = computePlan(ctx), p = viewPhrases(ctx);
  node.classList.remove('dash-skeleton');
  if (!f) { drawNoPlan(node, ctx); return; }
  const { inProgress } = f, pace = computePace(ctx, f);
  const weekStart = ctx.longDay(ctx.parisDay(ctx.resetOf(f.week)));
  const withUnit = v => (
    ctx.inTokens() ? ifKnown(v, x => outputText(x, ctx), tr('valeur.nonFournie')) : costText(v, ctx)
  );
  const text = p.plan({
    used: withUnit(f.used), cap: f.cap === null ? null : ctx.fmt(f.cap),
    credits: f.credits > 0 && withUnit(f.credits),
    ref: f.ref && ctx.shortDay(f.ref), reached: f.reached, cut: f.cut,
    since: f.since && {
      used: withUnit(f.since.used), cap: f.since.cap === null ? null : ctx.fmt(f.since.cap),
      weekStart, measuredBefore: f.since.measuredBefore, reached: f.since.reached,
    },
    offPC: f.offPC ? ctx.pct(f.offPC) : null, prev: f.prev === null ? null : ctx.fmt(f.prev),
  });
  const resetOn = f.since && dayAndTime(new Date(`${f.since.instant}:00Z`), ctx);
  const title = p.planTitle(inProgress, weekStart, resetOn);
  const content = [el('div', 'cc-forfait-tete', el('h2', '', title), el('p', 'cc-muted', text))];
  if (f.share !== null || f.reached) {
    const total = f.reached ? 1 : Math.min(1, f.share + f.offPC);
    const segments = [['', Math.max(0, total - f.offPC)], ['cc-forfait-ailleurs', Math.min(total, f.offPC)]];
    content.push(gaugeRow(segments, pace ? pace.elapsed : null, ctx.pct(total)));
  }
  if (inProgress) content.push(paceRow(ctx.resetOf(f.week).getTime() + WEEK_MS, pace, ctx));
  node.replaceChildren(...content);
}

/**
 * Builds the Antigravity weekly quota card content, matching the plan-week layout using the official reading as-is.
 * @param {object} q quota state from `computeQuota`
 * @param {string} name quota display name
 * @param {'h2' | 'h3'} headingTag heading element tag
 * @param {object} ctx page context
 * @returns {HTMLElement[]} card content elements
 */
function quotaContent(q, name, headingTag, ctx) {
  const p = viewPhrases(ctx).quota;
  const day = q.start === null || q.ended ? null : ctx.longDay(ctx.parisDay(new Date(q.start)));
  const text = q.ended
    ? p.ended(dayAndTime(new Date(q.end), ctx))
    : p.reading({ age: Date.now() - q.seenAt, reached: q.share >= 1, notStarted: q.notStarted });
  const title = p.title(name, {
    day, notStarted: q.notStarted, sinceReset: q.sinceReset,
    resetSeenOn: q.resetAt === null ? null : dayAndTime(new Date(q.resetAt), ctx),
  });
  const content = [
    el('div', 'cc-forfait-tete', el(headingTag, '', title), el('p', 'cc-muted', text)),
    gaugeRow([['', q.share ?? 0]], q.pace ? q.pace.elapsed : null, q.share === null ? '—' : ctx.pct(q.share)),
  ];
  if (q.end !== null && !q.ended) content.push(paceRow(q.end, q.pace, ctx));
  return content;
}

function drawGeminiQuota(node, ctx) {
  const { status } = ctx.table('quotas'), p = viewPhrases(ctx).quota;
  node.classList.remove('dash-skeleton');
  if (status === 'loading') { node.replaceChildren(); return; }
  const q = computeQuota(ctx, 'gemini');
  if (q) { node.replaceChildren(...quotaContent(q, 'Gemini', 'h2', ctx)); return; }
  let reason = p.none;
  if (status === 'error') reason = tr('etat.erreur');
  else if (status !== 'ok') reason = p.oldExport(onLocalServer());
  node.replaceChildren(el('h2', '', p.title('Gemini')), el('p', 'cc-muted', reason));
}

// Antigravity Claude & GPT quota, in a collapsed disclosure. The disclosure and its summary stay in place across
// redraws: when open, it stays open and keyboard focus remains inside.
const thirdPartyQuota = ctx => computeQuota(ctx, '3p');
function drawThirdPartyQuota(node, ctx) {
  const q = thirdPartyQuota(ctx);
  node.replaceChildren(...(q ? quotaContent(q, viewPhrases(ctx).quota.thirdParty, 'h3', ctx) : []));
}
function summarizeThirdPartyQuota(node, ctx) {
  const q = thirdPartyQuota(ctx);
  node.textContent = q ? viewPhrases(ctx).quota.summary(q.share === null ? null : ctx.pct(q.share)) : '';
}

const periodNames = () => [tr('vue.nuit'), tr('vue.matin'), tr('vue.apresMidi'), tr('vue.soir')];
const dayNames = () => [
  tr('jour.lundi'), tr('jour.mardi'), tr('jour.mercredi'), tr('jour.jeudi'), tr('jour.vendredi'), tr('jour.samedi'),
  tr('jour.dimanche'),
];

/** Heat-map slot height and vertical gap between periods of the day, in px. */
const CELL_H = 20, GAP = 7;
const slotTop = i => i * CELL_H + Math.floor(i / 3) * GAP;

// Six discrete steps (0 + 5 calibrated levels to clearly separate lows, average load and peaks at every grain)
const HEAT_STEPS = [0, 18, 36, 56, 78, 100];
const HEAT_THRESHOLDS = [0.12, 0.28, 0.48, 0.72];
function stepTint(rank) {
  if (rank <= 0) return 'var(--cc-heures-vide)';
  if (rank >= 5) return 'var(--cc-accent)';
  return `color-mix(in oklab, var(--cc-accent) ${HEAT_STEPS[rank]}%, var(--cc-heures-vide))`;
}
function cellTint(v, max) {
  if (!(v > 0)) return stepTint(0);
  const ratio = v / max;
  let rank = 1;
  for (const threshold of HEAT_THRESHOLDS) if (ratio >= threshold) rank++;
  return stepTint(rank);
}

const HOURS_METRICS = {
  jours: { minStep: 12, maxCell: 16, date: [84, 110], unit: () => tr('vue.par2h') },
  semaines: { minStep: 16, maxCell: 44, date: [76, 104], unit: () => tr('vue.parSem2h') },
  mois: { minStep: 28, maxCell: 52, date: [42, 76], unit: () => tr('vue.parMois2h') },
};

function fillHeatScale(node, ctx, max, unitText) {
  const bounds = max !== null ? `${ctx.fmt(0)} — ${valueText(max, ctx)} ${unitText}` : valueText(null, ctx);
  const steps = el('div', 'cc-heures-paliers', ...HEAT_STEPS.map((_, rank) => {
    const bar = el('i');
    bar.style.background = stepTint(rank);
    return bar;
  }));
  steps.setAttribute('aria-hidden', 'true');
  node.replaceChildren(
    el('div', 'cc-heures-echelle-tete', el('span', '', tr('vue.echelle')), el('span', 'cc-num', bounds)),
    steps,
  );
}

/** Left margin for heat maps with period names + hour ticks, or compact hour ticks alone, in px. */
const FULL_AXIS_W = 116, HOURS_AXIS_W = 38;

/**
 * Resolves the left SVG margin for a heat map axis mode.
 * @param {boolean | 'hours'} withPeriods axis mode (`true` for periods + hours, `'hours'` for hours only)
 * @returns {number} left margin in px
 */
function axisMargin(withPeriods) {
  if (withPeriods === 'hours') return HOURS_AXIS_W;
  return withPeriods ? FULL_AXIS_W : 0;
}

/**
 * Renders a 12-slot hours heat map grouped by period of day, spanning the full panel width while capping each cell
 * at `maxCell` (with background rails on sparse grids).
 * @param {Element} node target container
 * @param {object} ctx page context
 * @param {object} opts grid configuration
 * @param {Array<{ cells: object[], title: string }>} opts.columns column data
 * @param {boolean | 'hours'} opts.withPeriods whether to render period names and hours, hours only, or none
 * @param {number} opts.minStep minimum column pitch before scrolling, in px
 * @param {number} opts.maxCell maximum cell width, in px
 * @param {(innerWidth: number) => Array<{ i: number, text: string, end?: boolean }>} opts.getLabels X-axis labels
 * @param {boolean} [opts.decimals] whether to format reply counts with one decimal
 * @param {{ day: number, row: number } | null} [opts.peak] optional peak cell to highlight
 * @returns {object} rendered scroll container and grid metrics
 */
function drawGrid(node, ctx, { columns, withPeriods, minStep, maxCell, getLabels, decimals, peak }) {
  const d3 = globalThis.d3;
  const margins = { t: 0, r: 0, b: 22, l: axisMargin(withPeriods) };
  const height = slotTop(12) + margins.b;
  const frameWidth = node.clientWidth || 600;
  const width = Math.max(frameWidth, Math.round(margins.l + margins.r + columns.length * minStep));
  const innerWidth = width - margins.l - margins.r;
  const step = innerWidth / columns.length, inset = step > 14 ? 1.5 : 1;
  const cellWidth = Math.min(maxCell, Math.max(2, step - 2 * inset));
  const cellOffset = (step - cellWidth) / 2;
  const scroll = createScroll(node, width, margins, height);
  const svg = d3.select(scroll.frame).append('svg')
    .attr('width', width).attr('height', height).attr('viewBox', `0 0 ${width} ${height}`)
    .attr('class', 'cc-vue-grille');
  // First group: pinned on the left by createScroll when the heat map scrolls
  const axis = svg.append('g');
  if (withPeriods) {
    const tickX = withPeriods === 'hours' ? HOURS_AXIS_W - 5 : 110;
    if (withPeriods !== 'hours') {
      periodNames().forEach((name, i) => {
        const top = slotTop(i * 3);
        axis.append('text').attr('class', 'cc-vue-fort').attr('x', 68).attr('y', top + 34)
          .attr('text-anchor', 'end').text(name);
        axis.append('line').attr('x1', 75).attr('x2', 75).attr('y1', top + 3).attr('y2', top + 3 * CELL_H - 3)
          .attr('stroke', 'var(--color-border-line)').attr('stroke-width', 1.5);
      });
    }
    for (let row = 0; row < 12; row++) {
      axis.append('text').attr('class', 'cc-heures-tick').attr('x', tickX).attr('y', slotTop(row) + 14)
        .attr('text-anchor', 'end').text(viewPhrases(ctx).axisHour(row * HOURS_PER_SLOT));
    }
  }
  // With a few spaced-out columns (e.g. 5 months or 7 d), thin rails guide the eye across each slot
  if (step > cellWidth + 8) {
    svg.append('g').attr('aria-hidden', 'true').selectAll('rect').data(d3.range(12)).join('rect')
      .attr('x', margins.l).attr('width', innerWidth)
      .attr('y', row => slotTop(row) + 3).attr('height', CELL_H - 6).attr('rx', 3)
      .style('fill', 'var(--cc-heures-rail)');
  }
  const cells = columns.flatMap((c, i) => c.cells.map((x, row) => ({ ...x, i, row, title: c.title })));
  const quantifiable = cells.some(c => c.calls > 0 && c.v !== null);
  const knownMax = cells.reduce((m, c) => (c.v !== null && c.v > m ? c.v : m), 0);
  const max = knownMax || 1;
  const tooltip = createTooltip(node, ctx);
  svg.append('g').attr('class', 'cc-vue-cases').selectAll('rect').data(cells).join('rect')
    .attr('x', c => margins.l + c.i * step + cellOffset).attr('width', cellWidth)
    .attr('y', c => slotTop(c.row) + 1.5).attr('height', CELL_H - 3)
    .attr('rx', Math.min(3.5, cellWidth / 4))
    // Replies with unknown cost: outline so it does not look like a quiet hour
    .classed('cc-vue-inconnu', c => c.v === null)
    .style('fill', c => cellTint(c.v, max))
    .on('pointermove', (ev, c) => {
      const start = c.row * HOURS_PER_SLOT;
      const isPeak = Boolean(peak && peak.day === c.i && peak.row === c.row);
      const header = `${c.title}, ${viewPhrases(ctx).hours(start, start + HOURS_PER_SLOT)}`
        + (isPeak ? ` · ${tr('vue.creneauPic')}` : '');
      const rows = [[null, null, c.calls ? valueText(c.v, ctx) : tr('vue.rien')]];
      const replies = decimals ? ctx.dec(+c.calls.toFixed(1)) : ctx.int(c.calls);
      if (c.calls) rows.push(otherUnitRow(c.other, ctx), [null, tr('tip.reponses'), replies]);
      tooltip.show(header, rows,
        scroll.x(margins.l + (c.i + 0.5) * step), scroll.y(slotTop(c.row)));
    })
    .on('pointerleave', () => tooltip.hide());
  if (peak) {
    svg.append('circle').attr('class', 'cc-heures-point-pic')
      .attr('cx', margins.l + (peak.day + 0.5) * step).attr('cy', slotTop(peak.row) + CELL_H / 2).attr('r', 2.6);
  }
  svg.append('g').selectAll('text').data(getLabels(innerWidth)).join('text')
    .attr('x', e => margins.l + (e.end ? e.i + 1 : e.i + 0.5) * step).attr('y', height - 3)
    .attr('text-anchor', e => (e.end ? 'end' : 'middle')).text(e => e.text);
  return { scroll, width, margins, step, knownMax: quantifiable ? knownMax : null, wide: width > frameWidth };
}

function hoursColumnTitle(c, grain, ctx, multi) {
  if (grain === 'jours') return ctx.longDay(c.start, multi);
  if (grain === 'mois') {
    const nextDay = new Date(Date.parse(`${c.end}T12:00:00Z`) + 86_400_000);
    if (c.start.endsWith('-01') && nextDay.getUTCDate() === 1) return ctx.longMonth(c.start.slice(0, 7));
  }
  if (c.start === c.end) return ctx.longDay(c.start, multi);
  return LANGUAGES[ctx.lang].rangePhrase(ctx.shortDay(c.start, multi), ctx.shortDay(c.end, multi));
}

/**
 * Resamples column totals into evenly spaced ~5.5 px overview bars, aggregating long histories and subdividing
 * short ones to keep a uniform visual density.
 * @param {Array<{ cells: object[] }>} columns heat-map columns
 * @param {number} trackWidth overview track width in px
 * @returns {number[]} bucket totals
 */
function overviewBuckets(columns, trackWidth) {
  const n = columns.length, bucketCount = Math.max(24, Math.floor(trackWidth / 5.5));
  const totals = columns.map(c => c.cells.reduce((sum, x) => sum + (x.v ?? 0), 0));
  if (n <= bucketCount) return Array.from({ length: bucketCount }, (_, b) => totals[Math.floor(b * n / bucketCount)]);
  return Array.from({ length: bucketCount }, (_, b) => {
    const start = Math.floor(b * n / bucketCount), end = Math.max(start + 1, Math.floor((b + 1) * n / bucketCount));
    let peak = 0;
    for (let i = start; i < end; i++) if (totals[i] > peak) peak = totals[i];
    return peak;
  });
}

function drawHoursOverview(node, ctx, h, grid) {
  const block = node.closest?.('.cc-heures-bloc');
  const windowEl = block?.querySelector?.('[data-fenetre-heures]');
  const overviewEl = block?.querySelector?.('[data-apercu-heures]');
  const scaleEl = block?.querySelector?.('[data-echelle-grille]');
  if (!windowEl && !overviewEl && !scaleEl) return;
  const p = viewPhrases(ctx), n = h.columns.length;
  const fullSpan = formatShortRange(h.start, h.end, ctx.lang, ctx.lastDay());
  // In Days mode, always keep the mini-strip (even under 50 days) to match the footer of longer histories
  // and never duplicate the "/ 2h" scale already shown under the typical week.
  if (!grid.wide && h.grain !== 'jours') {
    if (windowEl) windowEl.textContent = p.hoursWindow(fullSpan, false);
    clearOverview(overviewEl);
    if (scaleEl) {
      scaleEl.hidden = false;
      fillHeatScale(scaleEl, ctx, grid.knownMax, HOURS_METRICS[h.grain].unit());
    }
    return;
  }
  if (scaleEl) { scaleEl.hidden = true; scaleEl.replaceChildren(); }
  if (windowEl && !grid.wide) windowEl.textContent = p.hoursWindow(fullSpan, false);
  attachOverview(overviewEl, node, {
    frame: grid.scroll.frame, wide: grid.wide, margin: grid.margins.l, width: grid.width, step: grid.step,
    title: p.hoursOverview(p.hoursColumnCount(h.grain, n, ctx.int(n)), fullSpan),
    drawBackground: (svg, trackWidth) => {
      const buckets = overviewBuckets(h.columns, trackWidth), maxBucket = Math.max(...buckets) || 1;
      const bucketStep = trackWidth / buckets.length, bucketGap = bucketStep > 4 ? 0.8 : 0.4;
      svg.selectAll('rect').data(buckets).join('rect')
        .attr('x', (_, i) => i * bucketStep + bucketGap).attr('width', Math.max(1.2, bucketStep - 2 * bucketGap))
        .attr('y', 1).attr('height', 10).attr('rx', 1.5).style('fill', v => cellTint(v, maxBucket));
    },
    onScroll: (scrollPos, visible) => {
      const startIdx = Math.max(0, Math.min(n - 1, Math.floor(scrollPos / grid.step)));
      const endIdx = Math.max(startIdx, Math.min(n - 1, Math.ceil((scrollPos + visible) / grid.step) - 1));
      const span = formatShortRange(h.columns[startIdx].start, h.columns[endIdx].end, ctx.lang, ctx.lastDay());
      if (windowEl) windowEl.textContent = p.hoursWindow(span, true);
      return span;
    },
  });
}

function drawHours(node, ctx) {
  prepareZone(node);
  const h = computeHours(ctx);
  syncCsvButton('vueHeures', Boolean(h));
  if (!h) {
    const block = node.closest?.('.cc-heures-bloc');
    const windowEl = block?.querySelector?.('[data-fenetre-heures]');
    const overviewEl = block?.querySelector?.('[data-apercu-heures]');
    const scaleEl = block?.querySelector?.('[data-echelle-grille]');
    if (windowEl) windowEl.textContent = '';
    clearOverview(overviewEl);
    if (scaleEl) { scaleEl.hidden = true; scaleEl.replaceChildren(); }
    return;
  }
  const n = h.columns.length, multi = multiYear([h.start, h.end]);
  const metrics = HOURS_METRICS[h.grain];
  const axisDate = c => (
    h.grain === 'mois' ? ctx.shortMonth(c.start.slice(0, 7), multi) : ctx.shortDay(c.start, multi)
  );
  const grid = drawGrid(node, ctx, {
    columns: h.columns.map(c => ({ cells: c.cells, title: hoursColumnTitle(c, h.grain, ctx, multi) })),
    withPeriods: true, minStep: metrics.minStep, maxCell: metrics.maxCell,
    getLabels: width => {
      const step = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(width / metrics.date[multi ? 1 : 0]))));
      const narrow = width / n < 56, guard = h.grain === 'mois' && !multi ? 12 : 28;
      return h.columns.map((c, i) => ({ i, text: axisDate(c), end: narrow && i === n - 1 }))
        // The first date would overflow onto the pinned axis hours
        .filter(({ i, end }) => (n - 1 - i) % step === 0 && (end || (i + 0.5) * width / n > guard));
    },
  });
  drawHoursOverview(node, ctx, h, grid);
}

/**
 * Renders the Monday-to-Sunday average 2-hour heat map. Below 760 px it stacks under the main grid and draws its own
 * Y-axis; below 284 px inner width (< 392 px viewport) it drops the redundant period words so all 7 days fit without
 * hiding Monday under `.cc-axe-fixe`.
 * @param {Element} node target container
 * @param {object} ctx page context
 */
function drawTypicalWeek(node, ctx) {
  prepareZone(node);
  if (node.getAttribute?.('role') === 'group') node.setAttribute?.('role', 'img');
  const h = computeHours(ctx);
  if (!h) return;
  const days = dayNames(), minStep = 24;
  // Below 760 px, this map stacks under the other and no longer shares its period names (theme.css)
  const standalone = Boolean(globalThis.matchMedia?.('(max-width: 760px)').matches);
  const frameWidth = node.clientWidth || 600;
  let withPeriods = false;
  if (standalone) {
    withPeriods = frameWidth < FULL_AXIS_W + days.length * minStep ? 'hours' : true;
  }
  const grid = drawGrid(node, ctx, {
    columns: h.week.map((cells, i) => ({ cells, title: viewPhrases(ctx).averageDay(days[i]) })),
    withPeriods, minStep, maxCell: 38, decimals: true, peak: h.weeklyPeak,
    getLabels: () => days.map((day, i) => ({ i, text: day.slice(0, 3) })),
  });
  if (grid.wide) {
    // role="img" marks children presentational in WAI-ARIA: switch to "group" while .cc-defil is focusable
    if (node.getAttribute?.('role') === 'img') node.setAttribute?.('role', 'group');
    attachDrag(grid.scroll.frame);
    grid.scroll.frame.tabIndex = 0;
    const label = node.getAttribute?.('aria-label');
    if (label) {
      grid.scroll.frame.setAttribute('role', 'region');
      grid.scroll.frame.setAttribute('aria-label', label);
    }
  }
}

function drawHoursPeriods(node, ctx) {
  const h = computeHours(ctx);
  if (!h) { node.hidden = true; node.replaceChildren(); return; }
  node.hidden = false;
  const names = periodNames(), p = viewPhrases(ctx);
  node.replaceChildren(...h.periods.map(m => {
    const span = p.slotRange(m.period * 6, m.period * 6 + 6);
    const name = el('span', 'cc-heures-moment-nom', el('b', '', names[m.period]), el('small', '', span));
    const peakBadge = m.peak ? [el('span', 'cc-heures-badge', tr('vue.pic'))] : [];
    const share = el('span', 'cc-heures-moment-part', ...peakBadge,
      el('strong', 'cc-num', ifKnown(m.share, ctx.pct, '—')));
    const card = el('div', m.peak ? 'cc-heures-moment cc-heures-pic' : 'cc-heures-moment',
      el('div', 'cc-heures-moment-tete', name, share),
      proportionBar(m.share ?? 0, m.peak ? '' : 'cc-vue-clair'));
    card.title = `${names[m.period]} (${span})${LANGUAGES[ctx.lang].sep}${valueText(m.v, ctx)}`;
    return card;
  }));
}

function drawHoursScale(node, ctx) {
  const h = computeHours(ctx);
  if (!h) { node.hidden = true; node.replaceChildren(); return; }
  node.hidden = false;
  fillHeatScale(node, ctx, h.weeklyMax, tr('vue.par2h'));
}

function drawHoursSummary(node, ctx) {
  if (ctx.table('heures').status === 'missing') {
    node.textContent = viewPhrases(ctx).missingHours(onLocalServer());
    return;
  }
  const h = computeHours(ctx), p = viewPhrases(ctx);
  const chunks = [p.slots(ctx.inTokens(), ctx.timeZone())];
  if (h?.busiest) chunks.push(p.busiest(h.busiest.period, ctx.pctFine(h.busiest.share)));
  if (h?.weeklyPeak) {
    const start = h.weeklyPeak.row * HOURS_PER_SLOT;
    chunks.push(p.weeklyPeak(dayNames()[h.weeklyPeak.day], start, start + HOURS_PER_SLOT));
  }
  node.textContent = chunks.join(' ');
}

function drawHoursGrain(node, ctx) {
  const h = computeHours(ctx);
  const grain = h?.grain ?? ctx.hoursGrain ?? 'jours';
  const base = { jours: tr('vue.jourParJour'), semaines: tr('vue.parSemaine'), mois: tr('vue.parMois') }[grain];
  if (!h) { node.textContent = base; return; }
  const n = h.columns.length;
  node.textContent = `${base} · ${viewPhrases(ctx).hoursColumnCount(grain, n, ctx.int(n))}`;
}

/**
 * Returns the display label for a token type (Claude Code counts reasoning inside output; Antigravity separates it).
 * @param {string} code token type code
 * @param {object} ctx page context
 * @returns {string} localized token type name
 */
const typeName = (code, ctx) => ({
  lectureCache: tr('vue.genre.relu'), entree: tr('vue.genre.entree'), ecritureCache: tr('vue.genre.ecriture'),
  sortie: isAntigravity(ctx) ? tr('vue.sortie') : labels.type('output'), reflexion: tr('vue.genre.reflexion'),
}[code]);

/**
 * Renders token types with stacked volume and cost share bars (cache reads weigh heavily in volume and lightly in
 * cost); unpriced types show only their token bar.
 * @param {Element} node target container
 * @param {object} ctx page context
 */
function drawTypes(node, ctx) {
  prepareZone(node);
  const types = computeTypes(ctx);
  node.append(...types.toSorted((a, b) => (a.tokens === null) - (b.tokens === null)).map(t => {
    const amounts = [tokensText(t.tokens, ctx)];
    if (t.tokens !== null && 'cost' in t) amounts.push(costText(t.cost, ctx));
    if (t.tokens !== null && t.outsideTotal) amounts.push(tr('vue.horsTotal'));
    const rows = [];
    if (t.tokens !== null && t.share !== null) rows.push([tr('mot.jetons'), t.share]);
    if (t.tokens !== null && t.costShare != null) rows.push([tr('mot.cout'), t.costShare]);
    // The chosen unit comes first; without a known cost, tokens stay first
    if (!ctx.inTokens() && rows.length === 2) {
      amounts.push(`${amounts.shift()} ${labels.PHRASES[ctx.lang].tokens(t.tokens)}`);
      rows.reverse();
    }
    return el(
      'div', t.tokens === null ? 'cc-vue-type cc-vue-absent' : 'cc-vue-type',
      el('div', 'cc-vue-type-titre', el('span', '', typeName(t.code, ctx)), el('b', '', amounts.join(', '))),
      ...rows.map(([name, share], i) => el(
        'div', 'cc-vue-type-part', el('span', '', name), proportionBar(share, i ? 'cc-vue-clair' : ''),
        el('span', 'cc-num', ctx.pctFine(share)),
      )),
    );
  }));
  // With no cost displayed (unpriced model selected, older export), the note would attach to nothing
  const unpriced = types.some(t => t.cost != null) ? countUnpriced(ctx) : 0;
  if (unpriced) node.append(el('p', 'cc-muted', viewPhrases(ctx).unpricedTypes(unpriced, ctx.int(unpriced))));
}

/**
 * Renders sent-context size buckets, emphasizing buckets above 150k which the goal seeks to limit.
 * @param {Element} node target container
 * @param {object} ctx page context
 */
function drawContext(node, ctx) {
  prepareZone(node);
  const c = computeContext(ctx);
  if (!c) return;
  const max = Math.max(...c.buckets.map(b => b.calls));
  if (max) node.append(...c.buckets.map(b => el(
    'div', 'cc-vue-tranche', el('span', '', labels.bucket(b.code)),
    proportionBar(b.calls / max, b.large ? '' : 'cc-vue-clair'), el('b', 'cc-num', ctx.int(b.calls)),
  )));
  if (!c.unknown) return;
  // Without any bar, "not counted here" would attach to nothing
  const note = max ? viewPhrases(ctx).unknownContext : viewPhrases(ctx).missingContext;
  node.append(el('p', 'cc-muted', note(c.unknown, ctx.int(c.unknown))));
}

function drawContextGoal(node, ctx) {
  const c = computeContext(ctx);
  const empty = !c || c.largeShare === null;
  node.hidden = empty;
  if (empty) { node.replaceChildren(); return; }
  const goal = ctx.contextGoal(), reached = c.largeShare < goal, p = viewPhrases(ctx);
  node.replaceChildren(
    el('b', '', ctx.pct(c.largeShare)), p.above150k,
    el('span', `cc-pastille ${reached ? 'cc-ok' : 'cc-ko'}`, p.goal(reached, ctx.pct(goal))),
  );
}

function drawFolders(node, ctx) {
  node.classList.remove('dash-skeleton');
  const folders = computeFolders(ctx), max = folders[0]?.v || 1;
  const selected = ctx.sessionsFilter.project;
  fillButtons(node, folders.map(d => {
    const button = el('button', selected && selected !== d.project ? 'cc-vue-efface' : '',
      el('span', '', ctx.folderName(d.project), ...d.notes.map(badge)), el('b', '', valueText(d.v, ctx)),
      proportionBar((d.v ?? 0) / max));
    button.setAttribute('type', 'button');
    // Opaque key in anonymous mode: the real name is never written to the DOM
    button.dataset.cle = ctx.folderKey(d.project);
    button.setAttribute('aria-pressed', String(selected === d.project));
    button.addEventListener('click', () => ctx.selectSessionsProject?.(d.project));
    return button;
  }));
}

function subagentsText(r, ctx) {
  if (r.sousAgents === 0) return tr('vue.aucun');
  if (r.sousAgents === undefined) return '—'; // export from an earlier version
  return ifKnown(r.partSousAgents, ctx.pctFine, tr('valeur.nonFournie'));
}

function sessionRow(r, ctx, max) {
  const title = el('b', '', ctx.folderName(r.projet));
  const who = el('div', 'cc-vue-qui', elementTile(r.modele, 'cc-vue-puce cc-vue-puce-grande'), el(
    'div', '', el('span', 'cc-vue-dossier', title, ...sessionNotes(r).map(badge)),
    el('small', '', `${ctx.modelName(r.modele)} · ${sessionDate(r, ctx)} · ${r.session}`),
  ));
  // The column for the active unit is bold with a gauge; on narrow screens it stays alone (theme.css)
  const metric = (field, text) => {
    if (field !== ctx.field()) return el('td', 'cc-num cc-vue-large', text);
    const cell = el('td', 'cc-num', el('b', '', text));
    if (r[field] !== null) {
      const bar = el('i');
      bar.style.width = `${r[field] / max * 100}%`;
      cell.append(el('span', 'cc-vue-jauge', bar));
    }
    return cell;
  };
  const wide = text => el('td', 'cc-num cc-vue-large', text);
  const readCost = r.cout === 0 && r.jetons > 0 ? 0.001 : r.cout; // rounded to 0 by the export: "< $0.01"
  const calls = ifKnown(r.appels, ctx.int, tr('valeur.nonFournie'));
  return el('tr', '', el('td', '', who), wide(calls), wide(tokensText(r.ctxMax, ctx)),
    wide(subagentsText(r, ctx)), metric('jetons', tokensText(r.jetons, ctx)), metric('cout', costText(readCost, ctx)));
}

function drawSessions(tbody, ctx) {
  const res = readSessions(ctx);
  tbody.replaceChildren();
  const frame = tbody.closest('[data-vue-bulle]');
  const tooltip = frame ? createTooltip(frame, ctx) : null;
  // Before any early return: the hovered row just vanished without warning
  tooltip?.hide();
  syncCsvButton('sessions', Boolean(res?.filteredTotal));
  const filter = ctx.sessionsFilter ?? {};
  const emptyTools = {
    displayed: [], matching: [], filteredTotal: 0, periodTotal: 0,
    projects: filter.project ? [filter.project] : [],
    models: filter.model ? [filter.model] : [],
    filterActive: Boolean(filter.text?.trim() || filter.project || filter.model),
  };
  syncSessionsTools(res ?? emptyTools, filter, ctx, ctx.folderName, ctx.modelName);
  if (!res) return;
  if (!res.displayed.length) {
    const empty = el('td', 'cc-muted cc-sessions-vide', tr('sessions.aucune'));
    empty.setAttribute('colspan', '6');
    tbody.append(el('tr', '', empty));
    return;
  }
  const max = Math.max(...res.displayed.map(r => r[ctx.field()] ?? 0)) || 1;
  tbody.append(...res.displayed.map(r => {
    const row = sessionRow(r, ctx, max);
    row.dataset.key = r.session;
    // Older Claude Code export without per-type token detail: everything else is already in the row
    if (r.lectureCache === undefined) return row;
    row.addEventListener('pointermove', ev => {
      const box = frame.getBoundingClientRect();
      const lines = [
        [null, tr('vue.genre.relu'), tokensText(r.lectureCache, ctx)],
        [null, tr('vue.genre.entree'), tokensText(r.entree, ctx)],
        [null, tr('vue.genre.ecriture'), tokensText(r.ecritureCache, ctx)],
        [null, tr('vue.sortie'), tokensText(r.sortie, ctx)],
      ];
      if (r.reflexion != null) {
        lines.push([null, `${tr('vue.genre.reflexion')} (${tr('vue.horsTotal')})`, tokensText(r.reflexion, ctx)]);
      }
      lines.push([null, tr('vue.sousAgents'), tokensText(r.sousAgents, ctx)]);
      tooltip.show(ctx.modelName(r.modele), lines, ev.clientX - box.left, ev.clientY - box.top);
    });
    row.addEventListener('pointerleave', () => tooltip.hide());
    return row;
  }));
}

/**
 * Formats missing cache-write and reasoning facts for Antigravity, collapsing both into one row while both are null.
 * @param {number | null} write cache-write tokens
 * @param {number | null} reasoning reasoning tokens
 * @param {object} ctx page context
 * @returns {Array<[string, string]>} label/value pairs
 */
function missingFacts(write, reasoning, ctx) {
  if (write === null && reasoning === null) return [[tr('vue.q.absents'), tr('valeur.nonFournie')]];
  return [[tr('vue.genre.ecriture'), tokensText(write, ctx)], [tr('vue.genre.reflexion'), tokensText(reasoning, ctx)]];
}

function antigravityFacts(ctx) {
  const q = computeQuality(ctx), p = viewPhrases(ctx);
  const count = v => ifKnown(v, ctx.int, '—');
  const names = models => (models.length ? ` (${models.map(m => ctx.modelName(m)).join(', ')})` : '');
  const types = Object.fromEntries(computeTypes(ctx, '').map(t => [t.code, t.tokens]));
  const compactionTokens = q.compactions ? p.compactionTokens(tokensText(q.compactionTokens, ctx)) : '';
  return [
    [tr('vue.q.compactages') + compactionTokens, count(q.compactions)],
    [tr('vue.q.suppose') + names(q.estimatedModels), ifKnown(q.estimatedCost, ctx.usd, '—'), q.estimatedCost > 0],
    [tr('vue.q.sansTarif') + names(q.unpricedModels), count(q.unpriced), q.unpriced > 0],
    [tr('vue.q.incomplets'), count(q.incomplete), q.incomplete > 0],
    [tr('vue.q.sansDossier'), count(q.withoutFolder)],
    ...missingFacts(types.ecritureCache ?? null, types.reflexion ?? null, ctx),
  ];
}

function claudeFacts(ctx) {
  const q = computeClaudeQuality(ctx);
  const count = v => ifKnown(v, ctx.int, '—');
  const names = q.unpricedModels.length ? ` (${q.unpricedModels.map(m => ctx.modelName(m)).join(', ')})` : '';
  return [
    [tr('vue.q.sansTarif') + names, count(q.unpriced), q.unpriced > 0],
    [tr('vue.q.sansJournaux'), count(q.missingLogDays), q.missingLogDays > 0],
    [tr('vue.q.compactagesCache'), count(q.compactions)],
    [tr('vue.q.semainesPlafond'), ifKnown(
      q.weeks, n => `${ctx.int(q.weeksWithCap)} ${tr('tip.sur')} ${ctx.int(n)}`, '—',
    )],
    [tr('vue.q.horsPC'), ifKnown(
      q.offPCPoints, n => (n ? `≈ ${ctx.dec(+n.toFixed(1))} ${tr('tip.pts')}` : '0'), '—',
    )],
  ];
}

function drawQuality(node, ctx) {
  const facts = isAntigravity(ctx) ? antigravityFacts(ctx) : claudeFacts(ctx);
  node.replaceChildren(...facts.map(([title, v, alert]) => el(
    'div', alert ? 'cc-vue-alerte' : '', el('dt', '', title), el('dd', '', v),
  )));
}

/** Draw handlers keyed by `data-draw` slot; slots exclusive to Claude Code (caps, cache, cycle) live in `app.js`. */
export const VIEW_DRAWS = {
  vueResume: drawSummary,
  vueAge: drawAge,
  vueCles: drawKeyFigures,
  vueModeles: drawModels,
  vueTout: drawShowAll,
  vueRappel: drawReminder,
  vueForfait: drawPlan,
  vueQuotaGemini: drawGeminiQuota,
  vueQuotaTiersVolet: (node, ctx) => { node.hidden = thirdPartyQuota(ctx) === null; },
  vueQuotaTiersResume: summarizeThirdPartyQuota,
  vueQuotaTiers: drawThirdPartyQuota,
  vuePartOpus: drawOpusShare,
  vueTitreTendances: drawTrendsTitle,
  vueSousTitreTendances: drawTrendsSubtitle,
  vueLegende: drawTrendsLegend,
  vueTendances: drawTrends,
  vueHeures: drawHours,
  vueSemaine: drawTypicalWeek,
  vueMomentsHeures: drawHoursPeriods,
  vueEchelleHeures: drawHoursScale,
  vueResumeHeures: drawHoursSummary,
  vueGrainHeures: drawHoursGrain,
  vueTypes: drawTypes,
  vueContexte: drawContext,
  vueObjectif: drawContextGoal,
  vueDossiers: drawFolders,
  vueSessions: drawSessions,
  vueQualite: drawQuality,
};
