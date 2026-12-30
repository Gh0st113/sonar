// Interrupteur « Lire Antigravity », côté serveur : POST /api/update avec un choix, refus, verrou et balise d'état.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FICHIER_CHOIX, ecrireChoixPage, garderChoixPage, lireChoixPage,
} from '../../../plugin/dashboard/lib/choix-page.mjs';
import { choisirAntigravity } from '../../../plugin/dashboard/lib/reglages.mjs';
import { creerServeur, injecterApiLocale } from '../../../plugin/dashboard/lib/serveur.mjs';

const ALLUMER = { antigravity: { enabled: true } }, ETEINDRE = { antigravity: { enabled: false } };

// Serveur sur un dossier temporaire ; `cle` : clé antigravity de config.local.json, modifiable en cours de route
async function avecServeur(fn, { demo = false, maj = async () => ({ ok: true }), ecrire, garder = true } = {}) {
  const dossier = mkdtempSync(join(tmpdir(), 'conso-lecture-'));
  mkdirSync(join(dossier, 'export'));
  const monde = { cle: undefined, illisible: false, majs: 0, fichier: join(dossier, FICHIER_CHOIX) };
  const reglages = {
    lire: () => {
      if (monde.illisible) return { active: null, verrouille: true };
      if (monde.cle !== undefined) return choisirAntigravity(monde.cle, undefined);
      let choixPage;
      try { choixPage = lireChoixPage(dossier); }
      catch { return { active: false, verrouille: false }; }
      return choisirAntigravity(undefined, choixPage);
    },
    ecrire: ecrire ?? (active => ecrireChoixPage(dossier, active)),
  };
  if (garder === true) reglages.garder = () => garderChoixPage(dossier);
  else if (typeof garder === 'function') reglages.garder = garder;
  const serveur = creerServeur({
    dossierPage: fileURLToPath(new URL('../../../plugin/dashboard/page', import.meta.url)),
    dossierDonnees: dossier, port: 0,
    reglages: demo ? undefined : reglages,
    executerMaj: async () => { monde.majs++; return maj(); },
  });
  try {
    const { port } = await serveur.demarrer(), url = `http://127.0.0.1:${port}`;
    const poster = async (corps, entetes = {}) => {
      const r = await fetch(`${url}/api/update`, {
        method: 'POST', body: JSON.stringify(corps),
        headers: { Origin: url, 'Content-Type': 'application/json', ...entetes },
      });
      return { statut: r.status, corps: await r.json() };
    };
    const balise = async () => {
      const html = await (await fetch(url)).text();
      return html.match(/<meta name="conso-antigravity" content="(.*?)">/)?.[1];
    };
    const choix = () => (existsSync(monde.fichier) ? readFileSync(monde.fichier, 'utf8') : null);
    await fn({ monde, poster, balise, choix });
  } finally {
    await serveur.arreter();
    rmSync(dossier, { recursive: true, force: true, maxRetries: 5 });
  }
}

test('choix : écrit avant la mise à jour, redonné par la réponse et par la page rechargée', () => avecServeur(
  async ({ monde, poster, balise }) => {
    assert.equal(await balise(), 'off');
    for (const [corps, active, texte] of [[ALLUMER, true, 'on'], [ETEINDRE, false, 'off'], [ALLUMER, true, 'on']]) {
      const r = await poster(corps);
      assert.deepEqual([r.statut, r.corps.antigravity], [200, { active, verrouille: false }]);
      assert.equal(await balise(), texte);
    }
    assert.equal(monde.majs, 3);
  },
));

test('Actualiser ordinaire : corps vide, champs inconnus et null acceptés comme avant, aucun choix écrit',
  () => avecServeur(async ({ monde, poster, choix }) => {
    for (const corps of [{}, { autre: 1 }]) assert.equal((await poster(corps)).statut, 200);
    assert.deepEqual([choix(), monde.majs], [null, 2]);
  }));

test('clé de config.local.json : refus 403 avec l\'état réel, rien d\'écrit, dans les deux sens', () => avecServeur(
  async ({ monde, poster, balise, choix }) => {
    await poster(ETEINDRE);
    const avant = choix();
    // Onglet ouvert avant l'ajout de la clé
    for (const [cle, corps, texte] of [[true, ETEINDRE, 'on locked'], [false, ALLUMER, 'off locked']]) {
      monde.cle = { enabled: cle };
      const r = await poster(corps);
      assert.equal(r.statut, 403);
      assert.match(r.corps.message, /config\.local\.json/);
      assert.deepEqual(r.corps.antigravity, { active: cle, verrouille: true });
      assert.equal(await balise(), texte);
    }
    assert.deepEqual([choix(), monde.majs], [avant, 1]);
    // Clé retirée à la main : l'interrupteur se libère sans redémarrer le serveur
    monde.cle = undefined;
    assert.equal(await balise(), 'off');
    assert.equal((await poster(ALLUMER)).statut, 200);
  },
));

test('refus : valeurs fausses, autre origine, mauvais type, config illisible ; rien d\'écrit ni lancé',
  () => avecServeur(async ({ monde, poster, balise, choix }) => {
    for (const antigravity of [true, null, [], {}, { enabled: 'oui' }, { enabled: true, autre: 1 }]) {
      const r = await poster({ antigravity });
      assert.deepEqual([r.statut, r.corps.antigravity], [400, { active: false, verrouille: false }]);
    }
    const etrangere = await poster(ALLUMER, { Origin: 'http://exemple.test' });
    assert.equal(etrangere.statut, 403);
    assert.equal('antigravity' in etrangere.corps, false, 'état non donné à un autre site');
    assert.equal((await poster(ALLUMER, { 'Content-Type': 'text/plain' })).statut, 415);
    monde.illisible = true;
    const refus = await poster(ALLUMER);
    assert.deepEqual([refus.statut, refus.corps.antigravity], [403, { active: null, verrouille: true }]);
    assert.match(refus.corps.message, /illisible/);
    assert.equal(await balise(), 'unknown locked', 'la page s\'ouvre, et peut dire pourquoi elle ne règle rien');
    assert.deepEqual([choix(), monde.majs], [null, 0]);
  }));

test('échec aggregate : restaure l\'état précédent (absent ou allumé), 500 comme 409 occupé', async () => {
  for (const [statutAttendu, reponseMaj] of [
    [500, { ok: false, etape: 'aggregate', message: 'panne' }],
    [409, { ok: false, etape: 'aggregate', erreur: 'occupe', message: 'verrou pris' }],
  ]) {
    await avecServeur(async ({ poster, balise, choix }) => {
      const r = await poster(ALLUMER);
      assert.deepEqual([r.statut, r.corps.antigravity], [statutAttendu, { active: false, verrouille: false }]);
      assert.equal(await balise(), 'off');
      assert.equal(choix(), null, 'fichier absent au départ : supprimé au lieu de rester sur disque');
    }, { maj: async () => reponseMaj });
  }

  let reponse = { ok: true };
  await avecServeur(async ({ poster, balise, choix }) => {
    assert.equal((await poster(ALLUMER)).statut, 200);
    reponse = { ok: false, etape: 'aggregate', message: 'panne' };
    const r = await poster(ETEINDRE);
    assert.deepEqual([r.statut, r.corps.antigravity], [500, { active: true, verrouille: false }]);
    assert.equal(await balise(), 'on');
    assert.deepEqual(JSON.parse(choix()), ALLUMER);
  }, { maj: async () => reponse });
});

test('échec export : garde le nouveau choix dans les deux sens car aggregate a déjà aligné les données', async () => {
  await avecServeur(async ({ poster, balise, choix }) => {
    const r = await poster(ALLUMER);
    assert.deepEqual([r.statut, r.corps.antigravity], [500, { active: true, verrouille: false }]);
    assert.equal(await balise(), 'on');
    assert.deepEqual(JSON.parse(choix()), ALLUMER);
  }, { maj: async () => ({ ok: false, etape: 'export', message: 'panne export' }) });

  let reponse = { ok: true };
  await avecServeur(async ({ poster, balise, choix }) => {
    assert.equal((await poster(ALLUMER)).statut, 200);
    reponse = { ok: false, etape: 'export', message: 'panne export' };
    const r = await poster(ETEINDRE);
    assert.deepEqual([r.statut, r.corps.antigravity], [500, { active: false, verrouille: false }]);
    assert.equal(await balise(), 'off');
    assert.deepEqual(JSON.parse(choix()), ETEINDRE);
  }, { maj: async () => reponse });
});

test('exception de executerMaj, réglages sans garder, fichier abîmé et écriture/capture EACCES', async () => {
  await avecServeur(async ({ poster, balise, choix }) => {
    const r = await poster(ALLUMER);
    assert.deepEqual([r.statut, r.corps.antigravity], [500, { active: false, verrouille: false }]);
    assert.match(r.corps.message, /boom/);
    assert.equal(await balise(), 'off');
    assert.equal(choix(), null);
  }, { maj: async () => { throw new Error('boom'); } });

  // Réglages personnalisés sans fonction garder : repli sur reglages.ecrire(etat.active)
  await avecServeur(async ({ poster, balise, choix }) => {
    const r = await poster(ALLUMER);
    assert.deepEqual([r.statut, r.corps.antigravity], [500, { active: false, verrouille: false }]);
    assert.equal(await balise(), 'off');
    assert.deepEqual(JSON.parse(choix()), ETEINDRE);
  }, { garder: false, maj: async () => ({ ok: false, etape: 'aggregate', message: 'panne' }) });

  // page-settings.json abîmé : échec aggregate nettoie le fichier (retour à off) ; un ALLUMER réussi le répare
  let reponse = { ok: false, etape: 'aggregate', message: 'panne' };
  await avecServeur(async ({ monde, poster, balise, choix }) => {
    writeFileSync(monde.fichier, 'abîmé');
    const r = await poster(ALLUMER);
    assert.deepEqual([r.statut, r.corps.antigravity], [500, { active: false, verrouille: false }]);
    assert.equal(await balise(), 'off');
    assert.equal(choix(), null);

    reponse = { ok: true };
    const ok = await poster(ALLUMER);
    assert.deepEqual([ok.statut, ok.corps.antigravity], [200, { active: true, verrouille: false }]);
    assert.equal(await balise(), 'on');
    assert.deepEqual(JSON.parse(choix()), ALLUMER);
  }, { maj: async () => reponse });

  const refusEacces = () => { throw Object.assign(new Error('refus'), { code: 'EACCES' }); };
  await avecServeur(async ({ monde, poster }) => {
    const r = await poster(ALLUMER);
    assert.deepEqual([r.statut, monde.majs], [500, 0]);
    assert.match(r.corps.message, /EACCES/);
    assert.equal((await poster({})).statut, 200, 'le verrou est rendu');
  }, { ecrire: refusEacces });
  await avecServeur(async ({ monde, poster }) => {
    const r = await poster(ALLUMER);
    assert.deepEqual([r.statut, monde.majs], [500, 0]);
    assert.match(r.corps.message, /EACCES/);
    assert.equal((await poster({})).statut, 200, 'le verrou est rendu');
  }, { garder: refusEacces });
});

test('deux clics rapprochés : le second reçoit 409 et l\'état réel, son choix n\'est pas écrit', async () => {
  let finir;
  const attente = new Promise(r => { finir = r; });
  await avecServeur(async ({ monde, poster, balise }) => {
    const premier = poster(ALLUMER);
    while (!monde.majs) await new Promise(r => { setTimeout(r, 5); });
    const second = await poster(ETEINDRE);
    assert.deepEqual([second.statut, second.corps.antigravity], [409, { active: true, verrouille: false }]);
    finir({ ok: true });
    assert.equal((await premier).statut, 200);
    assert.equal(await balise(), 'on');
  }, { maj: () => attente });
});

test('démo : ni balise ni choix possible, Actualiser marche', () => avecServeur(async ({ poster, balise, choix }) => {
  assert.equal(await balise(), undefined);
  assert.equal((await poster(ALLUMER)).statut, 400);
  const r = await poster({});
  assert.deepEqual([r.statut, 'antigravity' in r.corps, choix()], [200, false, null]);
}, { demo: true }));

test('balise : seulement avec un état connu', () => {
  assert.doesNotMatch(injecterApiLocale('<head></head>', '1.2.3', null), /conso-antigravity/);
  const html = injecterApiLocale('<head></head>', '1.2.3', { active: true, verrouille: true });
  assert.match(html, /<meta name="conso-antigravity" content="on locked">/);
});
