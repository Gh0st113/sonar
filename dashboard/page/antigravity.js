// Source Antigravity (#130) : choix de la source affichée et tables de sa vue.
// Ses chiffres ne sont jamais additionnés avec ceux de Claude Code : une seule source est dans `etat.tables` à la fois.
// Module sans DOM à l'import, testable directement sous Node.
import { MODELE_INCONNU } from './modeles.js';
import { ajouterJoursISO, dernierJourDonnees, fuseauDonnees, jourParisMoment, premierJourDonnees } from './donnees.js';

// Dans l'ordre d'origine du sélecteur
export const NOMS_SOURCES = Object.freeze({ claude: 'Claude Code', antigravity: 'Antigravity' });
export const SOURCES = Object.freeze(Object.keys(NOMS_SOURCES));
export const SOURCE_DEFAUT = 'claude';
const SUFFIXE = '_antigravity';
// Sans « heures », ajoutée après la 0.8.0 : un export plus ancien garde sa vue
const TABLES = ['jours', 'projets', 'modeles', 'sessions', 'compactages'];

// Même texte que SANS_DOSSIER de lib/sources/antigravity-dossiers.mjs (vérifié par un test)
export const SANS_DOSSIER = 'Antigravity (sans dossier)';

export const antigravityPresente = brutes => TABLES.every(nom => Object.hasOwn(brutes ?? {}, nom + SUFFIXE));

// Les tables de Claude Code sont toujours exportées, vides s'il n'a jamais servi
export const sourcesPresentes = brutes => SOURCES.filter(id => id !== 'antigravity' || antigravityPresente(brutes));

// « Outils affichés » du menu Réglages, enregistré en « antigravity,-claude » : ordre du sélecteur, « - » pour un outil
// décoché. Un outil inconnu ou en double est ignoré ; un outil ajouté depuis arrive à la fin, coché.
export function lireOutils(texte, connus = SOURCES) {
  const outils = [];
  for (const brut of [...String(texte ?? '').split(','), ...connus]) {
    const coche = !brut.startsWith('-'), id = coche ? brut : brut.slice(1);
    if (connus.includes(id) && !outils.some(o => o.id === id)) outils.push({ id, coche });
  }
  return outils;
}

export const ecrireOutils = outils => outils.map(({ id, coche }) => (coche ? id : `-${id}`)).join(',');

// Outils du sélecteur, dans l'ordre choisi. Si aucun outil coché n'est dans l'export, le réglage est ignoré sans être
// effacé : la page ne doit jamais rester sans rien à montrer.
export function outilsAffiches(outils, presents) {
  const la = outils.filter(o => presents.includes(o.id)), coches = la.filter(o => o.coche);
  return (coches.length ? coches : la).map(o => o.id);
}

// `affiches` : ce que montrent les cases, même quand le réglage est ignoré
export const cocherOutil = (outils, affiches, id, coche) => (
  outils.map(o => ({ ...o, coche: o.id === id ? coche : o.coche || affiches.includes(o.id) }))
);

// Échange avec le voisin visible : un outil absent de l'export n'est pas dans la liste, il ne doit pas coûter un clic
export function deplacerOutil(outils, presents, id, sens) {
  const visibles = outils.filter(o => presents.includes(o.id)).map(o => o.id);
  const voisin = visibles[visibles.indexOf(id) + sens];
  if (!voisin) return outils;
  const parId = new Map(outils.map(o => [o.id, o]));
  const echange = { [id]: voisin, [voisin]: id };
  return outils.map(o => parId.get(echange[o.id] ?? o.id));
}

// Outil demandé à l'ouverture de la page, ou null si rien ne le dit : sourceAffichable choisit alors selon les données
export function sourceAOuvrir({ outils, ouverture, derniere }) {
  const coches = outils.filter(o => o.coche).map(o => o.id);
  if (ouverture === 'premier') return coches[0] ?? null;
  return coches.includes(derniere) ? derniere : null;
}

const estTableDe = (id, nom) => nom.endsWith(SUFFIXE) === (id === 'antigravity');

// Une table en erreur compte : ouvrir l'autre outil cacherait la bannière d'erreur
export const aMontrer = (id, brutes) => Object.entries(brutes ?? {}).some(([nom, table]) => (
  estTableDe(id, nom) && (table?.status === 'error' || (nom.startsWith('jours') && table?.data?.length > 0))
));

// Source réellement affichable : le choix mémorisé peut viser une source éteinte ou décochée depuis. Sans choix, le
// premier outil qui a des données : qui n'utilise pas Claude Code n'arrive pas sur une page vide.
export function sourceAffichable(voulue, brutes, outils = lireOutils()) {
  const affiches = outilsAffiches(outils, sourcesPresentes(brutes));
  if (affiches.includes(voulue)) return voulue;
  return affiches.find(id => aMontrer(id, brutes)) ?? affiches[0];
}

// Vue Claude : les tables d'Antigravity en sortent, pour que rien (jours, années, erreurs) ne puisse en dépendre
export const tablesClaude = brutes => Object.fromEntries(
  Object.entries(brutes ?? {}).filter(([nom]) => !nom.endsWith(SUFFIXE)),
);

// Vrai si la source qui sera affichée a au moins une table lisible, sans compter celles de l'autre, ni l'heure de
// lecture d'Antigravity, qui ne contient aucune réponse
export function sourceLisible(voulue, brutes, outils) {
  const source = sourceAffichable(voulue, brutes, outils);
  return Object.entries(brutes ?? {}).some(([nom, table]) => (
    estTableDe(source, nom) && nom !== `reglages${SUFFIXE}` && table?.status === 'ok'
  ));
}

// Export d'avant le coût par type et les tailles de contexte. Une table vide n'a pas de colonnes : ce n'est pas un
// export ancien, et Actualiser n'y changerait rien.
export function detailAbsentAntigravity(brutes) {
  const table = brutes?.[`modeles${SUFFIXE}`];
  return table?.status === 'ok' && table.data.length > 0 && !('sansContexte' in table.data[0]);
}

const avecModele = lignes => lignes.map(r => ({ ...r, modele: r.modele ?? MODELE_INCONNU }));

// Part des sous-agents dans les jetons de la session : 0 sans sous-agent, null si l'un des deux compteurs manque
function partSousAgents({ sousAgents, jetons }) {
  if (sousAgents === 0) return 0;
  return sousAgents == null || !jetons ? null : sousAgents / jetons;
}

// Communes aux deux sources. totalJetons : clé de tri de la colonne « Jetons »
export const preparerSessions = lignes => avecModele(lignes).map(r => ({
  ...r,
  partiel: r.cout != null && (r.appelsSansTarif > 0 || r.appelsIncomplets > 0),
  partSousAgents: partSousAgents(r),
  totalJetons: r.jetons,
}));

// Lundi de la semaine : chaque quota d'Antigravity a sa propre remise à zéro, et la date peut changer. Les semaines des
// graphiques sont donc celles du calendrier.
const lundiDe = jour => ajouterJoursISO(jour, -((new Date(jour + 'T12:00:00Z').getUTCDay() + 6) % 7));

// Semaines et mois du premier au dernier jour, vides compris : ceux de Claude Code viennent de son export. Comme lui,
// les semaines vont jusqu'à celle de la lecture ('' : inconnue).
function semainesEtMois(tables) {
  const premier = premierJourDonnees(tables), dernier = dernierJourDonnees(tables);
  if (!premier) return { semaines: [], mois: [] };
  const semaines = [], mois = new Set();
  const lecture = jourParisMoment(tables.reglages.data[0]?.genereLe, fuseauDonnees(tables));
  const fin = lecture > dernier ? lecture : dernier;
  for (let debut = lundiDe(premier); debut <= fin; debut = ajouterJoursISO(debut, 7)) semaines.push({ debut });
  for (let jour = premier; jour <= dernier; jour = ajouterJoursISO(jour, 1)) mois.add(jour.slice(0, 7));
  return { semaines, mois: [...mois].map(m => ({ mois: m })) };
}

// Fuseau calendaire, commun aux deux sources, et heure de lecture propre à Antigravity : null pour un export d'avant
// elle, jamais celle de Claude Code. Copie, car la vue Claude relit la même table. Une table illisible le reste.
function preparerReglages(brutes) {
  const { status = 'absente', data = [] } = brutes?.reglages ?? {}, propre = brutes?.[`reglages${SUFFIXE}`];
  const ligne = { ...data[0], genereLe: propre?.data?.[0]?.genereLe ?? null };
  return { status: propre?.status === 'error' ? 'error' : status, data: [ligne] };
}

// Tables de l'export → tables de la vue, sous leur nom sans suffixe. Une table en erreur le reste.
export function vueAntigravity(brutes) {
  const deriver = (nom, fn = lignes => lignes) => {
    const table = brutes?.[nom + SUFFIXE];
    return table?.status === 'ok' ? { status: 'ok', data: fn(table.data) } : { status: 'error', data: [] };
  };
  const tables = {
    reglages: preparerReglages(brutes),
    jours: deriver('jours'),
    projets: deriver('projets'),
    modeles: deriver('modeles', lignes => avecModele(lignes).map(r => ({ ...r, semaine: lundiDe(r.jour) }))),
    // Absente d'un export de la 0.8.0 : la carte le dit, sans bannière d'erreur
    heures: Object.hasOwn(brutes ?? {}, `heures${SUFFIXE}`)
      ? deriver('heures', avecModele) : { status: 'absente', data: [] },
    sessions: deriver('sessions', preparerSessions),
    compactages: deriver('compactages'),
    // Absente d'un export de la 0.12.0 : la carte le dit, sans bannière d'erreur
    quotas: Object.hasOwn(brutes ?? {}, `quotas${SUFFIXE}`) ? deriver('quotas') : { status: 'absente', data: [] },
  };
  const { semaines, mois } = semainesEtMois(tables);
  return { ...tables, semaines: { status: 'ok', data: semaines }, mois: { status: 'ok', data: mois } };
}
