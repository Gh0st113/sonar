// Sonar panel for Antigravity, served as plain source: mcp-server.mjs inlines this file and styles.css into one page.
// No import and no build: the page runs under a `default-src 'none'` CSP, so everything must be inline.

const TEINTES = {
  temps: '#5b8def',
  marge: '#3fa66b',
  avance: '#e0913a',
  alerte: '#e5484d',
  cache: '#d9480f',
};
const GRIS = '#888';

const STRINGS = {
  en: {
    refresh: 'Refresh',
    refreshing: 'Refreshing…',
    settings: 'Settings',
    limits: 'Usage limits & cache',
    otherLimits: 'Other model pool',
    session: 'Workspace & session',
    tokens: 'Tokens',
    cost: 'Cost',
    estimated: 'estimated',
    history: 'Quota history',
    empty: 'No reading yet: it arrives with your first response or quota check.',
    loading: 'Sounding Antigravity telemetry…',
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
    cliBanner: 'Show banner in CLI statusLine',
    quotaLog: 'Log quota changes (JSONL)',
    quotaLogPath: 'Log path (empty = ~/.gemini/sonar/quota-log.jsonl)',
    protectedBranches: 'Protected branches',
    paceWarn: 'Pace warn (pts)',
    paceAlert: 'Pace alert (pts)',
    quotaWarn: 'Limit warn (%)',
    quotaAlert: 'Limit alert (%)',
    segments: 'Visible segments',
    segNames: { quotas: 'Limits', cache: 'Cache', repo: 'Branch', cost: 'Cost' },
    turns: (n) => `${n} turn${n > 1 ? 's' : ''}`,
    cached: (p) => `${p}% cached`,
  },
  fr: {
    refresh: 'Actualiser',
    refreshing: 'Actualisation…',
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
    cliBanner: 'Afficher le bandeau dans la statusLine CLI',
    quotaLog: 'Journaliser les quotas (JSONL)',
    quotaLogPath: 'Fichier journal (vide = ~/.gemini/sonar/quota-log.jsonl)',
    protectedBranches: 'Branches protégées',
    paceWarn: 'Avance attention (pts)',
    paceAlert: 'Avance alerte (pts)',
    quotaWarn: 'Limite attention (%)',
    quotaAlert: 'Limite alerte (%)',
    segments: 'Segments affichés',
    segNames: { quotas: 'Quotas', cache: 'Cache', repo: 'Branche', cost: 'Coût' },
    turns: (n) => `${n} tour${n > 1 ? 's' : ''}`,
    cached: (p) => `${p} % en cache`,
  },
};

// Minimal MCP Apps (SEP-1865) client over postMessage: the handshake, tool calls and the notifications this panel uses.
// Hand-written in place of @modelcontextprotocol/ext-apps, whose bundle was 95% of the page and needed a build step.
const PROTOCOL_VERSION = '2026-01-26';
const REQUEST_TIMEOUT_MS = 60_000;
const pending = new Map();
let nextId = 1;

const post = (msg) => window.parent.postMessage({ jsonrpc: '2.0', ...msg }, '*');
const notify = (method, params) => post({ method, params });

function request(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} timed out`));
    }, REQUEST_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    post({ id, method, params });
  });
}

const callServerTool = (params) => request('tools/call', params);

const root = document.getElementById('root');

let state = null;
// undefined: "Auto", the server follows the conversation open in Antigravity.
let selectedConversationId = undefined;
let askedConversationId = undefined;
let showSettings = false;
let busy = false;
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

function buildGaugeSvg(el) {
  if (el.part === undefined || el.part === null) return '';
  const wPct = (x) => Math.round(1000 * Math.min(1, Math.max(0, x))) / 10;
  const rect = (w, fill, extra = '') => `<rect y="1" width="${w}%" height="6" rx="3" fill="${esc(fill)}"${extra}/>`;
  const usage = wPct(el.part);
  const col = el.color;
  let bars = [];
  if (col && el.repere !== undefined && el.repere !== null && !el.releve) {
    const time = wPct(el.repere);
    bars = [[Math.max(usage, time), col], [Math.min(usage, time), TEINTES.temps]];
  } else if (col) {
    bars = [[usage, col]];
  }
  const inner = rect(100, GRIS, ' fill-opacity="0.25"')
    + bars.filter(([w]) => w > 0).map(([w, fill]) => rect(w, fill)).join('');
  return `<svg class="gauge-bar" xmlns="http://www.w3.org/2000/svg" height="8" role="img" aria-label="${esc(`${el.etiquette} ${el.valeur}`)}">${el.releve ? `<g opacity="0.5">${inner}</g>` : inner}</svg>`;
}

function renderGauge(el) {
  const valColor = el.color || (el.niveau === 'alerte' ? TEINTES.alerte : el.niveau === 'attention' ? TEINTES.avance : '');
  const style = valColor ? ` style="color:${esc(valColor)}"` : '';
  const cls = el.releve ? 'gauge-val stale' : 'gauge-val';
  return `<div class="gauge">
    <div class="gauge-row">
      ${el.etiquette ? `<span class="gauge-label">${esc(el.etiquette)}</span>` : ''}
      <span class="${cls}"${style}>${esc(el.valeur)}</span>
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
    <line x1="${pad}" y1="${H - pad}" x2="${W - pad}" y2="${H - pad}" stroke="${GRIS}" stroke-opacity="0.25" stroke-width="1"/>
    <line x1="${pad}" y1="${pad + (H - pad * 2) * 0.3}" x2="${W - pad}" y2="${pad + (H - pad * 2) * 0.3}" stroke="${TEINTES.avance}" stroke-opacity="0.25" stroke-dasharray="3,3" stroke-width="1"/>
    ${p7.length > 1 ? `<polyline fill="none" stroke="${TEINTES.marge}" stroke-width="1.8" points="${p7.join(' ')}"/>` : ''}
    ${p5.length > 1 ? `<polyline fill="none" stroke="${TEINTES.temps}" stroke-width="1.8" points="${p5.join(' ')}"/>` : ''}
  </svg>`;
}

function renderLogoSvg() {
  return `<svg width="18" height="18" viewBox="0 0 32 32" fill="none" aria-hidden="true">
    <circle cx="16" cy="16" r="12" stroke="${TEINTES.temps}" stroke-opacity="0.45" stroke-width="2"/>
    <circle cx="16" cy="16" r="7.5" stroke="${TEINTES.marge}" stroke-width="2" stroke-dasharray="32 15"/>
    <circle cx="16" cy="16" r="3" fill="${TEINTES.cache}"/>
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

let shown;

// quiet: the page is left alone when nothing changed or while its list is in use, because drawing it again closes that list.
function render(quiet = false) {
  if (!state) {
    root.innerHTML = `<div class="wrap"><div class="card"><div class="empty">${esc(STRINGS.en.loading)}</div></div></div>`;
    return;
  }

  const t = STRINGS[state.lang] ?? STRINGS.en;
  const barGauges = (state.gauges ?? []).filter((g) => g.cle !== 'depot' && g.cle !== 'cout');
  const repoGauge = (state.gauges ?? []).find((g) => g.cle === 'depot');
  const costGauge = (state.gauges ?? []).find((g) => g.cle === 'cout');
  const totals = state.session?.totals;

  const footerHtml = (state.footer ?? []).length > 0
    ? `<span class="footer-pill">${state.footer.map((el, i) => {
        const cls = el.niveau !== 'ok' ? ' class="warn"' : '';
        const pre = el.etiquette ? `${esc(el.etiquette)} ` : '';
        return `${i > 0 ? '<span class="sep">·</span>' : ''}<span${cls}>${pre}${esc(el.valeur)}</span>`;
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

  const secondaryHtml = (state.secondaryGroups ?? []).map((g) => `<details class="card secondary" data-group="${esc(g.id)}"${openSecondary.has(g.id) ? ' open' : ''}>
    <summary>
      <span class="card-title">${esc(g.name || t.otherLimits)}</span>
      <span class="chev">▸</span>
    </summary>
    <div class="secondary-body gauges-grid">${g.gauges.map(renderGauge).join('')}</div>
  </details>`).join('');

  const sparkHtml = state.quotaLog?.enabled && state.quotaLog.entries?.length >= 2
    ? `<div class="card">
        <div class="card-head">
          <span class="card-title">${esc(t.history)}</span>
          <span class="meta-sub">${esc(state.quotaLog.path ?? '')}</span>
        </div>
        ${renderSparkline(state.quotaLog.entries)}
      </div>`
    : '';

  const html = `<div class="wrap">
    <div class="header">
      <div class="brand">
        ${renderLogoSvg()}
        <span class="brand-title">Sonar</span>
        ${footerHtml}
      </div>
      <div class="actions">
        ${renderPicker()}
        <button class="btn" id="btn-refresh"${busy ? ' disabled' : ''}>${esc(busy ? t.refreshing : t.refresh)}</button>
        <button class="btn${showSettings ? ' active' : ''}" id="btn-settings">${esc(t.settings)}</button>
      </div>
    </div>

    ${state.message ? `<div class="notice">${esc(state.message)}</div>` : ''}
    ${state.usage?.error && barGauges.length === 0 ? `<div class="notice err">${esc(state.usage.error)}</div>` : ''}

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
        <span class="legend-item"><span class="dot" style="background:${TEINTES.temps}"></span>${esc(t.legendPace)}</span>
        <span class="legend-item"><span class="dot" style="background:${TEINTES.marge}"></span>${esc(t.legendSpare)}</span>
        <span class="legend-item"><span class="dot" style="background:${TEINTES.avance}"></span>${esc(t.legendFast)}</span>
        <span class="legend-item"><span class="dot" style="background:${TEINTES.alerte}"></span>${esc(t.legendAlert)}</span>
        <span class="legend-item"><span class="dot" style="background:${TEINTES.cache}"></span>${esc(t.legendCache)}</span>
      </div>
    </div>

    ${secondaryHtml}

    ${(repoGauge || costGauge || tokensHtml) ? `<div class="card">
      <div class="card-head"><span class="card-title">${esc(t.session)}</span></div>
      <div class="meta-rows">
        ${repoGauge ? `<div class="meta-row">
          <span class="meta-key">${esc(repoGauge.etiquette)}</span>
          <span class="meta-val${repoGauge.niveau !== 'ok' ? ' warn' : ''}">⎇ ${esc(repoGauge.valeur)}${repoGauge.detail ? ` <span class="meta-sub">(${esc(repoGauge.detail)})</span>` : ''}</span>
        </div>` : ''}
        ${costGauge ? `<div class="meta-row">
          <span class="meta-key">${esc(t.cost)}</span>
          <span class="meta-val">${state.session?.costEstimated && !state.session.costPartial ? '~' : ''}${esc(costGauge.valeur)}${state.session?.costEstimated ? ` <span class="meta-sub">(${esc(t.estimated)})</span>` : ''}</span>
        </div>` : ''}
        ${tokensHtml}
      </div>
    </div>` : ''}

    ${sparkHtml}
    ${showSettings ? renderSettings(state, t) : ''}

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

async function refresh(forceRefresh = false, { silent = false } = {}) {
  if (busy) return;
  busy = true;
  const wanted = selectedConversationId;
  if (!silent) render();
  try {
    const res = await callServerTool({
      name: 'sonar_snapshot',
      arguments: {
        ...(selectedConversationId ? { conversationId: selectedConversationId } : {}),
        forceRefresh,
      },
    });
    if (res?.structuredContent && wanted === selectedConversationId) state = res.structuredContent;
  } catch { /* keep last state */ } finally {
    busy = false;
    // Another conversation was chosen meanwhile.
    if (wanted !== selectedConversationId) void refresh(false);
    if (!silent || !showSettings) render(silent);
  }
}

async function saveConfig(patch) {
  const wanted = selectedConversationId;
  try {
    const res = await callServerTool({
      name: 'sonar_set_config',
      arguments: {
        ...patch,
        ...(selectedConversationId ? { conversationId: selectedConversationId } : {}),
      },
    });
    if (wanted !== selectedConversationId) return void refresh(false);
    if (res?.structuredContent) state = res.structuredContent;
    // Refused value: say why and put the saved one back in the field.
    else if (res?.isError && state) state = { ...state, message: res.content?.[0]?.text };
    render();
  } catch (err) {
    // Some hosts turn a refusal into a protocol error.
    if (state) state = { ...state, message: err.message };
    render();
  }
}

function wireEvents() {
  document.getElementById('btn-refresh')?.addEventListener('click', () => void refresh(true));
  document.getElementById('btn-settings')?.addEventListener('click', () => {
    showSettings = !showSettings;
    render();
  });
  document.getElementById('session-picker')?.addEventListener('change', (e) => {
    selectedConversationId = e.target.value || undefined;
    void refresh(false);
  });

  for (const el of root.querySelectorAll('details[data-group]')) {
    el.addEventListener('toggle', () => {
      if (el.open) openSecondary.add(el.dataset.group);
      else openSecondary.delete(el.dataset.group);
    });
  }
  for (const el of root.querySelectorAll('[data-cfg]')) {
    el.addEventListener('change', () => {
      void saveConfig({ [el.dataset.cfg]: el.value });
    });
  }
  for (const el of root.querySelectorAll('[data-cfg-num]')) {
    el.addEventListener('change', () => {
      // Emptied field: back to the default value.
      void saveConfig({ [el.dataset.cfgNum]: el.value === '' ? null : Number(el.value) });
    });
  }
  for (const el of root.querySelectorAll('[data-cfg-bool]')) {
    el.addEventListener('change', () => {
      void saveConfig({ [el.dataset.cfgBool]: el.checked });
    });
  }
  for (const el of root.querySelectorAll('[data-seg]')) {
    el.addEventListener('change', () => {
      const checked = [...root.querySelectorAll('[data-seg]')].filter((x) => x.checked).map((x) => x.dataset.seg);
      if (checked.length > 0) void saveConfig({ segments: checked.join(',') });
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
    if (!state) render();
  },
  'ui/notifications/tool-result': (result) => {
    if (result.structuredContent) {
      // /sonar goes back to "Auto", unless it names a conversation.
      selectedConversationId = askedConversationId;
      state = result.structuredContent;
      render();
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
    appInfo: { name: 'Sonar', version: '0.10.1' },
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
    if (document.visibilityState === 'visible' && !showSettings) void refresh(false, { silent: true });
  }, 10_000);
}

void init();
