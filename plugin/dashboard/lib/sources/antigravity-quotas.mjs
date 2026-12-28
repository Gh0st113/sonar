// Quotas d'Antigravity (#130) : % officiels de la commande agy usage, relevés par le plugin sonar dans son journal.
// Un relevé par ligne et par quota : « gemini » (modèles Gemini) ou « 3p » (Claude et GPT). Les lignes « presence »
// (rien n'a bougé depuis 15 min) sont gardées : le chiffre est ancien, mais il vient d'être revu.
// Rien n'est écrit sous ~/.gemini, et ce journal ne contient aucun texte de conversation.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const JOURNAL = ['.gemini', 'sonar', 'quota-log.jsonl'];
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

// Journal absent (plugin sonar non installé) : aucun relevé, ce n'est pas une erreur
export function lireQuotas(maison) {
  const surcharge = process.env.SONAR_AGY_QUOTA_LOG?.trim();
  const dossierSonar = process.env.SONAR_DATA_DIR?.trim();
  const fichier = surcharge || (dossierSonar ? join(dossierSonar, 'quota-log.jsonl') : join(maison, ...JOURNAL));
  let contenu;
  try {
    contenu = readFileSync(fichier, 'utf8');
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
