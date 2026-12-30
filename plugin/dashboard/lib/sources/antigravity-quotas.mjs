// Quotas d'Antigravity (#130) : % officiels de la commande agy usage, relevés par le plugin sonar dans son journal.
// Un relevé par ligne et par quota : « gemini » (modèles Gemini) ou « 3p » (Claude et GPT). Les lignes « presence »
// (rien n'a bougé depuis 15 min) sont gardées : le chiffre est ancien, mais il vient d'être revu.
// Rien n'est écrit sous ~/.gemini, et ce journal ne contient aucun texte de conversation.
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const instant = v => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

// Une ligne → { quota, t, pct, remise } de la fenêtre hebdo, ou null si elle n'en a pas ou vient d'une autre source
export function releveDeLaLigne(o) {
  const t = instant(o?.ts), pct = o?.seven_day?.pct;
  if (o?.source !== 'antigravity' || typeof o.pool !== 'string' || !o.pool || t === null) return null;
  if (typeof pct !== 'number' || !(pct >= 0 && pct <= 100)) return null;
  return { quota: o.pool, t, pct, remise: instant(o.seven_day.resets_at) };
}

// Dossier du plugin sonar : mêmes règles que son getDataDir (plugin/antigravity/lib/store.mjs), que ce paquet publié
// seul ne peut pas importer. Un chemin relatif ou le plugin_data d'une application est ignoré.
export function dossierSonar(maison, env = process.env) {
  const choisi = env.SONAR_DATA_DIR;
  if (choisi && isAbsolute(choisi) && !/[\\/]plugin_data([\\/]|$)/.test(choisi)) return choisi;
  return join(maison, '.gemini', 'sonar');
}

// Mêmes règles que isSafeLogPath du plugin sonar (plugin/antigravity/lib/settings.mjs), sauf le texte vide : sonar
// n'écrit que dans un .jsonl à chemin absolu ou en ~/, jamais sur le réseau. Un test compare les deux.
export function cheminJournalPermis(valeur, systeme = process.platform) {
  const texte = valeur.trim();
  if (/^[\\/]{2}/.test(texte) || texte.includes('\0') || !/\.jsonl$/i.test(texte)) return false;
  return systeme === 'win32' ? /^(~|[a-z]:)[\\/][^:]*$/i.test(texte) : /^(~[\\/]|\/)/.test(texte);
}

// Journal des quotas : SONAR_AGY_QUOTA_LOG (posé par sonar quand il lance le tableau de bord), sinon le réglage
// quotaLogPath du plugin, sinon son emplacement habituel. Sans le réglage, une mise à jour lancée d'ailleurs (Claude,
// npm) viderait les quotas d'un journal déplacé. Réglages absents, abîmés ou refusés : emplacement habituel.
export function fichierQuotas(maison, env = process.env) {
  const surcharge = env.SONAR_AGY_QUOTA_LOG?.trim();
  if (surcharge) return surcharge;
  const dossier = dossierSonar(maison, env);
  let regle;
  try {
    // BOM : ajouté par certains éditeurs de Windows
    regle = JSON.parse(readFileSync(join(dossier, 'config.json'), 'utf8').replace(/^\uFEFF/, ''))?.quotaLogPath;
  } catch { /* plugin sonar absent, ou ses réglages illisibles */ }
  if (typeof regle !== 'string' || !cheminJournalPermis(regle)) return join(dossier, 'quota-log.jsonl');
  // Sonar écrit avec « / » sur tous les systèmes, même si le réglage a des « \ »
  const texte = regle.trim().replaceAll('\\', '/');
  return texte.startsWith('~') ? join(maison, texte.slice(2)) : texte;
}

// Journal absent (plugin sonar non installé) : aucun relevé, ce n'est pas une erreur
export function lireQuotas(maison) {
  const fichier = fichierQuotas(maison);
  let contenu;
  try {
    contenu = readFileSync(fichier, 'utf8').replace(/^\uFEFF/, '');
  } catch (e) {
    if (e.code !== 'ENOENT') {
      console.error(`ATTENTION : quotas Antigravity illisibles, ignorés : ${fichier} (${e.message})`);
    }
    return [];
  }
  const releves = [];
  let illisibles = 0;
  for (const ligne of contenu.split('\n')) {
    if (!ligne.trim()) continue;
    try {
      const releve = releveDeLaLigne(JSON.parse(ligne));
      if (releve) releves.push(releve);
    } catch {
      illisibles++;
    }
  }
  if (illisibles) {
    console.error(`ATTENTION : quotas Antigravity (${fichier}) : ${illisibles} ligne(s) illisible(s) ignorée(s)`);
  }
  return releves;
}
