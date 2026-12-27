// Dessins de la page commune aux deux sources (#152) : semaine de forfait, chiffres clés, cases des modèles, cartes des
// heures, types de jetons, contexte, dossiers, sessions et qualité des données. Les calculs sont dans vue-calcul.js,
// les tendances dans graphiques-tendances.js.
import { brancherApercu, viderApercu } from './apercu.js';
import { libelles } from './libelles.js';
import { LANGUES, tr, multiAnnees, formaterPlageCourte } from './dico.js';
import { SEMAINE_MS } from './graphiques-calcul.js';
import { creerDefilement, creerInfobulle } from './graphiques-socle.js';
import {
  dessinerLegendeTendances, dessinerSousTitreTendances, dessinerTendances, dessinerTitreTendances,
} from './graphiques-tendances.js';
import { surServeurLocal } from './maj.js';
import { synchroniserBoutonCsv, synchroniserOutilsSessions, synchroniserRecherche } from './tableaux.js';
import { elementModele } from './modeles.js';
import {
  HEURES_PAR_TRANCHE, calculerAge, calculerChiffresCles, calculerContexte, calculerDossiers, calculerForfait,
  calculerHeures, calculerJour, calculerModeles, calculerQualite, calculerQualiteClaude, calculerQuota, calculerResume,
  calculerRythme, calculerTypes, compterSansPrix, dateSession, lireSessions, mentionsSession, modeleFiltre, partFamille,
} from './vue-calcul.js';
import {
  barreProportion, caseElement, cout, jetons, ligneAutre, noeud, phrases, preparerZone, siConnu, sortieEcrite, valeur,
} from './vue-outils.js';

// Au millième de dollar : une réponse coûte souvent moins d'un centime
const moyenne = (v, ctx) => (ctx.enJetons() ? jetons(v, ctx) : siConnu(v, ctx.usdMillieme, tr('valeur.inconnue')));
const estAntigravity = ctx => ctx.source === 'antigravity';

function pastille([texte, grave]) {
  return noeud('span', `cc-pastille ${grave ? 'cc-ko' : 'cc-info'} cc-sans-tarif`, texte);
}

// Redessiner détruit le bouton cliqué : le focus revient sur son remplaçant, pour continuer au clavier
function remplirBoutons(el, boutons) {
  const cle = el.contains(document.activeElement) ? document.activeElement.dataset.cle : undefined;
  el.replaceChildren(...boutons);
  if (cle !== undefined) boutons.find(b => b.dataset.cle === cle)?.focus({ preventScroll: true });
}

function dessinerResume(el, ctx) {
  const r = calculerResume(ctx);
  if (!r || r.total === undefined) { el.textContent = '—'; return; }
  const multi = multiAnnees([r.debut, r.fin]);
  const total = valeur(r.total, ctx), avant = r.avant === null ? null : valeur(r.avant, ctx);
  // Le $ est déjà dans un montant ; « jetons » suit le premier montant connu, une fois les deux comparés
  const unite = v => (ctx.enJetons() && v !== null ? ` ${libelles.PHRASES[ctx.langue].jetons(v)}` : '');
  const morceaux = phrases(ctx).resume({
    debut: ctx.jourCourt(r.debut, multi), fin: ctx.jourCourt(r.fin, multi), unJour: r.n === 1, n: ctx.int(r.n),
    total: total + unite(r.total), avant: r.total === null && avant !== null ? avant + unite(r.avant) : avant,
    modele: r.modele ? ctx.nomModele(r.modele) : null,
    // Deux montants écrits pareil : un pourcentage à côté paraîtrait faux
    evolution: r.evolution === null || total === avant ? '' : ctx.evolution(r.evolution),
  });
  el.replaceChildren(...morceaux.map(([texte, gras]) => (gras ? noeud('b', '', texte) : texte)));
}

// Âge des données : sans lui, un total arrêté la veille passe pour celui de maintenant
export function dessinerAge(el, ctx, maintenant = Date.now()) {
  const age = calculerAge(ctx, maintenant);
  el.hidden = !age;
  if (!age) { el.replaceChildren(); return; }
  el.classList.toggle('cc-age-ancien', age.ancien);
  let texte;
  if (age.ancien) {
    const instant = new Date(age.genereLe), jour = ctx.jourParis(instant);
    const date = ctx.jourCourt(jour, multiAnnees([jour, ctx.jourParis(new Date(maintenant))]));
    // Sans serveur local, il n'y a pas de bouton à cliquer
    texte = phrases(ctx).ageAncien(`${date} ${tr('mot.a')} ${ctx.heureParis(instant)}`, surServeurLocal());
  } else {
    texte = phrases(ctx).age(age.minutes);
  }
  const point = noeud('i');
  point.setAttribute('aria-hidden', 'true'); // la couleur seule ne dit rien de plus que le texte
  el.replaceChildren(point, texte);
}

// Bas de la grande tuile : aujourd'hui, ou le dernier jour actif quand les données sont plus anciennes
function ligneJour(ctx) {
  const maintenant = Date.now(), j = calculerJour(ctx, maintenant);
  if (!j) return [];
  const annees = multiAnnees([j.jour, ctx.jourParis(new Date(maintenant))]);
  const texte = j.enCours ? tr('vue.aujourdhui') : phrases(ctx).dernierJour(ctx.jourCourt(j.jour, annees));
  return [noeud('span', 'cc-vue-jour', texte, noeud('b', '', valeur(j.valeur, ctx)))];
}

// Chiffres clés : un seul panneau, le premier en grand
function dessinerChiffresCles(el, ctx) {
  const s = calculerChiffresCles(ctx);
  el.classList.remove('dash-skeleton');
  if (!s) { el.replaceChildren(); return; }
  const p = phrases(ctx), enJetons = ctx.enJetons();
  // Sans valeur, pas de phrase : « inconnu par million » ou « total partiel » d'un total inconnu ne diraient rien
  const parMillion = s.parMillion === null ? '' : p.parMillion(ctx.usd(s.parMillion));
  const partiel = s.partiel && s.cout !== null ? tr('vue.partiel') : '';
  let sousReponse = s.parReponse === null ? '' : tr('vue.sansSession');
  if (s.modele && s.parReponseTous !== null) sousReponse = p.tousModeles(moyenne(s.parReponseTous, ctx));
  else if (s.appels && s.sessions && s.parSession !== null) sousReponse = p.parSession(valeur(s.parSession, ctx));
  const sousSessions = p.sousAgents(s.sessionsAvecSousAgents, ctx.int(s.sessionsAvecSousAgents));
  const blocs = [
    enJetons
      ? [tr('vue.jetonsConsommes'), jetons(s.jetons, ctx), tr('vue.jetonsConsommes.sous')]
      : [tr('vue.equivalent'), cout(s.cout, ctx), tr('vue.equivalent.sous') + partiel],
    [tr('tip.reponses'), ctx.int(s.appels), s.modele ? ctx.nomModele(s.modele) : tr('vue.sousAgentsCompris')],
    // Avec un modèle choisi, ses autres sessions (où il n'est pas le principal) ne sont pas comptées : le titre le dit
    [s.modele ? tr('vue.sessionsPrincipal') : tr('vue.sessions'), s.sessionsLues ? ctx.int(s.sessions) : '—',
      s.sessionsLues ? sousSessions : ''],
    enJetons ? [tr('vue.equivalent'), cout(s.cout, ctx), parMillion + partiel]
      : [tr('tip.jetons'), jetons(s.jetons, ctx), parMillion],
    [enJetons ? tr('vue.jetonsParReponse') : tr('vue.parReponse'),
      s.appels ? moyenne(s.parReponse, ctx) : '—', sousReponse],
    [tr('vue.relu'), s.appels ? siConnu(s.partRelue, ctx.pctFin, tr('valeur.nonFournie')) : '—',
      s.partRelue === null ? '' : tr('vue.relu.sous')],
    [enJetons ? tr('vue.jetonsParJour') : tr('vue.parJour'), s.joursActifs ? valeur(s.parJourActif, ctx) : '—',
      p.joursActifs(s.joursActifs, ctx.int(s.joursActifs), ctx.int(s.jours))],
  ];
  el.replaceChildren(...blocs.map(([titre, chiffre, sous], i) => noeud(
    'div', i ? 'cc-vue-cle' : 'cc-vue-cle cc-vue-grand',
    noeud('span', '', titre), noeud('strong', 'cc-vue-chiffre', chiffre), noeud('span', '', sous),
    ...(i ? [] : ligneJour(ctx)),
  )));
}

function dessinerEtincelle(valeurs) {
  const d3 = globalThis.d3;
  const pas = 100 / valeurs.length, max = Math.max(...valeurs) || 1;
  const svg = d3.create('svg').attr('viewBox', '0 0 100 34').attr('preserveAspectRatio', 'none')
    .attr('aria-hidden', 'true');
  svg.append('line').attr('x2', 100).attr('y1', 33.5).attr('y2', 33.5).attr('stroke', 'var(--color-border-line)');
  svg.selectAll('rect').data(valeurs).join('rect')
    .attr('x', (v, i) => i * pas + pas * 0.15).attr('width', pas * 0.7)
    .attr('y', v => 33 - v / max * 31).attr('height', v => v / max * 31)
    .attr('fill', 'var(--cc-vue-c)');
  return svg.node();
}

function carteModele(m, ctx) {
  const choisi = modeleFiltre(ctx);
  const bouton = noeud('button', choisi && choisi !== m.modele ? 'cc-vue-element cc-vue-efface' : 'cc-vue-element');
  bouton.setAttribute('type', 'button');
  bouton.dataset.cle = m.modele;
  bouton.setAttribute('aria-pressed', String(choisi === m.modele));
  bouton.style.setProperty('--cc-vue-c', elementModele(m.modele).couleur);
  bouton.addEventListener('click', () => ctx.choisirModele?.(m.modele));
  const part = noeud(
    'span', 'cc-vue-part', noeud('b', '', siConnu(m.part, ctx.pctFin, '—')),
    ctx.enJetons() ? tr('vue.desJetons') : tr('vue.duCout'),
  );
  // Une réserve sur le prix reste près du coût : sur la part en dollars, ou sur la ligne « Coût » en jetons.
  // Jamais sous le nom : les cartes voisines gardent leurs lignes alignées.
  const reserves = [];
  if (m.sansTarif) reserves.push(pastille([tr('modele.sansTarif'), true]));
  else if (m.suppose) reserves.push(pastille([tr('prix.suppose'), false]));
  if (!ctx.enJetons()) part.append(...reserves);
  const autre = ctx.enJetons()
    ? [tr('tip.cout'), cout(m.cout, ctx), reserves] : [tr('tip.jetons'), jetons(m.jetons, ctx)];
  const faits = [
    [tr('tip.reponses'), ctx.int(m.appels)], autre, [tr('vue.sortie'), jetons(m.sortie, ctx)],
    [tr('vue.parReponseCourt'), m.appels ? moyenne(m.parReponse, ctx) : '—'],
  ];
  bouton.append(
    noeud('span', 'cc-vue-tete', caseElement(m.modele, 'cc-vue-case'), part),
    noeud('span', 'cc-vue-valeur', noeud('span', 'cc-vue-nom', ctx.nomModele(m.modele)),
      noeud('span', 'cc-vue-chiffre', valeur(m.valeur, ctx))),
    dessinerEtincelle(m.etincelle),
    // Un bouton n'accepte que du texte : des spans, et non une liste de définitions
    noeud('span', 'cc-vue-faits', ...faits.map(([titre, v, mentions = []]) => noeud(
      'span', '', noeud('span', '', `${titre} `, ...mentions), noeud('span', '', v),
    ))),
  );
  return bouton;
}

function dessinerModeles(el, ctx) {
  el.classList.remove('dash-skeleton');
  remplirBoutons(el, calculerModeles(ctx).map(m => carteModele(m, ctx)));
}

function dessinerToutAfficher(el, ctx) {
  el.hidden = !ctx.filtreSessions.modele && !ctx.filtreSessions.projet;
}

// Rappelle le modèle choisi dans les cartes qu'il filtre, loin de sa case
function dessinerRappel(el, ctx) {
  const modele = modeleFiltre(ctx);
  el.hidden = !modele;
  el.replaceChildren(...(modele ? [caseElement(modele, 'cc-vue-puce'), ctx.nomModele(modele)] : []));
}

// Toutes versions réunies : les cases les séparent
function dessinerPartOpus(el, ctx) {
  const part = partFamille(ctx, 'Opus');
  el.textContent = part === null ? '' : phrases(ctx).partFamille('Opus', ctx.pctFin(part), ctx.enJetons());
}

const HEURE_MS = 36e5, DIX_MINUTES_MS = 6e5;
const jourEtHeure = (instant, ctx) => (
  `${ctx.jourLong(ctx.jourParis(instant))} ${tr('mot.a')} ${ctx.heureParis(instant)}`
);

// Prévision de la pastille : [phrase, alerte]
function phraseRythme(r, ctx) {
  const p = phrases(ctx).rythme;
  if (r.depasse) return [p.depasse(surServeurLocal()), true];
  if (r.plafondLe === null) {
    // De 1 à 99 % : « environ 100 % » en vert dirait le contraire de la couleur, et 0 % est réservé à rien du tout
    const borne = Math.min(0.99, Math.max(0.01, Math.round(r.prevision * 100) / 100));
    return [p.prevision(ctx.pct(r.prevision === 0 ? 0 : borne)), false];
  }
  // À moins de dix minutes près, l'arrondi annoncerait une avance qui n'existe pas
  if (r.fin - r.plafondLe < DIX_MINUTES_MS) return [p.prevision(ctx.pct(1)), true];
  // Une heure ronde suffit de loin ; près de la remise à zéro, elle pourrait tomber après
  const pas = r.fin - r.plafondLe > 3 * HEURE_MS ? HEURE_MS : DIX_MINUTES_MS;
  let vers = pas === HEURE_MS ? Math.round(r.plafondLe / pas) * pas : Math.floor(r.plafondLe / pas) * pas;
  // Plafond imminent : arrondi vers le bas, il s'écrirait avec une heure déjà passée
  if (vers < Date.now()) vers = Math.ceil(r.plafondLe / DIX_MINUTES_MS) * DIX_MINUTES_MS;
  const instant = new Date(vers);
  return [p.plafond(ctx.jourLong(ctx.jourParis(instant)), ctx.heureParis(instant), p.duree(r.fin - vers)), true];
}

// Sous la jauge : part de la semaine déjà écoulée, temps restant, et prévision (pas le premier jour)
function ligneRythme(fin, r, ctx) {
  const p = phrases(ctx).rythme;
  const texte = noeud('p', 'cc-muted');
  if (r) {
    const legende = noeud('i', 'cc-forfait-repere');
    legende.setAttribute('aria-hidden', 'true');
    texte.append(legende, `${p.ecoule(ctx.pct(r.ecoule), r.depuisReset, r.decale)} `);
  }
  texte.append(p.reset(jourEtHeure(new Date(fin), ctx)), noeud('b', '', p.duree(fin - Date.now())), '.');
  const ligne = noeud('div', 'cc-forfait-rythme', texte);
  if (r && r.prevision !== null) {
    const [phrase, alerte] = phraseRythme(r, ctx);
    ligne.append(noeud('span', `cc-pastille ${alerte ? 'cc-ko' : 'cc-ok'}`, phrase));
  }
  return ligne;
}

// Barre faite de tronçons [classe, part de 0 à 1], repère de la part de semaine écoulée, et total en toutes lettres
function ligneJauge(troncons, ecoule, total) {
  const barre = noeud('div', 'cc-forfait-barre', ...troncons.map(([classe, part]) => {
    const troncon = noeud('i', classe);
    troncon.style.width = `${part * 100}%`;
    return troncon;
  }));
  const piste = noeud('div', 'cc-forfait-piste', barre);
  piste.setAttribute('aria-hidden', 'true'); // mêmes chiffres en toutes lettres à côté et dessous
  if (ecoule !== null) {
    const repere = noeud('i', 'cc-forfait-repere');
    repere.style.left = `${ecoule * 100}%`;
    piste.append(repere);
  }
  return noeud('div', 'cc-forfait-ligne', piste, noeud('strong', 'cc-vue-chiffre', total));
}

// Aucune semaine connue : la carte garde son titre, car elle porte aussi le détail du cycle
function dessinerSansForfait(el, ctx) {
  const { status } = ctx.table('plafondsHebdo');
  if (status === 'loading') { el.replaceChildren(); return; }
  const raison = status === 'error' ? tr('etat.erreur') : tr('etat.absent');
  el.replaceChildren(noeud('h2', '', phrases(ctx).titreSansForfait), noeud('p', 'cc-muted', raison));
}

// Semaine de forfait en cours. Deux tons : ce PC, puis ce que les relevés ont repéré ailleurs. Leur somme est
// comparable au pourcentage de /usage ; ce PC seul paraîtrait en dessous.
function dessinerForfait(el, ctx) {
  const f = calculerForfait(ctx), p = phrases(ctx);
  el.classList.remove('dash-skeleton');
  if (!f) { dessinerSansForfait(el, ctx); return; }
  const { enCours } = f, rythme = calculerRythme(ctx, f);
  const debutSemaine = ctx.jourLong(ctx.jourParis(ctx.resetDu(f.semaine)));
  const avecUnite = v => (ctx.enJetons() ? sortieEcrite(v, ctx) : ctx.usd(v));
  const texte = p.forfait({
    conso: avecUnite(f.conso), plafond: f.plafond === null ? null : ctx.fmt(f.plafond),
    credits: f.credits > 0 && avecUnite(f.credits),
    reference: f.reference && ctx.jourCourt(f.reference), atteint: f.atteint, coupee: f.coupee,
    depuis: f.depuis && {
      conso: avecUnite(f.depuis.conso), plafond: f.depuis.plafond === null ? null : ctx.fmt(f.depuis.plafond),
      debutSemaine, mesureAvant: f.depuis.mesureAvant, atteint: f.depuis.atteint,
    },
    horsPC: f.horsPC ? ctx.pct(f.horsPC) : null, avant: f.avant === null ? null : ctx.fmt(f.avant),
  });
  const resetLe = f.depuis && jourEtHeure(new Date(`${f.depuis.instant}:00Z`), ctx);
  const titre = p.titreForfait(enCours, debutSemaine, resetLe);
  const contenu = [noeud('div', 'cc-forfait-tete', noeud('h2', '', titre), noeud('p', 'cc-muted', texte))];
  if (f.part !== null || f.atteint) {
    const total = f.atteint ? 1 : Math.min(1, f.part + f.horsPC);
    const troncons = [['', Math.max(0, total - f.horsPC)], ['cc-forfait-ailleurs', Math.min(total, f.horsPC)]];
    contenu.push(ligneJauge(troncons, rythme ? rythme.ecoule : null, ctx.pct(total)));
  }
  if (enCours) contenu.push(ligneRythme(ctx.resetDu(f.semaine).getTime() + SEMAINE_MS, rythme, ctx));
  el.replaceChildren(...contenu);
}

// Quota hebdo d'Antigravity : même carte que la semaine de forfait, mais le % est l'officiel, tel que relevé
function contenuQuota(q, nom, balise, ctx) {
  const p = phrases(ctx).quota;
  const jour = q.ouverture === null || q.fini ? null : ctx.jourLong(ctx.jourParis(new Date(q.ouverture)));
  const texte = q.fini
    ? p.fini(jourEtHeure(new Date(q.fin), ctx))
    : p.releve({ age: Date.now() - q.vuLe, atteint: q.part >= 1, pasCommencee: q.pasCommencee });
  const titre = p.titre(nom, {
    jour, pasCommencee: q.pasCommencee, depuisReset: q.depuisReset,
    resetVuLe: q.resetLe === null ? null : jourEtHeure(new Date(q.resetLe), ctx),
  });
  const contenu = [
    noeud('div', 'cc-forfait-tete', noeud(balise, '', titre), noeud('p', 'cc-muted', texte)),
    ligneJauge([['', q.part ?? 0]], q.rythme ? q.rythme.ecoule : null, q.part === null ? '—' : ctx.pct(q.part)),
  ];
  if (q.fin !== null && !q.fini) contenu.push(ligneRythme(q.fin, q.rythme, ctx));
  return contenu;
}

function dessinerQuotaGemini(el, ctx) {
  const { status } = ctx.table('quotas'), p = phrases(ctx).quota;
  el.classList.remove('dash-skeleton');
  if (status === 'loading') { el.replaceChildren(); return; }
  const q = calculerQuota(ctx, 'gemini');
  if (q) { el.replaceChildren(...contenuQuota(q, 'Gemini', 'h2', ctx)); return; }
  let raison = p.aucun;
  if (status === 'error') raison = tr('etat.erreur');
  else if (status !== 'ok') raison = p.ancienExport;
  el.replaceChildren(noeud('h2', '', p.titre('Gemini')), noeud('p', 'cc-muted', raison));
}

// Quota des modèles Claude et GPT d'Antigravity, dans un volet replié. Le volet et son intitulé restent en place d'un
// dessin à l'autre : ouvert, il ne se referme pas, et le clavier y garde sa place.
const quotaTiers = ctx => calculerQuota(ctx, '3p');
function dessinerQuotaTiers(el, ctx) {
  const q = quotaTiers(ctx);
  el.replaceChildren(...(q ? contenuQuota(q, phrases(ctx).quota.tiers, 'h3', ctx) : []));
}
function resumerQuotaTiers(el, ctx) {
  const q = quotaTiers(ctx);
  el.textContent = q ? phrases(ctx).quota.resume(q.part === null ? null : ctx.pct(q.part)) : '';
}

const nomsMoments = () => [tr('vue.nuit'), tr('vue.matin'), tr('vue.apresMidi'), tr('vue.soir')];
const nomsJours = () => [
  tr('jour.lundi'), tr('jour.mardi'), tr('jour.mercredi'), tr('jour.jeudi'), tr('jour.vendredi'), tr('jour.samedi'),
  tr('jour.dimanche'),
];

const CASE_H = 20, CREUX = 7; // hauteur d'une tranche ; vide entre deux moments de la journée
const hautTranche = i => i * CASE_H + Math.floor(i / 3) * CREUX;

// Six paliers discrets (0 + 5 niveaux calibrés pour séparer nettement creux, régime moyen et pics sur tous les grains)
const PALIERS_CHALEUR = [0, 18, 36, 56, 78, 100];
const SEUILS_CHALEUR = [0.12, 0.28, 0.48, 0.72];
function teintePalier(rang) {
  if (rang <= 0) return 'var(--cc-heures-vide)';
  if (rang >= 5) return 'var(--cc-accent)';
  return `color-mix(in oklab, var(--cc-accent) ${PALIERS_CHALEUR[rang]}%, var(--cc-heures-vide))`;
}
function teinteCase(v, max) {
  if (!(v > 0)) return teintePalier(0);
  const ratio = v / max;
  let rang = 1;
  for (const seuil of SEUILS_CHALEUR) if (ratio >= seuil) rang++;
  return teintePalier(rang);
}

const MESURES_HEURES = {
  jours: { minPas: 12, maxCase: 16, date: [84, 110], unite: () => tr('vue.par2h') },
  semaines: { minPas: 16, maxCase: 44, date: [76, 104], unite: () => tr('vue.parSem2h') },
  mois: { minPas: 28, maxCase: 52, date: [42, 76], unite: () => tr('vue.parMois2h') },
};

function remplirEchelleThermique(el, ctx, max, texteUnite) {
  const bornes = max !== null ? `${ctx.fmt(0)} — ${valeur(max, ctx)} ${texteUnite}` : valeur(null, ctx);
  const paliers = noeud('div', 'cc-heures-paliers', ...PALIERS_CHALEUR.map((_, rang) => {
    const barre = noeud('i');
    barre.style.background = teintePalier(rang);
    return barre;
  }));
  paliers.setAttribute('aria-hidden', 'true');
  el.replaceChildren(
    noeud('div', 'cc-heures-echelle-tete', noeud('span', '', tr('vue.echelle')), noeud('span', 'cc-num', bornes)),
    paliers,
  );
}

// Carte de chaleur : colonnes = [{ cases, titre }], 12 tranches de haut en bas réunies par moment de la journée.
// Le canevas occupe toute la largeur du panneau (pas de vide mort à droite) tandis que chaque case est plafonnée à
// maxCase avec un rail discret sur les périodes courtes (ex. 5 mois ou 7 j).
function dessinerGrille(el, ctx, { colonnes, avecMoments, minPas, maxCase, etiquettes, decimales, pic }) {
  const d3 = globalThis.d3;
  const marges = { t: 0, r: 0, b: 22, l: avecMoments ? 116 : 0 };
  const hauteur = hautTranche(12) + marges.b;
  const largeurCadre = el.clientWidth || 600;
  const largeur = Math.max(largeurCadre, Math.round(marges.l + marges.r + colonnes.length * minPas));
  const largeurUtile = largeur - marges.l - marges.r;
  const pas = largeurUtile / colonnes.length, ecart = pas > 14 ? 1.5 : 1;
  const largeurCase = Math.min(maxCase, Math.max(2, pas - 2 * ecart));
  const decalageCase = (pas - largeurCase) / 2;
  const defil = creerDefilement(el, largeur, marges, hauteur);
  const svg = d3.select(defil.cadre).append('svg')
    .attr('width', largeur).attr('height', hauteur).attr('viewBox', `0 0 ${largeur} ${hauteur}`)
    .attr('class', 'cc-vue-grille');
  // Premier groupe : gardé à gauche par creerDefilement quand la carte défile
  const axe = svg.append('g');
  if (avecMoments) {
    nomsMoments().forEach((nom, i) => {
      const haut = hautTranche(i * 3);
      axe.append('text').attr('class', 'cc-vue-fort').attr('x', 68).attr('y', haut + 34)
        .attr('text-anchor', 'end').text(nom);
      axe.append('line').attr('x1', 75).attr('x2', 75).attr('y1', haut + 3).attr('y2', haut + 3 * CASE_H - 3)
        .attr('stroke', 'var(--color-border-line)').attr('stroke-width', 1.5);
    });
    for (let rangee = 0; rangee < 12; rangee++) {
      axe.append('text').attr('class', 'cc-heures-tick').attr('x', 110).attr('y', hautTranche(rangee) + 14)
        .attr('text-anchor', 'end').text(phrases(ctx).heureAxe(rangee * HEURES_PAR_TRANCHE));
    }
  }
  // Sur quelques colonnes espacées (ex. 5 mois ou 7 j), de fins rails guident l'œil d'un bout à l'autre de la tranche
  if (pas > largeurCase + 8) {
    svg.append('g').attr('aria-hidden', 'true').selectAll('rect').data(d3.range(12)).join('rect')
      .attr('x', marges.l).attr('width', largeurUtile)
      .attr('y', rangee => hautTranche(rangee) + 3).attr('height', CASE_H - 6).attr('rx', 3)
      .style('fill', 'var(--cc-heures-rail)');
  }
  const cases = colonnes.flatMap((c, i) => c.cases.map((x, rangee) => ({ ...x, i, rangee, titre: c.titre })));
  const chiffrable = cases.some(c => c.appels > 0 && c.v !== null);
  const maxConnu = cases.reduce((m, c) => (c.v !== null && c.v > m ? c.v : m), 0);
  const max = maxConnu || 1;
  const infobulle = creerInfobulle(el, ctx);
  svg.append('g').attr('class', 'cc-vue-cases').selectAll('rect').data(cases).join('rect')
    .attr('x', c => marges.l + c.i * pas + decalageCase).attr('width', largeurCase)
    .attr('y', c => hautTranche(c.rangee) + 1.5).attr('height', CASE_H - 3)
    .attr('rx', Math.min(3.5, largeurCase / 4))
    // Des réponses, mais un coût inconnu : contour, pour ne pas passer pour une heure calme
    .classed('cc-vue-inconnu', c => c.v === null)
    .style('fill', c => teinteCase(c.v, max))
    .on('pointermove', (ev, c) => {
      const debut = c.rangee * HEURES_PAR_TRANCHE;
      const estPic = Boolean(pic && pic.jour === c.i && pic.rangee === c.rangee);
      const entete = `${c.titre}, ${phrases(ctx).heures(debut, debut + HEURES_PAR_TRANCHE)}`
        + (estPic ? ` · ${tr('vue.creneauPic')}` : '');
      const lignes = [[null, null, c.appels ? valeur(c.v, ctx) : tr('vue.rien')]];
      const reponses = decimales ? ctx.dec(+c.appels.toFixed(1)) : ctx.int(c.appels);
      if (c.appels) lignes.push(ligneAutre(c.autre, ctx), [null, tr('tip.reponses'), reponses]);
      infobulle.show(entete, lignes,
        defil.x(marges.l + (c.i + 0.5) * pas), defil.y(hautTranche(c.rangee)));
    })
    .on('pointerleave', () => infobulle.hide());
  if (pic) {
    svg.append('circle').attr('class', 'cc-heures-point-pic')
      .attr('cx', marges.l + (pic.jour + 0.5) * pas).attr('cy', hautTranche(pic.rangee) + CASE_H / 2).attr('r', 2.6);
  }
  svg.append('g').selectAll('text').data(etiquettes(largeurUtile)).join('text')
    .attr('x', e => marges.l + (e.fin ? e.i + 1 : e.i + 0.5) * pas).attr('y', hauteur - 3)
    .attr('text-anchor', e => (e.fin ? 'end' : 'middle')).text(e => e.texte);
  return { defil, largeur, marges, pas, maxConnu: chiffrable ? maxConnu : null, large: largeur > largeurCadre };
}

function titreColonneHeures(c, grain, ctx, multi) {
  if (grain === 'jours') return ctx.jourLong(c.debut, multi);
  if (grain === 'mois') {
    const lendemain = new Date(Date.parse(`${c.fin}T12:00:00Z`) + 86_400_000);
    if (c.debut.endsWith('-01') && lendemain.getUTCDate() === 1) return ctx.moisLong(c.debut.slice(0, 7));
  }
  if (c.debut === c.fin) return ctx.jourLong(c.debut, multi);
  return LANGUES[ctx.langue].plagePhrase(ctx.jourCourt(c.debut, multi), ctx.jourCourt(c.fin, multi));
}

// Maillage régulier de fines barres (~5,5 px) : regroupe un long historique (600 j) et subdivise un court (7 ou 20 j)
// pour garder la même trame serrée que sur ~120 jours.
function bacsApercu(colonnes, largeurPiste) {
  const n = colonnes.length, nbBacs = Math.max(24, Math.floor(largeurPiste / 5.5));
  const totaux = colonnes.map(c => c.cases.reduce((somme, x) => somme + (x.v ?? 0), 0));
  if (n <= nbBacs) return Array.from({ length: nbBacs }, (_, b) => totaux[Math.floor(b * n / nbBacs)]);
  return Array.from({ length: nbBacs }, (_, b) => {
    const debut = Math.floor(b * n / nbBacs), fin = Math.max(debut + 1, Math.floor((b + 1) * n / nbBacs));
    let pic = 0;
    for (let i = debut; i < fin; i++) if (totaux[i] > pic) pic = totaux[i];
    return pic;
  });
}

function dessinerApercuHeures(el, ctx, h, grille) {
  const bloc = el.closest?.('.cc-heures-bloc');
  const elFenetre = bloc?.querySelector?.('[data-fenetre-heures]');
  const elApercu = bloc?.querySelector?.('[data-apercu-heures]');
  const elEchelle = bloc?.querySelector?.('[data-echelle-grille]');
  if (!elFenetre && !elApercu && !elEchelle) return;
  const p = phrases(ctx), n = h.colonnes.length;
  const plageTotale = formaterPlageCourte(h.debut, h.fin, ctx.langue, ctx.dernierJour());
  // En mode Jours, la mini-frise reste toujours affichée (même sous 50 jours) pour garder le même pied que les longs
  // historiques et ne jamais dupliquer l'échelle « / 2 h » déjà présente sous la semaine type.
  if (!grille.large && h.grain !== 'jours') {
    if (elFenetre) elFenetre.textContent = p.fenetreHeures(plageTotale, false);
    viderApercu(elApercu);
    if (elEchelle) {
      elEchelle.hidden = false;
      remplirEchelleThermique(elEchelle, ctx, grille.maxConnu, MESURES_HEURES[h.grain].unite());
    }
    return;
  }
  if (elEchelle) { elEchelle.hidden = true; elEchelle.replaceChildren(); }
  if (elFenetre && !grille.large) elFenetre.textContent = p.fenetreHeures(plageTotale, false);
  brancherApercu(elApercu, el, {
    cadre: grille.defil.cadre, large: grille.large, marge: grille.marges.l, largeur: grille.largeur, pas: grille.pas,
    titre: p.apercuHeures(p.compteColonnesHeures(h.grain, n, ctx.int(n)), plageTotale),
    dessinerFond: (svg, largeurPiste) => {
      const bacs = bacsApercu(h.colonnes, largeurPiste), maxBac = Math.max(...bacs) || 1;
      const pasBac = largeurPiste / bacs.length, ecartBac = pasBac > 4 ? 0.8 : 0.4;
      svg.selectAll('rect').data(bacs).join('rect')
        .attr('x', (_, i) => i * pasBac + ecartBac).attr('width', Math.max(1.2, pasBac - 2 * ecartBac))
        .attr('y', 1).attr('height', 10).attr('rx', 1.5).style('fill', v => teinteCase(v, maxBac));
    },
    auDefilement: (scroll, visible) => {
      if (!elFenetre) return;
      const iDebut = Math.max(0, Math.min(n - 1, Math.floor(scroll / grille.pas)));
      const iFin = Math.max(iDebut, Math.min(n - 1, Math.ceil((scroll + visible) / grille.pas) - 1));
      const plage = formaterPlageCourte(h.colonnes[iDebut].debut, h.colonnes[iFin].fin, ctx.langue, ctx.dernierJour());
      elFenetre.textContent = p.fenetreHeures(plage, true);
    },
  });
}

function dessinerHeures(el, ctx) {
  preparerZone(el);
  const h = calculerHeures(ctx);
  synchroniserBoutonCsv('vueHeures', Boolean(h));
  if (!h) {
    const bloc = el.closest?.('.cc-heures-bloc');
    const elFenetre = bloc?.querySelector?.('[data-fenetre-heures]');
    const elApercu = bloc?.querySelector?.('[data-apercu-heures]');
    const elEchelle = bloc?.querySelector?.('[data-echelle-grille]');
    if (elFenetre) elFenetre.textContent = '';
    viderApercu(elApercu);
    if (elEchelle) { elEchelle.hidden = true; elEchelle.replaceChildren(); }
    return;
  }
  const n = h.colonnes.length, multi = multiAnnees([h.debut, h.fin]);
  const mesures = MESURES_HEURES[h.grain];
  const dateAxe = c => (h.grain === 'mois' ? ctx.moisCourt(c.debut.slice(0, 7), multi) : ctx.jourCourt(c.debut, multi));
  const grille = dessinerGrille(el, ctx, {
    colonnes: h.colonnes.map(c => ({ cases: c.cases, titre: titreColonneHeures(c, h.grain, ctx, multi) })),
    avecMoments: true, minPas: mesures.minPas, maxCase: mesures.maxCase,
    etiquettes: largeur => {
      const pas = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(largeur / mesures.date[multi ? 1 : 0]))));
      const etroite = largeur / n < 56, garde = h.grain === 'mois' && !multi ? 12 : 28;
      return h.colonnes.map((c, i) => ({ i, texte: dateAxe(c), fin: etroite && i === n - 1 }))
        // La première date déborderait sur les heures de l'axe fixe
        .filter(({ i, fin }) => (n - 1 - i) % pas === 0 && (fin || (i + 0.5) * largeur / n > garde));
    },
  });
  dessinerApercuHeures(el, ctx, h, grille);
}

function dessinerSemaineType(el, ctx) {
  preparerZone(el);
  const h = calculerHeures(ctx);
  if (!h) return;
  const jours = nomsJours();
  // Sous 760 px, la carte passe sous l'autre et ne partage plus ses noms de moments (theme.css)
  const seule = Boolean(globalThis.matchMedia?.('(max-width: 760px)').matches);
  dessinerGrille(el, ctx, {
    colonnes: h.semaine.map((cases, i) => ({ cases, titre: phrases(ctx).jourMoyen(jours[i]) })),
    avecMoments: seule, minPas: 24, maxCase: 38, decimales: true, pic: h.picSemaine,
    etiquettes: () => jours.map((jour, i) => ({ i, texte: jour.slice(0, 3) })),
  });
}

function dessinerMomentsHeures(el, ctx) {
  const h = calculerHeures(ctx);
  if (!h) { el.hidden = true; el.replaceChildren(); return; }
  el.hidden = false;
  const noms = nomsMoments(), p = phrases(ctx);
  el.replaceChildren(...h.moments.map(m => {
    const plage = p.plageMoment(m.moment * 6, m.moment * 6 + 6);
    const nom = noeud('span', 'cc-heures-moment-nom', noeud('b', '', noms[m.moment]), noeud('small', '', plage));
    const badge = m.pic ? [noeud('span', 'cc-heures-badge', tr('vue.pic'))] : [];
    const part = noeud('span', 'cc-heures-moment-part', ...badge,
      noeud('strong', 'cc-num', siConnu(m.part, ctx.pct, '—')));
    const carte = noeud('div', m.pic ? 'cc-heures-moment cc-heures-pic' : 'cc-heures-moment',
      noeud('div', 'cc-heures-moment-tete', nom, part),
      barreProportion(m.part ?? 0, m.pic ? '' : 'cc-vue-clair'));
    carte.title = `${noms[m.moment]} (${plage})${LANGUES[ctx.langue].sep}${valeur(m.v, ctx)}`;
    return carte;
  }));
}

function dessinerEchelleHeures(el, ctx) {
  const h = calculerHeures(ctx);
  if (!h) { el.hidden = true; el.replaceChildren(); return; }
  el.hidden = false;
  remplirEchelleThermique(el, ctx, h.maxSemaine, tr('vue.par2h'));
}

function dessinerResumeHeures(el, ctx) {
  if (ctx.table('heures').status === 'absente') { el.textContent = tr('vue.heuresAbsentes'); return; }
  const h = calculerHeures(ctx), p = phrases(ctx);
  const morceaux = [p.tranches(ctx.enJetons(), ctx.fuseau())];
  if (h?.charge) morceaux.push(p.charge(h.charge.moment, ctx.pctFin(h.charge.part)));
  if (h?.picSemaine) {
    const debut = h.picSemaine.rangee * HEURES_PAR_TRANCHE;
    morceaux.push(p.picHebdo(nomsJours()[h.picSemaine.jour], debut, debut + HEURES_PAR_TRANCHE));
  }
  el.textContent = morceaux.join(' ');
}

function dessinerGrainHeures(el, ctx) {
  const h = calculerHeures(ctx);
  const grain = h?.grain ?? ctx.grainHeures ?? 'jours';
  const base = { jours: tr('vue.jourParJour'), semaines: tr('vue.parSemaine'), mois: tr('vue.parMois') }[grain];
  if (!h) { el.textContent = base; return; }
  const n = h.colonnes.length;
  el.textContent = `${base} · ${phrases(ctx).compteColonnesHeures(grain, n, ctx.int(n))}`;
}

// Claude Code compte la réflexion dans la sortie ; Antigravity la donnerait à part
const nomType = (code, ctx) => ({
  lectureCache: tr('vue.genre.relu'), entree: tr('vue.genre.entree'), ecritureCache: tr('vue.genre.ecriture'),
  sortie: estAntigravity(ctx) ? tr('vue.sortie') : libelles.type('output'), reflexion: tr('vue.genre.reflexion'),
}[code]);

// Part du volume et part du coût l'une sous l'autre : la lecture du cache pèse lourd dans l'une et peu dans l'autre.
// Un type que la source ne chiffre pas n'a que sa barre de jetons.
function dessinerTypes(el, ctx) {
  preparerZone(el);
  const types = calculerTypes(ctx);
  el.append(...types.toSorted((a, b) => (a.jetons === null) - (b.jetons === null)).map(t => {
    const montants = [jetons(t.jetons, ctx)];
    if (t.jetons !== null && 'cout' in t) montants.push(cout(t.cout, ctx));
    if (t.jetons !== null && t.horsTotal) montants.push(tr('vue.horsTotal'));
    const lignes = [];
    if (t.jetons !== null && t.part !== null) lignes.push([tr('mot.jetons'), t.part]);
    if (t.jetons !== null && t.partCout != null) lignes.push([tr('mot.cout'), t.partCout]);
    // L'unité choisie passe devant ; sans coût connu, les jetons y restent
    if (!ctx.enJetons() && lignes.length === 2) {
      montants.push(`${montants.shift()} ${libelles.PHRASES[ctx.langue].jetons(t.jetons)}`);
      lignes.reverse();
    }
    return noeud(
      'div', t.jetons === null ? 'cc-vue-type cc-vue-absent' : 'cc-vue-type',
      noeud('div', 'cc-vue-type-titre', noeud('span', '', nomType(t.code, ctx)), noeud('b', '', montants.join(', '))),
      ...lignes.map(([nom, part], i) => noeud(
        'div', 'cc-vue-type-part', noeud('span', '', nom), barreProportion(part, i ? 'cc-vue-clair' : ''),
        noeud('span', 'cc-num', ctx.pctFin(part)),
      )),
    );
  }));
  // Sans aucun coût affiché (modèle sans tarif choisi, export ancien), la note ne se rattacherait à rien
  const sansPrix = types.some(t => t.cout != null) ? compterSansPrix(ctx) : 0;
  if (sansPrix) el.append(noeud('p', 'cc-muted', phrases(ctx).typesSansPrix(sansPrix, ctx.int(sansPrix))));
}

// Les tranches au-delà de 150k sont foncées : ce sont elles que l'objectif veut limiter
function dessinerContexte(el, ctx) {
  preparerZone(el);
  const c = calculerContexte(ctx);
  if (!c) return;
  const max = Math.max(...c.tranches.map(t => t.appels));
  if (max) el.append(...c.tranches.map(t => noeud(
    'div', 'cc-vue-tranche', noeud('span', '', libelles.tranche(t.code)),
    barreProportion(t.appels / max, t.gros ? '' : 'cc-vue-clair'), noeud('b', 'cc-num', ctx.int(t.appels)),
  )));
  if (!c.inconnus) return;
  // Sans aucune barre, « hors de ce compte » ne se rattacherait à rien
  const note = max ? phrases(ctx).contexteInconnu : phrases(ctx).contexteAbsent;
  el.append(noeud('p', 'cc-muted', note(c.inconnus, ctx.int(c.inconnus))));
}

function dessinerObjectifContexte(el, ctx) {
  const c = calculerContexte(ctx);
  if (!c || c.partGros === null) { el.replaceChildren(); return; }
  const objectif = ctx.objectifContexte(), atteint = c.partGros < objectif, p = phrases(ctx);
  el.replaceChildren(
    noeud('b', '', ctx.pct(c.partGros)), p.auDela150k,
    noeud('span', `cc-pastille ${atteint ? 'cc-ok' : 'cc-ko'}`, p.objectif(atteint, ctx.pct(objectif))),
  );
}

function dessinerDossiers(el, ctx) {
  el.classList.remove('dash-skeleton');
  const dossiers = calculerDossiers(ctx), max = dossiers[0]?.v || 1;
  const choisi = ctx.filtreSessions.projet;
  remplirBoutons(el, dossiers.map(d => {
    const bouton = noeud('button', choisi && choisi !== d.projet ? 'cc-vue-efface' : '',
      noeud('span', '', ctx.nomDossier(d.projet), ...d.mentions.map(pastille)), noeud('b', '', valeur(d.v, ctx)),
      barreProportion((d.v ?? 0) / max));
    bouton.setAttribute('type', 'button');
    // Clé opaque en mode anonyme : le vrai nom n'est jamais écrit dans la page
    bouton.dataset.cle = ctx.cleDossier(d.projet);
    bouton.setAttribute('aria-pressed', String(choisi === d.projet));
    bouton.addEventListener('click', () => ctx.choisirProjetSessions?.(d.projet));
    return bouton;
  }));
}

function texteSousAgents(r, ctx) {
  if (r.sousAgents === 0) return tr('vue.aucun');
  if (r.sousAgents === undefined) return '—'; // export d'une ancienne version
  return siConnu(r.partSousAgents, ctx.pctFin, tr('valeur.nonFournie'));
}

function ligneSession(r, ctx, max) {
  const titre = noeud('b', '', ctx.nomDossier(r.projet));
  const qui = noeud('div', 'cc-vue-qui', caseElement(r.modele, 'cc-vue-puce cc-vue-puce-grande'), noeud(
    'div', '', noeud('span', 'cc-vue-dossier', titre, ...mentionsSession(r).map(pastille)),
    noeud('small', '', `${ctx.nomModele(r.modele)} · ${dateSession(r, ctx)} · ${r.session}`),
  ));
  // La colonne de l'unité affichée est en gras, avec sa jauge ; sur petit écran, elle reste seule (theme.css)
  const mesure = (champ, texte) => {
    if (champ !== ctx.champ()) return noeud('td', 'cc-num cc-vue-large', texte);
    const cellule = noeud('td', 'cc-num', noeud('b', '', texte));
    if (r[champ] !== null) {
      const barre = noeud('i');
      barre.style.width = `${r[champ] / max * 100}%`;
      cellule.append(noeud('span', 'cc-vue-jauge', barre));
    }
    return cellule;
  };
  const large = texte => noeud('td', 'cc-num cc-vue-large', texte);
  const coutLu = r.cout === 0 && r.jetons > 0 ? 0.001 : r.cout; // arrondi à 0 par l'export : « < 0,01 $ »
  return noeud('tr', '', noeud('td', '', qui), large(ctx.int(r.appels)), large(jetons(r.ctxMax, ctx)),
    large(texteSousAgents(r, ctx)), mesure('jetons', jetons(r.jetons, ctx)), mesure('cout', cout(coutLu, ctx)));
}

function dessinerSessions(corps, ctx) {
  const res = lireSessions(ctx);
  corps.replaceChildren();
  const cadre = corps.closest('[data-vue-bulle]');
  const infobulle = cadre ? creerInfobulle(cadre, ctx) : null;
  // Avant tout retour : la ligne survolée vient de disparaître sans prévenir
  infobulle?.hide();
  synchroniserBoutonCsv('sessions', Boolean(res?.totalFiltre));
  if (!res) { synchroniserRecherche(ctx.filtreSessions); return; }
  synchroniserOutilsSessions(res, ctx.filtreSessions, ctx, ctx.nomDossier, ctx.nomModele);
  if (!res.affichees.length) {
    const vide = noeud('td', 'cc-muted cc-sessions-vide', tr('sessions.aucune'));
    vide.setAttribute('colspan', '6');
    corps.append(noeud('tr', '', vide));
    return;
  }
  const max = Math.max(...res.affichees.map(r => r[ctx.champ()] ?? 0)) || 1;
  corps.append(...res.affichees.map(r => {
    const ligne = ligneSession(r, ctx, max);
    ligne.dataset.key = r.session;
    // Ancien export de Claude Code, sans détail des jetons : tout le reste est déjà dans la ligne
    if (r.lectureCache === undefined) return ligne;
    ligne.addEventListener('pointermove', ev => {
      const zone = cadre.getBoundingClientRect();
      infobulle.show(ctx.nomModele(r.modele), [
        [null, tr('vue.genre.relu'), jetons(r.lectureCache, ctx)],
        [null, tr('vue.genre.entree'), jetons(r.entree, ctx)],
        [null, tr('vue.genre.ecriture'), jetons(r.ecritureCache, ctx)],
        [null, tr('vue.sortie'), jetons(r.sortie, ctx)],
        [null, tr('vue.sousAgents'), jetons(r.sousAgents, ctx)],
      ], ev.clientX - zone.left, ev.clientY - zone.top);
    });
    ligne.addEventListener('pointerleave', () => infobulle.hide());
    return ligne;
  }));
}

// Antigravity ne fournit aujourd'hui ni l'un ni l'autre : une seule ligne, tant que c'est le cas
function faitsAbsents(ecriture, reflexion, ctx) {
  if (ecriture === null && reflexion === null) return [[tr('vue.q.absents'), tr('valeur.nonFournie')]];
  return [[tr('vue.genre.ecriture'), jetons(ecriture, ctx)], [tr('vue.genre.reflexion'), jetons(reflexion, ctx)]];
}

function faitsAntigravity(ctx) {
  const q = calculerQualite(ctx), p = phrases(ctx);
  const nombre = v => siConnu(v, ctx.int, '—');
  const noms = modeles => (modeles.length ? ` (${modeles.map(ctx.nomModele).join(', ')})` : '');
  const types = Object.fromEntries(calculerTypes(ctx, '').map(t => [t.code, t.jetons]));
  const jetonsCompactages = q.compactages ? p.jetonsCompactages(jetons(q.jetonsCompactages, ctx)) : '';
  return [
    [tr('vue.q.compactages') + jetonsCompactages, nombre(q.compactages)],
    [tr('vue.q.suppose') + noms(q.modelesSupposes), siConnu(q.coutSuppose, ctx.usd, '—'), q.coutSuppose > 0],
    [tr('vue.q.sansTarif') + noms(q.modelesSansTarif), nombre(q.sansTarif), q.sansTarif > 0],
    [tr('vue.q.incomplets'), nombre(q.incomplets), q.incomplets > 0],
    [tr('vue.q.sansDossier'), nombre(q.sansDossier)],
    ...faitsAbsents(types.ecritureCache ?? null, types.reflexion ?? null, ctx),
  ];
}

function faitsClaude(ctx) {
  const q = calculerQualiteClaude(ctx);
  const nombre = v => siConnu(v, ctx.int, '—');
  const noms = q.modelesSansTarif.length ? ` (${q.modelesSansTarif.join(', ')})` : '';
  return [
    [tr('vue.q.sansTarif') + noms, nombre(q.sansTarif), q.sansTarif > 0],
    [tr('vue.q.sansJournaux'), nombre(q.joursSansJournaux), q.joursSansJournaux > 0],
    [tr('vue.q.compactagesCache'), nombre(q.compactages)],
    [tr('vue.q.semainesPlafond'), siConnu(
      q.semaines, n => `${ctx.int(q.semainesAvecPlafond)} ${tr('tip.sur')} ${ctx.int(n)}`, '—',
    )],
    [tr('vue.q.horsPC'), siConnu(
      q.pointsHorsPC, n => (n ? `≈ ${ctx.dec(+n.toFixed(1))} ${tr('tip.pts')}` : '0'), '—',
    )],
  ];
}

function dessinerQualite(el, ctx) {
  const faits = estAntigravity(ctx) ? faitsAntigravity(ctx) : faitsClaude(ctx);
  el.replaceChildren(...faits.map(([titre, v, alerte]) => noeud(
    'div', alerte ? 'cc-vue-alerte' : '', noeud('dt', '', titre), noeud('dd', '', v),
  )));
}

// Par emplacement (data-draw). Ceux qui n'existent que pour Claude Code (plafonds, cache, cycle) sont dans app.js.
export const DESSINS_VUE = {
  vueResume: dessinerResume,
  vueAge: dessinerAge,
  vueCles: dessinerChiffresCles,
  vueModeles: dessinerModeles,
  vueTout: dessinerToutAfficher,
  vueRappel: dessinerRappel,
  vueForfait: dessinerForfait,
  vueQuotaGemini: dessinerQuotaGemini,
  vueQuotaTiersVolet: (el, ctx) => { el.hidden = quotaTiers(ctx) === null; },
  vueQuotaTiersResume: resumerQuotaTiers,
  vueQuotaTiers: dessinerQuotaTiers,
  vuePartOpus: dessinerPartOpus,
  vueTitreTendances: dessinerTitreTendances,
  vueSousTitreTendances: dessinerSousTitreTendances,
  vueLegende: dessinerLegendeTendances,
  vueTendances: dessinerTendances,
  vueHeures: dessinerHeures,
  vueSemaine: dessinerSemaineType,
  vueMomentsHeures: dessinerMomentsHeures,
  vueEchelleHeures: dessinerEchelleHeures,
  vueResumeHeures: dessinerResumeHeures,
  vueGrainHeures: dessinerGrainHeures,
  vueTypes: dessinerTypes,
  vueContexte: dessinerContexte,
  vueObjectif: dessinerObjectifContexte,
  vueDossiers: dessinerDossiers,
  vueSessions: dessinerSessions,
  vueQualite: dessinerQualite,
};
