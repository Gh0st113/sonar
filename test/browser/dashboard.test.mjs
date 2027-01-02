// What a user reads on the dashboard, in a real browser. Expected texts are worked out by hand from small-data.mjs.
import '../dashboard/clean-env.mjs';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser, openPage, WAYS } from './open-dashboard.mjs';
import { prepareSmallData } from './small-data.mjs';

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
const isPressed = (page, tool) => page.locator(`[data-sources] [data-outil="${tool}"]`).getAttribute('aria-pressed');

const PRICE_NOTE = 'ce que coûterait la même conso à l’API, pas une facture Aujourd\'hui, journée en cours : 0 $';
const CLAUDE = [
  `Équivalent API 37 $ ${PRICE_NOTE}`, // 9.20 + 14 + 2 + 12 = 37.20; nothing on the 18th
  'Réponses 4 sous-agents compris',
  'Sessions 3 aucune avec sous-agents',
  'Jetons 9,2 M 4,06 $ par million', // 0.46 + 1.5 + 5.2 + 2 = 9.16; 37.20 / 9.16
  'Coût par réponse 9,300 $ 12 $ par session', // 37.20 / 4; 37.20 / 3 = 12.40
  'Contexte relu depuis le cache 69 % de tout ce qui est envoyé au modèle', // 5 read / (2 input + 0.2 write + 5 read)
  'Par jour actif 12 $ 3 jours actifs sur 8', // 37.20 / 3; the 10th, 16th and 17th, out of the 10th to the 17th
];
const ANTIGRAVITY = [
  `Équivalent API 17 $ ${PRICE_NOTE}`, // 15 + 2
  'Réponses 2 sous-agents compris',
  'Sessions 1 aucune avec sous-agents',
  'Jetons 6,6 M 2,58 $ par million', // 1 + 5 + 0.5 + 0.1; 17 / 6.6
  'Coût par réponse 8,500 $ 17 $ par session', // 17 / 2; 17 / 1
  'Contexte relu depuis le cache 83 % de tout ce qui est envoyé au modèle', // 5 read / (1 input + 5 read)
  'Par jour actif 17 $ 1 jour actif sur 1',
];

for (const [way, start] of Object.entries(WAYS)) {
  test(`key figures of both tools: ${way}`, async () => {
    const { url, stop } = await start(data);
    let page;
    try {
      page = await openPage(browser, url);
      assert.deepEqual(await keyFigures(page), CLAUDE);
      assert.deepEqual([await isPressed(page, 'claude'), await isPressed(page, 'antigravity')], ['true', 'false']);
      // Reset on Sunday 20 at 10:00 UTC, 40 h after the frozen clock. 14 + 2 + 12 this week, 9.20 the week before
      assert.deepEqual(await visibleTexts(page.locator('[data-draw="vueForfait"]')), [
        'Semaine de forfait en cours, depuis le dimanche 13 décembre '
        + '28 $, plafond pas encore estimé, contre 9,20 $ la semaine précédente. '
        + 'Remise à zéro dimanche 20 décembre à 11:00, dans 1 j 16 h.',
      ]);

      await page.locator('[data-sources] [data-outil="antigravity"]').click();
      assert.deepEqual([await isPressed(page, 'claude'), await isPressed(page, 'antigravity')], ['false', 'true']);
      assert.deepEqual(await keyFigures(page), ANTIGRAVITY);
      assert.equal(await page.locator('#forfait').isVisible(), false); // plan week: Claude Code only
    } finally {
      await page?.context().close();
      await stop();
    }
  });
}
