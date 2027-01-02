// What a user reads on the dashboard, in a real browser. Expected texts are worked out by hand from small-data.mjs.
// Every visit also fails on an error or a warning behind the scenes, and on a request to the Internet: see watch().
import '../dashboard/clean-env.mjs';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser, visit, waitForData, WAYS, within } from './open-dashboard.mjs';
import { addReply, prepareNoReply, prepareSmallData, update } from './small-data.mjs';

const [[, LOCAL_FILE], [, LOCAL_SERVER]] = Object.entries(WAYS);

let root, data, browser;
before(async () => {
  root = mkdtempSync(join(tmpdir(), 'sonar-browser-'));
  data = prepareSmallData(join(root, 'home'));
  browser = await launchBrowser();
});
after(async () => {
  try {
    if (browser) await within(browser.close(), 30_000);
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

const clean = text => text.replace(/\s+/g, ' ').trim();
/** Text on screen: the browser also gives the text of a hidden element, so only the visible ones are kept. */
const visibleTexts = async locator => (await locator.filter({ visible: true }).allInnerTexts()).map(clean);
/** Every key figure with its title and note, in order: one too many, or from the other tool, must show. */
const keyFigures = page => visibleTexts(page.locator('#synthese .cc-vue-cle'));
const planWeek = page => visibleTexts(page.locator('[data-draw="vueForfait"]'));
const everything = async page => clean(await page.locator('body').innerText());
/** Fails if the page shows such a text anywhere, quoting only what is around it. */
async function expectNowhere(page, pattern) {
  const text = await everything(page), found = pattern.exec(text);
  assert.ok(!found, `${pattern} found in "…${text.slice(Math.max(0, found?.index - 60), found?.index + 60)}…"`);
}
const isPressed = (page, tool) => page.locator(`[data-sources] [data-outil="${tool}"]`).getAttribute('aria-pressed');
const chooseTool = (page, tool) => page.locator(`[data-sources] [data-outil="${tool}"]`).click();
const chooseUnit = (page, unit) => page.locator(`[data-unite="${unit === 'dollars' ? 'usd' : 'jetons'}"]`).click();
const openSettings = page => page.locator('[data-reglages-bouton]').click();

const TODAY = 'Aujourd\'hui, journée en cours :';
const PRICE_NOTE = `ce que coûterait la même conso à l’API, pas une facture ${TODAY}`;
const CLAUDE = [
  `Équivalent API 37 $ ${PRICE_NOTE} 0 $`, // 9.20 + 14 + 2 + 12 = 37.20; nothing on the 18th
  'Réponses 4 sous-agents compris',
  'Sessions 3 aucune avec sous-agents',
  'Jetons 9,2 M 4,06 $ par million', // 0.46 + 1.5 + 5.2 + 2 = 9.16; 37.20 / 9.16
  'Coût par réponse 9,300 $ 12 $ par session', // 37.20 / 4; 37.20 / 3 = 12.40
  'Contexte relu depuis le cache 69 % de tout ce qui est envoyé au modèle', // 5 read / (2 input + 0.2 write + 5 read)
  'Par jour actif 12 $ 3 jours actifs sur 8', // 37.20 / 3; the 10th, 16th and 17th, out of the 10th to the 17th
];
/** Same replies, in tokens. */
const CLAUDE_IN_TOKENS = [
  `Jetons consommés 9,2 M cache compris, relu à chaque message ${TODAY} 0`,
  'Réponses 4 sous-agents compris',
  'Sessions 3 aucune avec sous-agents',
  'Équivalent API 37 $ 4,06 $ par million',
  'Jetons par réponse 2,3 M 3,1 M par session', // 9.16 / 4 = 2.29; 9.16 / 3 = 3.05
  'Contexte relu depuis le cache 69 % de tout ce qui est envoyé au modèle',
  'Jetons par jour actif 3,1 M 3 jours actifs sur 8', // 9.16 / 3
];
/** Same figures, written the English way. */
const CLAUDE_IN_ENGLISH = [
  'API-equivalent $37 what the same usage would cost at the API, not a bill Today so far: $0',
  'Replies 4 subagents included',
  'Sessions 3 none with subagents',
  'Tokens 9.2M $4.06 per million',
  'Cost per reply $9.300 $12 per session',
  'Context read back from the cache 69% of everything sent to the model',
  'Per active day $12 3 active days out of 8',
];
/** After addReply(): one more $20 reply with 1 M tokens, today, in a session that already exists. */
const CLAUDE_WITH_NEW_REPLY = [
  `Équivalent API 57 $ ${PRICE_NOTE} 20 $`, // 37.20 + 20
  'Réponses 5 sous-agents compris',
  'Sessions 3 aucune avec sous-agents',
  'Jetons 10,2 M 5,63 $ par million', // 9.16 + 1 = 10.16; 57.20 / 10.16
  'Coût par réponse 11,440 $ 19 $ par session', // 57.20 / 5; 57.20 / 3 = 19.07
  'Contexte relu depuis le cache 69 % de tout ce qui est envoyé au modèle', // output only: unchanged
  'Par jour actif 14 $ 4 jours actifs sur 9', // 57.20 / 4 = 14.30; one more day, the 18th
];
const ANTIGRAVITY = [
  `Équivalent API 17 $ ${PRICE_NOTE} 0 $`, // 15 + 2
  'Réponses 2 sous-agents compris',
  'Sessions 1 aucune avec sous-agents',
  'Jetons 6,6 M 2,58 $ par million', // 1 + 5 + 0.5 + 0.1; 17 / 6.6
  'Coût par réponse 8,500 $ 17 $ par session', // 17 / 2; 17 / 1
  'Contexte relu depuis le cache 83 % de tout ce qui est envoyé au modèle', // 5 read / (1 input + 5 read)
  'Par jour actif 17 $ 1 jour actif sur 1',
];
const ANTIGRAVITY_IN_TOKENS = [
  `Jetons consommés 6,6 M cache compris, relu à chaque message ${TODAY} 0`,
  'Réponses 2 sous-agents compris',
  'Sessions 1 aucune avec sous-agents',
  'Équivalent API 17 $ 2,58 $ par million',
  'Jetons par réponse 3,3 M 6,6 M par session',
  'Contexte relu depuis le cache 83 % de tout ce qui est envoyé au modèle',
  'Jetons par jour actif 6,6 M 1 jour actif sur 1',
];
// Reset on Sunday 20 at 10:00 UTC, 40 h after the frozen clock
const planWeekText = (used, before = '9,20 $') => [
  'Semaine de forfait en cours, depuis le dimanche 13 décembre '
  + `${used}, plafond pas encore estimé, contre ${before} la semaine précédente. `
  + 'Remise à zéro dimanche 20 décembre à 11:00, dans 1 j 16 h.',
];

for (const [way, start] of Object.entries(WAYS)) {
  test(`key figures of both tools: ${way}`, () => visit(browser, start, data, async page => {
    assert.deepEqual(await keyFigures(page), CLAUDE);
    assert.deepEqual([await isPressed(page, 'claude'), await isPressed(page, 'antigravity')], ['true', 'false']);
    assert.deepEqual(await planWeek(page), planWeekText('28 $')); // 14 + 2 + 12 this week, 9.20 the week before
    await chooseUnit(page, 'tokens');
    assert.deepEqual(await keyFigures(page), CLAUDE_IN_TOKENS);
    // Plans count the output only: 0.5 + 1 M this week, 0.46 M the week before
    assert.deepEqual(await planWeek(page), planWeekText('1,5 M jetons de sortie', '460 k'));
    await chooseUnit(page, 'dollars');

    await chooseTool(page, 'antigravity');
    assert.deepEqual([await isPressed(page, 'claude'), await isPressed(page, 'antigravity')], ['false', 'true']);
    assert.deepEqual(await keyFigures(page), ANTIGRAVITY);
    assert.equal(await page.locator('#forfait').isVisible(), false); // plan week: Claude Code only
    await chooseUnit(page, 'tokens');
    assert.deepEqual(await keyFigures(page), ANTIGRAVITY_IN_TOKENS);
  }));
}

/** Everywhere a tool's total is split or repeated: top of the page, models, hours, token types, context, folders... */
async function breakdown(page) {
  const amounts = async (rows, name, amount) => {
    const names = await visibleTexts(page.locator(`${rows} ${name}`));
    const values = await visibleTexts(page.locator(`${rows} ${amount}`));
    assert.equal(names.length, values.length);
    return names.map((text, i) => `${text}: ${values[i]}`);
  };
  return {
    summary: await visibleTexts(page.locator('[data-draw="vueResume"]')),
    models: await amounts('[data-draw="vueModeles"] button', '.cc-vue-nom', '.cc-vue-chiffre'),
    hours: await visibleTexts(page.locator('[data-draw="vueMomentsHeures"] > *')),
    types: await visibleTexts(page.locator('[data-draw="vueTypes"] > *')),
    context: await visibleTexts(page.locator('[data-draw="vueContexte"] > *, [data-draw="vueObjectif"]')),
    folders: await amounts('[data-draw="vueDossiers"] button', 'span', 'b'),
    sessions: await amounts('[data-draw="vueSessions"] tr', '.cc-vue-dossier', 'td.cc-num > b'),
  };
}
const hoursOfDay = (morning, afternoon) => [
  'Nuit 0 h – 6 h 0 %', `Matin 6 h – 12 h ${morning}`, `Après-midi 12 h – 18 h ${afternoon}`, 'Soir 18 h – 24 h 0 %',
];
const CLAUDE_HOURS = hoursOfDay('PIC 100 %', '0 %'); // all at 10:00 UTC, 11:00 in Paris
const ANTIGRAVITY_HOURS = hoursOfDay('0 %', 'PIC 100 %'); // all at 14:00 UTC, 15:00 in Paris
/** Replies by size of what was sent, then the share above 150k. The default goal is under 50%. */
const contextSizes = (small, large, share) => [
  `${share} des réponses au-delà de 150k objectif (moins de 50 %) pas atteint`,
  `moins de 50k ${small}`, '50k à 100k 0', '100k à 150k 0', '150k à 250k 0', `plus de 250k ${large}`,
];
const CLAUDE_CONTEXT = contextSizes(1, 3, '75 %'); // nothing sent on the 10th; then 1, 5.2 and 1 M
const ANTIGRAVITY_CONTEXT = contextSizes(1, 1, '50 %'); // 1 + 5 M, then nothing
const CLAUDE_SPLIT = {
  dollars: {
    summary: ['Du 10 déc. au 17 déc. : 37 $.'],
    models: ['Opus 5.5: 25 $', 'Sonnet 5.5: 12 $'], // 9.20 + 14 + 2 = 25.20
    hours: CLAUDE_HOURS,
    // Opus and Sonnet: 5 x 0.20 = 1; 0.2 x 5 = 1; 1.46 x 20 + 1 x 10 = 39.20 - 10 = 29.20; 4 + 2 = 6, out of 37.20
    types: [
      'Contexte relu (cache) 1 $, 5 M jetons coût 2,7 % jetons 55 %',
      'Écriture du cache 1 $, 200 k jetons coût 2,7 % jetons 2,2 %',
      'Sortie (réponses + réflexion) 29 $, 2 M jetons coût 78 % jetons 21 %',
      'Entrée neuve 6 $, 2 M jetons coût 16 % jetons 22 %',
    ],
    context: CLAUDE_CONTEXT,
    folders: ['shop: 25 $', 'blog: 12 $'],
    sessions: ['shop: 16 $', 'blog: 12 $', 'shop: 9,20 $'], // 14 + 2
  },
  tokens: {
    summary: ['Du 10 déc. au 17 déc. : 9,2 M jetons.'],
    models: ['Opus 5.5: 7,2 M', 'Sonnet 5.5: 2 M'], // 0.46 + 1.5 + 5.2 = 7.16
    hours: CLAUDE_HOURS,
    types: [ // 5; 0.2; 0.46 + 0.5 + 1 = 1.96; 1 + 1 = 2, out of 9.16
      'Contexte relu (cache) 5 M, 1 $ jetons 55 % coût 2,7 %',
      'Écriture du cache 200 k, 1 $ jetons 2,2 % coût 2,7 %',
      'Sortie (réponses + réflexion) 2 M, 29 $ jetons 21 % coût 78 %',
      'Entrée neuve 2 M, 6 $ jetons 22 % coût 16 %',
    ],
    context: CLAUDE_CONTEXT,
    folders: ['shop: 7,2 M', 'blog: 2 M'],
    sessions: ['shop: 6,7 M', 'blog: 2 M', 'shop: 460 k'], // 1.5 + 5.2
  },
};
const ANTIGRAVITY_SPLIT = {
  dollars: {
    summary: ['Le 17 déc. : 17 $.'],
    models: ['Claude Opus 5.5: 17 $'], // without the effort suffix ("-high")
    hours: ANTIGRAVITY_HOURS,
    types: [ // 5 x 0.20 = 1; 0.6 x 20 = 12; 1 x 4 = 4, out of 17
      'Contexte relu (cache) 1 $, 5 M jetons coût 5,9 % jetons 76 %',
      'Sortie 12 $, 600 k jetons coût 71 % jetons 9,1 %',
      'Entrée neuve 4 $, 1 M jetons coût 24 % jetons 15 %',
      'Écriture du cache non fourni', 'Réflexion non fourni',
    ],
    context: ANTIGRAVITY_CONTEXT,
    folders: ['design: 17 $'],
    sessions: ['design: 17 $'],
  },
  tokens: {
    summary: ['Le 17 déc. : 6,6 M jetons.'],
    models: ['Claude Opus 5.5: 6,6 M'],
    hours: ANTIGRAVITY_HOURS,
    types: [ // 5; 0.6; 1, out of 6.6
      'Contexte relu (cache) 5 M, 1 $ jetons 76 % coût 5,9 %',
      'Sortie 600 k, 12 $ jetons 9,1 % coût 71 %',
      'Entrée neuve 1 M, 4 $ jetons 15 % coût 24 %',
      'Écriture du cache non fourni', 'Réflexion non fourni',
    ],
    context: ANTIGRAVITY_CONTEXT,
    folders: ['design: 6,6 M'],
    sessions: ['design: 6,6 M'],
  },
};
/** 37.20 + 17, and its Opus part 25.20 + 17; 9.16 + 6.6 and 7.16 + 6.6 M tokens. No figure of one tool is that much. */
const SUMS_OF_BOTH = /(?<![\d,])(54|42) \$|(?<![\d,])(15,8|13,8) M/;

for (const [way, start] of Object.entries(WAYS)) {
  // Both tools used Opus 5.5, and both worked on the 17th: figures grouped by model or by day could easily mix
  test(`Claude and Antigravity are never added up: ${way}`, () => visit(browser, start, data, async page => {
    const expectOnly = async (split, otherFolders) => {
      assert.deepEqual(await breakdown(page), split);
      await expectNowhere(page, SUMS_OF_BOTH);
      await expectNowhere(page, otherFolders);
    };
    for (const unit of ['dollars', 'tokens']) {
      await chooseUnit(page, unit);
      await chooseTool(page, 'claude');
      await expectOnly(CLAUDE_SPLIT[unit], /\bdesign\b/);
      await chooseTool(page, 'antigravity');
      await expectOnly(ANTIGRAVITY_SPLIT[unit], /\b(shop|blog)\b/);
      await chooseTool(page, 'claude'); // nothing of Antigravity stays behind
      await expectOnly(CLAUDE_SPLIT[unit], /\bdesign\b/);
    }

    // The 17th alone: 12 for Claude, against 16 the day before; 17 for Antigravity, whose first day it is
    await chooseUnit(page, 'dollars');
    await page.locator('[data-periode-dates]').click();
    await page.locator('[data-date-debut]').fill('2026-12-17');
    await page.locator('[data-date-fin]').fill('2026-12-17');
    await page.locator('[data-dates-ok]').click();
    assert.match((await breakdown(page)).summary[0], /^Le 17 déc\. : 12 \$, contre 16 \$ la veille/);
    await chooseTool(page, 'antigravity');
    assert.deepEqual((await breakdown(page)).summary, ['Le 17 déc. : 17 $.']);
  }));
}

/**
 * Every text of the page with at least two letters: on screen, in the collapsed help and details of the caps, and for
 * screen readers. Commands and file names (`<code>`) are left out.
 * @param {import('playwright-core').Page} page page whose Settings menu is open
 * @returns {Promise<string[]>} texts, each one once
 */
const allTexts = async page => [...new Set((await page.evaluate(() => {
  for (const help of document.querySelectorAll('details')) help.open = true;
  for (const detail of document.querySelectorAll('.cc-plafond-suite')) detail.hidden = false;
  const texts = [], walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const parent = walker.currentNode.parentElement;
    if (parent.checkVisibility() && !parent.closest('code')) texts.push(walker.currentNode.data);
  }
  for (const name of ['aria-label', 'placeholder', 'title', 'data-absent']) {
    for (const el of document.querySelectorAll(`[${name}]`)) {
      if (el.checkVisibility()) texts.push(el.getAttribute(name));
    }
  }
  return texts;
})).map(clean))].filter(text => /\p{L}.*\p{L}/u.test(text)).sort();
/** Numbers and dates are written differently in each language: only the words tell whether a text was translated. */
const words = text => text.replace(/[^\p{L}]+/gu, ' ').trim();
/** Names, and words spelled the same: each one was checked by hand. A new one here needs the same check. */
const SAME_IN_BOTH_LANGUAGES = [
  'Antigravity', 'Auto', 'CSV', 'Claude Code', 'Claude Opus', 'Dates', 'English', 'Europe Paris', 'Français',
  'M h', // heat scale: "0 — 6.7 M / 2 h"
  'Op', 'Opus', 'Pause', 'Sessions', 'So', 'Sonnet', 'Source', 'blog', 'conso tokens', 'design', 'dollars', 'local',
  'session', 'sessions', 'shop',
];
const FRENCH_LETTERS = /[àâçéèêîôùû]/i;
/** The help quotes one message of Claude Code, "You've hit your weekly limit". */
const ENGLISH_WORDS = /\b(the|of|with|from|your(?! weekly limit))\b/i;

for (const [way, start] of Object.entries(WAYS)) {
  test(`English, then French, and the choice is kept: ${way}`, () => visit(browser, start, data, async page => {
    const expectFrench = async () => {
      assert.equal(await page.locator('html').getAttribute('lang'), 'fr');
      assert.deepEqual(await keyFigures(page), CLAUDE);
      assert.equal(await page.locator('#synthese').getAttribute('aria-label'), 'Chiffres clés');
      await expectNowhere(page, ENGLISH_WORDS);
    };
    // An English browser opens the page in English
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.deepEqual(await keyFigures(page), CLAUDE_IN_ENGLISH);
    assert.equal(await page.locator('#synthese').getAttribute('aria-label'), 'Key figures');
    assert.deepEqual(await planWeek(page), [
      'Current plan week, since Sunday, December 13 '
      + '$28, cap not estimated yet, against $9.20 the previous week. '
      + 'Reset on Sunday, December 20 at 11:00 AM, in 1 d 16 h.',
    ]);
    await expectNowhere(page, FRENCH_LETTERS);

    // Each tool and each unit has texts of its own. One left in the other language has the same words on both pages
    const same = new Set();
    for (const [tool, unit] of [
      ['antigravity', 'dollars'], ['antigravity', 'tokens'], ['claude', 'tokens'], ['claude', 'dollars'],
    ]) {
      await chooseTool(page, tool);
      await chooseUnit(page, unit);
      await openSettings(page); // a click elsewhere closed it
      await page.locator('[data-langue="en"]').click();
      const english = await allTexts(page), englishWords = new Set(english.map(words));
      const untranslated = english.filter(text => text !== 'Français' && FRENCH_LETTERS.test(text));
      assert.deepEqual(untranslated, [], `${tool}, ${unit}`);
      await page.locator('[data-langue="fr"]').click();
      const french = await allTexts(page);
      assert.deepEqual(french.filter(text => ENGLISH_WORDS.test(text)), [], `${tool}, ${unit}`);
      for (const text of french.map(words)) if (englishWords.has(text)) same.add(text);
    }
    assert.deepEqual([...same].sort(), SAME_IN_BOTH_LANGUAGES);
    await expectFrench();
    await page.reload();
    await waitForData(page);
    await expectFrench();
  }, { locale: 'en-US' }));
}

test('Refresh button: local server only, reads the new replies', async () => {
  const own = prepareSmallData(join(root, 'refresh'));
  await visit(browser, LOCAL_SERVER, own, async page => {
    const refresh = page.locator('[data-maj]').filter({ visible: true });
    assert.deepEqual(await visibleTexts(page.locator('[data-maj]')), ['Actualiser']);
    assert.equal(await page.locator('[data-recharger]').isVisible(), false);
    addReply(own.home);
    assert.deepEqual(await keyFigures(page), CLAUDE);

    await refresh.click();
    await page.locator('[data-maj-etat="ok"]').waitFor();
    assert.deepEqual(await visibleTexts(page.locator('[data-maj-etat]')), ['Mis à jour']);
    assert.match(clean(await page.locator('[data-maj-detail]').innerText()), /CONTRÔLES : OK$/);
    assert.equal(await refresh.isEnabled(), true);
    assert.deepEqual(await keyFigures(page), CLAUDE_WITH_NEW_REPLY);
    assert.deepEqual(await planWeek(page), planWeekText('48 $')); // 28 + 20
    await chooseTool(page, 'antigravity');
    assert.deepEqual(await keyFigures(page), ANTIGRAVITY);
  });
});

test('Reload link: local file only, shows the file written again meanwhile', async () => {
  const own = prepareSmallData(join(root, 'reload'));
  await visit(browser, LOCAL_FILE, own, async page => {
    assert.deepEqual(await visibleTexts(page.locator('[data-maj]')), []);
    addReply(own.home);
    update(own.env);
    assert.deepEqual(await keyFigures(page), CLAUDE);

    await Promise.all([page.waitForEvent('load'), page.locator('[data-recharger]').click()]);
    await waitForData(page);
    assert.deepEqual(await keyFigures(page), CLAUDE_WITH_NEW_REPLY);
  });
});

test('no reply yet: the page says so, without an error or a strange figure', async () => {
  const empty = prepareNoReply(join(root, 'no-reply'));
  for (const start of Object.values(WAYS)) {
    await visit(browser, start, empty, async page => {
      const message = await page.locator('#synthese').evaluate(el => getComputedStyle(el, '::before').content);
      assert.equal(message, '"Aucune donnée à afficher"');
      assert.deepEqual(await keyFigures(page), []);
      assert.deepEqual(await planWeek(page), ['Semaine de forfait Aucune donnée à afficher']);
      assert.deepEqual(await visibleTexts(page.locator('[data-draw="vueResume"]')), ['—']);
      assert.deepEqual(await visibleTexts(page.locator('[data-erreur-lot], [data-erreur="1"], [data-sources]')), []);
      assert.equal(await page.locator('.dash-skeleton').filter({ visible: true }).count(), 0); // still loading
      await expectNowhere(page, /NaN|undefined|null|Infinity|∞|\$/);
    });
  }
});

/**
 * Puts the mouse on a shape and reads the tooltip. The page draws its charts again once, just after it opens, which
 * removes a tooltip shown at that moment: the mouse then leaves and comes back.
 */
async function hoverText(page, target) {
  let texts = [];
  for (let tries = 0; tries < 5 && !texts.length; tries++) {
    await page.mouse.move(0, 0);
    await page.locator(target).hover();
    texts = await visibleTexts(page.locator('.cc-tip'));
  }
  return texts.join();
}
const readText = async (page, name) => (await visibleTexts(page.locator(`[data-draw="${name}"]`))).join();
const summary = page => readText(page, 'vueResume');
const COLUMNS = '[data-draw="vueTendances"] svg rect[fill="transparent"]'; // one for the mouse in each, even empty
const BARS = '[data-draw="vueTendances"] svg path:not(.domain)'; // one for each model that replied
const SQUARES = '[data-draw="vueHeures"] .cc-vue-cases rect';
const COLORED = `${SQUARES}:not([style*="fill: var(--cc-heures-vide)"])`; // with at least one reply
/** Title, number of columns and of bars, tooltips of the first and last columns. */
const trends = async page => [
  await readText(page, 'vueTitreTendances'), await page.locator(COLUMNS).count(), await page.locator(BARS).count(),
  await hoverText(page, `${COLUMNS} >> nth=0`), await hoverText(page, `${COLUMNS} >> nth=-1`),
];
/** Title, number of squares (12 slots of 2 hours in each column) and of colored ones, tooltips at this hour. */
const hoursAt = hour => async page => {
  const squares = await page.locator(SQUARES).count(), row = hour / 2;
  return [
    await readText(page, 'vueGrainHeures'), squares, await page.locator(COLORED).count(),
    await hoverText(page, `${SQUARES} >> nth=${row}`), await hoverText(page, `${SQUARES} >> nth=${squares - 12 + row}`),
  ];
};
/**
 * Summary, first key figure, number of sessions, columns and bars of the trends by day, squares and colored ones of the
 * hours by day, and the period named in the card on cache rebuilds (Claude only).
 */
const period = async page => {
  const figures = await visibleTexts(page.locator('#synthese .cc-vue-chiffre')), drawn = [];
  for (const shapes of [COLUMNS, BARS, SQUARES, COLORED]) drawn.push(await page.locator(shapes).count());
  return [await summary(page), figures[0], figures[2], ...drawn, ...await visibleTexts(page.locator('[data-per]'))];
};
const folders = async page => (await breakdown(page)).folders.join();
const firstLink = async page => (await visibleTexts(page.locator('.cc-nav a'))).at(0);
const background = page => page.evaluate(() => {
  const canvas = document.createElement('canvas').getContext('2d');
  canvas.fillStyle = getComputedStyle(document.body).backgroundColor;
  canvas.fillRect(0, 0, 1, 1);
  const [red, green, blue] = canvas.getImageData(0, 0, 1, 1).data;
  return red + green + blue < 384 ? 'dark' : 'light';
});

/** Amounts are written once, [dollars, tokens]: the page shows the chosen unit first, and the other one by its name. */
const pick = (unit, [dollars, tokens]) => (unit === 'dollars' ? dollars : tokens);
const otherUnit = (unit, [dollars, tokens]) => (unit === 'dollars' ? `Jetons : ${tokens}` : `Coût : ${dollars}`);
const slotTip = (unit, title, amount, replies) => (
  `${title} ${pick(unit, amount)} ${otherUnit(unit, amount)} Réponses : ${replies}`
);
const columnTip = (unit, title, amount, replies, models) => [
  title, `Total : ${pick(unit, amount)}`, ...models.map(([name, own]) => `${name} : ${pick(unit, own)}`),
  otherUnit(unit, amount), `Réponses : ${replies}`,
].join(' ');
const twice = text => [text, text]; // a single column: the first one and the last one

/**
 * For each tool, each group of buttons: what to read on the page, and what it must say after a click on each button, in
 * this order. The first group ends on the chosen unit, the trends and the hours on days.
 */
const CHOICES = {
  claude: unit => {
    const all = ['37 $', '9,2 M'], lastWeek = ['28 $', '8,7 M']; // without the 9.20 and 0.46 M of the 10th
    const total = of => `Du 10 déc. au 17 déc. : ${of === 'dollars' ? '37 $' : '9,2 M jetons'}.`;
    const what = pick(unit, ['Coût', 'Jetons']);
    const the10th = [['9,20 $', '460 k'], 1, [['Opus 5.5', ['9,20 $', '460 k']]]];
    const the17th = [['12 $', '2 M'], 1, [['Sonnet 5.5', ['12 $', '2 M']]]];
    const whole = [total(unit), pick(unit, all), '3', 8, 3, 96, 3];
    return [
      ['data-unite', summary, unit === 'dollars'
        ? [['jetons', total('tokens')], ['usd', total('dollars')]]
        : [['usd', total('dollars')], ['jetons', total('tokens')]]],
      ['data-grain', trends, [
        // Plan weeks, from Sunday 6 and from Sunday 13: Opus alone, then Opus (14 + 2; 1.5 + 5.2 M) and Sonnet
        ['semaines', [`${what} par semaine de forfait`, 2, 3,
          columnTip(unit, 'Du dimanche 6 décembre 11:00 au dimanche 13 décembre 11:00 (Europe/Paris)', ...the10th),
          columnTip(unit, 'Du dimanche 13 décembre 11:00 au dimanche 20 décembre 11:00 (Europe/Paris)', lastWeek, 3, [
            ['Opus 5.5', ['16 $', '6,7 M']], ['Sonnet 5.5', ['12 $', '2 M']],
          ])]],
        ['mois', [`${what} par mois`, 1, 2, ...twice(columnTip(unit, 'Décembre 2026', all, 4, [
          ['Opus 5.5', ['25 $', '7,2 M']], ['Sonnet 5.5', ['12 $', '2 M']],
        ]))]],
        // From the 10th to the 17th, with replies on the 10th, 16th and 17th
        ['jours', [`${what} par jour`, 8, 3,
          columnTip(unit, 'jeudi 10 décembre', ...the10th), columnTip(unit, 'jeudi 17 décembre', ...the17th)]],
      ]],
      ['data-grain-heures', hoursAt(10), [
        // From Monday 7 and from Monday 14, without the days outside the period
        ['semaines', ['Semaine par semaine, du lundi au dimanche · 2 semaines', 24, 2,
          slotTip(unit, 'du 10 déc. au 13 déc., 10 h à 12 h', ['9,20 $', '460 k'], 1),
          slotTip(unit, 'du 14 déc. au 17 déc., 10 h à 12 h', lastWeek, 3)]],
        ['mois', ['Mois par mois · 1 mois', 12, 1,
          ...twice(slotTip(unit, 'du 10 déc. au 17 déc., 10 h à 12 h', all, 4))]],
        ['jours', ['Jour par jour · 8 jours', 96, 3,
          slotTip(unit, 'jeudi 10 décembre, 10 h à 12 h', ['9,20 $', '460 k'], 1),
          slotTip(unit, 'jeudi 17 décembre, 10 h à 12 h', ['12 $', '2 M'], 1)]],
      ]],
      ['data-periode', period, [
        ['7', [`Du 11 déc. au 17 déc. : ${pick(unit, ['28 $', '8,7 M jetons'])}.`, pick(unit, lastWeek), '2',
          7, 2, 84, 2, 'sur les 7 derniers jours de données']],
        ['30', [...whole, 'sur les 30 derniers jours de données']],
        ['90', [...whole, 'sur les 90 derniers jours de données']],
        ['365', [...whole, 'sur les 365 derniers jours de données']],
        ['tout', [...whole, 'depuis le début des données']],
      ]],
    ];
  },
  // Two replies on Thursday 17, between 14:00 and 16:00: the same figures whatever the period
  antigravity: unit => {
    const all = ['17 $', '6,6 M'], total = of => `Le 17 déc. : ${of === 'dollars' ? '17 $' : '6,6 M jetons'}.`;
    const what = pick(unit, ['Coût', 'Jetons']);
    const column = title => [1, 1, ...twice(columnTip(unit, title, all, 2, [['Claude Opus 5.5', all]]))];
    const squares = [12, 1, ...twice(slotTip(unit, 'jeudi 17 décembre, 14 h à 16 h', all, 2))];
    return [
      ['data-unite', summary, unit === 'dollars'
        ? [['jetons', total('tokens')], ['usd', total('dollars')]]
        : [['usd', total('dollars')], ['jetons', total('tokens')]]],
      ['data-grain', trends, [
        ['semaines', [`${what} par semaine`, ...column('Du lundi 14 décembre au dimanche 20 décembre')]],
        ['mois', [`${what} par mois`, ...column('Décembre 2026')]],
        ['jours', [`${what} par jour`, ...column('jeudi 17 décembre')]],
      ]],
      ['data-grain-heures', hoursAt(14), [
        ['semaines', ['Semaine par semaine, du lundi au dimanche · 1 semaine', ...squares]],
        ['mois', ['Mois par mois · 1 mois', ...squares]], ['jours', ['Jour par jour · 1 jour', ...squares]],
      ]],
      ['data-periode', period, ['7', '30', '90', '365', 'tout'].map(p => [
        p, [total(unit), pick(unit, all), '1', 1, 1, 12, 1],
      ])],
    ];
  },
};
/** Same, inside the Settings menu. Folder numbers: by cost for Claude, then those only Antigravity knows. */
const settings = (hidden, shown) => [
  // On a computer that asks for light
  ['data-theme-choix', background, [['dark', 'dark'], ['light', 'light'], ['auto', 'light']]],
  ['data-anonyme', folders, [['1', hidden], ['0', shown]]],
  ['data-langue', firstLink, [['en', 'Overview'], ['fr', 'Synthèse']]],
];
const SETTINGS = {
  claude: settings('Dossier 1: 25 $,Dossier 2: 12 $', 'shop: 25 $,blog: 12 $'),
  antigravity: settings('Dossier 3: 17 $', 'design: 17 $'),
};
/** Typical week, from Monday to Sunday: 12 slots of 2 hours each day. */
const typical = (day, hour) => `[data-draw="vueSemaine"] .cc-vue-cases rect >> nth=${day * 12 + hour / 2}`;
const cap = position => `[data-draw="chPlafond"] rect[fill="transparent"] >> nth=${position}`;
const SESSION = '[data-draw="vueSessions"] tr >> nth=0';
/** Tooltips no button changes: where the mouse goes, and what they must say. */
const TOOLTIPS = {
  claude: unit => [
    // The only Wednesday: 14 + 2; 1.5 + 5.2 M. Only the typical week names its busiest slot
    [typical(2, 10), slotTip(unit, 'Un mercredi moyen, 10 h à 12 h · Créneau record', ['16 $', '6,7 M'], 2)],
    // Two Thursdays, the 10th and the 17th: (9.20 + 12) / 2 = 10.60; (0.46 + 2) / 2 = 1.23 M; (1 + 1) / 2
    [typical(3, 10), slotTip(unit, 'Un jeudi moyen, 10 h à 12 h', ['11 $', '1,2 M'], 1)],
    // No message saying the limit was reached: the cap is at least what was spent. In tokens, caps count the output
    // only: 0.46 M on the 10th, then 0.5 + 1 = 1.5 M
    [cap(0), `Semaine du dim. 6 déc. 100 % hebdo : pas atteint ${pick(unit, [
      'Consommé : 9,20 $ Plafond : au moins 9,20 $',
      'Consommé (sortie) : 460 k Consommé en $ : 9,20 $ Plafond (sortie) : au moins 460 k',
    ])}`],
    [cap(-1), `Semaine du dim. 13 déc. 100 % hebdo : en cours ${pick(unit, [
      'Consommé : 28 $ Plafond : au moins 28 $',
      'Consommé (sortie) : 1,5 M Consommé en $ : 28 $ Plafond (sortie) : au moins 1,5 M',
    ])}`],
    [SESSION, 'Opus 5.5 Contexte relu (cache) : 5 M Entrée neuve : 1 M Écriture du cache : 200 k Sortie : 500 k '
      + 'Sous-agents : 0'],
  ],
  antigravity: unit => [
    [typical(3, 14), slotTip(unit, 'Un jeudi moyen, 14 h à 16 h · Créneau record', ['17 $', '6,6 M'], 2)],
    [SESSION, 'Claude Opus 5.5 Contexte relu (cache) : 5 M Entrée neuve : 1 M Écriture du cache : non fourni '
      + 'Sortie : 600 k Sous-agents : 0'],
  ],
};
const STRANGE = /NaN|undefined|\bnull\b|Infinity|∞/;

for (const [way, start] of Object.entries(WAYS)) {
  test(`period, unit, granularity, theme, folder names, language, tooltips: ${way}`, () => (
    visit(browser, start, data, async page => {
      await page.emulateMedia({ colorScheme: 'light' });
      const clickAll = async choices => {
        for (const [attribute, read, expected] of choices) {
          const buttons = page.locator(`[${attribute}]`).filter({ visible: true });
          assert.equal(await buttons.count(), expected.length, attribute);
          for (const [value, result] of expected) {
            const button = page.locator(`[${attribute}="${value}"]`);
            await button.click();
            assert.equal(await button.getAttribute('aria-pressed'), 'true');
            assert.deepEqual(await read(page), result, `${attribute}="${value}"`);
            if (attribute === 'data-anonyme' && value === '1') await expectNowhere(page, /\b(shop|blog|design)\b/);
            await expectNowhere(page, STRANGE);
          }
        }
      };
      for (const tool of ['claude', 'antigravity']) {
        await chooseTool(page, tool);
        for (const unit of ['tokens', 'dollars']) {
          await clickAll(CHOICES[tool](unit));
          for (const [target, text] of TOOLTIPS[tool](unit)) assert.equal(await hoverText(page, target), text, unit);
        }
        await openSettings(page);
        await clickAll(SETTINGS[tool]);
        await page.locator('[data-reglages-bouton]').click(); // closes it
      }

      // The choice is kept, on a computer that asks for the other colors; "auto" follows the computer
      const themeAfterReload = async (choice, colorScheme) => {
        await openSettings(page);
        await page.locator(`[data-theme-choix="${choice}"]`).click();
        await page.emulateMedia({ colorScheme });
        await page.reload();
        await waitForData(page);
        return background(page);
      };
      assert.equal(await themeAfterReload('dark', 'light'), 'dark');
      assert.equal(await themeAfterReload('light', 'dark'), 'light');
      assert.equal(await themeAfterReload('auto', 'dark'), 'dark');
    })
  ));
}

test('a console message, a script error or a request to the Internet makes a visit fail', async () => {
  const provoke = page => page.evaluate(async () => {
    console.error('on purpose');
    console.warn('on purpose');
    console.assert(false, 'on purpose');
    queueMicrotask(() => { throw new Error('thrown on purpose'); });
    await new Promise(resolve => { new WebSocket('wss://sonar.invalid/').onclose = resolve; });
    await fetch('https://sonar.invalid/').catch(() => {});
  });
  const expected = [
    'console error: on purpose', 'console warning: on purpose', 'console assert: on purpose',
    'script error: thrown on purpose', 'request: wss://sonar.invalid/', 'request: https://sonar.invalid/',
  ];
  const missing = problems => expected.filter(problem => !problems.includes(problem));
  await assert.rejects(visit(browser, LOCAL_FILE, data, provoke), e => assert.deepEqual(missing(e.actual), []) ?? true);
  // When the test itself fails too, its own error comes first
  await assert.rejects(visit(browser, LOCAL_FILE, data, async page => {
    await provoke(page);
    throw new Error('figure missing');
  }), e => e.message.startsWith('figure missing\nMeanwhile:\n')
    && assert.deepEqual(missing(e.message.split('\n')), []) === undefined);
});

test('the server stops, and the first error stays, even when the browser cannot be closed', async () => {
  let url;
  const start = async from => {
    const server = await LOCAL_SERVER(from);
    ({ url } = server);
    return server;
  };
  const realCloses = [];
  const closingWith = close => ({
    newContext: async options => {
      const context = await browser.newContext(options), realClose = context.close.bind(context);
      realCloses.push(realClose);
      context.close = () => close(realClose);
      return context;
    },
  });
  const crashed = closingWith(realClose => realClose().then(() => { throw new Error('browser gone'); }));
  const frozen = closingWith(() => new Promise(() => {}));
  const figureMissing = async () => { throw new Error('figure missing'); };
  for (const [broken, closeMs, reason] of [
    [crashed, undefined, 'closing: browser gone'], [frozen, 100, 'closing: no answer after 100 ms'],
  ]) {
    await assert.rejects(visit(broken, start, data, figureMissing, { closeMs }), {
      message: `figure missing\nMeanwhile:\n${reason}`,
    });
    await assert.rejects(fetch(url));
    await assert.rejects(visit(broken, start, data, async () => {}, { closeMs }), e => e.actual.join() === reason);
    await assert.rejects(fetch(url));
  }
  for (const realClose of realCloses) await realClose();

  const frozenFromTheStart = { newContext: () => new Promise(() => {}) };
  await assert.rejects(visit(frozenFromTheStart, start, data, async () => {}, { visitMs: 100 }), {
    message: 'no answer after 100 ms',
  });
  await assert.rejects(fetch(url));

  const notStopping = async from => ({
    ...await LOCAL_FILE(from), stop: async () => { throw new Error('still there'); },
  });
  await assert.rejects(visit(browser, notStopping, data, figureMissing), {
    message: 'figure missing\nMeanwhile:\nstopping: still there',
  });
});
