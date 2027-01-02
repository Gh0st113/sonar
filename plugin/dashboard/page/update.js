// Refresh card and button (sidebar): active only on the local server (`conso-local-api`).
// Single-file page: Reload link, and automatic reload on tab return when the file is newer.
import { LANGUAGES, tr } from './glossary.js';
import { loadBatch, runUpdate } from './data.js';

export const onLocalServer = () => (
  Boolean(globalThis.document?.head?.querySelector('meta[name="conso-local-api"][content="1"]'))
);

/**
 * Returns whether this is a single-file `dashboard.html` opened directly from disk (with embedded tables).
 * Restricted to `file:` because HTTP caching on a web host could keep an old page and loop reloads.
 * @returns {boolean} true if running as a standalone local HTML file
 */
const onStandalonePage = () => (
  globalThis.location?.protocol === 'file:' && Boolean(document.getElementById?.('conso-data'))
);

/**
 * Wires the Reload link and automatic reload checks for a standalone `dashboard.html` rebuilt in the background.
 * Reads the companion `dashboard-date.js` via a `<script>` tag (since `fetch` is blocked on `file://`) and calls
 * `location.reload()` to preserve the current section and scroll position.
 * @param {object} opts reload configuration
 * @param {object} opts.state shared page state
 * @param {() => boolean} opts.hasUnsaved true when reloading would discard unsaved state (link always reloads)
 * @param {() => void} [opts.reload] reload callback (defaults to `location.reload`)
 */
export function bindReload({ state, hasUnsaved, reload = () => globalThis.location.reload() }) {
  if (!onStandalonePage()) return;
  for (const link of document.querySelectorAll('[data-recharger]')) {
    link.hidden = false;
    link.addEventListener('click', ev => {
      ev.preventDefault();
      reload();
    });
  }
  const isNewer = () => (
    Date.parse(globalThis.consoDateDonnees) > Date.parse(state.raw?.reglages?.data?.[0]?.genereLe)
  );
  let checking = false;
  const check = () => {
    if (checking || document.visibilityState === 'hidden') return;
    checking = true;
    const tag = document.createElement('script');
    tag.src = `dashboard-date.js?t=${Date.now()}`;
    tag.addEventListener('load', () => {
      tag.remove();
      checking = false;
      if (isNewer() && !hasUnsaved()) reload();
    });
    // Page moved without its companion file: the link is enough
    tag.addEventListener('error', () => {
      tag.remove();
      checking = false;
    });
    document.head.append(tag);
  };
  document.addEventListener('visibilitychange', check);
  // Window stayed visible alongside the app: returning changes focus without changing visibility
  globalThis.addEventListener?.('focus', check);
  // Page watched without clicking into it (second monitor): neither event fires. Check every minute unless in
  // use: focus, or wheel/pointer/key activity in the last minute, which do not grant focus.
  let lastActivity = 0;
  for (const eventName of ['wheel', 'pointermove', 'keydown']) {
    document.addEventListener(eventName, () => { lastActivity = Date.now(); }, { passive: true });
  }
  // unref: under Node, the timer would keep tests from exiting
  setInterval(() => {
    if (!document.hasFocus() && Date.now() - lastActivity >= 6e4) check();
  }, 6e4).unref?.();
}

export function mountUpdateCard({
  state,
  ctx,
  cachedFormatter,
  loadData,
  syncRetryButton,
  onUpdateStart,
  onUpdateEnd,
  isUpdateRunning,
  runUpdateFn = runUpdate,
  loadBatchFn = loadBatch,
}) {
  if (!onLocalServer()) return null;
  const card = document.querySelector('.cc-maj');
  const button = card?.querySelector('[data-maj]');
  if (!card || !button) return null;
  const buttons = [...(document.querySelectorAll?.('[data-maj]') ?? [])];
  if (!buttons.includes(button)) buttons.push(button);
  const progress = card.querySelector('[data-maj-prog]');
  const statusZone = card.querySelector('[data-maj-zone]');
  const timerEl = card.querySelector('[data-maj-chrono]');
  const detail = card.querySelector('[data-maj-detail]');
  let lastResult = null;

  const showStatus = statusCode => {
    if (statusZone) statusZone.hidden = !statusCode;
    for (const s of card.querySelectorAll('[data-maj-etat]')) {
      s.hidden = s.dataset.majEtat !== statusCode;
    }
  };

  const showDetail = () => {
    if (!detail) return;
    detail.replaceChildren();
    if (!lastResult) {
      detail.hidden = true;
      return;
    }
    const sep = LANGUAGES[state.lang].sep;
    if (lastResult.outcome === 'ok') {
      const { finishedAt, durationMs, checks, checksDetails } = lastResult;
      const time = cachedFormatter(
        `updateTime:${state.lang}`,
        () => new Intl.DateTimeFormat(ctx.locale(), { hour: '2-digit', minute: '2-digit' }),
      ).format(finishedAt);
      const meta = document.createElement('div');
      meta.className = 'cc-maj-meta';
      const durationText = Number.isFinite(durationMs) ? ` · ${ctx.dec((durationMs / 1000).toFixed(1))} s` : '';
      meta.textContent = `${time}${durationText}`;
      detail.append(meta);

      if (checksDetails.length) {
        const detailsEl = document.createElement('details');
        detailsEl.className = 'cc-maj-controles';
        const summary = document.createElement('summary');
        const checkCount = checks || `${checksDetails.length}`;
        summary.textContent = `${tr('maj.controles')}${sep}${checkCount}`;
        const ul = document.createElement('ul');
        for (const line of checksDetails) {
          const li = document.createElement('li');
          li.textContent = line;
          ul.append(li);
        }
        detailsEl.append(summary, ul);
        detail.append(detailsEl);
      } else {
        const badge = document.createElement('span');
        const summary = checks || 'OK';
        const isOk = summary === 'OK';
        badge.className = isOk ? 'cc-pastille cc-ok' : 'cc-pastille cc-ko';
        badge.textContent = `${tr('maj.controles')}${sep}${summary}`;
        detail.append(badge);
      }
      detail.hidden = false;
      return;
    }
    if (lastResult.outcome === 'error') {
      const message = document.createElement('div');
      message.className = 'cc-maj-err-msg';
      const prefix = lastResult.step ? `${lastResult.step}${sep}` : '';
      message.textContent = `${prefix}${lastResult.message}`;
      detail.append(message);
      detail.hidden = false;
      return;
    }
    detail.hidden = true;
  };

  const setButtonsBusy = busy => {
    for (const b of buttons) {
      b.disabled = busy;
      if (busy) b.dataset.chargement = 'true';
      else delete b.dataset.chargement;
    }
  };

  card.hidden = false;
  for (const b of buttons) b.hidden = false;
  for (const node of document.querySelectorAll?.('[data-maj-texte]') ?? []) node.hidden = false;

  const run = async choice => {
    if (isUpdateRunning()) return;
    // Antigravity reading state returned by the server, undefined if it did not reply
    let antigravity;
    // Invalidate any in-flight load (e.g. startup) before calling /api/update.
    const updateSeq = onUpdateStart();
    card.dataset.majActif = '1';
    setButtonsBusy(true);
    syncRetryButton(true);
    if (progress) progress.hidden = false;
    lastResult = null;
    showDetail();
    showStatus('enCours');
    const startMs = Date.now();
    if (timerEl) timerEl.textContent = '0 s';
    const timerId = setInterval(() => {
      if (timerEl) timerEl.textContent = `${Math.floor((Date.now() - startMs) / 1000)} s`;
    }, 1000);

    try {
      const response = await runUpdateFn(undefined, choice);
      ({ antigravity } = response.body);
      if (response.ok) {
        await loadData({ reload: true, loadBatchFn });
        lastResult = {
          outcome: 'ok',
          finishedAt: new Date(),
          durationMs: Number.isFinite(Number(response.body.durationMs))
            ? Number(response.body.durationMs)
            : Date.now() - startMs,
          checks: response.body.checks || 'OK',
          checksDetails: Array.isArray(response.body.checksDetails) ? response.body.checksDetails : [],
        };
        showStatus('ok');
        showDetail();
      } else if (response.status === 409) {
        showStatus('occupe');
      } else {
        lastResult = {
          outcome: 'error',
          step: response.body.step || '',
          message: response.body.message || `HTTP ${response.status}`,
        };
        showStatus('erreur');
        showDetail();
      }
    } catch (e) {
      lastResult = {
        outcome: 'error',
        step: '',
        message: e?.message || '',
      };
      showStatus('erreur');
      showDetail();
    } finally {
      clearInterval(timerId);
      setButtonsBusy(false);
      if (progress) progress.hidden = true;
      // On < 960 px, .cc-maj only shows progress (and errors/warnings); collapse once a clean refresh finishes
      const cleanOk = lastResult?.outcome === 'ok'
        && (lastResult.checks || 'OK') === 'OK'
        && !lastResult.checksDetails?.length;
      if (cleanOk) delete card.dataset.majActif;
      onUpdateEnd(updateSeq, antigravity);
    }
    // If Refresh invalidated the initial load before failing, trigger a load to exit the skeleton state.
    if (!state.loaded) {
      await loadData({ reload: false, loadBatchFn });
    }
  };

  // No argument: otherwise `run` would receive the click event as a setting to save
  for (const b of buttons) b.addEventListener('click', () => run());

  return { showDetail, run };
}
