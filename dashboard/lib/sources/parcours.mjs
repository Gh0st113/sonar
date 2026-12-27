// Ce que toutes les sources de journaux partagent (#64) : lister les .jsonl d'un dossier, ne relire que ceux qui ont
// changé, ranger un compteur dans une Map de l'archive. Rien ici ne connaît le format d'un outil.
import { readdirSync, statSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Tous les .jsonl sous dir, sous-dossiers compris (liens symboliques ignorés : évite liens cassés et boucles)
export function lister(dir) {
  const out = [];
  let entrees;
  try {
    entrees = readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    console.error(`ATTENTION : dossier de journaux illisible, ignoré : ${dir} (${e.message})`);
    return out;
  }
  for (const entree of entrees) {
    if (entree.isSymbolicLink()) continue;
    const p = join(dir, entree.name);
    if (entree.isDirectory()) out.push(...lister(p));
    else if (entree.isFile() && entree.name.endsWith('.jsonl')) out.push(p);
    else if (!entree.isFile() && !entree.isDirectory()) {
      // Certains systèmes de fichiers laissent le type inconnu dans Dirent : lstatSync sans suivre les liens
      try {
        const info = lstatSync(p);
        if (info.isSymbolicLink()) continue;
        if (info.isDirectory()) out.push(...lister(p));
        else if (info.isFile() && entree.name.endsWith('.jsonl')) out.push(p);
      } catch { /* entrée disparue entre le listage et lstat */ }
    }
  }
  return out;
}

export function memeObjet(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const clesA = Object.keys(a);
  const clesB = Object.keys(b);
  if (clesA.length !== clesB.length) return false;
  return clesA.every(k => Object.hasOwn(b, k) && memeObjet(a[k], b[k]));
}

// Range valeur sous cle ; rend vrai si la Map a changé (sinon l'archive n'a pas à être réécrite)
export function enregistrer(map, cle, valeur) {
  const precedent = map.get(cle);
  if (precedent !== undefined && memeObjet(precedent, valeur)) return false;
  map.set(cle, valeur);
  return true;
}

// Garde anti-course : un fichier modifié dans les ±2 s autour de maintenant peut être en cours d'écriture, donc on ne
// met pas son empreinte (taille + mtimeMs) en cache pour le relire au passage suivant.
const MARGE_CHAUD_MS = 2000;

// Parcourt fichiers : [{ f, … }] en sautant ceux dont taille et mtimeMs n'ont pas changé (sauf complet). index : Map de
// l'archive, chemin → { taille, mtimeMs, lignes, illisibles }, tenue à jour ici. lireFichier(entree) lit un journal,
// range ses compteurs et rend { lignes, illisibles, modifiee }.
export async function parcourir(fichiers, index, lireFichier, { complet = false, maintenant = Date.now() } = {}) {
  let lignes = 0;
  let illisibles = 0;
  let fichiersEnEchec = 0;
  let fichiersRelus = 0;
  let modifiee = false;
  const clesVues = new Set();
  for (const entree of fichiers) {
    const cle = resolve(entree.f);
    clesVues.add(cle);
    try {
      const st = statSync(entree.f);
      const meta = index.get(cle);
      const chaud = st.mtimeMs >= maintenant - MARGE_CHAUD_MS && st.mtimeMs <= maintenant + MARGE_CHAUD_MS;
      if (!complet && !chaud && st.isFile() && meta && meta.taille === st.size && meta.mtimeMs === st.mtimeMs) {
        lignes += meta.lignes;
        illisibles += meta.illisibles;
        continue;
      }
      const res = await lireFichier(entree);
      fichiersRelus++;
      lignes += res.lignes;
      illisibles += res.illisibles;
      if (res.modifiee) modifiee = true;
      if (chaud) {
        if (index.delete(cle)) modifiee = true;
      } else if (enregistrer(index, cle, {
        taille: st.size, mtimeMs: st.mtimeMs, lignes: res.lignes, illisibles: res.illisibles,
      })) {
        modifiee = true;
      }
    } catch (e) {
      // Un journal supprimé en cours de route (purge à 30 jours) ou illisible ne doit pas bloquer l'archive
      if (index.delete(cle)) modifiee = true;
      fichiersEnEchec++;
      console.error(`ATTENTION : journal illisible, ignoré : ${entree.f} (${e.message})`);
    }
  }
  // Purge des entrées d'index des journaux absents ce passage (les compteurs déjà archivés ne sont jamais effacés)
  for (const cle of [...index.keys()]) {
    if (!clesVues.has(cle)) {
      index.delete(cle);
      modifiee = true;
    }
  }
  return { lignes, illisibles, fichiersEnEchec, modifiee, fichiersRelus };
}
