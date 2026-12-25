// État et durée de vie du cache de la conversation.
import { H, isNumber } from './format.mjs';

export const TTL = { '5m': 5 * 60_000, '1h': H };
const TTL_MIN = TTL['5m'];
const TTL_MAX = TTL['1h'];

// Cache de la conversation principale d'après sa dernière requête { at, read, written, fresh, model }.
// ttlMs inconnu (undefined) : chaud sûr pendant 5 min, incertain jusqu'à 1 h, froid ensuite.
// Froid aussi si le modèle a changé depuis (un autre modèle n'a pas ce cache).
// `approx` (heure seule, sans usage : fiche de Claude Desktop) : pas de taux ni de « rien ».
export function cacheState(last, ttlMs, now, currentModel) {
  if (!last || !isNumber(last.at)) return undefined;
  const read = last.read ?? 0;
  const written = last.written ?? 0;
  const total = read + written + (last.fresh ?? 0);
  if (read + written === 0 && !last.approx) return { state: 'none' };
  const hitRate = total > 0 ? read / total : undefined;
  if (currentModel && last.model && currentModel !== last.model) return { state: 'cold', otherModel: true };
  const age = now - last.at;
  if (isNumber(ttlMs)) return age < ttlMs ? { state: 'warm', expiresAt: last.at + ttlMs, hitRate } : { state: 'cold' };
  if (age < TTL_MIN) return { state: 'warm', expiresAt: last.at + TTL_MIN, hitRate, atLeast: true };
  return age < TTL_MAX ? { state: 'uncertain' } : { state: 'cold' };
}

// Durée de vie du cache déduite de deux requêtes successives du même modèle :
// une lecture après plus de 6 min d'écart prouve 1 h ; une réécriture complète entre 6 et 60 min fait pencher pour 5 min.
export function inferTtl(before, after) {
  // Une heure estimée (fiche de Claude Desktop) ne prouve rien.
  if (!before || !after || !isNumber(before.at) || !isNumber(after.at) || before.approx || after.approx) return undefined;
  if (before.model && after.model && before.model !== after.model) return undefined;
  const gap = after.at - before.at;
  // Au-delà d'une heure, plus aucun cache ne tient : l'écart ne prouve rien.
  if (gap <= 6 * 60_000 || gap >= H) return undefined;
  if ((after.read ?? 0) > 0) return '1h';
  if ((after.written ?? 0) > 0 && (before.read ?? 0) + (before.written ?? 0) > 0) return '5m';
  return undefined;
}
