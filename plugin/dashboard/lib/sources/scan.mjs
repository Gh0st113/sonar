// Shared across all log sources (#64): list .jsonl files in a directory, re-read only those that changed, and store
// a counter in an archive Map. Nothing here knows any tool's log format.
import { readdirSync, statSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';

// All .jsonl files under dir, including subdirectories (symlinks ignored: avoids broken links and loops)
export function listFiles(dir) {
  const out = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    console.error(`WARNING: unreadable log directory, skipped: ${dir} (${e.message})`);
    return out;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(p));
    else if (entry.isFile() && entry.name.endsWith('.jsonl')) out.push(p);
    else if (!entry.isFile() && !entry.isDirectory()) {
      // Some filesystems leave Dirent type unknown: use lstatSync without following symlinks
      try {
        const info = lstatSync(p);
        if (info.isSymbolicLink()) continue;
        if (info.isDirectory()) out.push(...listFiles(p));
        else if (info.isFile() && entry.name.endsWith('.jsonl')) out.push(p);
      } catch { /* entry vanished between readdir and lstat */ }
    }
  }
  return out;
}

export function sameObject(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every(k => Object.hasOwn(b, k) && sameObject(a[k], b[k]));
}

// Store value under key; return true if the Map changed (otherwise the archive does not need to be rewritten)
export function recordEntry(map, key, value) {
  const previous = map.get(key);
  if (previous !== undefined && sameObject(previous, value)) return false;
  map.set(key, value);
  return true;
}

// Race guard: a file modified within +/-2 s of now may still be being written, so we do not cache its fingerprint
// (taille + mtimeMs) and re-read it on the next run.
const HOT_MARGIN_MS = 2000;

// Scan files: [{ f, ... }], skipping those whose taille and mtimeMs have not changed (unless full).
// index: archive Map, path -> { taille, mtimeMs, lignes, illisibles }, maintained here.
// readFile(entry) reads one log, records its counters, and returns { lines, unreadable, modified }.
export async function scanFiles(files, index, readFile, { full = false, now = Date.now() } = {}) {
  let lines = 0;
  let unreadable = 0;
  let failedFiles = 0;
  let rereadFiles = 0;
  let modified = false;
  const seenKeys = new Set();
  for (const entry of files) {
    const key = resolve(entry.f);
    seenKeys.add(key);
    try {
      const st = statSync(entry.f);
      const meta = index.get(key);
      const hot = st.mtimeMs >= now - HOT_MARGIN_MS && st.mtimeMs <= now + HOT_MARGIN_MS;
      if (!full && !hot && st.isFile() && meta && meta.taille === st.size && meta.mtimeMs === st.mtimeMs) {
        lines += meta.lignes;
        unreadable += meta.illisibles;
        continue;
      }
      const res = await readFile(entry);
      rereadFiles++;
      lines += res.lines;
      unreadable += res.unreadable;
      if (res.modified) modified = true;
      if (hot) {
        if (index.delete(key)) modified = true;
      } else if (recordEntry(index, key, {
        taille: st.size, mtimeMs: st.mtimeMs, lignes: res.lines, illisibles: res.unreadable,
      })) {
        modified = true;
      }
    } catch (e) {
      // A log deleted mid-run (30-day cleanup) or unreadable must not block the archive
      if (index.delete(key)) modified = true;
      failedFiles++;
      console.error(`WARNING: unreadable log, skipped: ${entry.f} (${e.message})`);
    }
  }
  // Purge index entries for logs absent on this run (already-archived counters are never deleted)
  for (const key of [...index.keys()]) {
    if (!seenKeys.has(key)) {
      index.delete(key);
      modified = true;
    }
  }
  return { lines, unreadable, failedFiles, modified, rereadFiles };
}
