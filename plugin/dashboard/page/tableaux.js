// Tableaux des plafonds, et outils du tableau des sessions : filtres, compte affiché, boutons CSV.
import { libelles } from './libelles.js';
import { multiAnnees, tr } from './dico.js';
import { semainesDansPeriode } from './donnees.js';
import { compteursDe, formaterCompteSessions, horsPC, nomPartie, nombreOuNul } from './graphiques-calcul.js';
import { lignesResetsSemaine } from './graphiques-tendances.js';
import { noeud, sortieEcrite } from './vue-outils.js';

function remplirLigne(ligne, cellules) {
  for (const [val, cls] of cellules) {
    const td = document.createElement('td');
    td.textContent = val;
    if (cls) td.className = cls;
    ligne.append(td);
  }
}

export function synchroniserBoutonCsv(cible, actif) {
  const doc = globalThis.document;
  if (!doc?.querySelectorAll) return;
  for (const btn of doc.querySelectorAll(`[data-csv="${cible}"]`)) {
    btn.disabled = !actif;
  }
}

// Semaines dont le détail est ouvert : gardées quand le tableau est redessiné (unité, tri, largeur, langue)
const semainesOuvertes = new Set();
const SANS_VALEUR = '—';
const TRI_PLAFOND_DEFAUT = { champ: 'semaine', sens: -1 };

// Trier par état, c'est trier par % atteint ; « non mesurable » et « sans relevé » n'en ont pas
function pctEtat(r) {
  if (libelles.atteint(r)) return 100;
  return r.etat === 'depasse' ? null : nombreOuNul(r.pct);
}
const consommePlafond = (r, ctx) => nombreOuNul(ctx.enJetons() ? r.consommeSortie : r.consomme);
const valeurDuPlafond = (r, ctx) => nombreOuNul(ctx.enJetons() ? r.sortie : r.plafond);
// Semaine coupée par un reset : la plus haute valeur écrite dans ses lignes
const plusHaut = lire => (r, ctx) => {
  const connues = compteursDe(r).map(c => lire(c, ctx)).filter(v => v !== null);
  return connues.length ? Math.max(...connues) : null;
};
const VALEURS_TRI_PLAFOND = {
  semaine: r => r.semaine, etat: plusHaut(pctEtat), consomme: consommePlafond, plafond: plusHaut(valeurDuPlafond),
  horsPC: plusHaut(r => nombreOuNul(r.horsEstime)),
};

// Une valeur inconnue reste en bas dans les deux sens ; à égalité, la semaine la plus récente d'abord
export function trierPlafonds(lignes, { champ, sens }, ctx) {
  const lire = VALEURS_TRI_PLAFOND[champ] ?? VALEURS_TRI_PLAFOND.semaine;
  const recente = (a, b) => (a.semaine < b.semaine ? 1 : -1);
  return [...lignes].sort((a, b) => {
    const va = lire(a, ctx), vb = lire(b, ctx);
    if (va === vb) return recente(a, b);
    if (va === null) return 1;
    if (vb === null) return -1;
    return (va < vb ? -1 : 1) * sens;
  });
}

const instantUtc = iso => new Date(`${iso}:00Z`);
const fourchettePlafond = (r, ecrire) => (libelles.vide(r.fourchetteMin) ? '' : libelles.plage(
  ecrire(Number(r.fourchetteMin)), libelles.vide(r.fourchetteMax) ? null : ecrire(Number(r.fourchetteMax)),
));

// Ce que la ligne ne montre pas : [nom, valeur, portée], sans les champs vides. Semaine coupée par un reset : ce qui
// vaut pour la semaine et ce qui est propre à chaque compteur (une partie a un debutPartie) sont séparés.
function detailsPlafond(r, ctx, multi) {
  const enJetons = ctx.enJetons(), sortie = nombreOuNul(r.sortie), plafond = nombreOuNul(r.plafond);
  const borne = nombreOuNul(enJetons ? r.borneBasseSortie : r.borneBasse);
  const consommeSortie = nombreOuNul(r.consommeSortie), credits = nombreOuNul(r.coutCredits);
  const siVu = (v, formater) => (v === null ? '' : formater(v));
  // Crédits dans les deux unités : le consommé juste au-dessus est tantôt en dollars, tantôt en jetons
  const creditsSortie = siVu(nombreOuNul(r.sortieCredits), v => ` (${sortieEcrite(v, ctx)})`);
  const details = lignesResetsSemaine(r.semaine, ctx, multi).map(([, nom, valeur]) => [nom, valeur, 'semaine']);
  if (!libelles.vide(r.coupeeDepuis)) { // export d'avant les parties
    details.push([tr('detail.segment'), ctx.dateHeureParis(instantUtc(r.coupeeDepuis), multi), 'compteur']);
  }
  const fourchette = fourchettePlafond(r, ctx.usd);
  details.push(
    // La pastille abrège : ici, pourquoi « non mesurable » et le % lu. Un reset sans heure est déjà dit plus haut.
    [tr('tip.100'), r.etat === 'reset' ? '' : libelles.etatSeul(r), 'compteur'],
    [tr('detail.fourchette'), fourchette && libelles.incertaine(r) ? `${fourchette} (${tr('detail.incertaine')})`
      : fourchette, 'compteur'],
    [tr('tip.plafond'), plafond === null && borne ? `${tr('tip.au.moins')} ${ctx.fmt(borne)}` : '',
      'compteur'],
    enJetons ? [tr('detail.plafondUsd'), siVu(plafond, ctx.usd), 'compteur']
      : [tr('detail.plafondSortie'), siVu(sortie, ctx.compact), 'compteur'],
    enJetons ? [tr('tip.consomme.usd'), ctx.usd(Number(r.consomme))]
      : [tr('tip.consomme.sortie'), siVu(consommeSortie, ctx.compact)],
    [tr('tip.credits'), credits > 0 ? ctx.usd(credits) + creditsSortie : '', 'semaine'],
    [tr('tip.horsPC'), horsPC(r, ctx), 'compteur'],
    [tr('tip.forfait'), libelles.vide(r.forfait) ? '' : r.forfait, 'semaine'],
    [tr('tip.promo'), libelles.promo(r), 'compteur'],
    [tr('detail.indicatif'), libelles.vide(r.indicatifA) ? '' : `${r.indicatifDe} → ${r.indicatifA}`, 'compteur'],
  );
  let voulue = r.parties?.length ? 'semaine' : null;
  if (r.debutPartie) voulue = 'compteur';
  return details.filter(([, valeur, portee]) => valeur && (!voulue || !portee || portee === voulue));
}

// Consommé (barre) et plafond (trait), à la même échelle pour toutes les lignes affichées
function barrePlafond(consomme, plafond, max) {
  const part = v => `${Math.min(1, v / max) * 100}%`;
  const barre = noeud('i', 'cc-plafond-conso');
  barre.style.width = part(consomme ?? 0);
  const piste = noeud('div', 'cc-plafond-piste', barre);
  if (plafond !== null) {
    const trait = noeud('i', 'cc-plafond-trait');
    trait.style.left = part(plafond);
    piste.append(trait);
  }
  return piste;
}

const cellule = (classe, ...enfants) => noeud('td', classe, ...enfants);
const petit = texte => noeud('small', 'cc-plafond-note', texte);

// État, jauge, consommé, plafond et hors PC d'un compteur : une semaine, ou une partie de semaine coupée par un reset
function cellulesCompteur(r, ctx, max, notes = []) {
  const etat = libelles.etatHebdo(r), consomme = consommePlafond(r, ctx), plafond = valeurDuPlafond(r, ctx);
  // Connue en dollars seulement : en jetons, même conversion que le plafond, qui vient de la même mesure
  const convertir = v => (ctx.enJetons() ? Math.round(v * plafond / Number(r.plafond)) : v);
  const ecrite = plafond && Number(r.plafond) ? fourchettePlafond(r, v => ctx.fmt(convertir(v))) : '';
  // Deux bornes écrites comme le plafond ne diraient rien de plus que lui
  const fourchette = ecrite === libelles.plage(ctx.fmt(plafond), ctx.fmt(plafond)) ? '' : ecrite;
  const hors = nombreOuNul(r.horsEstime);
  return [
    cellule('', noeud('span', `cc-pastille cc-${etat.ton}`, etat.texte), ...notes),
    cellule('cc-plafond-large', barrePlafond(consomme, plafond, max)),
    cellule('cc-num', consomme === null ? SANS_VALEUR : ctx.fmt(consomme)),
    cellule('cc-num', noeud('b', '', plafond === null ? SANS_VALEUR : ctx.fmt(plafond)),
      ...(fourchette ? [petit(fourchette)] : [])),
    cellule('cc-num cc-hide-narrow', hors === null ? SANS_VALEUR : `≈ ${ctx.dec(hors)} ${tr('tip.pts')}`),
  ];
}

// Tête d'une semaine coupée : son total, sans jauge ni plafond, qui n'existent que par compteur. Les crédits Fable y
// sont, alors que les compteurs ne les comptent pas.
function cellulesTotal(r, ctx) {
  const consomme = consommePlafond(r, ctx), credits = nombreOuNul(ctx.enJetons() ? r.sortieCredits : r.coutCredits);
  return [
    cellule('', petit(libelles.compteurs(r.parties.length))), cellule('cc-plafond-large'),
    cellule('cc-num', consomme === null ? SANS_VALEUR : ctx.fmt(consomme), petit(tr('plafond.auTotal')),
      ...(credits > 0 ? [petit(`${tr('tip.credits')} ${ctx.fmt(credits)}`)] : [])),
    cellule(''), cellule('cc-hide-narrow'),
  ];
}

const listeDetails = details => noeud('dl', 'cc-plafond-detail', ...details
  .map(([nom, valeur]) => noeud('div', '', noeud('dt', '', nom), noeud('dd', '', valeur))));

function lignesPlafond(r, ctx, { max, multi, surligner }) {
  const parties = r.parties ?? [];
  const bouton = noeud('button', 'cc-plafond-ouvrir', ctx.jourCourt(r.semaine, multi));
  const id = `detail-plafond-${r.semaine}`;
  bouton.setAttribute('type', 'button');
  bouton.setAttribute('aria-controls', id);
  const reset = libelles.vide(r.coupeePremier) ? []
    : [petit(libelles.resetLe(ctx.jourCourt(ctx.jourParis(instantUtc(r.coupeePremier)), multi)))];
  const ligne = noeud('tr', `cc-plafond-ligne${parties.length ? ' cc-plafond-total cc-plafond-groupe' : ''}`,
    cellule('', bouton, ...(libelles.etatHebdo(r).enCours ? [petit(tr('en.cours'))] : [])),
    ...(parties.length ? cellulesTotal(r, ctx) : cellulesCompteur(r, ctx, max, reset)));
  ligne.dataset.key = r.semaine;
  const noms = parties.map((_, i) => nomPartie(parties, i, ctx, multi));
  const suites = parties.map((p, i) => noeud(
    'tr', `cc-plafond-ligne cc-plafond-partie${i < parties.length - 1 ? ' cc-plafond-groupe' : ''}`,
    cellule('', petit(noms[i])), ...cellulesCompteur(p, ctx, max),
  ));

  const contenu = noeud('td', '', listeDetails(detailsPlafond(r, ctx, multi)),
    ...parties.flatMap((p, i) => [petit(noms[i]), listeDetails(detailsPlafond(p, ctx, multi))]));
  contenu.colSpan = 6;
  const detail = noeud('tr', 'cc-plafond-suite', contenu);
  detail.id = id;

  const montrer = ouvert => {
    detail.hidden = !ouvert;
    bouton.setAttribute('aria-expanded', String(ouvert));
  };
  montrer(semainesOuvertes.has(r.semaine));
  // Le clic du bouton (souris, Entrée, Espace) remonte jusqu'ici : un seul écouteur par ligne
  const cliquer = ev => {
    // Texte sélectionné à la souris pour le copier : ce n'est pas un clic. detail vaut 0 au clavier, où une sélection
    // faite ailleurs dans la page ne doit rien bloquer.
    if (ev.detail && String(globalThis.getSelection?.() ?? '')) return;
    if (!semainesOuvertes.delete(r.semaine)) semainesOuvertes.add(r.semaine);
    montrer(semainesOuvertes.has(r.semaine));
  };
  for (const rangee of [ligne, ...suites]) {
    rangee.addEventListener('click', cliquer);
    for (const type of ['pointerenter', 'focusin']) rangee.addEventListener(type, () => surligner(r.semaine, true));
    for (const type of ['pointerleave', 'focusout']) rangee.addEventListener(type, () => surligner(r.semaine, false));
  }
  return [ligne, ...suites, detail];
}

export function dessinerTablePlafond(corpsTableau, ctx) {
  const tablePlafonds = ctx.table('plafondsHebdo');
  corpsTableau.replaceChildren();
  if (tablePlafonds.status !== 'ok') {
    synchroniserBoutonCsv('plafond', false);
    return;
  }
  const lignes = semainesDansPeriode(tablePlafonds.data, ctx.periode, 'semaine', ctx.dernierJour());
  synchroniserBoutonCsv('plafond', lignes.length > 0);
  const max = Math.max(...lignes.flatMap(compteursDe)
    .flatMap(r => [consommePlafond(r, ctx) ?? 0, valeurDuPlafond(r, ctx) ?? 0])) || 1;
  const multi = multiAnnees(lignes.map(r => r.semaine));
  // Même semaine sur le graphique au-dessus ; cherchée au survol, car il peut avoir été redessiné entre-temps
  const surligner = (semaine, actif) => {
    for (const zone of corpsTableau.closest?.('.cc-card')?.querySelectorAll('[data-semaine]') ?? []) {
      zone.classList.toggle('cc-semaine-survolee', actif && zone.dataset.semaine === semaine);
    }
  };
  for (const r of trierPlafonds(lignes, ctx.triPlafond ?? TRI_PLAFOND_DEFAUT, ctx)) {
    corpsTableau.append(...lignesPlafond(r, ctx, { max, multi, surligner }));
  }
}

// Fenêtre Fable coupée par un reset : son total, puis une ligne par compteur, au même format que la semaine
function lignesFenetreCoupee(r, ctx, multi, montantsDe) {
  const { parties } = r;
  const tete = noeud('tr', 'cc-plafond-groupe',
    cellule('', r.semaine), cellule('', petit(libelles.compteurs(parties.length))),
    cellule('cc-num', ctx.usd(Number(r.consomme)), petit(tr('plafond.auTotal'))), cellule('cc-num'),
    cellule('cc-num cc-hide-narrow'));
  tete.dataset.key = r.debutFenetre;
  return [tete, ...parties.map((p, i) => {
    const etat = libelles.etatHebdo(p), promo = libelles.promo(p);
    const ligne = noeud('tr', `cc-plafond-partie${i < parties.length - 1 ? ' cc-plafond-groupe' : ''}`,
      cellule('', petit(nomPartie(parties, i, ctx, multi))),
      cellule('', noeud('span', `cc-pastille cc-${etat.ton}`, etat.texte), ...(promo ? [petit(promo)] : [])));
    remplirLigne(ligne, montantsDe(p));
    return ligne;
  })];
}

export function dessinerTablePlafondFable(corpsTableau, ctx) {
  const tableFable = ctx.table('plafondsFable');
  corpsTableau.replaceChildren();
  if (tableFable.status !== 'ok' || !tableFable.data.length) {
    synchroniserBoutonCsv('plafondFable', false);
    return;
  }
  const fenetres = semainesDansPeriode(tableFable.data, ctx.periode, 'semaine', ctx.dernierJour());
  synchroniserBoutonCsv('plafondFable', fenetres.length > 0);
  const multi = multiAnnees(fenetres.map(r => r.semaine));
  const montants = r => [
    [ctx.usd(Number(r.consomme)), 'cc-num'],
    [r.plafond == null ? '' : ctx.usd(Number(r.plafond)), 'cc-num'],
    [r.sortie == null ? '' : ctx.compact(Number(r.sortie)), 'cc-num cc-hide-narrow'],
  ];
  for (const r of fenetres) {
    if (r.parties?.length) {
      corpsTableau.append(...lignesFenetreCoupee(r, ctx, multi, montants));
      continue;
    }
    const ligne = document.createElement('tr');
    ligne.dataset.key = r.debutFenetre || r.semaine;
    remplirLigne(ligne, [
      [r.semaine],
      [libelles.statutFable(r, iso => ctx.dateHeureParis(instantUtc(iso), multi))],
      ...montants(r),
    ]);
    corpsTableau.append(ligne);
  }
}

function remplirSelectFiltre(sel, libelleTous, valeurs, valeurCourante, {
  formater = v => v,
  cleOption = v => v,
} = {}) {
  const optTous = document.createElement('option');
  optTous.value = '';
  optTous.textContent = libelleTous;
  const options = valeurs.map(v => {
    const opt = document.createElement('option');
    opt.value = cleOption(v);
    opt.textContent = formater(v);
    return opt;
  });
  sel.replaceChildren(optTous, ...options);
  sel.value = valeurCourante ? cleOption(valeurCourante) : '';
  if (valeurCourante) sel.dataset.actif = 'true';
  else delete sel.dataset.actif;
}

// À appeler aussi quand la table est illisible : « Masquer dossiers » efface le texte cherché, qui peut être un nom
export function synchroniserRecherche(filtre) {
  for (const input of globalThis.document?.querySelectorAll?.('[data-sessions-recherche]') ?? []) {
    const texte = filtre?.texte ?? '';
    if (input.value !== texte) input.value = texte;
  }
}

// nomModele : nom lisible, alors que la valeur du filtre reste le code du modèle
export function synchroniserOutilsSessions(res, filtre, ctx, nomDossier, nomModele = m => m) {
  const doc = globalThis.document;
  if (!doc?.querySelectorAll) return;
  const cleDossier = d => (ctx.cleDossier ? ctx.cleDossier(d) : String(d ?? ''));
  for (const sel of doc.querySelectorAll('[data-sessions-projet]')) {
    remplirSelectFiltre(sel, tr('sessions.projet.tous'), res.projets, filtre.projet, {
      formater: nomDossier,
      cleOption: cleDossier,
    });
  }
  for (const sel of doc.querySelectorAll('[data-sessions-modele]')) {
    remplirSelectFiltre(sel, tr('sessions.modele.tous'), res.modeles, filtre.modele, {
      formater: nomModele,
    });
  }
  synchroniserRecherche(filtre);
  const compte = formaterCompteSessions(res, ctx);
  for (const el of doc.querySelectorAll('[data-sessions-compte]')) {
    el.textContent = compte;
  }
  for (const btn of doc.querySelectorAll('[data-sessions-reset]')) {
    btn.hidden = !res.filtreActif;
  }
}
