// Journal des relevés de quota (option quotaLog, désactivée par défaut) : un relevé, son fichier et son archive.
import { isNumber } from './format.mjs';

// Une ligne JSON par changement du % ou de l'heure de remise à zéro de five_hour / seven_day ; aucun appel au modèle.
// Les noms de champs sont lus par un script d'analyse externe : ne pas les changer.
export const LOG_WINDOWS = ['five_hour', 'seven_day'];
const DEFAULT_LOG_PATH = '.claude/sonar/quota-log.jsonl';
// $.fs lit et écrit au plus 4 Mio d'un coup : à 3 Mio, le journal part en archive et repart de zéro.
export const MAX_LOG_SIZE = 3 * 1024 * 1024;

// ISO UTC à la seconde (« 2026-11-01T10:00:00Z ») ; illisible → undefined.
export function isoUtc(x) {
  const ms = typeof x === 'number' ? x : Date.parse(String(x ?? ''));
  return isNumber(ms) ? new Date(Math.round(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z') : undefined;
}

// Relevé à l'instant `now` : { ts, five_hour?, seven_day? } ; undefined si aucune des deux fenêtres n'est lisible.
export function takeReading(quotas, now) {
  const r = { ts: new Date(now).toISOString() };
  for (const kind of LOG_WINDOWS) {
    const q = (quotas ?? []).find((x) => x?.kind === kind && isNumber(x.percentUsed));
    if (!q) continue;
    const resets = isoUtc(q.resetsAt);
    r[kind] = resets ? { pct: q.percentUsed, resets_at: resets } : { pct: q.percentUsed };
  }
  return LOG_WINDOWS.some((k) => r[k]) ? r : undefined;
}

// Ce qui compare deux relevés : les fenêtres, pas l'heure du relevé.
export const readingKey = (r) => (r ? JSON.stringify(LOG_WINDOWS.map((k) => [r[k]?.pct ?? null, r[k]?.resets_at ?? null])) : '');

// Chemin du journal : vide → ~/.claude/sonar/quota-log.jsonl ; « ~/… » sous le dossier personnel ; sinon tel quel.
// undefined si le dossier personnel est inconnu alors qu'il en faut un.
export function resolveLogPath(option, home) {
  const o = String(option ?? '').trim().replace(/\\/g, '/');
  // « / » (dossier personnel à la racine) devient '' : les chemins ci-dessous remettent le « / ».
  const m = home ? String(home).replace(/\\/g, '/').replace(/\/+$/, '') : undefined;
  if (!o) return m !== undefined ? `${m}/${DEFAULT_LOG_PATH}` : undefined;
  if (o === '~' || o.startsWith('~/')) return m !== undefined ? `${m}${o.slice(1)}` : undefined;
  return o;
}

// Le dossier personnel ne sert qu'au chemin par défaut et à « ~/… ».
export const needsHome = (option) => /^$|^~([\\/]|$)/.test(String(option ?? '').trim());

// Archive d'un journal plein : « quota-log.jsonl » → « quota-log.2026-10-27T224200Z.jsonl ».
export function archivePathOf(filePath, now) {
  const date = isoUtc(now).replace(/[:-]/g, '').replace(/^(\d{4})(\d\d)(\d\d)/, '$1-$2-$3');
  const m = /^(.*?)(\.[^./]+)?$/.exec(filePath);
  return `${m[1]}.${date}${m[2] ?? ''}`;
}
