// Reconstructions du cache de Claude Code, par fil et par cause.
import { libelles } from './libelles.js';
import { calculerSommeReconstructions, libelleFois } from './graphiques-calcul.js';
import { dessinerBarresHorizontales } from './graphiques-socle.js';

const COULEURS_FILS = {
  principal: 'var(--cc-accent)', sousAgent: 'color-mix(in oklab, var(--cc-accent) 50%, var(--color-panel))',
};

export function dessinerReconstructions(el, ctx) {
  const somme = calculerSommeReconstructions(ctx);
  if (!somme) { el.replaceChildren(); return; }
  el.classList.remove('dash-skeleton');
  const aDonnees = libelles.FILS.some(f => somme.get(f).get('total').nombre > 0);
  if (!aDonnees) { el.replaceChildren(); return; }
  const rows = libelles.FILS.flatMap(fil => libelles.CAUSES.map(c => {
    const entree = somme.get(fil).get(c);
    const nombre = entree.nombre;
    const motFois = libelleFois(nombre);
    return {
      fil,
      cause: `${libelles.fil(fil)} · ${libelles.cause(c)} (${ctx.int(nombre)} ${motFois})`,
      v: entree[ctx.champ()], nombre,
    };
  })).filter(r => r.nombre > 0); // une cause sans aucun cas n'apprend rien
  dessinerBarresHorizontales(el, rows, 'cause', 'v', ctx.fmt, d => COULEURS_FILS[d.fil]);
}
