// Écriture atomique (fichier temporaire unique + renommage), verrou exclusif du dossier de données et chemins réels.
import {
  lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { HEURE_MS } from './temps.mjs';

export const NOM_VERROU = '.agreger.lock';
// Garde-fou large si un OS réattribue le PID d'un processus tué brutalement longtemps après
export const DUREE_MAX_VERROU_MS = 2 * HEURE_MS;
// Fenêtre de grâce pour ne pas prendre un fichier tout juste créé en `wx` (0 octet) pour un verrou corrompu
export const DELAI_CORROMPU_MS = 5_000;
const ESSAIS_MAX_VERROU = 5;
const PAUSE_VERROU_MS = 100;

let compteurTmp = 0;

// Chemin que le disque connaît : liens suivis, noms courts de Windows et casse remis comme ils sont écrits. Ce qui
// n'existe pas encore est ajouté tel quel à son premier dossier existant.
export function cheminReel(chemin) {
  const reste = [];
  let courant = resolve(chemin);
  for (;;) {
    try { return join(realpathSync.native(courant), ...reste); } catch { /* pas encore créé, ou illisible */ }
    const parent = dirname(courant);
    if (parent === courant) return resolve(chemin);
    reste.unshift(basename(courant));
    courant = parent;
  }
}

// path.relative entre les chemins réels : deux écritures d'un même dossier donnent le même résultat
export const relatifReel = (de, vers) => relative(cheminReel(de), cheminReel(vers));

// Écrit d'abord dans un fichier temporaire unique (PID + compteur) puis renomme : un lecteur concurrent ou une
// interruption en cours d'écriture ne laisse jamais un fichier tronqué.
export function ecrireAtomique(chemin, contenu) {
  const tmp = `${chemin}.${process.pid}.${compteurTmp++}.tmp`;
  try {
    writeFileSync(tmp, contenu);
    renameSync(tmp, chemin);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch { /* nettoyage au mieux si le fichier temporaire n'a pas été créé */ }
    throw e;
  }
}

export function estProcessusVivant(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM : le processus existe mais appartient à un autre utilisateur ; ESRCH : processus disparu
    return e.code === 'EPERM';
  }
}

function parseVerrou(brut) {
  if (!brut || !brut.trim()) return null;
  try {
    const o = JSON.parse(brut);
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}

function erreurVerrouOccupe(dossier, etat) {
  const detail = etat?.creeLe
    ? `PID ${etat.pid}, démarrée le ${etat.creeLe}`
    : `PID ${etat?.pid ?? 'inconnu'}`;
  const err = new Error(`une agrégation est déjà en cours dans ${dossier} (${detail}) : réessayer dans un instant`);
  err.code = 'EVERROU';
  return err;
}

const erreurAccesConcurrent = e => e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES';

/**
 * Indique si `.agreger.lock` est encore présent ou en cours de fermeture (`DELETE_PENDING`) dans `dossier`. Rend
 * `false` si `dossier` lui-même est illisible ou si `.agreger.lock` n'existe pas (`ENOENT`), afin de laisser
 * remonter immédiatement l'erreur d'ouverture sur un dossier non inscriptible.
 * @param {string} dossier
 * @param {string} cheminVerrou
 * @returns {boolean}
 */
function verrouEnSuppression(dossier, cheminVerrou) {
  let entrees;
  try {
    entrees = readdirSync(dossier);
  } catch {
    return false;
  }
  if (entrees.includes(NOM_VERROU)) return true;
  try {
    lstatSync(cheminVerrou);
    return true;
  } catch (e) {
    return erreurAccesConcurrent(e);
  }
}

/**
 * Pose un verrou exclusif (`wx`) dans `dossier` ; récupère un verrou périmé (PID mort, expiré ou corrompu ancien)
 * par renommage atomique et re-vérification du contenu pour éviter d'effacer le verrou d'un autre concurrent.
 * @param {string} dossier
 * @param {{ ageMaxMs?: number, delaiCorrompuMs?: number }} [options]
 * @returns {() => void}
 */
export function acquerirVerrou(
  dossier,
  { ageMaxMs = DUREE_MAX_VERROU_MS, delaiCorrompuMs = DELAI_CORROMPU_MS } = {},
) {
  mkdirSync(dossier, { recursive: true });
  const cheminVerrou = join(dossier, NOM_VERROU);
  const jeton = `${process.pid}-${Date.now()}-${compteurTmp++}`;
  const contenu = JSON.stringify({ pid: process.pid, creeLe: new Date().toISOString(), jeton });

  let vuDisparu = false;
  for (let essai = 0; essai < ESSAIS_MAX_VERROU; essai++) {
    try {
      writeFileSync(cheminVerrou, contenu, { flag: 'wx' });
      let libere = false;
      return () => {
        if (libere) return;
        libere = true;
        try {
          const actuel = parseVerrou(readFileSync(cheminVerrou, 'utf8'));
          if (actuel?.jeton !== jeton) return;
        } catch {
          return;
        }
        const fin = `${cheminVerrou}.${process.pid}.${compteurTmp++}.fin`;
        try {
          renameSync(cheminVerrou, fin);
        } catch (e) {
          if (e.code === 'ENOENT') return;
          try { unlinkSync(cheminVerrou); } catch { /* verrou déjà supprimé */ }
          return;
        }
        try {
          const brutFin = readFileSync(fin, 'utf8');
          if (parseVerrou(brutFin)?.jeton !== jeton) {
            try {
              writeFileSync(cheminVerrou, brutFin, { flag: 'wx' });
            } catch { /* un verrou encore plus récent occupe déjà le chemin */ }
          }
        } catch { /* nettoyage de fin dans tous les cas */ }
        try { unlinkSync(fin); } catch { /* nettoyage au mieux */ }
      };
    } catch (e) {
      if (e.code !== 'EEXIST') {
        if (process.platform !== 'win32' || !erreurAccesConcurrent(e)) throw e;
        if (!verrouEnSuppression(dossier, cheminVerrou)) {
          if (vuDisparu || essai + 1 >= ESSAIS_MAX_VERROU) throw e;
          vuDisparu = true;
          continue;
        }
      }
    }

    let brut;
    let info;
    try {
      brut = readFileSync(cheminVerrou, 'utf8');
      info = statSync(cheminVerrou, { throwIfNoEntry: false });
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      if (erreurAccesConcurrent(e)) throw erreurVerrouOccupe(dossier, null);
      throw e;
    }

    const etat = parseVerrou(brut);
    if (etat) {
      const pidValide = Number.isInteger(etat.pid) && etat.pid > 0;
      const horodatage = Date.parse(etat.creeLe);
      const expire = Number.isFinite(horodatage) && (Date.now() - horodatage) > ageMaxMs;
      if (pidValide && estProcessusVivant(etat.pid) && !expire) {
        throw erreurVerrouOccupe(dossier, etat);
      }
    } else {
      if (!info) continue;
      if ((Date.now() - info.mtimeMs) <= delaiCorrompuMs) {
        throw erreurVerrouOccupe(dossier, null);
      }
    }

    const perime = `${cheminVerrou}.${process.pid}.${compteurTmp++}.perime`;
    try {
      renameSync(cheminVerrou, perime);
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      if (erreurAccesConcurrent(e)) throw erreurVerrouOccupe(dossier, etat);
      throw e;
    }

    let brutPerime;
    try {
      brutPerime = readFileSync(perime, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      throw e;
    }
    if (brutPerime !== brut) {
      // Un concurrent vient de poser un nouveau verrou entre notre lecture et le renommage : le remettre en place
      try {
        writeFileSync(cheminVerrou, brutPerime, { flag: 'wx' });
      } catch { /* un verrou encore plus récent occupe déjà le chemin */ }
      try { unlinkSync(perime); } catch { /* nettoyage au mieux */ }
      throw erreurVerrouOccupe(dossier, parseVerrou(brutPerime));
    }
    try { unlinkSync(perime); } catch { /* nettoyage au mieux du verrou périmé */ }
  }

  throw erreurVerrouOccupe(dossier, null);
}

// attenteMs : patience si le verrou est pris (0 : échec immédiat). CONSO_TOKENS_ATTENTE_MS la donne aux étapes d'une
// mise à jour demandée d'un clic dans sonar, qui peut tomber pendant celle de l'arrière-plan.
export async function avecVerrou(
  dossier, fn, { attenteMs = Number(process.env.CONSO_TOKENS_ATTENTE_MS) || 0, ...options } = {},
) {
  const limite = Date.now() + attenteMs;
  let liberer;
  while (!liberer) {
    try {
      liberer = acquerirVerrou(dossier, options);
    } catch (e) {
      if (e.code !== 'EVERROU' || Date.now() >= limite) throw e;
      await pause(PAUSE_VERROU_MS);
    }
  }
  try {
    return await fn();
  } finally {
    liberer();
  }
}
