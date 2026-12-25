// Heures, pourcentages et montants, dans la langue et l'horloge de la config.
import { DEFAULTS } from './config.mjs';
import { textsFor } from './texts.mjs';

export const H = 3_600_000;
export const isNumber = (x) => typeof x === 'number' && Number.isFinite(x);

const z = (n) => String(n).padStart(2, '0');
export const clockTime = (ms, cfg = DEFAULTS) => {
  const d = new Date(ms);
  if (cfg.clock === '12h') {
    const h = d.getHours();
    return `${h % 12 || 12}:${z(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
  }
  return `${z(d.getHours())}:${z(d.getMinutes())}`;
};
// Même jour : l'heure seule ; sinon le jour de la semaine (moins de 7 jours devant).
export const deadline = (ms, now, cfg = DEFAULTS) => {
  const a = new Date(ms);
  const b = new Date(now);
  const sameDay = a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay) return clockTime(ms, cfg);
  // Au-delà de 6 jours (ex. budget mensuel d'une passerelle), le jour de la semaine serait ambigu : la date.
  if (ms - now > 6 * 24 * H) return cfg.language === 'fr' ? `${z(a.getDate())}/${z(a.getMonth() + 1)}` : `${a.getMonth() + 1}/${a.getDate()}`;
  return `${textsFor(cfg.language).days[a.getDay()]} ${clockTime(ms, cfg)}`;
};

export const whole = (x) => Math.round(x);
// Pourcentage affiché : entier, sauf sous 10 où une décimale reste utile (0,5 %).
export const pct = (x, cfg = DEFAULTS) =>
  (x < 10 && Math.round(x * 10) < 100 && !Number.isInteger(x) ? x.toFixed(1).replace('.', textsFor(cfg.language).decimal) : String(whole(x)));
// « 34 % » en français (espace), « 34% » en anglais.
export const percentText = (x, cfg) => (cfg.language === 'fr' ? `${pct(x, cfg)} %` : `${pct(x, cfg)}%`);
export const formatCost = (usd, cfg = DEFAULTS) => textsFor(cfg.language).cost(usd.toFixed(2).replace('.', textsFor(cfg.language).decimal));
