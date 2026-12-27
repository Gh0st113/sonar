// Interrupteur « Lire Antigravity » du menu Réglages : allume ou éteint la lecture de ses journaux, pour ce PC. À ne
// pas confondre avec « Outils affichés », qui ne cache qu'une vue. L'historique déjà lu n'est jamais effacé.
import { etat } from './contexte.js';
import { aMontrer } from './antigravity.js';

// { active, verrouille }, dit par le serveur local ; null (démo, hébergement statique) : pas d'interrupteur.
// `active: null` : config.local.json est illisible, on ne sait pas ce qu'il décide.
let lecture = null;
let confirmer = false;
let enCours = false;

function lireBalise() {
  const texte = document.head?.querySelector('meta[name="conso-antigravity"]')?.getAttribute('content');
  if (!texte) return null;
  return { active: { on: true, off: false }[texte.split(' ')[0]] ?? null, verrouille: texte.endsWith('locked') };
}

// Éteindre le seul outil qui a des données viderait la page, et la mise à jour échouerait faute de journaux. Si aucun
// n'en a, « Non » reste possible : sinon, allumer pour voir serait sans retour. De même si une table est en erreur.
const seulOutil = () => (
  lecture.active && etat.brutes?.jours_antigravity?.data?.length > 0 && !aMontrer('claude', etat.brutes)
);

function texteAMontrer() {
  if (lecture.active === null) return 'illisible';
  if (lecture.verrouille) return 'verrou';
  if (confirmer) return 'confirmer';
  return seulOutil() ? 'seul' : 'aide';
}

export function synchroniserLecture() {
  const bloc = document.querySelector('[data-lecture]');
  if (!bloc) return;
  bloc.hidden = !lecture;
  if (!lecture) return;
  // Éteint ou verrouillé ailleurs, ou données arrivées après la question : l'oublier, sinon elle reviendrait plus tard
  if (!lecture.active || lecture.verrouille || seulOutil()) confirmer = false;
  const texte = texteAMontrer();
  bloc.querySelectorAll('[data-lecture-texte]').forEach(el => { el.hidden = el.dataset.lectureTexte !== texte; });
  bloc.querySelectorAll('[data-lire]').forEach(b => {
    const oui = b.dataset.lire === '1';
    b.setAttribute('aria-pressed', String(oui === lecture.active));
    // aria-disabled et non disabled : le bouton garde le focus du clavier, et la raison écrite dessous reste liée
    const bloque = enCours || lecture.verrouille || texte === 'confirmer' || (texte === 'seul' && !oui);
    b.setAttribute('aria-disabled', String(bloque));
  });
  bloc.querySelector('[data-lecture-arreter]').setAttribute('aria-disabled', String(enCours));
}

// Pendant toute mise à jour, même lancée par Actualiser : elle ferait ignorer le clic sans rien dire. À la fin,
// `reelle` est l'état rendu par le serveur, undefined s'il n'a pas répondu.
export function bloquerLecture(oui, reelle) {
  enCours = oui;
  if (reelle !== undefined) lecture = reelle;
  synchroniserLecture();
}

// `lancer` : celui du bouton Actualiser (maj.js)
export function brancherLecture(lancer) {
  lecture = lireBalise();
  confirmer = enCours = false;
  const bloc = document.querySelector('[data-lecture]');
  if (!bloc) return;
  const bouton = valeur => [...bloc.querySelectorAll('[data-lire]')].find(b => b.dataset.lire === valeur);
  const demander = ouvert => {
    confirmer = ouvert;
    synchroniserLecture();
    (ouvert ? bloc.querySelector('[data-lecture-annuler]') : bouton('0')).focus();
  };
  const regler = enabled => lancer({ antigravity: { enabled } });
  for (const valeur of ['0', '1']) {
    bouton(valeur).addEventListener('click', ev => {
      const vaut = nom => ev.currentTarget.getAttribute(nom) === 'true';
      if (vaut('aria-pressed') || vaut('aria-disabled')) return;
      if (valeur === '1') regler(true);
      else demander(true);
    });
  }
  bloc.querySelector('[data-lecture-annuler]').addEventListener('click', () => demander(false));
  bloc.querySelector('[data-lecture-arreter]').addEventListener('click', () => {
    if (enCours) return;
    demander(false);
    regler(false);
  });
  synchroniserLecture();
}
