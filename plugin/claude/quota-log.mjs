// Écriture du journal des relevés de quota par le mod Claude (Antigravity a la sienne, par groupe de modèles).
import { LOG_WINDOWS, MAX_LOG_SIZE, readingKey } from '../core/quota-log.mjs';

// Dernier relevé lisible d'un journal (texte JSONL) ; une ligne abîmée en fin de fichier est ignorée.
export function lastReading(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].trim()) continue;
    try {
      const o = JSON.parse(lines[i]);
      if (o && typeof o === 'object' && LOG_WINDOWS.some((k) => o[k])) return o;
    } catch { /* ligne abîmée : on remonte */ }
  }
  return undefined;
}

// Nouveau texte du journal avec `r` ajouté, ou undefined si rien n'a changé depuis sa dernière ligne.
export function appendReading(text, r) {
  if (!r || readingKey(lastReading(text)) === readingKey(r)) return undefined;
  const t = String(text ?? '');
  return `${t}${t && !t.endsWith('\n') ? '\n' : ''}${JSON.stringify(r)}\n`;
}

// Ce qu'il faut écrire : undefined si rien n'a changé ; sinon le nouveau texte, et `archive` (l'ancien texte) quand
// l'ajout ferait passer le journal au-delà de MAX_LOG_SIZE : le journal repart alors de la seule nouvelle ligne.
export function updateLog(text, r) {
  const t = String(text ?? '');
  const newText = appendReading(t, r);
  if (newText === undefined) return undefined;
  return newText.length > MAX_LOG_SIZE && t ? { archive: t, text: `${JSON.stringify(r)}\n` } : { text: newText };
}
