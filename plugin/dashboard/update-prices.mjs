// Generates tarifs.json from the official Pricing page (13/11): node update-prices.mjs [--page file.md]
// Run manually when a model launches or changes price; aggregate.mjs then reads tarifs.json (no network on update).
// Reads the "Model pricing" section table, identifying columns by header (not by position).
// Writes [input, output, cache read] per model (same shape as BUILTIN_PRICES in lib/prices.mjs) and
// "prompts over N tokens" tiers.
// On any doubt (unknown column, unreadable price, duplicate, unrecognized tier, cache write outside 1.25x / 2x,
// computed by lib/prices.mjs): error, exit code 1, and the old tarifs.json stays untouched.
import { readFileSync, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join, dirname, resolve, relative, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { chooseBase, sonarRoot, refuseInsideRepo } from './lib/settings.mjs';
import { writeAtomic, realRelative } from './lib/files.mjs';
import { isValidPrice, isValidTier } from './lib/prices.mjs';

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

const HELP = `Usage: conso-tokens prices [--page <file>]

  --page <file>  read a local copy of the Pricing page instead of fetching it
  --help, -h     show this help`;

export function parsePricesOptions(argv) {
  let page = null;
  let pageSeen = false;
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { help = true; continue; }
    if (a === '--page') {
      if (pageSeen) throw new Error('--page can only be specified once');
      const val = argv[++i];
      if (!val || val.startsWith('-')) throw new Error('--page: missing file');
      page = val;
      pageSeen = true;
      continue;
    }
    throw new Error(`unknown option "${a}"`);
  }
  return { page, help };
}

const PAGE_URL = 'https://platform.claude.com/docs/en/about-claude/pricing.md';
export const DOWNLOAD_TIMEOUT_MS = 15_000;
const COLUMNS = {
  input: /^base input/i, write5m: /^5m cache write/i, write1h: /^1h cache write/i,
  read: /^cache hits/i, output: /^output/i,
};

const clean = c => c.replace(/<sup>.*?<\/sup>/gi, '').replace(/<[^>]*>/g, '').replace(/\*\*/g, '').trim();

export function parsePrices(md) {
  const start = md.indexOf('## Model pricing');
  if (start < 0) throw new Error('section "Model pricing" not found');
  const end = md.indexOf('\n## ', start + 5);
  const lines = md.slice(start, end < 0 ? undefined : end)
    .split('\n').map(l => l.trim()).filter(l => l.startsWith('|'));
  const cells = l => l.replace(/^\||\|$/g, '').split('|').map(clean);
  if (lines.length < 3) throw new Error('table "Model pricing" not found');
  // Header: 1st column = model, then each expected column exactly once
  const header = cells(lines[0]), pos = {};
  if (!/^model$/i.test(header[0])) throw new Error(`1st column "${header[0]}" instead of "Model"`);
  header.slice(1).forEach((h, i) => {
    const k = Object.keys(COLUMNS).find(key => COLUMNS[key].test(h));
    if (!k) throw new Error(`unknown column: "${h}"`);
    if (k in pos) throw new Error(`duplicate column: "${h}"`);
    pos[k] = i + 1;
  });
  for (const k of Object.keys(COLUMNS)) if (!(k in pos)) throw new Error(`missing column: ${k}`);
  const parsePrice = c => { const m = c.match(/^\$\s*([\d.]+)\s*\/\s*MTok/i); return m ? Number(m[1]) : NaN; };
  const prices = {}, tiers = {}, bases = new Set();
  for (const l of lines.slice(2)) { // line 1 = separator ":---"
    const cols = cells(l);
    if (cols.length !== header.length) {
      throw new Error(`row has ${cols.length} columns instead of ${header.length}: ${cols[0]}`);
    }
    const p = Object.fromEntries(Object.entries(pos).map(([k, i]) => [k, parsePrice(cols[i])]));
    if (!Object.values(p).every(v => Number.isFinite(v) && v >= 0)) throw new Error(`unreadable price: ${cols[0]}`);
    if (Math.abs(p.write5m - 1.25 * p.input) > 1e-9 || Math.abs(p.write1h - 2 * p.input) > 1e-9) {
      throw new Error(
        `${cols[0]}: cache write ${p.write5m} / ${p.write1h} != 1.25x / 2x input ${p.input} `
        + '(lib/prices.mjs cannot compute it)',
      );
    }
    // "Claude Haiku 5.5 (for prompts over 100,000 tokens)" -> tier; "(retired...)", "([limited...])" -> stripped
    const name = cols[0].replace(/^Claude\s+/, '').replace(/\s*\(.*$/, '').trim();
    if (!/^[A-Z][a-z]+ \d+(\.\d+)?$/.test(name)) throw new Error(`unexpected model name: "${cols[0]}"`);
    const paren = cols[0].match(/\(([^)]*prompts?[^)]*)\)/i)?.[1];
    const rate = [p.input, p.output, p.read];
    if (paren && /\bover\b/i.test(paren)) {
      const m = paren.match(/over ([\d,]+) tokens/i);
      if (!m) throw new Error(`unrecognized tier: "${cols[0]}"`);
      if (tiers[name]) throw new Error(`two tiers for ${name}`);
      // On-disk tarifs.json tier schema uses French keys: seuil, tarif
      tiers[name] = { seuil: Number(m[1].replaceAll(',', '')), tarif: rate };
    } else if (paren && !/\bup to\b/i.test(paren)) {
      throw new Error(`unrecognized prompts note: "${cols[0]}"`);
    } else {
      if (bases.has(name)) throw new Error(`duplicate model: ${name}`);
      bases.add(name);
      prices[name] = rate;
    }
  }
  for (const m of Object.keys(tiers)) if (!prices[m]) throw new Error(`tier without base price: ${m}`);
  if (Object.keys(prices).length < 5) {
    throw new Error(`only ${Object.keys(prices).length} models read: page format changed?`);
  }
  return { prices, tiers };
}

export async function downloadPage(
  url = PAGE_URL,
  { timeoutMs = DOWNLOAD_TIMEOUT_MS, fetcher = fetch } = {},
) {
  try {
    const r = await fetcher(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`Pricing page: HTTP ${r.status}`);
    return await r.text();
  } catch (e) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
      throw new Error(`download timed out (${timeoutMs} ms) for the Pricing page`);
    }
    throw e;
  }
}

function readLocalPage(filePath) {
  try { return readFileSync(filePath, 'utf8'); }
  catch (e) {
    if (e?.code === 'ENOENT') throw new Error(`file not found: ${filePath}`);
    throw e;
  }
}

export async function updatePrices({
  page = null,
  dir,
  bundled = null,
  url = PAGE_URL,
  timeoutMs = DOWNLOAD_TIMEOUT_MS,
  fetcher = fetch,
} = {}) {
  const output = join(dir, 'tarifs.json');
  const text = page ? readLocalPage(page) : await downloadPage(url, { timeoutMs, fetcher });
  const { prices, tiers } = parsePrices(text);
  // Model removed from the page: keep its base price and tier (otherwise its history would drop to $0 or the low
  // tier), reading both from the same previous file so output prices and bundled tiers are never mixed.
  let prevPrices = {};
  let prevTiers = {};
  for (const f of [...new Set([output, bundled].filter(Boolean))]) {
    try {
      const parsed = JSON.parse(readFileSync(f, 'utf8'));
      if (!isObject(parsed)) continue;
      prevPrices = isObject(parsed.tarifs) ? parsed.tarifs : {};
      prevTiers = isObject(parsed.paliers) ? parsed.paliers : {};
      break;
    } catch {}
  }
  const removed = Object.keys(prevPrices).filter(m => !prices[m] && isValidPrice(prevPrices[m]));
  for (const m of removed) {
    prices[m] = [...prevPrices[m]];
    if (isValidTier(prevTiers[m])) {
      tiers[m] = { seuil: prevTiers[m].seuil, tarif: [...prevTiers[m].tarif] };
    }
  }
  mkdirSync(dir, { recursive: true });
  // On-disk tarifs.json format preserved: source, luLe, tarifs, paliers
  const content = JSON.stringify({
    source: url, luLe: new Date().toISOString(), tarifs: prices, paliers: tiers,
  }, null, 1);
  writeAtomic(output, content);
  return { output, prices, tiers, removed };
}

/**
 * Checks whether this module is being executed directly rather than imported.
 * @param {string} url module `import.meta.url`
 * @returns {boolean} true if run as the main script
 */
function isMainScript(url) {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url)); }
  catch { return resolve(process.argv[1]) === fileURLToPath(url); }
}

if (isMainScript(import.meta.url)) {
  let opts;
  try { opts = parsePricesOptions(process.argv.slice(2)); }
  catch (e) { console.error(`conso-tokens prices: ${e.message}\n\n${HELP}`); process.exit(2); }
  if (opts.help) { console.log(HELP); process.exit(0); }

  try {
    // Writes to the base folder (issue #19: never inside the installed package). Without config.mjs:
    // updating prices does not depend on config.local.json and does not create the data directory.
    const here = dirname(fileURLToPath(import.meta.url));
    const { mode, base, forced } = chooseBase({
      here, exists: existsSync, env: process.env, home: homedir(), join,
    });
    const dir = resolve(base);
    const bundled = join(here, 'tarifs.json');
    const rel = relative(here, dir);
    const root = sonarRoot({ here, exists: existsSync, join });
    if (root !== null) {
      const refusal = refuseInsideRepo({
        root, here, path: dir, relative: realRelative, settings: true,
        source: forced ? 'CONSO_TOKENS_DIR' : 'settings directory',
      });
      if (refusal) throw new Error(refusal);
    } else if (mode === 'package' && !rel.startsWith('..') && !isAbsolute(rel)) {
      throw new Error(
        `CONSO_TOKENS_DIR (${dir}) is inside the installed package folder (${here}): `
        + 'an update would wipe it.',
      );
    }
    const { output, prices, tiers, removed } = await updatePrices({ page: opts.page, dir, bundled });
    console.log(`${Object.keys(prices).length} models, ${Object.keys(tiers).length} tier(s) -> ${output}`);
    console.log(Object.entries(prices).map(([m, [i, o, r]]) => `  ${m}: ${i} / ${o} / ${r}`).join('\n'));
    if (removed.length) console.log(`Info: absent from page, kept previous price: ${removed.join(', ')}`);
  } catch (e) {
    console.error(`conso-tokens prices: ${e.message}`);
    process.exit(1);
  }
}
