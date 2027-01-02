// Writing of the quota readings log by the Claude plugin (Antigravity has its own, per model group).
import { isNumber } from '../core/format.mjs';
import { LOG_WINDOWS, MAX_LOG_SIZE, readingKey } from '../core/quota-log.mjs';

/**
 * Last readable reading of a log (JSONL text); a damaged line at the end of the file is ignored.
 * @param {string | undefined} text log text (JSONL)
 * @returns {{ ts: string, five_hour?: object, seven_day?: object } | undefined} last reading, undefined if none
 */
export function lastReading(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].trim()) continue;
    try {
      const o = JSON.parse(lines[i]);
      if (o && typeof o === 'object' && LOG_WINDOWS.some((k) => o[k])) return o;
    } catch { /* damaged line: keep going up */ }
  }
  return undefined;
}

/**
 * Last entries of a log (JSONL text) for the history sparkline, oldest first: read backward, damaged lines and
 * lines without a readable window are skipped, at most `limit` entries (the log can hold months of readings).
 * @param {string | undefined} text log text (JSONL)
 * @param {number} [limit] maximum number of entries
 * @returns {Array<object>} the entries, oldest first
 */
export function historyEntries(text, limit = 40) {
  const lines = String(text ?? '').split(/\r?\n/);
  const entries = [];
  for (let i = lines.length - 1; i >= 0 && entries.length < limit; i--) {
    if (!lines[i].trim()) continue;
    try {
      const o = JSON.parse(lines[i]);
      if (o && typeof o === 'object' && o.ts && LOG_WINDOWS.some((k) => isNumber(o[k]?.pct))) entries.unshift(o);
    } catch { /* damaged line: skip */ }
  }
  return entries;
}

/**
 * New log text with `r` appended, or undefined if nothing changed since its last line.
 * @param {string | undefined} text current log text
 * @param {object | undefined} r reading to append
 * @returns {string | undefined} new log text, undefined if nothing changed
 */
export function appendReading(text, r) {
  if (!r || readingKey(lastReading(text)) === readingKey(r)) return undefined;
  const t = String(text ?? '');
  return `${t}${t && !t.endsWith('\n') ? '\n' : ''}${JSON.stringify(r)}\n`;
}

/**
 * What to write: undefined if nothing changed; otherwise the new text, and `archive` (the old text) when the append
 * would take the log beyond MAX_LOG_SIZE: the log then restarts from the single new line.
 * @param {string | undefined} text current log text
 * @param {object | undefined} r reading to append
 * @returns {{ text: string, archive?: string } | undefined} what to write, undefined if nothing changed
 */
export function updateLog(text, r) {
  const t = String(text ?? '');
  const newText = appendReading(t, r);
  if (newText === undefined) return undefined;
  return newText.length > MAX_LOG_SIZE && t ? { archive: t, text: `${JSON.stringify(r)}\n` } : { text: newText };
}
