// ANSI truecolor and plain terminal rendering for the `agy` CLI status line.
import { PALETTE, gaugeColor } from '../../core/gauge.mjs';
import { SEP_FOOTER } from '../../core/view.mjs';

const rgb = (hex) => `\x1b[38;2;${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(';')}m`;
const ANSI = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  bold: '\x1b[1m',
  ...Object.fromEntries(Object.values(PALETTE).map((hex) => [hex, rgb(hex)])),
  track: '\x1b[38;2;110;110;110m',
};

function ansiColorFor(el) {
  const c = gaugeColor(el);
  if (c && ANSI[c]) return ANSI[c];
  if (el.level === 'alert') return ANSI[PALETTE.alert];
  if (el.level === 'warn') return ANSI[PALETTE.ahead];
  return '';
}

function renderAnsiBar(el, width = 10) {
  if (!el || el.part === undefined) return '';
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const c = gaugeColor(el);
  const cAnsi = (c && ANSI[c]) || ANSI[PALETTE.time];
  const usage = Math.round(clamp(el.part) * width);
  if (el.elapsed !== undefined && !el.kept) {
    const time = Math.round(clamp(el.elapsed) * width);
    const common = Math.min(usage, time);
    const lead = Math.max(usage, time) - common;
    const rest = Math.max(0, width - common - lead);
    return `${ANSI[PALETTE.time]}${'█'.repeat(common)}${cAnsi}${'█'.repeat(lead)}${ANSI.track}${'░'.repeat(rest)}${ANSI.reset}`;
  }
  const filled = el.kept ? `${ANSI.dim}${cAnsi}${'█'.repeat(usage)}` : `${cAnsi}${'█'.repeat(usage)}`;
  const rest = Math.max(0, width - usage);
  return `${filled}${ANSI.track}${'░'.repeat(rest)}${ANSI.reset}`;
}

/**
 * Renders ANSI statusLine output for `agy` CLI (footer line, plus optional banner line above it).
 * @param {{ hidden?: boolean, bannerOn?: boolean, bannerGauges?: object[], footer?: object[] } | undefined} view status-line view model
 * @param {{ color?: boolean, barWidth?: number }} [options] rendering options
 * @returns {string} rendered lines, '' when the view is hidden or empty
 */
export function renderAnsiStatusLine(view, { color = true, barWidth = 10 } = {}) {
  if (!view || view.hidden) return '';
  // Names come from outside (pool, branch, folder): no control character may reach the terminal.
  const clean = (s) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, '');
  const paint = (code, s) => (color && code ? `${code}${clean(s)}${ANSI.reset}` : clean(s));

  const lines = [];
  if (view.bannerOn && view.bannerGauges.length > 0) {
    const parts = view.bannerGauges.map((el) => {
      const label = el.label ? paint(ANSI.dim, `${el.label} `) : '';
      const val = paint(ansiColorFor(el) + (el.kept ? ANSI.dim : ANSI.bold), el.value);
      const bar = el.part !== undefined ? ` ${color ? renderAnsiBar(el, barWidth) : renderPlainBar(el, barWidth)}` : '';
      const det = el.detail ? paint(ANSI.dim, ` (${el.detail})`) : '';
      return `${label}${val}${bar}${det}`;
    });
    lines.push(parts.join(paint(ANSI.dim, '  ·  ')));
  }

  if (view.footer.length > 0) {
    const footerParts = view.footer.map((el) => {
      const prefix = el.label ? paint(ANSI.dim, `${el.label} `) : '';
      const val = paint(ansiColorFor(el), el.value);
      return `${prefix}${val}`;
    });
    lines.push(footerParts.join(paint(ANSI.dim, SEP_FOOTER)));
  }

  return lines.join('\n');
}

function renderPlainBar(el, width = 10) {
  const filled = Math.round(Math.max(0, Math.min(1, el.part ?? 0)) * width);
  return `[${'#'.repeat(filled)}${'-'.repeat(Math.max(0, width - filled))}]`;
}
