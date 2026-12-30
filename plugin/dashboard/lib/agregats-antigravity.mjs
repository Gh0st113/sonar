// Calcul et tables d'Antigravity (#130), à côté de Claude Code et jamais additionnés avec lui : donnees.json et ses
// tables n'en dépendent pas. Pas de plafond ici ; les quotas viennent de quotas-antigravity.mjs. Pur : aucun accès
// disque.
import { TRANCHES, trancheDe } from './agregats.mjs';
import { chiffrer, SOURCE_GEMINI } from './tarifs-antigravity.mjs';
import { heureParis, jourParis } from './temps.mjs';

const JETONS = ['entree', 'ecritureCache', 'lectureCache', 'sortie'];
// reflexion à part : rien ne dit si la sortie la contient déjà
export const COMPTEURS = [...JETONS, 'reflexion'];
export const COUTS_TYPES = ['coutEntree', 'coutEcriture', 'coutLecture', 'coutSortie'];
const COUTS = ['cout', ...COUTS_TYPES];
// Réponses par taille du contexte envoyé, comme pour Claude Code ; sansContexte : taille inconnue
export const TAILLES = [...TRANCHES, 'sansContexte'];
// Champs de toute réponse : sans l'un d'eux, son coût est sous-estimé
const ATTENDUS = ['entree', 'lectureCache', 'sortie'];
const CONTEXTE = ['entree', 'ecritureCache', 'lectureCache'];
// Réponse tarifée dont l'écriture du cache est fournie mais sans prix connu (ex. Helium dès le 12/01/2027)
const ecritureSansTarif = r => r.sansTarif === false && r.ecritureCache != null && r.coutEcriture === null;

// Somme où null veut dire « non fourni » : elle le reste tant qu'aucune valeur n'est connue (null + 5 vaudrait 5, mais
// null + null vaudrait 0, donc « aucun jeton »)
const plus = (somme, valeur) => (valeur == null ? somme : (somme ?? 0) + valeur);
export const jetonsDe = (v, champs = JETONS) => champs.reduce((somme, champ) => plus(somme, v[champ]), null);

// Contexte envoyé, ou null : sans l'un de ces deux compteurs, la somme des autres donnerait une taille trop basse.
// L'écriture du cache, jamais fournie, n'écarte aucune réponse.
const contexteDe = reponse => (
  reponse.entree == null || reponse.lectureCache == null ? null : jetonsDe(reponse, CONTEXTE)
);
function tailleDe(reponse) {
  const contexte = contexteDe(reponse);
  return contexte === null ? 'sansContexte' : TRANCHES[trancheDe(contexte)];
}

const vide = () => ({
  appels: 0, ...Object.fromEntries([...COMPTEURS, ...COUTS].map(champ => [champ, null])),
  ...Object.fromEntries(TAILLES.map(taille => [taille, 0])),
  coutSuppose: 0, appelsSansTarif: 0, appelsIncomplets: 0,
});
function ajouter(cumul, reponse) {
  cumul.appels++;
  cumul[tailleDe(reponse)]++;
  for (const champ of [...COMPTEURS, ...COUTS]) cumul[champ] = plus(cumul[champ], reponse[champ]);
  if (reponse.suppose) cumul.coutSuppose += reponse.cout ?? 0;
  if (reponse.sansTarif) cumul.appelsSansTarif++;
  if (ATTENDUS.some(champ => reponse[champ] == null) || ecritureSansTarif(reponse)) cumul.appelsIncomplets++;
}

function comparer(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
// Ordre total : les sommes de coûts ne dépendent pas, au bit près, de l'ordre de l'archive
const cleDeTri = r => JSON.stringify([r.conversation, r.modele, ...COMPTEURS.map(champ => r[champ])]);
const trier = etapes => [...etapes]
  .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts) || comparer(cleDeTri(a), cleDeTri(b)));

// Map et non objet : un dossier peut s'appeler « constructor »
function cumuler(groupes, cle, identite, reponse) {
  let groupe = groupes.get(cle);
  if (!groupe) groupes.set(cle, groupe = { ...identite, ...vide() });
  ajouter(groupe, reponse);
  return groupe;
}

// Session = conversation principale et ses sous-agents. Son dossier est celui de sa première réponse principale.
function regrouperSessions(reponses, fuseau) {
  const sessions = new Map();
  for (const r of reponses) {
    const s = cumuler(sessions, r.session, {
      session: r.session, projet: r.projet, principale: false, debut: r.ts, fin: r.ts, ctxMax: null,
      avecSousAgents: false, jetonsSousAgents: null, modeles: new Map(),
    }, r);
    s.fin = r.ts;
    s.modeles.set(r.modele, (s.modeles.get(r.modele) ?? 0) + 1);
    if (r.sousAgent) {
      s.avecSousAgents = true;
      s.jetonsSousAgents = plus(s.jetonsSousAgents, jetonsDe(r));
      continue;
    }
    if (!s.principale) Object.assign(s, { principale: true, projet: r.projet });
    const contexte = contexteDe(r);
    if (contexte !== null) s.ctxMax = Math.max(s.ctxMax ?? 0, contexte);
  }
  return [...sessions.values()].map(({ principale, avecSousAgents, modeles, ...s }) => ({
    // 0 : aucun sous-agent ; null : leurs jetons ne sont pas fournis
    ...s, jetonsSousAgents: avecSousAgents ? s.jetonsSousAgents : 0,
    jour: jourParis(s.debut, fuseau), jourFin: jourParis(s.fin, fuseau),
    // Modèle principal : celui qui a donné le plus de réponses
    modele: [...modeles].sort((a, b) => b[1] - a[1])[0][0],
  }));
}

// reponses : sorties de rattacher() (session, sousAgent, projet). compactages : étapes CHECKPOINT, sans modèle donc
// sans prix : hors de tous les totaux. quotas : sortie de quotasHebdo(), telle quelle. Rend le contenu de
// donnees-antigravity.json, coûts non arrondis.
export function agregerAntigravity({
  reponses, compactages = [], quotas = [], tarifs, paliers, fuseau = 'Europe/Paris',
}) {
  const chiffrees = trier(reponses.map(r => chiffrer(r, { tarifs, paliers })));
  const total = vide(), totalCompactages = vide();
  const jours = new Map(), projets = new Map(), modeles = new Map(), heures = new Map(), joursCompactages = new Map();
  for (const r of chiffrees) {
    const jour = jourParis(r.ts, fuseau), heure = heureParis(r.ts, fuseau);
    ajouter(total, r);
    cumuler(jours, jour, { jour }, r);
    cumuler(projets, `${jour} ${r.projet}`, { jour, projet: r.projet }, r);
    cumuler(modeles, `${jour} ${r.modele}`, { jour, modele: r.modele }, r);
    cumuler(heures, `${jour} ${heure} ${r.modele}`, { jour, heure, modele: r.modele }, r);
  }
  for (const c of trier(compactages)) {
    const jour = jourParis(c.ts, fuseau);
    const sansCout = { ...c, ...Object.fromEntries(COUTS.map(champ => [champ, null])) };
    ajouter(totalCompactages, sansCout);
    cumuler(joursCompactages, jour, { jour }, sansCout);
  }
  const nomsDe = filtre => [...new Set(chiffrees.filter(filtre).map(r => r.modele))].sort();
  return {
    prix: SOURCE_GEMINI, sansTarif: nomsDe(r => r.sansTarif && r.modele !== null), supposes: nomsDe(r => r.suppose),
    ecrituresSansTarif: chiffrees.filter(ecritureSansTarif).length,
    total, compactages: totalCompactages,
    jours: [...jours.values()], projets: [...projets.values()], modeles: [...modeles.values()],
    heures: [...heures.values()],
    sessions: regrouperSessions(chiffrees, fuseau), joursCompactages: [...joursCompactages.values()],
    quotas,
  };
}

export const SUFFIXE = '_antigravity';
// Au millionième de dollar et non au centime : une réponse coûte souvent moins d'un centime, et la somme des lignes
// retombe sur le total sans marge d'arrondi à deviner
const r6 = n => (n === null ? null : Math.round(n * 1e6) / 1e6);
const compteurs = v => Object.fromEntries(COMPTEURS.map(champ => [champ, v[champ]]));
const colonnes = v => ({
  cout: r6(v.cout), appels: v.appels, jetons: jetonsDe(v), ...compteurs(v),
  coutSuppose: r6(v.coutSuppose), appelsSansTarif: v.appelsSansTarif, appelsIncomplets: v.appelsIncomplets,
});

// Coût par type de jetons et tailles de contexte : par jour et modèle, pour suivre la période et le filtre de la page
const detail = v => ({
  ...Object.fromEntries(COUTS_TYPES.map(champ => [champ, r6(v[champ])])),
  ...Object.fromEntries(TAILLES.map(taille => [taille, v[taille]])),
});

// donnees-antigravity.json → tables « …_antigravity » : des codes et des nombres, null = non fourni ou inconnu
export function construireTablesAntigravity(donnees) {
  const tables = {
    jours: donnees.jours.map(v => ({ jour: v.jour, ...colonnes(v) })),
    projets: donnees.projets.map(v => ({ jour: v.jour, projet: v.projet, ...colonnes(v) })),
    modeles: donnees.modeles.map(v => ({ jour: v.jour, modele: v.modele, ...colonnes(v), ...detail(v) })),
    heures: donnees.heures.map(v => ({ jour: v.jour, heure: v.heure, modele: v.modele, ...colonnes(v) })),
    sessions: [...donnees.sessions].sort((a, b) => (b.cout ?? 0) - (a.cout ?? 0)).map(s => ({
      session: s.session.slice(0, 8), projet: s.projet, jour: s.jour, jourFin: s.jourFin,
      debut: new Date(s.debut).toISOString().slice(0, 16).replace('T', ' '), modele: s.modele, ctxMax: s.ctxMax,
      sousAgents: s.jetonsSousAgents, ...colonnes(s),
    })),
    compactages: donnees.joursCompactages.map(v => ({
      jour: v.jour, appels: v.appels, jetons: jetonsDe(v), ...compteurs(v),
    })),
    // Une seule ligne. À part de « reglages » : la source Antigravity ne doit rien changer aux tables de Claude Code
    reglages: [{ genereLe: donnees.genereLe ?? null }],
    // Un % officiel par quota, tel que relevé : ni coût, ni réponse à additionner
    quotas: donnees.quotas,
  };
  return Object.fromEntries(Object.entries(tables).map(([nom, lignes]) => [nom + SUFFIXE, lignes]));
}
