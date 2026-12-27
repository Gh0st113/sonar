// Graphiques de plafonds et pentes : plafond hebdo, plafond hebdo Fable, nuage des pentes et plafond 5 h.
import { brancherApercu, viderApercu } from './apercu.js';
import { libelles } from './libelles.js';
import { formaterPlageCourte, jourSemaine, multiAnnees, tr } from './dico.js';
import { semainesDansPeriode, momentsDansPeriode } from './donnees.js';
import {
  JOUR_MS, compteursDe, domaineYNuage, estSilence, forfaitLigne, grouperNuageParJour, horsPC,
  nomPartie, nombreOuNul, suitesEtPontsPlafond,
} from './graphiques-calcul.js';
import {
  creerDefilement, creerInfobulle, dessinerReperesReset, largeurGraphe, stylerAxe,
} from './graphiques-socle.js';
import { phrases } from './vue-outils.js';

function couleurFondPointPlafond(r) {
  if (r.changement) return libelles.atteint(r) ? 'var(--color-fg-muted)' : 'var(--color-panel)';
  return libelles.atteint(r) ? 'var(--cc-serie-0)' : 'var(--color-panel)';
}

// Légende « promotion déclarée » de la carte : visible seulement si une promotion y est dessinée
function basculerLegende(el, nom, visible) {
  el.closest?.('.cc-card')?.querySelectorAll(`[data-${nom}-legende]`).forEach(node => { node.hidden = !visible; });
}
const basculerLegendePromo = (el, visible) => basculerLegende(el, 'promo', visible);

const LARGEUR_ETIQUETTE = 36; // « 120 $ » ou « 2,7 M » au-dessus d'une barre
const daterEn = (ctx, multi) => iso => ctx.dateHeureParis(new Date(`${iso}:00Z`), multi);
const apercuNuage = el => el.closest?.('.cc-card')?.querySelector('[data-apercu-nuage]');

// Fond gris des promotions, sous les autres tracés : sans lui, une bosse ×2 passerait plus tard pour une anomalie
function dessinerBandesPromo(svg, bandes, { haut, bas }) {
  svg.append('g').attr('class', 'cc-promos').selectAll('rect').data(bandes).join('rect')
    .attr('x', b => b.x)
    .attr('width', b => b.largeur)
    .attr('y', haut)
    .attr('height', bas - haut)
    .attr('fill', 'var(--color-fg-muted)')
    .attr('fill-opacity', 0.14);
}

// Promotions déclarées (table promotions) qui touchent l'étendue [debut, fin] d'un axe de temps, coupées à ses bornes
function promosVisibles(ctx, [debut, fin]) {
  const table = ctx.table('promotions');
  if (table?.status !== 'ok') return [];
  return table.data
    .map(p => ({
      debut: Math.max(+debut, Date.parse(p.debut + ':00Z')), fin: Math.min(+fin, Date.parse(p.fin + ':00Z')),
    }))
    .filter(p => p.debut < p.fin);
}

// Socle commun aux plafonds hebdo (tous modèles et Fable) : barres de consommé, courbe / suites de plafond,
// cercles pleins ou creux, étiquettes chiffrées et infobulle sur toute la hauteur de bande.
function dessinerGraphePlafond(el, ctx, { rows, hauteur, nbTicksY, avecForfaits, contenuInfobulle }) {
  const d3 = globalThis.d3;
  const parCle = new Map(rows.map(r => [r.cleBande, r]));
  // Semaine coupée par un reset : une barre et un plafond par compteur, côte à côte dans la bande de la semaine
  const mesures = rows.flatMap(compteursDe);
  const coupees = rows.filter(r => !libelles.vide(r.coupeePremier) || r.etat === 'reset');
  basculerLegende(el, 'reset', coupees.length > 0);
  const marges = { t: 22, r: 12, b: coupees.length ? 42 : 26, l: 50 };
  const paddingX = 0.3;
  const largeur = largeurGraphe(el, rows.length, 44, marges, paddingX);
  const x = d3.scaleBand(rows.map(r => r.cleBande), [marges.l, largeur - marges.r]).padding(paddingX);
  const yMax = d3.max(mesures, r => Math.max(r.consomme, r.plafond ?? 0)) * 1.15 || 1;
  const y = d3.scaleLinear([0, yMax], [hauteur - marges.b, marges.t]).nice();
  const defil = creerDefilement(el, largeur, marges, hauteur);
  const svg = d3.select(defil.cadre).append('svg')
    .attr('width', defil.largeur)
    .attr('viewBox', `0 0 ${largeur} ${hauteur}`);

  stylerAxe(
    svg.append('g').attr('transform', `translate(${marges.l},0)`),
    d3.axisLeft(y).ticks(nbTicksY).tickSize(-(largeur - marges.l - marges.r)).tickFormat(ctx.fmt),
  );
  svg.select('.domain').remove();
  const multi = multiAnnees(rows.map(r => r.jour));
  const largTick = multi ? 86 : 60;
  const largeurBandes = Math.max(1, largeur - marges.l - marges.r);
  const pas = Math.ceil(rows.length / Math.max(1, Math.floor(largeurBandes / largTick)));
  const jourDeCle = cle => parCle.get(cle)?.jour ?? cle.slice(0, 10);
  stylerAxe(
    svg.append('g').attr('transform', `translate(0,${hauteur - marges.b})`),
    d3.axisBottom(x).tickSize(0).tickPadding(8)
      .tickFormat((cle, i) => (i % pas ? '' : ctx.jourCourt(jourDeCle(cle), multi))),
  );

  const enPromo = rows.filter(r => compteursDe(r).some(m => !libelles.vide(m.promo)));
  dessinerBandesPromo(
    svg,
    enPromo.map(r => ({ x: x(r.cleBande) - (x.step() - x.bandwidth()) / 2, largeur: x.step() })),
    { haut: marges.t, bas: hauteur - marges.b },
  );
  basculerLegendePromo(el, enPromo.length > 0);

  // rang, nb : place du compteur dans sa semaine, absents si elle n'en a qu'un
  const largeurMesure = r => x.bandwidth() / (r.nb ?? 1);
  const gauche = r => x(r.cleBande) + (r.rang ?? 0) * largeurMesure(r);
  svg.append('g').selectAll('rect').data(mesures).join('rect')
    .attr('x', r => gauche(r) + (r.nb ? 1 : 0))
    .attr('width', r => (r.nb ? Math.max(1, largeurMesure(r) - 2) : largeurMesure(r)))
    .attr('y', r => y(r.consomme))
    .attr('height', r => Math.max(0, y(0) - y(r.consomme)))
    .attr('rx', 3)
    .attr('fill', 'var(--cc-serie-0)')
    .attr('fill-opacity', 0.38);

  if (avecForfaits) {
    svg.append('g').selectAll('line').data(rows.filter(r => r.changement)).join('line')
      .attr('x1', r => x(r.cleBande)).attr('x2', r => x(r.cleBande))
      .attr('y1', marges.t).attr('y2', hauteur - marges.b)
      .attr('stroke', 'var(--color-fg-muted)')
      .attr('stroke-dasharray', '4 3');
  }

  const pointsPlafond = mesures.filter(r => r.plafond != null);
  const centreX = r => gauche(r) + largeurMesure(r) / 2;
  const tracerSuite = points => {
    svg.append('path').datum(points)
      .attr('fill', 'none')
      .attr('stroke', 'var(--cc-serie-0)')
      .attr('stroke-width', 2)
      .attr('stroke-linejoin', 'round')
      .attr('stroke-linecap', 'round')
      .attr('d', d3.line().x(centreX).y(r => y(r.plafond)));
  };

  if (avecForfaits) {
    // Ligne du plafond : une suite par forfait en trait plein, pont pointillé lors d’un changement de forfait.
    const { suites, ponts } = suitesEtPontsPlafond(mesures);
    for (const s of suites) tracerSuite(s.points);
    svg.append('g').selectAll('path').data(ponts).join('path')
      .attr('fill', 'none')
      .attr('stroke', 'var(--color-fg-muted)')
      .attr('stroke-width', 1.5)
      .attr('stroke-dasharray', '4 3')
      .attr('d', ([a, b]) => `M${centreX(a)},${y(a.plafond)}L${centreX(b)},${y(b.plafond)}`);
  } else if (pointsPlafond.length > 1) {
    tracerSuite(pointsPlafond);
  }

  const fondPoint = r => (libelles.atteint(r) ? 'var(--cc-serie-0)' : 'var(--color-panel)');
  const rayonPoint = r => (r.changement ? 6 : 5);
  const contourPoint = r => (r.changement ? 'var(--color-fg-muted)' : 'var(--cc-serie-0)');
  const couleurTexte = r => (r.changement ? 'var(--color-fg-muted)' : 'var(--color-fg)');

  svg.append('g').selectAll('circle').data(pointsPlafond).join('circle')
    .attr('cx', centreX)
    .attr('cy', r => y(r.plafond))
    .attr('r', avecForfaits ? rayonPoint : 5)
    .attr('fill', avecForfaits ? couleurFondPointPlafond : fondPoint)
    .attr('stroke', avecForfaits ? contourPoint : 'var(--cc-serie-0)')
    .attr('stroke-width', 2)
    .attr('stroke-dasharray', r => (r.changement || libelles.promoMixte(r) ? '5 3' : null));

  // Barres trop étroites : seulement le dernier plafond de la semaine, sinon les montants se chevauchent
  const etiquettes = pointsPlafond.filter((r, i) => (
    !r.nb || largeurMesure(r) >= LARGEUR_ETIQUETTE || pointsPlafond[i + 1]?.cleBande !== r.cleBande
  ));
  svg.append('g').selectAll('text').data(etiquettes).join('text')
    .text(r => ctx.fmt(r.plafond))
    .attr('x', centreX)
    .attr('y', r => y(r.plafond) - 10)
    .attr('text-anchor', 'middle')
    .attr('fill', avecForfaits ? couleurTexte : 'var(--color-fg)')
    .style('font-size', 'var(--cds-font-size-caption)');

  // Un reset de moins que de compteurs ; sans parties (ancien export, reset sans heure), le nombre est inconnu : ↺ seul
  dessinerReperesReset(svg, coupees, { x: centreX, hauteur, nombre: r => (r.parties?.length ?? 0) - 1 });

  const infobulle = creerInfobulle(el, ctx);
  svg.append('g').selectAll('rect').data(rows).join('rect')
    .attr('data-semaine', r => r.cleBande) // le tableau y surligne la semaine survolée
    .attr('x', r => x(r.cleBande))
    .attr('width', x.bandwidth())
    .attr('y', marges.t)
    .attr('height', hauteur - marges.t) // date et repère de reset compris
    .attr('fill', 'transparent')
    .on('pointermove', (ev, r) => {
      const { entete, lignes } = contenuInfobulle(r, multi);
      infobulle.show(
        entete,
        lignes,
        defil.x(centreX(r)),
        defil.y(y(Math.max(...compteursDe(r).map(m => Math.max(m.consomme, m.plafond ?? 0))))),
      );
    })
    .on('pointerleave', () => infobulle.hide());
}

// Valeur de la ligne « Plafond » d'une infobulle : le plafond, sinon « au moins » la borne basse calculée par l'export
// (lib/hebdo.mjs) ; null si aucune borne n'est justifiée (reset déclaré sans son heure) : pas de ligne.
function valeurPlafond(r, ctx) {
  if (r.plafond != null) return ctx.fmt(r.plafond);
  return r.borne ? `${tr('tip.au.moins')} ${ctx.fmt(r.borne)}` : null; // « au moins 0 $ » ne dirait rien
}

// Un compteur dans l'unité de la page, et les parties d'une semaine coupée, avec leur place dans sa bande.
// propres : champs d'une seule des deux cartes.
function mesurer(r, cleBande, ctx, propres = () => ({})) {
  const enJetons = ctx.enJetons();
  return {
    ...r,
    parties: r.parties?.map((p, rang) => ({ ...mesurer(p, cleBande, ctx, propres), rang, nb: r.parties.length })),
    cleBande,
    jour: r.semaine,
    usd: Number(r.consomme),
    consomme: enJetons ? nombreOuNul(r.consommeSortie) ?? 0 : Number(r.consomme),
    plafond: nombreOuNul(enJetons ? r.sortie : r.plafond),
    borne: nombreOuNul(enJetons ? r.borneBasseSortie : r.borneBasse),
    ...propres(r),
  };
}

// Infobulle d'une semaine coupée : l'état d'abord, sans quoi « 50 $ / 100 $ » se lirait comme 50 % malgré un usage
// hors de ce PC
const lignesParties = (parties, ctx, multi) => parties.flatMap((p, i) => {
  const montants = `${ctx.fmt(p.consomme)} / ${valeurPlafond(p, ctx) ?? '—'}`, hors = horsPC(p, ctx);
  const texte = [libelles.etatHebdo(p).texte, montants, libelles.promo(p)].filter(Boolean).join(' · ');
  return [[null, nomPartie(parties, i, ctx, multi), texte], ...(hors ? [[null, tr('tip.horsPC'), hors]] : [])];
});

// Une semaine de changement de forfait mélange deux plafonds : sa valeur n’est qu’indicative (point pointillé)
// et la ligne du plafond y est coupée. Le forfait de chaque semaine est exporté dans plafondsHebdo.forfait.
export function dessinerPlafond(el, ctx) {
  const tablePlafonds = ctx.table('plafondsHebdo');
  el.replaceChildren();
  basculerLegendePromo(el, false);
  basculerLegende(el, 'reset', false);
  if (tablePlafonds.status !== 'ok') return;
  el.classList.remove('dash-skeleton');
  const brutes = semainesDansPeriode(tablePlafonds.data, ctx.periode, 'semaine', ctx.dernierJour());
  if (!brutes.length) {
    globalThis.document?.querySelectorAll('[data-forfait-legende]').forEach(s => { s.hidden = true; });
    return;
  }

  const enJetons = ctx.enJetons();
  const enteteSemaine = (r, multi) => `${tr('tip.semaine')} ${jourSemaine(r.semaine, ctx.langue, multi)}`;
  const tableForfaits = ctx.table('forfaits');
  const entrees = tableForfaits.status === 'ok' ? tableForfaits.data : [];
  const semainesChangement = new Set(
    entrees.filter(e => e.changement === true || e.changement === 'true').map(e => e.semaine),
  );

  const propres = r => ({
    credits: nombreOuNul(enJetons ? r.sortieCredits : r.coutCredits) ?? 0,
    forfait: forfaitLigne(r),
    changement: semainesChangement.has(r.semaine) || !libelles.vide(r.indicatifDe),
  });
  const rows = brutes.map(r => mesurer(r, r.semaine, ctx, propres));
  const aChangement = rows.some(r => r.changement);
  globalThis.document?.querySelectorAll('[data-forfait-legende]').forEach(s => { s.hidden = !aChangement; });

  dessinerGraphePlafond(el, ctx, {
    rows,
    hauteur: 240,
    nbTicksY: 5,
    avecForfaits: true,
    contenuInfobulle: (r, multi) => {
      const coupee = r.parties?.length > 0;
      const lignes = coupee ? lignesParties(r.parties, ctx, multi)
        : [[null, tr('tip.100'), libelles.statutHebdo(r, daterEn(ctx, multi))]];
      if (coupee && !libelles.vide(r.indicatifA)) {
        lignes.push([null, tr('detail.indicatif'), `${r.indicatifDe} → ${r.indicatifA}`]);
      }
      if (r.forfait) lignes.push([null, tr('tip.forfait'), r.forfait]);
      lignes.push([null, enJetons ? tr('tip.consomme.sortie') : tr('tip.consomme'), ctx.fmt(r.consomme)]);
      // « dont » : juste sous le consommé de la même unité
      if (r.credits > 0) lignes.push([null, tr('tip.credits'), ctx.fmt(r.credits)]);
      if (enJetons) lignes.push([null, tr('tip.consomme.usd'), ctx.usd(r.usd)]);
      if (coupee) return { entete: enteteSemaine(r, multi), lignes };
      const hors = horsPC(r, ctx);
      if (hors) lignes.push([null, tr('tip.horsPC'), hors]);
      const libPlafond = (r.changement ? tr('tip.plafond.indicatif') : tr('tip.plafond'))
        + (enJetons ? tr('tip.sortie') : '');
      const valPlafond = valeurPlafond(r, ctx);
      if (valPlafond != null) lignes.push([null, libPlafond, valPlafond]);
      return { entete: enteteSemaine(r, multi), lignes };
    },
  });
}

// Plafond hebdo Fable : la carte entière reste masquée tant qu’aucune fenêtre Fable n’est remontée par les sources.
// Une période sans fenêtre Fable laisse la carte visible mais vide : la masquer ferait croire à l'absence de données.
export function dessinerPlafondFable(el, ctx) {
  const tableFable = ctx.table('plafondsFable');
  const carte = globalThis.document?.getElementById('plafondFable');
  if (tableFable.status !== 'ok' || !tableFable.data.length) {
    el.replaceChildren();
    if (tableFable.status === 'ok') el.classList.remove('dash-skeleton');
    if (carte) carte.hidden = true;
    return;
  }
  if (carte) carte.hidden = false;
  el.replaceChildren();
  basculerLegendePromo(el, false);
  basculerLegende(el, 'reset', false);
  el.classList.remove('dash-skeleton');
  const fenetres = semainesDansPeriode(tableFable.data, ctx.periode, 'semaine', ctx.dernierJour());
  if (!fenetres.length) return;

  const enJetons = ctx.enJetons();
  const rows = fenetres.map((r, i) => mesurer(r, r.debutFenetre || `${r.semaine}-${i}`, ctx));

  dessinerGraphePlafond(el, ctx, {
    rows,
    hauteur: 200,
    nbTicksY: 4,
    avecForfaits: false,
    contenuInfobulle: (r, multi) => {
      const coupee = r.parties?.length > 0;
      const lignes = coupee ? lignesParties(r.parties, ctx, multi)
        : [[null, tr('tip.100.fable'), libelles.statutFable(r, daterEn(ctx, multi))]];
      lignes.push([null, enJetons ? tr('tip.consomme.sortie') : tr('tip.consomme'), ctx.fmt(r.consomme)]);
      if (enJetons) lignes.push([null, tr('tip.consomme.usd'), ctx.usd(r.usd)]);
      const libPlafond = tr('tip.plafond') + (enJetons ? tr('tip.sortie') : '');
      const valPlafond = coupee ? null : valeurPlafond(r, ctx);
      if (valPlafond != null) lignes.push([null, libPlafond, valPlafond]);
      return { entete: `${tr('tip.fenetre.fable')} ${jourSemaine(r.semaine, ctx.langue, multi)}`, lignes };
    },
  });
}

function formaterFourchette(minVal, maxVal, medVal, fmt) {
  if (medVal == null) return '—';
  const bas = fmt(minVal);
  const haut = fmt(maxVal);
  return minVal === maxVal || bas === haut ? fmt(medVal) : `${bas} – ${haut} (${fmt(medVal)})`;
}

// Largeur minimale d'un jour : au-delà, le nuage défile au lieu de serrer ses points
const LARGEUR_JOUR = 22;

// Dates de l'axe, au milieu de leur jour : un jour sur n, compté depuis la fin pour que le plus récent soit toujours
// daté. La première est omise si elle déborde sur les montants de l'axe fixe.
function joursDates(x, place) {
  const d3 = globalThis.d3, [debut, fin] = x.domain();
  const jours = d3.utcDay.range(debut, fin), largeurJour = x(d3.utcDay.offset(debut, 1)) - x(debut);
  const pas = Math.max(1, Math.ceil(place / largeurJour)), gauche = x(debut) + place / 2 - 12;
  return jours.filter((jour, i) => (jours.length - 1 - i) % pas === 0)
    .map(jour => new Date(+jour + JOUR_MS / 2)).filter(midi => x(midi) >= gauche);
}

// Socle commun aux nuages temporels UTC (pentes entre relevés et fenêtres 5 h) : axe Y recadré avec coupure « // »,
// moustaches journalières sur nuage dense, points pleins toujours au premier plan et cibles de survol prioritaires.
function dessinerNuageUtc(el, ctx, {
  rows, multi, margeY, formatY, estPlein, estPointille = () => false, grouperParJour = null, contenuInfobulle,
}) {
  const d3 = globalThis.d3;
  // Jours entiers : le premier et le dernier ont leur date, même avec des points sur un seul jour
  const [premier, dernier] = d3.extent(rows, r => r.t);
  const etendue = [d3.utcDay.floor(premier), d3.utcDay.offset(d3.utcDay.floor(dernier), 1)];
  const nbJours = Math.max(1, d3.utcDay.count(...etendue));
  // À droite, la moitié d'une date
  const hauteur = 240, marges = { t: 12, r: multi ? 42 : 26, b: 26, l: 50 };
  const largeur = largeurGraphe(el, nbJours, LARGEUR_JOUR, marges);
  const largeurUtile = Math.max(1, largeur - marges.l - marges.r);
  const x = d3.scaleUtc(etendue, [marges.l, largeur - marges.r]);
  const { domaine, brise } = domaineYNuage(rows.map(r => r.plafond), margeY);
  const y = d3.scaleLinear(domaine, [hauteur - marges.b - (brise ? 10 : 0), marges.t]).nice(4);
  const axeCoupe = y.domain()[0] > 0;
  if (brise && !axeCoupe && typeof y.range === 'function') y.range([hauteur - marges.b, marges.t]);
  const defil = creerDefilement(el, largeur, marges, hauteur);
  const svg = d3.select(defil.cadre).append('svg')
    .attr('width', defil.largeur).attr('viewBox', `0 0 ${largeur} ${hauteur}`);
  // L'axe vertical est le premier groupe : c'est lui que creerDefilement recopie à gauche, avec son repère de coupure
  const axeY = svg.append('g').attr('transform', `translate(${marges.l},0)`);
  stylerAxe(axeY, d3.axisLeft(y).ticks(4).tickSize(-(largeur - marges.l - marges.r)).tickFormat(formatY));
  svg.select('.domain').remove();
  const promos = promosVisibles(ctx, x.domain());
  dessinerBandesPromo(
    svg,
    promos.map(p => ({ x: x(p.debut), largeur: x(p.fin) - x(p.debut) })),
    { haut: marges.t, bas: hauteur - marges.b },
  );
  basculerLegendePromo(el, promos.length > 0);
  if (axeCoupe) {
    // Repère permanent d’axe coupé, sous le dernier montant : dans la partie recopiée à gauche, il reste visible
    const brisure = axeY.append('g')
      .attr('class', 'cc-axe-coupe')
      .attr('transform', `translate(-6,${hauteur - marges.b - 3})`)
      .attr('aria-hidden', 'true');
    brisure.append('rect')
      .attr('x', -4).attr('y', -4).attr('width', 8).attr('height', 7)
      .attr('fill', 'var(--color-panel)');
    brisure.append('path')
      .attr('d', 'M-3,-1 L3,-4 M-3,2 L3,-1')
      .attr('fill', 'none')
      .attr('stroke', 'var(--color-fg-muted)')
      .attr('stroke-width', 1.5)
      .attr('stroke-linecap', 'round');
  }
  stylerAxe(
    svg.append('g').attr('transform', `translate(0,${hauteur - marges.b})`),
    d3.axisBottom(x).tickValues(joursDates(x, multi ? 100 : 72)).tickSize(0).tickPadding(8)
      .tickFormat(d => ctx.dateCourteUTC(d, multi)),
  );

  const nbCreux = rows.filter(r => !estPlein(r)).length;
  const seuilMoustache = Math.max(18, Math.floor(largeurUtile / 9));
  const { pleins, creuxIndividuels, moustaches } = grouperNuageParJour(rows, {
    estPlein,
    jourDe: grouperParJour?.jourDe ?? (() => ''),
    actif: Boolean(grouperParJour) && nbCreux > seuilMoustache,
  });

  basculerLegende(el, 'moustaches', moustaches.length > 0);
  const nbElements = pleins.length + creuxIndividuels.length + moustaches.length;
  const espace = largeurUtile / Math.max(1, nbElements);
  const facteurLargeur = Math.min(1, Math.max(0, (largeurUtile - 240) / 260));
  const facteurDensite = Math.min(1, Math.max(0, (espace - 6) / 18));
  const rayonCreux = Number((2.8 + 1.4 * Math.min(facteurLargeur, facteurDensite)).toFixed(2));
  const rayonPlein = Number(Math.min(5, Math.max(4, rayonCreux + 0.9)).toFixed(2));

  if (moustaches.length) {
    const calqueMoustaches = svg.append('g').attr('class', 'cc-nuage-moustaches');
    calqueMoustaches.selectAll('line.cc-moustache-tige').data(moustaches).join('line')
      .attr('class', 'cc-moustache-tige')
      .attr('x1', m => x(m.t)).attr('x2', m => x(m.t))
      .attr('y1', m => y(m.max)).attr('y2', m => y(m.min))
      .attr('stroke', 'var(--cc-serie-0)')
      .attr('stroke-width', 1.75)
      .attr('stroke-opacity', 0.55)
      .attr('stroke-linecap', 'round');
    for (const cleBorne of ['max', 'min']) {
      calqueMoustaches.selectAll(`line.cc-moustache-${cleBorne}`).data(moustaches).join('line')
        .attr('class', `cc-moustache-${cleBorne}`)
        .attr('x1', m => x(m.t) - 3).attr('x2', m => x(m.t) + 3)
        .attr('y1', m => y(m[cleBorne])).attr('y2', m => y(m[cleBorne]))
        .attr('stroke', 'var(--cc-serie-0)')
        .attr('stroke-width', 1.25)
        .attr('stroke-opacity', 0.55);
    }
    calqueMoustaches.selectAll('line.cc-moustache-med').data(moustaches).join('line')
      .attr('class', 'cc-moustache-med')
      .attr('x1', m => x(m.t) - 5).attr('x2', m => x(m.t) + 5)
      .attr('y1', m => y(m.mediane)).attr('y2', m => y(m.mediane))
      .attr('stroke', 'var(--cc-serie-0)')
      .attr('stroke-width', 2.4)
      .attr('stroke-linecap', 'round');
  }

  if (creuxIndividuels.length) {
    svg.append('g').attr('class', 'cc-nuage-creux').selectAll('circle').data(creuxIndividuels).join('circle')
      .attr('cx', r => x(r.t))
      .attr('cy', r => y(r.plafond))
      .attr('r', rayonCreux)
      .attr('fill', 'var(--color-panel)')
      .attr('fill-opacity', r => (estPointille(r) ? null : 0.7))
      .attr('stroke', r => (estPointille(r) ? 'var(--color-fg-muted)' : 'var(--cc-serie-0)'))
      .attr('stroke-opacity', r => (estPointille(r) ? null : 0.65))
      .attr('stroke-width', r => (estPointille(r) ? 1.75 : 1.6))
      .attr('stroke-dasharray', r => (estPointille(r) ? '2.5 2' : null));
  }

  // Points pleins toujours tracés après les projections et moustaches, avec halo panneau pour rester lisibles en amas.
  if (pleins.length) {
    svg.append('g').attr('class', 'cc-nuage-pleins').selectAll('circle').data(pleins).join('circle')
      .attr('cx', r => x(r.t))
      .attr('cy', r => y(r.plafond))
      .attr('r', rayonPlein)
      .attr('fill', 'var(--cc-serie-0)')
      .attr('stroke', 'var(--color-panel)')
      .attr('stroke-width', 1.5);
  }

  const infobulle = creerInfobulle(el, ctx);
  // Cibles larges placées dans l’ordre moustaches → creux → pleins pour que les pleins gagnent au survol.
  const calqueCibles = svg.append('g').attr('class', 'cc-nuage-cibles');
  if (moustaches.length && grouperParJour?.contenuInfobulle) {
    calqueCibles.selectAll('rect').data(moustaches).join('rect')
      .attr('x', m => x(m.t) - 8)
      .attr('width', 16)
      .attr('y', m => (y(m.max) + y(m.min)) / 2 - Math.max(24, y(m.min) - y(m.max) + 16) / 2)
      .attr('height', m => Math.max(24, y(m.min) - y(m.max) + 16))
      .attr('fill', 'transparent')
      .on('pointermove', (ev, m) => {
        const { entete, lignes } = grouperParJour.contenuInfobulle(m);
        infobulle.show(entete, lignes, defil.x(x(m.t)), defil.y(y(m.max)));
      })
      .on('pointerleave', () => infobulle.hide());
  }
  const ajouterCiblesPoints = (donnees, classe) => {
    if (!donnees.length) return;
    calqueCibles.selectAll(`circle.${classe}`).data(donnees).join('circle')
      .attr('class', classe)
      .attr('cx', r => x(r.t))
      .attr('cy', r => y(r.plafond))
      .attr('r', 12)
      .attr('fill', 'transparent')
      .on('pointermove', (ev, r) => {
        const { entete, lignes } = contenuInfobulle(r);
        infobulle.show(entete, lignes, defil.x(x(r.t)), defil.y(y(r.plafond)));
      })
      .on('pointerleave', () => infobulle.hide());
  };
  ajouterCiblesPoints(creuxIndividuels, 'cc-cible-creux');
  ajouterCiblesPoints(pleins, 'cc-cible-plein');

  if (largeur <= (el.clientWidth || 600)) return;
  const jours = [etendue[0], new Date(etendue[1] - 1)].map(d => d.toISOString().slice(0, 10));
  const p = phrases(ctx);
  brancherApercu(apercuNuage(el), el, {
    cadre: defil.cadre, large: true, marge: marges.l, largeur, pas: largeurUtile / nbJours,
    titre: p.apercuHeures(p.compteColonnesHeures('jours', nbJours, ctx.int(nbJours)),
      formaterPlageCourte(...jours, ctx.langue, ctx.dernierJour())),
    // Les mêmes points en tout petit : on voit où il y a des mesures avant d'y aller
    dessinerFond: (piste, largeurPiste, hauteurPiste) => {
      const xPiste = d3.scaleUtc(etendue, [0, largeurPiste]);
      const yPiste = d3.scaleLinear(y.domain(), [hauteurPiste - 1.5, 1.5]);
      piste.selectAll('circle').data(rows).join('circle')
        .attr('cx', r => xPiste(r.t)).attr('cy', r => yPiste(r.plafond)).attr('r', 1.2)
        .attr('fill', 'var(--cc-serie-0)').attr('fill-opacity', 0.6);
    },
  });
}

// Un point par intervalle entre deux relevés ; plein seulement si l’intervalle fait au plus 12 h sans silence,
// car une pente mesurée sur plus long ou à travers un silence est moins sûre.
export function dessinerPentes(el, ctx) {
  const tablePentes = ctx.table('pentes');
  el.replaceChildren();
  viderApercu(apercuNuage(el));
  basculerLegendePromo(el, false);
  if (tablePentes.status !== 'ok') return;
  el.classList.remove('dash-skeleton');
  const brutes = momentsDansPeriode(tablePentes.data, ctx.periode, 'fin', ctx.dernierJour(), ctx.fuseau?.());
  if (!brutes.length) return;

  const rows = brutes.map(r => ({
    ...r,
    tDebut: new Date(r.debut + ':00Z'),
    t: new Date(r.fin + ':00Z'),
    plafond: Number(r.plafond),
    heures: Number(r.heures),
  }));
  const multi = multiAnnees(rows.flatMap(r => [r.debut, r.fin, ctx.jourParis(r.tDebut), ctx.jourParis(r.t)]));

  dessinerNuageUtc(el, ctx, {
    rows,
    multi,
    margeY: 1.05,
    formatY: ctx.usd,
    estPlein: r => r.heures <= 12 && !estSilence(r),
    estPointille: r => estSilence(r),
    contenuInfobulle: r => {
      const ecartTxt = `${r.ecart} ${tr('tip.points')} ${tr('tip.en')} ${ctx.int(Math.round(r.heures))} h`;
      const lignes = [
        [null, tr('tip.100'), ctx.usd(r.plafond)],
        [null, tr('tip.ecart'), ecartTxt],
      ];
      if (estSilence(r)) lignes.push([null, tr('tip.releves'), tr('tip.prudence')]);
      if (!libelles.vide(r.promo)) lignes.push([null, tr('tip.promo'), libelles.promo(r)]);
      const multiTip = multi || ctx.jourParis(r.tDebut).slice(0, 4) !== ctx.jourParis(r.t).slice(0, 4);
      return {
        entete: `${ctx.dateHeureParis(r.tDebut, multiTip)} → ${ctx.dateHeureParis(r.t, multiTip)}`,
        lignes,
      };
    },
  });
}

export function dessinerPlafond5h(el, ctx) {
  const tablePlafonds5h = ctx.table('plafonds5h');
  el.replaceChildren();
  viderApercu(apercuNuage(el));
  basculerLegendePromo(el, false);
  basculerLegende(el, 'moustaches', false);
  if (tablePlafonds5h.status !== 'ok') return;
  el.classList.remove('dash-skeleton');
  const brutes = momentsDansPeriode(tablePlafonds5h.data, ctx.periode, 'moment', ctx.dernierJour(), ctx.fuseau?.());
  if (!brutes.length) return;

  const rows = brutes.map(r => ({
    ...r,
    t: new Date(r.moment + ':00Z'),
    usd: libelles.vide(r.plafond) ? null : Number(r.plafond),
    plafond: Number(ctx.enJetons() ? r.sortie : r.plafond),
  }));
  const multi = multiAnnees(rows.flatMap(r => [r.moment, ctx.jourParis(r.t)]));

  dessinerNuageUtc(el, ctx, {
    rows,
    multi,
    margeY: 1.1,
    formatY: ctx.fmt,
    estPlein: r => libelles.atteint(r),
    grouperParJour: {
      jourDe: r => ctx.jourParis(r.t),
      contenuInfobulle: m => {
        const statut = m.medPct == null
          ? `×${ctx.int(m.nb)}`
          : `×${ctx.int(m.nb)} · ${libelles.statut5h({ etat: 'projete', pct: m.medPct })}`;
        return {
          entete: ctx.jourLong(m.jour, multi),
          lignes: [
            [null, '', statut],
            [null, tr('tip.plafond'), formaterFourchette(m.minUsd, m.maxUsd, m.medUsd, ctx.usd)],
            [null, tr('tip.jetons.sortie'), formaterFourchette(m.minSortie, m.maxSortie, m.medSortie, ctx.compact)],
          ],
        };
      },
    },
    contenuInfobulle: r => ({
      entete: ctx.dateHeureParis(r.t, multi),
      lignes: [
        [null, '', libelles.statut5h(r)],
        [null, tr('tip.plafond'), r.usd == null ? '—' : ctx.usd(r.usd)],
        [null, tr('tip.jetons.sortie'), ctx.compact(Number(r.sortie))],
      ],
    }),
  });
}
