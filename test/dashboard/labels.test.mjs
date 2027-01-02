// Tests for the formatter (page/labels.js), glossary (page/glossary.js) and standalone page invariants.
// Expected French sentences match what exporter.mjs wrote before lot 2a, copied verbatim.
// Adding a language: see README, "Adding a language". These tests report what is missing.
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { WEEKLY_STATES } from '../../plugin/dashboard/lib/checks.mjs';
import { aggregate, CAUSES, THREADS } from '../../plugin/dashboard/lib/aggregates.mjs';
import { DEFAULT_CYCLE } from '../../plugin/dashboard/lib/week.mjs';
import { buildTables } from '../../plugin/dashboard/lib/tables.mjs';
import { DEFAULT_TABLES } from '../../plugin/dashboard/page/data.js';
import { labels as L, PHRASES } from '../../plugin/dashboard/page/labels.js';
import {
  LANGUAGES, DEFAULT_LANGUAGE, GLOSSARY, tr,
  multiYear, shortDay, longDay, weekday, shortMonth, longMonth, shortDateUTC, parisDateTime,
  formatShortRange, formatPhraseRange,
} from '../../plugin/dashboard/page/glossary.js';
import {
  offPcText, timesLabel, lossCauses, rowPlan, capRunsAndBridges, formatRebuildsShare,
  buildFolderAnonymity, filterSessions, formatSessionsCount, neutralizeCsvFormula, csvCell, encodeCsv,
  buildCapCsv, buildFableCapCsv,
} from '../../plugin/dashboard/page/charts-calc.js';
import {
  drawCapTable, drawFableCapTable, drawCap, drawFableCap, drawSlopes,
  drawCap5h, drawRebuilds,
} from '../../plugin/dashboard/page/charts.js';
import { buildSessionsCsv } from '../../plugin/dashboard/page/view-calc.js';
import { markMissing } from '../../plugin/dashboard/page/charts-core.js';
import { claudeView } from '../../plugin/dashboard/page/claude.js';
import {
  state as appState, ctx as appCtx, PERIOD_DRAWS, hasBatchError, drawOne, applyLabels,
  applyLanguage, selectPeriod, loadData, bindUpdateButton, bindDatePanel,
  selectAnonymous, exportCsv, keepNavLinkVisible,
} from '../../plugin/dashboard/page/app.js';

const readPage = name => readFileSync(new URL(`../../plugin/dashboard/page/${name}`, import.meta.url), 'utf8');
const html = readPage('index.html');
const css = readPage('theme.css');
const JS_FILES = [
  'theme-init.js', 'glossary.js', 'labels.js', 'data.js', 'context.js', 'update.js', 'page-settings.js',
  'antigravity.js', 'claude.js',
  'models.js', 'view-calc.js', 'view-utils.js', 'overview.js', 'charts-view.js',
  'antigravity-toggle.js',
  'charts-calc.js', 'charts-core.js', 'charts-caps.js',
  'charts-trends.js', 'charts-breakdown.js', 'tables.js',
  'charts.js', 'app.js',
];
const JS_SOURCES = Object.fromEntries(JS_FILES.map(name => [name, readPage(name)]));
const ALL_JS = Object.values(JS_SOURCES).join('\n');
const ALL_JS_CODE = ALL_JS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const OUTSIDE_LABELS = [
  html,
  ...JS_FILES.filter(n => n !== 'labels.js').map(n => JS_SOURCES[n]),
].join('\n');

// The page sets the language (code in LANGUAGES) and its formats; tests mirror that.
const setLang = code => { L.lang = code; L.formats = LANGUAGES[code]; };
setLang('fr');

// Weekly cap row as lib/weekly.mjs writes it (defaults from EMPTY_WEEKLY).
const h = fields => ({
  semaine: '2026-10-18', etat: null, pct: null, enCours: false, projete100: false,
  fourchetteMin: null, fourchetteMax: null, fourchetteIncertaine: false, resetNote: null,
  coupeePremier: null, coupeeDepuis: null, indicatifDe: null, indicatifA: null, forfait: null,
  pctFin: null, horsEstime: null, ...fields,
});
// Values sometimes read back as strings ("true", "null", "42").
const asText = r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === null ? 'null' : String(v)]));

const CASES = [
  ['reached', h({ etat: 'atteint' }), 'atteint'],
  [
    'reached, off PC and range',
    h({ etat: 'atteint', horsEstime: 10.9, pctFin: 100, fourchetteMin: 174, fourchetteMax: 190 }),
    'atteint, dont 10,9 pts hors de ce PC ; plafond entre 174 $ et 190 $',
  ],
  ['full', h({ etat: 'plein' }), 'atteint (relevé à 100 %)'],
  [
    'full, off PC',
    h({ etat: 'plein', horsEstime: 4, pctFin: 100 }),
    'atteint (relevé à 100 %, dont 4 pts hors de ce PC)',
  ],
  ['exceeded, finished week', h({ etat: 'depasse', pct: 80 }), 'pas atteint (projection à 80 % dépassée)'],
  ['exceeded, in progress', h({ etat: 'depasse', pct: 62, enCours: true }), 'en cours (projection à 62 % dépassée)'],
  ['projected', h({ etat: 'projete', pct: 30 }), 'projeté (30 %)'],
  ['in progress, reading without cap', h({ etat: 'enCours', pct: 8 }), 'en cours (8 %)'],
  ['in progress, no reading', h({ etat: 'enCours' }), 'en cours'],
  ['not reached, no reading', h({ etat: 'pasAtteint' }), 'pas atteint'],
  ['not reached, no cap', h({ etat: 'pasAtteint', pct: 40 }), 'pas atteint (fini à 40 %)'],
  [
    'not reached, 100% projected',
    h({ etat: 'pasAtteint', pct: 56, projete100: true }),
    'pas atteint (fini à 56 %, 100 % projeté)',
  ],
  [
    'uncertain range, unknown upper bound',
    h({
      etat: 'enCours', pct: 20, horsEstime: 12.5, pctFin: 20,
      fourchetteMin: 150.4, fourchetteMax: null, fourchetteIncertaine: true,
    }),
    'en cours (20 %, dont 12,5 pts hors de ce PC ; plafond incertain : entre 150 $ et ?)',
  ],
  ['reset (legacy form)', h({ etat: 'reset', resetNote: 'reset du mardi' }), 'reset utilisé (reset du mardi)'],
  [
    'cut then indicative',
    h({
      etat: 'atteint', coupeePremier: '2026-10-20T12:00', coupeeDepuis: '2026-10-22T08:30',
      indicatifDe: 'Pro', indicatifA: 'Max 5x',
    }),
    'atteint ; coupée par un reset le 20/10 12:00 UTC (segment retenu : depuis le 22/10 08:30 UTC) ; '
      + 'plafond indicatif : mêle deux forfaits (Pro → Max 5x)',
  ],
  [
    'indicative, previous plan unknown',
    h({ etat: 'projete', pct: 50, indicatifDe: 'inconnu', indicatifA: 'Pro' }),
    'projeté (50 %) ; plafond indicatif : mêle deux forfaits (inconnu → Pro)',
  ],
];

// Same cases in English, hardcoded (only non-fr language whose expected strings are pinned here).
const EN = [
  'reached',
  'reached, of which 10.9 pts off this PC; cap between $174 and $190',
  'reached (100% reading)',
  'reached (100% reading, of which 4 pts off this PC)',
  'not reached (projection of 80% exceeded)',
  'in progress (projection of 62% exceeded)',
  'projected (30%)',
  'in progress (8%)',
  'in progress',
  'not reached',
  'not reached (ended at 40%)',
  'not reached (ended at 56%, 100% projected)',
  'in progress (20%, of which 12.5 pts off this PC; cap uncertain: between $150 and ?)',
  'reset used (reset du mardi)',
  'reached; cut by a reset on 10/20 12:00 UTC (segment kept: from 10/22 08:30 UTC); '
    + 'indicative cap: mixes two plans (Pro → Max 5x)',
  'projected (50%); indicative cap: mixes two plans (inconnu → Pro)',
];

// Keys read by the page: HTML aria-label (data-t-aria) and literal tr('...') calls in JS modules.
const keys = (re, text) => [...text.matchAll(re)].map(m => m[1]);
const htmlKeys = [...new Set(keys(/data-t-aria="([^"]+)"/g, html))];
const jsKeys = [...new Set(keys(/\btr\('([^']+)'\)/g, ALL_JS_CODE))];

// Static HTML texts (#34): sequences of <span lang="..."> in <body> (dollars / tokens variants: cc-usd / cc-jet).
const body = html.slice(html.indexOf('<body'));
const ONE_SPAN = /<span(?: class="cc-(usd|jet)")? lang="(\w+)">([^<]*)<\/span>/g;
const staticTexts = [...body.matchAll(/>((?:<span(?: class="cc-(?:usd|jet)")? lang="\w+">[^<]*<\/span>)+)</g)]
  // Rendered text: a line break in HTML (120-char rule) collapses to one space
  .map(m => [...m[1].matchAll(ONE_SPAN)].map(s => (
    { variant: s[1] ?? '', code: s[2], text: s[3].replace(/\s+/g, ' ') }
  )));

const missingTexts = code => staticTexts.flatMap(t => [...new Set(t.map(s => s.variant))]
  .filter(v => !t.some(s => s.variant === v && s.code === code))
  .map(v => `${code}: static text "${t.find(s => s.variant === v)?.text}"${v ? ' (' + v + ')' : ''}`));

// What a language is missing: formatter phrases, lookup tables, HTML static texts, aria-labels and tr() (GLOSSARY).
function missing(languages, phrases, glossary) {
  const issues = [];
  const ref = Object.keys(phrases.fr);
  for (const code of Object.keys(languages)) {
    const p = phrases[code];
    if (!p) { issues.push(`${code}: no phrases in PHRASES`); continue; }
    const fmt = languages[code];
    for (const f of ['name', 'locale', 'decimal', 'sep']) {
      if (typeof fmt[f] !== 'string') issues.push(`${code}: ${f} missing from LANGUAGES`);
    }
    for (const f of ['currency', 'timeInfo', 'utcTime', 'rangePhrase', 'ordinal']) {
      if (typeof fmt[f] !== 'function') issues.push(`${code}: ${f} missing from LANGUAGES`);
    }
    for (const k of ref) if (p[k] === undefined) issues.push(`${code}: phrase "${k}"`);
    const frTables = ref.filter(t => phrases.fr[t] !== null && typeof phrases.fr[t] === 'object');
    for (const t of frTables) {
      for (const k of Object.keys(phrases.fr[t])) {
        if (p[t]?.[k] === undefined) issues.push(`${code}: ${t}.${k}`);
      }
    }
    if (code !== 'fr') {
      for (const k of htmlKeys) if (glossary[k]?.[code] === undefined) issues.push(`${code}: "${k}" (GLOSSARY)`);
    }
    issues.push(...missingTexts(code));
    for (const k of jsKeys) if (glossary[k]?.[code] === undefined) issues.push(`${code}: tr "${k}" (GLOSSARY)`);
  }
  return issues;
}

test('weeklyStatus: exact sentence as before lot 2a, native values or read back as strings', () => {
  setLang('fr');
  for (const [name, r, expected] of CASES) {
    assert.equal(L.weeklyStatus(r), expected, name);
    assert.equal(L.weeklyStatus(asText(r)), expected, `${name} (text)`);
  }
});

test('every state from checks.mjs has its phrase on the page (same lists)', () => {
  setLang('fr');
  assert.deepEqual([...L.STATES], WEEKLY_STATES);
  for (const state of WEEKLY_STATES) {
    assert.doesNotMatch(L.weeklyStatus(h({ etat: state, pct: 10, resetNote: 'x' })), /inconnu/, state);
  }
});

test('isReached: limit hit or 100% reading, nothing else', () => {
  setLang('fr');
  for (const state of WEEKLY_STATES) {
    assert.equal(L.isReached(h({ etat: state })), state === 'atteint' || state === 'plein', state);
  }
  assert.equal(L.isReached({ etat: 'atteint' }), true);
  assert.equal(L.isReached({ etat: 'projete', pct: 72 }), false);
});

test('status5h, types, buckets (French)', () => {
  setLang('fr');
  assert.equal(L.status5h({ etat: 'atteint', pct: null }), 'atteint');
  assert.equal(L.status5h({ etat: 'projete', pct: 72 }), 'projeté (72 %)');
  assert.deepEqual(
    ['cacheRead', 'cacheWrite', 'output', 'input'].map(L.type),
    ['Lecture du cache', 'Écriture en cache', 'Sortie (réponses + réflexion)', 'Entrée neuve'],
  );
  assert.deepEqual(
    [...L.BUCKETS].map(L.bucket),
    ['moins de 50k', '50k à 100k', '100k à 150k', '150k à 250k', 'plus de 250k'],
  );
  assert.deepEqual([...L.LARGE_BUCKETS], ['150-250k', '250k+']);
});

test('promotion (#134): pure with multiplier, mixed indicative, nothing otherwise; legends hidden', () => {
  const pure = { etat: 'projete', pct: 40, promo: 'pure', multiplicateur: 1.5 };
  const mixed = { etat: 'projete', pct: 40, promo: 'mixte', multiplicateur: null };
  setLang('fr');
  for (const status of [L.weeklyStatus, L.fableStatus, L.status5h]) {
    assert.equal(status(pure), 'projeté (40 %) ; promo ×1,5');
    assert.equal(status(mixed), 'projeté (40 %) ; plafond indicatif : promo partielle');
    assert.equal(status({ etat: 'projete', pct: 40, promo: null }), 'projeté (40 %)');
  }
  assert.deepEqual([pure, mixed, {}].map(L.promo), ['promo ×1,5', 'plafond indicatif : promo partielle', '']);
  assert.deepEqual([L.isMixedPromo(mixed), L.isMixedPromo(pure)], [true, false]);
  setLang('en');
  try {
    assert.equal(L.weeklyStatus(pure), 'projected (40%); promo ×1.5');
    assert.equal(L.status5h(mixed), 'projected (40%); indicative cap: partial promo');
  } finally {
    setLang('fr');
  }
  assert.equal(html.split('<span data-promo-legende hidden>').length - 1, 4);
});

test('fallback: new page on a legacy export displays the same text (French)', () => {
  setLang('fr');
  assert.equal(L.weeklyStatus({ statut: 'atteint, dont 3 pts hors de ce PC' }), 'atteint, dont 3 pts hors de ce PC');
  assert.equal(L.status5h({ statut: 'projeté (60 %)' }), 'projeté (60 %)');
  assert.equal(L.isReached({ statut: 'atteint (relevé à 100 %)' }), true);
  assert.equal(L.isReached({ statut: 'projeté (60 %)' }), false);
  assert.equal(L.type('Lecture du cache'), 'Lecture du cache');
  assert.equal(L.bucketCode('150k à 250k'), '150-250k');
  // Grouping on the types card (#15): a code stays a code, a label maps back to its code.
  assert.equal(L.typeCode('cacheRead'), 'cacheRead');
  assert.equal(L.typeCode('Lecture du cache'), 'cacheRead');
  assert.equal(L.bucket('plus de 250k'), 'plus de 250k');
});

test('English: same cases, English sentences (native values and read back as text)', () => {
  setLang('en');
  try {
    CASES.forEach(([name, r], i) => {
      assert.equal(L.weeklyStatus(r), EN[i], name);
      assert.equal(L.weeklyStatus(asText(r)), EN[i], `${name} (text)`);
    });
    assert.equal(L.status5h({ etat: 'projete', pct: 72 }), 'projected (72%)');
    assert.deepEqual(
      ['cacheRead', 'cacheWrite', 'output', 'input'].map(L.type),
      ['Cache read', 'Cache write', 'Output (replies + reasoning)', 'Fresh input'],
    );
    assert.deepEqual(
      [...L.BUCKETS].map(L.bucket),
      ['under 50k', '50k to 100k', '100k to 150k', '150k to 250k', 'over 250k'],
    );
    assert.equal(L.weeklyStatus({ statut: 'atteint, dont 3 pts hors de ce PC' }), 'atteint, dont 3 pts hors de ce PC');
    assert.equal(L.bucketCode('150k to 250k'), '150-250k');
    assert.equal(L.typeCode('Cache read'), 'cacheRead');
  } finally {
    setLang('fr');
  }
});

test('all languages in LANGUAGES: every state has its phrase, types and buckets translated', () => {
  for (const code of Object.keys(LANGUAGES)) {
    setLang(code);
    for (const state of WEEKLY_STATES) {
      assert.doesNotMatch(
        L.weeklyStatus(h({ etat: state, pct: 10, resetNote: 'x', horsEstime: 2, pctFin: 50 })),
        /inconnu|unknown state/,
        `${code} ${state}`,
      );
    }
    for (const t of ['cacheRead', 'cacheWrite', 'output', 'input']) {
      assert.notEqual(L.type(t), t, `${code} type ${t}`);
    }
    for (const t of L.BUCKETS) assert.notEqual(L.bucket(t), t, `${code} bucket ${t}`);
  }
  setLang('fr');
});

test('formatter: language codes it knows match LANGUAGES exactly', () => {
  assert.deepEqual([...L.CODES].sort(), Object.keys(LANGUAGES).sort());
});

test('completeness: every language in LANGUAGES has its phrases, HTML texts and tr() entries', () => {
  assert.deepEqual(missing(LANGUAGES, PHRASES, GLOSSARY), []);
});

test('completeness: a fake language xx (copy, never on the page) is reported as incomplete', () => {
  const fake = {
    ...LANGUAGES,
    xx: {
      locale: 'xx-XX', decimal: '.', currency: n => n, sep: ': ',
      timeInfo: s => s, utcTime: (hh, m) => `${hh}:${m}`,
      rangePhrase: (a, b) => (b ? `${a} - ${b}` : a),
    },
  };
  const issues = missing(fake, PHRASES, GLOSSARY);
  assert.ok(issues.length > 0, 'incomplete language must be reported');
  assert.ok(issues.every(p => p.startsWith('xx:')), issues.slice(0, 3).join(' | '));
  assert.ok(issues.some(p => p.includes('no phrases')), 'xx without PHRASES');
  const variants = staticTexts.reduce((n, t) => n + new Set(t.map(s => s.variant)).size, 0);
  const withoutXx = missingTexts('xx');
  assert.equal(withoutXx.length, variants);
  const expected = [
    'xx: static text "Plafond hebdo Fable"',
    'xx: static text "Équivalent API en dollars" (usd)',
    'xx: static text "Jetons consommés" (jet)',
  ];
  for (const m of expected) assert.ok(withoutXx.includes(m), m);
});

test('completeness: a missing subkey in a PHRASES table (e.g. causes.pause) is reported', () => {
  const withoutPause = { ...PHRASES.en, causes: { ...PHRASES.en.causes } };
  delete withoutPause.causes.pause;
  const issues = missing({ en: LANGUAGES.en }, { fr: PHRASES.fr, en: withoutPause }, GLOSSARY);
  assert.ok(issues.includes('en: causes.pause'), issues.slice(0, 3).join(' | '));
});

test('completeness: a missing function in LANGUAGES (e.g. ordinal) is reported', () => {
  const withoutOrdinal = { ...LANGUAGES.en };
  delete withoutOrdinal.ordinal;
  const issues = missing({ en: withoutOrdinal }, { fr: PHRASES.fr, en: PHRASES.en }, GLOSSARY);
  assert.ok(issues.includes('en: ordinal missing from LANGUAGES'), issues.slice(0, 3).join(' | '));
});

test('documentation: the LANGUAGES example in both READMEs contains every required key', () => {
  const expected = Object.keys(LANGUAGES.en);
  const readmes = [
    ['plugin/dashboard/README.md', '../../plugin/dashboard/README.md'],
    ['docs/dashboard/README.fr.md', '../../docs/dashboard/README.fr.md'],
  ];
  for (const [name, path] of readmes) {
    const text = readFileSync(new URL(path, import.meta.url), 'utf8');
    const block = text.match(/```js\r?\n\s*zh:\s*\{([\s\S]*?)\r?\n\s*\}\r?\n\s*```/)?.[1];
    assert.ok(block, `${name}: zh example for LANGUAGES not found`);
    for (const key of expected) {
      assert.match(
        block,
        new RegExp(`(?:^|[,\\s])${key}\\s*:`),
        `${name}: key "${key}" missing from LANGUAGES example`,
      );
    }
  }
});

test('default: fallback language is an entry in LANGUAGES', () => {
  assert.ok(Object.hasOwn(LANGUAGES, DEFAULT_LANGUAGE));
});

test('page: no hardcoded language outside tables (LANGUAGES, PHRASES, GLOSSARY); only fr and en', () => {
  const glossaryWithoutTables = JS_SOURCES['glossary.js']
    .replace(/export const LANGUAGES = \{[\s\S]*?\n\};/, '')
    .replace(/export const GLOSSARY = \{[\s\S]*?\n\};/, '');
  const labelsWithoutTables = JS_SOURCES['labels.js'].replace(/export const PHRASES = \{[\s\S]*?\n\};/, '');
  const withoutTables = [
    html,
    glossaryWithoutTables,
    labelsWithoutTables,
    ...JS_FILES.filter(n => n !== 'glossary.js' && n !== 'labels.js').map(n => JS_SOURCES[n]),
  ].join('\n');
  assert.doesNotMatch(withoutTables, /=== 'en'|=== 'fr'|'en-US'|'fr-FR'|\? 'en'|\? 'fr'/);
  assert.doesNotMatch(withoutTables, /data-langue="(fr|en)"/, 'hardcoded language buttons');
  assert.deepEqual(Object.keys(LANGUAGES).sort(), ['en', 'fr']);
});

test('page: no direct reads of statut, type or tranche outside the formatter', () => {
  const reads = [...OUTSIDE_LABELS.matchAll(/(?<!labels\.\w+\()\b\w+\.(statut|type|tranche)\b/g)]
    .map(m => m[0])
    // labels.type / labels.bucket: the formatter; x.type: Intl.DateTimeFormat.formatToParts, not exported data.
    .filter(s => !s.startsWith('labels.') && s !== 'x.type');
  assert.deepEqual(reads, []);
  const legacy = [
    'moins de 50k', '150k à 250k', 'plus de 250k', 'Lecture du cache', "startsWith('atteint')", 'data-field="statut"',
  ];
  for (const label of legacy) assert.ok(!OUTSIDE_LABELS.includes(label), label);
});

test('glossary: HTML aria-labels have no fr, every non-fr language present, tr() has fr and en', () => {
  for (const k of htmlKeys) assert.equal(GLOSSARY[k]?.fr, undefined, `${k}: HTML entry must not have fr`);
  for (const k of htmlKeys) {
    assert.ok(GLOSSARY[k], `${k}: missing entry`);
    for (const code of Object.keys(LANGUAGES)) {
      if (code !== 'fr') assert.ok(GLOSSARY[k][code] !== undefined, `${k}: missing ${code}`);
    }
  }
  for (const k of jsKeys) {
    assert.ok(GLOSSARY[k]?.fr !== undefined && GLOSSARY[k]?.en !== undefined, `tr('${k}'): fr and en required`);
  }
  // tr() only receives hardcoded keys (ignore the "export const tr = (" declaration in glossary.js).
  const nonLiteralCalls = [...ALL_JS_CODE.matchAll(/(?<!const )\btr\(([^')][^)]*)\)/g)];
  assert.equal(nonLiteralCalls.length, 0, 'tr() called with non-literal key');
});

test('glossary: no dead keys (every entry is used)', () => {
  const used = new Set([...htmlKeys, ...jsKeys]);
  assert.deepEqual(Object.keys(GLOSSARY).filter(k => !used.has(k)), [], 'dead entries');
});

test('English: no French accented letters or guillemets', () => {
  for (const [k, v] of Object.entries(GLOSSARY)) {
    if (v.en === undefined) continue;
    assert.doesNotMatch(v.en, /[éèàùçêôî«»]/, k);
  }
  for (const [k, v] of Object.entries(PHRASES.en.types)) assert.doesNotMatch(v, /[éèàùçêôî«»]/, k);
  for (const t of staticTexts) {
    for (const s of t) if (s.code === 'en') assert.doesNotMatch(s.text, /[éèàùçêôî«»]/, s.text);
  }
});

test('static texts (#34): each text has every language once per variant, and theme.css hides others', () => {
  assert.ok(staticTexts.length > 100, `${staticTexts.length} static texts found`);
  const codes = Object.keys(LANGUAGES).sort();
  for (const t of staticTexts) {
    const variants = [...new Set(t.map(s => s.variant))].sort();
    assert.ok(['', 'jet,usd'].includes(variants.join()), `variants ${variants}: ${t[0].text}`);
    for (const v of variants) {
      assert.deepEqual(t.filter(s => s.variant === v).map(s => s.code).sort(), codes, t[0].text);
    }
    for (const s of t) assert.notEqual(s.text.trim(), '', `empty text (${s.code}) beside "${t[0].text}"`);
  }
  for (const code of codes) {
    assert.ok(css.includes(`.cc:not(.cc-lang-${code}) [lang="${code}"]`), `CSS: ${code} never hidden`);
  }
  assert.ok(css.includes('.cc:not(.cc-jetons) .cc-jet, .cc.cc-jetons .cc-usd { display: none; }'), 'variant CSS');
  assert.doesNotMatch(body, / data-t="| data-jet="|data-draw="t"/, 'legacy form (data-t, data-jet, draw "t")');
  // No lang= anywhere else in <body> besides these spans: the CSS rule would hide the entire element.
  assert.equal((body.match(/ lang="/g) ?? []).length, staticTexts.flat().length, 'lang= outside static texts');
});

test('strict CSP: page/index.html has no inline script/style, no on*=, no style=, no server tags', () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 2, 'at least two external scripts expected');
  for (const [, attrs, content] of scripts) {
    assert.match(attrs, /\bsrc="/i, `script without src=: <script${attrs}>`);
    assert.equal(content.trim(), '', `inline script forbidden: <script${attrs}>`);
  }
  assert.doesNotMatch(html, /<style\b/i, 'inline <style> tag forbidden');
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'on*= attribute forbidden');
  assert.doesNotMatch(html, /\sstyle\s*=/i, 'style= attribute forbidden');
  assert.doesNotMatch(html, /conso-local-api|conso-version/i, 'server tags: never on disk');
});

// French cap currency: thousands grouped (narrow no-break space U+202F), amount < 1000 unchanged.
test('FR currency: 1000 $ grouped; 174 $ unchanged', () => {
  assert.equal(LANGUAGES.fr.currency(1000), '1 000 $');
  assert.equal(LANGUAGES.fr.currency(12345), '12 345 $');
  assert.equal(LANGUAGES.fr.currency(174), '174 $');
});

// Weekly chart tooltip: day is computed from week start (variable cycle).
test('weekday: Sunday and Tuesday, in fr and en', () => {
  assert.equal(weekday('2026-11-15', 'fr'), 'dim. 15 nov.');
  assert.equal(weekday('2026-11-17', 'fr'), 'mar. 17 nov.');
  assert.equal(weekday('2026-11-15', 'en'), 'Sun, Nov 15');
});

test('week tooltip: "Semaine du" / "Week of" (weekday comes from cycle, not text)', () => {
  assert.equal(GLOSSARY['tip.semaine'].fr, 'Semaine du');
  assert.equal(GLOSSARY['tip.semaine'].en, 'Week of');
});

// #32: horsEstime / pctFin read back as strings ("null") must no longer output "≈ null pts sur null %".
test('empty: null, "", "null"; 0 and "0" are not empty', () => {
  for (const v of [null, undefined, '', 'null']) assert.equal(L.empty(v), true, String(v));
  for (const v of [0, '0', 4, '10.9']) assert.equal(L.empty(v), false, String(v));
});

test('percent sign: a space before it in French ("100 %"), none in English ("100%")', () => {
  const spans = lang => [...html.matchAll(new RegExp(`<span[^>]* lang="${lang}"[^>]*>([^<]*)`, 'g'))].map(m => m[1]);
  const entries = lang => Object.values(GLOSSARY).map(e => e[lang]).filter(v => typeof v === 'string');
  const french = /\d(\s|&nbsp;)+%/, english = /\d%/;
  for (const texts of [spans, entries]) {
    // Without these two, an empty list would pass
    assert.ok(texts('en').some(t => english.test(t)));
    assert.ok(texts('fr').some(t => french.test(t)));
    assert.deepEqual(texts('en').filter(t => french.test(t)), []);
    assert.deepEqual(texts('fr').filter(t => english.test(t)), []);
  }
});

test('offPcText (#32): empty string or null -> ""; otherwise "≈ N pts sur P %"', () => {
  const decCtx = { dec: s => String(s).replace('.', LANGUAGES[L.lang].decimal) };
  setLang('fr');
  assert.equal(offPcText(asText(h({})), decCtx), '');
  assert.equal(offPcText(h({}), decCtx), '');
  assert.equal(offPcText(asText(h({ horsEstime: 10.9, pctFin: 100 })), decCtx), '≈ 10,9 pts sur 100 %');
  assert.equal(offPcText(h({ horsEstime: 4, pctFin: 98 }), decCtx), '≈ 4 pts sur 98 %');
  assert.equal(offPcText(asText(h({ horsEstime: 4 })), decCtx), '');
  assert.equal(offPcText({ ...h({ pctFin: 100 }), horsEstime: 'null' }, decCtx), '');
  assert.equal(offPcText({ ...h({ horsEstime: 4 }), pctFin: '' }, decCtx), '');
  setLang('en');
  try {
    assert.equal(offPcText(h({ horsEstime: 10.9, pctFin: 100 }), decCtx), '≈ 10.9 pts of 100%');
  } finally {
    setLang('fr');
  }
  assert.ok(!ALL_JS.includes('r.horsEstime == null'), 'no "== null" check on horsEstime left in page');
});

test('rebuilds: every cause from lib/aggregates.mjs has its label in every language', () => {
  assert.deepEqual([...L.CAUSES], CAUSES);
  assert.deepEqual([...L.THREADS], THREADS);
  for (const code of Object.keys(LANGUAGES)) {
    setLang(code);
    for (const c of CAUSES) assert.notEqual(L.cause(c), c, `${code} cause ${c}`);
    for (const f of THREADS) assert.notEqual(L.thread(f), f, `${code} thread ${f}`);
  }
  setLang('fr');
  assert.equal(L.cause('compactage'), 'après un compactage (résumé écrit)');
  assert.equal(L.cause('outils'), 'consignes ou outils changés');
  // Displayed losses exclude compaction, counted separately (Nov 24).
  assert.equal(lossCauses().includes('compactage'), false);
  const rec = [
    { jour: '2026-11-20', fil: 'principal', cause: 'total', cout: 10, jetons: 1000, nombre: 3 },
    { jour: '2026-11-20', fil: 'principal', cause: 'pause', cout: 3, jetons: 300, nombre: 1 },
    { jour: '2026-11-20', fil: 'principal', cause: 'compactage', cout: 2, jetons: 200, nombre: 1 },
  ];
  const recCtx = {
    lang: 'fr', period: 'tout', lastDay: () => '2026-11-20', field: () => 'cout',
    fmt: v => `${v} $`, pct: v => `${Math.round(v * 100)} %`,
    table: () => ({ status: 'ok', data: rec }),
  };
  assert.equal(
    formatRebuildsShare(recCtx),
    'conversation principale : 3 $ perdus (30 % de l’écriture en cache) '
      + '+ 2 $ de compactages (inévitables) · sous-agents : —',
  );
  assert.deepEqual([GLOSSARY['rec.perdus'].fr, GLOSSARY['rec.compact'].en], ['perdus', 'of compactions (unavoidable)']);

  // In tokens, there is no currency sign like $: the unit word is written out and inflected
  const inTokens = (lang, lost, compact) => {
    setLang(lang);
    const row = (cause, jetons) => ({ jour: '2026-11-20', fil: 'principal', cause, cout: 1, jetons, nombre: 1 });
    const data = [row('total', 1000), row('pause', lost), row('compactage', compact)];
    const text = formatRebuildsShare({
      ...recCtx, lang, field: () => 'jetons', fmt: String, table: () => ({ status: 'ok', data }),
    });
    setLang('fr');
    return text.split(' · ')[0];
  };
  assert.equal(inTokens('fr', 0, 0), 'conversation principale : 0 jeton perdu (0 % de l’écriture en cache)');
  assert.match(inTokens('fr', 1, 1), / : 1 jeton perdu .* \+ 1 jeton de compactages \(inévitables\)$/);
  assert.match(inTokens('fr', 300, 200), / : 300 jetons perdus .* \+ 200 jetons de compactages \(inévitables\)$/);
  assert.match(inTokens('en', 0, 0), /: 0 tokens lost \(0 % of cache writes\)$/);
  assert.match(inTokens('en', 1, 1), /: 1 token lost .* \+ 1 token of compactions \(unavoidable\)$/);
  assert.match(inTokens('en', 300, 200), /: 300 tokens lost .* \+ 200 tokens of compactions \(unavoidable\)$/);
});

test('unit (#191): nothing unit-specific in the sticky header, accurate texts in dollars and tokens', () => {
  const flat = html.replace(/\s+/g, ' ');
  // Text rendered in a given language and unit between two HTML markers
  const read = (start, end, lang, variant) => {
    const i = flat.indexOf(start);
    assert.ok(i >= 0, start);
    const spans = [...flat.slice(i, flat.indexOf(end, i)).matchAll(ONE_SPAN)];
    return spans.filter(s => s[2] === lang && (!s[1] || s[1] === variant)).map(s => s[3]).join('');
  };
  // The topbar stays on screen: unit-specific copy would change its height
  const [, topbar] = flat.match(/<div class="cc-topbar-resume">(.*?)<div class="cc-topbar-ctrl">/);
  assert.match(topbar, /data-draw="vueResume"/);
  assert.doesNotMatch(topbar, /cc-jet|cc-usd/);

  const cases = [
    ['id="plafond5h"', '</p>', {
      fr: [/Coût cumulé .* ou projeté depuis/, /Jetons de sortie cumulés .* projetés depuis .* garde les dollars\.$/],
      en: [/Cost accumulated/, /Output tokens accumulated .* keeps dollars\.$/],
    }],
    ['<span class="cc-usd" lang="fr">Projection', '</dd>', {
      fr: [/^Projection : coût ÷ %/, /^Projection : jetons de sortie ÷ %/],
      en: [/^Projection: cost ÷ %/, /^Projection: output tokens ÷ %/],
    }],
  ];
  for (const [start, end, expected] of cases) {
    for (const [lang, [usd, jet]] of Object.entries(expected)) {
      assert.match(read(start, end, lang, 'usd'), usd);
      assert.doesNotMatch(read(start, end, lang, 'usd'), /[Jj]etons|tokens/);
      assert.match(read(start, end, lang, 'jet'), jet);
      assert.doesNotMatch(read(start, end, lang, 'jet'), /[Cc]oût|[Cc]ost/);
    }
  }
  // Fable table only has usage in dollars
  const fable = flat.slice(flat.indexOf('id="plafondFable"')).match(/<p class="cc-muted">(.*?)<\/p>/)[1];
  const [, inTokens, shared] = fable.match(/^<span class="cc-jet">(.*?<\/span>) ?<\/span>(.*)$/);
  assert.match(inTokens, /dans le tableau, le consommé reste en dollars\. .*in the table, usage stays in dollars\. /);
  assert.match(shared, /Barre : consommé Fable sur ce PC .*Bar: Fable usage on this PC /);
  assert.doesNotMatch(flat, /garde les deux unités|keeps both units/);
});

test('rebuilds: singular "1 time" in English, invariable "fois" in French', () => {
  assert.deepEqual(
    [GLOSSARY['rec.fois1'].en, GLOSSARY['rec.fois'].en, GLOSSARY['rec.fois1'].fr, GLOSSARY['rec.fois'].fr],
    ['time', 'times', 'fois', 'fois'],
  );
  setLang('fr');
  assert.deepEqual([timesLabel(0), timesLabel(1), timesLabel(2)], ['fois', 'fois', 'fois']);
  setLang('en');
  try {
    assert.deepEqual([timesLabel(0), timesLabel(1), timesLabel(2)], ['times', 'time', 'times']);
  } finally {
    setLang('fr');
  }
});

test('page (#102): JS_FILES covers all page/*.js and DEFAULT_TABLES matches lib/tables.mjs', () => {
  const onDisk = readdirSync(new URL('../../plugin/dashboard/page', import.meta.url))
    .filter(f => f.endsWith('.js'))
    .sort();
  assert.deepEqual([...JS_FILES].sort(), onDisk);

  const minData = aggregate({
    calls: [], limits: [], readings: [], prices: {}, tiers: {},
    cycle: DEFAULT_CYCLE, resets: {}, exactResets: [],
  });
  const { tables } = buildTables(minData, {
    cycle: DEFAULT_CYCLE, resets: {}, exactResets: [], plans: [], gaps: [],
    now: Date.parse('2026-11-18T12:00:00Z'),
  });
  const actualKeys = Object.keys(tables).sort();
  assert.equal(DEFAULT_TABLES.length, actualKeys.length);
  assert.deepEqual([...DEFAULT_TABLES].sort(), actualKeys);
});

test('cap (#102): rowPlan and capRunsAndBridges without page-side recomputation', () => {
  assert.ok(!ALL_JS_CODE.includes('forfaitDe'), 'no duplicate plan lookup left on page');
  assert.equal(rowPlan({ forfait: 'Max 5x' }), 'Max 5x');
  assert.equal(rowPlan({ forfait: null }), '');
  assert.equal(rowPlan({ forfait: 'null' }), '');
  const { runs, bridges } = capRunsAndBridges([
    { semaine: '2026-11-01', forfait: 'Pro', plafond: 100, changement: false },
    { semaine: '2026-11-08', forfait: 'pro', plafond: 110, changement: false },
    { semaine: '2026-11-15', forfait: 'Max 5x', plafond: 180, changement: true },
    { semaine: '2026-11-22', forfait: 'Max 5x', plafond: 240, changement: false },
  ]);
  assert.deepEqual(runs.map(s => s.points.map(p => p.semaine)), [
    ['2026-11-01', '2026-11-08'],
    ['2026-11-22'],
  ]);
  assert.deepEqual(bridges.map(([a, b]) => [a.semaine, b.semaine]), [
    ['2026-11-08', '2026-11-15'],
    ['2026-11-15', '2026-11-22'],
  ]);
});

test('tr(): falls back to French by default and supports explicit language selection', () => {
  setLang('fr');
  assert.equal(tr('tip.total'), 'Total');
  assert.equal(tr('tip.semaine', 'en'), 'Week of');
});

test('Fable (#6): bilingual fableStatus, isFableReset and hidden by default on the page', () => {
  assert.equal(L.isFableReset({ type: 'fable' }), true);
  assert.equal(L.isFableReset({ type: 'hebdo' }), false);
  assert.equal(L.isFableReset(null), false);
  assert.deepEqual([L.isFullReset({ type: 'all' }), L.isFullReset({ type: 'fable' })], [true, false]);

  const cut = h({
    etat: 'projete', pct: 40, coupeePremier: '2026-11-17T12:00', coupeeDepuis: '2026-11-17T12:00',
  });
  setLang('fr');
  assert.equal(
    L.fableStatus(cut),
    'projeté (40 %) ; coupée par un reset le 17/11 12:00 UTC (segment retenu : depuis le 17/11 12:00 UTC)',
  );
  assert.equal(
    L.cutNote(cut),
    'coupée par un reset le 17/11 12:00 UTC (segment retenu : depuis le 17/11 12:00 UTC)',
  );
  assert.equal(
    L.cutNote(asText(cut)),
    'coupée par un reset le 17/11 12:00 UTC (segment retenu : depuis le 17/11 12:00 UTC)',
  );
  assert.equal(L.cutNote(h({ etat: 'projete', pct: 40 })), '');
  assert.equal(L.cutNote({ statut: 'atteint', coupeePremier: '2026-11-17T12:00', coupeeDepuis: '2026-11-17T12:00' }),
    '');
  assert.deepEqual(
    ['9:30', '09:30', '0:20', '14:30'].map(LANGUAGES.fr.timeInfo),
    ['09:30', '09:30', '00:20', '14:30'],
  );
  assert.deepEqual(['9:30 AM', '2:05 PM'].map(LANGUAGES.en.timeInfo), ['9:30 AM', '2:05 PM']);
  setLang('en');
  try {
    assert.equal(
      L.fableStatus(cut),
      'projected (40%); cut by a reset on 11/17 12:00 UTC (segment kept: from 11/17 12:00 UTC)',
    );
    assert.equal(
      L.cutNote(cut),
      'cut by a reset on 11/17 12:00 UTC (segment kept: from 11/17 12:00 UTC)',
    );
  } finally {
    setLang('fr');
  }

  // Fable card and reset legends start hidden on disk (no noise without Fable data)
  assert.match(html, /<section class="cc-card" id="plafondFable" hidden data-pour="claude">/);
  assert.match(html, /<span class="cc-reset-fable" hidden>/);
  assert.match(html, /<span class="cc-reset-complet" hidden>/);
  assert.deepEqual(
    [GLOSSARY['reset.fable.decl'].fr, GLOSSARY['reset.fable.decl'].en],
    ['reset Fable déclaré', 'declared Fable reset'],
  );
});

test('single global period control in topbar and Days | Weeks | Months toggle (#68)', () => {
  // One [data-periode] group in .cc-topbar-ctrl, defaulting to 90 d; no duplicates in cards
  const periodButtons = [...body.matchAll(/data-periode="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(periodButtons, ['7', '30', '90', '365', 'tout']);
  assert.match(body, /data-periode="90" aria-pressed="true"/);
  assert.match(body, /<select class="cc-select" data-periode-annee\b[^>]*\bhidden>/);

  const topbarArea = body.slice(body.indexOf('<div class="cc-topbar-ctrl">'), body.indexOf('</header>'));
  assert.equal([...topbarArea.matchAll(/data-periode="/g)].length, 5);
  assert.ok(topbarArea.includes('data-periode-annee'));

  const contentArea = body.slice(body.indexOf('<main class="cc-contenu">'));
  assert.doesNotMatch(contentArea, /data-periode="/);

  // Days | Weeks | Months toggle in #tendances (default weeks) and in #heures (default days)
  const grainButtons = [...body.matchAll(/data-grain="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(grainButtons, ['jours', 'semaines', 'mois']);
  assert.match(body, /data-grain="semaines"\s+aria-pressed="true"/);
  assert.ok(JS_SOURCES['app.js'].includes("'cc-grain'"));
  const hoursGrainButtons = [...body.matchAll(/data-grain-heures="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(hoursGrainButtons, ['jours', 'semaines', 'mois']);
  assert.match(body, /data-grain-heures="jours"\s+aria-pressed="true"/);
  assert.ok(JS_SOURCES['app.js'].includes("'cc-grain-heures'"));
});

test('multi-year X axes and tooltips (#68): year appended automatically once 2 calendar years appear', () => {
  assert.equal(multiYear(['2026-01-01', '2026-12-31']), false);
  assert.equal(multiYear(['2026-11']), false);
  assert.equal(multiYear(['2025-12-31', '2026-01-01']), true);
  assert.equal(multiYear(['2025-11', '2026-02', '2027-01']), true);

  assert.equal(shortDay('2026-11-15', 'fr', false), '15 nov.');
  assert.equal(shortDay('2026-11-15', 'fr', true), '15 nov. 2026');
  assert.equal(shortDay('2026-11-15', 'en', false), 'Nov 15');
  assert.equal(shortDay('2026-11-15', 'en', true), 'Nov 15, 2026');

  assert.doesNotMatch(longDay('2026-11-15', 'fr', false), /2026/);
  assert.match(longDay('2026-11-15', 'fr', true), /15 novembre 2026/);
  assert.match(longDay('2026-11-15', 'en', true), /November 15, 2026/);

  assert.equal(weekday('2026-11-15', 'fr', true), 'dim. 15 nov. 2026');
  assert.equal(weekday('2026-11-15', 'en', true), 'Sun, Nov 15, 2026');

  assert.equal(shortMonth('2026-11', 'fr', false), 'nov.');
  assert.equal(shortMonth('2026-11', 'fr', true), 'nov. 2026');
  assert.equal(shortMonth('2026-11', 'en', false), 'Nov');
  assert.equal(shortMonth('2026-11', 'en', true), 'Nov 2026');
  assert.equal(longMonth('2026-11', 'fr'), 'Novembre 2026');
  assert.equal(longMonth('2026-11', 'en'), 'November 2026');

  const instant = new Date('2026-11-15T13:30:00Z');
  assert.doesNotMatch(shortDateUTC(instant, 'fr', false), /2026/);
  assert.equal(shortDateUTC(instant, 'fr', true), '15 nov. 2026');
  assert.equal(shortDateUTC(instant, 'en', true), 'Nov 15, 2026');
  assert.doesNotMatch(parisDateTime(instant, 'en', false), /2026/);
  assert.match(parisDateTime(instant, 'fr', true), /2026/);
  assert.match(parisDateTime(instant, 'en', true), /2026/);
});

test('drawFableCapTable (#6 + #68): follows global period filter like #plafond', () => {
  const createNode = tag => ({
    tag, className: '', textContent: '', dataset: {}, children: [],
    replaceChildren(...n) { this.children = [...n]; },
    append(...n) { this.children.push(...n); },
  });
  const prevDoc = globalThis.document;
  globalThis.document = { createElement: createNode };
  try {
    // Two Fable windows: one at the end of 2025, one at the end of the data (last Paris day: Nov 20, 2026)
    const windows = [
      { semaine: '2025-12-28', debutFenetre: '2025-12-28T10:00', statut: '', consomme: 4, plafond: null, sortie: null },
      { semaine: '2026-11-15', debutFenetre: '2026-11-15T10:00', statut: '', consomme: 6, plafond: 30, sortie: 9000 },
    ];
    const shownWeeks = period => {
      const tbody = createNode('tbody');
      drawFableCapTable(tbody, {
        period,
        lastDay: () => '2026-11-20',
        shortDay: (s, y) => shortDay(s, 'fr', y),
        parisDateTime: (d, y) => parisDateTime(d, 'fr', y),
        table: () => ({ status: 'ok', data: windows }),
        usd: v => `${v} $`,
        compact: v => String(v),
      });
      return tbody.children.map(row => row.dataset.key);
    };
    assert.deepEqual(shownWeeks('7'), ['2026-11-15T10:00']);
    assert.deepEqual(shownWeeks('2025'), ['2025-12-28T10:00']);
    assert.deepEqual(shownWeeks('tout'), ['2025-12-28T10:00', '2026-11-15T10:00']);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('charts: dash-skeleton removed as soon as status === "ok", even on an empty filtered period', () => {
  const createZone = () => {
    const classes = new Set(['cc-chart', 'dash-skeleton']);
    return {
      children: [],
      replaceChildren(...n) { this.children = [...n]; },
      classList: {
        remove: c => classes.delete(c),
        contains: c => classes.has(c),
      },
    };
  };
  const fableCard = { hidden: true };
  const legend = { hidden: false };
  const prevDoc = globalThis.document;
  globalThis.document = {
    getElementById: id => (id === 'plafondFable' ? fableCard : null),
    querySelectorAll: () => [legend],
  };
  try {
    // While the table is loading, the skeleton stays in place
    const fns = [
      drawCap, drawFableCap, drawSlopes, drawCap5h, drawRebuilds,
    ];
    for (const fn of fns) {
      const loading = createZone();
      fn(loading, {
        period: '7', lastDay: () => '2026-11-20',
        table: () => ({ status: 'loading', data: [] }),
      });
      assert.equal(loading.classList.contains('dash-skeleton'), true, `${fn.name} (loading)`);
    }

    // Loaded tables with old rows (outside the "7 d" window anchored at 2026-11-20)
    const oldTables = {
      plafondsHebdo: [{ semaine: '2025-12-28', consomme: 10, plafond: 50, sortie: 1000 }],
      plafondsFable: [{ semaine: '2025-12-28', debutFenetre: '2025-12-28T10:00', consomme: 4, plafond: 30 }],
      jours: [{ jour: '2025-12-28', cout: 5, jetons: 500, appels: 2 }],
      semaines: [{ debut: '2025-12-28', cout: 5, jetons: 500, appels: 2, opus55: 5, jopus55: 500 }],
      pentes: [{ debut: '2025-12-28T10:00', fin: '2025-12-28T18:00', plafond: 100, ecart: 10, heures: 8 }],
      plafonds5h: [{ moment: '2025-12-28T12:00', plafond: 20, sortie: 5000, etat: 'projete', pct: 50 }],
      contexte: [{ jour: '2025-12-28', tranche: '0-50k', appels: 4 }],
      projets: [{ jour: '2025-12-28', projet: 'conso-tokens', cout: 5, jetons: 500 }],
      modeles: [{ jour: '2025-12-28', modele: 'Opus 5.5', cout: 5, jetons: 500 }],
      reconstructions: [{ jour: '2025-12-28', fil: 'principal', cause: 'total', cout: 1, jetons: 100, nombre: 1 }],
    };
    const emptyCtx = {
      period: '7',
      lastDay: () => '2026-11-20',
      inTokens: () => false,
      field: () => 'cout',
      table: name => ({ status: 'ok', data: oldTables[name] ?? [] }),
    };
    for (const fn of fns) {
      const zone = createZone();
      fn(zone, emptyCtx);
      assert.equal(zone.classList.contains('dash-skeleton'), false, fn.name);
    }
    assert.equal(fableCard.hidden, false);
    assert.equal(legend.hidden, true);

    // Empty but loaded Fable table: card hidden and skeleton removed
    const noFableZone = createZone();
    drawFableCap(noFableZone, { ...emptyCtx, table: () => ({ status: 'ok', data: [] }) });
    assert.equal(noFableZone.classList.contains('dash-skeleton'), false);
    assert.equal(fableCard.hidden, true);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('dynamic time zone (#98): parameterized parisDateTime and 2 data-fuseau markers in index.html', () => {
  const instant = new Date('2026-01-01T03:30:00Z');
  assert.match(parisDateTime(instant, 'fr', true, 'Europe/Paris'), /2026/);
  assert.match(parisDateTime(instant, 'fr', true, 'America/New_York'), /2025/);
  assert.match(parisDateTime(instant, 'en', true, 'America/New_York'), /Dec 31, 2025/);

  // 2 <span data-fuseau>Europe/Paris</span> markers, no residual static mentions of Paris
  const markers = [...html.matchAll(/<span\s+data-fuseau>Europe\/Paris<\/span>/g)];
  assert.equal(markers.length, 2);
  assert.doesNotMatch(html, /heure de Paris|Paris time|Paris calendar|Paris daylight/);
  assert.equal(GLOSSARY.paris, undefined);
  assert.equal(GLOSSARY['prochain.heure'], undefined);
});

test('CSS and HTML (#101): #plafondFable, bilingual banner and etat.erreur / etat.absent keys', () => {
  // Single dynamic scroll-margin-top (--sticky-h) rule for all page anchors
  assert.match(css, /\.cc-contenu \[id\] \{ scroll-margin-top: calc\(var\(--sticky-h\) \+ 12px\); \}/);
  const mediaStart = css.indexOf('@media (max-width: 960px)');
  assert.ok(mediaStart >= 0, '@media (max-width: 960px) rule not found');
  const mediaBlock = css.slice(mediaStart, css.indexOf('@media (max-width: 520px)', mediaStart));
  assert.doesNotMatch(mediaBlock, /scroll-margin-top:\s*150px;/);
  assert.match(css, /\.cc-erreur-lot\s*\{/);
  assert.match(css, /\[data-absent\]\[data-erreur="1"\]::before/);

  // Error banner at the top of .cc-contenu, hidden by default, with bilingual Retry button
  const content = body.slice(body.indexOf('<main class="cc-contenu">'));
  assert.match(content, /<div class="cc-erreur-lot" role="alert" data-erreur-lot hidden>/);
  assert.match(content, /<span lang="fr">Impossible de charger les données exportées\.<\/span>/);
  assert.match(content, /<span lang="en">Unable to load exported\s+data\.<\/span>/);
  assert.match(content, /data-reessayer><span lang="fr">Réessayer<\/span><span lang="en">Retry<\/span><\/button>/);

  assert.deepEqual(GLOSSARY['etat.erreur'], {
    fr: 'Impossible de charger les données',
    en: 'Unable to load data',
  });
  assert.deepEqual(GLOSSARY['etat.absent'], {
    fr: 'Aucune donnée à afficher',
    en: 'No data to display',
  });
});

test('Intl cache (#101): glossary.js and app.js formatters cached per lang/timeZone with identical output', () => {
  const instant = new Date('2026-11-15T13:30:00Z');
  const prevLang = appState.lang;
  const OrigNf = Intl.NumberFormat;
  const OrigDtf = Intl.DateTimeFormat;
  let nfCount = 0;
  let dtfCount = 0;

  // Verify outputs and warm up each cache key before spying (test can run in isolation)
  assert.equal(LANGUAGES.fr.currency(12345), Number(12345).toLocaleString('fr-FR') + ' $');
  assert.equal(LANGUAGES.en.currency(12345), '$' + Number(12345).toLocaleString('en-US'));
  assert.equal(shortDay('2026-11-15', 'fr', false), '15 nov.');
  assert.equal(shortDay('2026-11-15', 'en', true), 'Nov 15, 2026');
  assert.match(longDay('2026-11-15', 'fr', true), /15 novembre 2026/);
  assert.equal(weekday('2026-11-15', 'fr', true), 'dim. 15 nov. 2026');
  assert.equal(shortMonth('2026-11', 'en', true), 'Nov 2026');
  assert.equal(longMonth('2026-11', 'fr'), 'Novembre 2026');
  assert.equal(longMonth('2026-11', 'en'), 'November 2026');
  assert.equal(shortDateUTC(instant, 'fr', true), '15 nov. 2026');
  assert.equal(shortDateUTC(instant, 'en', false), 'Nov 15');
  assert.equal(
    parisDateTime(instant, 'fr', true, 'Europe/Paris'),
    instant.toLocaleString('fr-FR', {
      timeZone: 'Europe/Paris', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    }),
  );

  const checkCtx = code => {
    appState.lang = code;
    const loc = LANGUAGES[code].locale;
    assert.equal(
      appCtx.usd(1234),
      new OrigNf(loc, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 })
        .format(1234),
    );
    assert.equal(
      appCtx.compact(1500),
      new OrigNf(loc, { notation: 'compact', maximumFractionDigits: 1 }).format(1500),
    );
    assert.equal(appCtx.int(12345), new OrigNf(loc).format(12345));
    assert.equal(appCtx.pct(0.42), new OrigNf(loc, { style: 'percent', maximumFractionDigits: 0 }).format(0.42));
  };

  try {
    checkCtx('fr');
    checkCtx('en');

    Intl.NumberFormat = function SpyNumberFormat(...args) {
      nfCount++;
      return new OrigNf(...args);
    };
    Intl.DateTimeFormat = function SpyDateTimeFormat(...args) {
      dtfCount++;
      return new OrigDtf(...args);
    };

    // Repeated calls on cached languages: zero new instantiations
    for (let i = 0; i < 3; i++) {
      LANGUAGES.fr.currency(1000 + i);
      LANGUAGES.en.currency(1000 + i);
      shortDay('2026-11-15', 'fr', false);
      shortDay('2026-11-15', 'en', true);
      longDay('2026-11-15', 'fr', true);
      weekday('2026-11-15', 'fr', true);
      shortMonth('2026-11', 'en', true);
      longMonth('2026-11', 'fr');
      shortDateUTC(instant, 'fr', true);
      parisDateTime(instant, 'fr', true, 'Europe/Paris');
      appState.lang = 'fr';
      appCtx.usd(500 + i);
      appCtx.compact(2500 + i);
      appCtx.int(99 + i);
      appCtx.pct(0.25);
      appState.lang = 'en';
      appCtx.usd(500 + i);
      appCtx.compact(2500 + i);
      appCtx.int(99 + i);
      appCtx.pct(0.25);
    }
    assert.equal(nfCount, 0, 'Intl.NumberFormat must not be recreated on repeated calls');
    assert.equal(dtfCount, 0, 'Intl.DateTimeFormat must not be recreated on repeated calls');

    // Unseen time zone: exactly 1 instantiation, then 0 on the second call
    const tokyo1 = parisDateTime(instant, 'en', true, 'Asia/Tokyo');
    const tokyo2 = parisDateTime(instant, 'en', true, 'Asia/Tokyo');
    assert.equal(tokyo1, tokyo2);
    assert.equal(dtfCount, 1);
  } finally {
    Intl.NumberFormat = OrigNf;
    Intl.DateTimeFormat = OrigDtf;
    appState.lang = prevLang;
  }
});

test('app.js (#101): error vs empty distinction, Retry banner, translation and race protection', async () => {
  const createEl = (tag = 'div', attrs = {}) => {
    const classes = new Set();
    const listeners = new Map();
    return {
      tag,
      hidden: Boolean(attrs.hidden),
      disabled: false,
      textContent: '',
      value: '',
      dataset: { ...(attrs.dataset ?? {}) },
      children: [],
      attrs: { ...attrs },
      classList: {
        add: c => classes.add(c),
        remove: c => classes.delete(c),
        toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
        contains: c => classes.has(c),
      },
      hasChildNodes() { return this.children.length > 0; },
      replaceChildren(...n) { this.children = [...n]; },
      append(...n) { this.children.push(...n); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      async click() {
        for (const fn of listeners.get('click') ?? []) await fn();
      },
      querySelector(sel) {
        if (sel === '[data-maj]') return this._updateBtn ?? null;
        return null;
      },
      querySelectorAll() { return []; },
    };
  };

  const prevDoc = globalThis.document;
  const prevD3 = globalThis.d3;
  const prevLang = appState.lang;
  const prevGrain = appState.grain;
  const prevLoaded = appState.loaded;
  const prevTables = appState.tables;
  const prevLastDay = appState.lastDay;
  const prevYears = appState.years;
  const prevConsoleErr = console.error;

  const root = createEl('div');
  const banner = createEl('div', { hidden: true });
  const retryBtn = createEl('button');
  const hoursZone = createEl('div', { dataset: { draw: 'vueHeures' } });
  hoursZone.classList.add('dash-skeleton');
  const typesZone = createEl('div', { dataset: { draw: 'vueTypes' } });
  typesZone.classList.add('dash-skeleton');
  const updateBtn = createEl('button');
  const updateErrStatus = createEl('span', { hidden: true, dataset: { majEtat: 'erreur' } });
  const updateOkStatus = createEl('span', { hidden: true, dataset: { majEtat: 'ok' } });
  const updateBlock = createEl('div', { hidden: true });
  updateBlock._updateBtn = updateBtn;
  updateBlock.querySelectorAll = sel => (sel === '[data-maj-etat]' ? [updateErrStatus, updateOkStatus] : []);

  const fakeDoc = {
    documentElement: { lang: 'fr' },
    head: { querySelector: sel => (sel.includes('conso-local-api') ? {} : null) },
    createElement: tag => createEl(tag),
    getElementById: () => null,
    querySelector(sel) {
      if (sel === '.cc') return root;
      if (sel === '.cc-maj') return updateBlock;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '[data-erreur-lot]') return [banner];
      if (sel === '[data-reessayer]') return [retryBtn];
      if (sel === '[data-draw="vueHeures"]') return [hoursZone];
      if (sel === '[data-draw="vueTypes"]') return [typesZone];
      if (sel === '[data-draw]') return [hoursZone, typesZone];
      if (sel === '[data-absent]') {
        return [hoursZone, typesZone].filter(el => el.dataset.absent !== undefined);
      }
      return [];
    },
  };

  globalThis.document = fakeDoc;
  globalThis.d3 = { sum: (arr, fn) => arr.reduce((s, r) => s + fn(r), 0) };
  console.error = () => {};
  try {
    setLang('fr');
    appState.lang = 'fr';
    appState.loaded = false;

    // 1) hasBatchError: empty batch or any errored table -> true; all ok even if empty -> false
    assert.equal(hasBatchError({}), true);
    assert.equal(hasBatchError({ jours: { status: 'error', data: [] } }), true);
    assert.equal(hasBatchError({ jours: { status: 'ok', data: [] }, types: { status: 'error', data: [] } }), true);
    assert.equal(hasBatchError({ jours: { status: 'ok', data: [] }, types: { status: 'ok', data: [] } }), false);

    // 2) Tables in 'error' status (e.g. missing export/ -> HTTP 404): banner visible, etat.erreur, button disabled
    let resolveErr;
    const errPromise = loadData({
      reload: false,
      loadBatchFn: () => new Promise(r => { resolveErr = r; }),
    });
    assert.equal(retryBtn.disabled, true, 'Retry must be disabled while loading');
    resolveErr({
      heures: { status: 'error', data: [] },
      details: { status: 'ok', data: [] },
      sessions: { status: 'ok', data: [] },
    });
    await errPromise;
    assert.equal(retryBtn.disabled, false);
    assert.equal(banner.hidden, false, 'banner must appear when at least one table errored');
    assert.equal(hoursZone.classList.contains('dash-skeleton'), false);
    assert.equal(hoursZone.dataset.erreur, '1');
    assert.equal(hoursZone.dataset.absent, 'Impossible de charger les données');
    assert.equal(typesZone.dataset.erreur, undefined);
    assert.equal(typesZone.dataset.absent, 'Aucune donnée à afficher');

    // 3) Language switch: applyLabels updates both etat.erreur and etat.absent without mixing them
    setLang('en');
    appState.lang = 'en';
    applyLabels();
    assert.equal(hoursZone.dataset.absent, 'Unable to load data');
    assert.equal(hoursZone.dataset.erreur, '1');
    assert.equal(typesZone.dataset.absent, 'No data to display');
    assert.equal(typesZone.dataset.erreur, undefined);
    setLang('fr');
    appState.lang = 'fr';

    // 4) Successful reload with ok but empty tables: banner hidden and no data-erreur left
    await loadData({
      reload: false,
      loadBatchFn: async () => ({
        jours: { status: 'ok', data: [] },
        details: { status: 'ok', data: [] },
        sessions: { status: 'ok', data: [] },
      }),
    });
    assert.equal(banner.hidden, true, 'banner must close when all tables are ok');
    assert.equal(hoursZone.dataset.erreur, undefined);
    assert.equal(hoursZone.dataset.absent, 'Aucune donnée à afficher');

    // 5) Race protection: slow response #1 must neither overwrite state nor clear refreshing from #2
    let resolveSlow;
    let resolveFast;
    const p1 = loadData({
      reload: false,
      loadBatchFn: () => new Promise(r => { resolveSlow = r; }),
    });
    const p2 = loadData({
      reload: true,
      loadBatchFn: () => new Promise(r => { resolveFast = r; }),
    });
    assert.equal(hoursZone.dataset.dashSourceState, 'refreshing');

    // #1 arrives while #2 is still in flight: ignored, refreshing intact
    resolveSlow({ jours: { status: 'ok', data: [{ jour: '2025-01-01', cout: 1 }] } });
    await p1;
    assert.equal(hoursZone.dataset.dashSourceState, 'refreshing');
    assert.notEqual(appState.lastDay, '2025-01-01');
    assert.equal(retryBtn.disabled, true);

    // #2 arrives with fresh data: state updated and refreshing cleared
    resolveFast({ jours: { status: 'ok', data: [{ jour: '2026-11-20', cout: 5 }] } });
    await p2;
    assert.equal(appState.lastDay, '2026-11-20');
    assert.equal(hoursZone.dataset.dashSourceState, undefined);
    assert.equal(retryBtn.disabled, false);

    // 6) Refresh race protection: clicking Refresh invalidates an in-flight initial load before runUpdate
    let resolveInit;
    let resolveUpdate;
    const pInit = loadData({
      reload: false,
      loadBatchFn: () => new Promise(r => { resolveInit = r; }),
    });
    bindUpdateButton({
      runUpdateFn: () => new Promise(r => { resolveUpdate = r; }),
      loadBatchFn: async () => ({
        jours: { status: 'ok', data: [{ jour: '2026-12-01', cout: 9 }] },
        details: { status: 'ok', data: [] },
        sessions: { status: 'ok', data: [] },
      }),
    });
    const pClickUpdate = updateBtn.click();
    assert.equal(retryBtn.disabled, true);

    // Initial load arrives during /api/update: stale and must not overwrite anything
    resolveInit({ jours: { status: 'ok', data: [{ jour: '2024-05-05', cout: 2 }] } });
    await pInit;
    assert.equal(appState.lastDay, '2026-11-20');

    resolveUpdate({ ok: true, status: 200, body: { ok: true, checks: 'OK' } });
    await pClickUpdate;
    assert.equal(appState.lastDay, '2026-12-01');
    assert.equal(banner.hidden, true);
    assert.equal(retryBtn.disabled, false);

    // 7) Exception during draw: drawOne shows etat.erreur
    const reply = { jour: '2026-12-01', heure: 9, appels: 1, cout: 1, jetons: 9 };
    appState.tables = { heures: { status: 'ok', data: [reply] } };
    globalThis.d3 = {
      sum: (arr, fn) => arr.reduce((s, r) => s + fn(r), 0),
      scaleBand() { throw new Error('simulated D3 failure'); },
    };
    drawOne('vueHeures');
    assert.equal(hoursZone.dataset.erreur, '1');
    assert.equal(hoursZone.dataset.absent, 'Impossible de charger les données');

    // 8) loadBatchFn() rejection on initial load: banner visible, etat.erreur and skeleton removed
    appState.loaded = false;
    hoursZone.classList.add('dash-skeleton');
    delete hoursZone.dataset.absent;
    delete hoursZone.dataset.erreur;
    await loadData({
      reload: false,
      loadBatchFn: async () => { throw new Error('network down'); },
    });
    assert.equal(appState.loaded, true);
    assert.equal(banner.hidden, false);
    assert.equal(retryBtn.disabled, false);
    assert.equal(hoursZone.classList.contains('dash-skeleton'), false);
    assert.equal(hoursZone.dataset.erreur, '1');
    assert.equal(hoursZone.dataset.absent, 'Impossible de charger les données');

    // 9) runUpdateFn() failure during in-flight initial load: does not stay stuck on dash-skeleton
    const failBtn = createEl('button');
    updateBlock._updateBtn = failBtn;
    appState.loaded = false;
    appState.lastDay = '';
    appState.tables = {};
    banner.hidden = true;
    hoursZone.classList.add('dash-skeleton');
    hoursZone.dataset.dashSourceState = 'refreshing';
    let resolveFailInit;
    const pFailInit = loadData({
      reload: false,
      loadBatchFn: () => new Promise(r => { resolveFailInit = r; }),
    });
    bindUpdateButton({
      runUpdateFn: async () => ({ ok: false, status: 500, body: { message: 'server failure' } }),
      loadBatchFn: async () => ({
        heures: { status: 'error', data: [] },
        details: { status: 'error', data: [] },
        sessions: { status: 'error', data: [] },
      }),
    });
    const pFailUpdate = failBtn.click();
    // Initial load arrives late: ignored
    resolveFailInit({ jours: { status: 'ok', data: [{ jour: '2024-01-01', cout: 1 }] } });
    await pFailInit;
    await pFailUpdate;
    assert.equal(appState.loaded, true);
    assert.equal(appState.lastDay, '');
    assert.equal(hoursZone.classList.contains('dash-skeleton'), false);
    assert.equal(hoursZone.dataset.dashSourceState, undefined);
    assert.equal(banner.hidden, false);
    assert.equal(hoursZone.dataset.erreur, '1');
    assert.equal(updateErrStatus.hidden, false);
    assert.equal(retryBtn.disabled, false);

    // 9b) runUpdateFn() rejection during in-flight initial load: also exits skeleton state
    const rejectBtn = createEl('button');
    updateBlock._updateBtn = rejectBtn;
    appState.loaded = false;
    banner.hidden = true;
    hoursZone.classList.add('dash-skeleton');
    bindUpdateButton({
      runUpdateFn: async () => { throw new Error('network down'); },
      loadBatchFn: async () => ({
        jours: { status: 'ok', data: [] },
        details: { status: 'ok', data: [] },
        sessions: { status: 'ok', data: [] },
      }),
    });
    await rejectBtn.click();
    assert.equal(appState.loaded, true);
    assert.equal(hoursZone.classList.contains('dash-skeleton'), false);
    assert.equal(banner.hidden, true);
    assert.equal(hoursZone.dataset.erreur, undefined);
    assert.equal(hoursZone.dataset.absent, 'Aucune donnée à afficher');

    // 10) Twin case: runUpdateFn() ok but reload all errored while !state.loaded
    const reloadFailBtn = createEl('button');
    updateBlock._updateBtn = reloadFailBtn;
    appState.loaded = false;
    banner.hidden = true;
    hoursZone.classList.add('dash-skeleton');
    bindUpdateButton({
      runUpdateFn: async () => ({ ok: true, status: 200, body: { ok: true, checks: 'OK' } }),
      loadBatchFn: async () => ({
        heures: { status: 'error', data: [] },
        details: { status: 'error', data: [] },
        sessions: { status: 'error', data: [] },
      }),
    });
    await reloadFailBtn.click();
    assert.equal(appState.loaded, true);
    assert.equal(hoursZone.classList.contains('dash-skeleton'), false);
    assert.equal(banner.hidden, false);
    assert.equal(hoursZone.dataset.erreur, '1');
    assert.equal(updateErrStatus.hidden, false);
    assert.equal(updateOkStatus.hidden, true);
  } finally {
    console.error = prevConsoleErr;
    globalThis.d3 = prevD3;
    globalThis.document = prevDoc;
    appState.lang = prevLang;
    appState.grain = prevGrain;
    appState.loaded = prevLoaded;
    appState.tables = prevTables;
    appState.lastDay = prevLastDay;
    appState.years = prevYears;
    setLang('fr');
  }
});

test('#121: compact sticky bar, single global unit toggle and two Refresh buttons', async () => {
  // 1) One [data-unite] group (dollars | tokens) on the whole page, in .cc-topbar-ctrl (0 in main/aside)
  const unitButtons = [...body.matchAll(/data-unite="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(unitButtons, ['usd', 'jetons']);
  const contentArea = body.slice(body.indexOf('<main class="cc-contenu">'));
  assert.doesNotMatch(contentArea, /data-unite="/, 'no data-unite toggle in <main class="cc-contenu">');
  assert.match(contentArea, /en dollars\s+seulement/);
  assert.match(contentArea, /in dollars\s+only/);

  // 2) Settings (#langues + theme) in .cc-sidebar-entete/.cc-prefs; filters + compact [data-maj] in topbar
  const sidebarArea = body.slice(body.indexOf('<aside class="cc-sidebar">'), body.indexOf('</aside>'));
  const topbarCtrl = body.slice(body.indexOf('<div class="cc-topbar-ctrl">'), body.indexOf('</header>'));
  assert.match(sidebarArea, /<div class="cc-sidebar-entete">/);
  assert.match(sidebarArea, /<div class="cc-prefs">/);
  assert.ok(sidebarArea.includes('id="langues"'));
  assert.equal([...sidebarArea.matchAll(/data-theme-choix="/g)].length, 3);
  assert.doesNotMatch(body, /data-(theme|anonyme)-toggle/, 'single location for these settings');
  assert.doesNotMatch(sidebarArea, /data-unite="/);
  assert.equal([...topbarCtrl.matchAll(/data-unite="/g)].length, 2);
  assert.ok(!topbarCtrl.includes('id="langues"'));
  assert.ok(!topbarCtrl.includes('data-theme-choix'));
  assert.match(topbarCtrl, /class="cc-btn cc-btn-accent cc-maj-compact"[^>]*data-maj[^>]*data-t-aria="maj\.aria"/);
  assert.equal([...body.matchAll(/\bdata-maj(?![-\w])/g)].length, 2);
  assert.equal(GLOSSARY['maj.aria']?.en, 'Refresh');
  assert.match(contentArea, /class="cc-num cc-hide-narrow"><span lang="fr">Hors PC<\/span>/);

  // 3) CSS: --sticky-h, --ctrl-h, flexbox/contents below 960 px, z-index: 1 on th, prefers-reduced-motion
  assert.match(css, /--sticky-h:\s*76px;/);
  assert.match(css, /--ctrl-h:\s*45px;/);
  assert.match(css, /\.cc-sidebar-entete\s*\{\s*display:\s*contents;\s*\}/);
  assert.match(css, /\.cc-prefs\s*\{[^}]*order:\s*3;/s);
  assert.match(css, /\.cc th\s*\{[^}]*z-index:\s*1;/s);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*html\s*\{\s*scroll-behavior:\s*auto;\s*\}/s);
  const block960 = css.slice(css.indexOf('@media (max-width: 960px)'), css.indexOf('@media (max-width: 520px)'));
  assert.match(block960, /\.cc\s*\{\s*display:\s*flex;\s*flex-direction:\s*column;\s*\}/);
  assert.match(block960, /\.cc-sidebar,\s*\.cc-main,\s*\.cc-topbar\s*\{\s*display:\s*contents;\s*\}/);
  assert.match(block960, /\.cc-topbar-ctrl\s*\{[^}]*position:\s*sticky;\s*top:\s*0;/s);
  assert.match(block960, /\.cc-nav\s*\{[^}]*position:\s*sticky;\s*top:\s*var\(--ctrl-h\);/s);
  assert.match(block960, /\.cc-maj \.cc-maj-btn\s*\{\s*display:\s*none;\s*\}/);
  assert.match(block960, /\.cc-maj:not\(\[data-maj-actif\]\)\s*\{\s*display:\s*none;\s*\}/);

  // 4) Changing period redraws all shared blocks and Claude-specific ones
  for (const name of ['vueCles', 'vueTendances', 'vueSessions', 'chPlafond', 'chReconstr']) {
    assert.ok(PERIOD_DRAWS.includes(name), `${name} must be in PERIOD_DRAWS`);
  }

  const createNode = (attrs = {}) => {
    const listeners = new Map();
    return {
      hidden: Boolean(attrs.hidden),
      disabled: false,
      className: '',
      textContent: '',
      value: '',
      dataset: { ...(attrs.dataset ?? {}) },
      children: [],
      attrs: { ...attrs },
      replaceChildren(...n) { this.children = [...n]; },
      append(...n) { this.children.push(...n); },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      async click() {
        for (const fn of listeners.get('click') ?? []) await fn();
      },
      querySelector(sel) {
        if (sel === '[data-maj]') return this._updateBtn ?? null;
        return null;
      },
      querySelectorAll() { return []; },
    };
  };

  const prevDoc = globalThis.document;
  const prevLang = appState.lang;
  const prevUnit = appState.unit;
  const prevPeriod = appState.period;
  const prevLoaded = appState.loaded;
  const prevTables = appState.tables;
  const prevLastDay = appState.lastDay;
  const prevYears = appState.years;

  const fullBtn = createNode({ hidden: true });
  const compactBtn = createNode({ hidden: true });
  const refreshHint = createNode({ hidden: true });
  const updateBlock = createNode({ hidden: true });
  updateBlock._updateBtn = fullBtn;
  assert.equal((body.match(/data-maj-texte\s+hidden/g) ?? []).length, 2, 'detail-absent Refresh hints hidden on disk');

  globalThis.document = {
    documentElement: { lang: 'fr' },
    head: { querySelector: sel => (sel.includes('conso-local-api') ? {} : null) },
    createElement: () => createNode(),
    querySelector: sel => (sel === '.cc-maj' ? updateBlock : null),
    querySelectorAll(sel) {
      if (sel === '[data-maj]') return [compactBtn, fullBtn];
      if (sel === '[data-maj-texte]') return [refreshHint];
      return [];
    },
  };

  try {
    setLang('en');
    appState.lang = 'en';
    appState.unit = 'usd';
    appState.loaded = true;
    appState.lastDay = '2026-11-20';
    appState.years = ['2025', '2026'];
    appState.tables = {
      jours: { status: 'ok', data: [{ jour: '2026-11-20', cout: 1 }] },
      details: { status: 'ok', data: [] },
      sessions: { status: 'ok', data: [] },
    };

    // Synchronization of both [data-maj] buttons (full + compact) and [data-maj-texte] Refresh wording
    let resolve;
    let nextUpdate = () => new Promise(r => { resolve = r; });
    bindUpdateButton({
      runUpdateFn: () => nextUpdate(),
      loadBatchFn: async () => appState.tables,
    });
    assert.equal(updateBlock.hidden, false);
    assert.equal(updateBlock.dataset.majActif, undefined);
    assert.equal(compactBtn.hidden, false);
    assert.equal(fullBtn.hidden, false);
    assert.equal(refreshHint.hidden, false);
    const pUpdate = compactBtn.click();
    assert.equal(updateBlock.dataset.majActif, '1');
    assert.equal(compactBtn.disabled, true);
    assert.equal(fullBtn.disabled, true);
    assert.equal(compactBtn.dataset.chargement, 'true');
    assert.equal(fullBtn.dataset.chargement, 'true');
    resolve({ ok: true, status: 200, body: { ok: true, checks: 'OK' } });
    await pUpdate;
    assert.equal(compactBtn.disabled, false);
    assert.equal(fullBtn.disabled, false);
    assert.equal(compactBtn.dataset.chargement, undefined);
    assert.equal(fullBtn.dataset.chargement, undefined);
    assert.equal(updateBlock.dataset.majActif, undefined, 'clean refresh collapses .cc-maj on mobile');

    // Warning or error keeps data-maj-actif="1" so mobile users see the diagnostic, then clears on clean retry
    let resolveWarn;
    nextUpdate = () => new Promise(r => { resolveWarn = r; });
    const pWarn = compactBtn.click();
    assert.equal(updateBlock.dataset.majActif, '1');
    resolveWarn({ ok: true, status: 200, body: { ok: true, checks: '1 to verify', checksDetails: ['gap'] } });
    await pWarn;
    assert.equal(updateBlock.dataset.majActif, '1', 'check warnings stay visible on mobile');

    nextUpdate = async () => ({ ok: false, status: 500, body: { message: 'boom' } });
    await compactBtn.click();
    assert.equal(updateBlock.dataset.majActif, '1', 'refresh error stays visible on mobile');

    nextUpdate = async () => ({ ok: true, status: 200, body: { ok: true, checks: 'OK' } });
    await compactBtn.click();
    assert.equal(updateBlock.dataset.majActif, undefined, 'next clean refresh collapses .cc-maj again');
  } finally {
    globalThis.document = prevDoc;
    appState.lang = prevLang;
    appState.unit = prevUnit;
    appState.period = prevPeriod;
    appState.loaded = prevLoaded;
    appState.tables = prevTables;
    appState.lastDay = prevLastDay;
    appState.years = prevYears;
    setLang('fr');
  }
});

test('#104: custom date range Dates..., collapsible panel, custom markers, FR <-> EN', () => {
  // 1) HTML structure: [data-periode-dates] button in .cc-topbar-ctrl, panel direct child of .cc-topbar
  const ctrlEnd = body.indexOf('</div>', body.indexOf('<div class="cc-topbar-ctrl">'));
  const headerEnd = body.indexOf('</header>');
  const ctrlArea = body.slice(body.indexOf('<div class="cc-topbar-ctrl">'), ctrlEnd);
  const afterCtrl = body.slice(ctrlEnd, headerEnd);
  assert.match(ctrlArea, /data-periode-dates\s+aria-pressed="false"\s+aria-expanded="false"/);
  assert.match(ctrlArea, /<span lang="fr">Dates…<\/span><span lang="en">Dates…<\/span>/);
  assert.match(ctrlArea, /data-dates-libelle hidden/);
  assert.match(afterCtrl, /<div class="cc-dates-panneau" data-dates-panneau role="group" data-t-aria="dates\.aria"/);
  assert.match(afterCtrl, /type="date" class="cc-date-input" data-date-debut data-t-aria="date\.debut\.aria"/);
  assert.match(afterCtrl, /type="date" class="cc-date-input" data-date-fin data-t-aria="date\.fin\.aria"/);
  assert.match(afterCtrl, /data-dates-ok><span lang="fr">OK<\/span><span lang="en">OK<\/span><\/button>/);
  assert.doesNotMatch(afterCtrl, /\bmin=|\bmax=/, 'no blocking min/max on date inputs');

  // Single [data-per="perso"] slot: rebuilds sentence; elsewhere the summary gives the dates
  assert.equal([...body.matchAll(/data-per="perso"/g)].length, 1);
  assert.equal([...body.matchAll(/data-per-perso-long/g)].length, 1);

  // CSS: --barre-ctrl-h, nowrap on button and sticky panel below 960 px
  assert.match(css, /--barre-ctrl-h:\s*45px;/);
  assert.match(css, /\.cc-seg button\[data-periode-dates\]\s*\{\s*white-space:\s*nowrap;\s*\}/);
  const block960 = css.slice(css.indexOf('@media (max-width: 960px)'), css.indexOf('@media (max-width: 520px)'));
  assert.match(
    block960,
    /\.cc-dates-panneau\s*\{[^}]*order:\s*4;[^}]*position:\s*sticky;[^}]*top:\s*var\(--barre-ctrl-h\);/s,
  );

  // 2) Short and sentence formatters (no trailing abbreviation dot before a sentence period)
  assert.equal(formatShortRange('2026-11-10', '2026-11-18', 'fr', '2026-11-20'), '10 nov. → 18 nov.');
  assert.equal(formatShortRange('2026-11-10', '2026-11-18', 'en', '2026-11-20'), 'Nov 10 → Nov 18');
  assert.equal(formatShortRange('2026-11-15', '2026-11-15', 'fr', '2026-11-20'), '15 nov.');
  assert.equal(formatShortRange('2026-11-15', '2026-11-15', 'en', '2026-11-20'), 'Nov 15');
  assert.equal(formatShortRange('2025-12-28', '2026-01-03', 'fr', '2026-11-20'), '28 déc. 2025 → 3 janv. 2026');
  assert.equal(formatShortRange('2025-11-15', '2025-11-15', 'en', '2026-11-20'), 'Nov 15, 2025');

  assert.equal(formatPhraseRange('2026-11-10', '2026-11-18', 'fr', '2026-11-20'), 'du 10 novembre au 18 novembre');
  assert.equal(formatPhraseRange('2026-11-10', '2026-11-18', 'en', '2026-11-20'), 'from November 10 to November 18');
  assert.equal(formatPhraseRange('2026-11-15', '2026-11-15', 'fr', '2026-11-20'), 'le 15 novembre');
  assert.equal(formatPhraseRange('2026-11-15', '2026-11-15', 'en', '2026-11-20'), 'on November 15');
  assert.equal(
    formatPhraseRange('2025-12-28', '2026-01-03', 'fr', '2026-11-20'),
    'du 28 décembre 2025 au 3 janvier 2026',
  );
  assert.equal(
    formatPhraseRange('2025-12-28', '2026-01-03', 'en', '2026-11-20'),
    'from December 28, 2025 to January 3, 2026',
  );
  assert.doesNotMatch(formatPhraseRange('2026-11-10', '2026-11-18', 'fr', '2026-11-20'), /\.$/);

  // 3) Panel interactions, FR <-> EN switch on custom range
  const createEl = (attrs = {}) => {
    const listeners = new Map();
    const el = {
      hidden: Boolean(attrs.hidden),
      value: attrs.value ?? '',
      textContent: '',
      focusCount: 0,
      dataset: { ...(attrs.dataset ?? {}) },
      attrs: { ...attrs },
      children: [],
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      focus() { this.focusCount++; },
      contains(target) { return target === this || this.children.includes(target); },
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      trigger(type, ev = {}) {
        for (const fn of listeners.get(type) ?? []) fn({ preventDefault() {}, ...ev });
      },
      querySelector(sel) { return this._sub?.[sel] ?? null; },
      querySelectorAll() { return []; },
    };
    return el;
  };

  const prevDoc = globalThis.document;
  const prevLang = appState.lang;
  const prevPeriod = appState.period;
  const prevLoaded = appState.loaded;
  const prevTables = appState.tables;
  const prevFirst = appState.firstDay;
  const prevLast = appState.lastDay;

  const defaultSpan = createEl();
  const labelSpan = createEl({ hidden: true });
  const datesBtn = createEl({ 'aria-pressed': 'false', 'aria-expanded': 'false' });
  datesBtn._sub = { '[data-dates-defaut]': defaultSpan, '[data-dates-libelle]': labelSpan };
  datesBtn.children = [defaultSpan, labelSpan];

  const startInput = createEl();
  const endInput = createEl();
  const okBtn = createEl();
  const panel = createEl({ hidden: true });
  panel._sub = { '[data-date-debut]': startInput, '[data-date-fin]': endInput, '[data-dates-ok]': okBtn };
  panel.children = [startInput, endInput, okBtn];

  const per90 = createEl({ dataset: { per: '90' } });
  const perCustom = createEl({ hidden: true, dataset: { per: 'perso' } });
  const customShortSpan = createEl();
  const customLongSpan = createEl();
  const docListeners = new Map();

  globalThis.document = {
    documentElement: { lang: 'fr' },
    querySelector(sel) {
      if (sel === '[data-periode-dates]') return datesBtn;
      if (sel === '[data-dates-panneau]') return panel;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '[data-periode-dates]') return [datesBtn];
      if (sel === '[data-per]') return [per90, perCustom];
      if (sel === '[data-per-perso]') return [customShortSpan];
      if (sel === '[data-per-perso-long]') return [customLongSpan];
      return [];
    },
    addEventListener(type, fn) {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
  };

  try {
    setLang('fr');
    appState.lang = 'fr';
    appState.loaded = true;
    appState.firstDay = '2026-10-01';
    appState.lastDay = '2026-11-20';
    appState.period = 'tout';
    appState.tables = {};

    bindDatePanel();

    // Opening on 'tout': prefills [firstDay, lastDay] and focuses start input
    datesBtn.trigger('click');
    assert.equal(panel.hidden, false);
    assert.equal(datesBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(startInput.value, '2026-10-01');
    assert.equal(endInput.value, '2026-11-20');
    assert.equal(startInput.focusCount, 1);

    // Moving start past end: advances end and applies live without closing the panel
    endInput.value = '2026-11-10';
    startInput.value = '2026-11-12';
    startInput.trigger('change');
    assert.equal(endInput.value, '2026-11-12');
    assert.equal(appState.period, '2026-11-12..2026-11-12');
    assert.equal(panel.hidden, false);

    // Moving end before start: pulls start back and applies live without closing
    endInput.value = '2026-11-11';
    endInput.trigger('change');
    assert.equal(startInput.value, '2026-11-11');
    assert.equal(appState.period, '2026-11-11..2026-11-11');
    assert.equal(panel.hidden, false);

    // Adjusting start then end: applies the full range
    startInput.value = '2026-11-12';
    startInput.trigger('change');
    endInput.value = '2026-11-15';
    endInput.trigger('change');
    assert.equal(appState.period, '2026-11-12..2026-11-15');

    // Clicking OK: collapses panel, restores focus to Dates..., keeps short label and custom markers visible
    okBtn.trigger('click');
    assert.equal(panel.hidden, true);
    assert.equal(datesBtn.focusCount, 1);
    assert.equal(datesBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(datesBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(defaultSpan.hidden, true);
    assert.equal(labelSpan.hidden, false);
    assert.equal(labelSpan.textContent, '12 nov. → 15 nov.');
    assert.equal(per90.hidden, true);
    assert.equal(perCustom.hidden, false);
    assert.equal(customShortSpan.textContent, '12 nov. → 15 nov.');
    assert.equal(customLongSpan.textContent, 'du 12 novembre au 15 novembre');

    // Language switch FR -> EN: button label, tiles and sentences update immediately
    applyLanguage('en');
    assert.equal(labelSpan.textContent, 'Nov 12 → Nov 15');
    assert.equal(customShortSpan.textContent, 'Nov 12 → Nov 15');
    assert.equal(customLongSpan.textContent, 'from November 12 to November 15');

    // Reopening then pressing Enter in end input: applies new range, collapses and restores focus
    datesBtn.trigger('click');
    assert.equal(panel.hidden, false);
    endInput.value = '2026-11-16';
    endInput.trigger('keydown', { key: 'Enter' });
    assert.equal(appState.period, '2026-11-12..2026-11-16');
    assert.equal(panel.hidden, true);
    assert.equal(datesBtn.focusCount, 2);

    // Reopening then Escape: collapses and restores focus to button without changing period
    datesBtn.trigger('click');
    assert.equal(panel.hidden, false);
    for (const fn of docListeners.get('keydown') ?? []) fn({ key: 'Escape' });
    assert.equal(panel.hidden, true);
    assert.equal(datesBtn.focusCount, 3);

    // Reopening then outside click: collapses panel without stealing focus back
    datesBtn.trigger('click');
    assert.equal(panel.hidden, false);
    for (const fn of docListeners.get('click') ?? []) fn({ target: per90 });
    assert.equal(panel.hidden, true);
    assert.equal(datesBtn.focusCount, 3);

    // Reopening then picking a fixed preset: collapses panel without stealing focus and deactivates Dates...
    datesBtn.trigger('click');
    selectPeriod('90', { save: false });
    assert.equal(panel.hidden, true);
    assert.equal(datesBtn.focusCount, 3);
    assert.equal(datesBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(defaultSpan.hidden, false);
    assert.equal(labelSpan.hidden, true);
    assert.equal(per90.hidden, false);
    assert.equal(perCustom.hidden, true);
  } finally {
    globalThis.document = prevDoc;
    appState.lang = prevLang;
    appState.period = prevPeriod;
    appState.loaded = prevLoaded;
    appState.tables = prevTables;
    appState.firstDay = prevFirst;
    appState.lastDay = prevLast;
    setLang('fr');
  }
});

test('#103: filterSessions, Subagents column and #sessions toolbar', () => {
  // 1) HTML and CSS structure: subagents column, toolbar without hardcoded placeholder
  const sessionsArea = body.slice(body.indexOf('<section class="cc-card" id="sessions"'));
  assert.match(sessionsArea, /data-field="appels"[\s\S]*data-field="partSousAgents"[^>]*class="cc-num cc-vue-large"/);
  assert.match(sessionsArea, /class="cc-sessions-outils"/);
  assert.match(sessionsArea, /data-sessions-recherche[^>]*data-t-aria="sessions\.recherche\.aria"/);
  assert.doesNotMatch(sessionsArea, /\bplaceholder="/, 'placeholder must be set by applyLabels()');
  assert.match(sessionsArea, /data-sessions-projet[^>]*data-t-aria="sessions\.projet\.aria"/);
  assert.match(sessionsArea, /data-sessions-modele[^>]*data-t-aria="sessions\.modele\.aria"/);
  assert.match(sessionsArea, /data-sessions-compte/);
  assert.match(
    sessionsArea,
    /data-sessions-reset\s+hidden><span lang="fr">Effacer<\/span><span lang="en">Clear<\/span>/,
  );

  // Heading says which sessions are kept, in each unit and language
  const title = sessionsArea.slice(0, sessionsArea.indexOf('</h2>')).replace(/\s+/g, ' ');
  for (const [cls, lang, text] of [
    ['cc-usd', 'fr', 'Les 30 sessions les plus coûteuses'], ['cc-usd', 'en', 'The 30 costliest sessions'],
    ['cc-jet', 'fr', 'Les 30 sessions avec le plus de jetons'],
    ['cc-jet', 'en', 'The 30 sessions with the most tokens'],
  ]) assert.ok(title.includes(`<span class="${cls}" lang="${lang}">${text}</span>`), text);
  assert.doesNotMatch(sessionsArea, /30 retenues|30 kept/);

  // 2) filterSessions: filters BEFORE cutting to top 30, sorts sousAgents, keeps absent selection
  const thirtyFive = Array.from({ length: 35 }, (_, i) => ({
    session: `sess-${String(i).padStart(2, '0')}`,
    projet: i === 34 ? 'projet-cible' : 'projet-commun',
    jourFin: '2026-11-20',
    debut: `2026-11-20 ${String(i % 24).padStart(2, '0')}:00`,
    modele: i === 34 ? 'Haiku 5.5' : 'Opus 5.5',
    appels: 10 + i,
    sousAgents: i === 34 ? 42000 : i * 100,
    ctxMax: 50000,
    cout: 100 - i,
    jetons: 100000 - i * 1000,
  }));
  const unfiltered = filterSessions(thirtyFive, {
    period: 'tout', lastDay: '2026-11-20',
    filter: { text: '', project: '', model: '' }, sort: { field: 'cout', dir: -1 },
  });
  assert.equal(unfiltered.displayed.length, 30);
  assert.equal(unfiltered.filteredTotal, 35);
  assert.equal(unfiltered.periodTotal, 35);
  assert.equal(unfiltered.filterActive, false);
  assert.deepEqual(unfiltered.projects, ['projet-cible', 'projet-commun']);
  assert.deepEqual(unfiltered.models, ['Haiku 5.5', 'Opus 5.5']);
  assert.ok(!unfiltered.displayed.some(s => s.session === 'sess-34'));

  // In tokens: top 30 largest by tokens, ties broken on other unit; sort still follows clicked column
  const reversed = thirtyFive.map((s, i) => ({ ...s, jetons: i < 10 ? 5000 : 1000 * i }));
  const keep = (unitField, field, filter = {}) => filterSessions(reversed, {
    period: 'tout', lastDay: '2026-11-20', filter, sort: { field, dir: -1 }, keep: unitField,
  }).displayed.map(s => Number(s.session.slice(5)));
  const range = (start, n) => Array.from({ length: n }, (_, i) => start + i);
  assert.deepEqual(keep('cout', 'cout'), range(0, 30));
  assert.deepEqual(keep('jetons', 'jetons'), [...range(10, 25).reverse(), ...range(0, 5)]);
  assert.deepEqual(keep('jetons', 'cout'), [...range(0, 5), ...range(10, 25)]);
  assert.deepEqual(keep('jetons', 'jetons', { model: 'Haiku 5.5' }), [34]);
  // Unknown tokens: excluded from top 30 while 30 sessions have known counts, even if costlier
  const unknown = thirtyFive.map((s, i) => ({ ...s, jetons: i < 5 ? null : 10 }));
  const kept = filterSessions(unknown, { period: 'tout', lastDay: '2026-11-20', keep: 'jetons' });
  assert.deepEqual(kept.displayed.map(s => Number(s.session.slice(5))), range(5, 30));

  // Session 34 outside global top 30 but found when filtering by folder or text
  const byProject = filterSessions(thirtyFive, {
    period: 'tout', lastDay: '2026-11-20',
    filter: { text: '', project: 'projet-cible', model: '' }, sort: { field: 'cout', dir: -1 },
  });
  assert.deepEqual(byProject.displayed.map(s => s.session), ['sess-34']);
  assert.equal(byProject.filteredTotal, 1);
  assert.equal(byProject.filterActive, true);

  const byText = filterSessions(thirtyFive, {
    period: 'tout', lastDay: '2026-11-20',
    filter: { text: 'HAIKU', project: '', model: '' }, sort: { field: 'cout', dir: -1 },
  });
  assert.deepEqual(byText.displayed.map(s => s.session), ['sess-34']);

  // Numeric descending sort on sousAgents
  const sortSub = filterSessions(thirtyFive.slice(32), {
    period: 'tout', lastDay: '2026-11-20',
    filter: { text: '', project: '', model: '' }, sort: { field: 'sousAgents', dir: -1 },
  });
  assert.deepEqual(sortSub.displayed.map(s => s.session), ['sess-34', 'sess-33', 'sess-32']);

  // Selection absent from period kept in projects/models so user sees 0 and can clear it
  const missingSel = filterSessions(thirtyFive.slice(0, 2), {
    period: 'tout', lastDay: '2026-11-20',
    filter: { text: '', project: 'ancien-dossier', model: 'Ancien Modèle' },
  });
  assert.equal(missingSel.displayed.length, 0);
  assert.ok(missingSel.projects.includes('ancien-dossier'));
  assert.ok(missingSel.models.includes('Ancien Modèle'));

  // formatSessionsCount FR / EN
  const intCtx = { int: v => String(v) };
  setLang('fr');
  assert.equal(formatSessionsCount(unfiltered, intCtx), '30 / 35 sessions');
  assert.equal(formatSessionsCount(byProject, intCtx), '1 / 35 sessions');
  assert.equal(formatSessionsCount(missingSel, intCtx), '0 / 2 sessions');
  setLang('en');
  assert.equal(formatSessionsCount({
    displayed: [{}], filteredTotal: 1, periodTotal: 1, filterActive: false,
  }, intCtx), '1 session');
  setLang('fr');
});

test('#65: deterministic anonymous mode (numbers, sorting and search)', () => {
  // 1) HTML & CSS structure of #65 controls
  const prefsArea = body.slice(body.indexOf('<div class="cc-prefs">'), body.indexOf('<nav'));
  assert.deepEqual([...prefsArea.matchAll(/data-anonyme="(\d)"/g)].map(m => m[1]), ['0', '1']);
  assert.match(prefsArea, /data-t-aria="anonyme\.aria"/);
  for (const target of ['plafond', 'plafondFable', 'sessions']) {
    assert.match(body, new RegExp(`data-csv="${target}"`), `CSV button ${target}`);
  }

  // 2) buildFolderAnonymity: sort cost desc, tokens desc, binary name; Cowork/scratch included; sessions fallback
  const ranks = buildFolderAnonymity({
    projets: {
      status: 'ok',
      data: [
        { jour: '2026-10-01', projet: 'Cowork', cout: 50, jetons: 1000 },
        { jour: '2026-11-20', projet: 'client-secret-b', cout: 20, jetons: 5000 },
        { jour: '2026-11-20', projet: 'client-secret-a', cout: 20, jetons: 5000 },
        { jour: '2026-11-20', projet: 'Claude Desktop (scratch)', cout: 20, jetons: 9000 },
        { jour: '2026-11-19', projet: 'Cowork', cout: 10, jetons: 200 },
      ],
    },
    sessions: {
      status: 'ok',
      data: [
        // Already in projets: must not be counted twice (otherwise client-secret-b would pass Cowork)
        { session: 's1', projet: 'client-secret-b', cout: 999, jetons: 999999 },
        // Present only in sessions: picked up as fallback
        { session: 's2', projet: 'uniquement-sessions', cout: 5, jetons: 100 },
      ],
    },
  });
  assert.deepEqual([...ranks.entries()], [
    ['Cowork', 1],
    ['Claude Desktop (scratch)', 2],
    ['client-secret-a', 3],
    ['client-secret-b', 4],
    ['uniquement-sessions', 5],
  ]);

  // 3) Natural numeric sorting (Dossier 1..11) + leak-free search in anonymous mode
  const elevenFolders = Array.from({ length: 11 }, (_, i) => ({
    session: `s-${i + 1}`,
    projet: `secret-nom-${String(i + 1).padStart(2, '0')}`,
    jourFin: '2026-11-20',
    debut: '2026-11-20 10:00',
    modele: 'Opus 5.5',
    appels: 2,
    sousAgents: 0,
    ctxMax: 10000,
    cout: 100 - i,
    jetons: 1000,
  }));
  const elevenMap = buildFolderAnonymity({ sessions: { status: 'ok', data: elevenFolders } });
  const anonName = p => `Dossier ${elevenMap.get(p)}`;
  const numSort = filterSessions(elevenFolders, {
    period: 'tout', lastDay: '2026-11-20',
    sort: { field: 'projet', dir: 1 }, locale: 'fr-FR', folderName: anonName,
  });
  assert.deepEqual(
    numSort.projects.map(anonName),
    ['Dossier 1', 'Dossier 2', 'Dossier 3', 'Dossier 4', 'Dossier 5', 'Dossier 6',
      'Dossier 7', 'Dossier 8', 'Dossier 9', 'Dossier 10', 'Dossier 11'],
  );
  assert.deepEqual(
    numSort.displayed.slice(0, 3).map(r => anonName(r.projet)),
    ['Dossier 1', 'Dossier 2', 'Dossier 3'],
  );
  assert.equal(anonName(numSort.displayed[9].projet), 'Dossier 10');

  // Searching the masked real name -> 0 results; searching "dossier 2" -> matches only Dossier 2
  const searchLeak = filterSessions(elevenFolders, {
    period: 'tout', lastDay: '2026-11-20',
    filter: { text: 'secret-nom-02' }, locale: 'fr-FR', folderName: anonName,
  });
  assert.equal(searchLeak.displayed.length, 0);
  const anonSearch = filterSessions(elevenFolders, {
    period: 'tout', lastDay: '2026-11-20',
    filter: { text: 'dossier 2' }, locale: 'fr-FR', folderName: anonName,
  });
  assert.deepEqual(anonSearch.displayed.map(r => r.session), ['s-2']);
});

test('#65: CSV formula neutralization, RFC 4180 encoding, full CSV builders and download', () => {
  // 1) neutralizeCsvFormula: dangerous prefixes (with/without spaces/NBSP) + preserving finite numbers
  assert.equal(neutralizeCsvFormula('=CMD()'), "'=CMD()");
  assert.equal(neutralizeCsvFormula('+1+1'), "'+1+1");
  assert.equal(neutralizeCsvFormula('-2+3'), "'-2+3");
  assert.equal(neutralizeCsvFormula('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(neutralizeCsvFormula('  =1+1'), "'  =1+1");
  assert.equal(neutralizeCsvFormula('\u00A0@A1'), "'\u00A0@A1");
  assert.equal(neutralizeCsvFormula('\t=1'), "'\t=1");
  assert.equal(neutralizeCsvFormula('\r=1'), "'\r=1");
  assert.equal(neutralizeCsvFormula('\ttexte'), "'\ttexte");
  assert.equal(neutralizeCsvFormula(-5), '-5');
  assert.equal(neutralizeCsvFormula(0), '0');
  assert.equal(neutralizeCsvFormula(182.45), '182.45');
  assert.equal(neutralizeCsvFormula(null), '');
  assert.equal(neutralizeCsvFormula(undefined), '');
  assert.equal(neutralizeCsvFormula(NaN), '');
  assert.equal(neutralizeCsvFormula(Infinity), '');
  assert.equal(neutralizeCsvFormula('conso-tokens'), 'conso-tokens');

  // 2) csvCell & encodeCsv: RFC 4180 (comma, semicolon, doubled quotes, newlines, CRLF)
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('a;b'), '"a;b"');
  assert.equal(csvCell('a"b'), '"a""b"');
  assert.equal(csvCell('ligne1\nligne2'), '"ligne1\nligne2"');
  assert.equal(csvCell('\r=1'), '"\'\r=1"');
  assert.equal(csvCell('=SUM(A1;B1)'), '"\'=SUM(A1;B1)"');
  assert.equal(csvCell(-12.5), '-12.5');
  assert.equal(
    encodeCsv(['Col A', 'Col B'], [['=1+1', -5], ['a;b', 'c"d']]),
    'Col A,Col B\r\n\'=1+1,-5\r\n"a;b","c""d"',
  );

  // 3) buildCapCsv & buildFableCapCsv (FR and EN, period respected)
  const plafondsHebdo = [
    {
      semaine: '2026-10-04', forfait: 'Pro', etat: 'atteint', consomme: 95.5,
      horsEstime: null, pctFin: 100, plafond: 95.5, sortie: 200000,
    },
    {
      semaine: '2026-11-15', forfait: 'Max 5x', etat: 'projete', pct: 50, consomme: 120.25,
      horsEstime: 4.5, pctFin: 55, plafond: 240, sortie: 500000, consommeSortie: 250000,
    },
  ];
  const plafondsFable = [
    { semaine: '2026-11-15', etat: 'atteint', consomme: 18.4, plafond: 18.4, sortie: 42000 },
  ];
  const makeCtx = (lang, period = '7') => ({
    lang,
    period,
    lastDay: () => '2026-11-20',
    table: name => {
      if (name === 'plafondsHebdo') return { status: 'ok', data: plafondsHebdo };
      if (name === 'plafondsFable') return { status: 'ok', data: plafondsFable };
      return { status: 'ok', data: [] };
    },
  });

  const capCsvFr = buildCapCsv(makeCtx('fr', '7'));
  assert.equal(capCsvFr.fileName, 'conso-tokens-plafond.csv');
  assert.equal(capCsvFr.rowCount, 1);
  assert.deepEqual(capCsvFr.content.split('\r\n'), [
    'Semaine,Forfait,100 % hebdo,Consommé ($),Hors PC (pts),% fin,Plafond ($),Plafond sortie (jetons),'
      + 'Consommé sortie (jetons)',
    '2026-11-15,Max 5x,"projeté (50 %, dont 4,5 pts hors de ce PC)",120.25,4.5,55,240,500000,250000',
  ]);

  const capCsvEn = buildCapCsv(makeCtx('en', 'tout'));
  assert.equal(capCsvEn.fileName, 'conso-tokens-weekly-cap.csv');
  assert.equal(capCsvEn.rowCount, 2);
  assert.equal(
    capCsvEn.content.split('\r\n')[0],
    'Week,Plan,100% weekly,Used ($),Off PC (pts),End %,Cap ($),Output cap (tokens),Output used (tokens)',
  );
  assert.match(capCsvEn.content.split('\r\n')[1], /,95\.5,200000,$/, 'missing usage: empty cell, never 0');

  const fableCsvFr = buildFableCapCsv(makeCtx('fr', '7'));
  assert.equal(fableCsvFr.fileName, 'conso-tokens-plafond-fable.csv');
  assert.deepEqual(fableCsvFr.content.split('\r\n'), [
    'Fenêtre,100 % Fable,Consommé ($),Plafond ($),Plafond sortie (jetons)',
    '2026-11-15,atteint,18.4,18.4,42000',
  ]);
  const fableCsvEn = buildFableCapCsv(makeCtx('en', '7'));
  assert.equal(fableCsvEn.fileName, 'conso-tokens-fable-cap.csv');
  assert.equal(
    fableCsvEn.content.split('\r\n')[0],
    'Window,100% Fable,Used ($),Cap ($),Output cap (tokens)',
  );

  // 4) buildSessionsCsv: full export (> 30 filtered sessions, untruncated) + neutralized formula + pricing
  const thirtyFive = Array.from({ length: 35 }, (_, i) => ({
    session: `sess-${String(i).padStart(2, '0')}`,
    projet: i === 34 ? '=HYPERLINK("http://evil")' : 'app-web',
    jourFin: '2026-11-20',
    debut: '2026-11-20 10:00',
    modele: i === 34 ? 'Claude Futur' : 'Opus 5.5',
    appels: i + 1,
    sousAgents: i * 100,
    ctxMax: 30000,
    cout: 50 - i,
    jetons: 10000 + i,
    sansTarif: i === 34,
  }));
  const preparedSessions = claudeView({ sessions: { status: 'ok', data: thirtyFive } }).sessions;
  const sessCtx = {
    lang: 'fr',
    period: 'tout',
    lastDay: () => '2026-11-20',
    sort: { field: 'cout', dir: -1 },
    sessionsFilter: { text: '', project: '', model: '' },
    field: () => 'cout',
    locale: () => 'fr-FR',
    folderName: d => String(d ?? ''),
    modelName: m => m,
    years: () => ['2026'],
    parisDateTime: d => d.toISOString(),
    table: name => (name === 'sessions' ? preparedSessions : { status: 'ok', data: [] }),
  };
  const sessCsv = buildSessionsCsv(sessCtx);
  assert.equal(sessCsv.fileName, 'conso-tokens-sessions.csv');
  assert.equal(sessCsv.rowCount, 35);
  const sessLines = sessCsv.content.split('\r\n');
  assert.equal(sessLines.length, 36);
  assert.equal(
    sessLines[0],
    'Session,Dossier,Début (UTC),Modèle,Tarif,Réponses,Sous-agents (jetons),Contexte max,Coût ($),Jetons',
  );
  // Last row (rank 35, outside top 30) present, formula neutralized, and partial cost caveat
  assert.equal(
    sessLines[35],
    'sess-34,"\'=HYPERLINK(""http://evil"")",2026-11-20 10:00,Claude Futur,coût partiel,35,3400,30000,16,10034',
  );

  // 5) Synchronizing disabled on [data-csv] buttons and offline download with UTF-8 BOM
  const prevDoc = globalThis.document;
  const prevBlob = globalThis.Blob;
  const prevURL = globalThis.URL;
  const prevTables = appState.tables;
  const prevPeriod = appState.period;
  const prevLastDay = appState.lastDay;
  const prevFilter = appState.sessionsFilter;
  const prevLang = appState.lang;

  const capBtn = { disabled: false };
  const fableBtn = { disabled: false };
  const downloads = [];
  const blobs = [];
  const createElem = tag => ({
    tag, className: '', title: '', textContent: '', value: '', href: '', download: '',
    dataset: {}, style: {}, attrs: {}, children: [],
    setAttribute(k, v) { this.attrs[k] = String(v); },
    replaceChildren(...n) { this.children = [...n]; },
    append(...n) { this.children.push(...n); },
    addEventListener() {},
    click() { downloads.push({ href: this.href, download: this.download }); },
    remove() { this.removed = true; },
  });
  globalThis.Blob = class FakeBlob {
    constructor(parts, opts) {
      this.parts = parts;
      this.opts = opts;
      blobs.push(this);
    }
  };
  globalThis.URL = {
    createObjectURL: () => 'blob:test-csv',
    revokeObjectURL: () => {},
  };
  globalThis.document = {
    body: { append() {} },
    createElement: createElem,
    createTextNode: text => ({ text }),
    querySelectorAll(sel) {
      if (sel === '[data-csv="plafond"]') return [capBtn];
      if (sel === '[data-csv="plafondFable"]') return [fableBtn];
      return [];
    },
  };
  try {
    setLang('fr');
    appState.lang = 'fr';
    appState.period = '7';
    appState.lastDay = '2026-11-20';
    appState.sessionsFilter = { text: '', project: '', model: '' };
    appState.tables = {
      plafondsHebdo: { status: 'ok', data: plafondsHebdo },
      plafondsFable: { status: 'ok', data: [] },
    };
    drawCapTable(createElem('tbody'), appCtx);
    drawFableCapTable(createElem('tbody'), appCtx);
    assert.equal(capBtn.disabled, false);
    assert.equal(fableBtn.disabled, true);

    // Empty Fable export -> no download; cap export -> UTF-8 BOM + FR file name
    exportCsv('plafondFable');
    assert.equal(downloads.length, 0);
    exportCsv('plafond');
    assert.equal(downloads.length, 1);
    assert.equal(downloads[0].download, 'conso-tokens-plafond.csv');
    assert.equal(blobs[0].opts.type, 'text/csv;charset=utf-8');
    assert.ok(blobs[0].parts[0].startsWith('\uFEFFSemaine,Forfait,'));
  } finally {
    globalThis.document = prevDoc;
    globalThis.Blob = prevBlob;
    globalThis.URL = prevURL;
    appState.tables = prevTables;
    appState.period = prevPeriod;
    appState.lastDay = prevLastDay;
    appState.sessionsFilter = prevFilter;
    appState.lang = prevLang;
    setLang('fr');
  }
});

test('#139: responsive layout rules and horizontal .cc-nav scrollspy centering', () => {
  // 1) CSS rules for 961-1200 px plan/quota headers, #heures subgrid, and 360-460 px phones
  assert.match(css, /\.cc-topbar\s*\{[^}]*align-items:\s*flex-start;/s);
  assert.match(css, /\.cc-forfait-tete\s*\{\s*grid-template-columns:\s*minmax\(0,\s*auto\)\s+minmax\(16rem,\s*1fr\);/);
  assert.match(css, /\.cc-heures-bloc\s*\{[^}]*grid-row:\s*span 3;[^}]*grid-template-rows:\s*subgrid;/s);
  assert.match(css, /\.cc-heures-bloc:has\(\[data-absent\]\)\s*\{\s*grid-row:\s*span 2;\s*\}/);
  assert.match(
    css,
    /#tendances \.cc-titre,\s*\.cc-heures-tete\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto;/s,
  );
  assert.match(css, /\.cc-vue-cle\s*\{[^}]*min-width:\s*0;[^}]*overflow-wrap:\s*break-word;/s);
  const i760 = css.indexOf('@media (max-width: 760px)');
  const i620 = css.indexOf('@media (max-width: 620px)');
  const i960 = css.indexOf('@media (max-width: 960px)');
  const i520 = css.indexOf('@media (max-width: 520px)');
  const i460 = css.indexOf('@media (max-width: 460px)');
  assert.ok(i760 > 0 && i760 < i620 && i620 < i960 && i960 < i520 && i520 < i460, 'media-query cascade order');

  const block760 = css.slice(i760, i620);
  assert.match(block760, /\.cc-heures-bloc,\s*\.cc-heures-bloc:has\(\[data-absent\]\)\s*\{[^}]*grid-row:\s*auto;/s);

  const block960 = css.slice(i960, i520);
  assert.match(block960, /\.cc-topbar-ctrl,\s*\.cc-nav\s*\{[^}]*linear-gradient/s);
  assert.match(block960, /\.cc-forfait-tete\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\);\s*\}/);

  const block520 = css.slice(i520, i460);
  assert.match(
    block520,
    /#tendances \.cc-titre,\s*\.cc-heures-tete\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\);/,
  );

  const block460 = css.slice(i460);
  assert.match(
    block460,
    /\.cc-vue-element,\s*\.cc-heures-moments\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\);\s*\}/,
  );

  // 2) keepNavLinkVisible: untouched on non-scrolling desktop nav, centered within [0, maxLeft] on mobile strip
  const desktopNav = {
    clientWidth: 200, scrollWidth: 200, scrollLeft: 0,
    getBoundingClientRect: () => ({ left: 0, width: 200 }),
  };
  const link = { getBoundingClientRect: () => ({ left: 420, width: 120 }) };
  keepNavLinkVisible(desktopNav, link);
  assert.equal(desktopNav.scrollLeft, 0);

  const mobileNav = {
    clientWidth: 360, scrollWidth: 720, scrollLeft: 0,
    getBoundingClientRect: () => ({ left: 0, width: 360 }),
  };
  keepNavLinkVisible(mobileNav, link);
  assert.equal(mobileNav.scrollLeft, 300, '420 - (360 - 120) / 2 = 300');

  // Near right end: clamped to maxLeft (360)
  mobileNav.scrollLeft = 300;
  keepNavLinkVisible(mobileNav, { getBoundingClientRect: () => ({ left: 310, width: 110 }) });
  assert.equal(mobileNav.scrollLeft, 360);

  // Near left start: clamped to 0
  keepNavLinkVisible(mobileNav, { getBoundingClientRect: () => ({ left: -340, width: 90 }) });
  assert.equal(mobileNav.scrollLeft, 0);
});

test('#139: empty-container rules, inner .cc-seg focus, aria-disabled hover, and [role="img"] absent ARIA', () => {
  // 1) CSS rules for collapsing empty containers, inner segmented focus ring, and aria-disabled hover suppression
  assert.match(css, /\.cc-sidebar-pied:not\(:has\(> :not\(\[hidden\]\)\)\)\s*\{\s*display:\s*none;\s*\}/);
  assert.match(
    css,
    /\.cc-topbar-resume > p\.cc-muted:has\(> \.cc-age\):not\(:has\(> :not\(\[hidden\]\)\)\)\s*\{\s*display:\s*none;/,
  );
  assert.match(css, /\.cc-seg button:focus-visible\s*\{[^}]*outline-offset:\s*-2px;/s);
  assert.match(
    css,
    /\.cc-seg button\[aria-pressed="true"\]:focus-visible\s*\{[^}]*outline-color:\s*var\(--cc-accent-fg\);/s,
  );
  assert.match(css, /\.cc-seg button:hover:not\(\[aria-pressed="true"\]\):not\(\[aria-disabled="true"\]\)/);
  assert.match(css, /\.cc-btn:hover:not\(:disabled\):not\(\[aria-disabled="true"\]\)/);
  assert.match(css, /\.cc-btn-accent:hover:not\(:disabled\):not\(\[aria-disabled="true"\]\)/);
  assert.match(css, /\.cc-outils li button:hover:not\(\[aria-disabled="true"\]\)/);
  assert.match(html, /<p class="cc-vue-objectif" data-draw="vueObjectif" hidden><\/p>/);
  assert.match(html, /data-draw="vueHeures"[^>]*><\/div>/, 'vueHeures starts with 0 child nodes');

  // 2) Updated Trends / Hours / Overview ARIA labels
  assert.equal(
    GLOSSARY['vue.jours.aria'].en,
    'Stacked bars per model at the chosen granularity; period days in the CSV',
  );
  assert.equal(
    GLOSSARY['vue.heures.aria'].en,
    'Heat map by 2-hour slot at the chosen granularity; period hours in the CSV',
  );
  assert.equal(GLOSSARY['vue.apercu.aria'].en, 'Full period overview');

  // 3) [role="img"] exposes [data-absent] via aria-label across FR <-> EN and restores base label when data returns
  const baseFr = 'Barres empilées par modèle selon le découpage ; jours de la période dans le CSV';
  const baseEn = GLOSSARY['vue.jours.aria'].en;
  const chart = {
    dataset: { tAria: 'vue.jours.aria' },
    attrs: { role: 'img', 'aria-label': baseFr },
    classList: { remove() {} },
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
  };
  const prevDoc = globalThis.document;
  const prevLang = appState.lang;
  globalThis.document = {
    documentElement: { lang: 'fr' },
    querySelector: () => null,
    querySelectorAll(sel) {
      if (sel === '[data-t-aria]') return [chart];
      if (sel === '[data-absent]') return chart.dataset.absent ? [chart] : [];
      return [];
    },
  };
  try {
    // Even when markMissing runs BEFORE the first applyLabels(), originalAria preserves the clean French base label
    setLang('fr');
    appState.lang = 'fr';
    markMissing(chart, true, false);
    assert.equal(chart.getAttribute('aria-label'), `${baseFr} — Aucune donnée à afficher`);

    setLang('en');
    appState.lang = 'en';
    applyLabels();
    assert.equal(chart.getAttribute('aria-label'), `${baseEn} — No data to display`);

    markMissing(chart, true, true);
    assert.equal(chart.getAttribute('aria-label'), `${baseEn} — Unable to load data`);

    setLang('fr');
    appState.lang = 'fr';
    applyLabels();
    assert.equal(chart.getAttribute('aria-label'), `${baseFr} — Impossible de charger les données`);

    // Data returns: suffix is stripped cleanly without duplicating prior absent messages
    markMissing(chart, false);
    assert.equal(chart.getAttribute('aria-label'), baseFr);

    setLang('en');
    appState.lang = 'en';
    applyLabels();
    assert.equal(chart.getAttribute('aria-label'), baseEn);
  } finally {
    globalThis.document = prevDoc;
    appState.lang = prevLang;
    setLang('fr');
  }
});
