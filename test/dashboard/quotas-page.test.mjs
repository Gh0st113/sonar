// Weekly quotas card (Antigravity view): bar, pace, "Claude and GPT" foldout, expired or missing reading.
// Run: node --test
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ctx, drawOne, state } from '../../plugin/dashboard/page/app.js';
import { antigravityView } from '../../plugin/dashboard/page/antigravity.js';
import { LANGUAGES } from '../../plugin/dashboard/page/glossary.js';
import { labels } from '../../plugin/dashboard/page/labels.js';
import { computeQuota } from '../../plugin/dashboard/page/view-calc.js';
import { Node, createDocument } from './test-dom.mjs';

const ok = data => ({ status: 'ok', data });
const html = readFileSync(new URL('../../plugin/dashboard/page/index.html', import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-17T04:00:00Z');
// Window from Dec 13 16:00 to Dec 20 16:00 UTC: halfway at Dec 17 04:00
const GEMINI = {
  quota: 'gemini', pct: 30, remise: '2026-12-20T16:00:00.000Z', debut: '2026-12-13T16:00:00.000Z',
  vuLe: '2026-12-17T04:00:00.000Z',
};
const THIRD_PARTY = { ...GEMINI, quota: '3p', pct: 16.09 };

let beforeState;
const setLang = lang => {
  state.lang = labels.lang = lang;
  labels.formats = LANGUAGES[lang];
};
before(() => {
  beforeState = { document: globalThis.document, state: { ...state } };
  mock.timers.enable({ apis: ['Date'], now: NOW });
});
after(() => {
  mock.timers.reset();
  Object.assign(state, beforeState.state);
  setLang(beforeState.state.lang);
  globalThis.document = beforeState.document;
});

const SETTINGS = ok([{ jourNum: 0, heureUTC: '10:00', timeZone: 'Europe/Paris' }]);
const install = (quotas, lang = 'fr') => {
  setLang(lang);
  Object.assign(state, { loaded: true, source: 'antigravity', tables: { reglages: SETTINGS, quotas } });
};
function draw(name, quotas, lang, { localServer = false } = {}) {
  install(quotas, lang);
  const el = new Node('div');
  globalThis.document = createDocument(s => (s === `[data-draw="${name}"]` ? [el] : []));
  if (localServer) document.head = { querySelector: s => (s.includes('conso-local-api') ? {} : null) };
  drawOne(name);
  return el;
}
const text = (...args) => draw(...args).textContent.replace(/[\u00a0\u202f]/g, ' ');
const compute = (fields, now = NOW) => {
  install(ok([{ ...GEMINI, ...fields }]));
  return computeQuota(ctx, 'gemini', now);
};

test('page: Antigravity-only card, second quota in a collapsed foldout surviving redraws', () => {
  const start = html.indexOf('<section class="cc-card cc-forfait" id="quotas" data-pour="antigravity">');
  assert.ok(start > html.indexOf('id="forfait"') && start < html.indexOf('id="synthese"'));
  const card = html.slice(start, html.indexOf('</section>', start));
  assert.match(card, /<details [^>]*data-draw="vueQuotaTiersVolet" hidden>/);
  assert.doesNotMatch(card, /<details[^>]* open/);
  assert.match(card, /<summary data-draw="vueQuotaTiersResume"><\/summary>/);
});

test('bar: official %, halfway week marker and forecast at the same pace', () => {
  const q = compute({});
  assert.deepEqual([q.share, q.pace.elapsed, q.pace.forecast, q.pace.sinceReset], [0.3, 0.5, 0.6, false]);
  const read = text('vueQuotaGemini', ok([GEMINI, THIRD_PARTY]));
  assert.match(read, /^Semaine Gemini en cours, depuis le dimanche 13 décembre/);
  assert.match(read, /Pourcentage officiel, relevé il y a 1 min\./);
  assert.match(read, /30 %50 % de la semaine écoulée\. Remise à zéro dimanche 20 décembre à 17:00, dans 3 j 12 h\./);
  assert.match(read, /Au rythme actuel : environ 60 % à la remise à zéro$/);
  assert.match(text('vueQuotaGemini', ok([GEMINI]), 'en'), /^Current Gemini week, since .+Official percentage, read/);
});

test('pace too fast: cap time; quota reached: stated, no forecast', () => {
  assert.match(text('vueQuotaGemini', ok([{ ...GEMINI, pct: 80 }])), /plafond atteint .+ trop tôt$/);
  const full = text('vueQuotaGemini', ok([{ ...GEMINI, pct: 100 }]));
  assert.match(full, /Quota atteint\. Pourcentage officiel/);
  assert.doesNotMatch(full, /rythme/);
});

test('early reset: pace measured since it, until the scheduled reset date', () => {
  // Restarted on Dec 15 at 16:00: 36 h out of 120
  const q = compute({ pct: 15, debut: '2026-12-15T16:00:00.000Z' });
  assert.deepEqual([q.pace.elapsed, q.pace.forecast, q.pace.sinceReset], [0.3, 0.5, true]);
  const read = text('vueQuotaGemini', ok([{ ...GEMINI, pct: 15, debut: '2026-12-15T16:00:00.000Z' }]));
  // "vu le": time is when the reading saw it, not the exact reset; stated once
  assert.match(read, /^Semaine Gemini en cours, depuis le reset vu le mardi 15 décembre à 17:00Pourcentage officiel/);
  assert.match(read, /Depuis le reset, 30 % du temps est passé/);
  // Under one day: elapsed time, no forecast. 12 h out of 96
  const recent = compute({ debut: '2026-12-16T16:00:00.000Z' });
  assert.deepEqual([recent.share, recent.pace.elapsed, recent.pace.forecast], [0.3, 0.125, null]);
  assert.match(text('vueQuotaGemini', ok([{ ...GEMINI, debut: '2026-12-16T16:00:00.000Z' }])),
    /Depuis le reset, 1[23] % du temps est passé\. Remise à zéro dimanche 20 décembre à 17:00, dans 3 j 12 h\.$/);
  // Seen at the latest reading: zero elapsed time, and no division by 0
  for (const pct of [0, 3]) {
    const { pace, notStarted } = compute({ pct, debut: GEMINI.vuLe });
    assert.deepEqual([pace.elapsed, pace.forecast, pace.capAt, notStarted], [0, null, null, false]);
  }
});

test('reset at unknown time: stated in title, bar without marker; finished week: no longer in progress', () => {
  const q = compute({ debut: null });
  assert.deepEqual([q.share, q.pace, q.sinceReset, q.resetAt], [0.3, null, true, null]);
  const row = { ...GEMINI, debut: null };
  assert.match(text('vueQuotaGemini', ok([row])), /^Semaine Gemini en cours, depuis un reset à l'heure inconnue/);
  assert.match(text('vueQuotaGemini', ok([row]), 'en'), /^Current Gemini week, since a reset at an unknown time/);
  assert.match(text('vueQuotaGemini', ok([{ ...GEMINI, debut: '2026-12-15T16:00:00.000Z' }]), 'en'),
    /^Current Gemini week, since the reset seen on Tuesday, December 15 at 5:00 PMOfficial percentage/);
  for (const start of [null, '2026-12-15T16:00:00.000Z']) {
    const ended = text('vueQuotaGemini', ok([{ ...GEMINI, debut: start, remise: '2026-12-17T03:00:00.000Z' }]));
    assert.match(ended, /^Semaine GeminiRemis à zéro /);
  }
});

test('week not started: stated as such, without marker or provisional date', () => {
  // Waiting: reset date is absent or 7 days after the reading (here within 11 s, as seen in practice)
  const waiting = { ...GEMINI, pct: 0, remise: '2026-12-24T03:59:49.000Z', debut: '2026-12-17T03:59:49.000Z' };
  for (const row of [waiting, { ...waiting, remise: null, debut: null }]) {
    const el = draw('vueQuotaGemini', ok([row]));
    assert.equal(el.textContent.replace(/\s/g, ' '), 'Semaine Gemini pas encore commencée'
      + 'Elle démarrera à la première utilisation. Pourcentage officiel, relevé il y a 1 min.0 %');
    assert.equal(el.querySelectorAll('.cc-forfait-repere').length, 0);
    assert.match(text('vueQuotaGemini', ok([row]), 'en'),
      /^Gemini week not started yetIt will start on first use\. Official percentage, read .+ ago\.0%$/);
  }
  assert.match(text('vueQuotaTiers', ok([{ ...waiting, quota: '3p' }])),
    /^Semaine Claude et GPT pas encore commencée/);
  assert.equal(text('vueQuotaTiersResume', ok([{ ...waiting, quota: '3p' }])), 'Claude et GPT : 0 %');
  // Provisional date passed: nothing was reset
  const late = compute(waiting, NOW + 8 * 864e5);
  assert.deepEqual([late.notStarted, late.ended, late.share], [true, false, 0]);
  // 5-minute margin
  assert.equal(compute({ ...waiting, remise: '2026-12-24T03:55:01.000Z' }).notStarted, true);
  assert.equal(compute({ ...waiting, remise: '2026-12-24T03:55:00.000Z' }).notStarted, false);
  // Started: already used, or at 0 % well after opening
  assert.equal(compute({ ...waiting, pct: 0.01 }).notStarted, false);
  assert.equal(compute({ pct: 0 }).notStarted, false);
});

test('help: points to the quotas card, in both languages', () => {
  assert.doesNotMatch(html, /pas encore affichés|not shown\s+yet/);
  assert.match(html, /Les quotas d'Antigravity ont leur carte/);
  assert.match(html, /Antigravity's quotas have their card/);
});

test('past reset date: unknown, never 0 or the stale figure', () => {
  const q = compute({}, Date.parse(GEMINI.remise));
  assert.deepEqual([q.share, q.ended, q.pace], [null, true, null]);
  const read = text('vueQuotaGemini', ok([{ ...GEMINI, remise: '2026-12-17T03:00:00.000Z' }]));
  assert.match(read, /Remis à zéro .+ Pas de nouveau relevé depuis\.—$/);
});

test('missing % in export: unknown, not 0', () => {
  for (const pct of [null, undefined]) {
    const { share, pace } = compute({ pct });
    assert.deepEqual([share, pace], [null, null]);
  }
  assert.equal(text('vueQuotaTiersResume', ok([{ ...THIRD_PARTY, pct: null }])), 'Claude et GPT : inconnu');
});

test('unknown date: bar only; reading older than a day: no forecast', () => {
  const q = compute({ remise: null, debut: null });
  assert.deepEqual([q.share, q.ended, q.pace, q.resetAt], [0.3, false, null, null]);
  assert.match(text('vueQuotaGemini', ok([{ ...GEMINI, remise: null, debut: null }])), /^Semaine Gemini.+30 %$/);
  assert.equal(compute({}, NOW + 25 * 36e5).pace, null);
  assert.equal(compute({}, NOW + 2 * 36e5).pace.shifted, true);
});

test('"Claude and GPT" foldout: figure readable without opening; hidden without a reading', () => {
  assert.equal(text('vueQuotaTiersResume', ok([THIRD_PARTY])), 'Claude et GPT : 16 %');
  assert.equal(text('vueQuotaTiersResume', ok([{ ...THIRD_PARTY, remise: '2026-12-16T03:00:00.000Z' }])),
    'Claude et GPT : inconnu');
  assert.equal(text('vueQuotaTiersResume', ok([THIRD_PARTY]), 'en'), 'Claude and GPT: 16%');
  assert.match(text('vueQuotaTiers', ok([THIRD_PARTY])), /^Semaine Claude et GPT en cours/);
  assert.equal(draw('vueQuotaTiersVolet', ok([THIRD_PARTY])).hidden, false);
  assert.equal(draw('vueQuotaTiersVolet', ok([GEMINI])).hidden, true);
});

test('no reading, older export or unreadable table: a distinct reason for each', () => {
  assert.match(text('vueQuotaGemini', ok([])), /Aucun relevé\. .+ plugin sonar/);
  const { quotas } = antigravityView({});
  assert.equal(quotas.status, 'missing');
  // Standalone file:// / static page: no Refresh button, points to /sonar tableau (/sonar dashboard) or CLI (#139)
  const standaloneFr = text('vueQuotaGemini', quotas, 'fr');
  assert.match(standaloneFr, /version précédente.*Lancez \/sonar tableau ou conso-tokens update\.$/);
  assert.doesNotMatch(standaloneFr, /Actualiser/);
  const standaloneEn = text('vueQuotaGemini', quotas, 'en');
  assert.match(standaloneEn, /earlier version.*Run \/sonar dashboard or conso-tokens update\.$/);
  assert.doesNotMatch(standaloneEn, /Refresh/);
  // Local server (conso-local-api): Refresh button exists and is suggested
  assert.match(text('vueQuotaGemini', quotas, 'fr', { localServer: true }), /Cliquez sur Actualiser ou lancez/);
  assert.match(text('vueQuotaGemini', quotas, 'en', { localServer: true }), /Click Refresh or run/);
  assert.equal(antigravityView({ quotas_antigravity: { status: 'error', data: [] } }).quotas.status, 'error');
  assert.match(text('vueQuotaGemini', { status: 'error', data: [] }), /^Semaine Gemini./);
});
