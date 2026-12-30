// Interrupteur « Lire Antigravity » du menu Réglages, côté page : états, confirmation, focus du clavier, verrou, seul
// outil, mise à jour en cours. Le bloc vient du vrai page/index.html. Lancer : node --test
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { brancherBoutonMaj } from '../../plugin/dashboard/page/app.js';
import { etat } from '../../plugin/dashboard/page/contexte.js';
import { DICO } from '../../plugin/dashboard/page/dico.js';
import { lancerMaj } from '../../plugin/dashboard/page/donnees.js';
import {
  bloquerLecture, brancherLecture, synchroniserLecture,
} from '../../plugin/dashboard/page/lecture-antigravity.js';
import { Noeud, creerDocument } from './tests-dom.mjs';

const html = readFileSync(new URL('../../plugin/dashboard/page/index.html', import.meta.url), 'utf8');
const JOURS = { status: 'ok', data: [{ jour: '2026-12-01' }] };
const DEUX_OUTILS = { jours: JOURS, jours_antigravity: JOURS }, ANTIGRAVITY_SEUL = { jours_antigravity: JOURS };
let avant, etatAvant;

// Arbre du bloc [data-lecture], lu jusqu'à la balise qui ferme sa première <div>
function lireBloc() {
  const racine = new Noeud('body');
  let parent = racine;
  for (const [, ferme, nom, attributs, texte] of html.slice(html.indexOf('<div class="cc-lecture"'))
    .matchAll(/<(\/?)([a-z]+)([^>]*)>([^<]*)/g)) {
    if (ferme) parent = parent.parentNode;
    else {
      const n = new Noeud(nom);
      for (const [, cle, v = ''] of attributs.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)) n.setAttribute(cle, v);
      n.hidden = n.hasAttribute('hidden');
      n.focus = () => { document.activeElement = n; };
      parent.append(n);
      parent = n;
    }
    if (parent === racine) break;
    parent.texte += texte.replace(/\s+/g, ' ');
  }
  return racine;
}

function creerPage(balise) {
  const racine = lireBloc();
  const metas = { 'conso-antigravity': balise, 'conso-local-api': '1' };
  globalThis.document = {
    ...creerDocument(s => racine.querySelectorAll(s)), querySelector: s => racine.querySelector(s),
    getElementById: () => null, activeElement: null,
    head: {
      querySelector: s => {
        const contenu = metas[s.match(/name="(.*?)"/)[1]];
        return contenu ? { getAttribute: () => contenu } : null;
      },
    },
  };
  const un = s => racine.querySelector(`[${s}]`);
  const [non, oui] = racine.querySelectorAll('[data-lire]');
  return { racine, bloc: un('data-lecture'), non, oui, annuler: un('data-lecture-annuler'),
    arreter: un('data-lecture-arreter') };
}
const cliquer = n => n.ecouteurs.click({ currentTarget: n, target: n });
const vrais = (attribut, ...boutons) => boutons.map(b => b.getAttribute(attribut) === 'true');
// [bouton enfoncé, boutons grisés, textes montrés]
const lire = ({ racine, non, oui }) => [
  vrais('aria-pressed', non, oui), vrais('aria-disabled', non, oui),
  [...new Set(racine.querySelectorAll('[data-lecture-texte]').filter(n => !n.hidden).map(n => n.dataset.lectureTexte))],
];
const NON = [true, false], OUI = [false, true], LIBRES = [false, false], BLOQUES = [true, true];
const ILLISIBLE = [[false, false], BLOQUES, ['illisible']];

// `reponses` : état que rend le serveur à chaque clic qui l'atteint
function brancher(balise, reponses = []) {
  const page = creerPage(balise), envois = [];
  brancherLecture(async choix => {
    envois.push(choix);
    bloquerLecture(true);
    await null;
    bloquerLecture(false, reponses.shift());
  });
  return { ...page, page, envois };
}
const fini = () => new Promise(r => { setImmediate(r); });

beforeEach(() => {
  avant = Object.getOwnPropertyDescriptor(globalThis, 'document');
  etatAvant = { ...etat };
  Object.assign(etat, { charge: true, brutes: DEUX_OUTILS });
});
afterEach(() => {
  Object.assign(etat, etatAvant);
  if (avant) Object.defineProperty(globalThis, 'document', avant);
  else delete globalThis.document;
});

test('états : éteint, allumé, verrouillé ; sans balise (démo, hébergement statique), rien à l\'écran', () => {
  assert.deepEqual(lire(brancher('off').page), [NON, LIBRES, ['aide']]);
  assert.deepEqual(lire(brancher('on').page), [OUI, LIBRES, ['aide']]);
  assert.deepEqual(lire(brancher('off locked').page), [NON, BLOQUES, ['verrou']]);
  const { page, bloc, non, envois } = brancher('on locked');
  assert.deepEqual([bloc.hidden, lire(page)], [false, [OUI, BLOQUES, ['verrou']]]);
  cliquer(non);
  assert.deepEqual([envois, lire(page)[2]], [[], ['verrou']]);
  assert.equal(brancher(null).bloc.hidden, true);
  // config.local.json illisible : ni Oui ni Non, et la raison ; l'interrupteur ne disparaît pas sans un mot
  const inconnu = brancher('unknown locked');
  assert.deepEqual([inconnu.bloc.hidden, lire(inconnu.page)], [false, ILLISIBLE]);
});

test('allumer : un seul clic, et l\'état montré est celui que rend le serveur', async () => {
  const allume = { active: true, verrouille: false };
  const { page, non, oui, envois } = brancher('off', [allume]);
  cliquer(non);
  assert.deepEqual([envois, lire(page)[2]], [[], ['aide']], 'déjà éteint : ni envoi ni question');
  cliquer(oui);
  await fini();
  assert.deepEqual([envois, lire(page)], [[{ antigravity: { enabled: true } }], [OUI, LIBRES, ['aide']]]);
  // Refus : clé ajoutée entre-temps, config devenue illisible, autre mise à jour en cours, serveur coupé
  for (const [reponse, attendu] of [
    [{ active: false, verrouille: true }, [NON, BLOQUES, ['verrou']]],
    [{ active: null, verrouille: true }, ILLISIBLE],
    [{ active: false, verrouille: false }, [NON, LIBRES, ['aide']]],
    [undefined, [NON, LIBRES, ['aide']]],
  ]) {
    const essai = brancher('off', [reponse]);
    cliquer(essai.oui);
    await fini();
    assert.deepEqual([essai.bloc.hidden, lire(essai.page)], [false, attendu]);
  }
});

test('éteindre : question d\'abord, focus sur Annuler ; rien n\'est envoyé sans « Arrêter la lecture »', async () => {
  const { page, non, oui, annuler, arreter, envois } = brancher('on', [{ active: false, verrouille: false }]);
  const focus = () => document.activeElement;
  cliquer(non);
  assert.deepEqual(lire(page), [OUI, BLOQUES, ['confirmer']], 'toujours allumé tant que rien n\'est confirmé');
  assert.equal(focus(), annuler, 'Entrée ou Espace par erreur n\'éteint rien');
  cliquer(oui);
  cliquer(annuler);
  await fini();
  assert.deepEqual([envois, lire(page), focus()], [[], [OUI, LIBRES, ['aide']], non]);
  cliquer(non);
  cliquer(arreter);
  assert.equal(focus(), non, 'le bouton cliqué disparaît : le focus ne se perd pas');
  await fini();
  assert.deepEqual([envois, lire(page)], [[{ antigravity: { enabled: false } }], [NON, LIBRES, ['aide']]]);
});

test('Antigravity seul à avoir des données : « Non » grisé avec la raison ; dans les autres cas, rien de grisé', () => {
  // L'interrupteur est dessiné avant que la page se dise chargée : il ne doit pas en dépendre
  Object.assign(etat, { charge: false, brutes: ANTIGRAVITY_SEUL });
  const { page, non, envois } = brancher('on');
  assert.deepEqual(lire(page), [OUI, [true, false], ['seul']]);
  cliquer(non);
  assert.deepEqual([envois, lire(page)[2]], [[], ['seul']]);
  assert.deepEqual(lire(brancher('off').page), [NON, LIBRES, ['aide']]);
  // Rien de chargé, ou aucun outil n'a de donnée : allumer pour voir doit rester réversible
  const VIDE = { status: 'ok', data: [] }, ERREUR = { status: 'error', data: [] };
  for (const brutes of [
    undefined, {}, { jours: VIDE, jours_antigravity: VIDE },
    { jours: VIDE, jours_antigravity: ERREUR }, { jours: ERREUR, jours_antigravity: JOURS },
  ]) {
    etat.brutes = brutes;
    assert.deepEqual(lire(brancher('on').page), [OUI, LIBRES, ['aide']]);
  }
});

test('vraie carte Actualiser : interrupteur bloqué pendant toute mise à jour, aucun choix envoyé par elle', async t => {
  // Le chronomètre de la carte tournerait encore si un contrôle échouait : le test ne finirait jamais
  t.mock.timers.enable({ apis: ['setInterval'] });
  const page = creerPage('on'), { racine, non, oui, arreter } = page;
  const carte = new Noeud('div'), actualiser = new Noeud('button');
  carte.className = 'cc-maj';
  actualiser.setAttribute('data-maj', '');
  carte.append(actualiser);
  racine.append(carte);
  const envois = [];
  let repondre;
  brancherBoutonMaj({
    lancerMajFn: (_, choix) => { envois.push(choix); return new Promise(r => { repondre = r; }); },
  });
  // Question ouverte, puis Actualiser : « Arrêter la lecture » attend la fin, au lieu d'être ignoré sans rien dire
  cliquer(non);
  cliquer(actualiser);
  assert.deepEqual([envois, vrais('aria-disabled', non, oui, arreter)], [[undefined], [true, true, true]]);
  cliquer(arreter);
  assert.deepEqual([envois.length, lire(page)[2]], [1, ['confirmer']]);
  const occupe = { ok: false, codeHttp: 409, corps: { antigravity: { active: true, verrouille: false } } };
  repondre(occupe);
  await fini();
  assert.deepEqual(vrais('aria-disabled', arreter), [false]);
  cliquer(arreter);
  assert.deepEqual([envois[1], lire(page)[1]], [{ antigravity: { enabled: false } }, BLOQUES]);
  // 409 : rien n'a été écrit, l'interrupteur reste sur Oui
  repondre(occupe);
  await fini();
  assert.deepEqual(lire(page), [OUI, LIBRES, ['aide']]);
  // Clé ajoutée à la main entre-temps : un simple Actualiser suffit à le montrer
  cliquer(actualiser);
  repondre({ ...occupe, corps: { antigravity: { active: false, verrouille: true } } });
  await fini();
  assert.deepEqual(lire(page), [NON, BLOQUES, ['verrou']]);
});

test('question ouverte, puis éteint ou verrouillé ailleurs : elle disparaît et ne revient pas toute seule', () => {
  for (const ailleurs of [
    { active: false, verrouille: false }, { active: true, verrouille: true }, { active: null, verrouille: true },
  ]) {
    const { page, non } = brancher('on');
    cliquer(non);
    bloquerLecture(false, ailleurs);
    assert.notDeepEqual(lire(page)[2], ['confirmer']);
    bloquerLecture(false, { active: true, verrouille: false });
    assert.deepEqual(lire(page), [OUI, LIBRES, ['aide']]);
  }
});

test('question ouverte avant l\'arrivée des données : Antigravity seul, elle laisse place à la raison', () => {
  etat.brutes = {};
  const { page, non, arreter } = brancher('on');
  cliquer(non);
  assert.deepEqual(lire(page)[2], ['confirmer']);
  etat.brutes = ANTIGRAVITY_SEUL;
  synchroniserLecture();
  assert.deepEqual([lire(page), arreter.parentNode.hidden], [[OUI, [true, false], ['seul']], true]);
});

test('corps envoyé : vide pour Actualiser, le choix pour l\'interrupteur', async () => {
  const corps = [];
  const fetchFn = async (_, { body }) => {
    corps.push(body);
    return { ok: true, status: 200, json: async () => ({}) };
  };
  await lancerMaj(fetchFn);
  await lancerMaj(fetchFn, { antigravity: { enabled: false } });
  assert.deepEqual(corps, ['{}', '{"antigravity":{"enabled":false}}']);
});

test('textes : chaque état, la question et les boutons existent en français et en anglais', () => {
  const { racine, bloc, non, oui, annuler, arreter } = creerPage('on');
  const dire = n => ['fr', 'en'].map(langue => (
    n.tous().filter(e => e.getAttribute('lang') === langue).map(e => e.textContent).join('')
  ));
  const textes = Object.fromEntries(racine.querySelectorAll('p').filter(p => p.dataset.lectureTexte)
    .map(p => [p.dataset.lectureTexte, dire(p)]));
  assert.deepEqual(Object.keys(textes).sort(), ['aide', 'confirmer', 'illisible', 'seul', 'verrou']);
  assert.match(textes.confirmer[0], /L'historique déjà lu est gardé et revient si vous rallumez/);
  assert.match(textes.confirmer[1], /The history already read is kept and comes back if you turn it on again/);
  assert.deepEqual(textes.verrou.map(t => t.includes('config.local.json')), [true, true]);
  assert.deepEqual([dire(annuler), dire(arreter)], [['Annuler', 'Cancel'], ['Arrêter la lecture', 'Stop reading']]);
  // Sur chaque bouton : posée sur le groupe, la description ne serait pas relue d'un bouton à l'autre
  for (const b of [non, oui, annuler, arreter]) assert.equal(b.getAttribute('aria-describedby'), 'lecture-textes');
  const groupe = bloc.querySelector('[role]');
  assert.deepEqual([groupe.getAttribute('aria-label'), DICO[groupe.dataset.tAria].en],
    ['Lire Antigravity', 'Read Antigravity']);
});
