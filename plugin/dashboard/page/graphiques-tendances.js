// Tendances de la page commune (#152) : barres empilées par modèle, par jour, semaine ou mois, et leur légende.
import { libelles } from './libelles.js';
import { LANGUES, tr, multiAnnees } from './dico.js';
import { JOUR_MS } from './graphiques-calcul.js';
import {
  creerDefilement, creerInfobulle, dessinerReperesReset, largeurGraphe, stylerAxe,
} from './graphiques-socle.js';
import { synchroniserBoutonCsv } from './tableaux.js';
import { elementModele, legendeModeles } from './modeles.js';
import { calculerTendances } from './vue-calcul.js';
import { ligneAutre, noeud, phrases, preparerZone, valeur } from './vue-outils.js';

const avecForfait = ctx => ctx.source !== 'antigravity';

export function dessinerTitreTendances(el, ctx) {
  el.textContent = phrases(ctx).titreTendances(ctx.grain, ctx.enJetons(), avecForfait(ctx));
}

export function dessinerSousTitreTendances(el, ctx) {
  el.textContent = phrases(ctx).sousTendances(ctx.grain, avecForfait(ctx), ctx.fuseau());
}

export function dessinerLegendeTendances(el, ctx) {
  el.replaceChildren(...legendeModeles(calculerTendances(ctx).modeles).map(({ couleur, nom }) => {
    const puce = noeud('i');
    puce.style.background = couleur;
    return noeud('span', '', puce, nom);
  }));
}

// Segments d'une barre empilée, de bas en haut : 2 px entre deux modèles, coins arrondis au sommet seulement
function segments(colonne, y, x, largeur) {
  let cumul = 0;
  const visibles = colonne.parts.filter(p => p.v > 0);
  return visibles.map(({ modele, v }, i) => {
    const bas = y(cumul), hautPlein = y(cumul += v), dernier = i === visibles.length - 1;
    const haut = hautPlein + (dernier ? 0 : Math.min(2, (bas - hautPlein) / 2));
    const r = dernier ? Math.min(3, bas - haut, largeur / 2) : 0;
    const droite = x + largeur;
    return {
      couleur: elementModele(modele).couleur,
      trace: `M${x} ${bas}V${haut + r}Q${x} ${haut} ${x + r} ${haut}H${droite - r}`
        + `Q${droite} ${haut} ${droite} ${haut + r}V${bas}Z`,
    };
  });
}

// Traits des resets déclarés à la main, un style et une légende par type (la remise à zéro calculée d'après le cycle
// reste en pointillé gris). Tous dans la couleur du texte : l'accent se confondait avec les barres d'Opus.
const COULEUR_RESET = 'var(--color-fg)';
const RESET_HEBDO = { legende: 'cc-reset-precis', epaisseur: 1.5, pointille: null, libelle: () => tr('reset.decl') };
const RESET_FABLE = {
  legende: 'cc-reset-fable', epaisseur: 1.5, pointille: '6 3', libelle: () => tr('reset.fable.decl'),
};
const RESET_COMPLET = {
  legende: 'cc-reset-complet', epaisseur: 3, pointille: null, libelle: () => tr('reset.complet.decl'),
};
const STYLES_RESET = [RESET_HEBDO, RESET_FABLE, RESET_COMPLET];
function styleReset(r) {
  if (libelles.estResetComplet(r)) return RESET_COMPLET;
  return libelles.estResetFable(r) ? RESET_FABLE : RESET_HEBDO;
}

// Colonne d'un reset déclaré. L'ancienne forme n'a pas d'heure (t null) : seule sa semaine est connue.
function cleReset({ t, semaine }, grain, ctx) {
  if (grain === 'semaines') return semaine;
  if (!t) return null;
  return grain === 'mois' ? ctx.jourParis(t).slice(0, 7) : ctx.jourParis(t);
}

// Resets des colonnes affichées : déclarés, et en vue par jour remises à zéro du cycle. Heure du fuseau de l'axe : un
// reset déclaré à 23 h UTC tombe le lendemain à Paris. Vide pour Antigravity, dont le cycle n'est pas connu.
// Un reset déclaré à l'avance ne se montre pas avant son heure, comme sur les plafonds ; sans heure connue, il reste
function resetsDesColonnes(ctx, grain, colonnes) {
  if (!avecForfait(ctx)) return { remises: new Map(), declares: [] };
  const remises = new Map((grain === 'jours' ? colonnes : [])
    .map(c => [c.cle, ctx.resetsDuJourParis(c.cle)[0]]).filter(([, t]) => t));
  const table = ctx.table('resets'), affiches = new Set(colonnes.map(c => c.cle));
  const declares = (table.status === 'ok' ? table.data : []).map(r => {
    const t = r.quand ? new Date(Date.parse(`${r.quand}:00Z`)) : null;
    return { t, cle: cleReset({ t, semaine: r.semaine }, grain, ctx), style: styleReset(r), note: r.note || '' };
  }).filter(r => affiches.has(r.cle) && !(r.t > Date.now()));
  return { remises, declares };
}

// Une légende de reset n'apparaît que s'il y a au moins un trait ou un repère de ce type à expliquer
function synchroniserLegendesResets({ remises, declares }, grain) {
  const montrer = (classe, visible) => {
    globalThis.document?.querySelectorAll(`#legJours .${classe}`).forEach(el => { el.hidden = !visible; });
  };
  montrer('cc-reset-cycle', remises.size > 0);
  for (const style of STYLES_RESET) {
    montrer(style.legende, grain === 'jours' && declares.some(r => r.style === style));
  }
  montrer('cc-reset-semaine', grain === 'semaines' && declares.length > 0);
}

export function estEnCours(cle, grain, ctx, maintenant = Date.now()) {
  const aujourdhui = ctx.jourParis(new Date(maintenant));
  if (grain === 'mois') return cle === aujourdhui.slice(0, 7);
  if (grain === 'jours') return cle === aujourdhui;
  if (avecForfait(ctx)) return ctx.resetDu(cle).getTime() + 7 * JOUR_MS > maintenant;
  return Date.parse(`${cle}T12:00:00Z`) + 6 * JOUR_MS >= Date.parse(`${aujourdhui}T12:00:00Z`);
}

function enteteSemaine(cle, ctx, multi) {
  if (!avecForfait(ctx)) {
    const dimanche = new Date(Date.parse(`${cle}T12:00:00Z`) + 6 * JOUR_MS).toISOString().slice(0, 10);
    const annee = multi || multiAnnees([cle, dimanche]);
    return `${tr('mot.du')} ${ctx.jourLong(cle, annee)} ${tr('mot.au')} ${ctx.jourLong(dimanche, annee)}`;
  }
  const debut = ctx.resetDu(cle), fin = new Date(debut.getTime() + 7 * JOUR_MS);
  const jours = [ctx.jourParis(debut), ctx.jourParis(fin)], annee = multi || multiAnnees(jours);
  return `${tr('mot.du')} ${ctx.jourLong(jours[0], annee)} ${ctx.heureParis(debut)} `
    + `${tr('mot.au')} ${ctx.jourLong(jours[1], annee)} ${ctx.heureParis(fin)} (${ctx.fuseau()})`;
}

function enteteJour(cle, { remises, declares }, ctx, multi) {
  const remise = remises.get(cle);
  const cycle = remise ? ` (${tr('remise')} ${tr('mot.a')} ${ctx.heureParis(remise)})` : '';
  const notes = declares.filter(r => r.cle === cle).map(r => (
    ` ; ${r.style.libelle()} ${tr('mot.a')} ${ctx.heureTexte(r.t)}${r.note ? ` (${r.note})` : ''}`
  ));
  return ctx.jourLong(cle, multi) + cycle + notes.join('');
}

// Une semaine ou un mois peut avoir plusieurs resets : une ligne chacun, avec sa date
function lignesResets(cle, { declares }, ctx, multi) {
  return declares.filter(r => r.cle === cle).map(({ t, style, note }) => {
    if (!t) return [null, style.libelle(), note];
    const date = `${ctx.jourLong(ctx.jourParis(t), multi)} ${tr('mot.a')} ${ctx.heureTexte(t)}`;
    return [null, style.libelle(), note ? `${date} (${note})` : date];
  });
}

// Resets qui ont coupé le compteur tous modèles de cette semaine : un reset Fable n'y touche pas
export function lignesResetsSemaine(semaine, ctx, multi) {
  const { declares } = resetsDesColonnes(ctx, 'semaines', [{ cle: semaine }]);
  return lignesResets(semaine, { declares: declares.filter(r => r.style !== RESET_FABLE) }, ctx, multi);
}

// parBarre : largeur minimale d'une colonne avant défilement ; date : place d'une étiquette de l'axe, sans et avec
// l'année ; plein : part de la colonne prise par la barre
const MESURES = {
  jours: { parBarre: 7, date: [84, 110], plein: 0.7, max: 24 },
  semaines: { parBarre: 30, date: [66, 92], plein: 0.76, max: 72 },
  mois: { parBarre: 42, date: [56, 76], plein: 0.76, max: 96 },
};
const DEMI_MENTION = 34; // moitié de « in progress », la plus large des mentions, avec un peu d'air
const Y_JOUR_EN_COURS = 16; // ligne de base de la mention du jour en cours, dans la marge du haut

// Dates de l'axe : un jour de remise à zéro sur `pas` quand la période en a, sinon une colonne sur `pas`, comptée
// depuis la fin pour que la plus récente soit toujours datée
function etiquettesAxe(colonnes, grain, resets, place) {
  const reperes = colonnes.map((c, i) => i).filter(i => !resets.remises.size || resets.remises.has(colonnes[i].cle));
  const pas = Math.max(1, Math.ceil(reperes.length / place));
  return new Set(reperes.filter((_, rang) => (reperes.length - 1 - rang) % pas === 0).map(i => colonnes[i].cle));
}

const valeurInconnue = colonne => colonne.parts.some(p => p.v === null);

// La mention du jour en cours reste au-dessus des barres, contours et valeurs inconnues qu'elle surplombe
function margeHauteJours(colonnes) {
  if (!colonnes.some(c => c.enCours && c.appels)) return 12;
  return Y_JOUR_EN_COURS + (colonnes.some(valeurInconnue) ? 22 : 12);
}

export function dessinerTendances(el, ctx) {
  const d3 = globalThis.d3, { grain, colonnes: brutes } = calculerTendances(ctx);
  preparerZone(el);
  synchroniserBoutonCsv('vueJours', brutes.some(c => c.appels));
  const resets = resetsDesColonnes(ctx, grain, brutes);
  synchroniserLegendesResets(resets, grain);
  if (!brutes.length) return;
  const maintenant = Date.now();
  const colonnes = brutes.map(c => ({ ...c, enCours: estEnCours(c.cle, grain, ctx, maintenant) }));
  const mesures = MESURES[grain], multi = multiAnnees(colonnes.map(c => c.cle));
  const coupees = new Set(grain === 'semaines' ? resets.declares.map(r => r.cle) : []);
  // À droite, la moitié de la dernière date ; en haut, la place des mentions « en cours » et « incomplète » ; en bas,
  // celle des dates et du repère de reset
  const haut = grain === 'jours' ? margeHauteJours(colonnes) : 24;
  const marges = { t: haut, r: multi ? 42 : 22, b: coupees.size ? 42 : 26, l: 54 }, hauteur = 260;
  const largeur = largeurGraphe(el, colonnes.length, mesures.parBarre, marges);
  const x = d3.scaleBand(colonnes.map(c => c.cle), [marges.l, largeur - marges.r]);
  const y = d3.scaleLinear([0, d3.max(colonnes, c => c.total) || 1], [hauteur - marges.b, marges.t]).nice(4);
  const largeurBarre = Math.min(mesures.max, x.step() * mesures.plein);
  const gauche = cle => x(cle) + (x.step() - largeurBarre) / 2, milieu = cle => x(cle) + x.step() / 2;
  const defil = creerDefilement(el, largeur, marges, hauteur);
  const svg = d3.select(defil.cadre).append('svg')
    .attr('width', defil.largeur).attr('viewBox', `0 0 ${largeur} ${hauteur}`);
  stylerAxe(
    svg.append('g').attr('transform', `translate(${marges.l},0)`),
    d3.axisLeft(y).ticks(4).tickSize(-(largeur - marges.l - marges.r)).tickFormat(ctx.formatAxe(y.ticks(4))),
  );
  svg.select('.domain').remove();
  const place = Math.max(1, Math.floor((largeur - marges.l) / mesures.date[multi ? 1 : 0]));
  const datees = etiquettesAxe(colonnes, grain, resets, place);
  const dateAxe = cle => (grain === 'mois' ? ctx.moisCourt(cle, multi) : ctx.jourCourt(cle, multi));
  stylerAxe(
    svg.append('g').attr('transform', `translate(0,${hauteur - marges.b})`),
    d3.axisBottom(x).tickSize(0).tickPadding(8).tickFormat(cle => (datees.has(cle) ? dateAxe(cle) : '')),
  );

  // Le trait tombe à l'heure exacte dans la bande du jour, pas au début de la bande
  const tracer = (donnees, couleur, { epaisseur, pointille }) => svg.append('g').selectAll('line').data(donnees)
    .join('line')
    .attr('x1', r => x(r.cle) + x.step() * ctx.heureParisDec(r.t) / 24)
    .attr('x2', r => x(r.cle) + x.step() * ctx.heureParisDec(r.t) / 24)
    .attr('y1', marges.t).attr('y2', hauteur - marges.b)
    .attr('stroke', couleur).attr('stroke-width', epaisseur).attr('stroke-dasharray', pointille);
  const remises = [...resets.remises].map(([cle, t]) => ({ cle, t }));
  tracer(remises, 'var(--cds-chart-reference)', { epaisseur: 1.5, pointille: '4 3' });

  // Jours sans journaux : bande pleine hauteur, pour qu'une barre basse n'y passe pas pour un jour calme
  svg.append('g').selectAll('rect').data(grain === 'jours' ? colonnes.filter(c => c.manque) : []).join('rect')
    .attr('x', c => x(c.cle)).attr('width', x.step())
    .attr('y', marges.t).attr('height', hauteur - marges.t - marges.b)
    .attr('fill', 'var(--color-warn)').attr('fill-opacity', 0.25);

  svg.append('g').selectAll('path')
    .data(colonnes.flatMap(c => segments(c, y, gauche(c.cle), largeurBarre))).join('path')
    .attr('d', s => s.trace).attr('fill', s => s.couleur);
  // Jour, semaine ou mois en cours : contour, car son total n'est pas définitif. Pas de couleur atténuée : celle d'un
  // modèle y devenait celle d'une version plus ancienne.
  const hautContour = c => y(c.total ?? 0) - (valeurInconnue(c) ? 14 : 4);
  // Barres serrées des jours : le contour s'arrête à mi-chemin de la voisine
  const bord = grain === 'jours' ? Math.min(4, (x.step() - largeurBarre) / 2) : 4;
  svg.append('g').selectAll('rect').data(colonnes.filter(c => c.enCours && c.appels)).join('rect')
    .attr('class', 'cc-en-cours').attr('fill', 'none').attr('rx', 4)
    .attr('stroke', 'var(--color-fg-muted)').attr('stroke-width', 1.5).attr('stroke-dasharray', '4 3')
    .attr('x', c => gauche(c.cle) - bord).attr('width', largeurBarre + 2 * bord)
    .attr('y', hautContour).attr('height', c => hauteur - marges.b - hautContour(c));
  // Valeur inconnue : contour en pointillé au-dessus du connu, pour ne pas passer pour une colonne sans réponse
  svg.append('g').selectAll('rect').data(colonnes.filter(valeurInconnue)).join('rect')
    .attr('class', 'cc-vue-inconnu').attr('fill', 'none').attr('rx', 2)
    .attr('x', c => gauche(c.cle)).attr('width', largeurBarre)
    .attr('y', c => y(c.total ?? 0) - 11).attr('height', 9);
  // Resets déclarés devant les barres : un jour de forte consommation cacherait le trait
  if (grain === 'jours') {
    for (const style of STYLES_RESET) {
      tracer(resets.declares.filter(r => r.style === style), COULEUR_RESET, style);
    }
  }
  // Mention plus large que sa colonne : au-dessus de la plus haute des barres qu'elle recouvre
  const portee = Math.ceil(Math.max(0, DEMI_MENTION / x.step() - 0.5));
  const sommet = i => Math.min(...colonnes.slice(Math.max(0, i - portee), i + portee + 1).map(c => y(c.total ?? 0)));
  const incomplete = grain === 'mois' ? tr('bar.incomplet') : tr('bar.incomplete');
  const mention = c => (c.enCours ? tr('en.cours') : incomplete);
  svg.append('g').selectAll('text').data(grain === 'jours' ? [] : colonnes.filter(c => c.enCours || c.manque))
    .join('text').text(mention)
    .attr('x', c => milieu(c.cle)).attr('y', c => sommet(colonnes.indexOf(c)) - 14)
    .attr('text-anchor', 'middle').style('font-size', 'var(--cds-font-size-caption)')
    .attr('fill', c => (c.enCours ? 'var(--color-fg-muted)' : 'var(--color-warn)'));
  // Jour en cours : dans la marge du haut, car plus bas la mention, large de plusieurs jours, couvrirait les traits de
  // remise à zéro. Ce jour est tout à droite : sans la place de centrer le mot, il finit au bord du cadre
  const auBord = c => milieu(c.cle) > largeur - DEMI_MENTION;
  svg.append('g').selectAll('text').data(grain === 'jours' ? colonnes.filter(c => c.enCours && c.appels) : [])
    .join('text').text(tr('en.cours'))
    .attr('x', c => (auBord(c) ? largeur : milieu(c.cle))).attr('y', Y_JOUR_EN_COURS)
    .attr('text-anchor', c => (auBord(c) ? 'end' : 'middle')).style('font-size', 'var(--cds-font-size-caption)')
    .attr('fill', 'var(--color-fg-muted)');
  dessinerReperesReset(svg, colonnes.filter(c => coupees.has(c.cle)), {
    x: c => milieu(c.cle), hauteur, nombre: c => resets.declares.filter(r => r.cle === c.cle).length,
  });

  const entete = cle => {
    if (grain === 'mois') return ctx.moisLong(cle);
    return grain === 'jours' ? enteteJour(cle, resets, ctx, multi) : enteteSemaine(cle, ctx, multi);
  };
  const infobulle = creerInfobulle(el, ctx), sep = LANGUES[ctx.langue].sep;
  // Zones transparentes sur toute la hauteur : l'infobulle répond même au-dessus d'une barre basse ou sur le repère
  svg.append('g').selectAll('rect').data(colonnes).join('rect')
    .attr('x', c => x(c.cle)).attr('width', x.step())
    .attr('y', marges.t).attr('height', hauteur - marges.t)
    .attr('fill', 'transparent')
    .on('pointermove', (ev, c) => {
      const lignes = [
        [null, tr('tip.total'), valeur(c.total, ctx)],
        ...c.parts.map(p => [elementModele(p.modele).couleur, ctx.nomModele(p.modele), valeur(p.v, ctx)]),
        ligneAutre(c.autre, ctx), [null, tr('tip.reponses'), ctx.int(c.appels)],
      ];
      const incomplet = grain === 'semaines' ? tr('tip.incomplete') : tr('tip.incomplet');
      if (c.manque) lignes.push([null, null, `${incomplet}${sep}${c.manque}`]);
      if (grain !== 'jours') lignes.push(...lignesResets(c.cle, resets, ctx, multi));
      infobulle.show(entete(c.cle), lignes, defil.x(milieu(c.cle)), defil.y(y(c.total ?? 0)));
    })
    .on('pointerleave', () => infobulle.hide());
}
