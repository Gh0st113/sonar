// Carte des quotas hebdo (vue Antigravity) : barre, rythme, volet « Claude et GPT », relevé dépassé ou absent.
// Lancer : node --test
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ctx, dessinerUn, etat } from '../../plugin/dashboard/page/app.js';
import { vueAntigravity } from '../../plugin/dashboard/page/antigravity.js';
import { LANGUES } from '../../plugin/dashboard/page/dico.js';
import { libelles } from '../../plugin/dashboard/page/libelles.js';
import { calculerQuota } from '../../plugin/dashboard/page/vue-calcul.js';
import { Noeud, creerDocument } from './tests-dom.mjs';

const ok = data => ({ status: 'ok', data });
const html = readFileSync(new URL('../../plugin/dashboard/page/index.html', import.meta.url), 'utf8');
const MAINTENANT = Date.parse('2026-12-17T04:00:00Z');
// Fenêtre du 13 à 16:00 au 20 à 16:00 UTC : à la moitié le 17 à 04:00
const GEMINI = {
  quota: 'gemini', pct: 30, remise: '2026-12-20T16:00:00.000Z', debut: '2026-12-13T16:00:00.000Z',
  vuLe: '2026-12-17T04:00:00.000Z',
};
const TIERS = { ...GEMINI, quota: '3p', pct: 16.09 };

let avant;
const regler = langue => {
  etat.langue = libelles.langue = langue;
  libelles.formats = LANGUES[langue];
};
before(() => {
  avant = { document: globalThis.document, etat: { ...etat } };
  mock.timers.enable({ apis: ['Date'], now: MAINTENANT });
});
after(() => {
  mock.timers.reset();
  Object.assign(etat, avant.etat);
  regler(avant.etat.langue);
  globalThis.document = avant.document;
});

const REGLAGES = ok([{ jourNum: 0, heureUTC: '10:00', timeZone: 'Europe/Paris' }]);
const installer = (quotas, langue = 'fr') => {
  regler(langue);
  Object.assign(etat, { charge: true, source: 'antigravity', tables: { reglages: REGLAGES, quotas } });
};
function dessiner(nom, quotas, langue) {
  installer(quotas, langue);
  const el = new Noeud('div');
  globalThis.document = creerDocument(s => (s === `[data-draw="${nom}"]` ? [el] : []));
  dessinerUn(nom);
  return el;
}
const texte = (...args) => dessiner(...args).textContent.replace(/[\u00a0\u202f]/g, ' ');
const calculer = (champs, maintenant = MAINTENANT) => {
  installer(ok([{ ...GEMINI, ...champs }]));
  return calculerQuota(ctx, 'gemini', maintenant);
};

test('page : carte propre à Antigravity, second quota dans un volet replié qui survit aux dessins', () => {
  const debut = html.indexOf('<section class="cc-card cc-forfait" id="quotas" data-pour="antigravity">');
  assert.ok(debut > html.indexOf('id="forfait"') && debut < html.indexOf('id="synthese"'));
  const carte = html.slice(debut, html.indexOf('</section>', debut));
  assert.match(carte, /<details [^>]*data-draw="vueQuotaTiersVolet" hidden>/);
  assert.doesNotMatch(carte, /<details[^>]* open/);
  assert.match(carte, /<summary data-draw="vueQuotaTiersResume"><\/summary>/);
});

test('barre : % officiel, repère à la moitié de la semaine et prévision au même rythme', () => {
  const q = calculer({});
  assert.deepEqual([q.part, q.rythme.ecoule, q.rythme.prevision, q.rythme.depuisReset], [0.3, 0.5, 0.6, false]);
  const lu = texte('vueQuotaGemini', ok([GEMINI, TIERS]));
  assert.match(lu, /^Semaine Gemini en cours, depuis le dimanche 13 décembre/);
  assert.match(lu, /Pourcentage officiel, relevé il y a 1 min\./);
  assert.match(lu, /30 %50 % de la semaine écoulée\. Remise à zéro dimanche 20 décembre à 17:00, dans 3 j 12 h\./);
  assert.match(lu, /Au rythme actuel : environ 60 % à la remise à zéro$/);
  assert.match(texte('vueQuotaGemini', ok([GEMINI]), 'en'), /^Current Gemini week, since .+Official percentage, read/);
});

test('rythme trop rapide : heure du plafond ; quota atteint : dit, sans prévision', () => {
  assert.match(texte('vueQuotaGemini', ok([{ ...GEMINI, pct: 80 }])), /plafond atteint .+ trop tôt$/);
  const plein = texte('vueQuotaGemini', ok([{ ...GEMINI, pct: 100 }]));
  assert.match(plein, /Quota atteint\. Pourcentage officiel/);
  assert.doesNotMatch(plein, /rythme/);
});

test('remise à zéro anticipée : rythme mesuré depuis elle, jusqu\'à la date prévue', () => {
  // Reparti le 15 à 16:00 : 36 h sur 120
  const q = calculer({ pct: 15, debut: '2026-12-15T16:00:00.000Z' });
  assert.deepEqual([q.rythme.ecoule, q.rythme.prevision, q.rythme.depuisReset], [0.3, 0.5, true]);
  const lu = texte('vueQuotaGemini', ok([{ ...GEMINI, pct: 15, debut: '2026-12-15T16:00:00.000Z' }]));
  // « vu le » : l'heure est celle du relevé, pas celle du reset ; dite une seule fois
  assert.match(lu, /^Semaine Gemini en cours, depuis le reset vu le mardi 15 décembre à 17:00Pourcentage officiel/);
  assert.match(lu, /Depuis le reset, 30 % du temps est passé/);
  // Moins d'un jour : le temps écoulé, sans prévision. 12 h sur 96
  const recent = calculer({ debut: '2026-12-16T16:00:00.000Z' });
  assert.deepEqual([recent.part, recent.rythme.ecoule, recent.rythme.prevision], [0.3, 0.125, null]);
  assert.match(texte('vueQuotaGemini', ok([{ ...GEMINI, debut: '2026-12-16T16:00:00.000Z' }])),
    /Depuis le reset, 1[23] % du temps est passé\. Remise à zéro dimanche 20 décembre à 17:00, dans 3 j 12 h\.$/);
  // Vu par le dernier relevé : aucun temps écoulé, et surtout aucune division par 0
  for (const pct of [0, 3]) {
    const { rythme, pasCommencee } = calculer({ pct, debut: GEMINI.vuLe });
    assert.deepEqual([rythme.ecoule, rythme.prevision, rythme.plafondLe, pasCommencee], [0, null, null, false]);
  }
});

test('reset à l\'heure inconnue : dit dans le titre, la barre sans repère ; semaine finie : plus « en cours »', () => {
  const q = calculer({ debut: null });
  assert.deepEqual([q.part, q.rythme, q.depuisReset, q.resetLe], [0.3, null, true, null]);
  const ligne = { ...GEMINI, debut: null };
  assert.match(texte('vueQuotaGemini', ok([ligne])), /^Semaine Gemini en cours, depuis un reset à l'heure inconnue/);
  assert.match(texte('vueQuotaGemini', ok([ligne]), 'en'), /^Current Gemini week, since a reset at an unknown time/);
  assert.match(texte('vueQuotaGemini', ok([{ ...GEMINI, debut: '2026-12-15T16:00:00.000Z' }]), 'en'),
    /^Current Gemini week, since the reset seen on Tuesday, December 15 at 5:00 PMOfficial percentage/);
  for (const debut of [null, '2026-12-15T16:00:00.000Z']) {
    const finie = texte('vueQuotaGemini', ok([{ ...GEMINI, debut, remise: '2026-12-17T03:00:00.000Z' }]));
    assert.match(finie, /^Semaine GeminiRemis à zéro /);
  }
});

test('semaine pas commencée : dite telle quelle, sans repère ni date provisoire', () => {
  // En attente, la date est absente ou à 7 jours du relevé (ici à 11 s près, comme vu en vrai)
  const attente = { ...GEMINI, pct: 0, remise: '2026-12-24T03:59:49.000Z', debut: '2026-12-17T03:59:49.000Z' };
  for (const ligne of [attente, { ...attente, remise: null, debut: null }]) {
    const el = dessiner('vueQuotaGemini', ok([ligne]));
    assert.equal(el.textContent.replace(/\s/g, ' '), 'Semaine Gemini pas encore commencée'
      + 'Elle démarrera à la première utilisation. Pourcentage officiel, relevé il y a 1 min.0 %');
    assert.equal(el.querySelectorAll('.cc-forfait-repere').length, 0);
    assert.match(texte('vueQuotaGemini', ok([ligne]), 'en'),
      /^Gemini week not started yetIt will start on first use\. Official percentage, read .+ ago\.0%$/);
  }
  assert.match(texte('vueQuotaTiers', ok([{ ...attente, quota: '3p' }])),
    /^Semaine Claude et GPT pas encore commencée/);
  assert.equal(texte('vueQuotaTiersResume', ok([{ ...attente, quota: '3p' }])), 'Claude et GPT : 0 %');
  // Date provisoire dépassée : rien n'a été remis à zéro
  const tard = calculer(attente, MAINTENANT + 8 * 864e5);
  assert.deepEqual([tard.pasCommencee, tard.fini, tard.part], [true, false, 0]);
  // Marge de 5 minutes
  assert.equal(calculer({ ...attente, remise: '2026-12-24T03:55:01.000Z' }).pasCommencee, true);
  assert.equal(calculer({ ...attente, remise: '2026-12-24T03:55:00.000Z' }).pasCommencee, false);
  // Commencée : déjà utilisée, ou à 0 % bien après l'ouverture
  assert.equal(calculer({ ...attente, pct: 0.01 }).pasCommencee, false);
  assert.equal(calculer({ pct: 0 }).pasCommencee, false);
});

test('aide : elle renvoie à la carte des quotas, dans les deux langues', () => {
  assert.doesNotMatch(html, /pas encore affichés|not shown\s+yet/);
  assert.match(html, /Les quotas d'Antigravity ont leur carte/);
  assert.match(html, /Antigravity's quotas have their card/);
});

test('date de remise à zéro passée : inconnu, jamais 0 ni l\'ancien chiffre', () => {
  const q = calculer({}, Date.parse(GEMINI.remise));
  assert.deepEqual([q.part, q.fini, q.rythme], [null, true, null]);
  const lu = texte('vueQuotaGemini', ok([{ ...GEMINI, remise: '2026-12-17T03:00:00.000Z' }]));
  assert.match(lu, /Remis à zéro .+ Pas de nouveau relevé depuis\.—$/);
});

test('% absent de l\'export : inconnu, pas 0', () => {
  for (const pct of [null, undefined]) {
    const { part, rythme } = calculer({ pct });
    assert.deepEqual([part, rythme], [null, null]);
  }
  assert.equal(texte('vueQuotaTiersResume', ok([{ ...TIERS, pct: null }])), 'Claude et GPT : inconnu');
});

test('date inconnue : la barre seule ; relevé de plus d\'un jour : plus de prévision', () => {
  const q = calculer({ remise: null, debut: null });
  assert.deepEqual([q.part, q.fini, q.rythme, q.resetLe], [0.3, false, null, null]);
  assert.match(texte('vueQuotaGemini', ok([{ ...GEMINI, remise: null, debut: null }])), /^Semaine Gemini.+30 %$/);
  assert.equal(calculer({}, MAINTENANT + 25 * 36e5).rythme, null);
  assert.equal(calculer({}, MAINTENANT + 2 * 36e5).rythme.decale, true);
});

test('volet « Claude et GPT » : le chiffre se lit sans l\'ouvrir ; caché sans relevé', () => {
  assert.equal(texte('vueQuotaTiersResume', ok([TIERS])), 'Claude et GPT : 16 %');
  assert.equal(texte('vueQuotaTiersResume', ok([{ ...TIERS, remise: '2026-12-16T03:00:00.000Z' }])),
    'Claude et GPT : inconnu');
  assert.equal(texte('vueQuotaTiersResume', ok([TIERS]), 'en'), 'Claude and GPT: 16%');
  assert.match(texte('vueQuotaTiers', ok([TIERS])), /^Semaine Claude et GPT en cours/);
  assert.equal(dessiner('vueQuotaTiersVolet', ok([TIERS])).hidden, false);
  assert.equal(dessiner('vueQuotaTiersVolet', ok([GEMINI])).hidden, true);
});

test('sans relevé, export plus ancien ou table illisible : une raison différente', () => {
  assert.match(texte('vueQuotaGemini', ok([])), /Aucun relevé\. .+ plugin sonar/);
  const { quotas } = vueAntigravity({});
  assert.equal(quotas.status, 'absente');
  assert.match(texte('vueQuotaGemini', quotas), /version précédente/);
  assert.equal(vueAntigravity({ quotas_antigravity: { status: 'error', data: [] } }).quotas.status, 'error');
  assert.match(texte('vueQuotaGemini', { status: 'error', data: [] }), /^Semaine Gemini./);
});
