// Chargement des tables exportées (chemins relatifs, sans cache), calculs dérivés et API locale de mise à jour.
// Module ESM pur hors fetch (sans DOM ni window), testable directement sous Node.

const JOUR_MS = 86_400_000;
const FUSEAU_DEFAUT = 'Europe/Paris';
const NOM_TABLE = /^[a-zA-Z0-9_-]+$/;
const NOMS_INTERDITS = new Set(['__proto__', 'constructor', 'prototype']);
const MOTIF_JOUR = /^\d{4}-\d{2}-\d{2}$/;
const MOTIF_MOIS = /^\d{4}-\d{2}$/;
const MOTIF_ANNEE = /^\d{4}$/;
const JOURS_PERIODE = { '7': 7, '30': 30, '90': 90, '365': 365 };

export const PERIODES_FIXES = Object.freeze(['7', '30', '90', '365', 'tout']);
export const PERIODE_DEFAUT = '90';

// Vérifie le format ISO et l'aller-retour calendaire réel (rejette ex. 2026-02-30).
export function jourIsoValide(s) {
  if (typeof s !== 'string' || !MOTIF_JOUR.test(s)) return false;
  const t = Date.parse(s + 'T12:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}

// Décode une plage personnalisée « AAAA-MM-JJ..AAAA-MM-JJ » (bornes valides et ordonnées) ou renvoie null.
export function extrairePlageDates(periode) {
  if (typeof periode !== 'string') return null;
  const parties = periode.split('..');
  if (parties.length !== 2) return null;
  const [debut, fin] = parties;
  if (!jourIsoValide(debut) || !jourIsoValide(fin) || debut > fin) return null;
  return [debut, fin];
}

export const periodeValide = p => (
  PERIODES_FIXES.includes(p)
  || MOTIF_ANNEE.test(String(p ?? ''))
  || extrairePlageDates(p) !== null
);

// Liste de repli si export/_tables.json manque (19 tables, resets, forfaits et promotions compris).
export const TABLES_DEFAUT = Object.freeze([
  'contexte', 'details', 'forfaits', 'heures', 'jours', 'modeles', 'mois', 'pentes', 'plafonds5h', 'plafondsFable',
  'plafondsHebdo', 'projets', 'promotions', 'reconstructions', 'reglages', 'resets', 'semaines', 'sessions', 'types',
]);

async function lireJson(url, fetchFn) {
  const reponse = await fetchFn(url, { cache: 'no-store' });
  const gen = reponse.headers ? reponse.headers.get('X-Conso-Gen') : null;
  if (!reponse.ok) return { ok: false, gen, data: [] };
  const data = await reponse.json();
  const valide = Array.isArray(data);
  return { ok: valide, gen, data: valide ? data : [] };
}

async function chargerLotInterne(fetchFn, tentative) {
  let noms = TABLES_DEFAUT;
  let genRef = null;
  try {
    const manifeste = await lireJson('export/_tables.json', fetchFn);
    genRef = manifeste.gen;
    if (manifeste.ok && manifeste.data.length) {
      const valides = manifeste.data.filter(
        n => typeof n === 'string' && NOM_TABLE.test(n) && !NOMS_INTERDITS.has(n),
      );
      if (valides.length) noms = [...new Set(valides)];
    }
  } catch {
    // Repli silencieux sur TABLES_DEFAUT si _tables.json est absent ou illisible.
  }

  const reponses = await Promise.all(noms.map(async nom => {
    try {
      const res = await lireJson(`export/${nom}.json`, fetchFn);
      return { nom, ...res };
    } catch {
      return { nom, ok: false, gen: null, data: [] };
    }
  }));

  // En cas de mise à jour glissée entre deux GET, la génération change : relancer une fois pour un lot cohérent.
  // Les null (mode statique sans X-Conso-Gen) sont ignorés pour ne pas relancer à tort.
  const genObservees = new Set([genRef, ...reponses.map(r => r.gen)].filter(Boolean));
  if (genObservees.size > 1 && tentative < 1) return chargerLotInterne(fetchFn, tentative + 1);

  const brutes = Object.create(null);
  for (const r of reponses) {
    brutes[r.nom] = r.ok ? { status: 'ok', data: r.data } : { status: 'error', data: [] };
  }
  return brutes;
}

function chargerLotEmbarque() {
  const el = globalThis.document?.getElementById?.('conso-data');
  if (!el) return null;
  let tables;
  try {
    tables = JSON.parse(el.textContent || '{}');
  } catch {
    return null;
  }
  if (!tables || typeof tables !== 'object' || Array.isArray(tables)) return null;
  const brutes = Object.create(null);
  for (const [nom, data] of Object.entries(tables)) {
    if (!NOM_TABLE.test(nom) || NOMS_INTERDITS.has(nom)) continue;
    brutes[nom] = Array.isArray(data) ? { status: 'ok', data } : { status: 'error', data: [] };
  }
  return brutes;
}

export function chargerLot(fetchFn = globalThis.fetch) {
  if (fetchFn === globalThis.fetch) {
    const embarque = chargerLotEmbarque();
    if (embarque) return Promise.resolve(embarque);
  }
  return chargerLotInterne(fetchFn, 0);
}

const cacheFuseaux = new Map();
const formateursJour = new Map();

function normaliserFuseau(valeur) {
  if (typeof valeur !== 'string') return FUSEAU_DEFAUT;
  const brut = valeur.trim();
  if (!brut) return FUSEAU_DEFAUT;
  if (cacheFuseaux.has(brut)) return cacheFuseaux.get(brut);
  let valide = FUSEAU_DEFAUT;
  try {
    valide = new Intl.DateTimeFormat('en-GB', { timeZone: brut }).resolvedOptions().timeZone;
  } catch {
    valide = FUSEAU_DEFAUT;
  }
  cacheFuseaux.set(brut, valide);
  return valide;
}

function formateurJour(fuseau) {
  const cible = normaliserFuseau(fuseau);
  let f = formateursJour.get(cible);
  if (!f) {
    f = new Intl.DateTimeFormat('sv-SE', { timeZone: cible });
    formateursJour.set(cible, f);
  }
  return f;
}

// Fuseau calendaire du jeu de données (lu dans reglages[0].timeZone, repli sur Europe/Paris si absent ou invalide).
export function fuseauDonnees(brutes) {
  const reglages = lireTable(brutes, 'reglages').data[0];
  return normaliserFuseau(reglages?.timeZone);
}

// Convertit un instant UTC exporté (« AAAA-MM-JJTHH:MM » sans Z, ou ISO complet) en jour calendaire du fuseau donné.
export function jourParisMoment(moment, fuseau = FUSEAU_DEFAUT) {
  const brut = String(moment ?? '');
  if (!brut) return '';
  const iso = /[zZ]|[+-]\d\d:\d\d$/.test(brut) ? brut : brut + ':00Z';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  return formateurJour(fuseau).format(new Date(t));
}

function lireTable(brutes, nom) {
  const entree = brutes?.[nom];
  if (Array.isArray(entree)) return { ok: true, data: entree };
  if (entree && entree.status === 'ok' && Array.isArray(entree.data)) {
    return { ok: true, data: entree.data };
  }
  return { ok: false, data: [] };
}

const TABLES_JOURS = ['jours', 'types', 'contexte', 'projets', 'modeles', 'reconstructions'];

// Tous les jours calendaires présents dans le jeu de données : servent d'ancre unique aux filtres de période
// et à la détection des années disponibles, sans jamais élargir silencieusement une table clairsemée.
function collecterJoursParis(brutes, fuseau = fuseauDonnees(brutes)) {
  const jours = [];
  const noter = j => {
    if (typeof j === 'string' && MOTIF_JOUR.test(j)) jours.push(j);
  };
  for (const nom of TABLES_JOURS) {
    for (const r of lireTable(brutes, nom).data) noter(r?.jour);
  }
  for (const r of lireTable(brutes, 'sessions').data) {
    noter(r?.jour);
    noter(r?.jourFin);
  }
  for (const r of lireTable(brutes, 'pentes').data) {
    noter(jourParisMoment(r?.debut, fuseau));
    noter(jourParisMoment(r?.fin, fuseau));
  }
  for (const r of lireTable(brutes, 'plafonds5h').data) {
    noter(jourParisMoment(r?.moment, fuseau));
  }
  return jours;
}

export function ajouterJoursISO(jour, delta) {
  const t = Date.parse(jour + 'T12:00:00Z');
  if (!Number.isFinite(t)) return '';
  return new Date(t + delta * JOUR_MS).toISOString().slice(0, 10);
}

function dernierJourDuMois(mois) {
  const [an, m] = mois.split('-').map(Number);
  return new Date(Date.UTC(an, m, 0)).toISOString().slice(0, 10);
}

// Premier jour calendaire du jeu de données (repli sur mois ou semaines si seules ces tables sont fournies).
export function premierJourDonnees(brutes, fuseau = fuseauDonnees(brutes)) {
  let min = '';
  for (const j of collecterJoursParis(brutes, fuseau)) {
    if (!min || j < min) min = j;
  }
  if (min) return min;
  for (const r of lireTable(brutes, 'mois').data) {
    const m = r?.mois;
    if (typeof m === 'string' && MOTIF_MOIS.test(m)) {
      const debut = `${m}-01`;
      if (!min || debut < min) min = debut;
    }
  }
  if (min) return min;
  for (const [nom, cle] of [['semaines', 'debut'], ['plafondsHebdo', 'semaine']]) {
    for (const r of lireTable(brutes, nom).data) {
      const d = r?.[cle];
      if (typeof d === 'string' && MOTIF_JOUR.test(d)) {
        if (!min || d < min) min = d;
      }
    }
  }
  return min;
}

// Dernier jour calendaire du jeu de données (repli sur mois ou semaines si seules ces tables sont fournies).
export function dernierJourDonnees(brutes, fuseau = fuseauDonnees(brutes)) {
  let max = '';
  for (const j of collecterJoursParis(brutes, fuseau)) {
    if (j > max) max = j;
  }
  if (max) return max;
  for (const r of lireTable(brutes, 'mois').data) {
    const m = r?.mois;
    if (typeof m === 'string' && MOTIF_MOIS.test(m)) {
      const fin = dernierJourDuMois(m);
      if (fin > max) max = fin;
    }
  }
  if (max) return max;
  for (const [nom, cle] of [['semaines', 'debut'], ['plafondsHebdo', 'semaine']]) {
    for (const r of lireTable(brutes, nom).data) {
      const d = r?.[cle];
      if (typeof d === 'string' && MOTIF_JOUR.test(d)) {
        const fin = ajouterJoursISO(d, 6);
        if (fin > max) max = fin;
      }
    }
  }
  return max;
}

// Années calendaires distinctes (« AAAA ») couvertes par les jours/mois du jeu de données, triées.
export function anneesDonnees(brutes, fuseau = fuseauDonnees(brutes)) {
  const annees = new Set(collecterJoursParis(brutes, fuseau).map(j => j.slice(0, 4)));
  for (const r of lireTable(brutes, 'mois').data) {
    const m = r?.mois;
    if (typeof m === 'string' && MOTIF_MOIS.test(m)) annees.add(m.slice(0, 4));
  }
  if (!annees.size) {
    for (const [nom, cle] of [['semaines', 'debut'], ['plafondsHebdo', 'semaine']]) {
      for (const r of lireTable(brutes, nom).data) {
        const d = r?.[cle];
        if (typeof d === 'string' && MOTIF_JOUR.test(d)) annees.add(d.slice(0, 4));
      }
    }
  }
  return [...annees].sort();
}

// Bornes inclusives [borneDebut, borneFin] (« AAAA-MM-JJ » Paris) de la période, ou null pour « tout ».
export function bornesPeriode(periode, dernierJour) {
  if (periode === 'tout') return null;
  const plage = extrairePlageDates(periode);
  if (plage) return plage;
  if (MOTIF_ANNEE.test(String(periode ?? ''))) return [`${periode}-01-01`, `${periode}-12-31`];
  const nbJours = JOURS_PERIODE[periode];
  if (!nbJours) return null;
  if (!MOTIF_JOUR.test(String(dernierJour ?? ''))) return null;
  const debut = ajouterJoursISO(dernierJour, -(nbJours - 1));
  return debut ? [debut, dernierJour] : null;
}

// Tables journalières (`ref = 'jour'`) : garde les lignes dans [borneDebut, borneFin]. Sessions : sessionsDansPeriode.
// Si `dernierJour` n'est pas fourni, l'ancre est prise sur le maximum de `ref` dans `rows`.
export function dansPeriode(rows, periode, ref = 'jour', dernierJour) {
  if (periode === 'tout' || !rows.length) return rows;
  const ancre = dernierJour !== undefined
    ? dernierJour
    : rows.reduce((m, r) => {
      const val = String(r[ref] ?? '');
      return val > m ? val : m;
    }, '');
  if (JOURS_PERIODE[periode] && !ancre) return [];
  const bornes = bornesPeriode(periode, ancre);
  if (!bornes) return rows;
  const [debut, fin] = bornes;
  return rows.filter(r => {
    const val = String(r[ref] ?? r.jour ?? '');
    return val >= debut && val <= fin;
  });
}

// Sessions actives dans la période : de leur premier (`jour`) à leur dernier jour (`jourFin`), elles la croisent.
// Avec le seul `jourFin`, une session finie après minuit manquerait au jour choisi.
export function sessionsDansPeriode(rows, periode, dernierJour) {
  const ancre = dernierJour
    ?? rows.reduce((max, r) => (String(r.jourFin ?? '') > max ? String(r.jourFin) : max), '');
  if (JOURS_PERIODE[periode] && !ancre) return [];
  const bornes = bornesPeriode(periode, ancre);
  if (!bornes) return rows;
  const [debut, fin] = bornes;
  return rows.filter(r => {
    const dernier = String(r.jourFin ?? r.jour ?? '');
    return dernier >= debut && String(r.jour ?? dernier) <= fin;
  });
}

// Tables hebdomadaires (`semaines` sur `debut`, `plafondsHebdo` sur `semaine`) : garde les semaines dont la plage
// [debut, debut + 6 j] (7 jours UTC) chevauche [borneDebut, borneFin]. Même si une fenêtre de 7 × 24 h touche 8 jours
// calendaires de Paris, borner à +6 j évite qu'une semaine finissant le 1er janv. matin soit tirée dans la nouvelle
// année.
export function semainesDansPeriode(rows, periode, champ = 'debut', dernierJour) {
  if (periode === 'tout' || !rows.length) return rows;
  const ancre = dernierJour !== undefined
    ? dernierJour
    : rows.reduce((m, r) => {
      const fin = ajouterJoursISO(String(r[champ] ?? ''), 6);
      return fin > m ? fin : m;
    }, '');
  if (JOURS_PERIODE[periode] && !ancre) return [];
  const bornes = bornesPeriode(periode, ancre);
  if (!bornes) return rows;
  const [debut, fin] = bornes;
  return rows.filter(r => {
    const semDebut = String(r[champ] ?? '');
    const semFin = ajouterJoursISO(semDebut, 6);
    return semFin >= debut && semDebut <= fin;
  });
}

// Table mensuelle (`mois` = « AAAA-MM ») : garde les mois chevauchant [borneDebut, borneFin].
export function moisDansPeriode(rows, periode, dernierJour) {
  if (periode === 'tout' || !rows.length) return rows;
  const ancre = dernierJour !== undefined
    ? dernierJour
    : rows.reduce((m, r) => {
      const cle = String(r.mois ?? '');
      const fin = MOTIF_MOIS.test(cle) ? dernierJourDuMois(cle) : '';
      return fin > m ? fin : m;
    }, '');
  if (JOURS_PERIODE[periode] && !ancre) return [];
  const bornes = bornesPeriode(periode, ancre);
  if (!bornes) return rows;
  const moisDebut = bornes[0].slice(0, 7);
  const moisFin = bornes[1].slice(0, 7);
  return rows.filter(r => {
    const cle = String(r.mois ?? '');
    return cle >= moisDebut && cle <= moisFin;
  });
}

// Tables d'événements (`pentes` sur `fin`, `plafonds5h` sur `moment`) : filtre sur leur jour calendaire.
export function momentsDansPeriode(rows, periode, champ, dernierJour, fuseau = FUSEAU_DEFAUT) {
  if (periode === 'tout' || !rows.length) return rows;
  const ancre = dernierJour !== undefined
    ? dernierJour
    : rows.reduce((m, r) => {
      const j = jourParisMoment(r[champ], fuseau);
      return j > m ? j : m;
    }, '');
  if (JOURS_PERIODE[periode] && !ancre) return [];
  const bornes = bornesPeriode(periode, ancre);
  if (!bornes) return rows;
  const [debut, fin] = bornes;
  return rows.filter(r => {
    const j = jourParisMoment(r[champ], fuseau);
    return j >= debut && j <= fin;
  });
}

// `choix` : réglage à enregistrer avant la mise à jour (interrupteur « Lire Antigravity »)
export async function lancerMaj(fetchFn = fetch, choix = {}) {
  const reponse = await fetchFn('api/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(choix),
    cache: 'no-store',
  });
  let corps = {};
  try { corps = await reponse.json(); } catch {}
  return {
    ok: Boolean(reponse.ok && corps.ok),
    codeHttp: reponse.status,
    corps,
  };
}
