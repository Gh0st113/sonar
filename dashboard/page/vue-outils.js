// Petites pièces des dessins de la page commune : valeurs connues ou non, éléments HTML, case d'un modèle.
import { libelles } from './libelles.js';
import { tr } from './dico.js';
import { elementModele } from './modeles.js';

export const siConnu = (v, formater, repli) => (v === null ? repli : formater(v));
export const cout = (v, ctx) => siConnu(v, ctx.usd, tr('valeur.inconnue'));
export const jetons = (v, ctx) => siConnu(v, ctx.compact, tr('valeur.nonFournie'));
export const sortieEcrite = (v, ctx) => `${ctx.compact(v)} ${libelles.PHRASES[ctx.langue].jetonsSortie(v)}`;
export const valeur = (v, ctx) => (ctx.enJetons() ? jetons(v, ctx) : cout(v, ctx));
// Seconde unité des infobulles, sous celle du bouton dollars / jetons
export const ligneAutre = (v, ctx) => (ctx.enJetons()
  ? [null, tr('tip.cout'), cout(v, ctx)] : [null, tr('tip.jetons'), jetons(v, ctx)]);
export const phrases = ctx => libelles.PHRASES[ctx.langue].vue;

export function noeud(balise, classe = '', ...enfants) {
  const el = document.createElement(balise);
  if (classe) el.className = classe;
  el.append(...enfants);
  return el;
}

export const preparerZone = el => { el.replaceChildren(); el.classList.remove('dash-skeleton'); };

// Case d'élément : décorative, le nom du modèle est toujours écrit à côté
export function caseElement(modele, classe) {
  const { symbole, version, couleur } = elementModele(modele);
  const el = noeud('span', classe, ...(version ? [noeud('sup', '', version)] : []), symbole);
  el.style.setProperty('--cc-vue-c', couleur);
  el.setAttribute('aria-hidden', 'true');
  return el;
}

// Piste et barre d'une proportion ; au moins un trait, pour qu'une part minuscule ne passe pas pour rien
export function barreProportion(part, classe = '') {
  const barre = noeud('i', classe);
  barre.style.width = `${part > 0 ? Math.max(0.4, Math.min(1, part) * 100) : 0}%`;
  return noeud('u', 'cc-vue-piste', barre);
}
