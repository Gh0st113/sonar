// "Read Antigravity" toggle in the Settings menu: turns reading its logs on or off for this PC. Not to be
// confused with "Tools shown", which only hides a view. Already read history is never erased.
import { state } from './context.js';
import { hasData } from './antigravity.js';

/**
 * `{ enabled, locked }` reported by the local server, or `null` when no toggle is shown (demo, static hosting).
 * `enabled: null` means `config.local.json` is unreadable so the setting is unknown.
 */
let reading = null;
let confirming = false;
let running = false;

function readMeta() {
  const text = document.head?.querySelector('meta[name="conso-antigravity"]')?.getAttribute('content');
  if (!text) return null;
  return { enabled: { on: true, off: false }[text.split(' ')[0]] ?? null, locked: text.endsWith('locked') };
}

/**
 * Returns whether Antigravity is the only tool with data. Turning it off would empty the page and make refresh fail
 * with no logs; if neither tool has data (or a table errored), "No" stays enabled so turning it on is reversible.
 * @returns {boolean} true if Antigravity is enabled and is the sole source with data
 */
const onlyTool = () => (
  reading.enabled && state.raw?.jours_antigravity?.data?.length > 0 && !hasData('claude', state.raw)
);

function textToShow() {
  if (reading.enabled === null) return 'illisible';
  if (reading.locked) return 'verrou';
  if (confirming) return 'confirmer';
  return onlyTool() ? 'seul' : 'aide';
}

export function syncAntigravityToggle() {
  const block = document.querySelector('[data-lecture]');
  if (!block) return;
  block.hidden = !reading;
  if (!reading) return;
  // Turned off or locked elsewhere, or data arrived after the prompt: clear confirmation so it will not reappear later
  if (!reading.enabled || reading.locked || onlyTool()) confirming = false;
  const text = textToShow();
  block.querySelectorAll('[data-lecture-texte]').forEach(el => { el.hidden = el.dataset.lectureTexte !== text; });
  block.querySelectorAll('[data-lire]').forEach(b => {
    const yes = b.dataset.lire === '1';
    b.setAttribute('aria-pressed', String(yes === reading.enabled));
    // aria-disabled rather than disabled: the button keeps keyboard focus, and the reason below stays associated
    const blocked = running || reading.locked || reading.enabled === null || text === 'confirmer'
      || (text === 'seul' && !yes);
    b.setAttribute('aria-disabled', String(blocked));
  });
  block.querySelector('[data-lecture-arreter]').setAttribute('aria-disabled', String(running));
}

/**
 * Locks or unlocks the toggle during any update (including one started from Refresh) so clicks are not silently
 * ignored, and optionally updates the stored reading state when the update finishes.
 * @param {boolean} busy true while an update is running
 * @param {{ enabled: boolean | null, locked: boolean } | null | undefined} [actual] state returned by the server
 */
export function lockAntigravityToggle(busy, actual) {
  running = busy;
  if (actual !== undefined) reading = actual;
  syncAntigravityToggle();
}

/**
 * Binds click handlers and initializes the "Read Antigravity" toggle from page metadata.
 * @param {(choice?: object) => Promise<void>} run Refresh button runner from `update.js`
 */
export function bindAntigravityToggle(run) {
  reading = readMeta();
  confirming = running = false;
  const block = document.querySelector('[data-lecture]');
  if (!block) return;
  const button = value => [...block.querySelectorAll('[data-lire]')].find(b => b.dataset.lire === value);
  const ask = open => {
    confirming = open;
    syncAntigravityToggle();
    (open ? block.querySelector('[data-lecture-annuler]') : button('0')).focus();
  };
  const set = enabled => run({ antigravity: { enabled } });
  for (const value of ['0', '1']) {
    button(value).addEventListener('click', ev => {
      const isTrue = name => ev.currentTarget.getAttribute(name) === 'true';
      if (isTrue('aria-pressed') || isTrue('aria-disabled')) return;
      if (value === '1') set(true);
      else ask(true);
    });
  }
  block.querySelector('[data-lecture-annuler]').addEventListener('click', () => ask(false));
  block.querySelector('[data-lecture-arreter]').addEventListener('click', () => {
    if (running) return;
    ask(false);
    set(false);
  });
  syncAntigravityToggle();
}
