// Promotions temporaires déclarées (clé promotions, #134) : pendant [debut, fin[, le compteur du forfait se remplit
// `multiplicateur` fois moins vite, sans que les prix changent ni que le compteur reparte de zéro. Pur.
// Principe : le coût pondéré (coût de chaque réponse ÷ multiplicateur à son heure) avance comme le compteur. Divisé
// par le %, il donne le plafond de base (hors promotion), exact même quand la fenêtre est à cheval sur une borne.
// Une promotion = { debut, fin (ms), multiplicateur, fable, note } (lirePromotions de reglages.mjs).

const r2 = n => Math.round(n * 100) / 100;

// Multiplicateur à l'instant t ; `fable` : pour une réponse ou un compteur Fable, que la promotion peut exclure
export function multiplicateurA(promotions, t, fable = false) {
  const promo = promotions.find(p => t >= p.debut && t < p.fin);
  return promo && (promo.fable || !fable) ? promo.multiplicateur : 1;
}

// Place d'une fenêtre [debut, fin[ par rapport aux promotions. promo : null (aucune), « pure » (un seul multiplicateur
// du début à la fin) ou « mixte » (à cheval) ; multiplicateur : celui d'une fenêtre pure, sinon null ; dernier : celui
// de la fin de la fenêtre.
export function promoFenetre(promotions, debut, fin, fable = false) {
  const bornes = promotions.flatMap(p => [p.debut, p.fin]).filter(t => t > debut && t < fin);
  const valeurs = new Set([debut, ...bornes].map(t => multiplicateurA(promotions, t, fable)));
  const dernier = multiplicateurA(promotions, Math.max(debut, fin - 1), fable);
  if (valeurs.size > 1) return { promo: 'mixte', multiplicateur: null, dernier };
  return dernier === 1
    ? { promo: null, multiplicateur: null, dernier }
    : { promo: 'pure', multiplicateur: dernier, dernier };
}

// Plafond de base → dollars réellement consommables dans la fenêtre : déjà dépensé + reste au tarif de fin de fenêtre.
// Fin de fenêtre et non instant présent : sinon le plafond affiché chuterait tout seul à la fin de la promotion.
export const plafondReel = (base, { cout, pondere }, { dernier }) => r2(cout + (base - pondere) * dernier);
