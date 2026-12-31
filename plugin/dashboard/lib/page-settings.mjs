// Choice made from the page ("Read Antigravity" switch): only module that reads and writes page-settings.json in the
// data folder. Hand-maintained config.local.json is never written. The folder is passed in: config.mjs imports this
// module.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeAtomic } from './files.mjs';
import { parseAntigravity } from './settings.mjs';

export const PAGE_SETTINGS_FILE = 'page-settings.json';

function decodePageSettings(raw) {
  const { antigravity } = JSON.parse(raw);
  if (antigravity !== undefined) parseAntigravity(antigravity);
  return antigravity;
}

/**
 * Reads the raw `antigravity` choice from `page-settings.json`, or returns undefined if the file is absent.
 * Throws on a corrupt file because treating it as "off" would silently stop collection.
 * @param {string} dir data directory path
 * @returns {{ enabled: boolean } | undefined} stored Antigravity choice, or undefined
 */
export function readPageSettings(dir) {
  try {
    return decodePageSettings(readFileSync(join(dir, PAGE_SETTINGS_FILE), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return undefined;
    throw new Error(
      `${PAGE_SETTINGS_FILE} (data folder) is unreadable: ${e.message}. Turning Antigravity back on in the `
      + 'page Settings repairs it; deleting it is enough to keep it off',
    );
  }
}

export function writePageSettings(dir, enabled) {
  writeAtomic(join(dir, PAGE_SETTINGS_FILE), `${JSON.stringify({ antigravity: { enabled } }, null, 1)}\n`);
}

/**
 * Snapshots `page-settings.json` before a toggle and returns a rollback callback if the update fails before export.
 * A missing or corrupt file is removed on rollback rather than restored corrupt.
 * @param {string} dir data directory path
 * @returns {() => void} rollback function restoring the prior state
 */
export function capturePageSettings(dir) {
  const filePath = join(dir, PAGE_SETTINGS_FILE);
  let raw;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return () => rmSync(filePath, { force: true });
    throw e;
  }
  try {
    decodePageSettings(raw);
  } catch {
    return () => rmSync(filePath, { force: true });
  }
  return () => writeAtomic(filePath, raw);
}
