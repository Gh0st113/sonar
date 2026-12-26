// Local log of a Claude Code session, and its record at Claude Desktop.
import { isNumber } from '../core/format.mjs';

/**
 * Name of the folder Claude Code gives a project under projects/: its path, each character outside [A-Za-z0-9]
 * replaced by "-" (C:\Code\projet-a → C--Code-projet-a; /home/moi/sonar → -home-moi-sonar).
 * @param {string | undefined} cwd current working directory
 * @returns {string | undefined} folder name, undefined without a usable path
 */
export const projectFolder = (cwd) => (typeof cwd === 'string' && cwd ? cwd.replace(/[^A-Za-z0-9]/g, '-') : undefined);

// ——— Cache of a session opened before the plugin (resume, app relaunched): the session's local log ———
/** $.fs reads at most 4 MiB at once: beyond, the plugin does not read. */
export const MAX_SESSION_SIZE = 4 * 1024 * 1024;
/** Send-to-answer margin in ms, subtracted from the answer's start when the send time is unknown. */
export const SEND_MARGIN_MS = 60_000;
/** After the answer, we go back up at most this many lines to find its request. */
const REQUEST_LOOKBACK = 2000;
/**
 * Last answer of the main thread (`assistant`, outside subagents) of a session log, read from the end with its
 * usage: the same { at, read, written, fresh, model } that turn.step gives. Claude Code writes each session in
 * ~/.claude/projects/<folder>/<session id>.jsonl, one JSON line per event; no call to the model. A more recent
 * compaction (`compact_boundary`): the old cache is no longer useful, nothing. `at` runs from the request's SEND:
 * its `api-request` line (linked by `requestRef`) gives the time; without it, the 1st line of the answer (the app
 * writes one block per line, tool results interleave) minus SEND_MARGIN_MS, the answer arriving a few seconds to a
 * minute after the send. `ttl`: the lifetime the answer wrote, if it wrote one ("ephemeral_1h" or 5 min).
 * @param {string | undefined} text log text (JSONL)
 * @returns {{ response: { at: number, read: number, written: number, fresh: number, model?: string }, ttl?: '5m' | '1h' } | undefined} the answer and its cache lifetime, undefined if none
 */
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
  let end; // index of the line where the answer's blocks are exhausted
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (r === undefined) {
      // Rough filter before JSON.parse: most lines are not answers.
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
    // The other blocks of the same answer, higher up; a `user` line (tool result) can interleave.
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
  // The send cannot follow the answer: an inconsistent request time is ignored.
  const at = sentAt !== undefined && sentAt <= start ? sentAt : start - SEND_MARGIN_MS;
  const response = { at, ...rest };
  return ttl ? { response, ttl } : { response };
}

/**
 * Log too big or not found: the record Claude Desktop keeps for the session (a few KB, JSON) gives `lastActivityAt`,
 * the time of the last activity in ms (within seconds of the last answer's end for most sessions; opening a session
 * does not change it). Neither usage nor cache lifetime: `approx` answer, the send estimated as above
 * (SEND_MARGIN_MS). The record's model is not taken back: it can be an alias ("opus"), which would make believe
 * another model. Record of another session, absent or future time: nothing.
 * @param {string} text record text (JSON)
 * @param {string} id session id the record must match
 * @param {number} now current time, in ms
 * @returns {{ at: number, read: number, written: number, fresh: number, approx: boolean } | undefined} approximate answer, undefined if none
 */
export function recordResponse(text, id, now) {
  let o;
  try {
    o = JSON.parse(text);
  } catch {
    return undefined;
  }
  const t = o?.lastActivityAt;
  // No finished turn (or counter absent): maybe no answer, so no cache.
  if (o?.cliSessionId !== id || !isNumber(t) || t > now || !(o.completedTurns > 0)) return undefined;
  return { at: t - SEND_MARGIN_MS, read: 0, written: 0, fresh: 0, approx: true };
}
