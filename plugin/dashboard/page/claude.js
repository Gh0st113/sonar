// Source Claude Code (#152) : tables de l'export → tables de la page commune, de même forme que celles d'Antigravity.
// Un modèle sans tarif est compté à 0 $ dans l'export : ici son coût devient null (« inconnu »), pour ne pas passer
// pour une consommation gratuite. Module sans DOM, testable directement sous Node.
import { preparerSessions, tablesClaude } from './antigravity.js';
import { noterModelesConnus } from './modeles.js';

const COUTS = ['cout', 'coutEntree', 'coutEcriture', 'coutLecture', 'coutSortie'];
const estSansTarif = r => r.sansTarif === true || r.sansTarif === 'true';

function preparerLigne(r) {
  const sansTarif = estSansTarif(r);
  const couts = sansTarif ? Object.fromEntries(COUTS.filter(c => c in r).map(c => [c, null])) : {};
  return { ...r, ...couts, coutSuppose: 0, appelsSansTarif: sansTarif ? r.appels : 0, appelsIncomplets: 0 };
}

// Une session mêle plusieurs modèles : avec des réponses sans tarif, son coût est partiel, ou inconnu s'il vaut 0.
// Export d'avant (jusqu'à la 0.14) : seul le modèle principal est connu.
function preparerSession(r) {
  const appelsSansTarif = r.appelsSansTarif ?? (estSansTarif(r) ? r.appels : 0);
  return { ...r, cout: appelsSansTarif > 0 && !r.cout ? null : r.cout, appelsSansTarif };
}

// Compteurs absents d'un export d'avant la 0.10 : non fournis, jamais 0
const SANS_DETAIL = {
  semaine: null, entree: null, ecritureCache: null, lectureCache: null, sortie: null,
};

export function vueClaude(brutes) {
  const tables = tablesClaude(brutes);
  const deriver = (table, fn) => (
    table?.status === 'ok' ? { status: 'ok', data: fn(table.data) } : { status: 'error', data: [] }
  );
  const { details, heures, modeles, sessions, ...autres } = tables;
  const resultat = {
    ...autres,
    modeles: details
      ? deriver(details, lignes => lignes.map(preparerLigne))
      : deriver(modeles, lignes => lignes.map(r => preparerLigne({ ...SANS_DETAIL, ...r }))),
    // Absente d'un export plus ancien : la carte le dit, sans bannière d'erreur
    heures: heures ? deriver(heures, lignes => lignes.map(preparerLigne)) : { status: 'absente', data: [] },
    sessions: deriver(sessions, lignes => preparerSessions(lignes.map(preparerSession))),
  };
  noterModelesConnus(resultat);
  return resultat;
}

// Table (avant la 0.10) ou colonnes (jusqu'à la 0.14) absentes d'un ancien export. Une table vide n'a pas de colonnes.
export function detailAbsent(brutes) {
  const session = brutes?.sessions?.data?.[0], dossier = brutes?.projets?.data?.[0];
  return Object.hasOwn(brutes ?? {}, 'modeles') && !Object.hasOwn(brutes, 'details')
    || Boolean(session) && !('lectureCache' in session)
    || Boolean(dossier) && !('appelsSansTarif' in dossier);
}
