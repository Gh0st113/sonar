// Choix fait depuis la page (interrupteur « Lire Antigravity ») : seul module qui lit et écrit page-settings.json, dans
// le dossier des données. config.local.json, tenu à la main, n'est jamais écrit. Le dossier est reçu en paramètre :
// config.mjs importe ce module.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ecrireAtomique } from './fichiers.mjs';
import { lireAntigravity } from './reglages.mjs';

export const FICHIER_CHOIX = 'page-settings.json';

// Valeur brute de la clé antigravity, undefined si rien n'a été choisi. Un fichier abîmé lève une erreur : le prendre
// pour « éteint » arrêterait la collecte sans le dire.
export function lireChoixPage(dossier) {
  try {
    const { antigravity } = JSON.parse(readFileSync(join(dossier, FICHIER_CHOIX), 'utf8'));
    if (antigravity !== undefined) lireAntigravity(antigravity);
    return antigravity;
  } catch (e) {
    if (e.code === 'ENOENT') return undefined;
    throw new Error(`${FICHIER_CHOIX} (dossier des données) illisible : ${e.message}. Rallumer Antigravity dans les `
      + 'Réglages de la page le répare ; le supprimer suffit pour rester éteint');
  }
}

export function ecrireChoixPage(dossier, enabled) {
  ecrireAtomique(join(dossier, FICHIER_CHOIX), `${JSON.stringify({ antigravity: { enabled } }, null, 1)}\n`);
}
