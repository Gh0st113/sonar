// Durées et dates. Le cycle hebdo du forfait est en UTC (semaine.mjs) ; les jours calendaires suivent le fuseau
// configuré (clé timeZone, défaut Europe/Paris).
export const MINUTE_MS = 60e3;
export const HEURE_MS = 36e5;
export const JOUR_MS = 864e5;
export const SEMAINE_MS = 7 * JOUR_MS;

const FUSEAU_DEFAUT = 'Europe/Paris';
const formateurs = new Map();
function formateursDe(fuseau) {
  let f = formateurs.get(fuseau);
  if (!f) {
    f = {
      jour: new Intl.DateTimeFormat('sv-SE', { timeZone: fuseau }),
      heureMinute: new Intl.DateTimeFormat('en-GB', {
        timeZone: fuseau, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }),
      complet: new Intl.DateTimeFormat('en-GB', {
        timeZone: fuseau, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }),
    };
    formateurs.set(fuseau, f);
  }
  return f;
}

function partiesLocales(ms, complet) {
  const p = {};
  for (const x of complet.formatToParts(new Date(ms))) {
    if (x.type !== 'literal') p[x.type] = +x.value;
  }
  return p;
}

function localCommeUtc(ms, complet) {
  const p = partiesLocales(ms, complet);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
}

export const iso = ms => new Date(ms).toISOString();
// Jour UTC (AAAA-MM-JJ) d'un instant
export const jourUTC = ms => iso(ms).slice(0, 10);
// Midi UTC d'un jour AAAA-MM-JJ : avancer de 24 h en 24 h depuis midi ne change jamais de date
export const midi = jour => Date.parse(jour + 'T12:00:00Z');
// Jour calendaire (AAAA-MM-JJ) d'un instant (millisecondes, texte ISO ou Date) dans le fuseau donné
export const jourParis = (t, fuseau = FUSEAU_DEFAUT) => formateursDe(fuseau).jour.format(new Date(t));
// Heure d'horloge (0 à 23) du même instant : au retour à l'heure d'hiver, deux instants à une heure d'écart ont la même
export const heureParis = (t, fuseau = FUSEAU_DEFAUT) =>
  partiesLocales(new Date(t), formateursDe(fuseau).heureMinute).hour;

// Prochain instant (ms) strictement après base où il est h:min dans le fuseau, cherché minute par minute sur un jour
// local (jusqu'à 25 h écoulées pour un retour à l'heure d'hiver, sans dépasser 24 h d'horloge locale au-delà de 24 h
// écoulées afin qu'une heure sautée au printemps reste null) ; null sinon.
export function parisVersUtc(base, h, min, fuseau = FUSEAU_DEFAUT) {
  if (!Number.isFinite(base) || !Number.isInteger(h) || !Number.isInteger(min)
    || h < 0 || h > 23 || min < 0 || min > 59) return null;
  const { heureMinute, complet } = formateursDe(fuseau);
  const debutMin = Math.floor(base / MINUTE_MS) * MINUTE_MS;
  let localBase = null;
  for (let k = 1; k <= 25 * 60; k++) {
    const ms = debutMin + k * MINUTE_MS;
    if (ms <= base) continue;
    const p = Object.fromEntries(heureMinute.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
    if (+p.hour !== h || +p.minute !== min) continue;
    if (ms - base <= 24 * HEURE_MS) return ms;
    localBase ??= localCommeUtc(debutMin, complet) + (base - debutMin);
    if (localCommeUtc(ms, complet) - localBase <= 24 * HEURE_MS) return ms;
  }
  return null;
}

// Instant UTC (> base, dans les 14 jours) où la date et l'heure locales dans le fuseau valent
// (mois 1..12, jour 1..31, h:min). Estime d'abord le décalage UTC en 2 passes (couvre UTC-12 à UTC+14, demi et quarts
// d'heure inclus), puis balaye ±180 min dans l'ordre chronologique pour les changements d'heure (heure sautée → null,
// heure doublée → 1re occurrence > base) et le changement d'année ; null si la date est invalide.
export function dateHeureParisVersUtc(base, mois, jour, h, min, fuseau = FUSEAU_DEFAUT) {
  if (!Number.isFinite(base) || !Number.isInteger(mois) || !Number.isInteger(jour)
    || !Number.isInteger(h) || !Number.isInteger(min)
    || mois < 1 || mois > 12 || jour < 1 || jour > 31
    || h < 0 || h > 23 || min < 0 || min > 59) return null;
  const { complet } = formateursDe(fuseau);
  const decalageMs = t => localCommeUtc(t, complet) - t;
  const anneeBase = +jourParis(base, fuseau).slice(0, 4);
  const mm = String(mois).padStart(2, '0');
  const jj = String(jour).padStart(2, '0');
  for (const annee of [anneeBase, anneeBase + 1]) {
    const cibleJour = `${annee}-${mm}-${jj}`;
    const midiUtc = Date.parse(`${cibleJour}T12:00:00Z`);
    if (!Number.isFinite(midiUtc) || iso(midiUtc).slice(0, 10) !== cibleJour) continue;
    const refUtc = Date.UTC(annee, mois - 1, jour, h, min);
    const est1 = refUtc - decalageMs(refUtc);
    const est2 = refUtc - decalageMs(est1);
    for (let deltaMin = -180; deltaMin <= 180; deltaMin++) {
      const ms = est2 + deltaMin * MINUTE_MS;
      if (ms <= base || ms - base > 14 * JOUR_MS) continue;
      const p = partiesLocales(ms, complet);
      if (p.year === annee && p.month === mois && p.day === jour && p.hour === h && p.minute === min) return ms;
    }
  }
  return null;
}
