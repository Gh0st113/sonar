// Socle SVG / DOM partagé par tous les graphiques : défilement avec axe fixe, infobulle, style d’axes,
// barres horizontales, étendue UTC et état vide / erreur.
import { LANGUES, tr } from './dico.js';

// Avec beaucoup de semaines ou de jours, chaque barre garde `parBarre` px : le graphique défile au lieu de
// réduire les barres à un trait illisible. Avec `padding > 0` (ex. #plafond), le pas est calé sur un nombre
// entier de barres visibles pour qu’en fin de défilement aucune étiquette centrée ne chevauche .cc-axe-fixe.
export function largeurGraphe(el, nbBarres, parBarre, marges, padding = 0) {
  const largeurCadre = el.clientWidth || 600;
  const dispo = largeurCadre - marges.l - marges.r;
  if (padding > 0 && dispo >= parBarre * (1 + padding) && nbBarres * parBarre > dispo) {
    const k = Math.max(1, Math.floor(dispo / parBarre - padding));
    const step = dispo / (k + padding);
    return Math.max(largeurCadre, Math.round(marges.l + marges.r + (nbBarres + padding) * step));
  }
  return Math.max(largeurCadre, Math.ceil(marges.l + marges.r + nbBarres * parBarre));
}

export function marquerAbsence(el, absent, enErreur = false) {
  if (!absent) {
    delete el.dataset.absent;
    delete el.dataset.erreur;
    return;
  }
  el.classList.remove('dash-skeleton');
  if (enErreur) {
    el.dataset.erreur = '1';
    el.dataset.absent = tr('etat.erreur');
  } else {
    delete el.dataset.erreur;
    el.dataset.absent = tr('etat.absent');
  }
}

// Ouvert sur la fin parce que les données récentes intéressent le plus ; l’axe vertical est cloné à gauche
// pour que les valeurs restent lisibles pendant le défilement.
export function creerDefilement(el, largeurSvg, marges, hauteurSvg) {
  const d3 = globalThis.d3;
  const cadre = document.createElement('div');
  cadre.className = 'cc-defil';
  el.append(cadre);
  const large = largeurSvg > (el.clientWidth || 600);
  if (large) {
    cadre.addEventListener('scroll', () => {
      const tipEl = el.querySelector('.cc-tip');
      if (tipEl) tipEl.hidden = true;
    }, { passive: true });
    requestAnimationFrame(() => {
      if (cadre.isConnected === false) return; // dessin déjà remplacé : son axe se poserait sur le nouveau
      cadre.scrollLeft = cadre.scrollWidth;
      const axe = cadre.querySelector('svg > g');
      if (!axe) return;
      // Les chiffres d’un axisLeft décalé de marges.l finissent à marges.l - 9 : 49 px masque la barre cachée sans
      // déborder sur la première étiquette visible.
      const largeurAxe = Math.max(0, marges.l - 1);
      const calque = d3.select(el).insert('svg', '.cc-tip')
        .attr('class', 'cc-axe-fixe')
        .attr('width', largeurAxe)
        .attr('height', hauteurSvg)
        .attr('viewBox', `0 0 ${largeurAxe} ${hauteurSvg}`)
        .attr('aria-hidden', 'true');
      calque.node().append(axe.cloneNode(true));
    });
  }
  const echelle = () => {
    const svgEl = cadre.querySelector('svg');
    return svgEl ? svgEl.getBoundingClientRect().width / largeurSvg || 1 : 1;
  };
  return {
    cadre,
    largeur: large ? largeurSvg : '100%',
    x: v => v * echelle() - cadre.scrollLeft,
    y: v => v * echelle(),
  };
}

export function creerInfobulle(el, ctx) {
  let tipEl = el.querySelector('.cc-tip');
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'cc-tip';
    tipEl.hidden = true;
    el.append(tipEl);
  }
  return {
    show(entete, lignes, x, y) {
      tipEl.replaceChildren();
      const blocEntete = document.createElement('div');
      blocEntete.className = 'cc-tip-head';
      blocEntete.textContent = entete;
      tipEl.append(blocEntete);
      const sep = LANGUES[ctx.langue].sep;
      for (const [couleur, nom, val] of lignes) {
        const ligne = document.createElement('div');
        if (couleur) {
          const puce = document.createElement('i');
          puce.style.background = couleur;
          ligne.append(puce);
        }
        ligne.append(document.createTextNode(nom ? `${nom}${sep}${val}` : val));
        tipEl.append(ligne);
      }
      tipEl.hidden = false;
      const largeurBulle = tipEl.offsetWidth;
      const largeurCarte = el.clientWidth;
      tipEl.style.left = Math.max(0, Math.min(largeurCarte - largeurBulle, x - largeurBulle / 2)) + 'px';
      tipEl.style.top = Math.max(0, y - tipEl.offsetHeight - 8) + 'px';
    },
    hide() {
      tipEl.hidden = true;
    },
  };
}

// D3 pose ses propres police et couleurs sur les axes : on les retire pour suivre le thème clair / sombre.
export function stylerAxe(groupe, axe) {
  groupe.call(axe).attr('font-size', null).attr('font-family', null);
  groupe.selectAll('text')
    .attr('fill', 'var(--color-fg-muted)')
    .style('font-size', 'var(--cds-font-size-caption)');
  groupe.selectAll('.domain').attr('stroke', 'var(--cds-chart-axis)');
  groupe.selectAll('.tick line').attr('stroke', 'var(--cds-chart-grid)');
}

// Repère ↺ des semaines avec un reset déclaré, et « ×4 » s'il y en a plusieurs. Sous la date : ni les barres, ni les
// montants, ni les mentions ne peuvent le toucher. Avec un nombre, il est plus petit : sur téléphone, deux semaines
// voisines des tendances n'ont que 30 px chacune
export function dessinerReperesReset(svg, semaines, { x, hauteur, nombre }) {
  svg.append('g').selectAll('text').data(semaines).join('text')
    .text(s => (nombre(s) > 1 ? `↺×${nombre(s)}` : '↺'))
    .attr('x', x).attr('y', hauteur - 6)
    .attr('text-anchor', 'middle').attr('fill', 'var(--color-fg)')
    .style('font-size', s => (nombre(s) > 1 ? 'var(--cds-font-size-caption)' : '16px'));
}

// Barres horizontales : une ligne par élément, libellé à gauche (ou au-dessus sur petit écran), valeur au bout.
export function dessinerBarresHorizontales(el, rows, cle, val, fmt, couleur) {
  const d3 = globalThis.d3;
  el.replaceChildren();
  el.classList.remove('dash-skeleton');
  if (!rows.length) return;
  const largeur = el.clientWidth || 320;
  const hauteurLigne = 28;
  const svg = d3.select(el).append('svg').attr('width', '100%');
  const etiquettes = svg.append('g').selectAll('text').data(rows).join('text')
    .text(d => d[cle])
    .attr('y', (d, i) => i * hauteurLigne + 18)
    .attr('fill', 'var(--color-fg)')
    .style('font-size', 'var(--cds-font-size-caption)');
  let gauche = 0;
  etiquettes.each(function () { gauche = Math.max(gauche, this.getComputedTextLength()); });

  const textesValeurs = svg.append('g').selectAll('text').data(rows).join('text')
    .text(d => fmt(d[val]))
    .attr('fill', 'var(--color-fg-muted)')
    .style('font-size', 'var(--cds-font-size-caption)');
  let droite = 0;
  textesValeurs.each(function () { droite = Math.max(droite, this.getComputedTextLength()); });

  // Si les libellés laissent moins de 80 px aux barres, ils passent au-dessus au lieu d’être tronqués.
  const dessus = gauche + 10 + droite + 80 > largeur;
  gauche = dessus ? 0 : gauche + 10;
  const nbLignes = rows.map(() => 1);
  if (dessus) {
    etiquettes.each(function (d, i) {
      if (this.getComputedTextLength() <= largeur) return;
      const texteSvg = d3.select(this).text(null);
      // Un tspan temporaire sert à mesurer chaque essai de ligne avec la vraie police.
      const mesureur = texteSvg.append('tspan');
      const largeurTexte = s => mesureur.text(s).node().getComputedTextLength();
      const lignes = [''];
      for (const mot of String(d[cle]).split(' ')) {
        const rangDerniere = lignes.length - 1;
        const essai = lignes[rangDerniere] ? lignes[rangDerniere] + ' ' + mot : mot;
        if (largeurTexte(essai) <= largeur) { lignes[rangDerniere] = essai; continue; }
        if (lignes[rangDerniere]) lignes.push('');
        // Un mot plus large que la carte (chemin sans espace) est coupé caractère par caractère.
        for (const c of mot) {
          const rangCourante = lignes.length - 1;
          if (lignes[rangCourante] && largeurTexte(lignes[rangCourante] + c) > largeur) lignes.push(c);
          else lignes[rangCourante] += c;
        }
      }
      mesureur.remove();
      lignes.forEach((l, j) => texteSvg.append('tspan').attr('x', 0).attr('dy', j ? 14 : null).text(l));
      nbLignes[i] = lignes.length;
    });
  }

  const debut = [0];
  rows.forEach((d, i) => debut.push(debut[i] + (dessus ? 44 + (nbLignes[i] - 1) * 14 : hauteurLigne)));
  const yBarre = i => debut[i] + (dessus ? 22 + (nbLignes[i] - 1) * 14 : 6);
  svg.attr('viewBox', `0 0 ${largeur} ${debut[rows.length] + 4}`);
  etiquettes.attr('y', (d, i) => debut[i] + (dessus ? 14 : 18));

  const x = d3.scaleLinear(
    [0, d3.max(rows, d => d[val]) || 1],
    [0, Math.max(10, largeur - gauche - droite - 10)],
  );
  svg.append('g').selectAll('rect').data(rows).join('rect')
    .attr('x', gauche)
    .attr('y', (d, i) => yBarre(i))
    .attr('width', d => Math.max(1, x(d[val])))
    .attr('height', 16)
    .attr('rx', 4)
    .attr('fill', couleur);
  textesValeurs.attr('x', d => gauche + x(d[val]) + 6).attr('y', (d, i) => yBarre(i) + 12);
}
