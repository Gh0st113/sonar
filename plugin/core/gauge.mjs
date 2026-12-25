// Jauges : la palette, la couleur d'une jauge et la longueur de ses barres.

// Une seule couleur par jauge, pour la barre et la valeur. Seule copie dans le code : la page du panneau Antigravity et
// les couleurs du terminal en sont tirées.
export const PALETTE = { time: '#5b8def', spare: '#3fa66b', ahead: '#e0913a', alert: '#e5484d', cache: '#d9480f' };
// Part restante de la durée de vie sous laquelle le cache chaud passe au bleu (« bientôt froid »).
const COOLING_SHARE = 0.2;

// La couleur d'une jauge ; undefined hors jauge colorée (pied, branche, cache froid ou incertain, fenêtre remise).
export function gaugeColor(el) {
  if (el.part === undefined) return undefined;
  const levelColor = el.level === 'alert' ? PALETTE.alert : el.level === 'warn' ? PALETTE.ahead : undefined;
  if (el.kept) return levelColor ?? PALETTE.time;
  // Le rythme sur les valeurs brutes ; seuls les dessins sont arrondis.
  if (el.elapsed !== undefined) return levelColor ?? (el.part > el.elapsed ? PALETTE.ahead : PALETTE.spare);
  if (el.key === 'cache' && el.level === 'ok') return el.part <= COOLING_SHARE ? PALETTE.time : PALETTE.cache;
  return undefined;
}

// Jauge : une barre, et UNE couleur (`gaugeColor`) pour la valeur en texte et le bout coloré de la barre.
// Quota (`elapsed` = part de la fenêtre écoulée) : bleue de 0 jusqu'où usage et temps concordent, puis colorée jusqu'au plus
// avancé des deux ; au-delà, la piste. Couleur : le niveau d'abord (quotas.mjs, pace : seuils absolus et avance, grâce
// comprise), rouge en alerte, orange en attention, même quand le bout de la barre est de la marge ; sinon le rythme, vert
// quand le temps est devant, orange quand l'usage est devant. Relevé gardé (session froide, sans temps) : l'usage seul,
// bleu sous les seuils, toute la jauge à demi-teinte. Cache chaud : le temps qui lui reste, orange sanguin, bleu sur la fin
// (`COOLING_SHARE`) ; froid, la piste seule ; incertain, pas de jauge.
// Rend [largeur en %, couleur] de chaque barre, de dessous à dessus, sans la piste : chaque appli les dessine dans son Svg.
export function bars(el) {
  // Une part (0 à 1) en pourcentage de la largeur, bornée et arrondie au dixième.
  const widthPct = (x) => Math.round(1000 * Math.min(1, Math.max(0, x))) / 10;
  const c = gaugeColor(el);
  if (!c) return [];
  const usage = widthPct(el.part);
  if (el.elapsed === undefined || el.kept) return [[usage, c]].filter(([w]) => w > 0);
  const time = widthPct(el.elapsed);
  // La couleur jusqu'au bout, le bleu par-dessus jusqu'à la part commune : la jonction reste nette malgré les coins ronds.
  return [[Math.max(usage, time), c], [Math.min(usage, time), PALETTE.time]].filter(([w]) => w > 0);
}
