// Tests du serveur HTTP local (lib/serveur.mjs), des variables CSS (page/theme.css) et de page/donnees.js.
// Port éphémère (0) sur 127.0.0.1 et dossiers temporaires : aucun effet sur les vraies données.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import childProcess, { spawn } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import {
  creerServeur, injecterApiLocale, extraireControles, lireOptionsServeur, lireVersion, nomExportValide, validerHote,
  validerOrigine,
  messageErreur, executerMajParDefaut, preparerDemo,
} from '../../../plugin/dashboard/lib/serveur.mjs';
import { NOM_VERROU } from '../../../plugin/dashboard/lib/fichiers.mjs';
import {
  TABLES_DEFAUT, PERIODES_FIXES, PERIODE_DEFAUT, periodeValide, jourIsoValide, extrairePlageDates,
  fuseauDonnees, jourParisMoment, premierJourDonnees, dernierJourDonnees, anneesDonnees, bornesPeriode,
  chargerLot,
  dansPeriode, semainesDansPeriode, moisDansPeriode, momentsDansPeriode, lancerMaj,
} from '../../../plugin/dashboard/page/donnees.js';

const PAGE_PATH = fileURLToPath(new URL('../../../plugin/dashboard/page', import.meta.url));
const CSP_ATTENDUE = "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; "
  + "img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; "
  + "form-action 'none'; frame-ancestors 'none'";

function requete({ port, method = 'GET', path = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, res => {
      const morceaux = [];
      res.on('data', c => morceaux.push(c));
      res.on('end', () => resolve({
        statut: res.statusCode,
        headers: res.headers,
        texte: Buffer.concat(morceaux).toString('utf8'),
      }));
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function creerDossierExport(tables = { semaines: [{ debut: '2026-10-18', cout: 42 }] }) {
  const base = mkdtempSync(join(tmpdir(), 'conso-serveur-'));
  const exp = join(base, 'export');
  mkdirSync(exp, { recursive: true });
  for (const [nom, rows] of Object.entries(tables)) {
    writeFileSync(join(exp, `${nom}.json`), JSON.stringify(rows));
  }
  writeFileSync(join(exp, '_tables.json'), JSON.stringify(Object.keys(tables).sort()));
  writeFileSync(join(base, 'donnees.json'), '{"secret":"ne-jamais-servir"}');
  return base;
}

test('theme.css : définit toutes les variables CSS var(--…) référencées dans theme.css et page/*.js', async () => {
  const { readdirSync } = await import('node:fs');
  const css = readFileSync(new URL('../../../plugin/dashboard/page/theme.css', import.meta.url), 'utf8');
  const scripts = readdirSync(PAGE_PATH)
    .filter(f => f.endsWith('.js'))
    .map(f => readFileSync(join(PAGE_PATH, f), 'utf8'))
    .join('\n');
  const vars = [
    ...[...css.matchAll(/var\((--[a-zA-Z0-9-]+)\)/g)].map(m => m[1]),
    ...[...scripts.matchAll(/var\((--[a-zA-Z0-9-]+)\)/g)].map(m => m[1]),
  ];
  const uniques = [...new Set(vars)].sort();
  assert.ok(uniques.length >= 30, `${uniques.length} variables trouvées`);
  const manquantes = uniques.filter(v => !css.includes(`${v}:`));
  assert.deepEqual(manquantes, []);
});

test('messageErreur : message de l\'exception plutôt que la pile ou la version de Node', () => {
  // Sortie réelle d'agreger.mjs sur une archive illisible (08/12), chemin raccourci
  const plantage = [
    'file:///C:/conso-tokens/lib/lecture.mjs:61',
    '    if (e.code !== \'ENOENT\') throw new Error(`archive illisible…`);',
    '                                   ^',
    '',
    'Error: archive illisible, rien n\'est écrit : C:\\data\\archive-appels.json (Unexpected token)',
    '    at lireArchive (file:///C:/conso-tokens/lib/lecture.mjs:61:36)',
    '    at file:///C:/conso-tokens/agreger.mjs:40:3',
    '',
    'Node.js v26.12.1',
  ].join('\r\n');
  assert.equal(messageErreur(plantage),
    'archive illisible, rien n\'est écrit : C:\\data\\archive-appels.json (Unexpected token)');
  assert.equal(messageErreur('TypeError: x is not a function\n    at f (a.mjs:1:1)'), 'x is not a function');
  // Erreur interne de Node avec code et bloc de propriétés (vraie sortie d'un import introuvable, 08/12)
  const moduleAbsent = [
    'node:internal/modules/esm/resolve:241',
    '    throw new ERR_MODULE_NOT_FOUND(',
    '          ^',
    '',
    'Error [ERR_MODULE_NOT_FOUND]: Cannot find module \'C:\\x\\inexistant.mjs\' imported from C:\\x\\agreger.mjs',
    '    at finalizeResolution (node:internal/modules/esm/resolve:241:11)',
    '  code: \'ERR_MODULE_NOT_FOUND\',',
    '  url: \'file:///C:/x/inexistant.mjs\'',
    '}',
    '',
    'Node.js v26.12.1',
  ].join('\n');
  assert.equal(messageErreur(moduleAbsent),
    'Cannot find module \'C:\\x\\inexistant.mjs\' imported from C:\\x\\agreger.mjs');
  // Arrêt propre d'un script (message en console.error) : la dernière ligne utile, inchangée
  assert.equal(messageErreur('--logs : dossier introuvable\n'), '--logs : dossier introuvable');
  assert.equal(messageErreur('    at f (a.mjs:1:1)\nNode.js v26.12.1'), '');
  assert.equal(messageErreur(''), '');
});

test('helpers purs : hôte, origine, export, contrôles, options et injection HTML', () => {
  assert.equal(validerHote('127.0.0.1:8421', 8421), true);
  assert.equal(validerHote('localhost:8421', 8421), true);
  assert.equal(validerHote('LOCALHOST:8421', 8421), true);
  assert.equal(validerHote('localhost.evil.com:8421', 8421), false);
  assert.equal(validerHote('evil.localhost:8421', 8421), false);
  assert.equal(validerHote('evil.example:8421', 8421), false);
  assert.equal(validerHote('127.0.0.1:9999', 8421), false);
  assert.equal(validerHote('localhost:9999', 8421), false);
  assert.equal(validerHote('localhost', 8421), false);
  assert.equal(validerHote(undefined, 8421), false);

  assert.equal(validerOrigine('http://127.0.0.1:8421', 8421), true);
  assert.equal(validerOrigine('http://localhost:8421', 8421), true);
  assert.equal(validerOrigine('http://LOCALHOST:8421', 8421), true);
  assert.equal(validerOrigine('https://localhost:8421', 8421), false);
  assert.equal(validerOrigine('http://localhost.evil.com:8421', 8421), false);
  assert.equal(validerOrigine('http://localhost:9999', 8421), false);
  assert.equal(validerOrigine('null', 8421), false);
  assert.equal(validerOrigine(undefined, 8421), false);

  assert.equal(nomExportValide('_tables.json'), true);
  assert.equal(nomExportValide('plafondsHebdo.json'), true);
  assert.equal(nomExportValide('../donnees.json'), false);
  assert.equal(nomExportValide('%2e%2e/donnees.json'), false);
  assert.equal(nomExportValide('sous/table.json'), false);
  assert.equal(nomExportValide('table.txt'), false);

  assert.deepEqual(extraireControles('semaines: 2\nCONTRÔLES : OK\n'), { resume: 'OK', details: [] });
  assert.deepEqual(extraireControles(
    'CONTRÔLES : 0 anomalie(s), 1 à vérifier\n  À VÉRIFIER : sonar muet ?\nDÉPÔT : 1 fichier\n',
  ), { resume: '0 anomalie(s), 1 à vérifier', details: ['À VÉRIFIER : sonar muet ?'] });
  assert.deepEqual(extraireControles('sans ligne'), { resume: null, details: [] });

  assert.deepEqual(
    lireOptionsServeur([]),
    { port: 8421, sansOuvrir: false, aide: false, delaiMajS: null, demo: false },
  );
  assert.deepEqual(
    lireOptionsServeur(['--port', '0', '--no-open']),
    { port: 0, sansOuvrir: true, aide: false, delaiMajS: null, demo: false },
  );
  assert.deepEqual(
    lireOptionsServeur(['--sans-ouvrir']),
    { port: 8421, sansOuvrir: true, aide: false, delaiMajS: null, demo: false },
  );
  assert.deepEqual(
    lireOptionsServeur(['--demo']),
    { port: 8421, sansOuvrir: false, aide: false, delaiMajS: null, demo: true },
  );
  assert.throws(() => lireOptionsServeur(['--demo', '--demo']), /--demo ne peut être donné qu’une fois/);
  assert.throws(() => lireOptionsServeur(['--no-open', '--sans-ouvrir']), /deux noms/);
  assert.throws(() => lireOptionsServeur(['--port', '70000']), /0 et 65535/);
  assert.throws(() => lireOptionsServeur(['--port', 'abc']), /0 et 65535/);
  assert.throws(() => lireOptionsServeur(['--inconnu']), /option inconnue/);

  assert.equal(
    injecterApiLocale('<!doctype html><html><head><title>t</title>\n</head><body></body></html>'),
    '<!doctype html><html><head><title>t</title>\n'
      + '  <meta name="conso-local-api" content="1">\n</head><body></body></html>',
  );
  assert.equal(
    injecterApiLocale('<html><HEAD></head ></html>'),
    '<html><HEAD>  <meta name="conso-local-api" content="1">\n</head ></html>',
  );
  assert.equal(
    injecterApiLocale('<head></head>', '1.2.3-beta.1'),
    '<head>  <meta name="conso-version" content="1.2.3-beta.1">\n  <meta name="conso-local-api" content="1">\n</head>',
  );
  for (const fausse of ['', '"><script>', '1.2', 'undefined']) {
    assert.doesNotMatch(injecterApiLocale('<head></head>', fausse), /conso-version|<script>/, fausse);
  }
  const pkgPath = new URL('../../../plugin/dashboard/package.json', import.meta.url);
  assert.equal(lireVersion(), JSON.parse(readFileSync(pkgPath, 'utf8')).version);
  assert.equal(lireVersion(new URL('absent.json', import.meta.url)), '');
  assert.throws(
    () => injecterApiLocale('<html><body>sans head</body></html>'),
    { message: 'Balise </head> introuvable dans page/index.html' },
  );
});

test('routes valides, port 0, CSP stricte, COOP/CORP, liste blanche des 8 assets et 404 exclus', async () => {
  const donnees = creerDossierExport();
  const srv = creerServeur({
    dossierPage: PAGE_PATH, dossierDonnees: donnees, executerMaj: async () => ({ ok: true }), port: 0,
  });
  try {
    const { port, url } = await srv.demarrer();
    assert.ok(port > 0);
    assert.equal(url, `http://127.0.0.1:${port}/`);

    for (const chemin of ['/', '/index.html']) {
      const accueil = await requete({ port, path: chemin });
      assert.equal(accueil.statut, 200, chemin);
      assert.match(accueil.headers['content-type'], /text\/html/);
      assert.equal(accueil.headers['cache-control'], 'no-store');
      assert.equal(accueil.headers['x-content-type-options'], 'nosniff');
      assert.equal(accueil.headers['x-frame-options'], 'DENY');
      assert.equal(accueil.headers['referrer-policy'], 'no-referrer');
      assert.equal(accueil.headers['cross-origin-opener-policy'], 'same-origin');
      assert.equal(accueil.headers['cross-origin-resource-policy'], 'same-origin');
      assert.equal(accueil.headers['access-control-allow-origin'], undefined);
      assert.equal(accueil.headers['content-security-policy'], CSP_ATTENDUE);
      assert.ok(accueil.texte.includes('  <meta name="conso-local-api" content="1">\n</head>'));
      assert.ok(accueil.texte.includes(`<meta name="conso-version" content="${lireVersion()}">`));
      assert.ok(accueil.texte.trimEnd().endsWith('</html>'), 'page tronquée');
    }

    const assets = [
      ['/theme.css', /text\/css/],
      ['/theme-init.js', /text\/javascript/],
      ['/app.js', /text\/javascript/],
      ['/donnees.js', /text\/javascript/],
      ['/graphiques.js', /text\/javascript/],
      ['/libelles.js', /text\/javascript/],
      ['/dico.js', /text\/javascript/],
      ['/vendor/d3.v7.min.js', /text\/javascript/],
    ];
    for (const [p, mime] of assets) {
      const r = await requete({ port, path: p });
      assert.equal(r.statut, 200, p);
      assert.match(r.headers['content-type'], mime, p);
      assert.equal(r.headers['cache-control'], 'no-store', p);
      assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin', p);
    }

    for (const p of ['/package.json', '/page/package.json', '/shim-dash.js', '/local-api.js', '/vendor/d3.LICENSE']) {
      const r = await requete({ port, path: p });
      assert.equal(r.statut, 404, `doit être 404 : ${p}`);
    }

    const exp = await requete({ port, path: '/export/semaines.json' });
    assert.equal(exp.statut, 200);
    assert.equal(exp.headers['cross-origin-resource-policy'], 'same-origin');
    assert.ok(exp.headers['x-conso-gen']);
    assert.deepEqual(JSON.parse(exp.texte), [{ debut: '2026-10-18', cout: 42 }]);

    const expSameOrigin = await requete({
      port, path: '/export/semaines.json', headers: { 'Sec-Fetch-Site': 'same-origin' },
    });
    assert.equal(expSameOrigin.statut, 200);

    const fav = await requete({ port, path: '/favicon.ico' });
    assert.equal(fav.statut, 204);
  } finally {
    await srv.arreter();
    rmSync(donnees, { recursive: true, force: true });
  }
});

test('GET / : 500 explicite sans </head> et générique sans fuite de chemin OS si readFile échoue', async () => {
  const donnees = creerDossierExport();
  const pageTmp = mkdtempSync(join(tmpdir(), 'conso-page-'));
  const srv = creerServeur({
    dossierPage: pageTmp, dossierDonnees: donnees, executerMaj: async () => ({ ok: true }), port: 0,
  });
  try {
    const { port } = await srv.demarrer();

    // 1) Fichier absent (ENOENT) : 500 générique sans chemin OS.
    const rAbsent = await requete({ port, path: '/' });
    assert.equal(rAbsent.statut, 500);
    assert.equal(rAbsent.texte, 'Page introuvable');
    assert.ok(!rAbsent.texte.includes(pageTmp));

    // 2) Répertoire nommé index.html (EISDIR) : 500 générique sans chemin OS.
    mkdirSync(join(pageTmp, 'index.html'));
    const rDir = await requete({ port, path: '/' });
    assert.equal(rDir.statut, 500);
    assert.equal(rDir.texte, 'Page introuvable');
    assert.ok(!rDir.texte.includes(pageTmp));
    rmSync(join(pageTmp, 'index.html'), { recursive: true, force: true });

    // 3) index.html sans </head> : 500 explicite de injecterApiLocale.
    writeFileSync(join(pageTmp, 'index.html'), '<!doctype html><html><body>invalide</body></html>');
    const rSansHead = await requete({ port, path: '/' });
    assert.equal(rSansHead.statut, 500);
    assert.equal(rSansHead.texte, 'Balise </head> introuvable dans page/index.html');
  } finally {
    await srv.arreter();
    rmSync(pageTmp, { recursive: true, force: true });
    rmSync(donnees, { recursive: true, force: true });
  }
});

test('sécurité : Host/Origin/Sec-Fetch-Site/Content-Type/méthode/taille/traversée', async () => {
  const donnees = creerDossierExport();
  let appelsMaj = 0;
  const srv = creerServeur({
    dossierPage: PAGE_PATH, dossierDonnees: donnees,
    executerMaj: async () => { appelsMaj++; return { ok: true }; }, port: 0,
  });
  try {
    const { port } = await srv.demarrer();
    const okHeaders = {
      Host: `127.0.0.1:${port}`,
      Origin: `http://127.0.0.1:${port}`,
      'Content-Type': 'application/json',
    };

    // DNS rebinding : Host forgé ou mauvais port refusés sur GET et sur POST.
    const mauvaisHotes = [
      `evil.test:${port}`, `localhost.evil.com:${port}`, `localhost:${port + 1}`,
      `127.0.0.1:${port + 1}`, 'localhost',
    ];
    for (const mauvaisHote of mauvaisHotes) {
      const hostGet = await requete({ port, path: '/export/semaines.json', headers: { Host: mauvaisHote } });
      assert.equal(hostGet.statut, 403, mauvaisHote);
    }

    // GET /export/* : rejet cross-site via Sec-Fetch-Site.
    const expCross = await requete({
      port, path: '/export/semaines.json', headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(expCross.statut, 403);
    assert.equal(expCross.headers.connection, 'close');

    // POST /api/update : refus Origin, Sec-Fetch-Site, Content-Type, méthode, corps trop grand, JSON invalide.
    const sansOrigin = await requete({
      port, method: 'POST', path: '/api/update',
      headers: { Host: `127.0.0.1:${port}`, 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(sansOrigin.statut, 403);

    const originNull = await requete({
      port, method: 'POST', path: '/api/update', headers: { ...okHeaders, Origin: 'null' }, body: '{}',
    });
    assert.equal(originNull.statut, 403);

    for (const mauvaiseOrigine of [
      `http://127.0.0.1:${port + 1}`,
      `http://localhost:${port + 1}`,
      'http://localhost',
      `http://localhost.evil.com:${port}`,
      `http://evil.com:${port}`,
      `https://localhost:${port}`,
    ]) {
      const originRefuse = await requete({
        port, method: 'POST', path: '/api/update',
        headers: { ...okHeaders, Origin: mauvaiseOrigine }, body: '{}',
      });
      assert.equal(originRefuse.statut, 403, mauvaiseOrigine);
    }

    const crossSite = await requete({
      port, method: 'POST', path: '/api/update',
      headers: { ...okHeaders, 'Sec-Fetch-Site': 'cross-site' }, body: '{}',
    });
    assert.equal(crossSite.statut, 403);

    const mauvaisCt = await requete({
      port, method: 'POST', path: '/api/update',
      headers: { ...okHeaders, 'Content-Type': 'text/plain' }, body: '{}',
    });
    assert.equal(mauvaisCt.statut, 415);
    assert.equal(mauvaisCt.headers.connection, 'close');

    const postExport = await requete({
      port, method: 'POST', path: '/export/semaines.json', headers: okHeaders, body: '{}',
    });
    assert.equal(postExport.statut, 405);
    assert.equal(postExport.headers.connection, 'close');

    const getApi = await requete({ port, method: 'GET', path: '/api/update', headers: okHeaders });
    assert.equal(getApi.statut, 405);
    assert.equal(getApi.headers.allow, 'POST');

    const tropGros = await requete({
      port, method: 'POST', path: '/api/update', headers: okHeaders, body: 'x'.repeat(2048),
    });
    assert.equal(tropGros.statut, 413);

    const jsonInvalide = await requete({
      port, method: 'POST', path: '/api/update', headers: okHeaders, body: '[1,2]',
    });
    assert.equal(jsonInvalide.statut, 400);

    // Traversée de répertoire : jamais de fuite de donnees.json ni package.json.
    for (const p of ['/export/../donnees.json', '/export/%2e%2e/donnees.json', '/package.json', '/config.local.json']) {
      const r = await requete({ port, path: p });
      assert.equal(r.statut, 404, p);
      assert.ok(!r.texte.includes('ne-jamais-servir'), p);
    }

    assert.equal(appelsMaj, 0);
  } finally {
    await srv.arreter();
    rmSync(donnees, { recursive: true, force: true });
  }
});

test('concurrence : 2e POST → 409, GET /export attend la fin de maj et reçoit la nouvelle génération', async () => {
  const donnees = creerDossierExport({ semaines: [{ debut: '2026-10-18', cout: 10 }] });
  let debloquer;
  const majDemarree = new Promise(r => { debloquer = r; });
  let finirMaj;
  const attendreSuite = new Promise(r => { finirMaj = r; });

  const srv = creerServeur({
    dossierPage: PAGE_PATH, dossierDonnees: donnees, port: 0,
    executerMaj: async () => {
      debloquer();
      await attendreSuite;
      writeFileSync(join(donnees, 'export', 'semaines.json'), JSON.stringify([{ debut: '2026-10-18', cout: 99 }]));
      return { ok: true, controles: '0 anomalie(s), 1 à vérifier', controlesDetails: ['À VÉRIFIER : sonar muet ?'] };
    },
  });
  try {
    const { port } = await srv.demarrer();
    const headers = {
      Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`,
      'Content-Type': 'application/json; charset=utf-8', 'Sec-Fetch-Site': 'same-origin',
    };

    const avant = await requete({ port, path: '/export/semaines.json' });
    const genAvant = avant.headers['x-conso-gen'];

    const pMaj1 = requete({ port, method: 'POST', path: '/api/update', headers, body: '{}' });
    await majDemarree;

    const maj2 = await requete({ port, method: 'POST', path: '/api/update', headers, body: '{}' });
    assert.equal(maj2.statut, 409);
    assert.equal(JSON.parse(maj2.texte).erreur, 'occupe');

    let getFini = false;
    const pGet = requete({ port, path: '/export/semaines.json' }).then(r => { getFini = true; return r; });
    await new Promise(r => setTimeout(r, 40));
    assert.equal(getFini, false, 'GET /export ne doit pas lire pendant majEnCours');

    finirMaj();
    const [maj1, apres] = await Promise.all([pMaj1, pGet]);
    assert.equal(maj1.statut, 200);
    const corpsMaj1 = JSON.parse(maj1.texte);
    assert.equal(corpsMaj1.controles, '0 anomalie(s), 1 à vérifier');
    assert.deepEqual(corpsMaj1.controlesDetails, ['À VÉRIFIER : sonar muet ?']);
    assert.equal(apres.statut, 200);
    assert.deepEqual(JSON.parse(apres.texte), [{ debut: '2026-10-18', cout: 99 }]);
    assert.notEqual(apres.headers['x-conso-gen'], genAvant);
  } finally {
    await srv.arreter();
    rmSync(donnees, { recursive: true, force: true });
  }
});

test('échec d’executerMaj : renvoie 500 et relâche le verrou pour le POST suivant', async () => {
  const donnees = creerDossierExport();
  let appel = 0;
  const srv = creerServeur({
    dossierPage: PAGE_PATH, dossierDonnees: donnees, port: 0,
    executerMaj: async () => (++appel === 1
      ? { ok: false, etape: 'aggregate', message: 'archive illisible' }
      : { ok: true, controles: 'OK' }),
  });
  try {
    const { port } = await srv.demarrer();
    const headers = {
      Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json',
    };
    const r1 = await requete({ port, method: 'POST', path: '/api/update', headers, body: '{}' });
    assert.equal(r1.statut, 500);
    assert.equal(JSON.parse(r1.texte).message, 'archive illisible');

    const r2 = await requete({ port, method: 'POST', path: '/api/update', headers, body: '{}' });
    assert.equal(r2.statut, 200);
    assert.equal(JSON.parse(r2.texte).ok, true);
  } finally {
    await srv.arreter();
    rmSync(donnees, { recursive: true, force: true });
  }
});

test('arreter() : envoie le signal d’abandon à la mise à jour en cours', async () => {
  const donnees = creerDossierExport();
  let signale = false;
  let demarree;
  const majPrete = new Promise(r => { demarree = r; });
  const srv = creerServeur({
    dossierPage: PAGE_PATH, dossierDonnees: donnees, port: 0,
    executerMaj: ({ signal }) => new Promise(resolve => {
      demarree();
      signal.addEventListener('abort', () => {
        signale = true;
        resolve({ ok: false, etape: 'aggregate', message: 'annulé' });
      }, { once: true });
    }),
  });
  try {
    const { port } = await srv.demarrer();
    const headers = {
      Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json',
    };
    const pReq = requete({ port, method: 'POST', path: '/api/update', headers, body: '{}' }).catch(() => null);
    await majPrete;
    await srv.arreter();
    await pReq;
    assert.equal(signale, true);
  } finally {
    rmSync(donnees, { recursive: true, force: true });
  }
});

test('page/donnees.js : chargerLot statique (0 retry), X-Conso-Gen mixte (1 retry), repli TABLES_DEFAUT', async () => {
  // 1) Mode statique sans X-Conso-Gen : aucun retry, URLs relatives, déduplication et rejet __proto__ / traversée.
  const urlsStatiques = [];
  const lotStatique = await chargerLot(async (url, opts) => {
    urlsStatiques.push([url, opts.cache]);
    const headers = new Map();
    if (url === 'export/_tables.json') {
      return { ok: true, headers, json: async () => ['semaines', 'semaines', '../evil', '__proto__'] };
    }
    return { ok: true, headers, json: async () => [{ debut: '2026-10-18', cout: 12 }] };
  });
  assert.deepEqual(urlsStatiques, [['export/_tables.json', 'no-store'], ['export/semaines.json', 'no-store']]);
  assert.equal(Object.getPrototypeOf(lotStatique), null);
  assert.deepEqual({ ...lotStatique }, { semaines: { status: 'ok', data: [{ debut: '2026-10-18', cout: 12 }] } });

  // 2) X-Conso-Gen mixte entre _tables.json et une table : relance exactement une fois.
  let appels = 0;
  const lotRetry = await chargerLot(async url => {
    appels++;
    if (url === 'export/_tables.json') {
      const gen = appels === 1 ? '1-100' : '2-200';
      return { ok: true, headers: new Map([['X-Conso-Gen', gen]]), json: async () => ['semaines'] };
    }
    const cout = appels === 2 ? 10 : 77;
    return { ok: true, headers: new Map([['X-Conso-Gen', '2-200']]), json: async () => [{ cout }] };
  });
  assert.equal(appels, 4);
  assert.deepEqual(lotRetry.semaines, { status: 'ok', data: [{ cout: 77 }] });

  // 3) Génération toujours incohérente au 2e essai : ne boucle pas (1 retry max).
  let appelsBoucle = 0;
  await chargerLot(async url => {
    appelsBoucle++;
    const gen = url === 'export/_tables.json' ? `a-${appelsBoucle}` : `b-${appelsBoucle}`;
    const corps = url.includes('_tables') ? ['semaines'] : [];
    return { ok: true, headers: new Map([['X-Conso-Gen', gen]]), json: async () => corps };
  });
  assert.equal(appelsBoucle, 4);

  // 4) Repli sur TABLES_DEFAUT si export/_tables.json échoue.
  const tablesLues = [];
  const lotRepli = await chargerLot(async url => {
    if (url === 'export/_tables.json') return { ok: false, headers: new Map(), json: async () => [] };
    tablesLues.push(url);
    return { ok: true, headers: new Map(), json: async () => [] };
  });
  assert.equal(tablesLues.length, TABLES_DEFAUT.length);
  assert.equal(lotRepli.resets.status, 'ok');
});

test('page/donnees.js : dansPeriode et lancerMaj', async () => {
  const jours = [
    { jour: '2026-10-01', jourFin: '2026-10-02' },
    { jour: '2026-10-20', jourFin: '2026-10-22' },
    { jour: '2026-10-26', jourFin: '2026-10-26' },
  ];
  assert.equal(dansPeriode(jours, 'tout').length, 3);
  assert.deepEqual(dansPeriode(jours, '7').map(r => r.jour), ['2026-10-20', '2026-10-26']);
  assert.deepEqual(dansPeriode(jours, '30').map(r => r.jour), ['2026-10-01', '2026-10-20', '2026-10-26']);
  assert.deepEqual(dansPeriode(jours, '7', 'jourFin').map(r => r.jour), ['2026-10-20', '2026-10-26']);

  // lancerMaj : POST api/update + lecture codeHttp / corps, tolère une réponse non-JSON.
  let vu;
  const okMaj = await lancerMaj(async (url, opts) => {
    vu = { url, opts };
    return { ok: true, status: 200, json: async () => ({ ok: true, controles: 'OK' }) };
  });
  assert.equal(vu.url, 'api/update');
  assert.equal(vu.opts.method, 'POST');
  assert.equal(vu.opts.headers['Content-Type'], 'application/json');
  assert.equal(vu.opts.body, '{}');
  assert.equal(vu.opts.cache, 'no-store');
  assert.deepEqual(okMaj, { ok: true, codeHttp: 200, corps: { ok: true, controles: 'OK' } });

  const errMaj = await lancerMaj(async () => ({
    ok: false, status: 500, json: async () => { throw new Error('non json'); },
  }));
  assert.deepEqual(errMaj, { ok: false, codeHttp: 500, corps: {} });
});

test('page/donnees.js (#68) : jeu sur 3 ans, ancre Paris unique et filtres 7 / 30 / 90 / 365 / AAAA / tout', () => {
  assert.equal(TABLES_DEFAUT.length, 19);
  assert.ok(TABLES_DEFAUT.includes('mois'));
  assert.equal(PERIODE_DEFAUT, '90');
  assert.deepEqual([...PERIODES_FIXES], ['7', '30', '90', '365', 'tout']);
  for (const p of ['7', '30', '90', '365', 'tout', '2025', '2027']) assert.equal(periodeValide(p), true, p);
  for (const p of ['', '14', '999', '20265', 'abc', null]) assert.equal(periodeValide(p), false, String(p));

  // Un usage uniquement en janv. 2026 dont la 1re semaine débute le dim. 28/12/2025 ne doit pas afficher 2025
  assert.deepEqual(anneesDonnees({
    jours: [{ jour: '2026-01-02' }, { jour: '2026-01-05' }],
    mois: [{ mois: '2026-01' }],
    semaines: [{ debut: '2025-12-28' }, { debut: '2026-01-04' }],
  }), ['2026']);

  // Jeu multi-années (2025, 2026, 2027) ancré au 2027-02-10 (heure de Paris)
  const brutes = {
    jours: [
      { jour: '2025-11-20', cout: 5 },
      { jour: '2026-02-15', cout: 8 },
      { jour: '2026-11-20', cout: 12 },
      { jour: '2027-01-20', cout: 9 },
      { jour: '2027-02-05', cout: 4 },
      { jour: '2027-02-10', cout: 6 },
    ],
    // Table clairsemée (dernier événement ancien) : ne doit jamais élargir silencieusement la période 7 j / 30 j
    reconstructions: [
      { jour: '2025-11-20', cause: 'pause', cout: 1 },
      { jour: '2026-11-20', cause: 'pause', cout: 2 },
    ],
    sessions: [
      { session: 's-2025', jour: '2025-11-20', jourFin: '2025-11-20', cout: 5 },
      // Session à cheval sur le Nouvel An : rattachée à 2026 par jourFin
      { session: 's-cheval', jour: '2025-12-31', jourFin: '2026-01-01', cout: 7 },
      { session: 's-90j', jour: '2026-11-18', jourFin: '2026-11-20', cout: 12 },
      { session: 's-7j', jour: '2027-02-01', jourFin: '2027-02-05', cout: 4 },
    ],
    semaines: [
      { debut: '2025-11-16', cout: 5 },
      { debut: '2025-12-28', cout: 7 }, // 28/12/2025 → 03/01/2026 : chevauche 2025 ET 2026
      { debut: '2026-02-08', cout: 8 }, // 08/02/2026 → 14/02/2026 : chevauche la borne 365 j (2026-02-11)
      { debut: '2026-11-08', cout: 3 }, // fin 2026-11-14 > 2026-11-13 (borne 90 j) → incluse en 90 j
      { debut: '2026-11-01', cout: 1 }, // fin 2026-11-07 < 2026-11-13 → exclue en 90 j
      { debut: '2027-01-31', cout: 4 }, // fin 2027-02-06 ≥ 2027-02-04 (borne 7 j) → incluse en 7 j
    ],
    mois: [
      { mois: '2025-11' }, { mois: '2025-12' }, { mois: '2026-01' }, { mois: '2026-02' },
      { mois: '2026-11' }, { mois: '2027-01' }, { mois: '2027-02' },
    ],
    pentes: [
      // 2025-12-31T23:30 UTC = 2026-01-01 00:30 à Paris → année 2026, pas 2025
      { debut: '2025-12-31T20:00', fin: '2025-12-31T23:30', plafond: 180 },
      { debut: '2027-02-04T08:00', fin: '2027-02-04T12:00', plafond: 175 },
    ],
    plafonds5h: [
      { moment: '2025-11-20T15:00', plafond: 40 },
      { moment: '2027-01-20T10:00', plafond: 42 },
    ],
    contexte: [
      { jour: '2025-11-20', tranche: '250k+', appels: 4 },
      { jour: '2026-11-20', tranche: '0-50k', appels: 6 },
      { jour: '2027-02-05', tranche: '150-250k', appels: 2 },
      { jour: '2027-02-10', tranche: '0-50k', appels: 2 },
    ],
  };

  assert.equal(jourParisMoment('2025-12-31T23:30'), '2026-01-01');
  const dernier = dernierJourDonnees(brutes);
  assert.equal(dernier, '2027-02-10');
  assert.deepEqual(anneesDonnees(brutes), ['2025', '2026', '2027']);

  assert.deepEqual(bornesPeriode('7', dernier), ['2027-02-04', '2027-02-10']);
  assert.deepEqual(bornesPeriode('30', dernier), ['2027-01-12', '2027-02-10']);
  assert.deepEqual(bornesPeriode('90', dernier), ['2026-11-13', '2027-02-10']);
  assert.deepEqual(bornesPeriode('365', dernier), ['2026-02-11', '2027-02-10']);
  assert.deepEqual(bornesPeriode('2026', dernier), ['2026-01-01', '2026-12-31']);
  assert.equal(bornesPeriode('tout', dernier), null);

  // Jours et table clairsemée (reconstructions vide sur 7 j et 30 j, présente sur 90 j)
  assert.deepEqual(dansPeriode(brutes.jours, '7', 'jour', dernier).map(r => r.jour), ['2027-02-05', '2027-02-10']);
  assert.deepEqual(
    dansPeriode(brutes.jours, '30', 'jour', dernier).map(r => r.jour),
    ['2027-01-20', '2027-02-05', '2027-02-10'],
  );
  assert.deepEqual(
    dansPeriode(brutes.jours, '90', 'jour', dernier).map(r => r.jour),
    ['2026-11-20', '2027-01-20', '2027-02-05', '2027-02-10'],
  );
  assert.equal(dansPeriode(brutes.jours, '365', 'jour', dernier).length, 5);
  assert.deepEqual(dansPeriode(brutes.jours, '2026', 'jour', dernier).map(r => r.jour), ['2026-02-15', '2026-11-20']);
  assert.equal(dansPeriode(brutes.jours, 'tout', 'jour', dernier).length, 6);
  assert.deepEqual(dansPeriode(brutes.reconstructions, '30', 'jour', dernier), []);
  assert.equal(dansPeriode(brutes.reconstructions, '90', 'jour', dernier).length, 1);

  // Sessions filtrées par jourFin
  assert.deepEqual(dansPeriode(brutes.sessions, '7', 'jourFin', dernier).map(s => s.session), ['s-7j']);
  assert.deepEqual(dansPeriode(brutes.sessions, '2025', 'jourFin', dernier).map(s => s.session), ['s-2025']);
  assert.deepEqual(dansPeriode(brutes.sessions, '2026', 'jourFin', dernier).map(s => s.session), ['s-cheval', 's-90j']);

  // Semaines : chevauchement de la plage de 7 jours
  assert.deepEqual(semainesDansPeriode(brutes.semaines, '7', 'debut', dernier).map(s => s.debut), ['2027-01-31']);
  assert.deepEqual(
    semainesDansPeriode(brutes.semaines, '90', 'debut', dernier).map(s => s.debut),
    ['2026-11-08', '2027-01-31'],
  );
  assert.deepEqual(
    semainesDansPeriode(brutes.semaines, '365', 'debut', dernier).map(s => s.debut),
    ['2026-02-08', '2026-11-08', '2026-11-01', '2027-01-31'],
  );
  assert.deepEqual(
    semainesDansPeriode(brutes.semaines, '2025', 'debut', dernier).map(s => s.debut),
    ['2025-11-16', '2025-12-28'],
  );
  assert.deepEqual(
    semainesDansPeriode(brutes.semaines, '2026', 'debut', dernier).map(s => s.debut),
    ['2025-12-28', '2026-02-08', '2026-11-08', '2026-11-01'],
  );

  // Mois : chevauchement AAAA-MM
  assert.deepEqual(moisDansPeriode(brutes.mois, '7', dernier).map(m => m.mois), ['2027-02']);
  assert.deepEqual(moisDansPeriode(brutes.mois, '30', dernier).map(m => m.mois), ['2027-01', '2027-02']);
  assert.deepEqual(moisDansPeriode(brutes.mois, '90', dernier).map(m => m.mois), ['2026-11', '2027-01', '2027-02']);
  assert.deepEqual(
    moisDansPeriode(brutes.mois, '2026', dernier).map(m => m.mois),
    ['2026-01', '2026-02', '2026-11'],
  );

  // Événements (pentes et plafonds 5 h) en jour calendaire de Paris
  assert.equal(momentsDansPeriode(brutes.pentes, '2025', 'fin', dernier).length, 0);
  assert.equal(momentsDansPeriode(brutes.pentes, '2026', 'fin', dernier).length, 1);
  assert.equal(momentsDansPeriode(brutes.pentes, '7', 'fin', dernier).length, 1);
  assert.equal(momentsDansPeriode(brutes.plafonds5h, '30', 'moment', dernier).length, 1);
  assert.equal(momentsDansPeriode(brutes.plafonds5h, '7', 'moment', dernier).length, 0);
});

test('page/donnees.js (#98) : fuseau configuré dans reglages sur 2026-01-01T03:30Z (NY vs Paris)', () => {
  assert.equal(jourParisMoment('2026-01-01T03:30'), '2026-01-01');
  assert.equal(jourParisMoment('2026-01-01T03:30', 'America/New_York'), '2025-12-31');
  assert.equal(fuseauDonnees({ reglages: [{ timeZone: 'america/new_york' }] }), 'America/New_York');
  assert.equal(fuseauDonnees({ reglages: [{ timeZone: 'Mars/Olympus' }] }), 'Europe/Paris');

  const pentes = [{ debut: '2026-01-01T01:00', fin: '2026-01-01T03:30', plafond: 180 }];
  const brutesNy = { reglages: [{ timeZone: 'America/New_York' }], pentes };
  const brutesParis = { reglages: [{ timeZone: 'Europe/Paris' }], pentes };

  assert.equal(dernierJourDonnees(brutesNy), '2025-12-31');
  assert.deepEqual(anneesDonnees(brutesNy), ['2025']);
  assert.equal(dernierJourDonnees(brutesParis), '2026-01-01');
  assert.deepEqual(anneesDonnees(brutesParis), ['2026']);

  assert.equal(momentsDansPeriode(pentes, '2025', 'fin', '2025-12-31', 'America/New_York').length, 1);
  assert.equal(momentsDansPeriode(pentes, '2026', 'fin', '2025-12-31', 'America/New_York').length, 0);
  assert.equal(momentsDansPeriode(pentes, '2025', 'fin', '2026-01-01', 'Europe/Paris').length, 0);
  assert.equal(momentsDansPeriode(pentes, '2026', 'fin', '2026-01-01', 'Europe/Paris').length, 1);
});

test('page/donnees.js (#104) : plage personnalisée AAAA-MM-JJ..AAAA-MM-JJ, validation et filtres', () => {
  // 1) Validation calendaire stricte (rejet 2026-02-30, 2025-02-29, etc.) et extraction de plage
  for (const ok of ['2026-11-15', '2024-02-29', '2026-01-01', '2026-12-31']) {
    assert.equal(jourIsoValide(ok), true, ok);
  }
  for (const ko of ['2026-02-30', '2025-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-1-5', '', null, 123]) {
    assert.equal(jourIsoValide(ko), false, String(ko));
  }

  assert.deepEqual(extrairePlageDates('2026-11-10..2026-11-18'), ['2026-11-10', '2026-11-18']);
  assert.deepEqual(extrairePlageDates('2026-11-15..2026-11-15'), ['2026-11-15', '2026-11-15']);
  for (const ko of [
    '2026-11-18..2026-11-10',
    '2026-02-30..2026-03-01',
    '2026-02-01..2026-02-30',
    '2026-11-10..2026-11-12..2026-11-15',
    '2026-11-10',
    '',
    null,
  ]) {
    assert.equal(extrairePlageDates(ko), null, String(ko));
    assert.equal(periodeValide(ko), false, String(ko));
  }
  assert.equal(periodeValide('2026-11-10..2026-11-18'), true);
  assert.equal(periodeValide('2026-11-15..2026-11-15'), true);

  // bornesPeriode renvoie la plage directement sans dépendre de dernierJour
  assert.deepEqual(bornesPeriode('2026-11-10..2026-11-18'), ['2026-11-10', '2026-11-18']);
  assert.deepEqual(bornesPeriode('2026-11-15..2026-11-15', ''), ['2026-11-15', '2026-11-15']);

  // 2) premierJourDonnees : jours, fuseau, puis repli mois / semaines / plafondsHebdo / vide
  assert.equal(premierJourDonnees({
    jours: [{ jour: '2026-11-18' }, { jour: '2026-11-10' }],
    sessions: [{ jour: '2026-11-05', jourFin: '2026-11-06' }],
  }), '2026-11-05');
  assert.equal(premierJourDonnees({
    reglages: [{ timeZone: 'America/New_York' }],
    pentes: [{ debut: '2026-01-01T01:00', fin: '2026-01-01T03:30' }],
  }), '2025-12-31');
  assert.equal(premierJourDonnees({ mois: [{ mois: '2026-03' }, { mois: '2025-11' }] }), '2025-11-01');
  assert.equal(premierJourDonnees({ semaines: [{ debut: '2026-04-12' }, { debut: '2026-02-01' }] }), '2026-02-01');
  assert.equal(premierJourDonnees({ plafondsHebdo: [{ semaine: '2026-05-03' }] }), '2026-05-03');
  assert.equal(premierJourDonnees({}), '');

  // 3) Filtres sur une semaine personnalisée et sur un jour unique
  const tables = {
    jours: {
      status: 'ok',
      data: [
        { jour: '2026-10-30', cout: 50, jetons: 500, appels: 10 },
        { jour: '2026-11-10', cout: 20, jetons: 200, appels: 4 },
        { jour: '2026-11-15', cout: 30, jetons: 300, appels: 6 },
        { jour: '2026-11-22', cout: 40, jetons: 400, appels: 8 },
      ],
    },
    semaines: [
      { debut: '2026-10-25' }, // 25/10..31/10 → hors plage
      { debut: '2026-11-08' }, // 08/11..14/11 → chevauche 10..18, hors 15..15
      { debut: '2026-11-15' }, // 15/11..21/11 → chevauche 10..18 et 15..15
      { debut: '2026-11-22' }, // 22/11..28/11 → hors plage
    ],
    mois: [{ mois: '2026-10' }, { mois: '2026-11' }, { mois: '2026-12' }],
    pentes: [
      { fin: '2026-11-09T20:00', plafond: 180 },
      { fin: '2026-11-15T12:00', plafond: 175 },
      { fin: '2026-11-19T12:00', plafond: 170 },
    ],
  };

  const plageSemaine = '2026-11-10..2026-11-18';
  const plageJour = '2026-11-15..2026-11-15';

  assert.deepEqual(dansPeriode(tables.jours.data, plageSemaine).map(r => r.jour), ['2026-11-10', '2026-11-15']);
  assert.deepEqual(dansPeriode(tables.jours.data, plageJour).map(r => r.jour), ['2026-11-15']);
  assert.deepEqual(
    semainesDansPeriode(tables.semaines, plageSemaine).map(s => s.debut),
    ['2026-11-08', '2026-11-15'],
  );
  assert.deepEqual(semainesDansPeriode(tables.semaines, plageJour).map(s => s.debut), ['2026-11-15']);
  assert.deepEqual(moisDansPeriode(tables.mois, plageSemaine).map(m => m.mois), ['2026-11']);
  assert.deepEqual(moisDansPeriode(tables.mois, '2026-10-30..2026-11-15').map(m => m.mois), ['2026-10', '2026-11']);
  assert.deepEqual(momentsDansPeriode(tables.pentes, plageSemaine, 'fin').map(p => p.plafond), [175]);
  assert.deepEqual(momentsDansPeriode(tables.pentes, plageJour, 'fin').map(p => p.plafond), [175]);
});

test('POST /api/update + verrou CLI actif : attend, puis renvoie 409 occupe sans deadlock', async () => {
  const base = mkdtempSync(join(tmpdir(), 'conso-srv-lock-'));
  const ancienEnv = {
    HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CONSO_TOKENS_DIR: process.env.CONSO_TOKENS_DIR,
  };
  const maison = join(base, 'home');
  const dataDir = join(base, 'conso');
  const donneesDir = join(dataDir, 'data');
  mkdirSync(join(maison, '.claude', 'projects', 'C--projet'), { recursive: true });
  mkdirSync(join(donneesDir, 'export'), { recursive: true });
  writeFileSync(join(donneesDir, 'export', '_tables.json'), '["semaines"]');
  writeFileSync(join(donneesDir, 'export', 'semaines.json'), '[]');
  writeFileSync(join(maison, '.claude', 'projects', 'C--projet', 's1.jsonl'), JSON.stringify({
    type: 'assistant',
    timestamp: '2026-11-15T10:00:00.000Z',
    message: { id: 'msg_1', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 } },
  }) + '\n');

  const bloqueur = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const codeDir = fileURLToPath(new URL('../../../plugin/dashboard', import.meta.url));
  const srv = creerServeur({
    dossierPage: PAGE_PATH,
    dossierDonnees: donneesDir,
    port: 0,
    executerMaj: opts => executerMajParDefaut(codeDir, opts),
  });
  try {
    process.env.HOME = maison;
    process.env.USERPROFILE = maison;
    process.env.CONSO_TOKENS_DIR = dataDir;
    writeFileSync(join(donneesDir, NOM_VERROU), JSON.stringify({
      pid: bloqueur.pid, creeLe: new Date().toISOString(), jeton: 'cli-en-cours',
    }));
    const { port } = await srv.demarrer();
    const actualiser = () => requete({
      port,
      method: 'POST',
      path: '/api/update',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: `http://127.0.0.1:${port}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    const debut = Date.now();
    const r = await actualiser();
    assert.equal(r.statut, 409);
    assert.ok(Date.now() - debut >= 4000, 'attend 4 s avant de renoncer');
    const corps = JSON.parse(r.texte);
    assert.equal(corps.ok, false);
    assert.equal(corps.erreur, 'occupe');
    assert.match(corps.message, /déjà en cours/);

    // Mise à jour en arrière-plan de sonar, finie pendant l'attente : le clic aboutit
    const reponse = actualiser();
    setTimeout(() => rmSync(join(donneesDir, NOM_VERROU)), 700);
    assert.equal((await reponse).statut, 200);

    // Délai court : l'attente en prend la moitié, sinon « délai dépassé » (500) remplacerait « déjà en cours »
    writeFileSync(join(donneesDir, NOM_VERROU), JSON.stringify({
      pid: bloqueur.pid, creeLe: new Date().toISOString(), jeton: 'cli-en-cours',
    }));
    const court = await executerMajParDefaut(codeDir, { delaiMs: 2000 });
    assert.equal(court.erreur, 'occupe', court.message);

    // CONSO_TOKENS_ATTENTE_MS=0 dans l'environnement parent ne coupe pas l'attente du serveur
    const attenteEnv = executerMajParDefaut(codeDir, {
      env: { ...process.env, CONSO_TOKENS_ATTENTE_MS: '0' },
    });
    const deverrouiller = setTimeout(() => rmSync(join(donneesDir, NOM_VERROU), { force: true }), 700);
    try {
      assert.equal((await attenteEnv).ok, true, 'le serveur impose sa propre attente malgré CONSO_TOKENS_ATTENTE_MS=0');
    } finally {
      clearTimeout(deverrouiller);
    }
  } finally {
    bloqueur.kill();
    await srv.arreter();
    for (const [k, v] of Object.entries(ancienEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(base, { recursive: true, force: true });
  }
});

test('localhost : GET /, GET /export et POST /api/update acceptés avec Host et Origin localhost:<port>', async () => {
  const donnees = creerDossierExport();
  let appelsMaj = 0;
  const srv = creerServeur({
    dossierPage: PAGE_PATH, dossierDonnees: donnees,
    executerMaj: async () => { appelsMaj++; return { ok: true, controles: 'OK' }; }, port: 0,
  });
  try {
    const { port } = await srv.demarrer();
    const page = await requete({ port, path: '/', headers: { Host: `localhost:${port}` } });
    assert.equal(page.statut, 200);

    const exp = await requete({
      port, path: '/export/semaines.json', headers: { Host: `localhost:${port}` },
    });
    assert.equal(exp.statut, 200);

    const maj = await requete({
      port,
      method: 'POST',
      path: '/api/update',
      headers: {
        Host: `localhost:${port}`,
        Origin: `http://localhost:${port}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(maj.statut, 200);
    assert.equal(JSON.parse(maj.texte).ok, true);
    assert.equal(appelsMaj, 1);
  } finally {
    await srv.arreter();
    rmSync(donnees, { recursive: true, force: true });
  }
});

test('filet de sécurité : erreur imprévue avant et après en-têtes sans crash du serveur', async () => {
  const donnees = creerDossierExport();
  const srv = creerServeur({
    dossierPage: PAGE_PATH, dossierDonnees: donnees, executerMaj: async () => ({ ok: true }), port: 0,
  });
  const consoleErreur = console.error;
  const erreursLog = [];
  console.error = (...args) => erreursLog.push(args);
  try {
    const { port } = await srv.demarrer();

    const creerRes = fin => ({
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      statut: null,
      entetes: null,
      corps: '',
      detruit: false,
      writeHead(statut, hdrs) {
        this.statut = statut;
        this.entetes = hdrs;
        this.headersSent = true;
      },
      end(texte) {
        this.corps = texte ?? '';
        this.writableEnded = true;
        fin();
      },
      destroy() {
        this.detruit = true;
        this.destroyed = true;
        fin();
      },
    });

    // 1) Rejets asynchrones dans servirExport et traiterMaj avant envoi des en-têtes → HTTP 500 propre.
    for (const [method, url, extraHeaders] of [
      ['GET', '/export/semaines.json', {}],
      ['POST', '/api/update', { origin: `http://localhost:${port}` }],
    ]) {
      let fini;
      const attente = new Promise(r => { fini = r; });
      const req = {
        method,
        url,
        headers: {
          host: `localhost:${port}`,
          ...extraHeaders,
          get 'sec-fetch-site'() { throw new Error(`panne imprévue ${url}`); },
        },
      };
      const res = creerRes(fini);
      srv.serveur.emit('request', req, res);
      await attente;
      await new Promise(r => setImmediate(r));
      assert.equal(res.statut, 500, url);
      assert.equal(res.corps, 'Erreur interne', url);
      assert.equal(res.entetes.Connection, 'close', url);
      assert.equal(res.detruit, false, url);
    }

    // 2) Exception après writeHead() (headersSent = true) → détruit la réponse sans second writeHead.
    let finiApres;
    const attenteApres = new Promise(r => { finiApres = r; });
    let appelsWriteHead = 0;
    const reqApres = { method: 'GET', url: '/', headers: { host: `127.0.0.1:${port}` } };
    const resApres = {
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      detruit: false,
      writeHead() {
        appelsWriteHead++;
        this.headersSent = true;
      },
      end() {
        throw new Error('rupture après envoi des en-têtes');
      },
      destroy() {
        this.detruit = true;
        this.destroyed = true;
        finiApres();
      },
    };
    srv.serveur.emit('request', reqApres, resApres);
    await attenteApres;
    await new Promise(r => setImmediate(r));
    assert.equal(appelsWriteHead, 1);
    assert.equal(resApres.detruit, true);
    assert.equal(erreursLog.length, 3);

    // 3) Le serveur reste opérationnel après ces erreurs.
    const apres = await requete({ port, path: '/' });
    assert.equal(apres.statut, 200);
  } finally {
    console.error = consoleErreur;
    await srv.arreter();
    rmSync(donnees, { recursive: true, force: true });
  }
});

test('#92 : --update-timeout, messages d’expiration et priorité CLI > config.local.json > défaut', async () => {
  // 1) Option CLI --update-timeout : bornes, doublon, formats invalides et distinction null vs 120
  assert.equal(lireOptionsServeur([]).delaiMajS, null);
  assert.equal(lireOptionsServeur(['--update-timeout', '5']).delaiMajS, 5);
  assert.equal(lireOptionsServeur(['--update-timeout', '120']).delaiMajS, 120);
  assert.equal(lireOptionsServeur(['--update-timeout', '3600']).delaiMajS, 3600);
  assert.throws(
    () => lireOptionsServeur(['--update-timeout', '60', '--update-timeout', '120']),
    /--update-timeout ne peut être donné qu’une fois/,
  );
  for (const args of [
    ['--update-timeout', '4'],
    ['--update-timeout', '3601'],
    ['--update-timeout', '0'],
    ['--update-timeout', '-5'],
    ['--update-timeout', '12.5'],
    ['--update-timeout', 'abc'],
    ['--update-timeout', ''],
    ['--update-timeout', '120s'],
    ['--update-timeout', '0x10'],
    ['--update-timeout', '1e2'],
    ['--update-timeout'],
  ]) {
    assert.throws(() => lireOptionsServeur(args), /--update-timeout attend un entier entre 5 et 3600/, args.join(' '));
  }

  // 2) Messages d'expiration explicites sur aggregate (en secondes) et export (en millisecondes)
  const fauxCode = mkdtempSync(join(tmpdir(), 'conso-timeout-'));
  try {
    writeFileSync(join(fauxCode, 'agreger.mjs'), 'setInterval(() => {}, 1000);\n');
    writeFileSync(join(fauxCode, 'exporter.mjs'), 'process.exit(0);\n');
    const resAgg = await executerMajParDefaut(fauxCode, { delaiMs: 1000 });
    assert.equal(resAgg.ok, false);
    assert.equal(resAgg.etape, 'aggregate');
    assert.match(resAgg.message, /aggregate/);
    assert.match(resAgg.message, /1 s/);
    assert.match(resAgg.message, /updateTimeoutSeconds/);
    assert.match(resAgg.message, /--update-timeout/);

    writeFileSync(join(fauxCode, 'agreger.mjs'), 'process.exit(0);\n');
    writeFileSync(join(fauxCode, 'exporter.mjs'), 'setInterval(() => {}, 1000);\n');
    const resExp = await executerMajParDefaut(fauxCode, { delaiMs: 600 });
    assert.equal(resExp.ok, false);
    assert.equal(resExp.etape, 'export');
    assert.match(resExp.message, /export/);
    assert.match(resExp.message, /600 ms/);
    assert.match(resExp.message, /updateTimeoutSeconds/);
    assert.match(resExp.message, /--update-timeout/);
  } finally {
    rmSync(fauxCode, { recursive: true, force: true });
  }

  // 3) Priorité CLI > config.local.json > défaut (120 s) et rejet d'une config invalide
  const execNode = (args, env) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    p.stdout.on('data', d => out.push(d));
    p.stderr.on('data', d => err.push(d));
    p.on('error', reject);
    p.on('close', code => resolve({
      code,
      stdout: Buffer.concat(out).toString('utf8'),
      stderr: Buffer.concat(err).toString('utf8'),
    }));
  });

  const base = mkdtempSync(join(tmpdir(), 'conso-prio-'));
  const configUrl = new URL('../../../plugin/dashboard/lib/config.mjs', import.meta.url).href;
  const serveurUrl = new URL('../../../plugin/dashboard/lib/serveur.mjs', import.meta.url).href;
  const servirPath = fileURLToPath(new URL('../../../plugin/dashboard/servir.mjs', import.meta.url));
  const sonde = `import { DELAI_MAJ_S } from ${JSON.stringify(configUrl)};`
    + `import { lireOptionsServeur } from ${JSON.stringify(serveurUrl)};`
    + 'const o = lireOptionsServeur(process.argv.slice(1));'
    + 'console.log(JSON.stringify({ config: DELAI_MAJ_S, effectif: o.delaiMajS ?? DELAI_MAJ_S }));';
  try {
    const dirDefaut = join(base, 'defaut');
    mkdirSync(dirDefaut, { recursive: true });
    const envBase = { ...process.env, HOME: base, USERPROFILE: base };

    const rDefaut = await execNode(['--input-type=module', '-e', sonde], { ...envBase, CONSO_TOKENS_DIR: dirDefaut });
    assert.equal(rDefaut.code, 0, rDefaut.stderr);
    assert.deepEqual(JSON.parse(rDefaut.stdout), { config: 120, effectif: 120 });

    const dirCfg = join(base, 'cfg');
    mkdirSync(dirCfg, { recursive: true });
    writeFileSync(join(dirCfg, 'config.local.json'), JSON.stringify({ updateTimeoutSeconds: 300 }));
    const envCfg = { ...envBase, CONSO_TOKENS_DIR: dirCfg };

    const rCfgSeule = await execNode(['--input-type=module', '-e', sonde], envCfg);
    assert.equal(rCfgSeule.code, 0, rCfgSeule.stderr);
    assert.deepEqual(JSON.parse(rCfgSeule.stdout), { config: 300, effectif: 300 });

    // CLI à 120 (valeur du défaut) surcharge quand même config.local.json (300)
    const rCli120 = await execNode(['--input-type=module', '-e', sonde, '--', '--update-timeout', '120'], envCfg);
    assert.equal(rCli120.code, 0, rCli120.stderr);
    assert.deepEqual(JSON.parse(rCli120.stdout), { config: 300, effectif: 120 });

    const rCli45 = await execNode(['--input-type=module', '-e', sonde, '--', '--update-timeout', '45'], envCfg);
    assert.equal(rCli45.code, 0, rCli45.stderr);
    assert.deepEqual(JSON.parse(rCli45.stdout), { config: 300, effectif: 45 });

    const dirBad = join(base, 'bad');
    mkdirSync(dirBad, { recursive: true });
    writeFileSync(join(dirBad, 'config.local.json'), JSON.stringify({ updateTimeoutSeconds: 2 }));
    const rBad = await execNode(['--input-type=module', '-e', sonde], { ...envBase, CONSO_TOKENS_DIR: dirBad });
    assert.notEqual(rBad.code, 0);
    assert.match(rBad.stderr, /config\.local\.json : updateTimeoutSeconds.*5 et 3600/);

    // servir.mjs --help documente --update-timeout et rejette une valeur invalide (code 2)
    const rHelp = await execNode([servirPath, '--help'], { ...envBase, CONSO_TOKENS_DIR: join(base, 'absent') });
    assert.equal(rHelp.code, 0, rHelp.stderr);
    assert.match(rHelp.stdout, /--update-timeout/);
    const rInval = await execNode(
      [servirPath, '--update-timeout', '2'],
      { ...envBase, CONSO_TOKENS_DIR: join(base, 'absent') },
    );
    assert.equal(rInval.code, 2);
    assert.match(rInval.stderr, /--update-timeout attend un entier entre 5 et 3600/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('#105 : serve --demo isole les données, sert la démo, gère /api/update et nettoie', async () => {
  const codePath = fileURLToPath(new URL('../../../plugin/dashboard', import.meta.url));
  const servirPath = fileURLToPath(new URL('../../../plugin/dashboard/servir.mjs', import.meta.url));
  const vraiDossier = mkdtempSync(join(tmpdir(), 'conso-vrai-temoin-'));
  const vraiData = join(vraiDossier, 'data');
  mkdirSync(vraiData, { recursive: true });
  const configCassee = '{ cassé';
  const temoinContenu = 'ne-jamais-toucher';
  writeFileSync(join(vraiDossier, 'config.local.json'), configCassee);
  writeFileSync(join(vraiData, 'temoin.txt'), temoinContenu);

  const ancienEnv = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    CONSO_TOKENS_DIR: process.env.CONSO_TOKENS_DIR,
  };
  let demo = null;
  let srv = null;
  let bloqueur = null;
  try {
    process.env.HOME = vraiDossier;
    process.env.USERPROFILE = vraiDossier;
    process.env.CONSO_TOKENS_DIR = vraiDossier;

    // 1) Bout en bout : preparerDemo + creerServeur + GET /export/* + POST /api/update + nettoyer()
    demo = await preparerDemo(codePath);
    assert.equal(existsSync(demo.racine), true);
    assert.equal(existsSync(join(demo.dossierDonnees, 'export', '_tables.json')), true);

    srv = creerServeur({
      dossierPage: PAGE_PATH,
      dossierDonnees: demo.dossierDonnees,
      port: 0,
      executerMaj: optsMaj => executerMajParDefaut(codePath, { ...optsMaj, env: demo.env }),
    });
    const { port } = await srv.demarrer();

    const tablesRes = await requete({ port, path: '/export/_tables.json' });
    assert.equal(tablesRes.statut, 200);
    const tables = JSON.parse(tablesRes.texte);
    assert.ok(Array.isArray(tables) && tables.includes('semaines'));

    const semRes = await requete({ port, path: '/export/semaines.json' });
    assert.equal(semRes.statut, 200);
    const genAvant = semRes.headers['x-conso-gen'];
    const semaines = JSON.parse(semRes.texte);
    assert.equal(semaines.length, 8);

    const majRes = await requete({
      port,
      method: 'POST',
      path: '/api/update',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: `http://127.0.0.1:${port}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(majRes.statut, 200, majRes.texte);
    const majCorps = JSON.parse(majRes.texte);
    assert.equal(majCorps.ok, true);

    const semApres = await requete({ port, path: '/export/semaines.json' });
    assert.equal(semApres.statut, 200);
    assert.notEqual(semApres.headers['x-conso-gen'], genAvant);
    assert.equal(JSON.parse(semApres.texte).length, 8);

    await srv.arreter();
    srv = null;

    const racineDemo = demo.racine;
    demo.nettoyer();
    assert.equal(existsSync(racineDemo), false);
    assert.doesNotThrow(() => demo.nettoyer());
    demo = null;

    // 2) Échec ou annulation de génération : preparerDemo nettoie son dossier temporaire avant de rejeter
    const fauxCode = mkdtempSync(join(tmpdir(), 'conso-demo-err-'));
    try {
      mkdirSync(join(fauxCode, 'demo'), { recursive: true });
      writeFileSync(join(fauxCode, 'demo', 'generer-demo.mjs'), 'console.error("panne demo"); process.exit(1);\n');
      const avant = new Set(readdirSync(tmpdir()).filter(n => n.startsWith('conso-tokens-demo-')));
      await assert.rejects(() => preparerDemo(fauxCode), /panne demo/);
      const restes = readdirSync(tmpdir()).filter(n => n.startsWith('conso-tokens-demo-') && !avant.has(n));
      assert.deepEqual(restes, []);

      // Signal déjà annulé : aucun dossier temporaire laissé
      await assert.rejects(() => preparerDemo(codePath, { signal: AbortSignal.abort() }), /Arrêt du serveur/);
      const restesAbort = readdirSync(tmpdir()).filter(n => n.startsWith('conso-tokens-demo-') && !avant.has(n));
      assert.deepEqual(restesAbort, []);

      // Annulation en cours d'exécution : tue l'enfant et supprime le dossier temporaire
      writeFileSync(join(fauxCode, 'demo', 'generer-demo.mjs'), 'setInterval(() => {}, 1000);\n');
      const ctrl = new AbortController();
      setTimeout(() => ctrl.abort(), 50);
      await assert.rejects(() => preparerDemo(fauxCode, { signal: ctrl.signal }));
      const restesCtrl = readdirSync(tmpdir()).filter(n => n.startsWith('conso-tokens-demo-') && !avant.has(n));
      assert.deepEqual(restesCtrl, []);
    } finally {
      rmSync(fauxCode, { recursive: true, force: true });
    }

    // 3) servir.mjs : --help documente --demo, doublon rejeté, et --demo ignore config.local.json cassée
    const execNode = (args, env) => new Promise((resolve, reject) => {
      const p = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
      const out = [];
      const err = [];
      p.stdout.on('data', d => out.push(d));
      p.stderr.on('data', d => err.push(d));
      p.on('error', reject);
      p.on('close', code => resolve({
        code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      }));
    });
    const envTemoin = { ...process.env, HOME: vraiDossier, USERPROFILE: vraiDossier, CONSO_TOKENS_DIR: vraiDossier };

    const rHelp = await execNode([servirPath, '--help'], envTemoin);
    assert.equal(rHelp.code, 0, rHelp.stderr);
    assert.match(rHelp.stdout, /--demo/);

    const rDoublon = await execNode([servirPath, '--demo', '--demo'], envTemoin);
    assert.equal(rDoublon.code, 2);
    assert.match(rDoublon.stderr, /--demo ne peut être donné qu’une fois/);

    // Port occupé : servir.mjs --demo ignore config.local.json cassée, prépare la démo, échoue EADDRINUSE et nettoie
    bloqueur = http.createServer();
    await new Promise(r => bloqueur.listen(0, '127.0.0.1', r));
    const portOccupe = bloqueur.address().port;
    const avantCli = new Set(readdirSync(tmpdir()).filter(n => n.startsWith('conso-tokens-demo-')));
    const rOccupe = await execNode([servirPath, '--demo', '--no-open', '--port', String(portOccupe)], envTemoin);
    assert.equal(rOccupe.code, 1);
    assert.match(rOccupe.stderr, /déjà utilisé/);
    assert.doesNotMatch(rOccupe.stderr, /config\.local\.json/);
    const restesCli = readdirSync(tmpdir()).filter(n => n.startsWith('conso-tokens-demo-') && !avantCli.has(n));
    assert.deepEqual(restesCli, []);

    // 4) Le vrai dossier témoin n'a subi aucune modification ni création de fichier
    assert.deepEqual(readdirSync(vraiDossier).sort(), ['config.local.json', 'data']);
    assert.deepEqual(readdirSync(vraiData), ['temoin.txt']);
    assert.equal(readFileSync(join(vraiDossier, 'config.local.json'), 'utf8'), configCassee);
    assert.equal(readFileSync(join(vraiData, 'temoin.txt'), 'utf8'), temoinContenu);
  } finally {
    if (bloqueur) await new Promise(r => bloqueur.close(() => r()));
    if (srv) await srv.arreter();
    demo?.nettoyer();
    for (const [k, v] of Object.entries(ancienEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(vraiDossier, { recursive: true, force: true });
  }
});

test('mise à jour : agreger et exporter sont lancés avec windowsHide (pas de fenêtre sous Windows)', async t => {
  // Un serveur sans console (lancé en arrière-plan) en ferait sinon apparaître une par script, à chaque Actualiser
  const fauxCode = mkdtempSync(join(tmpdir(), 'conso-fenetres-'));
  const lances = [];
  const vraiSpawn = childProcess.spawn;
  const simule = t.mock.method(childProcess, 'spawn', (commande, args, options) => {
    lances.push({ script: args[0], windowsHide: options?.windowsHide });
    return vraiSpawn(commande, args, options);
  });
  try {
    syncBuiltinESMExports();
    writeFileSync(join(fauxCode, 'agreger.mjs'), '');
    writeFileSync(join(fauxCode, 'exporter.mjs'), '');
    assert.equal((await executerMajParDefaut(fauxCode)).ok, true);
    assert.deepEqual(lances, [
      { script: join(fauxCode, 'agreger.mjs'), windowsHide: true },
      { script: join(fauxCode, 'exporter.mjs'), windowsHide: true },
    ]);
  } finally {
    simule.mock.restore();
    syncBuiltinESMExports();
    rmSync(fauxCode, { recursive: true, force: true });
  }
});
