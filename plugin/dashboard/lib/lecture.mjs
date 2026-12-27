// Tout ce qu'agreger.mjs lit sur le disque : archive des compteurs et relevés du % ici, journaux dans lib/sources/ (un
// module par outil, seul à connaître son format), ré-exportés pour les imports existants.
import { statSync, readFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { ecrireAtomique } from './fichiers.mjs';

export { lister, parcourir } from './sources/parcours.mjs';
export { antigravity } from './sources/antigravity.mjs';
export { actualiserConversations, rattacher, SANS_DOSSIER } from './sources/antigravity-dossiers.mjs';
export { lireQuotas } from './sources/antigravity-quotas.mjs';
export {
  racinesCowork, famille, appelsDeLaLigne, compactageDeLaLigne, formeDeLaLigne, limiteDuTexte, detecterDeriveFormat,
  lireJournaux,
} from './sources/claude-code.mjs';

const CHAMPS_ENTIER_FICHIER = ['taille', 'lignes', 'illisibles'];
const metaFichierValide = v => v && typeof v === 'object' && !Array.isArray(v)
  && typeof v.mtimeMs === 'number' && Number.isFinite(v.mtimeMs) && v.mtimeMs >= 0
  && CHAMPS_ENTIER_FICHIER.every(k => Number.isInteger(v[k]) && v[k] >= 0);

const objet = o => o && typeof o === 'object' && !Array.isArray(o);

// Contenu JSON d'une archive, ou `vide` si elle n'existe pas encore. Illisible → erreur, jamais une archive vide : elle
// serait réécrite avec moins.
function lireJsonArchive(fichier, vide) {
  try {
    return { archive: JSON.parse(readFileSync(fichier, 'utf8')), nouvelle: false };
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`archive illisible, rien n'est écrit : ${fichier} (${e.message})`);
    return { archive: vide, nouvelle: true };
  }
}

const indexValide = fichiers => objet(fichiers) && Object.values(fichiers).every(metaFichierValide);
const lireIndex = fichiers => new Map(
  Object.entries(fichiers).map(([k, v]) => [k, {
    taille: v.taille, mtimeMs: v.mtimeMs, lignes: v.lignes, illisibles: v.illisibles,
  }]),
);

// Archive des passages précédents (Claude Code efface les vieux journaux, l'archive garde leurs compteurs).
// Illisible ou de forme inattendue → erreur : elle ne doit jamais être réécrite avec moins.
export function lireArchive(fichier) {
  const { archive, nouvelle } = lireJsonArchive(fichier, { appels: {}, limites: {}, releves: {} });
  // compactages, formes : ajoutés le 24/11 ; fichiers : index incrémental (#99), absent d'une archive plus ancienne
  if (!objet(archive) || !['appels', 'limites', 'releves'].every(k => objet(archive[k]))
    || ['compactages', 'formes'].some(k => archive[k] !== undefined && !objet(archive[k]))
    || (archive.fichiers !== undefined && !indexValide(archive.fichiers))) {
    throw new Error(`archive de forme inattendue, rien n'est écrit : ${fichier}`);
  }
  return {
    appels: new Map(Object.entries(archive.appels)),
    limites: new Map(Object.entries(archive.limites)),
    releves: new Map(Object.entries(archive.releves)),
    compactages: new Map(Object.entries(archive.compactages ?? {})),
    formes: new Map(Object.entries(archive.formes ?? {})),
    fichiers: lireIndex(archive.fichiers ?? {}),
    nouvelle,
  };
}

// Écrite dans un fichier temporaire puis renommée : un arrêt en cours d'écriture ne laisse jamais une archive tronquée
export function ecrireArchive(
  fichier,
  { appels, limites, releves, compactages = new Map(), formes = new Map(), fichiers = new Map() },
) {
  ecrireAtomique(fichier, JSON.stringify({
    majLe: new Date().toISOString(),
    appels: Object.fromEntries(appels), limites: Object.fromEntries(limites), releves: Object.fromEntries(releves),
    compactages: Object.fromEntries(compactages), formes: Object.fromEntries(formes),
    fichiers: Object.fromEntries(fichiers),
  }));
}

const conversationValide = c => objet(c) && Array.isArray(c.dossiers) && c.dossiers.every(d => typeof d === 'string')
  && (c.parent === null || typeof c.parent === 'string');

// Archive d'Antigravity (#130), séparée de celle de Claude Code : une version d'avant #130 ne la connaît pas et ne peut
// donc rien en perdre. Mêmes garanties : illisible ou de forme inattendue → erreur, écriture atomique. compactages :
// étapes CHECKPOINT, hors des réponses. conversations : dossiers et parent de chacune, à part des réponses car ils
// peuvent arriver après elles ; absente d'une archive plus ancienne.
export function lireArchiveAntigravity(fichier) {
  const { archive, nouvelle } = lireJsonArchive(fichier, { reponses: {}, compactages: {}, fichiers: {} });
  const conversations = archive?.conversations === undefined ? {} : archive.conversations;
  const tableValide = table => objet(table) && Object.values(table).every(objet);
  if (!objet(archive) || !tableValide(archive.reponses) || !tableValide(archive.compactages)
    || !indexValide(archive.fichiers) || !objet(conversations)
    || !Object.values(conversations).every(conversationValide)) {
    throw new Error(`archive de forme inattendue, rien n'est écrit : ${fichier}`);
  }
  return {
    reponses: new Map(Object.entries(archive.reponses)),
    compactages: new Map(Object.entries(archive.compactages)),
    conversations: new Map(Object.entries(conversations)),
    fichiers: lireIndex(archive.fichiers),
    nouvelle,
  };
}

export function ecrireArchiveAntigravity(fichier, { reponses, compactages, conversations, fichiers }) {
  ecrireAtomique(fichier, JSON.stringify({
    majLe: new Date().toISOString(),
    reponses: Object.fromEntries(reponses), compactages: Object.fromEntries(compactages),
    conversations: Object.fromEntries(conversations), fichiers: Object.fromEntries(fichiers),
  }));
}

// Fichier des relevés à la main : readings.json (nom anglais) ou releves.json (ancien nom), jamais les deux. Un dossier
// homonyme ne compte pas. À appeler avant toute écriture : l'erreur doit arrêter le passage avant l'archive.
export function choisirFichierReleves(dossier) {
  const estFichier = p => statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;
  const anglais = estFichier(join(dossier, 'readings.json')), ancien = estFichier(join(dossier, 'releves.json'));
  if (anglais && ancien) throw new Error(`readings.json et releves.json présents dans ${dossier} : n'en garder qu'un`);
  return join(dossier, anglais ? 'readings.json' : 'releves.json');
}

const pctValide = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
const CHAMPS_PCT = ['hebdo', 'cinqH', 'fable'];

// Relevés à la main : % notés par vous ou par un outil,
// [{ ts, hebdo, hebdoReset, cinqH, cinqHReset, fable, fableReset }, …] (README).
// Illisible ou pas une liste : ignoré et signalé ; entrée sans date ts ou % invalide écartée et signalée.
export function lireRelevesManuels(fichier) {
  const nom = basename(fichier);
  let releves = [];
  try {
    releves = JSON.parse(readFileSync(fichier, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(`ATTENTION : ${nom} illisible, ignoré (${e.message})`);
  }
  if (!Array.isArray(releves)) {
    console.error(`ATTENTION : ${nom} doit contenir une liste [ … ], ignoré`);
    releves = [];
  }
  const valides = [];
  for (let i = 0; i < releves.length; i++) {
    const r = releves[i];
    if (!r || typeof r !== 'object' || Array.isArray(r)
      || typeof r.ts !== 'string' || !Number.isFinite(Date.parse(r.ts))) {
      console.error(`ATTENTION : ${nom}[${i}] sans date ts valide, entrée écartée`);
      continue;
    }
    const invalide = CHAMPS_PCT.find(c => r[c] !== undefined && r[c] !== null && !pctValide(r[c]));
    if (invalide) {
      console.error(`ATTENTION : ${nom}[${i}].${invalide} invalide (${JSON.stringify(r[invalide])}), entrée écartée`);
      continue;
    }
    valides.push(r);
  }
  return valides;
}

// Fenêtre hebdo Fable d'un objet unifiedWindows ou d'une ligne sonar : clé canonique seven_day_fable, sinon toute clé
// d'objet portant « fable » (résilience si l'appli nomme la fenêtre autrement).
function extraireFenetreFable(objet) {
  if (!objet || typeof objet !== 'object') return null;
  if (objet.seven_day_fable && typeof objet.seven_day_fable === 'object') return objet.seven_day_fable;
  const entree = Object.entries(objet).find(([k, v]) => /fable/i.test(k) && v && typeof v === 'object');
  return entree ? entree[1] : null;
}

// Relevés rate_limit_event de l'archive, au format de releves.json (% entier, resets en ISO)
export function relevesDeLAppli(releves) {
  const isoReset = brut => {
    if (typeof brut === 'number' && brut > 0) {
      const t = new Date(brut * 1000);
      return Number.isFinite(t.getTime()) ? t.toISOString() : null;
    }
    if (typeof brut === 'string' && Number.isFinite(Date.parse(brut))) return new Date(Date.parse(brut)).toISOString();
    return null;
  };
  const pct = fenetre => {
    if (!fenetre) return null;
    if (typeof fenetre.utilization === 'number') return Math.round(fenetre.utilization * 100);
    return typeof fenetre.pct === 'number' ? Math.round(fenetre.pct) : null;
  };
  const resetDe = fenetre => isoReset(fenetre?.resetsAt ?? fenetre?.resets_at);
  return [...releves.values()].map(({ ts, w }) => {
    const fableWin = extraireFenetreFable(w);
    return {
      ts, source: 'rate_limit_event',
      hebdo: pct(w?.seven_day), hebdoReset: resetDe(w?.seven_day),
      cinqH: pct(w?.five_hour), cinqHReset: resetDe(w?.five_hour),
      fable: pct(fableWin), fableReset: resetDe(fableWin),
    };
  });
}

// Une ligne du journal sonar sans champ source vient de Claude Code (format d'origine, le seul que son mod écrit). Les
// autres outils nomment la leur (ex. « antigravity »).
const SOURCE_CLAUDE = 'claude-code';
const estReleveClaude = o => o.source === undefined || o.source === SOURCE_CLAUDE;

// Journal du mod sonar (option quotaLog) : une ligne par changement de % ou d'heure de remise à zéro. Absent : aucun.
// Les relevés d'une autre source sont laissés de côté : deux outils peuvent écrire dans le même fichier (quotaLogPath),
// et le % d'un autre quota, divisé par le coût de Claude Code, donnerait de faux plafonds et de fausses remises à zéro.
export function lireSonar(fichier) {
  const releves = [];
  let contenu;
  try {
    contenu = readFileSync(fichier, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(`ATTENTION : journal sonar illisible, ignoré : ${fichier} (${e.message})`);
    return releves;
  }
  let illisibles = 0;
  let autresSources = 0;
  const pct = v => (pctValide(v) ? v : null);
  for (const l of contenu.split('\n')) {
    if (!l.trim()) continue;
    let o;
    try {
      o = JSON.parse(l);
    } catch {
      illisibles++;
      continue;
    }
    if (!o || typeof o !== 'object' || Array.isArray(o)
      || typeof o.ts !== 'string' || !Number.isFinite(Date.parse(o.ts))) {
      illisibles++;
      continue;
    }
    if (!estReleveClaude(o)) {
      autresSources++;
      continue;
    }
    const fableWin = extraireFenetreFable(o);
    releves.push({
      ts: o.ts, source: 'sonar',
      hebdo: pct(o.seven_day?.pct), hebdoReset: o.seven_day?.resets_at ?? null,
      cinqH: pct(o.five_hour?.pct), cinqHReset: o.five_hour?.resets_at ?? null,
      fable: pct(fableWin?.pct), fableReset: fableWin?.resets_at ?? fableWin?.resetsAt ?? null,
    });
  }
  if (illisibles > 0) {
    console.error(`ATTENTION : journal sonar (${fichier}) : ${illisibles} ligne(s) illisible(s) ignorée(s)`);
  }
  if (autresSources > 0) {
    console.log(`Info : journal sonar (${fichier}) : ${autresSources} relevé(s) d'une autre source que Claude Code, `
      + 'laissé(s) de côté');
  }
  return releves;
}
