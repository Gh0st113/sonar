// Overview strip for a chart wider than its card: a track shows the full period, a frame shows the visible slice.
// Acts as a scrollbar (click, drag, arrow keys). Shared by the hours card and the cap scatter plots.
import { tr } from './glossary.js';
import { el } from './view-utils.js';

const TRACK_HEIGHT = 12;

/**
 * Computes the visible scrollable width inside a chart frame.
 * @param {Element} frame scrolling container
 * @param {Element} container fallback outer container
 * @param {number} margin width of the fixed vertical axis overlapping the start of the frame
 * @returns {number} visible width in pixels (at least 1)
 */
export const visibleWidth = (frame, container, margin) => (
  Math.max(1, (frame.clientWidth || container.clientWidth || 600) - margin)
);

/**
 * Enables click-and-drag horizontal scrolling on the chart frame (moves below 4 px are treated as a shaky click).
 * @param {Element} frame scrolling container
 */
export function attachDrag(frame) {
  let startX = null, startScroll = 0;
  frame.addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return;
    startX = ev.clientX;
    startScroll = frame.scrollLeft;
  });
  frame.addEventListener('pointermove', ev => {
    if (startX === null) return;
    const dx = ev.clientX - startX;
    if (Math.abs(dx) > 4) frame.scrollLeft = startScroll - dx;
  });
  const release = () => { startX = null; };
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) frame.addEventListener(type, release);
}

function attachTrack(track, { frame, ratio, jump, page, onMove }) {
  const goTo = clientX => {
    const rect = track.getBoundingClientRect();
    if (!rect.width) return;
    const r = ratio(), free = Math.max(1e-6, 1 - r);
    const fraction = Math.min(1, Math.max(0, ((clientX - rect.left) / rect.width - r / 2) / free));
    frame.scrollLeft = fraction * (frame.scrollWidth - frame.clientWidth);
    onMove();
  };
  let dragging = false;
  track.addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return;
    dragging = true;
    track.setPointerCapture?.(ev.pointerId);
    goTo(ev.clientX);
  });
  track.addEventListener('pointermove', ev => { if (dragging) goTo(ev.clientX); });
  const stop = () => { dragging = false; };
  track.addEventListener('pointerup', stop);
  track.addEventListener('pointercancel', stop);
  track.addEventListener('keydown', ev => {
    const maxScroll = Math.max(0, frame.scrollWidth - frame.clientWidth);
    const stepPx = jump(), pagePx = page();
    const targets = {
      ArrowLeft: frame.scrollLeft - stepPx, ArrowDown: frame.scrollLeft - stepPx,
      ArrowRight: frame.scrollLeft + stepPx, ArrowUp: frame.scrollLeft + stepPx,
      PageDown: frame.scrollLeft - pagePx, PageUp: frame.scrollLeft + pagePx,
      Home: 0, End: maxScroll,
    };
    if (!Object.hasOwn(targets, ev.key)) return;
    ev.preventDefault();
    frame.scrollLeft = Math.min(maxScroll, Math.max(0, targets[ev.key]));
    onMove();
  });
}

export function clearOverview(overviewEl) {
  if (!overviewEl) return;
  overviewEl.hidden = true;
  overviewEl.replaceChildren();
}

/**
 * Attaches an interactive overview strip synced with a scrollable chart frame.
 * @param {Element | null} overviewEl overview strip container
 * @param {Element} container outer chart card container
 * @param {{
 *   frame: Element,
 *   wide: boolean,
 *   margin: number,
 *   width: number,
 *   step: number,
 *   title: string,
 *   drawBackground: (svg: Object, trackWidth: number, height: number) => void,
 *   onScroll?: (position: number, visibleWidth: number) => string | void,
 * }} opts strip configuration (`wide`: chart scrolls; `step`: width of one column)
 */
export function attachOverview(overviewEl, container, {
  frame, wide, margin, width, step, title, drawBackground, onScroll = () => {},
}) {
  if (wide) attachDrag(frame);
  const ratio = () => {
    const visible = visibleWidth(frame, container, margin);
    return Math.min(1, visible / Math.max(visible, width - margin));
  };
  let overviewFrame = null;
  let overviewTrack = null;
  const sync = () => {
    // Drawing already replaced (source then period changed in the same frame): would overwrite with old dates
    if (frame.isConnected === false) return;
    const visible = visibleWidth(frame, container, margin), r = ratio();
    const maxScroll = Math.max(1, Math.max(visible, width - margin) - visible);
    const fraction = Math.min(1, Math.max(0, frame.scrollLeft / maxScroll));
    if (overviewFrame) {
      overviewFrame.style.width = `${r * 100}%`;
      overviewFrame.style.left = `${fraction * (1 - r) * 100}%`;
    }
    const valueText = onScroll(frame.scrollLeft, visible);
    if (overviewTrack) {
      overviewTrack.setAttribute('aria-valuenow', String(Math.round(fraction * 100)));
      if (typeof valueText === 'string' && valueText) overviewTrack.setAttribute('aria-valuetext', valueText);
    }
  };
  if (overviewEl) {
    overviewEl.hidden = false;
    const action = wide ? [el('span', '', tr('vue.apercuAction'))] : [];
    const track = el('div', 'cc-heures-apercu-piste');
    overviewEl.replaceChildren(el('div', 'cc-heures-apercu-tete', el('span', '', title), ...action), track);
    const trackWidth = track.clientWidth || container.clientWidth || 600;
    const svg = globalThis.d3.select(track).append('svg')
      .attr('viewBox', `0 0 ${trackWidth} ${TRACK_HEIGHT}`).attr('preserveAspectRatio', 'none')
      .attr('aria-hidden', 'true');
    drawBackground(svg, trackWidth, TRACK_HEIGHT);
    overviewFrame = el('div', 'cc-heures-apercu-cadre');
    overviewFrame.style.width = '100%';
    overviewFrame.style.left = '0%';
    track.append(overviewFrame);
    if (wide) {
      overviewTrack = track;
      track.tabIndex = 0;
      track.dataset.tAria = 'vue.apercuPiste.aria';
      track.setAttribute('role', 'slider');
      track.setAttribute('aria-label', tr('vue.apercuPiste.aria'));
      track.setAttribute('aria-orientation', 'horizontal');
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', '100');
      track.setAttribute('aria-valuenow', '100');
      const page = () => visibleWidth(frame, container, margin);
      const jump = () => Math.max(step, page() * 0.25);
      attachTrack(track, { frame, ratio, jump, page, onMove: sync });
    }
  }
  if (!wide) return;
  frame.addEventListener('scroll', sync, { passive: true });
  requestAnimationFrame(sync);
}
