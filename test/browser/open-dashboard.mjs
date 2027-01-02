// Opens the dashboard in a real browser, in the two ways users get it: a local file (sonar) or the local server.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { NOW } from './small-data.mjs';

const SERVE = fileURLToPath(new URL('../../plugin/dashboard/serve.mjs', import.meta.url));
const START_MS = 30_000;
const STOP_MS = 5_000;
const CLOSE_MS = 10_000;
const VISIT_MS = 120_000;

/**
 * Starts the browser: the Chrome of this computer, or the Chromium locked with playwright-core when
 * `SONAR_TEST_BROWSER=bundled` (CI: an automatic Chrome update must not change a result).
 * @returns {Promise<import('playwright-core').Browser>} running browser
 */
export const launchBrowser = () => chromium.launch(
  process.env.SONAR_TEST_BROWSER === 'bundled' ? {} : { channel: 'chrome' },
);

/**
 * Writes down what a user would never see: script errors; errors, warnings and failed `console.assert` in the console;
 * every request that leaves the folder of the page (local file) or its server; every WebSocket, since the page needs
 * none. Such a request is also blocked: nothing reaches the Internet.
 * @param {import('playwright-core').BrowserContext} context new browser profile
 * @param {string} url address of the dashboard
 * @returns {Promise<string[]>} problems, filled in as they happen
 */
async function watch(context, url) {
  const problems = [], home = new URL('.', url).href;
  context.on('weberror', e => problems.push(`script error: ${e.error().message}`));
  context.on('console', message => {
    const type = message.type();
    if (['error', 'warning', 'assert'].includes(type)) problems.push(`console ${type}: ${message.text()}`);
  });
  const leaves = address => !address.href.startsWith(home) && !['data:', 'blob:'].includes(address.protocol);
  await context.route(leaves, route => {
    problems.push(`request: ${route.request().url()}`);
    return route.abort();
  });
  await context.routeWebSocket(/./, socket => {
    problems.push(`request: ${socket.url()}`);
    return socket.close();
  });
  return problems;
}

/**
 * Waits for the browser, or gives up: once frozen, it never answers.
 * @param {Promise<void>} answer what the browser is doing
 * @param {number} ms how long to wait
 */
export async function within(answer, ms) {
  let timer;
  const tooLate = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer after ${ms} ms`)), ms);
  });
  try {
    await Promise.race([answer, tooLate]);
  } finally {
    clearTimeout(timer);
  }
}

/** Waits until the page has read its data, even when there is none to show. */
export const waitForData = page => page.locator('#synthese:not(.dash-skeleton)').waitFor();

/**
 * Opens the dashboard in a new empty profile, with the clock and time zone of the small data, runs the checks, then
 * fails if anything went wrong behind the scenes meanwhile (see `watch`).
 * @param {import('playwright-core').Browser} browser running browser
 * @param {(data: Object) => Promise<{ url: string, stop: () => Promise<void> }>} start one of `WAYS`
 * @param {Object} data result of `prepareSmallData` or `prepareNoReply`
 * @param {(page: import('playwright-core').Page) => Promise<void>} check what to check on the page
 * @param {{ locale?: string, visitMs?: number, closeMs?: number }} [options] language of the browser, and how long the
 *   visit and the closing may take
 */
export async function visit(
  browser, start, data, check, { locale = 'fr-FR', visitMs = VISIT_MS, closeMs = CLOSE_MS } = {},
) {
  const { url, stop } = await start(data);
  let context, failure;
  let problems = [];
  const openAndCheck = async () => {
    context = await browser.newContext({ locale, timezoneId: 'Europe/Paris', viewport: { width: 1280, height: 900 } });
    problems = await watch(context, url);
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto(url);
    await waitForData(page);
    await check(page);
  };
  try {
    await within(openAndCheck(), visitMs);
  } catch (e) {
    failure = e;
  }
  // A browser that crashed or froze cannot be closed: the server must stop all the same
  if (context) await within(context.close(), closeMs).catch(e => problems.push(`closing: ${e.message}`));
  await stop().catch(e => problems.push(`stopping: ${e.message}`));
  if (failure) {
    // The first error stays on top, but a script error is often the reason for a missing figure
    throw problems.length
      ? new Error(`${failure.message}\nMeanwhile:\n${problems.join('\n')}`, { cause: failure }) : failure;
  }
  assert.deepEqual(problems, []);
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
