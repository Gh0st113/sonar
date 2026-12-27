// Calculs et formateurs purs des graphiques et tableaux (aucun accès DOM ni D3).
// Testables directement sous Node sans simulation de page.
import { libelles } from './libelles.js';
import { LANGUES, tr } from './dico.js';
import { dansPeriode, semainesDansPeriode, sessionsDansPeriode } from './donnees.js';

export const JOUR_MS = 86_400_000;
export const SEMAINE_MS = 7 * JOUR_MS;

// Garde null tel quel : Number(null) vaudrait 0 et dessinerait un plafond à zéro.
export const nombreOuNul = v => (v == null ? null : Number(v));

// Somme où null veut dire « inconnu » : elle le reste tant qu'aucune valeur n'est connue, au lieu de devenir un faux 0
export const ajouterConnu = (somme, valeur) => (valeur == null ? somme : (somme ?? 0) + Number(valeur));

export const estSilence = r => r.silence === true || r.silence === 'true';

export const forfaitLigne = r => (libelles.vide(r?.forfait) ? '' : String(r.forfait));

export const libelleFois = nombre => (nombre === 1 ? tr('rec.fois1') : tr('rec.fois'));

export const causesPertes = (causes = libelles.CAUSES) => causes.filter(c => c !== 'compactage');

export function horsPC(r, ctx) {
  if (libelles.vide(r.horsEstime) || libelles.vide(r.pctFin)) return '';
  return `≈ ${ctx.dec(r.horsEstime)} ${tr('tip.pts')} ${tr('tip.sur')} ${r.pctFin} %`;
}

// Compteurs d'une semaine : un par partie si un reset la coupe, sinon la semaine elle-même (aussi pour un export
// d'avant les parties)
export const compteursDe = r => (r.parties?.length ? r.parties : [r]);

// Nom d'une partie, par les resets qui la bornent. L'heure à partir de trois parties : deux resets peuvent tomber le
// même jour. L'année si la semaine en touche deux.
export function nomPartie(parties, i, ctx, multi) {
  const debutDe = p => new Date(`${p.debutPartie}:00Z`);
  // Année du fuseau de la page, comme la date écrite : le 31 décembre à 23 h 30 UTC est déjà le 1er janvier à Paris
  const annee = p => ctx.jourParis(debutDe(p)).slice(0, 4);
  const avecAnnee = multi || annee(parties[0]) !== annee(parties.at(-1));
  const dater = p => {
    if (!p) return null;
    const quand = debutDe(p);
    return parties.length > 2 ? ctx.dateHeureParis(quand, avecAnnee) : ctx.jourCourt(ctx.jourParis(quand), avecAnnee);
  };
  return libelles.partie(i ? dater(parties[i]) : null, dater(parties[i + 1]), parties[i].enCours);
}

// Découpe la courbe du plafond en suites pleines (même forfait, comparaison sans casse) et ponts pointillés
// lors d’un changement de forfait.
export function suitesEtPontsPlafond(rows) {
  const cleForfait = f => String(f ?? '').toLowerCase();
  const suites = [];
  let suite = null;
  for (const r of rows) {
    if (r.changement) { suite = null; continue; }
    if (r.plafond == null) continue;
    const forfaitCle = cleForfait(r.forfait);
    if (!suite || suite.forfait !== forfaitCle) {
      suite = { forfait: forfaitCle, points: [] };
      suites.push(suite);
    }
    suite.points.push(r);
  }
  const ponts = [];
  let precedent = null;
  let coupe = false;
  for (const r of rows) {
    if (r.changement) coupe = true;
    if (r.plafond == null) continue;
    if (precedent && (coupe || precedent.changement || cleForfait(precedent.forfait) !== cleForfait(r.forfait))) {
      ponts.push([precedent, r]);
    }
    precedent = r;
    coupe = false;
  }
  return { suites, ponts };
}

// Recadre l’axe Y d’un nuage quand les valeurs restent groupées loin de zéro (> 45 % de vide sous le minimum),
// afin d’éviter d’écraser les points sur une ligne plate ; signale `brise: true` pour dessiner la coupure « // ».
export function domaineYNuage(valeurs, margeHaut = 1.08) {
  // Garde 0 pour qu’un point à zéro empêche la coupure d’axe au lieu de disparaître hors du cadre.
  const vals = valeurs.filter(v => Number.isFinite(v) && v >= 0);
  if (!vals.length) return { domaine: [0, 1], brise: false };
  let min = vals[0];
  let max = vals[0];
  for (const v of vals) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (max <= 0) return { domaine: [0, 1], brise: false };
  if (min > max * 0.45) {
    const etendue = Math.max(max - min, max * 0.08);
    const bas = Math.max(0, min - etendue * 0.35);
    const haut = max + etendue * 0.25;
    if (bas > 0) return { domaine: [bas, haut], brise: true };
  }
  return { domaine: [0, max * margeHaut || 1], brise: false };
}

function medianeTriee(valeurs) {
  const tries = [...valeurs].sort((a, b) => a - b);
  const milieu = Math.floor(tries.length / 2);
  return tries.length % 2 === 1 ? tries[milieu] : (tries[milieu - 1] + tries[milieu]) / 2;
}

function nombresFinis(groupe, lire) {
  const res = [];
  for (const r of groupe) {
    const brut = lire(r);
    if (libelles.vide(brut) || typeof brut === 'boolean') continue;
    const n = Number(brut);
    if (Number.isFinite(n)) res.push(n);
  }
  return res;
}

function bornesEtMediane(valeurs) {
  if (!valeurs.length) return { min: null, max: null, mediane: null };
  let min = valeurs[0];
  let max = valeurs[0];
  for (const v of valeurs) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max, mediane: medianeTriee(valeurs) };
}

// Regroupe les projections d’une même journée en moustache (min–max + médiane) quand le nuage est dense ou étroit,
// tout en gardant chaque limite atteinte (`pleins`) et chaque jour isolé (1 point) en point individuel.
export function grouperNuageParJour(rows, { estPlein, jourDe, actif }) {
  const pleins = [];
  const creux = [];
  for (const r of rows) {
    if (estPlein(r)) pleins.push(r);
    else creux.push(r);
  }
  if (!actif) return { pleins, creuxIndividuels: creux, moustaches: [] };

  const parJour = new Map();
  for (const r of creux) {
    const jour = jourDe(r);
    let groupe = parJour.get(jour);
    if (!groupe) {
      groupe = [];
      parJour.set(jour, groupe);
    }
    groupe.push(r);
  }

  const creuxIndividuels = [];
  const moustaches = [];
  for (const [jour, groupe] of parJour) {
    if (groupe.length === 1) {
      creuxIndividuels.push(groupe[0]);
      continue;
    }
    const temps = groupe
      .map(r => (r.t instanceof Date ? r.t.getTime() : new Date(r.t).getTime()))
      .filter(Number.isFinite);
    const plafonds = nombresFinis(groupe, r => r.plafond);
    if (!temps.length || !plafonds.length) continue;
    // Si la propriété `usd` existe (mode dollars ou jetons), ne jamais retomber sur `plafond` qui peut être en jetons.
    const usds = nombresFinis(groupe, r => ('usd' in r ? r.usd : r.plafond));
    const sorties = nombresFinis(groupe, r => r.sortie);
    const pcts = nombresFinis(groupe, r => r.pct);
    const statPlafond = bornesEtMediane(plafonds);
    const statUsd = bornesEtMediane(usds);
    const statSortie = bornesEtMediane(sorties);
    moustaches.push({
      jour,
      t: new Date(Math.round((Math.min(...temps) + Math.max(...temps)) / 2)),
      nb: groupe.length,
      min: statPlafond.min,
      max: statPlafond.max,
      mediane: statPlafond.mediane,
      minUsd: statUsd.min,
      maxUsd: statUsd.max,
      medUsd: statUsd.mediane,
      minSortie: statSortie.min,
      maxSortie: statSortie.max,
      medSortie: statSortie.mediane,
      medPct: pcts.length ? Math.round(medianeTriee(pcts)) : null,
    });
  }
  moustaches.sort((a, b) => a.t.getTime() - b.t.getTime());
  return { pleins, creuxIndividuels, moustaches };
}

// Somme des reconstructions du cache par fil et par cause sur la période choisie.
export function calculerSommeReconstructions(ctx) {
  const tableReconstructions = ctx.table('reconstructions');
  if (tableReconstructions.status !== 'ok') return null;
  const somme = new Map(libelles.FILS.map(f => [
    f,
    new Map(['total', ...libelles.CAUSES].map(c => [c, { cout: 0, jetons: 0, nombre: 0 }])),
  ]));
  for (const r of dansPeriode(tableReconstructions.data, ctx.periode, 'jour', ctx.dernierJour())) {
    const fil = libelles.vide(r.fil) ? 'principal' : r.fil;
    const cumul = somme.get(fil)?.get(r.cause);
    if (cumul) {
      cumul.cout += Number(r.cout);
      cumul.jetons += Number(r.jetons);
      cumul.nombre += Number(r.nombre);
    }
  }
  return somme;
}

export function formaterPartReconstructions(ctx) {
  const somme = calculerSommeReconstructions(ctx);
  if (!somme) return '—';
  const champ = ctx.champ();
  const sep = LANGUES[ctx.langue].sep;
  const pertes = causesPertes();
  const enJetons = champ === 'jetons', { jetons, jetonsPerdus } = libelles.PHRASES[ctx.langue];
  // Pertes = toutes les causes hors compactage (dont l’écriture du résumé reste inévitable).
  return libelles.FILS.map(fil => {
    const sommesFil = somme.get(fil);
    const total = sommesFil.get('total')[champ];
    const perdu = pertes.reduce((n, c) => n + sommesFil.get(c)[champ], 0);
    const compact = sommesFil.get('compactage')[champ];
    if (!total) return `${libelles.fil(fil)}${sep}—`;
    const motsPerdus = enJetons ? jetonsPerdus(perdu) : tr('rec.perdus');
    const montantCompact = ctx.fmt(compact) + (enJetons ? ` ${jetons(compact)}` : '');
    const partPerdue = `${ctx.fmt(perdu)} ${motsPerdus} (${ctx.pct(perdu / total)} ${tr('rec.part')})`;
    const partCompact = compact ? ` + ${montantCompact} ${tr('rec.compact')}` : '';
    return `${libelles.fil(fil)}${sep}${partPerdue}${partCompact}`;
  }).join(' · ');
}

function comparerBinaire(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function lignesTable(tables, nom) {
  const entree = tables?.[nom];
  if (Array.isArray(entree)) return entree;
  if (entree && entree.status === 'ok' && Array.isArray(entree.data)) return entree.data;
  return [];
}

// Pseudonymisation déterministe sur le jeu complet (`projets`, puis repli sur `sessions` pour tout dossier
// absent de `projets`) afin que « Dossier 1 » désigne toujours le même dossier quand on change de période.
export function construireAnonymatDossiers(tables) {
  const totaux = new Map();
  const ajouter = (nomBrut, cout, jetons) => {
    if (nomBrut == null || String(nomBrut) === '') return;
    const nom = String(nomBrut);
    const cumul = totaux.get(nom) ?? { cout: 0, jetons: 0 };
    cumul.cout += Number(cout) || 0;
    cumul.jetons += Number(jetons) || 0;
    totaux.set(nom, cumul);
  };
  for (const r of lignesTable(tables, 'projets')) ajouter(r?.projet, r?.cout, r?.jetons);
  const vusDansProjets = new Set(totaux.keys());
  for (const r of lignesTable(tables, 'sessions')) {
    const nom = r?.projet == null ? '' : String(r.projet);
    if (nom && !vusDansProjets.has(nom)) ajouter(nom, r?.cout, r?.jetons);
  }
  const tries = [...totaux.entries()].sort((a, b) => (
    (b[1].cout - a[1].cout)
    || (b[1].jetons - a[1].jetons)
    || comparerBinaire(a[0], b[0])
  ));
  const rangs = new Map();
  tries.forEach(([nom], i) => { rangs.set(nom, i + 1); });
  return rangs;
}

const CHAMPS_NOMBRES = ['appels', 'sousAgents', 'ctxMax', 'cout', 'jetons', 'partSousAgents', 'totalJetons'];

// Les dates formatées contiennent des espaces insécables, que personne ne tape
const pourRecherche = v => String(v ?? '').toLowerCase().replace(/\s/g, ' ');

// Filtre par période puis texte/dossier/modèle AVANT la coupe aux 30 plus grosses sessions,
// puis applique le tri courant (sur `correspondantes` au complet pour le CSV, et sur le top 30 pour le tableau).
export function filtrerSessions(lignes, {
  periode,
  dernierJour,
  filtre = {},
  tri = { champ: 'cout', sens: -1 },
  retenir = 'cout',
  locale = LANGUES[libelles.langue]?.locale,
  nomDossier = x => String(x ?? ''),
  nomModele = x => String(x ?? ''),
  dateAffichee = r => r.debut,
} = {}) {
  const dansLaPeriode = sessionsDansPeriode(lignes, periode, dernierJour);
  const texte = pourRecherche(filtre?.texte).trim();
  const projet = String(filtre?.projet ?? '');
  const modele = String(filtre?.modele ?? '');
  const filtreActif = Boolean(texte || projet || modele);

  const ensembleProjets = new Set();
  const ensembleModeles = new Set();
  for (const r of dansLaPeriode) {
    if (r.projet != null && String(r.projet) !== '') ensembleProjets.add(String(r.projet));
    if (r.modele != null && String(r.modele) !== '') ensembleModeles.add(String(r.modele));
  }
  // Conserve la valeur sélectionnée même absente de la nouvelle période pour laisser voir 0 et effacer.
  if (projet) ensembleProjets.add(projet);
  if (modele) ensembleModeles.add(modele);
  const comparerProjet = (a, b) => nomDossier(a).localeCompare(nomDossier(b), locale, { numeric: true });
  const comparerModele = (a, b) => nomModele(a).localeCompare(nomModele(b), locale);
  const projets = [...ensembleProjets].sort(comparerProjet);
  const modeles = [...ensembleModeles].sort(comparerModele);

  const correspondantes = dansLaPeriode.filter(r => {
    if (projet && String(r.projet ?? '') !== projet) return false;
    if (modele && String(r.modele ?? '') !== modele) return false;
    if (texte) {
      const champs = [r.session, nomDossier(r.projet), nomModele(r.modele), dateAffichee(r)];
      if (!champs.some(v => pourRecherche(v).includes(texte))) return false;
    }
    return true;
  });

  // Les 30 plus grosses dans l'unité affichée ; à égalité, l'autre unité départage
  const [premier, second] = retenir === 'jetons' ? ['jetons', 'cout'] : ['cout', 'jetons'];
  const ecart = (a, b, champ) => (Number(b[champ]) || 0) - (Number(a[champ]) || 0);
  const parTaille = correspondantes.slice().sort((a, b) => ecart(a, b, premier) || ecart(a, b, second));

  const champ = tri?.champ ?? 'cout';
  const sens = tri?.sens ?? -1;
  const estNombre = CHAMPS_NOMBRES.includes(champ);
  const comparer = (a, b) => {
    if (estNombre) return Number(a[champ] ?? 0) - Number(b[champ] ?? 0);
    if (champ === 'projet') {
      return nomDossier(a.projet).localeCompare(nomDossier(b.projet), locale, { numeric: true });
    }
    return String(a[champ] ?? '').localeCompare(String(b[champ] ?? ''), locale);
  };
  const toutesTriees = parTaille.slice().sort((a, b) => comparer(a, b) * sens);
  const affichees = parTaille.slice(0, 30).sort((a, b) => comparer(a, b) * sens);

  return {
    affichees,
    correspondantes: toutesTriees,
    totalFiltre: correspondantes.length,
    totalPeriode: dansLaPeriode.length,
    projets,
    modeles,
    filtreActif,
  };
}

export function formaterCompteSessions({ affichees, totalFiltre, totalPeriode, filtreActif }, ctx) {
  if (!totalPeriode) return '';
  const mot = totalPeriode <= 1 ? tr('sessions.compte.un') : tr('sessions.compte.pluriel');
  if (!filtreActif) {
    if (affichees.length < totalPeriode) return `${ctx.int(affichees.length)} / ${ctx.int(totalPeriode)} ${mot}`;
    return `${ctx.int(totalPeriode)} ${mot}`;
  }
  if (affichees.length < totalFiltre) {
    return `${ctx.int(affichees.length)} / ${ctx.int(totalFiltre)} (${ctx.int(totalPeriode)} ${mot})`;
  }
  return `${ctx.int(totalFiltre)} / ${ctx.int(totalPeriode)} ${mot}`;
}

const MOTIF_FORMULE_CSV = /^[\s\u00A0]*[=+\-@\t\r]/;

// Neutralise l’injection de formules tableur (Excel / LibreOffice / Sheets) sur toute chaîne de caractères,
// tout en gardant les vrais nombres finis (y compris négatifs) exploitables dans un tableur.
export function neutraliserFormuleCsv(texte) {
  if (texte == null) return '';
  if (typeof texte === 'number') return Number.isFinite(texte) ? String(texte) : '';
  const brut = String(texte);
  return MOTIF_FORMULE_CSV.test(brut) ? `'${brut}` : brut;
}

export function celluleCsv(valeur) {
  if (valeur == null) return '';
  if (typeof valeur === 'number') return Number.isFinite(valeur) ? String(valeur) : '';
  const texte = neutraliserFormuleCsv(String(valeur));
  if (/[,;"\n\r]/.test(texte)) return `"${texte.replace(/"/g, '""')}"`;
  return texte;
}

export function encoderCsv(entetes, lignes) {
  return [entetes, ...lignes].map(ligne => ligne.map(celluleCsv).join(',')).join('\r\n');
}

function nombreCsv(valeur) {
  if (libelles.vide(valeur) || typeof valeur === 'boolean') return '';
  const n = Number(valeur);
  return Number.isFinite(n) ? n : '';
}

function avecLangueCtx(ctx, fn) {
  const cible = ctx?.langue;
  if (!cible || cible === libelles.langue || !Object.hasOwn(LANGUES, cible)) return fn();
  const langueAvant = libelles.langue;
  const formatsAvant = libelles.formats;
  libelles.langue = cible;
  libelles.formats = LANGUES[cible];
  try {
    return fn();
  } finally {
    libelles.langue = langueAvant;
    libelles.formats = formatsAvant;
  }
}

export function construireCsvPlafond(ctx) {
  return avecLangueCtx(ctx, () => {
    const nomFichier = tr('csv.fichier.plafond');
    const entetes = [
      tr('csv.col.semaine'),
      tr('tip.forfait'),
      tr('tip.100'),
      tr('csv.col.consomme'),
      tr('csv.col.horsPC'),
      tr('csv.col.pctFin'),
      tr('csv.col.plafond'),
      tr('csv.col.plafondSortie'),
      tr('csv.col.consommeSortie'), // en dernier : les autres colonnes gardent leur place dans un tableur déjà fait
    ];
    const table = ctx.table?.('plafondsHebdo');
    const brutes = table?.status === 'ok'
      ? semainesDansPeriode(table.data, ctx.periode, 'semaine', ctx.dernierJour?.())
      : [];
    const lignes = brutes.map(r => [
      r.semaine ?? '',
      forfaitLigne(r),
      libelles.statutHebdo(r),
      nombreCsv(r.consomme),
      nombreCsv(r.horsEstime),
      nombreCsv(r.pctFin),
      nombreCsv(r.plafond),
      nombreCsv(r.sortie),
      nombreCsv(r.consommeSortie),
    ]);
    return { nomFichier, contenu: encoderCsv(entetes, lignes), nbLignes: lignes.length };
  });
}

export function construireCsvPlafondFable(ctx) {
  return avecLangueCtx(ctx, () => {
    const nomFichier = tr('csv.fichier.fable');
    const entetes = [
      tr('csv.col.fenetre'),
      tr('tip.100.fable'),
      tr('csv.col.consomme'),
      tr('csv.col.plafond'),
      tr('csv.col.plafondSortie'),
    ];
    const table = ctx.table?.('plafondsFable');
    const brutes = table?.status === 'ok'
      ? semainesDansPeriode(table.data, ctx.periode, 'semaine', ctx.dernierJour?.())
      : [];
    const lignes = brutes.map(r => [
      r.semaine ?? '',
      libelles.statutFable(r),
      nombreCsv(r.consomme),
      nombreCsv(r.plafond),
      nombreCsv(r.sortie),
    ]);
    return { nomFichier, contenu: encoderCsv(entetes, lignes), nbLignes: lignes.length };
  });
}
