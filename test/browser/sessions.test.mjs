// The sessions table in a real browser: filters, sorts, the cut at 30 rows; then the table of the weekly caps, and the
// CSV files. Expected texts are worked out by hand from small-data.mjs.
import '../dashboard/clean-env.mjs';
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { visit, WAYS } from './open-dashboard.mjs';
import {
  BARS, browser, chooseTool, chooseUnit, clean, COLORED, data, expectNowhere, keyFigures, openSettings, root, summary,
  visibleTexts,
} from './shared.mjs';
import { prepareManySessions, SMALL_SESSIONS } from './small-data.mjs';

let many;
before(() => { many = prepareManySessions(join(root, 'many')); });

const SEARCH = '[data-sessions-recherche]', FOLDER = '[data-sessions-projet]', MODEL = '[data-sessions-modele]';
const CLEAR = '[data-sessions-reset]', SHOW_ALL = '[data-vue-tout]';
const csvButton = (page, name) => page.locator(`[data-csv="${name}"]`);
const folderTile = (page, name) => page.locator('[data-draw="vueDossiers"] button', { hasText: name });
const modelTile = (page, name) => page.locator('[data-draw="vueModeles"] button', { hasText: name });
/** First letters of the identifier of each session, in the order of the table. */
const listed = async page => (await visibleTexts(page.locator('[data-draw="vueSessions"] tr small')))
  .map(text => text.split(' · ').at(-1).replace(/^0+/, ''));
const count = async page => (await visibleTexts(page.locator('[data-sessions-compte]'))).join();
/** Sessions, how many, and whether "Clear" and the CSV button can be used. */
const filtered = async page => [
  (await listed(page)).join(' '), await count(page), await page.locator(CLEAR).isVisible(),
  await csvButton(page, 'sessions').isEnabled(),
];
const options = async (page, select) => (await page.locator(`${select} option`).allTextContents()).join();
const values = page => page.evaluate(selectors => selectors.map(s => document.querySelector(s).value), [
  SEARCH, FOLDER, MODEL,
]);

const A = 'aaaaaaaa', B = 'bbbbbbbb', C = 'cccccccc'; // shop, Opus; shop, Opus; blog, Sonnet
const ALL = [`${B} ${C} ${A}`, '3 sessions', false, true]; // $16, $12, $9.20
const only = (ids, number) => [ids, `${number} / 3 sessions`, true, true];

for (const [way, start] of Object.entries(WAYS)) {
  test(`filters of the sessions: ${way}`, () => visit(browser, start, data, async page => {
    const expectAll = async () => {
      assert.deepEqual(await filtered(page), ALL);
      assert.deepEqual(await values(page), ['', '', '']);
    };
    await expectAll();
    assert.equal(await options(page, FOLDER), 'Tous les dossiers,blog,shop');
    assert.equal(await options(page, MODEL), 'Tous les modèles,Opus 5.5,Sonnet 5.5');

    // Folder, model, identifier, date as shown or as in the files; capitals do not matter
    for (const [text, ids, number] of [
      ['SHOP', `${B} ${A}`, 2], ['sonnet', C, 1], ['AAAA', A, 1], ['16 déc.', B, 1], ['2026-12-10', A, 1],
    ]) {
      await page.locator(SEARCH).fill(text);
      assert.deepEqual(await filtered(page), only(ids, number), text);
    }
    await page.locator(SEARCH).fill('nowhere');
    assert.deepEqual(await filtered(page), ['', '0 / 3 sessions', true, false]);
    const rows = page.locator('[data-draw="vueSessions"] tr');
    assert.deepEqual(await visibleTexts(rows), ['Aucune session pour ce filtre.']);
    await page.locator(CLEAR).click();
    await expectAll();

    await page.locator(FOLDER).selectOption('shop');
    assert.deepEqual(await filtered(page), only(`${B} ${A}`, 2));
    await page.locator(SEARCH).fill('10 déc.'); // both filters at once
    assert.deepEqual(await filtered(page), only(A, 1));
    await page.locator(MODEL).selectOption('Sonnet 5.5'); // nothing of shop
    assert.deepEqual(await filtered(page), ['', '0 / 3 sessions', true, false]);
    await page.locator(CLEAR).click();
    await expectAll();
    await page.locator(MODEL).selectOption('Opus 5.5');
    assert.deepEqual(await filtered(page), only(`${B} ${A}`, 2));
    await page.locator(MODEL).selectOption('');
    await expectAll();

    // A click on a folder filters and brings the table up; a second one releases it
    const pressed = async () => (await page.locator('[data-draw="vueDossiers"] [aria-pressed="true"]').count());
    await page.evaluate(() => window.scrollTo(0, 0));
    await folderTile(page, 'blog').click();
    assert.deepEqual(await filtered(page), only(C, 1));
    assert.deepEqual(await values(page), ['', 'blog', '']);
    assert.equal(await pressed(), 1);
    await page.waitForFunction(() => {
      const { top } = document.querySelector('#sessions').getBoundingClientRect();
      return top >= 0 && top < innerHeight / 2;
    }, undefined, { timeout: 5_000 });
    await folderTile(page, 'blog').click();
    assert.equal(await pressed(), 0);
    await expectAll();

    // Another tool, or a shorter period
    await folderTile(page, 'blog').click();
    await chooseTool(page, 'antigravity');
    assert.deepEqual(await filtered(page), ['dddddddd', '1 session', false, true]);
    assert.equal(await options(page, FOLDER), 'Tous les dossiers,design');
    await chooseTool(page, 'claude');
    await expectAll();
    await page.locator('[data-periode="7"]').click();
    assert.deepEqual(await filtered(page), [`${B} ${C}`, '2 sessions', false, true]);
    await page.locator('[data-periode="tout"]').click();

    // Hidden names: none left in the search box or in the list, which still filters
    await page.locator(SEARCH).fill('shop');
    await openSettings(page);
    await page.locator('[data-anonyme="1"]').click();
    await expectAll();
    assert.equal(await options(page, FOLDER), 'Tous les dossiers,Dossier 1,Dossier 2'); // $25.20, then $12
    assert.doesNotMatch(await page.locator(FOLDER).evaluate(el => el.outerHTML), /shop|blog/);
    await page.locator(FOLDER).selectOption({ label: 'Dossier 2' });
    assert.deepEqual(await filtered(page), only(C, 1));
    await page.locator(SEARCH).fill('blog'); // a hidden name cannot be found either
    assert.deepEqual(await filtered(page), ['', '0 / 3 sessions', true, false]);
  }));

  // Folders always count every model: shop $25.20 and blog $12
  test(`choosing a model filters the whole page: ${way}`, () => visit(browser, start, data, async page => {
    const view = async () => [
      await summary(page), await listed(page), await page.locator(BARS).count(), await page.locator(COLORED).count(),
      await visibleTexts(page.locator('[data-draw="vueRappel"]')), await page.locator(SHOW_ALL).isVisible(),
      await visibleTexts(page.locator('[data-draw="vueDossiers"] button b')), (await values(page))[2],
    ];
    await page.locator('[data-grain="jours"]').click();
    await page.locator('[data-grain-heures="jours"]').click();
    const everyModel = [
      'Du 10 déc. au 17 déc. : 37 $.', [B, C, A], 3, 3, [], false, ['25 $', '12 $'], '',
    ];
    const sonnet = [
      'Sonnet 5.5, du 10 déc. au 17 déc. : 12 $.', [C], 1, 1, Array(4).fill('So Sonnet 5.5'), true, ['25 $', '12 $'],
      'Sonnet 5.5',
    ];
    assert.deepEqual(await view(), everyModel);
    await page.locator(MODEL).selectOption('Sonnet 5.5');
    assert.deepEqual(await view(), sonnet);
    assert.deepEqual(await keyFigures(page), [
      'Équivalent API 12 $ ce que coûterait la même conso à l’API, pas une facture '
      + 'Aujourd\'hui, journée en cours : 0 $',
      'Réponses 1 Sonnet 5.5',
      'Sessions dont il est le modèle principal 1 aucune avec sous-agents',
      'Jetons 2 M 6 $ par million', // 1 + 1; 12 / 2
      'Coût par réponse 12,000 $ tous modèles : 9,300 $', // 12 / 1; 37.20 / 4
      'Contexte relu depuis le cache 0 % de tout ce qui est envoyé au modèle', // 1 M sent, all new
      'Par jour actif 12 $ 1 jour actif sur 8',
    ]);
    await page.locator(CLEAR).click();
    assert.deepEqual(await view(), everyModel);

    await modelTile(page, 'Sonnet 5.5').click();
    assert.deepEqual(await view(), sonnet);
    await modelTile(page, 'Sonnet 5.5').click(); // a second click releases it
    assert.deepEqual(await view(), everyModel);
    await modelTile(page, 'Sonnet 5.5').click();
    await folderTile(page, 'blog').click();
    await page.locator(SHOW_ALL).click(); // releases the model and the folder
    assert.deepEqual(await view(), everyModel);
  }));
}

const range = (from, to) => Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => (
  String(from < to ? from + i : from - i)
));
const ATLAS = 'aaaa0001', MANGO = 'bbbb0002', ZOO = 'cccc0003', SUM = 'dddd0004';
const SMALL = range(SMALL_SESSIONS, 1), SMALLEST_FIRST = SMALL.toReversed();
/**
 * For each column: its header, the order after a first click, then after a second one. Equal values stay from the
 * costliest to the cheapest.
 */
const SORTS = [
  ['appels', 'Réponses', 'descending', [ZOO, ATLAS, MANGO, ...SMALL], [MANGO, ...SMALL, ATLAS, ZOO]], // 4, 2, 1, 1...
  // 4 M, 1.5 M, then nothing sent
  ['ctxMax', 'Contexte max', 'descending', [MANGO, ZOO, ATLAS, ...SMALL], [ATLAS, ...SMALL, ZOO, MANGO]],
  // 33%, 25%, none: in tokens, 1 M is less than 1.5 M
  ['partSousAgents', 'Sous-agents', 'descending', [ATLAS, ZOO, MANGO, ...SMALL], [MANGO, ...SMALL, ZOO, ATLAS]],
  ['totalJetons', 'Jetons', 'descending', [ZOO, MANGO, ATLAS, ...SMALL], [...SMALLEST_FIRST, ATLAS, MANGO, ZOO]],
  ['cout', 'Coût', 'descending', [ATLAS, MANGO, ZOO, ...SMALL], [...SMALLEST_FIRST, ZOO, MANGO, ATLAS]],
  ['projet', 'Dossier', 'ascending', [ATLAS, MANGO, ...SMALL, ZOO], [ZOO, ...SMALL, MANGO, ATLAS]],
  ['modele', 'Modèle', 'ascending', [MANGO, ZOO, ...SMALL, ATLAS], [ATLAS, MANGO, ZOO, ...SMALL]], // Opus, Sonnet
  ['debut', 'Début', 'descending', [MANGO, ATLAS, ZOO, ...SMALL], [...SMALL, ZOO, ATLAS, MANGO]], // 15, 14, 13, 12
];
const OPPOSITE = { ascending: 'descending', descending: 'ascending' };
/** Columns said to be sorted, on screen and to a screen reader. Three columns share one header. */
const sorted = async page => (await page.locator('#sessions th').evaluateAll(headers => headers.flatMap(th => {
  const order = th.getAttribute('aria-sort');
  const buttons = [...th.querySelectorAll('[data-tri]')].filter(b => b.dataset.ordre !== 'none');
  if (order === 'none' && !buttons.length) return [];
  return buttons.length ? buttons.map(b => `${b.innerText} ${b.dataset.ordre} ${order}`) : `${th.innerText} ${order}`;
}))).map(clean);

for (const [way, start] of Object.entries(WAYS)) {
  test(`sorts of the sessions, and the cut at 30: ${way}`, () => visit(browser, start, many, async page => {
    const header = field => page.locator(`#sessions [data-tri][data-field="${field}"]`);
    // 31 sessions, without the one at $0.01
    assert.deepEqual(await listed(page), [ATLAS, MANGO, ZOO, ...SMALL]);
    assert.deepEqual(await sorted(page), ['Coût descending']);
    assert.equal(await count(page), '30 / 31 sessions');
    for (const [field, title, direction, first, second] of SORTS) {
      // Two columns share a header with this one, so its direction is written twice
      const said = order => [`${title} ${order}${title.match(/Dossier|Modèle|Début/) ? ` ${order}` : ''}`];
      await header(field).click();
      assert.deepEqual(await listed(page), first, field);
      assert.deepEqual(await sorted(page), said(direction));
      await header(field).click();
      assert.deepEqual(await listed(page), second, field);
      assert.deepEqual(await sorted(page), said(OPPOSITE[direction]));
    }
    // With the keyboard
    await header('cout').focus();
    await page.keyboard.press('Enter');
    assert.deepEqual(await listed(page), [ATLAS, MANGO, ZOO, ...SMALL]);
    await page.keyboard.press('Space');
    assert.deepEqual(await listed(page), [...SMALLEST_FIRST, ZOO, MANGO, ATLAS]);
    await page.keyboard.press('Enter');

    // In tokens, the session with the fewest is left out: 1,000, when the one at $0.01 has 50,000
    await chooseUnit(page, 'tokens');
    assert.deepEqual(await sorted(page), ['Jetons descending']);
    assert.deepEqual(await listed(page), [ZOO, MANGO, ATLAS, SUM, ...SMALL.slice(0, -1)]);
    await header('cout').click();
    assert.deepEqual(await listed(page), [ATLAS, MANGO, ZOO, ...SMALL.slice(0, -1), SUM]);

    await page.locator(SEARCH).fill('notes');
    assert.equal(await count(page), '27 / 31 sessions');
    await page.locator(SEARCH).fill('2026'); // all of them: still one too many
    assert.equal(await count(page), '30 / 31 (31 sessions)');
  }));

  test(`table of the weekly caps, sorts and details: ${way}`, () => visit(browser, start, data, async page => {
    const weeks = () => visibleTexts(page.locator('[data-draw="tabPlafond"] .cc-plafond-ligne button'));
    const newest = ['13 déc.', '6 déc.'], oldest = newest.toReversed();
    const header = field => page.locator(`[data-tri-plafond][data-field="${field}"]`);
    assert.deepEqual(await weeks(), newest);
    await header('semaine').click();
    assert.deepEqual(await weeks(), oldest);
    await header('consomme').click(); // $28, $9.20
    assert.deepEqual(await weeks(), newest);
    await header('consomme').press('Enter');
    assert.deepEqual(await weeks(), oldest);
    assert.equal(await header('consomme').getAttribute('aria-sort'), 'ascending');

    const details = () => visibleTexts(page.locator('[data-draw="tabPlafond"] .cc-plafond-suite'));
    assert.deepEqual(await details(), []);
    const week = page.locator('[data-draw="tabPlafond"] .cc-plafond-ligne button', { hasText: '6 déc.' });
    await week.click();
    assert.deepEqual(await details(), ['100 % hebdo pas atteint Plafond au moins 9,20 $ Consommé (sortie) 460 k']);
    await week.click();
    assert.deepEqual(await details(), []);
  }));
}

/**
 * Name and lines of the file a CSV button gives. The mark in front tells Excel how to read accents. Chrome drops, without
 * a word, downloads beyond 10 in a second: nobody clicks that fast but a test, hence the pause.
 */
async function download(page, name) {
  await page.waitForTimeout(150);
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 10_000 }), csvButton(page, name).click()]);
  const text = readFileSync(await file.path(), 'utf8');
  assert.equal(text[0], '\uFEFF');
  return [file.suggestedFilename(), ...text.slice(1).split('\r\n')];
}
const COUNTERS = 'Entrée neuve (jetons),Écriture du cache (jetons),Contexte relu (jetons),Sortie (jetons)';
const SESSION_COLUMNS = 'Session,Dossier,Début (UTC),Modèle,Tarif,Réponses,Sous-agents (jetons),Contexte max,Coût ($),'
  + `Jetons,${COUNTERS}`;
/** Replies, $, tokens, then new input, cache write, cache read, output: see the comments of small-data.mjs. */
const DAYS = {
  10: 'Opus 5.5,1,9.2,460000,0,0,0,460000',
  16: 'Opus 5.5,2,16,6700000,1000000,200000,5000000,500000',
  17: 'Sonnet 5.5,1,12,2000000,1000000,0,0,1000000',
};
const days = (...list) => [
  'conso-tokens-jours.csv', `Jour,Modèle,Réponses,Coût ($),Jetons,${COUNTERS}`,
  ...list.map(day => `2026-12-${day},${DAYS[day]}`),
];
const hours = (...list) => [
  'conso-tokens-heures.csv', `Jour,Heure,Modèle,Réponses,Coût ($),Jetons,${COUNTERS}`,
  ...list.map(day => `2026-12-${day},11,${DAYS[day]}`), // hour in Paris
];
const SESSIONS = {
  [B]: folder => `${B},${folder},2026-12-16 10:00,Opus 5.5,,2,0,5200000,16,6700000,1000000,200000,5000000,500000`,
  [C]: folder => `${C},${folder},2026-12-17 10:00,Sonnet 5.5,,1,0,1000000,12,2000000,1000000,0,0,1000000`,
  [A]: folder => `${A},${folder},2026-12-10 10:00,Opus 5.5,,1,0,0,9.2,460000,0,0,0,460000`,
};
const sessions = (list, [shop, blog] = ['shop', 'blog']) => [
  'conso-tokens-sessions.csv', SESSION_COLUMNS, ...list.map(id => SESSIONS[id](id === C ? blog : shop)),
];
/** Both weeks touch the last 7 days of data. No cap known: nothing said that the limit was reached. */
const CAPS = [
  'conso-tokens-plafond.csv', 'Semaine,Forfait,100 % hebdo,Consommé ($),Hors PC (pts),% fin,Plafond ($),'
  + 'Plafond sortie (jetons),Consommé sortie (jetons)', '2026-12-06,,pas atteint,9.2,,,,,460000',
  '2026-12-13,,en cours,28,,,,,1500000',
];
/** What Antigravity does not give is written in words: an empty cell would read like a zero. */
const MISSING = 'Réflexion (jetons)', DESIGN = '17,6600000,1000000,non fourni,5000000,600000,non fourni';
const ANTIGRAVITY_FILES = {
  vueJours: ['conso-tokens-jours-antigravity.csv', `${days()[1]},${MISSING}`, `2026-12-17,Claude Opus 5.5,2,${DESIGN}`],
  vueHeures: [
    'conso-tokens-heures-antigravity.csv', `${hours()[1]},${MISSING}`, `2026-12-17,15,Claude Opus 5.5,2,${DESIGN}`,
  ],
  sessions: [
    'conso-tokens-sessions-antigravity.csv', `${SESSION_COLUMNS},${MISSING}`,
    `dddddddd,design,2026-12-17 14:00,Claude Opus 5.5,,2,0,6000000,${DESIGN}`,
  ],
};

for (const [way, start] of Object.entries(WAYS)) {
  test(`CSV files: ${way}`, async () => {
    await visit(browser, start, data, async page => {
      const expectFiles = async expected => {
        for (const [name, lines] of Object.entries(expected)) assert.deepEqual(await download(page, name), lines);
      };
      const everything = {
        vueJours: days(10, 16, 17), vueHeures: hours(10, 16, 17), sessions: sessions([B, C, A]),
        plafond: CAPS,
      };
      await expectFiles(everything);
      await chooseUnit(page, 'tokens'); // same files: both units are in them
      await expectFiles(everything);
      await chooseUnit(page, 'dollars');

      // The period, the model, the filters and the order of the page
      await page.locator('[data-periode="7"]').click();
      await expectFiles({
        vueJours: days(16, 17), vueHeures: hours(16, 17), sessions: sessions([B, C]), plafond: CAPS,
      });
      await page.locator('[data-periode="tout"]').click();
      await page.locator(MODEL).selectOption('Sonnet 5.5');
      await expectFiles({ vueJours: days(17), vueHeures: hours(17), sessions: sessions([C]), plafond: CAPS });
      await page.locator(CLEAR).click();
      await page.locator(SEARCH).fill('shop');
      await page.locator('#sessions [data-tri][data-field="debut"]').click();
      await page.locator('#sessions [data-tri][data-field="debut"]').click(); // oldest first
      await expectFiles({ sessions: sessions([A, B]), vueJours: days(10, 16, 17) });
      await page.locator(CLEAR).click();

      await openSettings(page);
      await page.locator('[data-anonyme="1"]').click();
      await expectFiles({ sessions: sessions([A, B, C], ['Dossier 1', 'Dossier 2']) });
      await openSettings(page);
      await page.locator('[data-anonyme="0"]').click();
      await page.locator('[data-langue="en"]').click();
      await expectFiles({
        sessions: [
          'conso-tokens-sessions.csv',
          'Session,Folder,Start (UTC),Model,Pricing,Replies,Subagents (tokens),Max context,Cost ($),Tokens,'
          + 'Fresh input (tokens),Cache write (tokens),Context read back (tokens),Output (tokens)',
          ...sessions([A, B, C]).slice(2),
        ],
        plafond: [
          'conso-tokens-weekly-cap.csv',
          'Week,Plan,100 % weekly,Used ($),Off PC (pts),End %,Cap ($),Output cap (tokens),Output used (tokens)',
          '2026-12-06,,not reached,9.2,,,,,460000', '2026-12-13,,in progress,28,,,,,1500000',
        ],
      });
      assert.deepEqual([(await download(page, 'vueJours'))[0], (await download(page, 'vueHeures'))[0]], [
        'conso-tokens-days.csv', 'conso-tokens-hours.csv',
      ]);

      await openSettings(page);
      await page.locator('[data-langue="fr"]').click();
      await chooseTool(page, 'antigravity');
      await expectFiles(ANTIGRAVITY_FILES);
      assert.equal(await csvButton(page, 'plafond').isVisible(), false); // plan weeks: Claude Code only
      await expectNowhere(page, /NaN|undefined/);
    });

    // All 31 sessions, even if the page lists 30, and names that a spreadsheet would take for a formula or two cells
    await visit(browser, start, many, async page => {
      assert.deepEqual(await download(page, 'sessions'), [
        'conso-tokens-sessions.csv', SESSION_COLUMNS,
        `${ATLAS},atlas,2026-12-14 10:00,Sonnet 5.5,,2,1000000,0,30,3000000,0,0,0,3000000`,
        `${MANGO},"mango, old",2026-12-15 10:00,Opus 5.5,,1,0,4000000,10.8,4500000,0,0,4000000,500000`,
        `${ZOO},zoo,2026-12-13 10:01,Opus 5.5,,4,1500000,1500000,1.2,6000000,0,0,6000000,0`,
        ...SMALL.map(n => (
          `${n.padStart(8, '0')},notes,2026-12-12 10:00,Opus 5.5,,1,0,0,${n * 2 / 100},${n}000,0,0,0,${n}000`
        )),
        `${SUM},'=sum,2026-12-12 11:00,Opus 5.5,,1,0,50000,0.01,50000,0,0,50000,0`,
      ]);
    });
  });
}
