// Sonar panel for Antigravity, served as plain source: mcp-server.mjs inlines this file and styles.css into one page.
// No import and no build: the page runs under a `default-src 'none'` CSP, so everything must be inline.

const GREY = '#888';

const STRINGS = {
  en: {
    refresh: 'Refresh',
    refreshing: 'Refreshing…',
    dashboard: 'Dashboard',
    openingDashboard: 'Opening…',
    settings: 'Settings',
    limits: 'Usage limits & cache',
    otherLimits: 'Other model pool',
    session: 'Workspace & session',
    tokens: 'Tokens',
    cost: 'Cost',
    estimated: 'estimated',
    history: 'Quota history',
    empty: 'No reading yet: it arrives with your first response or quota check.',
    loading: 'Sounding Antigravity readings…',
    restart: 'Sonar was updated: restart Antigravity.',
    legendPace: 'elapsed',
    legendSpare: 'room to spare',
    legendFast: 'ahead / warn',
    legendAlert: 'limit ahead',
    legendCache: 'warm cache',
    updated: (s) => `Updated ${s}`,
    zeroTokens: '0 model tokens used',
    tokNew: 'new',
    tokOut: 'out',
    lang: 'Language',
    clock: 'Clock',
    ttl: 'Cache lifetime',
    cliBanner: 'Show banner in the CLI status line',
    quotaLog: 'Log quota changes (JSONL)',
    quotaLogPath: 'Log path (empty = ~/.gemini/sonar/quota-log.jsonl)',
    protectedBranches: 'Protected branches',
    paceWarn: 'Pace warn (pts)',
    paceAlert: 'Pace alert (pts)',
    quotaWarn: 'Limit warn (%)',
    quotaAlert: 'Limit alert (%)',
    segments: 'Visible segments',
    segNames: { quotas: 'Limits', cache: 'Cache', repo: 'Branch', cost: 'Cost' },
    cards: 'Visible cards',
    otherPools: 'Other quota pools',
    turns: (n) => `${n} turn${n > 1 ? 's' : ''}`,
    cached: (p) => `${p}% cached`,
  },
  fr: {
    refresh: 'Actualiser',
    refreshing: 'Actualisation…',
    dashboard: 'Tableau de bord',
    openingDashboard: 'Ouverture…',
    settings: 'Réglages',
    limits: 'Limites et cache',
    otherLimits: 'Autre groupe de modèles',
    session: 'Dépôt et session',
    tokens: 'Jetons',
    cost: 'Coût',
    estimated: 'estimé',
    history: 'Historique des quotas',
    empty: 'Pas encore de mesure : elle arrive avec la prochaine réponse ou vérification.',
    loading: 'Sondage des mesures Antigravity…',
    restart: 'Sonar a été mis à jour : redémarrez Antigravity.',
    legendPace: 'écoulé',
    legendSpare: 'de la marge',
    legendFast: 'un peu vite',
    legendAlert: 'limite en vue',
    legendCache: 'cache chaud',
    updated: (s) => `Mis à jour ${s}`,
    zeroTokens: '0 jeton consommé',
    tokNew: 'neufs',
    tokOut: 'sortie',
    lang: 'Langue',
    clock: 'Horloge',
    ttl: 'Durée du cache',
    cliBanner: "Afficher le bandeau dans la ligne d'état du CLI",
    quotaLog: 'Journaliser les quotas (JSONL)',
    quotaLogPath: 'Fichier journal (vide = ~/.gemini/sonar/quota-log.jsonl)',
    protectedBranches: 'Branches protégées',
    paceWarn: 'Avance attention (pts)',
    paceAlert: 'Avance alerte (pts)',
    quotaWarn: 'Limite attention (%)',
    quotaAlert: 'Limite alerte (%)',
    segments: 'Segments affichés',
    segNames: { quotas: 'Quotas', cache: 'Cache', repo: 'Branche', cost: 'Coût' },
    cards: 'Cartes affichées',
    otherPools: 'Autres groupes de quotas',
    turns: (n) => `${n} tour${n > 1 ? 's' : ''}`,
    cached: (p) => `${p} % en cache`,
  },
};

// Minimal MCP Apps (SEP-1865) client over postMessage: the handshake, tool calls and the notifications this panel uses.
// Hand-written in place of @modelcontextprotocol/ext-apps, whose bundle was 95% of the page and needed a build step.
const PROTOCOL_VERSION = '2026-01-26';
const REQUEST_TIMEOUT_MS = 60_000;
const DASHBOARD_TIMEOUT_MS = 130_000;
const pending = new Map();
let nextId = 1;

const post = (msg) => window.parent.postMessage({ jsonrpc: '2.0', ...msg }, '*');
const notify = (method, params) => post({ method, params });

function request(method, params, timeoutMs = REQUEST_TIMEOUT_MS) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} timed out`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    post({ id, method, params });
  });
}

const callServerTool = (params, timeoutMs) => request('tools/call', params, timeoutMs);

const root = document.getElementById('root');
// Its own area: the page around is drawn again at each update, never a field being typed in.
const settings = document.getElementById('settings');

let state = null;
// Shown in place of the loading text while the server from before an update is still running.
let restart;
// undefined: "Auto", the server follows the conversation open in Antigravity.
let selectedConversationId = undefined;
let askedConversationId = undefined;
let askedChange;
let showSettings = false;
let settingsLang;
let busy = false;
let openingDashboard = false;
// Refresh was clicked during another refresh.
let refreshAgain = false;
// Each setting saved, conversation chosen or /sonar answer has a number. An answer asked before the last one shown is dropped.
let changes = 0;
let shownChange = 0;
let saving = 0;
let notice;
const openSecondary = new Set();

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtNum(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

function fmtTime(ms, clock) {
  if (!ms) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  if (clock === '12h') {
    const h = d.getHours();
    return `${h % 12 || 12}:${pad(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
  }
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function sessionLabel(name, s) {
  const at = new Date(s.updatedAt ?? NaN);
  const day = at.toDateString() === new Date(state.now).toDateString() ? '' : `${at.toLocaleDateString(state.lang, { day: 'numeric', month: 'short' })} `;
  return [name, s.repoName || s.conversationId?.slice(0, 8), s.modelName, s.updatedAt && `${day}${fmtTime(s.updatedAt, state.clock)}`]
    .filter(Boolean).join(' · ');
}

function renderPicker() {
  const sessions = Array.isArray(state.sessions) ? state.sessions : [];
  if (sessions.length === 0) return '';
  const option = (id, label) => `<option value="${esc(id)}"${id === (selectedConversationId ?? '') ? ' selected' : ''}>${esc(label)}</option>`;
  const group = (label, list) => (list.length > 0
    ? `<optgroup label="${label}">${list.map((s) => option(s.conversationId, sessionLabel('', s))).join('')}</optgroup>` : '');
  // The chosen conversation stays in the list even when newer ones push it out.
  const known = !selectedConversationId || sessions.some((s) => s.conversationId === selectedConversationId);
  return `<select class="session-select" id="session-picker" aria-label="Session">
    ${option('', selectedConversationId || busy ? 'Auto' : sessionLabel('Auto', state.session ?? {}))}
    ${known ? '' : option(selectedConversationId, sessionLabel('', { ...state.session, conversationId: selectedConversationId }))}
    ${group('Desktop', sessions.filter((s) => !s.terminal))}
    ${group('Terminal', sessions.filter((s) => s.terminal))}
  </select>`;
}

// `bars`: [width in %, colour] of each bar over the track, worked out by the server (core/gauge.mjs).
function buildGaugeSvg(el) {
  if (!el.bars) return '';
  const rect = (w, fill, extra = '') => `<rect y="1" width="${esc(w)}%" height="6" rx="3" fill="${esc(fill)}"${extra}/>`;
  const inner = rect(100, GREY, ' fill-opacity="0.25"') + el.bars.map(([w, fill]) => rect(w, fill)).join('');
  return `<svg class="gauge-bar" xmlns="http://www.w3.org/2000/svg" height="8" role="img" aria-label="${esc(`${el.label} ${el.value}`)}">${el.kept ? `<g opacity="0.5">${inner}</g>` : inner}</svg>`;
}

function renderGauge(el) {
  const valColor = el.color || (el.level === 'alert' ? state.palette.alert : el.level === 'warn' ? state.palette.ahead : '');
  const style = valColor ? ` style="color:${esc(valColor)}"` : '';
  const cls = el.kept ? 'gauge-val stale' : 'gauge-val';
  return `<div class="gauge">
    <div class="gauge-row">
      ${el.label ? `<span class="gauge-label">${esc(el.label)}</span>` : ''}
      <span class="${cls}"${style}>${esc(el.value)}</span>
      ${el.detail ? `<span class="gauge-detail">(${esc(el.detail)})</span>` : ''}
    </div>
    ${buildGaugeSvg(el)}
  </div>`;
}

function renderSparkline(entries) {
  if (!Array.isArray(entries) || entries.length < 2) return '';
  const W = 320;
  const H = 50;
  const pad = 4;
  const pts = (key) => entries
    .map((e, i) => {
      const v = e?.[key]?.pct;
      if (typeof v !== 'number') return null;
      const x = pad + (i / (entries.length - 1)) * (W - pad * 2);
      const y = H - pad - (Math.min(100, Math.max(0, v)) / 100) * (H - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .filter(Boolean);
  const p5 = pts('five_hour');
  const p7 = pts('seven_day');
  return `<svg class="spark-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <line x1="${pad}" y1="${H - pad}" x2="${W - pad}" y2="${H - pad}" stroke="${GREY}" stroke-opacity="0.25" stroke-width="1"/>
    <line x1="${pad}" y1="${pad + (H - pad * 2) * 0.3}" x2="${W - pad}" y2="${pad + (H - pad * 2) * 0.3}" stroke="${esc(state.palette.ahead)}" stroke-opacity="0.25" stroke-dasharray="3,3" stroke-width="1"/>
    ${p7.length > 1 ? `<polyline fill="none" stroke="${esc(state.palette.spare)}" stroke-width="1.8" points="${p7.join(' ')}"/>` : ''}
    ${p5.length > 1 ? `<polyline fill="none" stroke="${esc(state.palette.time)}" stroke-width="1.8" points="${p5.join(' ')}"/>` : ''}
  </svg>`;
}

function renderLogoSvg() {
  return `<svg width="18" height="18" viewBox="0 0 32 32" fill="none" aria-hidden="true">
    <circle cx="16" cy="16" r="12" stroke="${esc(state.palette.time)}" stroke-opacity="0.45" stroke-width="2"/>
    <circle cx="16" cy="16" r="7.5" stroke="${esc(state.palette.spare)}" stroke-width="2" stroke-dasharray="32 15"/>
    <circle cx="16" cy="16" r="3" fill="${esc(state.palette.cache)}"/>
  </svg>`;
}

function renderSettings(s, t) {
  const c = s.config ?? {};
  const activeSegs = new Set(String(c.segments ?? 'quotas,cache,repo,cost').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
  const segList = ['quotas', 'cache', 'repo', 'cost'];
  return `<div class="card">
    <div class="card-head"><span class="card-title">${esc(t.settings)}</span></div>
    <div class="settings-grid">
      <div class="field">
        <label for="s-lang">${esc(t.lang)}</label>
        <select id="s-lang" data-cfg="language">
          <option value="auto"${c.language === 'auto' ? ' selected' : ''}>auto</option>
          <option value="en"${c.language === 'en' ? ' selected' : ''}>English</option>
          <option value="fr"${c.language === 'fr' ? ' selected' : ''}>Français</option>
        </select>
      </div>
      <div class="field">
        <label for="s-clock">${esc(t.clock)}</label>
        <select id="s-clock" data-cfg="clock">
          <option value="auto"${c.clock === 'auto' ? ' selected' : ''}>auto</option>
          <option value="24h"${c.clock === '24h' ? ' selected' : ''}>24h</option>
          <option value="12h"${c.clock === '12h' ? ' selected' : ''}>12h</option>
        </select>
      </div>
      <div class="field">
        <label for="s-ttl">${esc(t.ttl)}</label>
        <select id="s-ttl" data-cfg="ttlForced">
          <option value="auto"${c.ttlForced === 'auto' ? ' selected' : ''}>auto</option>
          <option value="5m"${c.ttlForced === '5m' ? ' selected' : ''}>5m</option>
          <option value="1h"${c.ttlForced === '1h' ? ' selected' : ''}>1h</option>
        </select>
      </div>
      <div class="field">
        <label for="s-branches">${esc(t.protectedBranches)}</label>
        <input id="s-branches" type="text" data-cfg="protectedBranches" value="${esc(c.protectedBranches ?? 'main,master')}">
      </div>
      <div class="field">
        <label for="s-pw">${esc(t.paceWarn)}</label>
        <input id="s-pw" type="number" min="0" max="100" data-cfg-num="paceWarn" value="${esc(c.paceWarn ?? 5)}">
      </div>
      <div class="field">
        <label for="s-pa">${esc(t.paceAlert)}</label>
        <input id="s-pa" type="number" min="0" max="100" data-cfg-num="paceAlert" value="${esc(c.paceAlert ?? 15)}">
      </div>
      <div class="field">
        <label for="s-qw">${esc(t.quotaWarn)}</label>
        <input id="s-qw" type="number" min="0" max="100" data-cfg-num="quotaWarn" value="${esc(c.quotaWarn ?? 70)}">
      </div>
      <div class="field">
        <label for="s-qa">${esc(t.quotaAlert)}</label>
        <input id="s-qa" type="number" min="0" max="100" data-cfg-num="quotaAlert" value="${esc(c.quotaAlert ?? 90)}">
      </div>
    </div>
    <div class="field">
      <label>${esc(t.segments)}</label>
      <div class="segments-row">
        ${segList.map((seg) => `<label class="check-row"><input type="checkbox" data-seg="${seg}"${activeSegs.has(seg) ? ' checked' : ''}> ${esc(t.segNames[seg])}</label>`).join('')}
      </div>
    </div>
    <div class="field">
      <label>${esc(t.cards)}</label>
      <div class="segments-row">
        <label class="check-row"><input type="checkbox" data-cfg-bool="otherPools"${c.otherPools !== false ? ' checked' : ''}> ${esc(t.otherPools)}</label>
        <label class="check-row"><input type="checkbox" data-cfg-bool="quotaHistory"${c.quotaHistory !== false ? ' checked' : ''}> ${esc(t.history)}</label>
      </div>
    </div>
    <label class="check-row">
      <input type="checkbox" data-cfg-bool="banner"${c.banner ? ' checked' : ''}>
      ${esc(t.cliBanner)}
    </label>
    <label class="check-row">
      <input type="checkbox" data-cfg-bool="quotaLog"${c.quotaLog ? ' checked' : ''}>
      ${esc(t.quotaLog)}
    </label>
    <div class="field">
      <label for="s-logpath">${esc(t.quotaLogPath)}</label>
      <input id="s-logpath" type="text" data-cfg="quotaLogPath" value="${esc(c.quotaLogPath ?? '')}" placeholder="~/.gemini/sonar/quota-log.jsonl">
    </div>
  </div>`;
}

// `known`: the value the page last wrote in a field or sent from it. Another one is being typed.
function drawSettings(t) {
  const used = showSettings && settings.contains(document.activeElement) ? document.activeElement : undefined;
  const typing = used && used.value !== used.known;
  const lang = showSettings ? state.lang : undefined;
  // Opened, closed, or in another language: that one waits for what is being typed or saved.
  if (lang !== settingsLang && (!lang || !settingsLang || !(typing || saving))) {
    settingsLang = lang;
    settings.innerHTML = showSettings ? renderSettings(state, t) : '';
    if (used) document.getElementById(used.id)?.focus();
  }
  if (!showSettings || saving) return;
  const saved = document.createElement('div');
  saved.innerHTML = renderSettings(state, t);
  const values = saved.querySelectorAll('input, select');
  settings.querySelectorAll('input, select').forEach((el, i) => {
    if (el === used && typing) return;
    el.known = values[i].value;
    if (el.value !== el.known) el.value = el.known;
    el.checked = values[i].checked;
  });
}

let shown;

// quiet: the page is left alone when nothing changed or while its list is in use, because drawing it again closes that list.
function render(quiet = false) {
  if (!state) {
    root.innerHTML = `<div class="wrap"><div class="card"><div class="empty">${esc(restart ?? STRINGS.en.loading)}</div></div></div>`;
    return;
  }

  const t = STRINGS[state.lang] ?? STRINGS.en;
  drawSettings(t);
  const barGauges = (state.gauges ?? []).filter((g) => g.key !== 'repo' && g.key !== 'cost');
  const repoGauge = (state.gauges ?? []).find((g) => g.key === 'repo');
  const costGauge = (state.gauges ?? []).find((g) => g.key === 'cost');
  const totals = state.session?.totals;
  const cost = costGauge && state.session?.costEstimated && !state.session.costPartial ? costGauge.value : undefined;
  const approx = (v) => (cost && v.endsWith(cost) ? `${v.slice(0, -cost.length)}~${cost}` : v);

  const footerHtml = (state.footer ?? []).length > 0
    ? `<span class="footer-pill">${state.footer.map((el, i) => {
        const cls = el.level !== 'ok' ? ' class="warn"' : '';
        const pre = el.label ? `${esc(el.label)} ` : '';
        return `${i > 0 ? '<span class="sep">·</span>' : ''}<span${cls}>${pre}${esc(approx(el.value))}</span>`;
      }).join('')}</span>`
    : '';

  const tokensHtml = totals && totals.turns > 0
    ? (() => {
        const hitPct = totals.cacheHitPct;
        // Only the end of a very long transcript was read: these are minimums.
        const min = totals.partial ? '≥ ' : '';
        return `<div class="meta-row">
          <span class="meta-key">${esc(t.tokens)}</span>
          <span class="meta-val">${min}${esc(fmtNum(totals.inputTokens))} <span class="meta-sub">${esc(t.tokNew)}</span> · ${min}${esc(fmtNum(totals.cacheReadTokens))} <span class="meta-sub">(${esc(t.cached(hitPct))})</span> · ${min}${esc(fmtNum(totals.outputTokens))} <span class="meta-sub">${esc(t.tokOut)} · ${min}${esc(t.turns(totals.turns))}</span></span>
        </div>`;
      })()
    : '';

  // Hidden only beside the model's own pool: with an unknown model or an unmeasured pool, they may hold the only figures.
  const hidePools = state.config?.otherPools === false && state.activeGroup && state.session?.model;
  const otherPools = hidePools ? [] : state.secondaryGroups ?? [];
  const secondaryHtml = otherPools.map((g) => `<details class="card secondary" data-group="${esc(g.id)}"${openSecondary.has(g.id) ? ' open' : ''}>
    <summary>
      <span class="card-title">${esc(g.name || t.otherLimits)}</span>
      <span class="chev">▸</span>
    </summary>
    <div class="secondary-body gauges-grid">${g.gauges.map(renderGauge).join('')}</div>
  </details>`).join('');

  const sparkHtml = state.config?.quotaHistory !== false && state.quotaLog?.enabled && state.quotaLog.entries?.length >= 2
    ? `<div class="card">
        <div class="card-head">
          <span class="card-title">${esc(t.history)}</span>
          <span class="meta-sub">${esc(state.quotaLog.path ?? '')}</span>
        </div>
        ${renderSparkline(state.quotaLog.entries)}
      </div>`
    : '';

  const activeNotice = notice?.until > Date.now() ? notice.text : '';
  const sameUsageErr = Boolean(activeNotice && state.usage?.error && activeNotice.includes(state.usage.error));

  const html = `<div class="wrap">
    <div class="header">
      <div class="brand">
        ${renderLogoSvg()}
        <span class="brand-title">Sonar</span>
        ${footerHtml}
      </div>
      <div class="actions">
        ${renderPicker()}
        <button class="btn" id="btn-dashboard"${openingDashboard ? ' disabled' : ''}>${esc(openingDashboard ? t.openingDashboard : t.dashboard)}</button>
        <button class="btn" id="btn-refresh"${busy ? ' disabled' : ''}>${esc(busy ? t.refreshing : t.refresh)}</button>
        <button class="btn${showSettings ? ' active' : ''}" id="btn-settings">${esc(t.settings)}</button>
      </div>
    </div>

    ${activeNotice ? `<div class="notice${sameUsageErr ? ' err' : ''}">${esc(activeNotice)}</div>` : ''}
    ${state.usage?.error && barGauges.length === 0 && !sameUsageErr ? `<div class="notice err">${esc(state.usage.error)}</div>` : ''}

    <div class="card">
      <div class="card-head">
        <span class="card-title">${esc(state.activeGroup?.name || t.limits)}</span>
        ${state.session?.model ? `<span class="model-chip" title="${esc(state.session.model)}">${esc(state.session.model)}</span>` : ''}
      </div>
      ${barGauges.length > 0
        ? `<div class="gauges-grid">${barGauges.map(renderGauge).join('')}</div>`
        : `<div class="empty">${esc(t.empty)}</div>`}
      ${state.missLine ? `<div class="meta-sub">${esc(state.missLine)}</div>` : ''}
      <div class="legend">
        <span class="legend-item"><span class="dot" style="background:${esc(state.palette.time)}"></span>${esc(t.legendPace)}</span>
        <span class="legend-item"><span class="dot" style="background:${esc(state.palette.spare)}"></span>${esc(t.legendSpare)}</span>
        <span class="legend-item"><span class="dot" style="background:${esc(state.palette.ahead)}"></span>${esc(t.legendFast)}</span>
        <span class="legend-item"><span class="dot" style="background:${esc(state.palette.alert)}"></span>${esc(t.legendAlert)}</span>
        <span class="legend-item"><span class="dot" style="background:${esc(state.palette.cache)}"></span>${esc(t.legendCache)}</span>
      </div>
    </div>

    ${secondaryHtml}

    ${(repoGauge || costGauge || tokensHtml) ? `<div class="card">
      <div class="card-head"><span class="card-title">${esc(t.session)}</span></div>
      <div class="meta-rows">
        ${repoGauge ? `<div class="meta-row">
          <span class="meta-key">${esc(repoGauge.label)}</span>
          <span class="meta-val${repoGauge.level !== 'ok' ? ' warn' : ''}">⎇ ${esc(repoGauge.value)}${repoGauge.detail ? ` <span class="meta-sub">(${esc(repoGauge.detail)})</span>` : ''}</span>
        </div>` : ''}
        ${costGauge ? `<div class="meta-row">
          <span class="meta-key">${esc(t.cost)}</span>
          <span class="meta-val">${esc(approx(costGauge.value))}${state.session?.costEstimated ? ` <span class="meta-sub">(${esc(t.estimated)})</span>` : ''}</span>
        </div>` : ''}
        ${tokensHtml}
      </div>
    </div>` : ''}

    ${sparkHtml}

    <div class="foot-note">
      <span>${esc(state.stateLine ?? '')}</span>
      <span>${esc(t.updated(fmtTime(state.now, state.clock)))} · ${esc(t.zeroTokens)}</span>
    </div>
  </div>`;
  if (quiet && (html === shown || (document.activeElement?.id === 'session-picker' && document.hasFocus()))) return;
  shown = html;
  root.innerHTML = html;

  wireEvents();
}

// Readable for a minute, or until the user's next action.
function say(text) {
  notice = text ? { text, until: Date.now() + 60_000 } : undefined;
}

function accept(result, change) {
  // A result saved by an older version has French field names, `palette.temps` among them: it would draw empty rows.
  if (!result?.structuredContent?.palette?.time || change < shownChange) return;
  shownChange = change;
  state = result.structuredContent;
}

async function refresh(forceRefresh = false, { silent = false } = {}) {
  const change = changes;
  const waits = busy;
  busy = true;
  if (waits) refreshAgain ||= forceRefresh;
  if (!silent) render();
  if (waits) return;
  try {
    const result = await callServerTool({
      name: 'sonar_snapshot',
      arguments: {
        ...(selectedConversationId ? { conversationId: selectedConversationId } : {}),
        forceRefresh,
      },
    });
    accept(result, change);
    // The running server's own answer, and still nothing to show: it has the old format.
    const skipped = state ? undefined : result?.structuredContent;
    if (skipped) restart = (STRINGS[skipped.lang] ?? STRINGS.en).restart;
  } catch { /* keep last state */ } finally {
    busy = false;
    const again = refreshAgain;
    refreshAgain = false;
    if (again || change < shownChange) void refresh(again);
    render(silent);
  }
}

async function saveConfig(patch) {
  const change = ++changes;
  saving += 1;
  say();
  render();
  try {
    const res = await callServerTool({
      name: 'sonar_set_config',
      arguments: {
        ...patch,
        ...(selectedConversationId ? { conversationId: selectedConversationId } : {}),
      },
    });
    accept(res, change);
    // Refused value: say why; the saved one is put back in the field.
    if (res?.isError) say(res.content?.[0]?.text);
  } catch (err) {
    // Some hosts turn a refusal into a protocol error.
    say(err.message);
  } finally {
    saving -= 1;
    render();
  }
}

settings.addEventListener('change', ({ target: el }) => {
  el.known = el.value;
  const { cfg, cfgNum, cfgBool } = el.dataset;
  if (cfg) void saveConfig({ [cfg]: el.value });
  // Emptied field: back to the default value.
  else if (cfgNum) void saveConfig({ [cfgNum]: el.value === '' ? null : Number(el.value) });
  else if (cfgBool) void saveConfig({ [cfgBool]: el.checked });
  else {
    const checked = [...settings.querySelectorAll('[data-seg]:checked')].map((x) => x.dataset.seg);
    if (checked.length > 0) void saveConfig({ segments: checked.join(',') });
    // The last segment cannot be turned off: re-check the box at once rather than leave it visibly off
    // until the next poll re-renders it from the unchanged config.
    else el.checked = true;
  }
});

async function openDashboard() {
  if (openingDashboard) return;
  openingDashboard = true;
  say();
  render();
  try {
    const res = await callServerTool({ name: 'sonar_dashboard', arguments: {} }, DASHBOARD_TIMEOUT_MS);
    say(res?.structuredContent?.message ?? res?.content?.[0]?.text);
  } catch (err) {
    say(err.message);
  } finally {
    openingDashboard = false;
    render();
  }
}

function wireEvents() {
  document.getElementById('btn-dashboard')?.addEventListener('click', () => { void openDashboard(); });
  document.getElementById('btn-refresh')?.addEventListener('click', () => { say(); void refresh(true); });
  document.getElementById('btn-settings')?.addEventListener('click', () => {
    say();
    showSettings = !showSettings;
    render();
  });
  document.getElementById('session-picker')?.addEventListener('change', (e) => {
    selectedConversationId = e.target.value || undefined;
    shownChange = ++changes;
    say();
    void refresh(false);
  });

  for (const el of root.querySelectorAll('details[data-group]')) {
    el.addEventListener('toggle', () => {
      if (el.open) openSecondary.add(el.dataset.group);
      else openSecondary.delete(el.dataset.group);
    });
  }
}

function applyTheme(ctx) {
  if (!ctx) return;
  const el = document.documentElement;
  if (ctx.theme) {
    el.setAttribute('data-theme', ctx.theme);
    el.style.colorScheme = ctx.theme;
  }
  for (const [name, value] of Object.entries(ctx.styles?.variables ?? {})) {
    if (value !== undefined) el.style.setProperty(name, value);
  }
}

const NOTIFICATIONS = {
  'ui/notifications/tool-input': (params) => {
    askedConversationId = params.arguments?.conversationId;
    askedChange = changes;
    if (!state) render();
  },
  'ui/notifications/tool-result': (result) => {
    if (result.structuredContent) {
      // A setting saved or a conversation chosen while /sonar was working: only its message is still true.
      const late = askedChange < changes;
      askedChange = undefined;
      // /sonar goes back to "Auto", unless it names a conversation.
      if (!late) selectedConversationId = askedConversationId;
      if (!late) accept(result, ++changes);
      // An old result, shown again by the host when the panel opens.
      const old = Date.now() - result.structuredContent.now > 60_000;
      say(old ? undefined : result.structuredContent.message);
      render();
      if (old || late) void refresh(false);
    }
  },
  'ui/notifications/tool-cancelled': () => {
    busy = false;
    render();
  },
  'ui/notifications/host-context-changed': applyTheme,
};

// Listening starts before the handshake so no initial notification is missed.
window.addEventListener('message', (event) => {
  const msg = event.data;
  if (event.source !== window.parent || msg?.jsonrpc !== '2.0') return;
  if (msg.method) {
    if (msg.id === undefined) { if (Object.hasOwn(NOTIFICATIONS, msg.method)) NOTIFICATIONS[msg.method](msg.params ?? {}); }
    // Requests from the host: ping and teardown only need an empty answer.
    else if (msg.method === 'ping' || msg.method === 'ui/resource-teardown') post({ id: msg.id, result: {} });
    else post({ id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
    return;
  }
  const waiting = pending.get(msg.id);
  if (!waiting) return;
  pending.delete(msg.id);
  clearTimeout(waiting.timer);
  if (msg.error) waiting.reject(new Error(msg.error.message));
  else waiting.resolve(msg.result);
});

// Tells the host the content size whenever it changes, so the host can fit the frame.
function watchSize() {
  let queued = false;
  let lastWidth = 0;
  let lastHeight = 0;
  const measure = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      const el = document.documentElement;
      const saved = el.style.height;
      el.style.height = 'max-content';
      const height = Math.ceil(el.getBoundingClientRect().height);
      el.style.height = saved;
      const width = Math.ceil(window.innerWidth);
      if (width === lastWidth && height === lastHeight) return;
      lastWidth = width;
      lastHeight = height;
      notify('ui/notifications/size-changed', { width, height });
    });
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(document.documentElement);
  observer.observe(document.body);
}

async function init() {
  render();
  const host = await request('ui/initialize', {
    // SONAR_VERSION: written above this script by mcp-server.mjs, from plugin.json.
    appInfo: { name: 'Sonar', version: SONAR_VERSION },
    appCapabilities: {},
    protocolVersion: PROTOCOL_VERSION,
  });
  notify('ui/notifications/initialized');
  watchSize();
  applyTheme(host?.hostContext);

  // Fallback fetch if mounted without initial tool result.
  setTimeout(() => {
    if (!state) void refresh(false);
  }, 400);

  setInterval(() => {
    if (document.visibilityState === 'visible') void refresh(false, { silent: true });
  }, 10_000);
}

void init();
