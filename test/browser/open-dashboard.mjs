// Opens the dashboard in a real browser, in the two ways users get it: a local file (sonar) or the local server.
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { NOW } from './small-data.mjs';

const SERVE = fileURLToPath(new URL('../../plugin/dashboard/serve.mjs', import.meta.url));
const START_MS = 30_000;
const STOP_MS = 5_000;

/**
 * Starts the browser: the Chrome of this computer, or the Chromium locked with playwright-core when
 * `SONAR_TEST_BROWSER=bundled` (CI: an automatic Chrome update must not change a result).
 * @returns {Promise<import('playwright-core').Browser>} running browser
 */
export const launchBrowser = () => chromium.launch(
  process.env.SONAR_TEST_BROWSER === 'bundled' ? {} : { channel: 'chrome' },
);

/**
 * Opens a page in a new empty profile, with the clock, language and time zone of the small data.
 * @param {import('playwright-core').Browser} browser running browser
 * @param {string} url address to open
 * @returns {Promise<import('playwright-core').Page>} page with its key figures drawn
 */
export async function openPage(browser, url) {
  const context = await browser.newContext({
    locale: 'fr-FR', timezoneId: 'Europe/Paris', viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto(url);
  await page.locator('#synthese .cc-vue-chiffre').first().waitFor();
  return page;
}

/** One function per way to open the dashboard: gives its address, and how to stop what it started. */
export const WAYS = {
  'local file, as opened by sonar': async ({ page }) => ({ url: pathToFileURL(page).href, stop: async () => {} }),
  'local server (conso-tokens serve)': async ({ env }) => {
    const server = spawn(process.execPath, [SERVE, '--port', '0', '--no-open'], { env });
    const closed = new Promise(resolve => {
      server.once('close', resolve);
      server.once('error', resolve);
    });
    const stop = async () => {
      server.kill();
      const force = setTimeout(() => server.kill('SIGKILL'), STOP_MS);
      await closed;
      clearTimeout(force);
    };
    let output = '';
    let timer;
    try {
      const url = await new Promise((resolve, reject) => {
        const fail = reason => reject(new Error(`serve: ${reason}\n${output}`));
        timer = setTimeout(() => fail('no address printed'), START_MS);
        server.once('error', e => fail(e.message));
        server.once('exit', code => fail(`stopped with code ${code}`));
        server.stderr.on('data', chunk => { output += chunk; });
        server.stdout.on('data', chunk => {
          output += chunk;
          const address = /http:\/\/127\.0\.0\.1:\d+\S*/.exec(output);
          if (address && output.includes('Ctrl+C')) resolve(address[0]);
        });
      });
      return { url, stop };
    } catch (e) {
      await stop();
      throw e;
    } finally {
      clearTimeout(timer);
    }
  },
};
