// What a user reads on the dashboard, in a real browser. Expected texts are worked out by hand from small-data.mjs.
// Every visit also fails on an error, in the console or not, and on a request to the Internet: see visit().
import '../dashboard/clean-env.mjs';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser, visit, waitForData, WAYS } from './open-dashboard.mjs';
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
    await browser?.close();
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
const openSettings = page => page.locator('[data-reglages-bouton]').click();

const PRICE_NOTE = 'ce que coûterait la même conso à l’API, pas une facture Aujourd\'hui, journée en cours :';
const CLAUDE = [
  `Équivalent API 37 $ ${PRICE_NOTE} 0 $`, // 9.20 + 14 + 2 + 12 = 37.20; nothing on the 18th
  'Réponses 4 sous-agents compris',
  'Sessions 3 aucune avec sous-agents',
  'Jetons 9,2 M 4,06 $ par million', // 0.46 + 1.5 + 5.2 + 2 = 9.16; 37.20 / 9.16
  'Coût par réponse 9,300 $ 12 $ par session', // 37.20 / 4; 37.20 / 3 = 12.40
  'Contexte relu depuis le cache 69 % de tout ce qui est envoyé au modèle', // 5 read / (2 input + 0.2 write + 5 read)
  'Par jour actif 12 $ 3 jours actifs sur 8', // 37.20 / 3; the 10th, 16th and 17th, out of the 10th to the 17th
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
// Reset on Sunday 20 at 10:00 UTC, 40 h after the frozen clock
const planWeekText = used => [
  'Semaine de forfait en cours, depuis le dimanche 13 décembre '
  + `${used}, plafond pas encore estimé, contre 9,20 $ la semaine précédente. `
  + 'Remise à zéro dimanche 20 décembre à 11:00, dans 1 j 16 h.',
];

for (const [way, start] of Object.entries(WAYS)) {
  test(`key figures of both tools: ${way}`, () => visit(browser, start, data, async page => {
    assert.deepEqual(await keyFigures(page), CLAUDE);
    assert.deepEqual([await isPressed(page, 'claude'), await isPressed(page, 'antigravity')], ['true', 'false']);
    assert.deepEqual(await planWeek(page), planWeekText('28 $')); // 14 + 2 + 12 this week, 9.20 the week before

    await chooseTool(page, 'antigravity');
    assert.deepEqual([await isPressed(page, 'claude'), await isPressed(page, 'antigravity')], ['false', 'true']);
    assert.deepEqual(await keyFigures(page), ANTIGRAVITY);
    assert.equal(await page.locator('#forfait').isVisible(), false); // plan week: Claude Code only
  }));
}

/** Everywhere a tool's total is split or repeated: top of the page, models, hours, folders, sessions. */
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
    folders: await amounts('[data-draw="vueDossiers"] button', 'span', 'b'),
    sessions: await amounts('[data-draw="vueSessions"] tr', '.cc-vue-dossier', 'td.cc-num > b'),
  };
}
const hoursOfDay = (morning, afternoon) => [
  'Nuit 0 h – 6 h 0 %', `Matin 6 h – 12 h ${morning}`, `Après-midi 12 h – 18 h ${afternoon}`, 'Soir 18 h – 24 h 0 %',
];
const CLAUDE_HOURS = hoursOfDay('PIC 100 %', '0 %'); // all at 10:00 UTC, 11:00 in Paris
const ANTIGRAVITY_HOURS = hoursOfDay('0 %', 'PIC 100 %'); // all at 14:00 UTC, 15:00 in Paris
const CLAUDE_SPLIT = {
  dollars: {
    summary: ['Du 10 déc. au 17 déc. : 37 $.'],
    models: ['Opus 5.5: 25 $', 'Sonnet 5.5: 12 $'], // 9.20 + 14 + 2 = 25.20
    hours: CLAUDE_HOURS,
    folders: ['shop: 25 $', 'blog: 12 $'],
    sessions: ['shop: 16 $', 'blog: 12 $', 'shop: 9,20 $'], // 14 + 2
  },
  tokens: {
    summary: ['Du 10 déc. au 17 déc. : 9,2 M jetons.'],
    models: ['Opus 5.5: 7,2 M', 'Sonnet 5.5: 2 M'], // 0.46 + 1.5 + 5.2 = 7.16
    hours: CLAUDE_HOURS,
    folders: ['shop: 7,2 M', 'blog: 2 M'],
    sessions: ['shop: 6,7 M', 'blog: 2 M', 'shop: 460 k'], // 1.5 + 5.2
  },
};
const ANTIGRAVITY_SPLIT = {
  dollars: {
    summary: ['Le 17 déc. : 17 $.'],
    models: ['Claude Opus 5.5: 17 $'], // without the effort suffix ("-high")
    hours: ANTIGRAVITY_HOURS,
    folders: ['design: 17 $'],
    sessions: ['design: 17 $'],
  },
  tokens: {
    summary: ['Le 17 déc. : 6,6 M jetons.'],
    models: ['Claude Opus 5.5: 6,6 M'],
    hours: ANTIGRAVITY_HOURS,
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
      await page.locator(`[data-unite="${unit === 'tokens' ? 'jetons' : 'usd'}"]`).click();
      await chooseTool(page, 'claude');
      await expectOnly(CLAUDE_SPLIT[unit], /\bdesign\b/);
      await chooseTool(page, 'antigravity');
      await expectOnly(ANTIGRAVITY_SPLIT[unit], /\b(shop|blog)\b/);
      await chooseTool(page, 'claude'); // nothing of Antigravity stays behind
      await expectOnly(CLAUDE_SPLIT[unit], /\bdesign\b/);
    }

    // The 17th alone: 12 for Claude, against 16 the day before; 17 for Antigravity, whose first day it is
    await page.locator('[data-unite="usd"]').click();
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
 * Every text of the page with at least two letters: on screen, in the collapsed help, and for screen readers. Commands
 * and file names (`<code>`) are left out.
 * @param {import('playwright-core').Page} page page whose Settings menu is open
 * @returns {Promise<string[]>} texts, each one once
 */
const allTexts = async page => [...new Set((await page.evaluate(() => {
  for (const help of document.querySelectorAll('details')) help.open = true;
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
/** Names, and words spelled the same: each one was checked by hand. A new one here needs the same check. */
const SAME_IN_BOTH_LANGUAGES = [
  '1 session', '100 % local', '3 sessions', 'Antigravity', 'Auto', 'Claude Code', 'Claude Opus 5.5', 'Dates…',
  'English', 'Europe/Paris', 'Français', 'Op', 'Opus 5.5', 'Pause', 'Sessions', 'So', 'Sonnet 5.5', 'Source', 'blog',
  'conso-tokens', 'design', 'dollars', 'shop', '⬇ CSV',
];

for (const [way, start] of Object.entries(WAYS)) {
  test(`English, then French, and the choice is kept: ${way}`, () => visit(browser, start, data, async page => {
    const expectFrench = async () => {
      assert.equal(await page.locator('html').getAttribute('lang'), 'fr');
      assert.deepEqual(await keyFigures(page), CLAUDE);
      assert.equal(await page.locator('#synthese').getAttribute('aria-label'), 'Chiffres clés');
      // The help quotes one message of Claude Code, "You've hit your weekly limit"
      await expectNowhere(page, /\b(the|of|with|from|your(?! weekly limit))\b/i);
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
    await expectNowhere(page, /[àâçéèêîôùû]/i);

    // Each tool and each unit has texts of its own. One left in the other language would be the same on both pages
    for (const view of ['antigravity usd', 'antigravity jetons', 'claude jetons', 'claude usd']) {
      const [tool, unit] = view.split(' ');
      await chooseTool(page, tool);
      await page.locator(`[data-unite="${unit}"]`).click();
      await openSettings(page); // a click elsewhere closed it
      await page.locator('[data-langue="en"]').click();
      const english = new Set(await allTexts(page));
      await page.locator('[data-langue="fr"]').click();
      const same = (await allTexts(page)).filter(text => english.has(text));
      assert.deepEqual(same.filter(text => !SAME_IN_BOTH_LANGUAGES.includes(text)), [], view);
    }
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

const summary = async page => (await visibleTexts(page.locator('[data-draw="vueResume"]'))).join();
const count = (page, name, shapes) => page.locator(`[data-draw="${name}"] ${shapes}`).count();
/** Title and number of bars: each column has one transparent shape for the mouse. */
const trends = async page => [
  (await visibleTexts(page.locator('[data-draw="vueTitreTendances"]'))).join(),
  await count(page, 'vueTendances', 'svg rect[fill="transparent"]'),
];
/** Title and number of squares: 12 slots of 2 hours for each day, week or month. */
const hours = async page => [
  (await visibleTexts(page.locator('[data-draw="vueGrainHeures"]'))).join(),
  await count(page, 'vueHeures', '.cc-vue-cases rect'),
];
/** Summary, first key figure, number of sessions, and the period named in the card on cache rebuilds (Claude only). */
const period = async page => {
  const figures = await visibleTexts(page.locator('#synthese .cc-vue-chiffre'));
  return [await summary(page), figures[0], figures[2], ...await visibleTexts(page.locator('[data-per]'))];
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
/** The whole history: the same figures for every period but the last 7 days. */
const wholePeriods = (...figures) => [
  ['30', [...figures, 'sur les 30 derniers jours de données']],
  ['90', [...figures, 'sur les 90 derniers jours de données']],
  ['365', [...figures, 'sur les 365 derniers jours de données']], ['tout', [...figures, 'depuis le début des données']],
];
/**
 * For each tool and unit, each group of buttons: what to read on the page, and what it must say after a click on each
 * button, in this order. The first group ends on the unit of its own view.
 */
const CHOICES = {
  claude: {
    dollars: [
      ['data-unite', summary, [
        ['jetons', 'Du 10 déc. au 17 déc. : 9,2 M jetons.'], ['usd', 'Du 10 déc. au 17 déc. : 37 $.'],
      ]],
      ['data-periode', period, [
        // Without the $9.20 and the session of the 10th
        ['7', ['Du 11 déc. au 17 déc. : 28 $.', '28 $', '2', 'sur les 7 derniers jours de données']],
        ...wholePeriods('Du 10 déc. au 17 déc. : 37 $.', '37 $', '3'),
      ]],
      // From the 10th to the 17th; the plan weeks from Sunday 6 and from Sunday 13
      ['data-grain', trends, [
        ['jours', ['Coût par jour', 8]], ['mois', ['Coût par mois', 1]],
        ['semaines', ['Coût par semaine de forfait', 2]],
      ]],
      ['data-grain-heures', hours, [
        // From Monday 7 and from Monday 14
        ['semaines', ['Semaine par semaine, du lundi au dimanche · 2 semaines', 24]],
        ['mois', ['Mois par mois · 1 mois', 12]], ['jours', ['Jour par jour · 8 jours', 96]],
      ]],
    ],
    tokens: [
      ['data-unite', summary, [
        ['usd', 'Du 10 déc. au 17 déc. : 37 $.'], ['jetons', 'Du 10 déc. au 17 déc. : 9,2 M jetons.'],
      ]],
      ['data-periode', period, [
        // Without the 0.46 M of the 10th: 1.5 + 5.2 + 2 = 8.7
        ['7', ['Du 11 déc. au 17 déc. : 8,7 M jetons.', '8,7 M', '2', 'sur les 7 derniers jours de données']],
        ...wholePeriods('Du 10 déc. au 17 déc. : 9,2 M jetons.', '9,2 M', '3'),
      ]],
      ['data-grain', trends, [
        ['jours', ['Jetons par jour', 8]], ['mois', ['Jetons par mois', 1]],
        ['semaines', ['Jetons par semaine de forfait', 2]],
      ]],
      ['data-grain-heures', hours, [
        ['semaines', ['Semaine par semaine, du lundi au dimanche · 2 semaines', 24]],
        ['mois', ['Mois par mois · 1 mois', 12]], ['jours', ['Jour par jour · 8 jours', 96]],
      ]],
    ],
  },
  antigravity: {
    dollars: [
      ['data-unite', summary, [['jetons', 'Le 17 déc. : 6,6 M jetons.'], ['usd', 'Le 17 déc. : 17 $.']]],
      ['data-periode', period, ['7', '30', '90', '365', 'tout'].map(p => [p, ['Le 17 déc. : 17 $.', '17 $', '1']])],
      ['data-grain', trends, [
        ['jours', ['Coût par jour', 1]], ['mois', ['Coût par mois', 1]], ['semaines', ['Coût par semaine', 1]],
      ]],
      ['data-grain-heures', hours, [
        ['semaines', ['Semaine par semaine, du lundi au dimanche · 1 semaine', 12]],
        ['mois', ['Mois par mois · 1 mois', 12]], ['jours', ['Jour par jour · 1 jour', 12]],
      ]],
    ],
    tokens: [
      ['data-unite', summary, [['usd', 'Le 17 déc. : 17 $.'], ['jetons', 'Le 17 déc. : 6,6 M jetons.']]],
      ['data-periode', period, ['7', '30', '90', '365', 'tout'].map(p => [
        p, ['Le 17 déc. : 6,6 M jetons.', '6,6 M', '1'],
      ])],
      ['data-grain', trends, [
        ['jours', ['Jetons par jour', 1]], ['mois', ['Jetons par mois', 1]], ['semaines', ['Jetons par semaine', 1]],
      ]],
      ['data-grain-heures', hours, [
        ['semaines', ['Semaine par semaine, du lundi au dimanche · 1 semaine', 12]],
        ['mois', ['Mois par mois · 1 mois', 12]], ['jours', ['Jour par jour · 1 jour', 12]],
      ]],
    ],
  },
};
/** Same, inside the Settings menu. Folder numbers: by cost for Claude, then those only Antigravity knows. */
const settings = (hidden, shown) => [
  // The computer asks for dark
  ['data-theme-choix', background, [['dark', 'dark'], ['light', 'light'], ['auto', 'dark']]],
  ['data-anonyme', folders, [['1', hidden], ['0', shown]]],
  ['data-langue', firstLink, [['en', 'Overview'], ['fr', 'Synthèse']]],
];
const SETTINGS = {
  claude: settings('Dossier 1: 25 $,Dossier 2: 12 $', 'shop: 25 $,blog: 12 $'),
  antigravity: settings('Dossier 3: 17 $', 'design: 17 $'),
};
/** Heat maps are drawn day by day, 12 slots of 2 hours each. */
const slot = (day, hour) => `.cc-vue-cases rect >> nth=${day * 12 + hour / 2}`;
const FIRST_COLUMN = 'rect[fill="transparent"] >> nth=0', FIRST_SESSION = 'tr >> nth=0';
const CLAUDE_FIRST_SESSION = [FIRST_SESSION, 'Opus 5.5 Contexte relu (cache) : 5 M Entrée neuve : 1 M '
  + 'Écriture du cache : 200 k Sortie : 500 k Sous-agents : 0'];
const ANTIGRAVITY_FIRST_SESSION = [FIRST_SESSION, 'Claude Opus 5.5 Contexte relu (cache) : 5 M Entrée neuve : 1 M '
  + 'Écriture du cache : non fourni Sortie : 600 k Sous-agents : 0'];
const CLAUDE_FIRST_WEEK = 'Du dimanche 6 décembre 11:00 au dimanche 13 décembre 11:00 (Europe/Paris)';
const ANTIGRAVITY_WEEK = 'Du lundi 14 décembre au dimanche 20 décembre';
/** Where the mouse goes in each chart and in the sessions, and what the tooltip must say. */
const TOOLTIPS = {
  claude: {
    dollars: {
      vueTendances: [FIRST_COLUMN, `${CLAUDE_FIRST_WEEK} Total : 9,20 $ Opus 5.5 : 9,20 $ Jetons : 460 k Réponses : 1`],
      vueHeures: [slot(0, 10), 'jeudi 10 décembre, 10 h à 12 h 9,20 $ Jetons : 460 k Réponses : 1'],
      // Two Thursdays, the 10th and the 17th: (9.20 + 12) / 2 = 10.60; (0.46 + 2) / 2 = 1.23 M; (1 + 1) / 2
      vueSemaine: [slot(3, 10), 'Un jeudi moyen, 10 h à 12 h 11 $ Jetons : 1,2 M Réponses : 1'],
      // No message saying the limit was reached: the cap is at least what was spent
      chPlafond: [FIRST_COLUMN, 'Semaine du dim. 6 déc. 100 % hebdo : pas atteint '
        + 'Consommé : 9,20 $ Plafond : au moins 9,20 $'],
      vueSessions: CLAUDE_FIRST_SESSION,
    },
    tokens: {
      vueTendances: [FIRST_COLUMN, `${CLAUDE_FIRST_WEEK} Total : 460 k Opus 5.5 : 460 k Coût : 9,20 $ Réponses : 1`],
      vueHeures: [slot(0, 10), 'jeudi 10 décembre, 10 h à 12 h 460 k Coût : 9,20 $ Réponses : 1'],
      vueSemaine: [slot(3, 10), 'Un jeudi moyen, 10 h à 12 h 1,2 M Coût : 11 $ Réponses : 1'],
      // Caps count output tokens only: here the 0.46 M of the 10th
      chPlafond: [FIRST_COLUMN, 'Semaine du dim. 6 déc. 100 % hebdo : pas atteint Consommé (sortie) : 460 k '
        + 'Consommé en $ : 9,20 $ Plafond (sortie) : au moins 460 k'],
      vueSessions: CLAUDE_FIRST_SESSION,
    },
  },
  // Only the typical week names its busiest slot
  antigravity: {
    dollars: {
      vueTendances: [FIRST_COLUMN, `${ANTIGRAVITY_WEEK} `
        + 'Total : 17 $ Claude Opus 5.5 : 17 $ Jetons : 6,6 M Réponses : 2'],
      vueHeures: [slot(0, 14), 'jeudi 17 décembre, 14 h à 16 h 17 $ Jetons : 6,6 M Réponses : 2'],
      vueSemaine: [slot(3, 14), 'Un jeudi moyen, 14 h à 16 h · Créneau record 17 $ Jetons : 6,6 M Réponses : 2'],
      vueSessions: ANTIGRAVITY_FIRST_SESSION,
    },
    tokens: {
      vueTendances: [FIRST_COLUMN, `${ANTIGRAVITY_WEEK} `
        + 'Total : 6,6 M Claude Opus 5.5 : 6,6 M Coût : 17 $ Réponses : 2'],
      vueHeures: [slot(0, 14), 'jeudi 17 décembre, 14 h à 16 h 6,6 M Coût : 17 $ Réponses : 2'],
      vueSemaine: [slot(3, 14), 'Un jeudi moyen, 14 h à 16 h · Créneau record 6,6 M Coût : 17 $ Réponses : 2'],
      vueSessions: ANTIGRAVITY_FIRST_SESSION,
    },
  },
};
/**
 * Puts the mouse on a chart and reads the tooltip. The page draws its charts again once, just after it opens, which
 * removes a tooltip shown at that moment: the mouse then leaves and comes back.
 */
async function hoverText(page, name, target) {
  let texts = [];
  for (let tries = 0; tries < 5 && !texts.length; tries++) {
    await page.mouse.move(0, 0);
    await page.locator(`[data-draw="${name}"] ${target}`).hover();
    texts = await visibleTexts(page.locator('.cc-tip'));
  }
  return texts;
}
const STRANGE = /NaN|undefined|\bnull\b|Infinity|∞/;

for (const [way, start] of Object.entries(WAYS)) {
  test(`period, unit, granularity, theme, folder names, language, tooltips: ${way}`, () => (
    visit(browser, start, data, async page => {
      await page.emulateMedia({ colorScheme: 'dark' });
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
          await clickAll(CHOICES[tool][unit]);
          for (const [name, [target, text]] of Object.entries(TOOLTIPS[tool][unit])) {
            assert.deepEqual(await hoverText(page, name, target), [text], `${name}, ${unit}`);
          }
        }
        await openSettings(page);
        await clickAll(SETTINGS[tool]);
        await page.locator('[data-reglages-bouton]').click(); // closes it
      }
      await page.reload();
      await waitForData(page);
      assert.equal(await background(page), 'dark'); // the last choice, "auto", is kept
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
  const closingWith = close => ({
    newContext: async options => {
      const context = await browser.newContext(options), realClose = context.close.bind(context);
      context.close = () => close(realClose);
      return context;
    },
  });
  const crashed = closingWith(realClose => realClose().then(() => { throw new Error('browser gone'); }));
  const frozen = closingWith(() => new Promise(() => {}));
  const figureMissing = async () => { throw new Error('figure missing'); };
  for (const [broken, reason] of [[crashed, 'closing: browser gone'], [frozen, 'closing: still open after 100 ms']]) {
    await assert.rejects(visit(broken, start, data, figureMissing, { closeMs: 100 }), {
      message: `figure missing\nMeanwhile:\n${reason}`,
    });
    await assert.rejects(fetch(url));
    await assert.rejects(visit(broken, start, data, async () => {}, { closeMs: 100 }), e => e.actual.join() === reason);
    await assert.rejects(fetch(url));
  }
});
