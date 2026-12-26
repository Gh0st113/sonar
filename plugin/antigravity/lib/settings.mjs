// Checks on values that come from outside sonar: tool arguments (from the model or the panel) and the quota log path.
// Pure functions, no I/O.

const typeOf = (v) => (v === null ? 'null' : typeof v);

/**
 * Where sonar may append quota readings: '' (default path), `~/…` or an absolute path, ending in .jsonl.
 * Relative paths would land in whatever repository the CLI status line runs in; `//host/…` opens a network connection.
 * On Windows `/q.jsonl` depends on the current drive, and a second `:` names a hidden stream of another file.
 * @param {*} value candidate quota log path
 * @param {string} [platform] platform to validate against, defaults to process.platform
 * @returns {boolean} true when sonar may append to this path
 */
export function isSafeLogPath(value, platform = process.platform) {
  const s = String(value ?? '').trim();
  if (!s) return true;
  if (/^[\\/]{2}/.test(s) || s.includes('\0') || !/\.jsonl$/i.test(s)) return false;
  if (platform !== 'win32') return /^(~[\\/]|\/)/.test(s);
  return /^(~|[a-z]:)[\\/][^:]*$/i.test(s);
}

/**
 * Applies a tool's declared inputSchema, which MCP hosts do not enforce: { values } with only the declared keys, or
 * { bad } naming the first refused argument. null counts as absent unless the schema accepts it.
 * @param {{ properties: Object }} schema declared inputSchema of the tool
 * @param {*} args arguments received from the MCP host
 * @returns {{ values: Object } | { bad: string }} the declared values, or the name of the first refused argument
 */
export function checkArguments(schema, args) {
  if (args === undefined || args === null) return { values: {} };
  if (typeof args !== 'object' || Array.isArray(args)) return { bad: 'arguments' };
  const values = {};
  for (const [key, rule] of Object.entries(schema.properties)) {
    const v = Object.hasOwn(args, key) ? args[key] : undefined;
    const types = [rule.type].flat();
    if (v === undefined || (v === null && !types.includes('null'))) continue;
    const ok = types.includes(typeOf(v))
      && (!rule.enum || v === null || rule.enum.includes(v))
      && (typeof v !== 'number' || (v >= (rule.minimum ?? -Infinity) && v <= (rule.maximum ?? Infinity)))
      && (key !== 'quotaLogPath' || isSafeLogPath(v));
    if (!ok) return { bad: key };
    values[key] = v;
  }
  return { values };
}
