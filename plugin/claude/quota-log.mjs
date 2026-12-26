// Writing of the quota readings log by the Claude mod (Antigravity has its own, per model group).
import { LOG_WINDOWS, MAX_LOG_SIZE, readingKey } from '../core/quota-log.mjs';

// Last readable reading of a log (JSONL text); a damaged line at the end of the file is ignored.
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

// New log text with `r` appended, or undefined if nothing changed since its last line.
export function appendReading(text, r) {
  if (!r || readingKey(lastReading(text)) === readingKey(r)) return undefined;
  const t = String(text ?? '');
  return `${t}${t && !t.endsWith('\n') ? '\n' : ''}${JSON.stringify(r)}\n`;
}

// What to write: undefined if nothing changed; otherwise the new text, and `archive` (the old text) when the append
// would take the log beyond MAX_LOG_SIZE: the log then restarts from the single new line.
export function updateLog(text, r) {
  const t = String(text ?? '');
  const newText = appendReading(t, r);
  if (newText === undefined) return undefined;
  return newText.length > MAX_LOG_SIZE && t ? { archive: t, text: `${JSON.stringify(r)}\n` } : { text: newText };
}
