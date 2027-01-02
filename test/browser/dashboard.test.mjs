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
  await browser?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

const clean = text => text.replace(/\s+/g, ' ').trim();
/** Key figures by title, as written on the page. */
async function keyFigures(page) {
  const tiles = await page.locator('#synthese .cc-vue-cle').all();
  return Object.fromEntries(await Promise.all(tiles.map(async tile => [
    clean(await tile.locator('span').first().innerText()), clean(await tile.locator('.cc-vue-chiffre').innerText()),
  ])));
}

for (const [way, start] of Object.entries(WAYS)) {
  test(`key figures of both tools: ${way}`, async () => {
    const { url, stop } = await start(data);
    try {
      const page = await openPage(browser, url);
      assert.deepEqual(await keyFigures(page), {
        'Équivalent API': '37 $', // 9.20 + 14 + 2 + 12 = 37.20
        'Réponses': '4',
        'Sessions': '3',
        'Jetons': '9,2 M', // 0.46 + 1.5 + 5.2 + 2 = 9.16
        'Coût par réponse': '9,300 $', // 37.20 / 4
        'Contexte relu depuis le cache': '69 %', // 5 read / (2 input + 0.2 write + 5 read)
        'Par jour actif': '12 $', // 37.20 / 3 = 12.40
      });
      // Week in progress: 14 + 2 + 12; the one before: 9.20
      const week = clean(await page.locator('#forfait').innerText());
      assert.match(week, /28 \$, plafond pas encore estimé, contre 9,20 \$ la semaine précédente\./);

      const tool = page.locator('[data-sources] [data-outil="antigravity"]');
      await tool.click();
      assert.equal(await tool.getAttribute('aria-pressed'), 'true');
      assert.deepEqual(await keyFigures(page), {
        'Équivalent API': '17 $', // 15 + 2
        'Réponses': '2',
        'Sessions': '1',
        'Jetons': '6,6 M', // 1 + 5 + 0.5 + 0.1
        'Coût par réponse': '8,500 $', // 17 / 2
        'Contexte relu depuis le cache': '83 %', // 5 read / (1 input + 5 read)
        'Par jour actif': '17 $',
      });
    } finally {
      await stop();
    }
  });
}
