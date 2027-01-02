// Bilingual dictionary and language formats for the page.
// Pure ESM module (no DOM or window) imported by the page and verified by labels tests.
// French is the reference language; each other language gets an entry in LANGUAGES,
// an entry in PHRASES (labels.js), its key in GLOSSARY and its <span lang> in index.html.
import { labels } from './labels.js';

const formatterCache = new Map();

export function cachedFormatter(key, build) {
  let formatter = formatterCache.get(key);
  if (!formatter) {
    formatter = build();
    formatterCache.set(key, formatter);
  }
  return formatter;
}

const numberFormatter = locale => cachedFormatter(`num:${locale}`, () => new Intl.NumberFormat(locale));

export const LANGUAGES = {
  fr: {
    name: 'Français',
    locale: 'fr-FR',
    decimal: ',',
    sep: ' : ',
    currency: n => numberFormatter('fr-FR').format(Number(n)) + ' $',
    timeInfo: s => s.replace(':', ' h '),
    utcTime: (h, m) => (m === '00' ? `${+h} h UTC` : `${+h} h ${m} UTC`),
    rangePhrase: (start, end) => (end ? `du ${start} au ${end}` : `le ${start}`),
    // Intl outputs "1 déc."; in French, only the first of the month is ordinal
    ordinal: date => date.replace(/(?<!\d)1(?=\s\p{L})/u, '1er'),
  },
  en: {
    name: 'English',
    locale: 'en-US',
    decimal: '.',
    sep: ': ',
    currency: n => '$' + numberFormatter('en-US').format(Number(n)),
    timeInfo: s => s,
    utcTime: (h, m) => `${h}:${m} UTC`,
    rangePhrase: (start, end) => (end ? `from ${start} to ${end}` : `on ${start}`),
    ordinal: date => date,
  },
};

/** Fallback language when the browser matches no entry in LANGUAGES. */
export const DEFAULT_LANGUAGE = 'en';

/**
 * UI translation table, one entry per key:
 * - HTML aria-label (`data-t-aria`): `{ en }` only, French lives in the HTML;
 * - JS text read via `tr(key)`: `{ fr, en }`, every `tr()` call must pass a literal key.
 */
export const GLOSSARY = {
  'nav.aria': { en: 'Dashboard sections' },
  'langue.aria': { en: 'Display language' },
  'source.aria': { en: 'Data source' },
  'unite.aria': { en: 'Display unit' },
  'reglages.aria': { en: 'Settings' },
  'github.aria': { en: 'Source code on GitHub (new tab)' },
  'theme.aria': { en: 'Theme' },
  'anonyme.aria': { en: 'Folder names' },
  'outils.aria': { en: 'Tools shown' },
  'ouverture.aria': { en: 'When the page opens' },
  'lecture.aria': { en: 'Read Antigravity' },
  'outils.monter': { fr: 'monter', en: 'move up' },
  'outils.descendre': { fr: 'descendre', en: 'move down' },
  'csv.plafond.aria': { en: 'Export weekly caps as CSV' },
  'csv.fable.aria': { en: 'Export Fable caps as CSV' },
  'csv.sessions.aria': { en: 'Export sessions as CSV' },
  'periode.aria': { en: 'Period' },
  'dates.aria': { en: 'Custom date range' },
  'date.debut.aria': { en: 'Start date' },
  'date.fin.aria': { en: 'End date' },
  'annee.aria': { en: 'Calendar year' },
  'grain.aria': { en: 'Time granularity' },
  'tiles.aria': { en: 'Key figures' },
  'maj.aria': { en: 'Refresh' },
  'csv.vueJours.aria': { en: 'Export replies per day and per model as CSV' },
  'csv.vueHeures.aria': { en: 'Export replies per hour and per model as CSV' },
  'vue.jours.aria': { en: 'Stacked bars per model at the chosen granularity; period days in the CSV' },
  'vue.heures.aria': { en: 'Heat map by 2-hour slot at the chosen granularity; period hours in the CSV' },
  'vue.apercu.aria': { en: 'Full period overview' },
  'vue.semaine.aria': { en: 'Heat map per day of the week, on average' },
  'sessions.recherche.aria': { en: 'Search a session' },
  'sessions.projet.aria': { en: 'Filter by folder' },
  'sessions.modele.aria': { en: 'Filter by model' },

  // JS text (tr): { fr, en }
  'periode.annee': { fr: 'Année', en: 'Year' },
  'mot.a': { fr: 'à', en: 'at' },
  'mot.du': { fr: 'Du', en: 'From' },
  'mot.au': { fr: 'au', en: 'to' },
  'remise': { fr: 'remise à zéro', en: 'reset' },
  'reset.decl': { fr: 'reset hebdo déclaré', en: 'declared weekly reset' },
  'reset.fable.decl': { fr: 'reset Fable déclaré', en: 'declared Fable reset' },
  'reset.complet.decl': { fr: 'reset complet déclaré', en: 'declared full reset' },
  'en.cours': { fr: 'en cours', en: 'in progress' },
  'bar.incomplete': { fr: 'incomplète', en: 'incomplete' },
  'bar.incomplet': { fr: 'incomplet', en: 'incomplete' },
  'mot.jetons': { fr: 'jetons', en: 'tokens' },
  'mot.cout': { fr: 'coût', en: 'cost' },
  'rec.part': { fr: 'de l’écriture en cache', en: 'of cache writes' },
  'rec.perdus': { fr: 'perdus', en: 'lost' },
  'rec.compact': { fr: 'de compactages (inévitables)', en: 'of compactions (unavoidable)' },
  'rec.fois': { fr: 'fois', en: 'times' },
  'rec.fois1': { fr: 'fois', en: 'time' }, // singular: "1 time" in English
  'maj.controles': { fr: 'CONTRÔLES', en: 'CHECKS' },
  'etat.absent': { fr: 'Aucune donnée à afficher', en: 'No data to display' },
  'etat.erreur': { fr: 'Impossible de charger les données', en: 'Unable to load data' },
  'tip.total': { fr: 'Total', en: 'Total' },
  'tip.cout': { fr: 'Coût', en: 'Cost' },
  'tip.reponses': { fr: 'Réponses', en: 'Replies' },
  'tip.jetons': { fr: 'Jetons', en: 'Tokens' },
  'tip.incomplete': { fr: 'Incomplète', en: 'Incomplete' },
  'tip.incomplet': { fr: 'Incomplet', en: 'Incomplete' },
  'tip.semaine': { fr: 'Semaine du', en: 'Week of' },
  'tip.fenetre.fable': { fr: 'Fenêtre dès le', en: 'Window from' },
  'tip.100': { fr: '100 % hebdo', en: '100 % weekly' },
  'tip.100.fable': { fr: '100 % Fable', en: '100 % Fable' },
  'tip.forfait': { fr: 'Forfait', en: 'Plan' },
  'tip.consomme': { fr: 'Consommé', en: 'Used' },
  'tip.consomme.sortie': { fr: 'Consommé (sortie)', en: 'Used (output)' },
  'tip.consomme.usd': { fr: 'Consommé en $', en: 'Used in $' },
  'tip.credits': { fr: 'dont Fable sur crédits', en: 'incl. Fable on credits' },
  'tip.horsPC': { fr: 'Hors PC (repéré)', en: 'Off PC (spotted)' },
  'tip.plafond': { fr: 'Plafond', en: 'Cap' },
  'plafond.auTotal': { fr: 'au total', en: 'in total' },
  'tip.plafond.indicatif': { fr: 'Plafond indicatif (deux forfaits)', en: 'Indicative cap (two plans)' },
  'detail.segment': { fr: 'Segment retenu depuis', en: 'Segment kept from' },
  'detail.fourchette': { fr: 'Fourchette du plafond', en: 'Cap range' },
  'detail.incertaine': { fr: 'incertaine', en: 'uncertain' },
  'detail.plafondUsd': { fr: 'Plafond en $', en: 'Cap in $' },
  'detail.plafondSortie': { fr: 'Plafond en jetons de sortie', en: 'Cap in output tokens' },
  'detail.indicatif': { fr: 'Plafond indicatif, deux forfaits', en: 'Indicative cap, two plans' },
  'tip.promo': { fr: 'Promotion', en: 'Promotion' },
  'tip.sortie': { fr: ' (sortie)', en: ' (output)' },
  'tip.au.moins': { fr: 'au moins', en: 'at least' },
  'tip.pts': { fr: 'pts', en: 'pts' },
  'tip.sur': { fr: 'sur', en: 'of' },
  'tip.ecart': { fr: 'Écart de %', en: '% change' },
  'tip.points': { fr: 'points', en: 'points' },
  'tip.en': { fr: 'en', en: 'in' },
  'tip.releves': { fr: 'Relevés manquants', en: 'Missing readings' },
  'tip.prudence': { fr: 'à prendre avec prudence', en: 'to be taken with caution' },
  'tip.jetons.sortie': { fr: 'Jetons de sortie', en: 'Output tokens' },
  'jour.dimanche': { fr: 'dimanche', en: 'Sunday' },
  'jour.lundi': { fr: 'lundi', en: 'Monday' },
  'jour.mardi': { fr: 'mardi', en: 'Tuesday' },
  'jour.mercredi': { fr: 'mercredi', en: 'Wednesday' },
  'jour.jeudi': { fr: 'jeudi', en: 'Thursday' },
  'jour.vendredi': { fr: 'vendredi', en: 'Friday' },
  'jour.samedi': { fr: 'samedi', en: 'Saturday' },
  'sessions.recherche.placeholder': { fr: 'Filtrer (ID, dossier, modèle…)', en: 'Filter (ID, folder, model…)' },
  'sessions.projet.tous': { fr: 'Tous les dossiers', en: 'All folders' },
  'sessions.modele.tous': { fr: 'Tous les modèles', en: 'All models' },
  'sessions.aucune': { fr: 'Aucune session pour ce filtre.', en: 'No session matches this filter.' },
  'sessions.compte.un': { fr: 'session', en: 'session' },
  'sessions.compte.pluriel': { fr: 'sessions', en: 'sessions' },
  'modele.sansTarif': { fr: 'sans tarif', en: 'no price' },
  'modele.inconnu': { fr: 'modèle inconnu', en: 'unknown model' },
  'cout.partiel': { fr: 'coût partiel', en: 'partial cost' },
  'prix.suppose': { fr: 'prix supposé', en: 'assumed price' },
  'valeur.nonFournie': { fr: 'non fourni', en: 'not provided' },
  'valeur.inconnue': { fr: 'inconnu', en: 'unknown' },
  'dossier.sans': { fr: '(sans dossier)', en: '(no folder)' },
  'dossier.anonyme': { fr: 'Dossier', en: 'Folder' },
  // Shared page for both sources (#130, #152)
  'vue.equivalent': { fr: 'Équivalent API', en: 'API-equivalent' },
  'vue.equivalent.sous': {
    fr: 'ce que coûterait la même conso à l’API, pas une facture',
    en: 'what the same usage would cost at the API, not a bill',
  },
  'vue.aujourdhui': { fr: 'Aujourd\'hui, journée en cours : ', en: 'Today so far: ' },
  'vue.partiel': {
    fr: ' ; total partiel, voir « Qualité des données »', en: '; partial total, see "Data quality"',
  },
  'vue.jetonsConsommes': { fr: 'Jetons consommés', en: 'Tokens used' },
  'vue.jetonsConsommes.sous': {
    fr: 'cache compris, relu à chaque message', en: 'cache included, read again at each message',
  },
  'vue.sousAgentsCompris': { fr: 'sous-agents compris', en: 'subagents included' },
  'vue.sessions': { fr: 'Sessions', en: 'Sessions' },
  'vue.sessionsPrincipal': {
    fr: 'Sessions dont il est le modèle principal', en: 'Sessions where it is the main model',
  },
  'vue.sansSession': { fr: 'en moyenne', en: 'on average' },
  'vue.parReponse': { fr: 'Coût par réponse', en: 'Cost per reply' },
  'vue.jetonsParReponse': { fr: 'Jetons par réponse', en: 'Tokens per reply' },
  'vue.parReponseCourt': { fr: 'Par réponse', en: 'Per reply' },
  'vue.relu': { fr: 'Contexte relu depuis le cache', en: 'Context read back from the cache' },
  'vue.relu.sous': { fr: 'de tout ce qui est envoyé au modèle', en: 'of everything sent to the model' },
  'vue.parJour': { fr: 'Par jour actif', en: 'Per active day' },
  'vue.jetonsParJour': { fr: 'Jetons par jour actif', en: 'Tokens per active day' },
  'vue.duCout': { fr: 'du coût', en: 'of the cost' },
  'vue.desJetons': { fr: 'des jetons', en: 'of the tokens' },
  'vue.sortie': { fr: 'Sortie', en: 'Output' },
  'vue.nuit': { fr: 'Nuit', en: 'Night' },
  'vue.matin': { fr: 'Matin', en: 'Morning' },
  'vue.apresMidi': { fr: 'Après-midi', en: 'Afternoon' },
  'vue.soir': { fr: 'Soir', en: 'Evening' },
  'vue.rien': { fr: 'aucune réponse', en: 'no reply' },
  'vue.pic': { fr: 'PIC', en: 'PEAK' },
  'vue.creneauPic': { fr: 'Créneau record', en: 'Peak slot' },
  'vue.echelle': { fr: 'Échelle thermique', en: 'Heat scale' },
  'vue.par2h': { fr: '/ 2 h', en: '/ 2h' },
  'vue.parSem2h': { fr: '/ sem. (2 h)', en: '/ wk (2h)' },
  'vue.parMois2h': { fr: '/ mois (2 h)', en: '/ mo (2h)' },
  'vue.apercuAction': { fr: 'cliquer ou glisser', en: 'click or drag' },
  'vue.apercuPiste.aria': {
    fr: 'Déplacer la fenêtre visible sur la période',
    en: 'Move the visible window across the period',
  },
  'vue.jourParJour': { fr: 'Jour par jour', en: 'Day by day' },
  'vue.parSemaine': { fr: 'Semaine par semaine, du lundi au dimanche', en: 'Week by week, Monday to Sunday' },
  'vue.parMois': { fr: 'Mois par mois', en: 'Month by month' },
  'vue.heuresAbsentes': {
    fr: 'Données par heure absentes de cet export : cliquez sur Actualiser ou lancez conso-tokens update.',
    en: 'No hourly data in this export: click Refresh or run conso-tokens update.',
  },
  'vue.genre.relu': { fr: 'Contexte relu (cache)', en: 'Context read back (cache)' },
  'vue.genre.entree': { fr: 'Entrée neuve', en: 'Fresh input' },
  'vue.genre.ecriture': { fr: 'Écriture du cache', en: 'Cache write' },
  'vue.genre.reflexion': { fr: 'Réflexion', en: 'Reasoning' },
  'vue.horsTotal': { fr: 'hors total', en: 'not in total' },
  'vue.aucun': { fr: 'aucun', en: 'none' },
  'vue.q.compactages': { fr: 'Compactages, comptés hors total', en: 'Compactions, not in the total' },
  'vue.q.suppose': {
    fr: 'Coût à prix supposé, absent de la page de Google', en: 'Cost at an assumed price, not on Google’s page',
  },
  'vue.q.sansTarif': { fr: 'Réponses sans tarif, coût inconnu', en: 'Replies without a price, cost unknown' },
  'vue.q.incomplets': {
    fr: 'Réponses incomplètes, coût sous-estimé', en: 'Incomplete replies, cost underestimated',
  },
  'vue.q.sansDossier': { fr: 'Sessions sans dossier connu', en: 'Sessions without a known folder' },
  'vue.sousAgents': { fr: 'Sous-agents', en: 'Subagents' },
  'vue.q.sansJournaux': { fr: 'Jours déclarés sans journaux', en: 'Days declared without logs' },
  'vue.q.compactagesCache': { fr: 'Compactages repérés', en: 'Compactions spotted' },
  'vue.q.semainesPlafond': { fr: 'Semaines au plafond connu', en: 'Weeks with a known cap' },
  'vue.q.horsPC': { fr: 'Forfait hebdo pris hors de ce PC', en: 'Weekly plan used off this PC' },
  'vue.q.absents': { fr: 'Écriture du cache, réflexion', en: 'Cache write, reasoning' },
  'csv.fichier.plafond': { fr: 'conso-tokens-plafond.csv', en: 'conso-tokens-weekly-cap.csv' },
  'csv.fichier.fable': { fr: 'conso-tokens-plafond-fable.csv', en: 'conso-tokens-fable-cap.csv' },
  'csv.fichier.sessions': { fr: 'conso-tokens-sessions.csv', en: 'conso-tokens-sessions.csv' },
  'csv.fichier.sessions.antigravity': {
    fr: 'conso-tokens-sessions-antigravity.csv', en: 'conso-tokens-antigravity-sessions.csv',
  },
  'csv.fichier.jours': { fr: 'conso-tokens-jours.csv', en: 'conso-tokens-days.csv' },
  'csv.fichier.heures': { fr: 'conso-tokens-heures.csv', en: 'conso-tokens-hours.csv' },
  'csv.fichier.jours.antigravity': {
    fr: 'conso-tokens-jours-antigravity.csv', en: 'conso-tokens-antigravity-days.csv',
  },
  'csv.fichier.heures.antigravity': {
    fr: 'conso-tokens-heures-antigravity.csv', en: 'conso-tokens-antigravity-hours.csv',
  },
  'csv.col.jour': { fr: 'Jour', en: 'Day' },
  'csv.col.heure': { fr: 'Heure', en: 'Hour' },
  'csv.col.entree': { fr: 'Entrée neuve (jetons)', en: 'Fresh input (tokens)' },
  'csv.col.ecritureCache': { fr: 'Écriture du cache (jetons)', en: 'Cache write (tokens)' },
  'csv.col.lectureCache': { fr: 'Contexte relu (jetons)', en: 'Context read back (tokens)' },
  'csv.col.sortie': { fr: 'Sortie (jetons)', en: 'Output (tokens)' },
  'csv.col.reflexion': { fr: 'Réflexion (jetons)', en: 'Reasoning (tokens)' },
  'csv.col.semaine': { fr: 'Semaine', en: 'Week' },
  'csv.col.consommeSortie': { fr: 'Consommé sortie (jetons)', en: 'Output used (tokens)' },
  'csv.col.fenetre': { fr: 'Fenêtre', en: 'Window' },
  'csv.col.consomme': { fr: 'Consommé ($)', en: 'Used ($)' },
  'csv.col.horsPC': { fr: 'Hors PC (pts)', en: 'Off PC (pts)' },
  'csv.col.pctFin': { fr: '% fin', en: 'End %' },
  'csv.col.plafond': { fr: 'Plafond ($)', en: 'Cap ($)' },
  'csv.col.plafondSortie': { fr: 'Plafond sortie (jetons)', en: 'Output cap (tokens)' },
  'csv.col.session': { fr: 'Session', en: 'Session' },
  'csv.col.debut': { fr: 'Début (UTC)', en: 'Start (UTC)' },
  'csv.col.modele': { fr: 'Modèle', en: 'Model' },
  'csv.col.tarif': { fr: 'Tarif', en: 'Pricing' },
  'csv.col.sousAgents': { fr: 'Sous-agents (jetons)', en: 'Subagents (tokens)' },
  'csv.col.ctxMax': { fr: 'Contexte max', en: 'Max context' },
  'csv.col.cout': { fr: 'Coût ($)', en: 'Cost ($)' },
};

/**
 * Translates a hardcoded glossary key into the active or requested language.
 * Only receives literal keys: labels tests verify every call and every key.
 * @param {string} key glossary key in `GLOSSARY`
 * @param {string} [lang] target language code (defaults to `labels.lang`)
 * @returns {string} localized string
 */
export const tr = (key, lang = labels.lang) => GLOSSARY[key][lang] ?? GLOSSARY[key].fr;

/**
 * Returns true as soon as the displayed dates ("YYYY-...") span at least 2 distinct calendar years.
 * @param {Array<string | null | undefined>} dates date strings to inspect
 * @returns {boolean} true when at least two calendar years appear
 */
export function multiYear(dates) {
  const years = new Set();
  for (const d of dates) {
    const year = String(d ?? '').slice(0, 4);
    if (/^\d{4}$/.test(year)) years.add(year);
  }
  return years.size >= 2;
}

const yearOpt = withYear => (withYear ? { year: 'numeric' } : {});

const dateFormatter = (name, code, withYear, build, timeZone = 'UTC') => cachedFormatter(
  `${name}:${LANGUAGES[code].locale}:${withYear ? 1 : 0}:${timeZone}`,
  () => {
    const intl = new Intl.DateTimeFormat(LANGUAGES[code].locale, build());
    return { format: d => LANGUAGES[code].ordinal(intl.format(d)) };
  },
);

/**
 * Formats a short X-axis day ("15 nov." / "Nov 15", or "15 nov. 2026" / "Nov 15, 2026" across multiple years).
 * @param {string} s ISO calendar day (`YYYY-MM-DD`)
 * @param {string} code language code
 * @param {boolean} [withYear=false] include the calendar year
 * @returns {string} formatted short day
 */
export const shortDay = (s, code, withYear = false) => dateFormatter(
  'shortDay', code, withYear,
  () => ({ day: 'numeric', month: 'short', ...yearOpt(withYear), timeZone: 'UTC' }),
).format(new Date(s + 'T12:00:00Z'));

/**
 * Formats a full day ("dimanche 15 novembre" / "Sunday, November 15", with year if requested).
 * @param {string} s ISO calendar day (`YYYY-MM-DD`)
 * @param {string} code language code
 * @param {boolean} [withYear=false] include the calendar year
 * @returns {string} formatted full day
 */
export const longDay = (s, code, withYear = false) => dateFormatter(
  'longDay', code, withYear,
  () => ({ weekday: 'long', day: 'numeric', month: 'long', ...yearOpt(withYear), timeZone: 'UTC' }),
).format(new Date(s + 'T12:00:00Z'));

/**
 * Formats a weekday with short date (cycle start, noon UTC): "dim. 15 nov." / "Sun, Nov 15".
 * @param {string} s ISO calendar day (`YYYY-MM-DD`)
 * @param {string} code language code
 * @param {boolean} [withYear=false] include the calendar year
 * @returns {string} formatted weekday and short date
 */
export const weekday = (s, code, withYear = false) => dateFormatter(
  'weekday', code, withYear,
  () => ({ weekday: 'short', day: 'numeric', month: 'short', ...yearOpt(withYear), timeZone: 'UTC' }),
).format(new Date(s + 'T12:00:00Z'));

/**
 * Formats a short X-axis month ("nov." / "Nov", or "nov. 2026" / "Nov 2026" across multiple years).
 * @param {string} m ISO calendar month (`YYYY-MM`)
 * @param {string} code language code
 * @param {boolean} [withYear=false] include the calendar year
 * @returns {string} formatted short month
 */
export const shortMonth = (m, code, withYear = false) => dateFormatter(
  'shortMonth', code, withYear,
  () => ({ month: 'short', ...yearOpt(withYear), timeZone: 'UTC' }),
).format(new Date(m + '-15T12:00:00Z'));

/**
 * Formats a full tooltip month ("Novembre 2026" / "November 2026").
 * @param {string} m ISO calendar month (`YYYY-MM`)
 * @param {string} code language code
 * @returns {string} capitalized month and year
 */
export function longMonth(m, code) {
  const raw = dateFormatter(
    'longMonth', code, true,
    () => ({ month: 'long', year: 'numeric', timeZone: 'UTC' }),
  ).format(new Date(m + '-15T12:00:00Z'));
  return raw.replace(/^./, c => c.toUpperCase());
}

/**
 * Formats a short continuous time-axis date in UTC.
 * @param {Date} d instant to format
 * @param {string} code language code
 * @param {boolean} [withYear=false] include the calendar year
 * @returns {string} formatted short UTC date
 */
export const shortDateUTC = (d, code, withYear = false) => dateFormatter(
  'shortDay', code, withYear,
  () => ({ day: 'numeric', month: 'short', ...yearOpt(withYear), timeZone: 'UTC' }),
).format(d);

/**
 * Formats a tooltip timestamp in the configured time zone.
 * @param {Date} d instant to format
 * @param {string} code language code
 * @param {boolean} [withYear=false] include the calendar year
 * @param {string} [timeZone='Europe/Paris'] IANA time zone
 * @returns {string} formatted local date and time
 */
export const parisDateTime = (d, code, withYear = false, timeZone = 'Europe/Paris') => dateFormatter(
  'dateTime', code, withYear,
  () => ({
    timeZone,
    day: 'numeric',
    month: 'short',
    ...yearOpt(withYear),
    hour: '2-digit',
    minute: '2-digit',
  }),
  timeZone,
).format(d);

/**
 * Formats a full day and month without abbreviation ("15 novembre" / "November 15") to avoid "nov.." before a period.
 * @param {string} s ISO calendar day (`YYYY-MM-DD`)
 * @param {string} code language code
 * @param {boolean} [withYear=false] include the calendar year
 * @returns {string} formatted day and full month
 */
const longDayMonth = (s, code, withYear = false) => dateFormatter(
  'longDayMonth', code, withYear,
  () => ({ day: 'numeric', month: 'long', ...yearOpt(withYear), timeZone: 'UTC' }),
).format(new Date(s + 'T12:00:00Z'));

/**
 * Formats a short date range for the button and `#synthese` tiles ("10 nov. → 18 nov." / "Nov 10 → Nov 18").
 * @param {string} start start ISO day (`YYYY-MM-DD`)
 * @param {string} end end ISO day (`YYYY-MM-DD`)
 * @param {string} code language code
 * @param {string} [anchorYear] reference year/date used to decide whether to show years
 * @returns {string} formatted short range
 */
export function formatShortRange(start, end, code, anchorYear) {
  const withYear = multiYear([start, end, anchorYear].filter(Boolean));
  const s = shortDay(start, code, withYear);
  return start === end ? s : `${s} → ${shortDay(end, code, withYear)}`;
}

/**
 * Formats a spelled-out range without trailing abbreviation dot for card subtitles ("du 10 novembre au 18 novembre").
 * @param {string} start start ISO day (`YYYY-MM-DD`)
 * @param {string} end end ISO day (`YYYY-MM-DD`)
 * @param {string} code language code
 * @param {string} [anchorYear] reference year/date used to decide whether to show years
 * @returns {string} localized range phrase
 */
export function formatPhraseRange(start, end, code, anchorYear) {
  const withYear = multiYear([start, end, anchorYear].filter(Boolean));
  const s = longDayMonth(start, code, withYear);
  const e = start === end ? '' : longDayMonth(end, code, withYear);
  return LANGUAGES[code].rangePhrase(s, e);
}
