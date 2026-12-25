// Journal local d'une session Claude Code, et sa fiche chez Claude Desktop.
import { isNumber } from '../core/format.mjs';

// Nom du dossier que Claude Code donne à un projet sous projects/ : son chemin, chaque caractère hors [A-Za-z0-9]
// remplacé par « - » (C:\Code\projet-a → C--Code-projet-a ; /home/moi/sonar → -home-moi-sonar).
export const projectFolder = (cwd) => (typeof cwd === 'string' && cwd ? cwd.replace(/[^A-Za-z0-9]/g, '-') : undefined);

// ——— Cache d'une session ouverte avant le mod (reprise, appli relancée) : le journal local de la session ———
// Claude Code écrit chaque session dans ~/.claude/projects/<dossier>/<id de session>.jsonl, une ligne JSON par
// événement. On y lit, depuis la fin, la dernière réponse du fil principal (`assistant`, hors sous-agents) et son usage :
// le même { at, read, written, fresh, model } que turn.step donne. Aucun appel au modèle.
// Une compaction plus récente (`compact_boundary`) : l'ancien cache ne sert plus, rien.
// `at` : le cache court depuis l'ENVOI de la requête. Sa ligne `api-request` (reliée par `requestRef`) en donne l'heure ;
// sans elle, la 1re ligne de la réponse (l'appli écrit un bloc par ligne, des résultats d'outils s'intercalent) moins
// SEND_MARGIN_MS : la réponse arrive de quelques secondes à une minute après l'envoi (relevé du 05/11).
// `ttl` : la durée que la réponse a écrite, si elle en a écrit (« ephemeral_1h » ou 5 min).
// $.fs lit au plus 4 Mio d'un coup : au-delà, le mod ne lit pas (MAX_SESSION_SIZE).
export const MAX_SESSION_SIZE = 4 * 1024 * 1024;
export const SEND_MARGIN_MS = 60_000;
// Après la réponse, on remonte encore au plus ce nombre de lignes pour trouver sa requête.
const REQUEST_LOOKBACK = 2000;
export function findLastResponse(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const parseLine = (l) => {
    try { return JSON.parse(l); } catch { return undefined; }
  };
  let r;
  let id;
  let ref;
  let start;
  let sentAt;
  let end; // indice de la ligne où les blocs de la réponse sont épuisés
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (r === undefined) {
      // Tri grossier avant JSON.parse : la plupart des lignes ne sont pas des réponses.
      if (l.includes('"compact_boundary"') && parseLine(l)?.subtype === 'compact_boundary') return undefined;
      if (!l.includes('"type":"assistant"')) continue;
      const o = parseLine(l);
      const u = o?.type === 'assistant' && !o.isSidechain ? o.message?.usage : undefined;
      const at = Date.parse(o?.timestamp);
      if (!u || !isNumber(at) || o.message.model === '<synthetic>') continue;
      id = o.message.id;
      ref = typeof o.requestRef === 'string' ? o.requestRef : undefined;
      start = at;
      r = { read: u.cache_read_input_tokens ?? 0, written: u.cache_creation_input_tokens ?? 0, fresh: u.input_tokens ?? 0 };
      if (typeof o.message.model === 'string') r.model = o.message.model;
      const cc = u.cache_creation ?? {};
      r.ttl = cc.ephemeral_1h_input_tokens > 0 ? '1h' : cc.ephemeral_5m_input_tokens > 0 ? '5m' : undefined;
      if (id === undefined) end = i;
      continue;
    }
    if (end !== undefined && (!ref || end - i > REQUEST_LOOKBACK)) break;
    if (ref && l.includes('"api-request"') && l.includes(ref)) {
      const o = parseLine(l);
      const at = Date.parse(o?.timestamp);
      if (o?.type === 'api-request' && o.id === ref && isNumber(at)) {
        sentAt = at;
        break;
      }
    }
    // Les autres blocs de la même réponse, plus haut ; une ligne `user` (résultat d'outil) peut s'intercaler.
    if (end === undefined && l.includes('"type":"assistant"')) {
      const o = parseLine(l);
      if (o?.type !== 'assistant' || o.isSidechain) continue;
      if (o.message?.id !== id) {
        end = i;
        continue;
      }
      const at = Date.parse(o.timestamp);
      if (isNumber(at) && at < start) start = at;
    }
  }
  if (!r) return undefined;
  const { ttl, ...rest } = r;
  // L'envoi ne peut pas suivre la réponse : une heure de requête incohérente est ignorée.
  const at = sentAt !== undefined && sentAt <= start ? sentAt : start - SEND_MARGIN_MS;
  const response = { at, ...rest };
  return ttl ? { response, ttl } : { response };
}

// Journal trop gros ou introuvable : la fiche que Claude Desktop garde pour la session (quelques Ko, JSON) donne
// `lastActivityAt`, l'heure de la dernière activité (en ms ; à quelques secondes de la fin de la dernière réponse
// pour la plupart des sessions, relevé du 05/11 ; ouvrir une session ne la change pas). Ni usage ni durée du cache :
// réponse `approx`, l'envoi estimé comme plus haut (SEND_MARGIN_MS). Le modèle de la fiche n'est pas repris : ce peut
// être un alias (« opus »), qui ferait croire à un autre modèle. Fiche d'une autre session, heure absente ou à venir : rien.
export function recordResponse(text, id, now) {
  let o;
  try {
    o = JSON.parse(text);
  } catch {
    return undefined;
  }
  const t = o?.lastActivityAt;
  // Aucun tour terminé (ou compteur absent) : peut-être aucune réponse, donc aucun cache.
  if (o?.cliSessionId !== id || !isNumber(t) || t > now || !(o.completedTurns > 0)) return undefined;
  return { at: t - SEND_MARGIN_MS, read: 0, written: 0, fresh: 0, approx: true };
}
