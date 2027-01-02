// What a user reads on the dashboard, in a real browser. Expected texts are worked out by hand from small-data.mjs.
// Every visit also fails on a console error or a request to the Internet: see visit() in open-dashboard.mjs.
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

for (const [way, start] of Object.entries(WAYS)) {
  test(`English, then French, and the choice is kept: ${way}`, () => visit(browser, start, data, async page => {
    const expectFrench = async () => {
      assert.equal(await page.locator('html').getAttribute('lang'), 'fr');
      assert.deepEqual(await keyFigures(page), CLAUDE);
      assert.equal(await page.locator('#synthese').getAttribute('aria-label'), 'Chiffres clés');
      await expectNowhere(page, /\b(the|of|with|from|your)\b/i);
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

    await openSettings(page);
    await page.locator('[data-langue="fr"]').click();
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

/** Buttons that redraw the page: [selector, how many]. The last ones are inside the Settings menu. */
const CHOICES = [['[data-periode]', 5], ['[data-unite]', 2], ['[data-grain]', 3], ['[data-grain-heures]', 3]];
const SETTINGS = [['[data-theme-choix]', 3], ['[data-anonyme]', 2], ['[data-langue]', 2]];

for (const [way, start] of Object.entries(WAYS)) {
  test(`every choice works, without an error or the Internet: ${way}`, () => visit(browser, start, data, async page => {
    const clickAll = async choices => {
      for (const [selector, count] of choices) {
        const buttons = await page.locator(selector).filter({ visible: true }).all();
        assert.equal(buttons.length, count, selector);
        for (const button of buttons) {
          await button.click();
          assert.equal(await button.getAttribute('aria-pressed'), 'true');
          await expectNowhere(page, /NaN|undefined|Infinity|∞/);
        }
      }
    };
    for (const tool of ['claude', 'antigravity']) {
      await chooseTool(page, tool);
      await clickAll(CHOICES);
      for (const chart of await page.locator('.cc-chart svg').filter({ visible: true }).all()) await chart.hover();
      await page.locator('[data-draw="vueSessions"] tr').first().hover();
    }
    await openSettings(page);
    await clickAll(SETTINGS);
  }));
}

test('a console error, a script error or a request to the Internet makes a visit fail', () => assert.rejects(
  visit(browser, LOCAL_FILE, data, page => page.evaluate(async () => {
    console.error('on purpose');
    queueMicrotask(() => { throw new Error('thrown on purpose'); });
    new WebSocket('wss://sonar.invalid/');
    await fetch('https://sonar.invalid/').catch(() => {});
  })),
  ({ actual: problems }) => {
    for (const expected of [
      'console error: on purpose', 'script error: thrown on purpose',
      'request: wss://sonar.invalid/', 'request: https://sonar.invalid/',
    ]) assert.ok(problems.includes(expected), `${expected} not in:\n${problems.join('\n')}`);
    return true;
  },
));
