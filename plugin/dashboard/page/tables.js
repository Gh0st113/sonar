// Cap tables and sessions table controls: filters, displayed count, CSV buttons.
import { labels } from './labels.js';
import { multiYear, tr } from './glossary.js';
import { weeksInPeriod } from './data.js';
import { countersOf, formatSessionsCount, numberOrNull, offPcText, partName } from './charts-calc.js';
import { weekResetLines } from './charts-trends.js';
import { el, outputText } from './view-utils.js';

function fillRow(row, cells) {
  for (const [val, cls] of cells) {
    const td = document.createElement('td');
    td.textContent = val;
    if (cls) td.className = cls;
    row.append(td);
  }
}

export function syncCsvButton(target, active) {
  const doc = globalThis.document;
  if (!doc?.querySelectorAll) return;
  for (const btn of doc.querySelectorAll(`[data-csv="${target}"]`)) {
    btn.disabled = !active;
  }
}

/** Week keys whose detail row is expanded, preserved across table redraws (unit, sort, width, language). */
const openWeeks = new Set();
const NO_VALUE = '—';
const DEFAULT_CAP_SORT = { field: 'semaine', dir: -1 };

/**
 * Extracts a numeric completion percentage for status sorting (`null` for "not measurable" or "no reading").
 * @param {object} r weekly cap row or counter part
 * @returns {number | null} percentage in 0..100, or `null`
 */
function statusPct(r) {
  if (labels.isReached(r)) return 100;
  return r.etat === 'depasse' ? null : numberOrNull(r.pct);
}
const capUsed = (r, ctx) => numberOrNull(ctx.inTokens() ? r.consommeSortie : r.consomme);
const capValue = (r, ctx) => numberOrNull(ctx.inTokens() ? r.sortie : r.plafond);
/**
 * Wraps a counter metric reader to return the highest known value across all counters of a reset-split week.
 * @param {(r: object, ctx: object) => number | null} read per-counter value extractor
 * @returns {(r: object, ctx: object) => number | null} week-level max extractor
 */
const highest = read => (r, ctx) => {
  const known = countersOf(r).map(c => read(c, ctx)).filter(v => v !== null);
  return known.length ? Math.max(...known) : null;
};
const CAP_SORT_VALUES = {
  semaine: r => r.semaine, etat: highest(statusPct), consomme: capUsed, plafond: highest(capValue),
  horsPC: highest(r => numberOrNull(r.horsEstime)),
};

/**
 * Sorts weekly cap rows, keeping unknown values at the bottom in both directions and breaking ties by newest week.
 * @param {object[]} rows weekly cap rows
 * @param {{ field: string, dir: number }} sort sort field and direction (`1` ascending, `-1` descending)
 * @param {object} ctx page context
 * @returns {object[]} sorted copy of `rows`
 */
export function sortCaps(rows, { field, dir }, ctx) {
  const read = CAP_SORT_VALUES[field] ?? CAP_SORT_VALUES.semaine;
  const newest = (a, b) => (a.semaine < b.semaine ? 1 : -1);
  return [...rows].sort((a, b) => {
    const va = read(a, ctx), vb = read(b, ctx);
    if (va === vb) return newest(a, b);
    if (va === null) return 1;
    if (vb === null) return -1;
    return (va < vb ? -1 : 1) * dir;
  });
}

const utcInstant = iso => new Date(`${iso}:00Z`);
const capRange = (r, write) => (labels.empty(r.fourchetteMin) ? '' : labels.range(
  write(Number(r.fourchetteMin)), labels.empty(r.fourchetteMax) ? null : write(Number(r.fourchetteMax)),
));

/**
 * Builds expanded detail entries `[name, value, scope]` omitted from the summary row, dropping empty fields and
 * separating week-level from per-counter info on reset-split weeks.
 * @param {object} r weekly row or counter part
 * @param {object} ctx page context
 * @param {boolean} multi whether displayed data spans multiple years
 * @returns {Array<[string, string, string?]>} filtered detail entries
 */
function capDetails(r, ctx, multi) {
  const inTokens = ctx.inTokens(), output = numberOrNull(r.sortie), cap = numberOrNull(r.plafond);
  const bound = numberOrNull(inTokens ? r.borneBasseSortie : r.borneBasse);
  const outputUsed = numberOrNull(r.consommeSortie), credits = numberOrNull(r.coutCredits);
  const ifSeen = (v, format) => (v === null ? '' : format(v));
  // Credits in both units: the spend just above switches between dollars and tokens
  const outputCredits = ifSeen(numberOrNull(r.sortieCredits), v => ` (${outputText(v, ctx)})`);
  const details = weekResetLines(r.semaine, ctx, multi).map(([, name, value]) => [name, value, 'week']);
  if (!labels.empty(r.coupeeDepuis)) { // export predating parts
    details.push([tr('detail.segment'), ctx.parisDateTime(utcInstant(r.coupeeDepuis), multi), 'counter']);
  }
  const range = capRange(r, ctx.usd);
  details.push(
    // The badge abbreviates: here we show why "not measurable" and the read %. A reset without time is already above.
    [tr('tip.100'), r.etat === 'reset' ? '' : labels.statusOnly(r), 'counter'],
    [tr('detail.fourchette'), range && labels.isUncertain(r) ? `${range} (${tr('detail.incertaine')})`
      : range, 'counter'],
    [tr('tip.plafond'), cap === null && bound ? `${tr('tip.au.moins')} ${ctx.fmt(bound)}` : '',
      'counter'],
    inTokens ? [tr('detail.plafondUsd'), ifSeen(cap, ctx.usd), 'counter']
      : [tr('detail.plafondSortie'), ifSeen(output, ctx.compact), 'counter'],
    inTokens ? [tr('tip.consomme.usd'), ifSeen(numberOrNull(r.consomme), ctx.usd)]
      : [tr('tip.consomme.sortie'), ifSeen(outputUsed, ctx.compact)],
    [tr('tip.credits'), credits > 0 ? ctx.usd(credits) + outputCredits : '', 'week'],
    [tr('tip.horsPC'), offPcText(r, ctx), 'counter'],
    [tr('tip.forfait'), labels.empty(r.forfait) ? '' : r.forfait, 'week'],
    [tr('tip.promo'), labels.promo(r), 'counter'],
    [tr('detail.indicatif'), labels.empty(r.indicatifA) ? '' : `${r.indicatifDe} → ${r.indicatifA}`, 'counter'],
  );
  let wanted = r.parties?.length ? 'week' : null;
  if (r.debutPartie) wanted = 'counter';
  return details.filter(([, value, scope]) => value && (!wanted || !scope || scope === wanted));
}

/**
 * Builds an inline usage bar with optional cap tick on the shared scale across displayed rows.
 * @param {number | null} used amount consumed
 * @param {number | null} cap weekly cap value
 * @param {number} max maximum scale value across all rows
 * @returns {HTMLDivElement} track element containing the bar and optional tick
 */
function capBar(used, cap, max) {
  const share = v => `${Math.min(1, v / max) * 100}%`;
  const bar = el('i', 'cc-plafond-conso');
  bar.style.width = share(used ?? 0);
  const track = el('div', 'cc-plafond-piste', bar);
  if (cap !== null) {
    const tick = el('i', 'cc-plafond-trait');
    tick.style.left = share(cap);
    track.append(tick);
  }
  return track;
}

const cell = (cls, ...children) => el('td', cls, ...children);
const small = text => el('small', 'cc-plafond-note', text);

/**
 * Builds the status, gauge, used, cap, and off-PC table cells for one counter (a whole week or one reset part).
 * @param {object} r weekly row or counter part
 * @param {object} ctx page context
 * @param {number} max maximum scale value for the inline gauge
 * @param {Node[]} [notes] optional sub-labels appended under the status badge
 * @returns {HTMLTableCellElement[]} table cells
 */
function counterCells(r, ctx, max, notes = []) {
  const badge = labels.weeklyBadge(r), used = capUsed(r, ctx), cap = capValue(r, ctx);
  // Known in dollars only: in tokens, apply the same ratio as the cap, which comes from the same reading
  const convert = v => (ctx.inTokens() ? Math.round(v * cap / Number(r.plafond)) : v);
  const formatted = cap && Number(r.plafond) ? capRange(r, v => ctx.fmt(convert(v))) : '';
  // Two bounds identical to the cap add nothing
  const range = formatted === labels.range(ctx.fmt(cap), ctx.fmt(cap)) ? '' : formatted;
  const off = numberOrNull(r.horsEstime);
  return [
    cell('', el('span', `cc-pastille cc-${badge.tone}`, badge.text), ...notes),
    cell('cc-plafond-large', capBar(used, cap, max)),
    cell('cc-num', used === null ? NO_VALUE : ctx.fmt(used)),
    cell('cc-num', el('b', '', cap === null ? NO_VALUE : ctx.fmt(cap)),
      ...(range ? [small(range)] : [])),
    cell('cc-num cc-hide-narrow', off === null ? NO_VALUE : `≈ ${ctx.dec(off)} ${tr('tip.pts')}`),
  ];
}

/**
 * Builds header-row cells for a reset-split week (total spend and Fable credits, without gauge or cap since those
 * exist only per counter).
 * @param {object} r reset-split weekly row
 * @param {object} ctx page context
 * @returns {HTMLTableCellElement[]} table cells
 */
function totalCells(r, ctx) {
  const used = capUsed(r, ctx), credits = numberOrNull(ctx.inTokens() ? r.sortieCredits : r.coutCredits);
  return [
    cell('', small(labels.counters(r.parties.length))), cell('cc-plafond-large'),
    cell('cc-num', used === null ? NO_VALUE : ctx.fmt(used), small(tr('plafond.auTotal')),
      ...(credits > 0 ? [small(`${tr('tip.credits')} ${ctx.fmt(credits)}`)] : [])),
    cell(''), cell('cc-hide-narrow'),
  ];
}

const detailsList = details => el('dl', 'cc-plafond-detail', ...details
  .map(([name, value]) => el('div', '', el('dt', '', name), el('dd', '', value))));

function capRows(r, ctx, { max, multi, highlight }) {
  const parts = r.parties ?? [];
  const button = el('button', 'cc-plafond-ouvrir', ctx.shortDay(r.semaine, multi));
  const id = `detail-plafond-${r.semaine}`;
  button.setAttribute('type', 'button');
  button.setAttribute('aria-controls', id);
  const reset = labels.empty(r.coupeePremier) ? []
    : [small(labels.resetOn(ctx.shortDay(ctx.parisDay(utcInstant(r.coupeePremier)), multi)))];
  const row = el('tr', `cc-plafond-ligne${parts.length ? ' cc-plafond-total cc-plafond-groupe' : ''}`,
    cell('', button, ...(labels.weeklyBadge(r).inProgress ? [small(tr('en.cours'))] : [])),
    ...(parts.length ? totalCells(r, ctx) : counterCells(r, ctx, max, reset)));
  row.dataset.key = r.semaine;
  const names = parts.map((_, i) => partName(parts, i, ctx, multi));
  const partRows = parts.map((p, i) => el(
    'tr', `cc-plafond-ligne cc-plafond-partie${i < parts.length - 1 ? ' cc-plafond-groupe' : ''}`,
    cell('', small(names[i])), ...counterCells(p, ctx, max),
  ));

  const content = el('td', '', detailsList(capDetails(r, ctx, multi)),
    ...parts.flatMap((p, i) => [small(names[i]), detailsList(capDetails(p, ctx, multi))]));
  content.colSpan = 6;
  const detail = el('tr', 'cc-plafond-suite', content);
  detail.id = id;

  const show = open => {
    detail.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };
  show(openWeeks.has(r.semaine));
  // Button clicks (mouse, Enter, Space) bubble here: one listener per row
  const onClick = ev => {
    // Text selected by mouse to copy: not a click. `detail` is 0 on keyboard, where a selection
    // made elsewhere on the page must not block toggling.
    if (ev.detail && String(globalThis.getSelection?.() ?? '')) return;
    if (!openWeeks.delete(r.semaine)) openWeeks.add(r.semaine);
    show(openWeeks.has(r.semaine));
  };
  for (const trEl of [row, ...partRows]) {
    trEl.addEventListener('click', onClick);
    for (const type of ['pointerenter', 'focusin']) trEl.addEventListener(type, () => highlight(r.semaine, true));
    for (const type of ['pointerleave', 'focusout']) trEl.addEventListener(type, () => highlight(r.semaine, false));
  }
  return [row, ...partRows, detail];
}

export function drawCapTable(tbody, ctx) {
  const capsTable = ctx.table('plafondsHebdo');
  tbody.replaceChildren();
  if (capsTable.status !== 'ok') {
    syncCsvButton('plafond', false);
    return;
  }
  const rows = weeksInPeriod(capsTable.data, ctx.period, 'semaine', ctx.lastDay());
  syncCsvButton('plafond', rows.length > 0);
  const max = Math.max(...rows.flatMap(countersOf)
    .flatMap(r => [capUsed(r, ctx) ?? 0, capValue(r, ctx) ?? 0])) || 1;
  const multi = multiYear(rows.map(r => r.semaine));
  // Matching week on the chart above; queried on hover since the chart may have redrawn in the meantime
  const highlight = (week, active) => {
    for (const zone of tbody.closest?.('.cc-card')?.querySelectorAll('[data-semaine]') ?? []) {
      zone.classList.toggle('cc-semaine-survolee', active && zone.dataset.semaine === week);
    }
  };
  for (const r of sortCaps(rows, ctx.capSort ?? DEFAULT_CAP_SORT, ctx)) {
    tbody.append(...capRows(r, ctx, { max, multi, highlight }));
  }
}

/**
 * Builds the status cell of a Fable window or reset-split counter, keeping `.cc-pastille` badges uniform across
 * single and split windows while preserving abbreviated state details, pre-parts cut notes and promotions.
 * @param {object} r Fable window row or counter part
 * @param {object} ctx page context
 * @param {boolean} multi whether displayed windows span multiple years
 * @returns {HTMLTableCellElement} status table cell
 */
function fableStatusCell(r, ctx, multi) {
  const badge = labels.weeklyBadge(r);
  const detail = labels.fableDetail(r);
  const cut = labels.cutNote(r, iso => ctx.parisDateTime(utcInstant(iso), multi));
  const promo = r.etat === undefined ? '' : labels.promo(r);
  return cell('',
    ...(badge.text ? [el('span', `cc-pastille cc-${badge.tone}`, badge.text)] : []),
    ...(detail ? [small(detail)] : []),
    ...(cut ? [small(cut)] : []),
    ...(promo ? [small(promo)] : []),
  );
}

/**
 * Builds rows for a Fable window split by a reset: total header row followed by one row per counter.
 * @param {object} r Fable window row with `parties`
 * @param {object} ctx page context
 * @param {boolean} multi whether displayed data spans multiple years
 * @param {(row: object) => Array<[string, string]>} amountsOf cell builder for numeric columns
 * @returns {HTMLTableRowElement[]} header and part rows
 */
function cutWindowRows(r, ctx, multi, amountsOf) {
  const { parties: parts } = r, used = numberOrNull(r.consomme);
  const head = el('tr', 'cc-plafond-groupe',
    cell('', ctx.shortDay(r.semaine, multi)), cell('', small(labels.counters(parts.length))),
    cell('cc-num', used === null ? NO_VALUE : ctx.usd(used), small(tr('plafond.auTotal'))), cell('cc-num'),
    cell('cc-num cc-hide-narrow'));
  head.dataset.key = r.debutFenetre || r.semaine;
  return [head, ...parts.map((p, i) => {
    const row = el('tr', `cc-plafond-partie${i < parts.length - 1 ? ' cc-plafond-groupe' : ''}`,
      cell('', small(partName(parts, i, ctx, multi))), fableStatusCell(p, ctx, multi));
    fillRow(row, amountsOf(p));
    return row;
  })];
}

export function drawFableCapTable(tbody, ctx) {
  const fableTable = ctx.table('plafondsFable');
  tbody.replaceChildren();
  if (fableTable.status !== 'ok' || !fableTable.data.length) {
    syncCsvButton('plafondFable', false);
    return;
  }
  const windows = weeksInPeriod(fableTable.data, ctx.period, 'semaine', ctx.lastDay());
  syncCsvButton('plafondFable', windows.length > 0);
  const multi = multiYear(windows.map(r => r.semaine));
  const amounts = r => {
    const used = numberOrNull(r.consomme), cap = numberOrNull(r.plafond), out = numberOrNull(r.sortie);
    return [
      [used === null ? NO_VALUE : ctx.usd(used), 'cc-num'],
      [cap === null ? '' : ctx.usd(cap), 'cc-num'],
      [out === null ? '' : ctx.compact(out), 'cc-num cc-hide-narrow'],
    ];
  };
  for (const r of windows) {
    if (r.parties?.length) {
      tbody.append(...cutWindowRows(r, ctx, multi, amounts));
      continue;
    }
    const row = el('tr', '', cell('', ctx.shortDay(r.semaine, multi)), fableStatusCell(r, ctx, multi));
    row.dataset.key = r.debutFenetre || r.semaine;
    fillRow(row, amounts(r));
    tbody.append(row);
  }
}

function fillFilterSelect(sel, allLabel, values, currentValue, {
  format = v => v,
  optionKey = v => v,
} = {}) {
  const optAll = document.createElement('option');
  optAll.value = '';
  optAll.textContent = allLabel;
  const options = values.map(v => {
    const opt = document.createElement('option');
    opt.value = optionKey(v);
    opt.textContent = format(v);
    return opt;
  });
  sel.replaceChildren(optAll, ...options);
  sel.value = currentValue ? optionKey(currentValue) : '';
  if (currentValue) sel.dataset.actif = 'true';
  else delete sel.dataset.actif;
}

/**
 * Synchronizes session search inputs with the current filter; also called when the table is unreadable so "Hide
 * folders" clears any folder name left in the box.
 * @param {{ text?: string } | null | undefined} filter current sessions filter
 */
export function syncSearch(filter) {
  for (const input of globalThis.document?.querySelectorAll?.('[data-sessions-recherche]') ?? []) {
    const text = filter?.text ?? '';
    if (input.value !== text) input.value = text;
  }
}

/**
 * Synchronizes the sessions toolbar controls (project/model dropdowns, search box, count, and reset button).
 * @param {object} res filtered sessions result
 * @param {object} filter active sessions filter
 * @param {object} ctx page context
 * @param {(project: string) => string} folderName display formatter for folder names
 * @param {(model: string) => string} [modelName] display formatter for model labels (filter value stays the code)
 */
export function syncSessionsTools(res, filter, ctx, folderName, modelName = m => m) {
  const doc = globalThis.document;
  if (!doc?.querySelectorAll) return;
  const folderKey = d => (ctx.folderKey ? ctx.folderKey(d) : String(d ?? ''));
  for (const sel of doc.querySelectorAll('[data-sessions-projet]')) {
    fillFilterSelect(sel, tr('sessions.projet.tous'), res.projects, filter.project, {
      format: folderName,
      optionKey: folderKey,
    });
  }
  for (const sel of doc.querySelectorAll('[data-sessions-modele]')) {
    fillFilterSelect(sel, tr('sessions.modele.tous'), res.models, filter.model, {
      format: modelName,
    });
  }
  syncSearch(filter);
  const count = formatSessionsCount(res, ctx);
  for (const node of doc.querySelectorAll('[data-sessions-compte]')) {
    node.textContent = count;
  }
  for (const btn of doc.querySelectorAll('[data-sessions-reset]')) {
    btn.hidden = !res.filterActive;
  }
}
