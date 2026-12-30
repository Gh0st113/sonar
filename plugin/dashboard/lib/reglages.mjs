// Validateurs des réglages propres à chaque utilisateur (config.local.json) : un seul module, API canonique (15/11).
// Pur : aucun import, aucun fichier lu. config.mjs est le seul lecteur du fichier : il ajoute le préfixe
// « config.local.json : ».
// Cycle (clé remiseAZero) : un jour de la semaine et une heure UTC ;
// défaut : dimanche 10:00 UTC (comportement d'origine).

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
// Noms acceptés (français et anglais), comparés sans tenir compte de la casse
const NOMS = new Map([
  ...JOURS.map((j, i) => [j, i]),
  ['sunday', 0], ['monday', 1], ['tuesday', 2], ['wednesday', 3], ['thursday', 4], ['friday', 5], ['saturday', 6],
]);
export const CYCLE_DEFAUT = { jour: 'dimanche', jourNum: 0, heureUTC: '10:00' };

// Valide et normalise la clé remiseAZero : undefined → défaut ; sinon { jour, jourNum, heureUTC } ou une Error simple
export function lireCycle(valeur) {
  if (valeur === undefined) return { ...CYCLE_DEFAUT };
  if (valeur === null || typeof valeur !== 'object' || Array.isArray(valeur))
    throw new Error('doit être un objet { "jour": "dimanche", "heureUTC": "10:00" }');
  const jourNum = typeof valeur.jour === 'string' ? NOMS.get(valeur.jour.trim().toLowerCase()) : undefined;
  if (jourNum === undefined)
    throw new Error(
      `« jour » doit être un jour de la semaine (ex. "dimanche" ou "sunday"), reçu ${JSON.stringify(valeur.jour)}`);
  const m = typeof valeur.heureUTC === 'string' ? valeur.heureUTC.match(/^(\d{2}):(\d{2})$/) : null;
  if (!m || +m[1] > 23 || +m[2] > 59) {
    throw new Error(
      '« heureUTC » doit être une heure HH:MM entre 00:00 et 23:59 (ex. "10:00"), '
      + `reçu ${JSON.stringify(valeur.heureUTC)}`,
    );
  }
  return { jour: JOURS[jourNum], jourNum, heureUTC: `${m[1]}:${m[2]}` };
}

// Resets de limite utilisés (clé resets), deux formes, l'une OU l'autre :
//  - ancienne : objet { "AAAA-MM-JJ": "quand" } → semaine entière « reset utilisé (…) », plafond nul
//    (comportement d'origine) ;
//  - nouvelle : liste [{ "quand": "AAAA-MM-JJTHH:MMZ", "type": "hebdo" | "fable" | "all", "note": "texte facultatif" }]
//    → « hebdo » (ou « weekly ») découpe la semaine tous modèles ; « fable » découpe la fenêtre de 5 h et la fenêtre
//    hebdo Fable sans toucher à la semaine tous modèles ; « all » (nom anglais seulement, #134) découpe les trois.
// debutSemaine : même fonction que celle de l'export (fabriquer(cycle).debutSemaine),
// pour ranger chaque reset dans sa semaine.
// Rend { semaines: { 'AAAA-MM-JJ': 'quand' }, precis: [{ quand: ms, type, note, semaine }] } ; la nouvelle forme ne
// remplit jamais `semaines` (sinon l'export marquerait la semaine entière comme perdue et annulerait le découpage).
const TYPES_RESET = ['hebdo', 'fable', 'all'];
// Compteurs coupés par un reset déclaré : seul endroit qui dit ce que « all » recouvre
export const resetCoupeHebdo = type => type !== 'fable';
export const resetCoupeFable = type => type === 'fable' || type === 'all';
const CHAMPS_RESET = ['quand', 'type', 'note'];
const FORME_QUAND = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/; // UTC, Z obligatoire, secondes refusées
// Millisecondes d'un instant « AAAA-MM-JJTHH:MMZ », NaN s'il est mal écrit ou impossible (31 février)
function lireInstant(texte) {
  const ms = typeof texte === 'string' && FORME_QUAND.test(texte) ? Date.parse(texte) : NaN;
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 16) === texte.slice(0, 16) ? ms : NaN;
}
export function lireResets(valeur, debutSemaine) {
  if (valeur === undefined) return { semaines: {}, precis: [] };
  if (Array.isArray(valeur)) {
    const vus = new Set(), precis = [];
    valeur.forEach((r, i) => {
      const ou = `[${i}]`;
      if (r === null || typeof r !== 'object' || Array.isArray(r))
        throw new Error(
          `${ou} doit être un objet { "quand": "AAAA-MM-JJTHH:MMZ", "type": "hebdo" | "fable" | "all" }`);
      const inconnu = Object.keys(r).find(k => !CHAMPS_RESET.includes(k));
      if (inconnu !== undefined)
        throw new Error(`${ou} : champ inconnu « ${inconnu} » (champs acceptés : quand, type, note)`);
      const ms = lireInstant(r.quand);
      if (Number.isNaN(ms)) {
        throw new Error(
          `${ou} « quand » doit être une date UTC AAAA-MM-JJTHH:MMZ (ex. "2026-11-03T21:00Z"), `
          + `reçu ${JSON.stringify(r.quand)}`,
        );
      }
      if (!TYPES_RESET.includes(r.type))
        throw new Error(
          `${ou} « type » doit être "hebdo" (ou "weekly"), "fable" ou "all", reçu ${JSON.stringify(r.type)}`);
      if (r.note !== undefined && typeof r.note !== 'string') throw new Error(`${ou} « note » doit être un texte`);
      const cleDoublon = `${r.type}:${r.quand}`;
      if (vus.has(cleDoublon)) throw new Error(`${ou} : « quand » ${r.quand} (${r.type}) est déjà déclaré (doublon)`);
      vus.add(cleDoublon);
      // « all » coupe déjà tout : un second reset au même instant serait un segment vide ou une erreur de saisie
      const autres = TYPES_RESET.filter(t => t !== r.type && (t === 'all' || r.type === 'all'));
      if (autres.some(t => vus.has(`${t}:${r.quand}`)))
        throw new Error(`${ou} : "all" coupe déjà tous les compteurs à ${r.quand}, ne garder que cette entrée`);
      precis.push({ quand: ms, type: r.type, note: r.note ?? '', semaine: debutSemaine(ms) });
    });
    return { semaines: {}, precis };
  }
  if (valeur === null || typeof valeur !== 'object')
    throw new Error('doit être une liste [ … ] ou un objet { "AAAA-MM-JJ": "quand" }');
  // Ancienne forme (#53) : chaque clé doit être un jour réel AAAA-MM-JJ ET un début de semaine du cycle
  // (sinon lib/hebdo.mjs ne l'appliquerait jamais, sans message) ; la valeur, un texte.
  // Contrôle : la semaine qui contient la fin de ce jour (23:59:59.999 UTC, après toute heure de remise à zéro)
  // doit commencer ce jour-là.
  for (const [cle, quand] of Object.entries(valeur)) {
    const ou = `{ "${cle}": … }`;
    const ms = /^\d{4}-\d{2}-\d{2}$/.test(cle) ? Date.parse(`${cle}T23:59:59.999Z`) : NaN;
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== cle) {
      throw new Error(
        `${ou} : la clé doit être un jour réel AAAA-MM-JJ (ex. "2026-01-04"), reçu ${JSON.stringify(cle)}`,
      );
    }
    const debut = debutSemaine(ms);
    if (debut !== cle)
      throw new Error(`${ou} : ${cle} n'est pas un début de semaine du cycle (cette semaine commence le ${debut})`);
    if (typeof quand !== 'string') {
      throw new Error(`${ou} : la valeur doit être un texte, reçu ${JSON.stringify(quand)}`);
    }
  }
  return { semaines: { ...valeur }, precis: [] };
}

// Forfaits déclarés à la main (clé forfaits, 15/11) : { "AAAA-MM-JJ": "libellé" } = ce forfait à partir de la semaine
// qui contient cette date. Libellé = texte libre, espaces de bord retirés, alphabet restreint (pas de parenthèse
// ni de % : elles rendraient ambiguë la phrase du statut, fabriquée par la page). Rend la liste triée par date :
// [{ date, semaine, forfait, changement }], changement = vrai si le libellé diffère du précédent
// (sans tenir compte de la casse).
// debutSemaine : même fonction que l'export. Semaine d'une date = l'instant de remise à zéro de ce jour-là : le jour
// de la remise à zéro tombe dans la nouvelle semaine, quelle que soit l'heure du cycle.
const FORME_DATE_FORFAIT = /^\d{4}-\d{2}-\d{2}$/;
const FORME_LIBELLE = /^[\p{L}\p{N} .+-]+$/u;
function comparerTexte(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
export function lireForfaits(valeur, cycle, debutSemaine) {
  if (valeur === undefined) return [];
  if (valeur === null || typeof valeur !== 'object' || Array.isArray(valeur))
    throw new Error('doit être un objet { "AAAA-MM-JJ": "libellé" }, par exemple { "2026-01-04": "Pro" }');
  const entrees = Object.entries(valeur).map(([date, libelle]) => {
    const ms = FORME_DATE_FORFAIT.test(date) ? Date.parse(date + 'T12:00:00Z') : NaN;
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date)
      throw new Error(`date ${JSON.stringify(date)} illisible ou impossible (format AAAA-MM-JJ, ex. "2026-01-04")`);
    if (typeof libelle !== 'string')
      throw new Error(`« ${date} » : le libellé doit être un texte, reçu ${JSON.stringify(libelle)}`);
    const forfait = libelle.trim();
    if (!forfait) throw new Error(`« ${date} » : libellé vide`);
    if ([...forfait].length > 40) throw new Error(`« ${date} » : libellé de plus de 40 caractères`);
    if (!FORME_LIBELLE.test(forfait)) {
      throw new Error(
        `« ${date} » : libellé « ${forfait} » hors de l'alphabet `
        + '(lettres, chiffres, espace, . + - ; ni parenthèse ni %)',
      );
    }
    return { date, semaine: debutSemaine(Date.parse(`${date}T${cycle.heureUTC}:00Z`)), forfait };
  }).sort((a, b) => comparerTexte(a.date, b.date));
  entrees.forEach((e, i) => {
    if (i && e.semaine === entrees[i - 1].semaine)
      throw new Error(
        `« ${entrees[i - 1].date} » et « ${e.date} » tombent dans la même semaine (ambigu : n'en garder qu'une)`);
  });
  return entrees.map((e, i) => ({ ...e,
    changement: i > 0 && e.forfait.toLowerCase() !== entrees[i - 1].forfait.toLowerCase() }));
}

// Borne UTC d'une période déclarée ; ou : place de la période dans sa liste, pour le message
function lireBorne(periode, champ, ou) {
  const ms = lireInstant(periode[champ]);
  if (Number.isNaN(ms)) {
    throw new Error(`${ou} « ${champ} » doit être une date UTC AAAA-MM-JJTHH:MMZ (ex. "2026-12-21T19:00Z"), `
      + `reçu ${JSON.stringify(periode[champ])}`);
  }
  return ms;
}

// Promotions temporaires (clé promotions, #134) : [{ start, end, multiplier, fable, note }], fenêtres UTC [start, end[
// où le compteur se remplit `multiplier` fois moins vite. Jamais déduites : elles dépendent du compte et du forfait.
// fable : false quand Fable passe par des crédits (Pro). Clé nouvelle : noms anglais seulement.
// Rend [{ debut, fin (ms), multiplicateur, fable, note }], triées, sans chevauchement (lib/promotions.mjs).
const CHAMPS_PROMO = ['start', 'end', 'multiplier', 'fable', 'note'];
const MULTIPLICATEUR_MIN = 0.1, MULTIPLICATEUR_MAX = 10; // au-delà : faute de frappe, plutôt qu'une promotion
export function lirePromotions(valeur) {
  if (valeur === undefined) return [];
  if (!Array.isArray(valeur)) throw new Error('doit être une liste [{ "start": "…Z", "end": "…Z", "multiplier": 2 }]');
  const lues = valeur.map((p, i) => {
    const ou = `[${i}]`;
    if (p === null || typeof p !== 'object' || Array.isArray(p))
      throw new Error(`${ou} doit être un objet { "start": "…Z", "end": "…Z", "multiplier": 2 }`);
    const inconnu = Object.keys(p).find(k => !CHAMPS_PROMO.includes(k));
    if (inconnu !== undefined)
      throw new Error(`${ou} : champ inconnu « ${inconnu} » (champs acceptés : ${CHAMPS_PROMO.join(', ')})`);
    const [debut, fin] = ['start', 'end'].map(champ => lireBorne(p, champ, ou));
    if (fin <= debut) throw new Error(`${ou} : « end » (${p.end}) doit être après « start » (${p.start})`);
    const m = p.multiplier;
    if (typeof m !== 'number' || !(m >= MULTIPLICATEUR_MIN && m <= MULTIPLICATEUR_MAX) || m === 1) {
      throw new Error(`${ou} « multiplier » doit être un nombre entre ${MULTIPLICATEUR_MIN} et ${MULTIPLICATEUR_MAX}, `
        + `différent de 1 (ex. 2 = deux fois plus d'usage), reçu ${JSON.stringify(m)}`);
    }
    if (p.fable !== undefined && typeof p.fable !== 'boolean')
      throw new Error(`${ou} « fable » doit être true ou false, reçu ${JSON.stringify(p.fable)}`);
    const note = p.note === undefined ? '' : p.note;
    if (typeof note !== 'string' || [...note].length > 40 || (note && !FORME_LIBELLE.test(note)))
      throw new Error(`${ou} « note » : 40 caractères au plus (lettres, chiffres, espace, . + -)`);
    return { debut, fin, multiplicateur: m, fable: p.fable ?? true, note };
  }).sort((a, b) => a.debut - b.debut);
  const chevauche = lues.findIndex((p, i) => i > 0 && p.debut < lues[i - 1].fin);
  if (chevauche !== -1) {
    const debut = new Date(lues[chevauche].debut).toISOString().slice(0, 16);
    throw new Error(`la promotion qui commence le ${debut}Z chevauche la précédente`);
  }
  return lues;
}

// Périodes où Fable passe par des crédits d'usage et non par les limites du forfait (clé fableCredits, #135) :
// [{ start, end }], fenêtres UTC [start, end[, sans end : toujours en cours. Jamais déduites du forfait : son libellé
// est libre, et une offre de lancement a inclus Fable dans Pro du 9 au 16/11/2026. Clé nouvelle : noms anglais
// seulement. Rend [{ debut, fin }] (ms, fin null si ouverte), triées, sans chevauchement.
const CHAMPS_CREDITS = ['start', 'end'];
export function lireCreditsFable(valeur) {
  if (valeur === undefined) return [];
  if (!Array.isArray(valeur)) throw new Error('doit être une liste [{ "start": "…Z", "end": "…Z" }] (end facultatif)');
  const lues = valeur.map((p, i) => {
    const ou = `[${i}]`;
    if (p === null || typeof p !== 'object' || Array.isArray(p))
      throw new Error(`${ou} doit être un objet { "start": "…Z", "end": "…Z" } (end facultatif)`);
    const inconnu = Object.keys(p).find(k => !CHAMPS_CREDITS.includes(k));
    if (inconnu !== undefined)
      throw new Error(`${ou} : champ inconnu « ${inconnu} » (champs acceptés : ${CHAMPS_CREDITS.join(', ')})`);
    const debut = lireBorne(p, 'start', ou);
    const fin = p.end === undefined ? null : lireBorne(p, 'end', ou);
    if (fin !== null && fin <= debut)
      throw new Error(`${ou} : « end » (${p.end}) doit être après « start » (${p.start})`);
    return { debut, fin };
  }).sort((a, b) => a.debut - b.debut);
  const chevauche = lues.findIndex((p, i) => i > 0 && p.debut < (lues[i - 1].fin ?? Infinity));
  if (chevauche !== -1) {
    const debut = new Date(lues[chevauche].debut).toISOString().slice(0, 16);
    throw new Error(`la période qui commence le ${debut}Z chevauche la précédente`);
  }
  return lues;
}

// Racine du dépôt sonar quand le code y est lancé (plugin/dashboard d'un clone ou d'un worktree, où .git est un
// fichier), sinon null : plugin installé par une application, ou paquet npm dans le node_modules d'un projet git.
export function racineSonar({ ici, existe, joindre = (a, b) => `${a}/${b}` }) {
  const plugin = joindre(ici, '..');
  const racine = joindre(plugin, '..');
  const manifeste = joindre(joindre(plugin, '.claude-plugin'), 'plugin.json');
  return existe(manifeste) && existe(joindre(racine, '.git')) ? racine : null;
}

// Dossiers de données que git ignore dans le dossier du code
export const DOSSIERS_DONNEES = ['data', 'donnees'];

// Message de refus d'un emplacement que git pourrait publier, ou null s'il est permis. Dans tout le dépôt sonar, seuls
// data/ et donnees/ du dossier du code sont permis, plus ce dossier lui-même pour les réglages (reglages: true).
// Pur : `relatif` est relatifReel (fichiers.mjs), pour qu'un lien, un nom court ou une autre casse ne trompe personne.
export function refusDansDepot({ racine, ici, chemin, origine, relatif, reglages = false }) {
  const dehors = /^(?:\.\.(?:[\\/]|$)|[A-Za-z]:[\\/]|[\\/])/;
  if (dehors.test(relatif(racine, chemin))) return null;
  const r = relatif(ici, chemin);
  if (r === '' ? reglages : DOSSIERS_DONNEES.includes(r.split(/[\\/]/)[0])) return null;
  return `${origine} (${chemin}) est dans le dépôt sonar (${racine}), hors de data/ ou donnees/ du tableau de bord : `
    + `les données pourraient être publiées. Choisir un dossier hors du dépôt, ou data/ (ou donnees/) dans ${ici}.`;
}

// Dossier de base des réglages et données (issue #19). Pur : les présences de fichiers sont passées par `existe`.
// CONSO_TOKENS_DIR non vide → ce dossier. Sinon, dossier du code contenant .git, config.local.json ou donnees/, ou
// placé dans un dépôt sonar (racineSonar) → mode « clone », base = dossier du code (comportement d'origine). Sinon
// (paquet npm ou plugin installé) → mode « paquet », base = <maison>/.conso-tokens. CONSO_TOKENS_SONAR=1 (posé par
// « update --sonar ») donne toujours le mode « paquet » : le bouton de sonar garde une seule archive, d'où qu'il soit
// lancé. Le mode sert aussi aux messages et au contrôle du dépôt.
export const INDICES_CLONE = ['.git', 'config.local.json', 'donnees'];
export function choisirBase({ ici, existe, env = {}, maison, joindre = (a, b) => `${a}/${b}` }) {
  const clone = env.CONSO_TOKENS_SONAR !== '1'
    && (INDICES_CLONE.some(n => existe(joindre(ici, n))) || racineSonar({ ici, existe, joindre }) !== null);
  const mode = clone ? 'clone' : 'paquet';
  let force = typeof env.CONSO_TOKENS_DIR === 'string' && env.CONSO_TOKENS_DIR.trim()
    ? env.CONSO_TOKENS_DIR.trim()
    : null;
  // « ~ » / « ~/… » = dossier personnel ; un chemin relatif dépendrait du dossier courant
  // (deux bases selon où l'on tape) → refus
  if (force && (force === '~' || /^~[\\/]/.test(force)))
    force = force === '~' ? maison : joindre(maison, force.slice(2));
  if (force && !/^([A-Za-z]:[\\/]|[\\/])/.test(force))
    throw new Error(`CONSO_TOKENS_DIR (${force}) doit être un chemin absolu ou commencer par ~/`);
  return { mode, base: force ?? (mode === 'clone' ? ici : joindre(maison, '.conso-tokens')), force: force !== null };
}

// Noms anglais (lot 1, 17/11) : chaque réglage s'écrit sous son nom anglais OU son ancien nom français,
// jamais les deux.
// nomsAnciens rend une copie de la config avec les anciens noms
// (ceux que lisent config.mjs, lireCycle, lireResets… inchangés).
// Mêmes noms pour les champs de weeklyReset (day, hourUTC) et des entrées de resets (when) ;
// type « weekly » = « hebdo », « fable » = « fable ».
const PAIRES_CLES = [['dataDir', 'dossierDonnees'], ['projectPattern', 'motifProjet'],
  ['renameProjects', 'renommerProjets'],
  ['weeklyReset', 'remiseAZero'], ['plans', 'forfaits'], ['gaps', 'trous']];
const PAIRES_CHAMPS_CYCLE = [['day', 'jour'], ['hourUTC', 'heureUTC']];
const PAIRE_CHAMP_RESET = ['when', 'quand'];
function unNomParChamp(objet, paires, ou) {
  // refusé plus loin, avec son propre message
  if (objet === null || typeof objet !== 'object' || Array.isArray(objet)) return objet;
  const copie = { ...objet };
  for (const [nouveau, ancien] of paires) {
    if (objet[nouveau] !== undefined && objet[ancien] !== undefined)
      throw new Error(`${ou} : « ${nouveau} » et « ${ancien} » sont deux noms du même champ, n'en garder qu'un`);
    if (objet[nouveau] !== undefined) { copie[ancien] = objet[nouveau]; delete copie[nouveau]; }
  }
  return copie;
}
export function nomsAnciens(c) {
  const copie = { ...c };
  for (const [nouveau, ancien] of PAIRES_CLES) {
    if (c[nouveau] !== undefined && c[ancien] !== undefined)
      throw new Error(`« ${nouveau} » et « ${ancien} » sont deux noms du même réglage, n'en garder qu'un`);
    if (c[nouveau] !== undefined) { copie[ancien] = c[nouveau]; delete copie[nouveau]; }
  }
  if (copie.remiseAZero !== undefined)
    copie.remiseAZero = unNomParChamp(copie.remiseAZero, PAIRES_CHAMPS_CYCLE, 'weeklyReset');
  if (Array.isArray(copie.resets)) copie.resets = copie.resets.map((r, i) => {
    const ou = `resets[${i}]`;
    const entree = unNomParChamp(r, [PAIRE_CHAMP_RESET], ou);
    return entree !== null && typeof entree === 'object' && entree.type === 'weekly'
      ? { ...entree, type: 'hebdo' } : entree;
  });
  return copie;
}

// Cache (clé cache, 24/11) : durée de vie et seuil d'écriture des reconstructions, pour la conversation principale
// (main) et les sous-agents (subagents). ttl : « auto » (lue dans les journaux, appel par appel), « 5m » ou « 1h »
// (forcée) ; minWrite : jetons écrits en cache à partir desquels une perte de cache compte.
// Clé nouvelle : nom anglais seulement.
export const CACHE_DEFAUT = {
  principal: { ttl: 'auto', ecritureMin: 20000 },
  sousAgent: { ttl: 'auto', ecritureMin: 10000 }
};
const TTLS = ['auto', '5m', '1h'];
export function lireCache(valeur) {
  const objet = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (valeur === undefined)
    return { principal: { ...CACHE_DEFAUT.principal }, sousAgent: { ...CACHE_DEFAUT.sousAgent } };
  if (!objet(valeur))
    throw new Error('doit être un objet { "main": { "ttl": "auto", "minWrite": 20000 }, "subagents": { … } }');
  const inconnue = Object.keys(valeur).find(k => !['main', 'subagents'].includes(k));
  if (inconnue) throw new Error(`clé inconnue « ${inconnue} » (main ou subagents)`);
  const lire = (nom, defaut) => {
    const v = valeur[nom];
    if (v === undefined) return { ...defaut };
    if (!objet(v)) throw new Error(`« ${nom} » doit être un objet { "ttl": …, "minWrite": … }`);
    const champ = Object.keys(v).find(k => !['ttl', 'minWrite'].includes(k));
    if (champ) throw new Error(`« ${nom} » : champ inconnu « ${champ} » (ttl ou minWrite)`);
    const ttl = v.ttl ?? defaut.ttl;
    if (!TTLS.includes(ttl)) throw new Error(`« ${nom}.ttl » : ${JSON.stringify(ttl)}, attendu "auto", "5m" ou "1h"`);
    const ecritureMin = v.minWrite ?? defaut.ecritureMin;
    if (!Number.isInteger(ecritureMin) || ecritureMin < 1)
      throw new Error(`« ${nom}.minWrite » : entier positif attendu, reçu ${JSON.stringify(ecritureMin)}`);
    return { ttl, ecritureMin };
  };
  return { principal: lire('main', CACHE_DEFAUT.principal), sousAgent: lire('subagents', CACHE_DEFAUT.sousAgent) };
}

// Objectif de contexte (clé contextGoal, issue #16) : part maximale des appels au-delà de 150k, en pourcentage entier
// (0.4 = « moins de 40 % ») ; un pourcentage décimal donnerait des textes comme « moins de 37,5 % ». Le seuil de 150k
// reste fixe (les tranches de contexte de l'export en dépendent). Clé nouvelle : nom anglais seulement.
export const OBJECTIF_CONTEXTE_DEFAUT = { partMax: 0.5 };
export function lireObjectifContexte(valeur) {
  if (valeur === undefined) return { ...OBJECTIF_CONTEXTE_DEFAUT };
  if (valeur === null || typeof valeur !== 'object' || Array.isArray(valeur))
    throw new Error('doit être un objet { "maxShare": 0.5 }');
  const champ = Object.keys(valeur).find(k => k !== 'maxShare');
  if (champ) throw new Error(`champ inconnu « ${champ} » (seul maxShare existe ; le seuil de 150k est fixe)`);
  // Champ présent mais null : refusé (pas le défaut en silence)
  const p = Object.hasOwn(valeur, 'maxShare') ? valeur.maxShare : OBJECTIF_CONTEXTE_DEFAUT.partMax;
  // Arrondi au centième pour comparer : 0.29 * 100 vaut 28.999999999999996
  // Pourcentage arrondi entre 1 et 100 : sans ce contrôle, 1e-11 passerait et donnerait 0
  const r = typeof p === 'number' ? Math.round(p * 100) : NaN;
  if (!(r >= 1 && r <= 100) || Math.abs(p * 100 - r) > 1e-9) {
    throw new Error(
      `« maxShare » : nombre de 0.01 à 1 en pourcentage entier (ex. 0.4 = 40 %), reçu ${JSON.stringify(p)}`,
    );
  }
  return { partMax: r / 100 };
}

// Dossier des données sans chemin explicite (lot 1, 17/11) : « donnees » seulement si c'est le seul présent
// (installation antérieure), sinon « data ». Les deux présents → arrêt avant toute écriture.
// Pur : présences passées par `existe`.
export function choisirDossierDonnees({ base, existe, joindre = (a, b) => `${a}/${b}` }) {
  const data = existe(joindre(base, 'data')), donnees = existe(joindre(base, 'donnees'));
  if (data && donnees)
    throw new Error(`dossiers « data » et « donnees » présents dans ${base} : n'en garder qu'un (ou fixer dataDir)`);
  return donnees ? 'donnees' : 'data';
}

// Nom affiché d'un dossier de travail à partir de la clé des journaux (ex. « C--Users-moi-Documents-Code-projet »)
// ou d'un ancien champ `projet` archivé avant #69 (idempotent). Les règles de l'utilisateur (`renommer`, puis `motif`)
// passent avant le regroupement par défaut des dossiers temporaires de Claude Desktop pour rester surchargeables.
export const NOM_SCRATCH_CLAUDE_DESKTOP = 'Claude Desktop (scratch)';
// Dossier d'appli Claude Desktop avant scratch-workspaces (Local/Roaming, Application Support, .config/.local) :
// un dossier utilisateur sous ~/Documents/claude/… ou ~/.claude/… n'est jamais regroupé à tort.
const SCRATCH_WORKSPACES =
  '(?:^|-)(?:Local|Roaming|Application-Support|config|share)-Claude-(?:.*-)?scratch-workspaces(?:-|$)';
const SCRATCH_TEMP = '(?:^|-)(?:temp|tmp)-claude-(?:.*-)?scratchpad(?:$|-)';
const SCRATCH_CLAUDE_DESKTOP = new RegExp(`${SCRATCH_WORKSPACES}|${SCRATCH_TEMP}`, 'i');
export function fabriquerNomProjet({ maison = '', motif = null, renommer = [] } = {}) {
  const prefixe = maison ? maison.replace(/[^A-Za-z0-9]/g, '-') + '-' : '';
  const prefixeBas = prefixe.toLowerCase();
  return function nomProjet(cle) {
    if (cle === 'Cowork') return 'Cowork';
    for (const [re, nom] of renommer) if (re.test(cle)) return nom;
    if (cle === NOM_SCRATCH_CLAUDE_DESKTOP) return NOM_SCRATCH_CLAUDE_DESKTOP;
    const sans = cle.replace(/--claude-worktrees.*$/i, '');
    const extrait = motif && sans.match(motif)?.[1];
    if (extrait) return extrait;
    const court = prefixe && sans.toLowerCase().startsWith(prefixeBas) ? sans.slice(prefixe.length) || sans : sans;
    if (SCRATCH_CLAUDE_DESKTOP.test(court)) return NOM_SCRATCH_CLAUDE_DESKTOP;
    return court;
  };
}

// Périodes où les journaux manquent (clé trous / gaps) : [[début, fin, raison], …].
// Les bornes AAAA-MM-JJ doivent être des dates calendaires réelles (une date impossible donne NaN dans tables.mjs et
// vide les séries) et rester dans des années plausibles (sinon les boucles jour par jour exploseraient).
const FORME_DATE_TROU = /^\d{4}-\d{2}-\d{2}$/;
const ANNEE_MIN_TROU = 2020;
function dateCalendaire(texte, quoi, anneeMax) {
  const ms = typeof texte === 'string' && FORME_DATE_TROU.test(texte) ? Date.parse(`${texte}T12:00:00Z`) : NaN;
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== texte) {
    throw new Error(
      `${quoi} doit être une date réelle AAAA-MM-JJ (ex. "2026-01-10"), reçu ${JSON.stringify(texte)}`,
    );
  }
  const annee = +texte.slice(0, 4);
  if (annee < ANNEE_MIN_TROU || annee > anneeMax) {
    throw new Error(`${quoi} : année ${annee} hors de [${ANNEE_MIN_TROU}, ${anneeMax}]`);
  }
}

export function lireTrous(valeur, anneeMax = new Date().getUTCFullYear() + 1) {
  if (valeur === undefined) return [];
  if (!Array.isArray(valeur)) throw new Error('doit être une liste [[début, fin, raison], …]');
  return valeur.map((entree, i) => {
    const ou = `[${i}]`;
    if (!Array.isArray(entree) || entree.length !== 3) {
      throw new Error(`${ou} doit être un triplet [début, fin, raison]`);
    }
    const [debut, fin, raison] = entree;
    dateCalendaire(debut, `${ou} début`, anneeMax);
    dateCalendaire(fin, `${ou} fin`, anneeMax);
    if (debut > fin) throw new Error(`${ou} : début (${debut}) est après fin (${fin})`);
    if (typeof raison !== 'string') {
      throw new Error(`${ou} « raison » doit être un texte, reçu ${JSON.stringify(raison)}`);
    }
    return [debut, fin, raison];
  });
}

// Fuseau horaire des jours calendaires (clé timeZone, issue #98) : nom IANA canonique (ex. « Europe/Paris »,
// « America/New_York »). Clé nouvelle : nom anglais seulement. Normalisé via Intl pour éviter tout faux écart de casse.
export const FUSEAU_DEFAUT = 'Europe/Paris';
export function lireFuseau(valeur) {
  if (valeur === undefined) return FUSEAU_DEFAUT;
  if (typeof valeur !== 'string' || !valeur.trim()) {
    throw new Error(`doit être un fuseau IANA non vide (ex. "Europe/Paris"), reçu ${JSON.stringify(valeur)}`);
  }
  const brut = valeur.trim();
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: brut }).resolvedOptions().timeZone;
  } catch {
    throw new Error(`fuseau IANA inconnu ${JSON.stringify(brut)} (ex. "Europe/Paris", "America/New_York")`);
  }
}

// Délai maximal par étape d'une mise à jour depuis le serveur local (clé updateTimeoutSeconds, issue #92) :
// entier en secondes entre 5 et 3600 (1 h), défaut 120 s. Clé nouvelle : nom anglais seulement.
export const DELAI_MAJ_MIN = 5;
export const DELAI_MAJ_MAX = 3600;
export const DELAI_MAJ_DEFAUT = 120;
export function lireDelaiMaj(valeur) {
  if (valeur === undefined) return DELAI_MAJ_DEFAUT;
  if (!Number.isInteger(valeur) || valeur < DELAI_MAJ_MIN || valeur > DELAI_MAJ_MAX) {
    throw new Error(
      `doit être un entier entre ${DELAI_MAJ_MIN} et ${DELAI_MAJ_MAX} (secondes), reçu ${JSON.stringify(valeur)}`,
    );
  }
  return valeur;
}

// Source Antigravity (clé antigravity, #130) : { "enabled": true } pour lire ses transcripts sous ~/.gemini, éteinte
// par défaut (aucune lecture hors de Claude Code sans l'avoir demandée). Un objet et non un booléen : les réglages à
// venir (quota partagé) y prendront place sans changer sa forme. Clé nouvelle : nom anglais seulement.
export function lireAntigravity(valeur) {
  if (valeur === undefined) return { active: false };
  if (valeur === null || typeof valeur !== 'object' || Array.isArray(valeur))
    throw new Error('doit être un objet { "enabled": true }');
  const champ = Object.keys(valeur).find(k => k !== 'enabled');
  if (champ !== undefined) throw new Error(`champ inconnu « ${champ} » (champ accepté : enabled)`);
  if (typeof valeur.enabled !== 'boolean')
    throw new Error(`« enabled » doit être true ou false, reçu ${JSON.stringify(valeur.enabled)}`);
  return { active: valeur.enabled };
}

// Comme une stratégie de groupe : la clé de config.local.json, si elle est là, l'emporte et verrouille l'interrupteur
// de la page. Valeurs brutes, undefined = pas de choix de ce côté.
export function choisirAntigravity(config, page) {
  const verrouille = config !== undefined;
  return { ...lireAntigravity(verrouille ? config : page), verrouille };
}
