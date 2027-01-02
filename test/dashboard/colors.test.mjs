// Colors in page/theme.css: text readability in light theme, and model tints in each view kept far enough apart
// for color-blind users. Computed mathematically because the author's own eyes cannot check it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLAUDE_FAMILIES, ANTIGRAVITY_TINTS, CLAUDE_TINTS } from '../../plugin/dashboard/page/models.js';

const css = readFileSync(
  new URL('../../plugin/dashboard/page/theme.css', import.meta.url), 'utf8',
).replaceAll('\r\n', '\n');

// CSS variables of the first block opened by `selector` starting from `from`
function variables(selector, from = 0) {
  const start = css.indexOf(`${selector} {`, from);
  assert.ok(start >= 0, `block not found: ${selector}`);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...block.matchAll(/(--[\w-]+): ([^;]+);/g)].map(([, name, value]) => [name, value]));
}

const LIGHT = variables(':root');
const DARK = variables(':root[data-theme="dark"]');
const CLAUDE = { light: LIGHT, dark: DARK };
const VIEWS = {
  light: { ...LIGHT, ...variables('\n.cc.cc-source-antigravity') },
  dark: { ...DARK, ...variables(':root[data-theme="dark"] .cc.cc-source-antigravity') },
};

const components = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
const toLinear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const multiply = (matrix, v) => matrix.map(row => row.reduce((sum, k, i) => sum + k * v[i], 0));

// WCAG contrast ratio between two colors given as sRGB components
function contrast(a, b) {
  const [bright, dark] = [a, b]
    .map(c => multiply([[0.2126, 0.7152, 0.0722]], c.map(toLinear))[0])
    .sort((x, y) => y - x);
  return (bright + 0.05) / (dark + 0.05);
}

// Translucent `rgba(...)` color composited over an opaque background
function composite(rgba, bg) {
  const [r, g, b, alpha] = rgba.match(/[\d.]+/g).map(Number);
  return [r, g, b].map((c, i) => (c / 255) * alpha + components(bg)[i] * (1 - alpha));
}

// Protanopia, deuteranopia, tritanopia: Machado, Oliveira & Fernandes (2009) matrices, severity 1
const VISIONS = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
const TO_CONES = [
  [0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
const TO_OKLAB = [
  [0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];

// Position in OKLab (x100), where Euclidean distance roughly tracks perceived difference
function oklab(hex, vision) {
  const seen = multiply(VISIONS[vision], components(hex).map(toLinear)).map(c => Math.min(1, Math.max(0, c)));
  return multiply(TO_OKLAB, multiply(TO_CONES, seen).map(Math.cbrt)).map(c => c * 100);
}

test('light theme: accent and warning texts reach 4.5 contrast on soft backgrounds and buttons', () => {
  const backgrounds = ['--cc-sidebar-bg', '--cc-page-bg', '--color-panel'];
  for (const [view, v] of [['Claude', LIGHT], ['Antigravity', VIEWS.light]]) {
    for (const [text, soft] of [['--cc-accent', '--cc-accent-soft'], ['--color-warn', '--color-warn-soft']]) {
      for (const bg of backgrounds) {
        const ratio = contrast(components(v[text]), composite(v[soft], v[bg]));
        assert.ok(ratio >= 4.5, `${view}, ${text} on ${bg}: ${ratio.toFixed(2)}`);
      }
    }
    for (const btn of ['--cc-accent', '--cc-accent-hover']) {
      const ratio = contrast(components(v[btn]), components(v['--cc-accent-fg']));
      assert.ok(ratio >= 4.5, `${view}, button ${btn}: ${ratio.toFixed(2)}`);
    }
  }
});

const distance = (a, b) => Math.hypot(...a.map((c, i) => c - b[i]));

function verifyTints(view, tints) {
  for (const [theme, v] of Object.entries(view)) {
    for (const vision of Object.keys(VISIONS)) {
      // Neutral grey holds uncolored models: lower threshold since their symbol and name also distinguish them
      const [betweenModels, vsGrey] = vision === 'normal' ? [15, 10] : [8, 6];
      const grey = oklab(v['--cc-vue-neutre'], vision);
      const points = tints.map(t => oklab(v[t], vision));
      points.forEach((a, i) => {
        const where = `${theme}, ${vision} vision, ${tints[i]}`;
        const toGrey = distance(a, grey);
        assert.ok(toGrey >= vsGrey, `${where} vs neutral grey: ${toGrey.toFixed(1)}`);
        for (let k = i + 1; k < points.length; k++) {
          const gap = distance(a, points[k]);
          assert.ok(gap >= betweenModels, `${where} vs ${tints[k]}: ${gap.toFixed(1)}`);
        }
      });
    }
  }
}
test('Claude view: models distinct pairwise and from neutral grey, including color-blind vision', () => {
  verifyTints(CLAUDE, CLAUDE_TINTS);
});
test('Antigravity view: models distinct pairwise and from neutral grey, including color-blind vision', () => {
  verifyTints(VIEWS, ANTIGRAVITY_TINTS);
});

test('across views: Antigravity-specific tints do not reuse Claude Code model colors', () => {
  // Opus and Sonnet are shared intentionally. Carbon is black by design, near oldest Opus: never shown together
  const own = ANTIGRAVITY_TINTS.filter(t => t.startsWith('--cc-vue-') && t !== '--cc-vue-f0');
  assert.equal(own.length, 6);
  for (const [theme, v] of Object.entries(VIEWS)) {
    for (const tint of own) {
      for (const other of CLAUDE_TINTS) {
        // Slightly lower than within a single view (15): these colors never appear side by side
        const gap = distance(oklab(v[tint], 'normal'), oklab(CLAUDE[theme][other], 'normal'));
        assert.ok(gap >= 14, `${theme}, ${tint} vs ${other}: ${gap.toFixed(1)}`);
      }
    }
  }
});

test('each view: identical colors in explicit dark theme and system dark theme', () => {
  const fromSystem = variables(':root:not([data-theme="light"]) .cc.cc-source-antigravity');
  assert.deepEqual(fromSystem, variables(':root[data-theme="dark"] .cc.cc-source-antigravity'));
  assert.deepEqual(variables(':root:not([data-theme="light"])'), DARK);
});

test('Claude view: OKLab chroma strictly decreases within each shaded family', () => {
  const chroma = hex => {
    const [, a, b] = oklab(hex, 'normal');
    return Math.hypot(a, b);
  };
  const varOf = cssVar => /^var\((--[\w-]+)\)$/.exec(cssVar)[1];
  for (const family of CLAUDE_FAMILIES.filter(f => f.tints.length > 1)) {
    const keys = family.tints.map(varOf);
    for (const [theme, v] of Object.entries(CLAUDE)) {
      const chromas = keys.map(key => chroma(v[key]));
      for (let i = 0; i < chromas.length - 1; i++) {
        assert.ok(
          chromas[i] > chromas[i + 1],
          `${family.name}, ${theme}: ${keys[i]}=${chromas[i].toFixed(1)}`
            + ` <= ${keys[i + 1]}=${chromas[i + 1].toFixed(1)}`,
        );
      }
    }
  }
});

test('green badge: text reaches 4.5 contrast on a panel card in both themes', () => {
  for (const [theme, v] of Object.entries(CLAUDE)) {
    const ratio = contrast(components(v['--color-ok']), composite(v['--color-ok-soft'], v['--color-panel']));
    assert.ok(ratio >= 4.5, `${theme}: ${ratio.toFixed(2)}`);
  }
});

// Inverse OKLab -> sRGB (CSS Color 4) to verify `color-mix(in oklab, ...)` rules mathematically
const FROM_OKLAB = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548],
];
const FROM_CONES = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
];
const fromLinear = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function mixOklab(hexA, weightA, hexB) {
  const labA = oklab(hexA, 'normal').map(c => c / 100);
  const labB = oklab(hexB, 'normal').map(c => c / 100);
  const mixed = labA.map((c, i) => c * weightA + labB[i] * (1 - weightA));
  const lms = multiply(FROM_OKLAB, mixed).map(c => c ** 3);
  return multiply(FROM_CONES, lms).map(c => fromLinear(Math.min(1, Math.max(0, c))));
}

test('both themes (#139): peak dot (--cc-accent-fg on --cc-accent) and selected model card contrast', () => {
  assert.match(css, /\.cc-heures-point-pic\s*\{[^}]*fill:\s*var\(--cc-accent-fg\);/s);
  assert.doesNotMatch(css, /\.cc-heures-point-pic\s*\{[^}]*#fff/is);
  for (const [view, palettes] of [['Claude', CLAUDE], ['Antigravity', VIEWS]]) {
    for (const [theme, v] of Object.entries(palettes)) {
      for (const btn of ['--cc-accent', '--cc-accent-hover']) {
        const ratio = contrast(components(v[btn]), components(v['--cc-accent-fg']));
        assert.ok(ratio >= 4.5, `${view} ${theme}, ${btn} vs --cc-accent-fg: ${ratio.toFixed(2)}`);
      }
      // Unpressed .cc-seg button:focus-visible outline (--cc-accent on --color-panel)
      const focusRatio = contrast(components(v['--cc-accent']), components(v['--color-panel']));
      assert.ok(focusRatio >= 3, `${view} ${theme}, .cc-seg focus ring: ${focusRatio.toFixed(2)}`);
    }
  }

  // Selected model card (.cc-vue-element[aria-pressed="true"]): 55 % --cc-vue-c + 45 % --color-fg border (>= 3:1
  // non-text contrast on both --color-panel and the 6 % tinted surface, including Helium/Sonnet in light and Opus-2
  // in dark) and >= 4.5:1 muted text contrast on the tinted surface
  assert.match(css, /--cc-vue-sel:\s*color-mix\(in oklab,\s*var\(--cc-vue-c\)\s+55%,\s*var\(--color-fg\)\);/);
  assert.match(css, /background:\s*color-mix\(in oklab,\s*var\(--cc-vue-c\)\s+6%,\s*var\(--color-panel\)\);/);
  assert.match(css, /@media \(forced-colors: active\)\s*\{[^}]*\.cc-vue-element\[aria-pressed="true"\]/s);
  const checks = [
    ['Claude', CLAUDE, [...CLAUDE_TINTS, '--cc-vue-neutre']],
    ['Antigravity', VIEWS, [...ANTIGRAVITY_TINTS, '--cc-vue-neutre']],
  ];
  for (const [view, palettes, tints] of checks) {
    for (const [theme, v] of Object.entries(palettes)) {
      const panel = components(v['--color-panel']);
      const muted = components(v['--color-fg-muted']);
      for (const tint of tints) {
        const border = mixOklab(v[tint], 0.55, v['--color-fg']);
        const surface = mixOklab(v[tint], 0.06, v['--color-panel']);
        const borderRatio = contrast(border, panel);
        const innerBorderRatio = contrast(border, surface);
        const textRatio = contrast(muted, surface);
        assert.ok(borderRatio >= 3, `${view} ${theme}, selected ${tint} border: ${borderRatio.toFixed(2)}`);
        assert.ok(
          innerBorderRatio >= 3,
          `${view} ${theme}, selected ${tint} inner border: ${innerBorderRatio.toFixed(2)}`,
        );
        assert.ok(textRatio >= 4.5, `${view} ${theme}, muted text on ${tint} card: ${textRatio.toFixed(2)}`);
      }
    }
  }
});
