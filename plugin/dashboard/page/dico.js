// Dictionnaire bilingue et formats de langue de la page.
// Module ESM pur (sans DOM ni window) importé par la page et vérifié par libelles.test.mjs.
// Le français est la langue de référence ; chaque autre langue reçoit une entrée dans LANGUES,
// une entrée dans PHRASES (libelles.js), sa clé dans DICO et son <span lang> dans index.html.
import { libelles } from './libelles.js';

const cacheFormateurs = new Map();

function formateurCache(cle, fabrique) {
  let f = cacheFormateurs.get(cle);
  if (!f) {
    f = fabrique();
    cacheFormateurs.set(cle, f);
  }
  return f;
}

const formateurNombre = locale => formateurCache(`num:${locale}`, () => new Intl.NumberFormat(locale));

export const LANGUES = {
  fr: {
    nom: 'Français',
    locale: 'fr-FR',
    decimal: ',',
    sep: ' : ',
    monnaie: n => formateurNombre('fr-FR').format(Number(n)) + ' $',
    heureInfo: s => s.replace(':', ' h '),
    heureUTC: (h, m) => (m === '00' ? `${+h} h UTC` : `${+h} h ${m} UTC`),
    plagePhrase: (debut, fin) => (fin ? `du ${debut} au ${fin}` : `le ${debut}`),
    // Intl écrit « 1 déc. » ; en français, seul le premier du mois est un ordinal
    ordinal: date => date.replace(/(?<!\d)1(?=\s\p{L})/u, '1er'),
  },
  en: {
    nom: 'English',
    locale: 'en-US',
    decimal: '.',
    sep: ': ',
    monnaie: n => '$' + formateurNombre('en-US').format(Number(n)),
    heureInfo: s => s,
    heureUTC: (h, m) => `${h}:${m} UTC`,
    plagePhrase: (debut, fin) => (fin ? `from ${debut} to ${fin}` : `on ${debut}`),
    ordinal: date => date,
  },
};

// Langue prise quand le navigateur n’est dans aucune entrée de LANGUES.
export const LANGUE_PAR_DEFAUT = 'en';

// Une entrée par clé :
// - aria-label du HTML (data-t-aria) : { en } seulement, le français est celui du HTML ;
// - texte du JS, lu par tr('…') : { fr, en }, chaque appel tr() devant être littéral.
export const DICO = {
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
  'vue.jours.aria': { en: 'Stacked bars per model; same figures, per day, in the CSV' },
  'vue.heures.aria': { en: 'Heat map per date and two-hour slot; same figures in the CSV' },
  'vue.apercu.aria': { en: 'Full period overview; click or drag to move the visible window' },
  'vue.semaine.aria': { en: 'Heat map per day of the week, on average' },
  'sessions.recherche.aria': { en: 'Search a session' },
  'sessions.projet.aria': { en: 'Filter by folder' },
  'sessions.modele.aria': { en: 'Filter by model' },

  // Textes du JS (tr) : { fr, en }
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
  'rec.fois1': { fr: 'fois', en: 'time' }, // singulier : « 1 time » en anglais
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
  // Page commune aux deux sources (#130, #152)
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
    fr: 'Réponses à compteur manquant, coût sous-estimé', en: 'Replies with a missing counter, cost underestimated',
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

// tr() ne reçoit que des clés écrites en dur : libelles.test.mjs vérifie chaque appel et chaque clé.
export const tr = (cle, langue = libelles.langue) => DICO[cle][langue] ?? DICO[cle].fr;

// Vrai dès que les dates affichées (« AAAA-… ») couvrent au moins 2 années calendaires distinctes.
export function multiAnnees(dates) {
  const annees = new Set();
  for (const d of dates) {
    const an = String(d ?? '').slice(0, 4);
    if (/^\d{4}$/.test(an)) annees.add(an);
  }
  return annees.size >= 2;
}

const optAnnee = avecAnnee => (avecAnnee ? { year: 'numeric' } : {});

const formateurDate = (nom, code, avecAnnee, fabrique, fuseau = 'UTC') => formateurCache(
  `${nom}:${LANGUES[code].locale}:${avecAnnee ? 1 : 0}:${fuseau}`,
  () => {
    const intl = new Intl.DateTimeFormat(LANGUES[code].locale, fabrique());
    return { format: d => LANGUES[code].ordinal(intl.format(d)) };
  },
);

// Jour court d'axe X (« 15 nov. » / « Nov 15 », ou « 15 nov. 2026 » / « Nov 15, 2026 » sur plusieurs années).
export const jourCourt = (s, code, avecAnnee = false) => formateurDate(
  'jourCourt', code, avecAnnee,
  () => ({ day: 'numeric', month: 'short', ...optAnnee(avecAnnee), timeZone: 'UTC' }),
).format(new Date(s + 'T12:00:00Z'));

// Jour complet (« dimanche 15 novembre » / « Sunday, November 15 », avec l'année si demandée).
export const jourLong = (s, code, avecAnnee = false) => formateurDate(
  'jourLong', code, avecAnnee,
  () => ({ weekday: 'long', day: 'numeric', month: 'long', ...optAnnee(avecAnnee), timeZone: 'UTC' }),
).format(new Date(s + 'T12:00:00Z'));

// Jour de la semaine (début de cycle, midi UTC) dans la langue : « dim. 15 nov. » / « Sun, Nov 15 ».
export const jourSemaine = (s, code, avecAnnee = false) => formateurDate(
  'jourSemaine', code, avecAnnee,
  () => ({ weekday: 'short', day: 'numeric', month: 'short', ...optAnnee(avecAnnee), timeZone: 'UTC' }),
).format(new Date(s + 'T12:00:00Z'));

// Mois court d'axe X (« nov. » / « Nov », ou « nov. 2026 » / « Nov 2026 » sur plusieurs années).
export const moisCourt = (m, code, avecAnnee = false) => formateurDate(
  'moisCourt', code, avecAnnee,
  () => ({ month: 'short', ...optAnnee(avecAnnee), timeZone: 'UTC' }),
).format(new Date(m + '-15T12:00:00Z'));

// Mois complet d'infobulle (« Novembre 2026 » / « November 2026 »).
export function moisLong(m, code) {
  const brut = formateurDate(
    'moisLong', code, true,
    () => ({ month: 'long', year: 'numeric', timeZone: 'UTC' }),
  ).format(new Date(m + '-15T12:00:00Z'));
  return brut.replace(/^./, c => c.toUpperCase());
}

// Date courte d'axe temporel continu (UTC) et horodatage d'infobulle dans le fuseau configuré.
export const dateCourteUTC = (d, code, avecAnnee = false) => formateurDate(
  'jourCourt', code, avecAnnee,
  () => ({ day: 'numeric', month: 'short', ...optAnnee(avecAnnee), timeZone: 'UTC' }),
).format(d);

export const dateHeureParis = (d, code, avecAnnee = false, fuseau = 'Europe/Paris') => formateurDate(
  'dateHeure', code, avecAnnee,
  () => ({
    timeZone: fuseau,
    day: 'numeric',
    month: 'short',
    ...optAnnee(avecAnnee),
    hour: '2-digit',
    minute: '2-digit',
  }),
  fuseau,
).format(d);

// Jour et mois complets sans abréviation (« 15 novembre » / « November 15 ») pour éviter « nov.. » devant un point.
const jourMoisLong = (s, code, avecAnnee = false) => formateurDate(
  'jourMoisLong', code, avecAnnee,
  () => ({ day: 'numeric', month: 'long', ...optAnnee(avecAnnee), timeZone: 'UTC' }),
).format(new Date(s + 'T12:00:00Z'));

// Plage courte pour le bouton et les tuiles #synthese (« 10 nov. → 18 nov. » / « Nov 10 → Nov 18 »).
export function formaterPlageCourte(debut, fin, code, ancreAnnee) {
  const avecAnnee = multiAnnees([debut, fin, ancreAnnee].filter(Boolean));
  const d = jourCourt(debut, code, avecAnnee);
  return debut === fin ? d : `${d} → ${jourCourt(fin, code, avecAnnee)}`;
}

// Plage rédigée sans point abréviatif final pour les sous-titres de cartes (« du 10 novembre au 18 novembre »).
export function formaterPlagePhrase(debut, fin, code, ancreAnnee) {
  const avecAnnee = multiAnnees([debut, fin, ancreAnnee].filter(Boolean));
  const d = jourMoisLong(debut, code, avecAnnee);
  const f = debut === fin ? '' : jourMoisLong(fin, code, avecAnnee);
  return LANGUES[code].plagePhrase(d, f);
}
