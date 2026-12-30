// Serveur HTTP local de conso-tokens (node:http, zéro dépendance, écoute 127.0.0.1 uniquement).
// Sert page/index.html autonome (métas conso-local-api et conso-version injectées), ses modules ES, theme.css, D3 v7
// embarqué et <data>/export/*.json, plus POST /api/update protégé (Host/Origin/Content-Type stricts, verrou
// lecture/écriture).
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { DELAI_MAJ_DEFAUT, DELAI_MAJ_MAX, DELAI_MAJ_MIN, lireAntigravity } from './reglages.mjs';

export const PORT_DEFAUT = 8421;
export const HOTE_LOCAL = '127.0.0.1';
const HOTES_LOCAUX = [HOTE_LOCAL, 'localhost'];
const LIMITE_CORPS = 1024;
const LIMITE_SORTIE = 1024 * 1024;
const DELAI_MAJ_MS = DELAI_MAJ_DEFAUT * 1000;
const NOM_EXPORT = /^(_tables|[a-zA-Z0-9_-]+)\.json$/;
// Aucun 'unsafe-inline' sur script-src ni style-src ; style-src-attr autorise les .style() D3 sans ouvrir <style>.
// default-src 'self' et connect-src 'self' garantissent le 100 % hors ligne.
const CSP_HTML = "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; "
  + "img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; "
  + "form-action 'none'; frame-ancestors 'none'";
const JS_UTF8 = 'text/javascript; charset=utf-8';

// Liste blanche explicite : page/package.json et page/vendor/d3.LICENSE ne doivent jamais être servis
export const ASSETS_STATIQUES = new Map([
  ['/theme.css', { fichier: 'theme.css', type: 'text/css; charset=utf-8' }],
  ['/theme-init.js', { fichier: 'theme-init.js', type: JS_UTF8 }],
  ['/app.js', { fichier: 'app.js', type: JS_UTF8 }],
  ['/contexte.js', { fichier: 'contexte.js', type: JS_UTF8 }],
  ['/maj.js', { fichier: 'maj.js', type: JS_UTF8 }],
  ['/lecture-antigravity.js', { fichier: 'lecture-antigravity.js', type: JS_UTF8 }],
  ['/reglages-page.js', { fichier: 'reglages-page.js', type: JS_UTF8 }],
  ['/donnees.js', { fichier: 'donnees.js', type: JS_UTF8 }],
  ['/antigravity.js', { fichier: 'antigravity.js', type: JS_UTF8 }],
  ['/claude.js', { fichier: 'claude.js', type: JS_UTF8 }],
  ['/modeles.js', { fichier: 'modeles.js', type: JS_UTF8 }],
  ['/vue-outils.js', { fichier: 'vue-outils.js', type: JS_UTF8 }],
  ['/apercu.js', { fichier: 'apercu.js', type: JS_UTF8 }],
  ['/vue-calcul.js', { fichier: 'vue-calcul.js', type: JS_UTF8 }],
  ['/graphiques-vue.js', { fichier: 'graphiques-vue.js', type: JS_UTF8 }],
  ['/graphiques.js', { fichier: 'graphiques.js', type: JS_UTF8 }],
  ['/graphiques-calcul.js', { fichier: 'graphiques-calcul.js', type: JS_UTF8 }],
  ['/graphiques-socle.js', { fichier: 'graphiques-socle.js', type: JS_UTF8 }],
  ['/graphiques-plafonds.js', { fichier: 'graphiques-plafonds.js', type: JS_UTF8 }],
  ['/graphiques-tendances.js', { fichier: 'graphiques-tendances.js', type: JS_UTF8 }],
  ['/graphiques-repartition.js', { fichier: 'graphiques-repartition.js', type: JS_UTF8 }],
  ['/tableaux.js', { fichier: 'tableaux.js', type: JS_UTF8 }],
  ['/libelles.js', { fichier: 'libelles.js', type: JS_UTF8 }],
  ['/dico.js', { fichier: 'dico.js', type: JS_UTF8 }],
  ['/vendor/d3.v7.min.js', { fichier: join('vendor', 'd3.v7.min.js'), type: JS_UTF8 }],
]);

export const validerHote = (enteteHote, port) => {
  if (typeof enteteHote !== 'string') return false;
  const hote = enteteHote.toLowerCase();
  return HOTES_LOCAUX.some(attendu => hote === `${attendu}:${port}`);
};

export const validerOrigine = (origine, port) => {
  if (typeof origine !== 'string') return false;
  const valeur = origine.toLowerCase();
  return HOTES_LOCAUX.some(attendu => valeur === `http://${attendu}:${port}`);
};

export const nomExportValide = segment => typeof segment === 'string' && NOM_EXPORT.test(segment);

export function validerRequeteMaj(req, port) {
  if (req.method !== 'POST') return { statut: 405, message: 'Méthode non autorisée (POST requis)' };
  if (!validerHote(req.headers.host, port)) {
    return { statut: 403, message: `En-tête Host refusé (attendu ${HOTE_LOCAL}:${port} ou localhost:${port})` };
  }
  if (!validerOrigine(req.headers.origin, port)) return { statut: 403, message: 'En-tête Origin refusé' };
  const secSite = req.headers['sec-fetch-site'];
  if (secSite !== undefined && secSite !== 'same-origin') return { statut: 403, message: 'Requête cross-site refusée' };
  const ct = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/json') return { statut: 415, message: 'Content-Type application/json requis' };
  return null;
}

// Version du paquet, pour le menu Réglages ; '' si package.json est illisible : la page se passe de cette ligne
export function lireVersion(fichier = new URL('../package.json', import.meta.url)) {
  try { return String(JSON.parse(readFileSync(fichier, 'utf8')).version ?? ''); }
  catch { return ''; }
}

// Écrite telle quelle dans le HTML : seule une vraie version y entre
const MOTIF_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

// « on », « off » ou « unknown » (config.local.json illisible), suivi de « locked » si la page ne peut pas choisir ;
// aucune balise sans interrupteur
function baliseLecture(etat) {
  if (!etat) return '';
  const active = { true: 'on', false: 'off' }[etat.active] ?? 'unknown';
  return `  <meta name="conso-antigravity" content="${active}${etat.verrouille ? ' locked' : ''}">\n`;
}

// Balises absentes sur disque : seul le serveur local les injecte, pour activer le bouton Actualiser, dire sa version
// et l'état de l'interrupteur « Lire Antigravity »
export function injecterApiLocale(html, version = '', antigravity = null) {
  const texte = String(html ?? '');
  const correspondance = /<\/head\s*>/i.exec(texte);
  if (!correspondance) throw new Error('Balise </head> introuvable dans page/index.html');
  const idx = correspondance.index;
  const baliseVersion = MOTIF_VERSION.test(version) ? `  <meta name="conso-version" content="${version}">\n` : '';
  const balises = baliseVersion + baliseLecture(antigravity);
  return `${texte.slice(0, idx)}${balises}  <meta name="conso-local-api" content="1">\n${texte.slice(idx)}`;
}

export function extraireControles(sortie) {
  const lignes = String(sortie ?? '').split(/\r?\n/);
  const idx = lignes.findIndex(l => l.startsWith('CONTRÔLES :'));
  if (idx < 0) return { resume: null, details: [] };
  const details = [];
  for (let i = idx + 1; i < lignes.length; i++) {
    if (!lignes[i].startsWith('  ')) break;
    const texte = lignes[i].trim();
    if (texte) details.push(texte);
  }
  return { resume: lignes[idx].slice('CONTRÔLES :'.length).trim(), details };
}

export function lireOptionsServeur(argv) {
  let port = PORT_DEFAUT;
  let portVu = false;
  let delaiMajS = null;
  let delaiVu = false;
  let noOpen = false;
  let sansOuvrir = false;
  let aide = false;
  let demo = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { aide = true; continue; }
    if (a === '--no-open') { noOpen = true; continue; }
    if (a === '--sans-ouvrir') { sansOuvrir = true; continue; }
    if (a === '--demo') {
      if (demo) throw new Error('--demo ne peut être donné qu’une fois');
      demo = true;
      continue;
    }
    if (a === '--port') {
      if (portVu) throw new Error('--port ne peut être donné qu’une fois');
      const brut = argv[++i];
      if (!brut || !/^[0-9]+$/.test(brut)) throw new Error('--port attend un entier entre 0 et 65535');
      const n = Number(brut);
      if (n < 0 || n > 65535) throw new Error('--port attend un entier entre 0 et 65535');
      port = n;
      portVu = true;
      continue;
    }
    if (a === '--update-timeout') {
      if (delaiVu) throw new Error('--update-timeout ne peut être donné qu’une fois');
      const brut = argv[++i];
      const msg = `--update-timeout attend un entier entre ${DELAI_MAJ_MIN} et ${DELAI_MAJ_MAX}`;
      if (!brut || !/^[0-9]+$/.test(brut)) throw new Error(msg);
      const n = Number(brut);
      if (n < DELAI_MAJ_MIN || n > DELAI_MAJ_MAX) throw new Error(msg);
      delaiMajS = n;
      delaiVu = true;
      continue;
    }
    throw new Error(`option inconnue « ${a} »`);
  }
  if (noOpen && sansOuvrir) {
    throw new Error('--no-open et --sans-ouvrir : deux noms de la même option, n’en garder qu’un');
  }
  return { port, sansOuvrir: noOpen || sansOuvrir, aide, delaiMajS, demo };
}

// Patience si sonar fait au même moment sa mise à jour en arrière-plan (environ 2 s). Au plus la moitié du délai de
// l'étape : le reste sert au calcul, et la réponse est « déjà en cours » plutôt que « délai dépassé »
const ATTENTE_VERROU_MS = 4000;

function lancerScript(cheminScript, { delaiMs = DELAI_MAJ_MS, signal, env, args = [] } = {}) {
  return new Promise(resolveProm => {
    if (signal?.aborted) return resolveProm({ code: 1, stdout: '', stderr: 'Arrêt du serveur', expire: false });
    // windowsHide : lancé sans console, le serveur en ouvrirait une par script sous Windows
    const fils = spawn(process.execPath, [cheminScript, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      env: { ...(env ?? process.env), CONSO_TOKENS_ATTENTE_MS: String(Math.min(ATTENTE_VERROU_MS, delaiMs / 2)) },
    });
    const outChunks = [];
    const errChunks = [];
    let outTaille = 0;
    let errTaille = 0;
    let expire = false;
    const accumuler = (chunks, taille, morceau) => {
      if (taille >= LIMITE_SORTIE) return taille;
      chunks.push(morceau);
      return taille + morceau.length;
    };
    fils.stdout.on('data', d => { outTaille = accumuler(outChunks, outTaille, d); });
    fils.stderr.on('data', d => { errTaille = accumuler(errChunks, errTaille, d); });
    const surArret = () => { fils.kill(); };
    signal?.addEventListener('abort', surArret, { once: true });
    const chrono = setTimeout(() => { expire = true; fils.kill(); }, delaiMs);
    const finir = (code, errExtra) => {
      clearTimeout(chrono);
      signal?.removeEventListener('abort', surArret);
      const stdout = Buffer.concat(outChunks).toString('utf8');
      const stderr = errExtra ?? Buffer.concat(errChunks).toString('utf8');
      resolveProm({ code, stdout, stderr, expire });
    };
    fils.on('error', e => finir(1, e.message));
    fils.on('close', code => finir(code ?? 1));
  });
}

// Une exception non rattrapée finit par la pile d'appels puis « Node.js vXX » : la dernière ligne ne dit rien
// (vu le 08/12 : « Échec aggregate : Node.js v26.12.1 »). On prend donc le message de la dernière ligne
// « …Error: … », sinon la dernière ligne qui n'est ni un « at … » de la pile ni la version de Node.
// Les erreurs internes de Node portent un code (« Error [ERR_MODULE_NOT_FOUND]: … ») suivi d'un bloc de
// propriétés qui finit par « } » : sans le code facultatif, c'est ce « } » qui serait affiché.
const PREFIXE_ERREUR = /^[A-Za-z]*Error(?: \[[A-Z0-9_]+\])?: /;
export function messageErreur(texte) {
  const lignes = String(texte ?? '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const erreur = lignes.findLast(l => PREFIXE_ERREUR.test(l));
  if (erreur) return erreur.replace(PREFIXE_ERREUR, '');
  return lignes.findLast(l => !l.startsWith('at ') && !/^Node\.js v[0-9]/.test(l)) ?? '';
}

function messageExpiration(etape, delaiMs) {
  const duree = delaiMs >= 1000 ? `${Math.round(delaiMs / 1000)} s` : `${delaiMs} ms`;
  return `Délai dépassé (${etape}, limite ${duree}) — `
    + 'augmenter updateTimeoutSeconds dans config.local.json ou --update-timeout';
}

export async function executerMajParDefaut(dossierCode, { delaiMs = DELAI_MAJ_MS, signal, env } = {}) {
  const agg = await lancerScript(join(dossierCode, 'agreger.mjs'), { delaiMs, signal, env });
  if (agg.code !== 0) {
    const msg = agg.expire
      ? messageExpiration('aggregate', delaiMs)
      : messageErreur(agg.stderr || agg.stdout) || 'Échec aggregate';
    return { ok: false, etape: 'aggregate', ...(agg.code === 3 ? { erreur: 'occupe' } : {}), message: msg };
  }
  const exp = await lancerScript(join(dossierCode, 'exporter.mjs'), { delaiMs, signal, env });
  if (exp.code !== 0) {
    const msg = exp.expire
      ? messageExpiration('export', delaiMs)
      : messageErreur(exp.stderr || exp.stdout) || 'Échec export';
    return { ok: false, etape: 'export', ...(exp.code === 3 ? { erreur: 'occupe' } : {}), message: msg };
  }
  const { resume, details } = extraireControles(exp.stdout);
  return { ok: true, controles: resume ?? 'inconnu', controlesDetails: details };
}

// Prépare un jeu simulé isolé dans un dossier temporaire : aucun accès aux vrais journaux ni à config.local.json.
export async function preparerDemo(dossierCode, { delaiMs = DELAI_MAJ_MS, signal } = {}) {
  const racine = mkdtempSync(join(tmpdir(), 'conso-tokens-demo-'));
  let nettoye = false;
  const nettoyer = () => {
    if (nettoye) return;
    try {
      rmSync(racine, { recursive: true, force: true });
      nettoye = true;
    } catch { /* déjà supprimé ou verrouillé : un nouvel essai reste possible */ }
  };

  const home = join(racine, 'home');
  // Le générateur y pose la config de la démo (source Antigravity allumée)
  const base = join(home, '.conso-tokens');
  // Rediriger aussi APPDATA / LOCALAPPDATA / XDG_CONFIG_HOME empêche toute fuite vers le profil réel
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'),
    CONSO_TOKENS_DIR: base,
  };

  try {
    const gen = await lancerScript(
      join(dossierCode, 'demo/generer-demo.mjs'),
      { delaiMs, signal, env, args: [home] },
    );
    if (gen.code !== 0) {
      const msg = gen.expire
        ? messageExpiration('demo', delaiMs)
        : messageErreur(gen.stderr || gen.stdout) || 'Échec de la génération des données simulées';
      throw new Error(msg);
    }
    const maj = await executerMajParDefaut(dossierCode, { delaiMs, signal, env });
    if (!maj.ok) {
      throw new Error(maj.message || `Échec ${maj.etape ?? 'update'}`);
    }
    if (signal?.aborted) throw new Error('Arrêt du serveur');
  } catch (e) {
    nettoyer();
    throw e;
  }

  return { racine, dossierDonnees: join(base, 'data'), env, nettoyer };
}

function lireCorpsLimite(req) {
  return new Promise((resolveProm, rejectProm) => {
    const longueur = Number(req.headers['content-length']);
    if (Number.isFinite(longueur) && longueur > LIMITE_CORPS) {
      rejectProm(Object.assign(new Error('Corps trop volumineux'), { statut: 413 }));
      return;
    }
    const morceaux = [];
    let taille = 0;
    let regle = false;
    req.on('data', chunk => {
      if (regle) return;
      taille += chunk.length;
      if (taille > LIMITE_CORPS) {
        regle = true;
        morceaux.length = 0;
        req.pause();
        rejectProm(Object.assign(new Error('Corps trop volumineux'), { statut: 413 }));
        return;
      }
      morceaux.push(chunk);
    });
    req.on('end', () => {
      if (regle) return;
      regle = true;
      resolveProm(Buffer.concat(morceaux).toString('utf8'));
    });
    req.on('close', () => {
      if (!regle && !req.complete) {
        regle = true;
        rejectProm(Object.assign(new Error('Connexion fermée avant fin de requête'), { statut: 400 }));
      }
    });
    req.on('error', e => { if (!regle) { regle = true; rejectProm(e); } });
  });
}

function entetes(type, extra = {}) {
  return {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    ...extra,
  };
}

function envoyerTexte(res, statut, texte, extra = {}) {
  if (res.writableEnded) return;
  res.writeHead(statut, entetes('text/plain; charset=utf-8', extra));
  res.end(texte);
}

function envoyerJson(res, statut, valeur, extra = {}) {
  if (res.writableEnded) return;
  res.writeHead(statut, entetes('application/json; charset=utf-8', extra));
  res.end(JSON.stringify(valeur));
}

// `reglages` : { lire, ecrire, garder? } de l'interrupteur « Lire Antigravity », absent en démo
export function creerServeur({ dossierPage, dossierDonnees, executerMaj, reglages = null, port = PORT_DEFAUT }) {
  const racinePage = resolve(dossierPage);
  const dossierExport = resolve(dossierDonnees, 'export');
  const arretCtrl = new AbortController();
  const version = lireVersion();
  let majEnCours = null;
  let lecturesEnCours = 0;
  const attenteLectures = [];
  let generation = 0;

  const portReel = () => {
    const adr = serveur.address();
    return adr && typeof adr === 'object' ? adr.port : port;
  };

  // Jeton de génération : change sur chaque POST /api/update ET si _tables.json est réécrit hors du serveur
  const jetonGeneration = async () => {
    const info = await stat(join(dossierExport, '_tables.json')).catch(() => null);
    return `${generation}-${Math.trunc(info?.mtimeMs ?? 0)}`;
  };

  async function attendreFinMaj(res) {
    while (majEnCours) {
      let deconnecte = false;
      let reveil = null;
      const surFermeture = () => {
        if (!res.writableFinished) { deconnecte = true; reveil?.(); }
      };
      res.once('close', surFermeture);
      try {
        await Promise.race([majEnCours, new Promise(r => { reveil = r; })]);
      } finally {
        res.off('close', surFermeture);
      }
      if (deconnecte) return false;
    }
    return true;
  }

  async function servirExport(req, res, segment) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return envoyerTexte(res, 405, 'Méthode non autorisée', { Allow: 'GET, HEAD', Connection: 'close' });
    }
    const secSite = req.headers['sec-fetch-site'];
    if (secSite !== undefined && secSite !== 'same-origin') {
      return envoyerTexte(res, 403, 'Requête cross-site refusée', { Connection: 'close' });
    }
    if (!nomExportValide(segment)) return envoyerTexte(res, 404, 'Introuvable');
    const chemin = resolve(dossierExport, segment);
    if (!chemin.startsWith(dossierExport + sep)) return envoyerTexte(res, 404, 'Introuvable');

    if (!(await attendreFinMaj(res))) return;
    lecturesEnCours++;
    try {
      const contenu = await readFile(chemin);
      const gen = await jetonGeneration();
      if (res.writableEnded) return;
      res.writeHead(200, entetes('application/json; charset=utf-8', { 'X-Conso-Gen': gen }));
      res.end(req.method === 'HEAD' ? undefined : contenu);
    } catch (e) {
      if (e.code === 'ENOENT') envoyerTexte(res, 404, 'Table introuvable');
      else envoyerTexte(res, 500, 'Lecture impossible');
    } finally {
      lecturesEnCours--;
      if (lecturesEnCours === 0) while (attenteLectures.length) attenteLectures.shift()();
    }
  }

  // Rend { refus } ou { restaurer } une fois le choix écrit. Le verrou de config.local.json est vérifié ici aussi : un
  // onglet ouvert avant l'ajout de la clé enverrait sinon un choix caché, qui se réveillerait le jour où elle est
  // retirée.
  function enregistrerChoix(valeur) {
    if (!reglages) return { refus: { statut: 400, message: 'Lecture d’Antigravity non réglable sur ce serveur' } };
    const etat = reglages.lire();
    if (etat.active === null) {
      return { refus: { statut: 403, message: 'config.local.json est illisible : le corriger d’abord' } };
    }
    if (etat.verrouille) {
      return {
        refus: { statut: 403, message: 'Lecture d’Antigravity fixée par la clé antigravity de config.local.json' },
      };
    }
    let choix;
    try { choix = lireAntigravity(valeur); }
    catch (e) { return { refus: { statut: 400, message: `antigravity ${e.message}` } }; }
    let restaurer;
    try {
      restaurer = reglages.garder ? reglages.garder() : () => reglages.ecrire(etat.active);
      reglages.ecrire(choix.active);
    } catch (e) {
      return { refus: { statut: 500, message: `Choix impossible à enregistrer (${e.code ?? e.message})` } };
    }
    return { restaurer };
  }

  async function traiterMaj(req, res) {
    const refus = validerRequeteMaj(req, portReel());
    if (refus) {
      const extra = refus.statut === 405 ? { Allow: 'POST', Connection: 'close' } : { Connection: 'close' };
      return envoyerJson(res, refus.statut, { ok: false, message: refus.message }, extra);
    }
    // Une fois le corps lu et valide, toute réponse redonne l'état réel de l'interrupteur, même après un échec
    const repondre = (statut, corps) => (
      envoyerJson(res, statut, reglages ? { ...corps, antigravity: reglages.lire() } : corps)
    );
    let choix;
    let brut = '';
    try { brut = await lireCorpsLimite(req); }
    catch (e) {
      const statut = e.statut === 413 ? 413 : 400;
      const extra = statut === 413 ? { Connection: 'close' } : {};
      return envoyerJson(res, statut, { ok: false, message: e.message }, extra);
    }
    if (brut.trim()) {
      try {
        const parsed = JSON.parse(brut);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return envoyerJson(res, 400, { ok: false, message: 'Corps JSON invalide' });
        }
        choix = parsed.antigravity;
      } catch {
        return envoyerJson(res, 400, { ok: false, message: 'Corps JSON invalide' });
      }
    }
    // Prise de verrou synchrone avant tout await : deux POST simultanés ne peuvent jamais lancer deux écritures
    if (majEnCours) {
      return repondre(409, { ok: false, erreur: 'occupe', message: 'Mise à jour déjà en cours' });
    }
    let libererMaj;
    majEnCours = new Promise(r => { libererMaj = r; });
    const debut = Date.now();
    let restaurerChoix = null;
    try {
      // Sous le verrou : la source ne doit pas s'allumer entre agreger et exporter
      if (choix !== undefined) {
        const enreg = enregistrerChoix(choix);
        if (enreg.refus) return repondre(enreg.refus.statut, { ok: false, message: enreg.refus.message });
        restaurerChoix = enreg.restaurer;
      }
      if (lecturesEnCours > 0) await new Promise(r => attenteLectures.push(r));
      const resultat = await executerMaj({ signal: arretCtrl.signal });
      generation++;
      if (!resultat?.ok) {
        // Si aggregate a déjà créé ou supprimé donnees-antigravity.json, garder le nouveau choix ; sinon restaurer
        if (resultat?.etape !== 'export') {
          try { restaurerChoix?.(); } catch { /* la réponse redonne l'état réel sur disque */ }
        }
        const statut = resultat?.erreur === 'occupe' ? 409 : 500;
        return repondre(statut, {
          ok: false,
          ...(resultat?.erreur ? { erreur: resultat.erreur } : {}),
          etape: resultat?.etape ?? 'update',
          message: resultat?.message || 'Échec de la mise à jour',
        });
      }
      return repondre(200, {
        ok: true,
        controles: resultat.controles ?? 'OK',
        controlesDetails: Array.isArray(resultat.controlesDetails) ? resultat.controlesDetails : [],
        dureeMs: Date.now() - debut,
        misAJourLe: new Date().toISOString(),
      });
    } catch (e) {
      generation++;
      try { restaurerChoix?.(); } catch { /* la réponse redonne l'état réel sur disque */ }
      return repondre(500, { ok: false, etape: 'update', message: e?.message || 'Erreur interne' });
    } finally {
      majEnCours = null;
      libererMaj();
    }
  }

  async function gererRequete(req, res) {
    const p = portReel();
    if (!validerHote(req.headers.host, p)) {
      return envoyerTexte(
        res, 403, `Accès limité à http://${HOTE_LOCAL}:${p}/ ou http://localhost:${p}/`, { Connection: 'close' },
      );
    }
    let pathname;
    try { pathname = new URL(req.url ?? '/', `http://${HOTE_LOCAL}:${p}`).pathname; }
    catch { return envoyerTexte(res, 400, 'Requête invalide', { Connection: 'close' }); }

    if (pathname === '/api/update') { await traiterMaj(req, res); return; }
    if (pathname.startsWith('/export/')) { await servirExport(req, res, pathname.slice('/export/'.length)); return; }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return envoyerTexte(res, 405, 'Méthode non autorisée', { Allow: 'GET, HEAD', Connection: 'close' });
    }
    if (pathname === '/favicon.ico') {
      res.writeHead(204, entetes('image/x-icon'));
      return res.end();
    }
    if (pathname === '/' || pathname === '/index.html') {
      let html;
      try { html = await readFile(join(racinePage, 'index.html'), 'utf8'); }
      catch { return envoyerTexte(res, 500, 'Page introuvable'); }
      let page;
      try { page = injecterApiLocale(html, version, reglages?.lire()); }
      catch (e) { return envoyerTexte(res, 500, e.message); }
      res.writeHead(200, entetes('text/html; charset=utf-8', {
        'Content-Security-Policy': CSP_HTML,
        'Cross-Origin-Opener-Policy': 'same-origin',
      }));
      return res.end(req.method === 'HEAD' ? undefined : page);
    }
    const asset = ASSETS_STATIQUES.get(pathname);
    if (asset) {
      try {
        const contenu = await readFile(join(racinePage, asset.fichier));
        res.writeHead(200, entetes(asset.type));
        return res.end(req.method === 'HEAD' ? undefined : contenu);
      } catch {
        return envoyerTexte(res, 404, 'Ressource introuvable');
      }
    }
    return envoyerTexte(res, 404, 'Introuvable');
  }

  // Filet de dernier recours : une promesse rejetée dans createServer ferait planter Node
  const serveur = createServer(async (req, res) => {
    try {
      await gererRequete(req, res);
    } catch (e) {
      console.error('serveur : erreur imprévue :', e);
      if (!res.headersSent) {
        try {
          envoyerTexte(res, 500, 'Erreur interne', { Connection: 'close' });
          return;
        } catch { /* socket déjà fermée */ }
      }
      if (!res.writableEnded && !res.destroyed) res.destroy();
    }
  });

  const demarrer = () => new Promise((resolveProm, rejectProm) => {
    serveur.once('error', rejectProm);
    serveur.listen(port, HOTE_LOCAL, () => {
      serveur.off('error', rejectProm);
      const p = portReel();
      resolveProm({ hote: HOTE_LOCAL, port: p, url: `http://${HOTE_LOCAL}:${p}/` });
    });
  });

  const arreter = async () => {
    arretCtrl.abort();
    serveur.closeAllConnections?.();
    await new Promise(resolveProm => serveur.close(() => resolveProm()));
    if (majEnCours) await majEnCours;
  };

  return { serveur, demarrer, arreter };
}
