// Quotas hebdo d'Antigravity (#130) : dernier % officiel de chaque quota et début de son compteur, d'après les relevés
// du plugin sonar. Aucune estimation : le prix d'un point dépend trop du modèle Gemini, et un quota partagé monte
// aussi sans réponse sur ce PC. Pur : aucun accès disque, « maintenant » est donné.
import { HEURE_MS, SEMAINE_MS, iso } from './temps.mjs';

// Baisse qui vaut une remise à zéro anticipée (Google peut remettre le compteur à zéro sans changer la date prévue).
// Les variations parasites d'agy usage restent sous 1 point. Une remise à zéro sous 5 % passe inaperçue : la barre
// reste juste, seul le rythme est alors trop optimiste.
const CHUTE = 5;
// Le rythme peut repartir du relevé qui voit la chute : compteur retrouvé à 0 (rien d'utilisé avant), ou presque et peu
// après le relevé précédent
const PRESQUE_ZERO = 5;

// Même fenêtre : la date de remise à zéro varie un peu d'un relevé à l'autre. Relevé sans date : tant que la fenêtre
// dure. Fenêtre sans date : la première date connue en ouvre une, dont le début est alors connu.
function memeFenetre(fenetre, { t, remise }) {
  if (fenetre.remise === null) return remise === null;
  return remise === null ? t < fenetre.remise : Math.abs(remise - fenetre.remise) < HEURE_MS;
}

const ouverture = remise => (remise === null ? null : remise - SEMAINE_MS);

// Fenêtre en cours au dernier relevé. debut : null si l'heure d'une remise à zéro anticipée n'est pas connue.
function suivre(releves) {
  let fenetre = null;
  releves.forEach((r, i) => {
    if (!fenetre || !memeFenetre(fenetre, r)) {
      fenetre = { pct: r.pct, remise: r.remise, vuLe: r.t, debut: ouverture(r.remise), anticipee: false };
      return;
    }
    const remise = r.remise ?? fenetre.remise;
    if (fenetre.pct - r.pct < CHUTE) {
      const debut = fenetre.anticipee ? fenetre.debut : ouverture(remise);
      fenetre = { ...fenetre, pct: r.pct, remise, vuLe: r.t, debut };
      return;
    }
    // Le relevé suivant est remonté : une mesure ratée, pas une remise à zéro
    const suivant = releves[i + 1];
    if (suivant && memeFenetre(fenetre, suivant) && fenetre.pct - suivant.pct < CHUTE) return;
    const datee = r.pct === 0 || (r.pct <= PRESQUE_ZERO && r.t - fenetre.vuLe <= HEURE_MS);
    fenetre = { pct: r.pct, remise, vuLe: r.t, debut: datee ? r.t : null, anticipee: true };
  });
  return fenetre;
}

// releves : sortie de lireQuotas(). Une ligne par quota déjà relevé ; une fenêtre finie depuis garde sa date passée, et
// c'est la page qui le voit, à l'heure où on la regarde.
export function quotasHebdo(releves, maintenant) {
  // Relevé daté du futur (horloge déréglée) : il cacherait tous les suivants
  const connus = releves.filter(r => r.t <= maintenant).sort((a, b) => a.t - b.t);
  const enISO = t => (t === null ? null : iso(t));
  return [...Map.groupBy(connus, r => r.quota)].map(([quota, siens]) => {
    const { pct, remise, vuLe, debut } = suivre(siens);
    return { quota, pct, remise: enISO(remise), debut: enISO(debut), vuLe: iso(vuLe) };
  }).sort((a, b) => (a.quota < b.quota ? -1 : 1));
}
