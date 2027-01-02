// Shared by the tests of this folder: one browser and one small data folder for each test file, and how to read or use
// what every page has.
import { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser, WAYS, within } from './open-dashboard.mjs';
import { prepareSmallData } from './small-data.mjs';

export const [[, LOCAL_FILE], [, LOCAL_SERVER]] = Object.entries(WAYS);

/** Filled before the first test: temporary folder, result of `prepareSmallData` (nobody changes it), and browser. */
export let root, data, browser;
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

export const clean = text => text.replace(/\s+/g, ' ').trim();
/** Text on screen: the browser also gives the text of a hidden element, so only the visible ones are kept. */
export const visibleTexts = async locator => (await locator.filter({ visible: true }).allInnerTexts()).map(clean);
/** Every key figure with its title and note, in order: one too many, or from the other tool, must show. */
export const keyFigures = page => visibleTexts(page.locator('#synthese .cc-vue-cle'));
export const planWeek = page => visibleTexts(page.locator('[data-draw="vueForfait"]'));
const everything = async page => clean(await page.locator('body').innerText());
/** Fails if the page shows such a text anywhere, quoting only what is around it. */
export async function expectNowhere(page, pattern) {
  const text = await everything(page), found = pattern.exec(text);
  assert.ok(!found, `${pattern} found in "…${text.slice(Math.max(0, found?.index - 60), found?.index + 60)}…"`);
}
const toolButton = (page, tool) => page.locator(`[data-sources] [data-outil="${tool}"]`);
export const isPressed = (page, tool) => toolButton(page, tool).getAttribute('aria-pressed');
export const chooseTool = (page, tool) => toolButton(page, tool).click();
export const chooseUnit = (page, unit) => (
  page.locator(`[data-unite="${unit === 'dollars' ? 'usd' : 'jetons'}"]`).click()
);
export const openSettings = page => page.locator('[data-reglages-bouton]').click();
export const readText = async (page, name) => (await visibleTexts(page.locator(`[data-draw="${name}"]`))).join();
export const summary = page => readText(page, 'vueResume');

/** One for the mouse in each column, even empty. */
export const COLUMNS = '[data-draw="vueTendances"] svg rect[fill="transparent"]';
export const BARS = '[data-draw="vueTendances"] svg path:not(.domain)'; // one for each model that replied
export const SQUARES = '[data-draw="vueHeures"] .cc-vue-cases rect';
export const COLORED = `${SQUARES}:not([style*="fill: var(--cc-heures-vide)"])`; // with at least one reply
