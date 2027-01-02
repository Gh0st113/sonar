// Plan week card (Claude view): also holds the next reset time and cycle details.
// Run: node --test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ctx, drawOne, state } from '../../plugin/dashboard/page/app.js';
import { LANGUAGES } from '../../plugin/dashboard/page/glossary.js';
import { labels } from '../../plugin/dashboard/page/labels.js';
import { Node, createDocument } from './test-dom.mjs';

const ok = data => ({ status: 'ok', data });
const html = readFileSync(new URL('../../plugin/dashboard/page/index.html', import.meta.url), 'utf8');
const SETTINGS = { jourNum: 3, heureUTC: '08:30', timeZone: 'Europe/Paris' };

let beforeState;
const setLang = lang => {
  state.lang = labels.lang = lang;
  labels.formats = LANGUAGES[lang];
};
before(() => { beforeState = { document: globalThis.document, state: { ...state } }; });
after(() => {
  Object.assign(state, beforeState.state);
  setLang(beforeState.state.lang);
  globalThis.document = beforeState.document;
});

function draw(name, tables, { lang = 'fr', loaded = true, localServer = false } = {}) {
  setLang(lang);
  Object.assign(state, { loaded, source: 'claude', tables });
  const el = new Node('div');
  globalThis.document = createDocument(s => (s === `[data-draw="${name}"]` ? [el] : []));
  if (localServer) document.head = { querySelector: s => (s.includes('conso-local-api') ? {} : null) };
  drawOne(name);
  return el;
}

test('page: no card in the sidebar; everything is in the Claude-only plan card', () => {
  const sidebar = html.slice(html.indexOf('<aside'), html.indexOf('</aside>'));
  assert.doesNotMatch(sidebar, /data-draw="(prochain|cycleJour|heureReset|cycleRepli)"/);
  const start = html.indexOf('<section class="cc-card cc-forfait" id="forfait" data-pour="claude">');
  assert.ok(start > 0);
  const card = html.slice(start, html.indexOf('</section>', start));
  const detail = card.slice(card.indexOf('<details'), card.indexOf('</details>'));
  for (const expected of ['data-draw="prochain"', 'data-draw="cycleJour"', 'data-draw="heureReset"', 'data-fuseau',
    '<code>/usage</code>', '<code>weeklyReset</code>', 'ce PC seulement', 'this PC only', 'La jauge ajoute']) {
    assert.ok(detail.includes(expected), expected);
  }
  assert.match(detail, /The gauge adds the\s+usage detected elsewhere/);
  assert.doesNotMatch(detail, /Ce PC seulement :|This PC only:/);
  // Outside the redrawn block (it would collapse on every redraw), and the warning is visible without unfolding
  assert.match(card, /data-draw="vueForfait"><\/div>/);
  const alert = card.indexOf('data-draw="cycleRepli"');
  assert.ok(alert > 0 && alert < card.indexOf('<details'));
  assert.ok(card.includes('href="#plafond"'));
  assert.doesNotMatch(html, /(id="|href="#)reset"/);
});

test('collapsible notes: one row per heading with its explanation, in a logical order', () => {
  const notes = html.match(/<details class="cc-aide">[\s\S]*?<\/details>/g);
  assert.equal(notes.length, 5);
  // Data quality has one definition list per source
  const sheets = notes.map(note => note.match(/<dl[\s\S]*?<\/dl>/g));
  assert.deepEqual(sheets.map(f => f.length), [1, 2, 1, 1, 1]);
  const rows = sheets.flat().map(sheet => (
    sheet.split('<div>').slice(1).map(row => row.replace(/\s+/g, ' ').match(
      /^ <dt><span lang="fr">([^<]+)<\/span><span lang="en">([^<]+)<\/span><\/dt> <dd>.+<\/dd> <\/div>/))));
  assert.deepEqual(rows.map(l => l.length), [5, 8, 10, 9, 5, 6]);
  for (const row of rows.flat()) {
    assert.ok(row, 'one row = a bilingual heading and an explanation');
    assert.doesNotMatch(row[1] + row[2], /\./);
  }
  const headings = i => rows[i].map(l => l[1]);
  // Both data-quality sheets state what is missing and how to refresh
  for (const i of [1, 2]) {
    for (const name of ['Hors périmètre', 'Vue jetons', 'Mise à jour']) assert.ok(headings(i).includes(name), name);
  }
  const content = (i, name) => rows[i].find(l => l[1] === name)[0].replace(/<[^>]+>/g, '');
  assert.match(content(1, 'Vue jetons'), /plus de 90 % : la courbe suit surtout la longueur des sessions\./);
  assert.match(content(1, 'Vue jetons'), /over 90 %, so the curve mostly follows session length\./);
  assert.match(content(2, 'Hors périmètre'), /sur le même quota : .* pas dans les jetons ni les coûts affichés ici\./);
  assert.match(content(2, 'Hors périmètre'), /on the same quota: .* not toward the tokens or costs shown here\./);
  assert.equal(content(2, 'Mise à jour'), content(1, 'Mise à jour'));
  assert.deepEqual(headings(3), ['Barre', 'Point plein', 'Point creux', 'Sans point', 'Semaine avec reset (↺)',
    'Hors PC', 'Repérage', 'Fourchette', 'Limites']);
  assert.deepEqual(headings(5).slice(0, 4), ['Ordre', 'Compactage', 'Pause', 'Consignes ou outils']);
});

test('default cycle: warned when reglages is missing, empty, errored or invalid, not while loading', () => {
  const visible = (reglages, options) => !draw('cycleRepli', reglages ? { reglages } : {}, options).hidden;
  for (const valid of [{}, { jourNum: 0 }, { heureUTC: '00:00' }, { heureUTC: '23:59' }]) {
    assert.equal(visible(ok([{ ...SETTINGS, ...valid }])), false, JSON.stringify(valid));
  }
  assert.equal(visible(undefined, { loaded: false }), false, 'loading');
  assert.equal(visible(undefined), true, 'missing');
  assert.equal(visible(ok([])), true, 'empty');
  assert.equal(visible({ status: 'error', data: [] }), true, 'errored');
  const invalid = [
    { jourNum: 9 }, { jourNum: '' }, { jourNum: null }, { heureUTC: 'midi' }, { heureUTC: null },
    { heureUTC: '25:00' }, { heureUTC: '24:00' }, { heureUTC: '08:60' }, { heureUTC: '8:30' },
  ];
  for (const bad of invalid) {
    assert.equal(visible(ok([{ ...SETTINGS, ...bad }])), true, JSON.stringify(bad));
  }
});

test('detail: day, time and next reset come from the configured cycle', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
  const read = (name, lang) => draw(name, { reglages: ok([SETTINGS]) }, { lang }).textContent;
  assert.equal(read('cycleJour', 'fr'), 'mercredi');
  assert.equal(read('heureReset', 'fr'), '8 h 30 UTC');
  assert.equal(read('prochain', 'fr'), 'mercredi 30 décembre à 09:30 (Europe/Paris)');
  assert.equal(read('cycleJour', 'en'), 'Wednesday');
});

test('no known week: card keeps its title and states why', () => {
  const read = (plafondsHebdo, options) => (
    draw('vueForfait', { reglages: ok([SETTINGS]), plafondsHebdo }, options).children.map(n => n.textContent));
  assert.deepEqual(read(ok([])), ['Semaine de forfait', 'Aucune donnée à afficher']);
  assert.deepEqual(read(ok([]), { lang: 'en' }), ['Plan week', 'No data to display']);
  assert.deepEqual(read({ status: 'error', data: [] }), ['Semaine de forfait', 'Impossible de charger les données']);
  assert.deepEqual(read({ status: 'loading', data: [] }, { loaded: false }), []);
  assert.equal(ctx.cycle().fallback, false);
});

// Week of Wednesday Dec 16 08:30 UTC (09:30 in Paris), data read halfway, 84 h later
const HALFWAY = '2026-12-19T20:30:00.000Z';
function readCard(t, {
  consomme, now = HALFWAY, readAt = HALFWAY, heureUTC = '08:30', lang, localServer, unit = 'usd', past,
  ...fields
}) {
  t.mock.timers.setTime(Date.parse(now));
  state.unit = unit;
  const row = {
    semaine: '2026-12-16', etat: 'projete', forfait: 'Max 5x', consomme, consommeSortie: 1000, plafond: 200,
    sortie: 4000, horsEstime: null, promo: null, indicatifA: null, coupeeDepuis: null, ...fields,
  };
  const el = draw('vueForfait', {
    reglages: ok([{ ...SETTINGS, heureUTC, genereLe: readAt }]),
    plafondsHebdo: ok(past ? [{ ...row, ...past }, row] : [row]),
  }, { lang, localServer });
  const [paceRow] = el.querySelectorAll('.cc-forfait-rythme'), badge = el.querySelectorAll('.cc-pastille')[0];
  return {
    text: paceRow?.children[0].textContent.replace(/\s+/g, ' ').trim(),
    badge: badge?.textContent.replace(/\s/g, ' '),
    alert: badge?.className.includes('cc-ko'), header: el.children[0].textContent,
    hiddenFromSr: [...paceRow?.children[0].children ?? [], ...el.querySelectorAll('.cc-forfait-piste')]
      .filter(n => n.getAttribute?.('aria-hidden') === 'true').map(n => n.className),
    bar: el.querySelectorAll('.cc-forfait-piste').length === 1,
    widths: el.querySelectorAll('.cc-forfait-barre')[0]?.children.map(n => Math.round(parseFloat(n.style.width))),
    figure: el.querySelectorAll('.cc-vue-chiffre')[0]?.textContent.replace(/\s/g, ' '),
    marker: el.querySelectorAll('.cc-forfait-piste')[0]?.children[1]?.style.left,
  };
}

test('pace: marker, remaining time and badge, in both languages', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const reset = 'Remise à zéro mercredi 23 décembre à 09:30, dans';
  const calm = readCard(t, { consomme: 78 });
  assert.equal(calm.text, `50 % de la semaine écoulée. ${reset} 3 j 12 h.`);
  assert.deepEqual([calm.badge, calm.alert, calm.marker],
    ['Au rythme actuel : environ 78 % à la remise à zéro', false, '50%']);
  // Screen readers have the sentences: neither the bar nor the legend marker is read aloud
  assert.deepEqual(calm.hiddenFromSr, ['cc-forfait-repere', 'cc-forfait-piste']);
  assert.doesNotMatch(calm.header, /Remise à zéro/, 'stated only once');
  assert.equal(readCard(t, { consomme: 99.6 }).badge, 'Au rythme actuel : environ 99 % à la remise à zéro');
  assert.equal(readCard(t, { consomme: 0 }).badge, 'Au rythme actuel : environ 0 % à la remise à zéro');
  assert.equal(readCard(t, { consomme: 0.1 }).badge, 'Au rythme actuel : environ 1 % à la remise à zéro');
  const exact = readCard(t, { consomme: 100 });
  assert.deepEqual([exact.badge, exact.alert], ['Au rythme actuel : environ 100 % à la remise à zéro', true]);
  // Reset at 9:35: rounded to 9:30, the cap would look reached earlier
  for (const consomme of [100, 100.05]) {
    assert.equal(readCard(t, { consomme, heureUTC: '08:35', readAt: '2026-12-19T20:35:00Z' }).badge, exact.badge);
  }
  // 112 h after opening: Monday Dec 21 0:30 UTC, 1:30 Paris, rounded to 02:00; 55 h 30 before Wednesday 09:30
  const early = readCard(t, { consomme: 150 });
  assert.deepEqual([early.badge, early.alert],
    ['Au rythme actuel : plafond atteint lundi 21 décembre vers 02:00, 2 j 7 h trop tôt', true]);
  // Cap at 3:20, read at 3:10: the round hour (03:00) would already be in the past
  assert.equal(readCard(t, { consomme: 187, now: '2026-12-20T02:10:00Z' }).badge,
    'Au rythme actuel : plafond atteint dimanche 20 décembre vers 03:30, 3 j 6 h trop tôt');
  const english = readCard(t, { consomme: 78, lang: 'en' });
  assert.equal(english.text, '50% of the week gone. Reset on Wednesday, December 23 at 9:30 AM, in 3 d 12 h.');
  assert.equal(english.badge, 'At this pace: about 78% at the reset');
  assert.equal(readCard(t, { consomme: 150, lang: 'en' }).badge,
    'At this pace: cap reached on Monday, December 21 around 2:00 AM, 2 d 7 h too early');
  const late = readCard(t, { consomme: 196, lang: 'en', now: '2026-12-20T06:30:00Z' });
  assert.match(late.text, /^50% of the week gone, when the data was read\. /);
  assert.equal(late.badge, 'At this pace: cap probably already reached');
});

test('gauge without official %: same drawing in dollars and tokens, and matching displayed cap', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const past = { semaine: '2026-12-09', etat: 'atteint', consomme: 100, plafond: 100, sortie: 1000 };
  const common = { past, plafond: null, sortie: null };
  const read = (fields, unit, lang = 'fr') => {
    const { header, ...rest } = readCard(t, { ...common, ...fields, unit, lang });
    return { phrase: header.replace(/\s/g, ' ').replace(/^.*(décembre|December 16)/, ''), rest };
  };
  const week = { consomme: 60, consommeSortie: 900 };
  for (const lang of ['fr', 'en']) {
    assert.deepEqual(read(week, 'jetons', lang).rest, read(week, 'usd', lang).rest, lang);
  }
  assert.deepEqual([read(week, 'jetons').rest.figure, read(week, 'jetons').rest.widths], ['60 %', [60, 0]]);
  assert.match(read(week, 'usd').phrase, /^60 \$ sur environ 100 \$ projetés \(d'après la semaine du 9 déc\.\)/);
  assert.match(read(week, 'jetons').phrase,
    /^900 jetons de sortie sur environ 1,5 k projetés \(d'après la semaine du 9 déc\.\)/);
  assert.match(read(week, 'jetons', 'en').phrase,
    /^900 output tokens out of about 1\.5K projected \(from the week of Dec 9\)/);
  // Nothing to convert: neither "about 0" nor a reference week without a written cap
  for (const empty of [{ consomme: 0, consommeSortie: 0 }, { consomme: 60, consommeSortie: 0 }]) {
    assert.match(read(empty, 'jetons').phrase, /^0 jeton de sortie, plafond pas encore estimé, contre /);
    assert.match(read(empty, 'jetons', 'en').phrase, /^0 output tokens, cap not estimated yet, against /);
  }
  // After a reset, each amount carries its unit: the second starts a new sentence
  const reset = {
    consomme: 100, coupeeDepuis: '2026-12-18T08:30', depuisReset: '2026-12-18T08:30', consommeDepuis: 30,
    sortieDepuis: 600, plafondDepuis: 200,
  };
  assert.match(read(reset, 'jetons').phrase, / : 1 k jetons de sortie\.$/);
  assert.match(readCard(t, { ...reset, unit: 'jetons' }).header.replace(/\s/g, ' '),
    /600 jetons de sortie depuis le reset, sur environ 4 k projetés\. Semaine entière .* : 1 k jetons de sortie\.$/);
  assert.match(readCard(t, { ...reset, unit: 'jetons', lang: 'en' }).header,
    /600 output tokens since the reset, out of about 4K projected\. Whole week .*: 1K output tokens\.$/);
  const scope = html.replace(/\s+/g, ' ').match(/>Périmètre<.*?<\/dd>/)[0];
  assert.match(scope, /<span lang="fr">[^<]*Le pourcentage de la jauge est le même en dollars et en jetons : /);
  assert.match(scope, /<span lang="en">[^<]*The gauge percentage is the same in dollars and in tokens: /);
});

// Card sentence without its heading
const cardPhrase = (t, fields) => readCard(t, fields).header.replace(/\s/g, ' ')
  .replace(/^.*?(décembre|December 16)/, '');

test('output tokens: singular/plural agreement at 0, 1, 2 and 1,500, before and after a reset', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const reset = {
    coupeeDepuis: '2026-12-18T08:30', depuisReset: '2026-12-18T08:30', consommeDepuis: 1, plafondDepuis: 200,
  };
  const expected = {
    fr: ['0 jeton de sortie', '1 jeton de sortie', '2 jetons de sortie', '1,5 k jetons de sortie'],
    en: ['0 output tokens', '1 output token', '2 output tokens', '1.5K output tokens'],
  };
  for (const [lang, texts] of Object.entries(expected)) {
    for (const [i, n] of [0, 1, 2, 1500].entries()) {
      const fields = { consomme: 10, consommeSortie: n, unit: 'jetons', lang };
      assert.match(cardPhrase(t, fields), new RegExp(`^${texts[i]}(,| sur | out )`), `${lang} ${n}`);
      const cut = readCard(t, { ...fields, ...reset, sortieDepuis: n }).header.replace(/\s/g, ' ');
      assert.equal(cut.split(texts[i]).length, 3, `after a reset, ${lang} ${n}`);
    }
  }
});

test('Fable credits: excluded from written amount, stated separately beside the weekly total', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const credits = { consomme: 100, consommeSortie: 2000, sortie: 5000, coutCredits: 40, sortieCredits: 500 };
  const past = { semaine: '2026-12-09', consomme: 90, consommeSortie: 900, coutCredits: 20, sortieCredits: 100 };
  const read = fields => cardPhrase(t, { ...credits, ...fields });
  assert.equal(read({ past }),
    '60 $ sur environ 200 $ projetés, hors Fable sur crédits (40 $), contre 70 $ la semaine précédente.');
  assert.equal(read({ past, unit: 'jetons' }), '1,5 k jetons de sortie sur environ 5 k projetés, '
    + 'hors Fable sur crédits (500 jetons de sortie), contre 800 la semaine précédente.');
  assert.equal(read({ horsEstime: 5, lang: 'en' }), '$60 out of about $200 projected, '
    + 'plus 5% of the plan used off this PC, not counting Fable on credits ($40).');
  // More credits than spend in the previous week: never a negative amount
  assert.match(read({ past: { ...past, coutCredits: 91 } }), /contre 0 \$ la semaine précédente/);
  // Credits from before the reset: beside the whole-week total, not the post-reset amount
  const reset = {
    coupeeDepuis: '2026-12-18T08:30', depuisReset: '2026-12-18T08:30', consommeDepuis: 20, sortieDepuis: 400,
    plafondDepuis: 200,
  };
  const since = fields => readCard(t, { ...credits, ...reset, ...fields }).header.replace(/\s/g, ' ');
  assert.match(since({}), new RegExp('20 \\$ depuis le reset, sur environ 200 \\$ projetés\\. '
    + 'Semaine entière \\(depuis le mercredi 16 décembre\\) : 60 \\$, hors Fable sur crédits \\(40 \\$\\)\\.$'));
  assert.match(since({ lang: 'en' }), /Whole week \(since .*\): \$60, not counting Fable on credits \(\$40\)\.$/);
  // Page reopened after that cut week ended: no counter anymore, credits still stated
  assert.equal(cardPhrase(t, { ...credits, ...reset, now: '2026-12-24T08:30:00Z' }),
    '60 $, semaine coupée par un reset, hors Fable sur crédits (40 $).');
  // Without credits: original wording
  assert.equal(cardPhrase(t, { consomme: 60 }), '60 $ sur environ 200 $ projetés.');
});

test('pace: after a declared reset, and Refresh button hint on local server', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  // Reset on Friday Dec 18 at 8:30 UTC: 5 days to weekly reset, 36 h elapsed
  const reset = {
    consomme: 100, plafond: null, coupeeDepuis: '2026-12-18T08:30', depuisReset: '2026-12-18T08:30',
    consommeDepuis: 30, plafondDepuis: 200,
  };
  const cut = readCard(t, reset);
  assert.match(cut.text, /^Depuis le reset, 30 % du temps est passé\. /);
  assert.deepEqual([cut.badge, cut.marker], ['Au rythme actuel : environ 50 % à la remise à zéro', '30%']);
  // Bar starts from the reset, so does the title; week start stays beside its total
  assert.equal(cut.header.replace(/\s/g, ' '),
    'Semaine de forfait en cours, depuis le reset du vendredi 18 décembre à 09:30'
    + '30 $ depuis le reset, sur environ 200 $ projetés. Semaine entière (depuis le mercredi 16 décembre) : 100 $.');
  const english = readCard(t, { ...reset, lang: 'en' });
  assert.match(english.text, /^Since the reset, 30% of the time is gone\. /);
  assert.equal(english.header.replace(/\s/g, ' '),
    'Current plan week, since the reset on Friday, December 18 at 9:30 AM'
    + '$30 since the reset, out of about $200 projected. Whole week (since Wednesday, December 16): $100.');
  // Current export: official % advanced by cost, off-PC points in second tone and in the sentence
  const measured = { ...reset, pctDepuis: 45, horsDepuis: 15, plafondDepuis: 85 };
  const card = readCard(t, measured), normSpace = s => s.replace(/\s/g, ' ');
  assert.match(normSpace(card.header),
    /sur environ 85 \$ projetés, plus 15 % du forfait pris hors de ce PC\. Semaine entière/);
  assert.deepEqual([card.widths, card.figure], [[30, 15], '45 %']);
  // 45% in 36 h: 100% in 80 h, Monday Dec 21 at 16:30 UTC, 17:30 Paris
  assert.match(card.badge, /plafond atteint lundi 21 décembre vers 18:00/);
  assert.match(normSpace(readCard(t, { ...measured, lang: 'en' }).header),
    /out of about \$85 projected, plus 15% of the plan used off this PC\. Whole week/);
  const pastCap = { consomme: 196, now: '2026-12-20T06:30:00Z', localServer: true };
  assert.equal(readCard(t, pastCap).badge,
    'Au rythme actuel : plafond sans doute déjà atteint, cliquez sur Actualiser');
  assert.equal(readCard(t, { ...pastCap, lang: 'en' }).badge,
    'At this pace: cap probably already reached, click Refresh');
});

test('pace: data older than an hour, cap passed, or forecast impossible', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const later = readCard(t, { consomme: 78, now: '2026-12-20T06:30:00Z' });
  assert.match(later.text, /^50 % de la semaine écoulée, à l'heure des données\. Remise .+, dans 3 j 2 h\.$/);
  const passed = readCard(t, { consomme: 196, now: '2026-12-20T06:30:00Z' });
  assert.equal(passed.badge, 'Au rythme actuel : plafond sans doute déjà atteint', 'no Refresh button here');
  // Unknown cap: reset remains, without marker or badge
  const noCap = readCard(t, { consomme: 78, plafond: null, sortie: null });
  assert.deepEqual([noCap.text, noCap.bar, noCap.badge],
    ['Remise à zéro mercredi 23 décembre à 09:30, dans 3 j 12 h.', false, undefined]);
  // First day, 23 h 30 out of 168: marker and its sentence, no forecast
  const early = readCard(t, { consomme: 78, readAt: '2026-12-17T08:00:00Z', now: '2026-12-17T08:00:00Z' });
  assert.match(early.text, /^14 % de la semaine écoulée\. Remise .+, dans 6 j\.$/);
  assert.deepEqual([Math.round(parseFloat(early.marker)), early.badge], [14, undefined]);
  // Known cap, but data too old, or cap already reached: gauge only
  for (const [scenario, expected] of [
    [{ consomme: 78, now: '2026-12-23T08:10:00Z' }, '20 min'],
    [{ consomme: 200, etat: 'atteint' }, '3 j 12 h'],
  ]) {
    const card = readCard(t, scenario);
    assert.deepEqual([card.text, card.bar, card.marker, card.badge],
      [`Remise à zéro mercredi 23 décembre à 09:30, dans ${expected}.`, true, undefined, undefined]);
  }
  assert.equal(readCard(t, { consomme: 78, now: '2026-12-23T08:30:00Z' }).text, undefined, 'week ended');
});
