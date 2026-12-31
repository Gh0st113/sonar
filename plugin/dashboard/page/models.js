// Readable name, symbol, version and color of a model for both sources: derived from its name and never from its
// cost, so they stay stable across periods. DOM-free module, testable directly under Node.
import { tr } from './glossary.js';

/** Code for an omitted model (null in the export): an empty filter means "all models". */
export const UNKNOWN_MODEL = '?';

const SLUG_RE = /^[a-z0-9.]+(?:-[a-z0-9.]+)*$/;
const ACRONYMS = new Set(['gpt', 'oss', 'glm']);

/**
 * Formats a model slug into a readable name ("gemini-4-carbon" -> "Gemini 4 Carbon",
 * "claude-opus-5-5" -> "Claude Opus 5.5"). No hardcoded model list: a new one renders cleanly without an update,
 * and an already formatted name ("Opus 5.6") stays untouched.
 * @param {string | null | undefined} slug raw model identifier or display name
 * @returns {string} formatted model name
 */
export function modelName(slug) {
  if (slug == null || slug === '' || slug === UNKNOWN_MODEL) return tr('modele.inconnu');
  const raw = String(slug);
  if (!SLUG_RE.test(raw)) return raw;
  // Two small numbers in a row form a version; an 8-digit date stays separate
  const withVersion = raw.replace(/(?<=(?:^|-)\d{1,2})-(?=\d{1,2}(?:-|$))/g, '.');
  return withVersion.split('-')
    .map(word => (ACRONYMS.has(word) ? word.toUpperCase() : word.replace(/^./, c => c.toUpperCase())))
    .join(' ');
}

/** Fallback color beyond each family's tints or for an unknown model. */
export const NEUTRAL_COLOR = 'var(--cc-vue-neutre)';

/**
 * Claude Code families: tints written out in full for static analysis of theme.css.
 * A multi-tint family shades its most recent versions (from brightest to most muted).
 */
export const CLAUDE_FAMILIES = Object.freeze([
  { name: 'Opus', symbol: 'Op', tints: ['var(--cc-opus-0)', 'var(--cc-opus-1)', 'var(--cc-opus-2)'] },
  { name: 'Sonnet', symbol: 'So', tints: ['var(--cc-sonnet-0)', 'var(--cc-sonnet-1)', 'var(--cc-sonnet-2)'] },
  { name: 'Haiku', symbol: 'Ha', tints: ['var(--cc-haiku)'] },
  { name: 'Fable', symbol: 'Fa', tints: ['var(--cc-fable)'] },
  { name: 'Mythos', symbol: 'My', tints: ['var(--cc-mythos)'] },
]);

/**
 * Antigravity GPT models: future names are unknown, so the two most recent in history take these tints,
 * the newest taking the brightest; older ones fall back to neutral grey.
 */
const GPT_TINTS = ['var(--cc-vue-g0)', 'var(--cc-vue-g1)'];

/**
 * Antigravity periodic-table entry: `[nameWords, symbol, color]`. Opus and Sonnet reuse Claude Code tints;
 * a variant comes after its family because the last matching entry wins.
 */
const ANTIGRAVITY_ELEMENTS = [
  [['gemini', 'carbon'], 'C', 'var(--cc-vue-f0)'],
  [['gemini', 'helium'], 'He', 'var(--cc-vue-f1)'],
  [['gemini', 'hydrogen'], 'H', 'var(--cc-vue-f2)'],
  [['gemini', 'hydrogen', 'tiered'], 'Ht', 'var(--cc-vue-f3)'],
  [['gemini', 'neon'], 'Ne', 'var(--cc-vue-f4)'],
  [['claude', 'opus'], 'Op', 'var(--cc-opus-0)'],
  [['claude', 'sonnet'], 'So', 'var(--cc-sonnet-0)'],
  [['claude', 'haiku'], 'Ha', NEUTRAL_COLOR],
  [['claude', 'fable'], 'Fa', NEUTRAL_COLOR],
  [['gpt'], 'Gp', GPT_TINTS[0]],
];

const cssVarName = cssVar => /^var\((--[\w-]+)\)$/.exec(cssVar)?.[1];
const extractVariables = colors => [...new Set(
  colors.filter(c => c !== NEUTRAL_COLOR).map(cssVarName).filter(Boolean),
)];
export const CLAUDE_TINTS = extractVariables(CLAUDE_FAMILIES.flatMap(f => f.tints));
export const ANTIGRAVITY_TINTS = extractVariables([...ANTIGRAVITY_ELEMENTS.map(e => e[2]), ...GPT_TINTS]);

const CLAUDE_FAMILIES_BY_NAME = new Map(CLAUDE_FAMILIES.map((family, rank) => [family.name, { ...family, rank }]));

const versionOf = name => /(?<=^| )\d{1,2}(?:\.\d{1,2})?(?= |$)/.exec(name)?.[0] ?? '';
const versionSegments = version => String(version ?? '').split('.').filter(Boolean).map(Number);

/**
 * Compares dotted version strings by integer segment ("5.10" > "5.6", "4" > ""): `Number('5.10')` would equal 5.1.
 * @param {string | number | null | undefined} a first version
 * @param {string | number | null | undefined} b second version
 * @returns {number} negative if `a < b`, positive if `a > b`, 0 if equal
 */
export function compareVersions(a, b) {
  const segA = versionSegments(a);
  const segB = versionSegments(b);
  const max = Math.max(segA.length, segB.length);
  for (let i = 0; i < max; i++) {
    const diff = (segA[i] ?? -1) - (segB[i] ?? -1);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Versions seen per multi-tint family across full history (descending), keeping tints fixed across periods. */
let versionsByFamily = new Map();
/** Known GPT models, newest first. */
let knownGpt = [];

function extractModelNames(input) {
  if (input == null) return [];
  if (typeof input !== 'string' && typeof input[Symbol.iterator] === 'function') return [...input];
  const names = [];
  for (const key of ['modeles', 'heures', 'sessions']) {
    const table = input[key];
    if (table?.status !== 'ok' || !Array.isArray(table.data)) continue;
    for (const row of table.data) {
      if (row?.modele != null) names.push(row.modele);
    }
  }
  return names;
}

const isGpt = model => /^gpt(?:-\S+)?$/.test(model);
/**
 * Extracts a GPT version number: a letter may follow it ("gpt-4o"), which `versionOf` does not match.
 * @param {string} name formatted GPT model name
 * @returns {string} extracted version, or empty string
 */
const gptVersion = name => /^GPT (\d{1,2}(?:\.\d{1,2})?)(?!\d)/.exec(name)?.[1] ?? '';

/**
 * Orders GPT models newest first: on equal versions, shorter name first ("gpt-6" before "gpt-6-mini"),
 * then largest date or size.
 * @param {string} a first GPT slug
 * @param {string} b second GPT slug
 * @returns {number} comparison order
 */
function compareGpt(a, b) {
  const nameA = modelName(a), nameB = modelName(b);
  return compareVersions(gptVersion(nameB), gptVersion(nameA)) || nameA.split(' ').length - nameB.split(' ').length
    || nameB.localeCompare(nameA, undefined, { numeric: true });
}

export function registerKnownModels(input) {
  const collected = new Map();
  const names = extractModelNames(input);
  knownGpt = [...new Set(names.map(String).filter(isGpt))].sort(compareGpt);
  for (const model of names) {
    const text = String(model ?? '');
    if (!text.includes(' ')) continue;
    const family = CLAUDE_FAMILIES_BY_NAME.get(text.split(/[- ]/)[0]);
    if (!family || family.tints.length <= 1) continue;
    if (!collected.has(family.name)) collected.set(family.name, new Set());
    collected.get(family.name).add(versionOf(modelName(model)));
  }
  versionsByFamily = new Map(
    [...collected].map(([name, versions]) => [name, [...versions].sort((a, b) => compareVersions(b, a))]),
  );
}

/**
 * Resolves symbol, version, color and rank for a Claude family: most recent versions of a multi-tint family
 * take its shades, and older ones fall back to neutral grey.
 * @param {{ name: string, symbol: string, tints: string[], rank: number }} family Claude family descriptor
 * @param {string} version model version string
 * @returns {{ symbol: string, version: string, color: string, rank: number }} element descriptor
 */
function claudeFamilyElement(family, version) {
  if (family.tints.length === 1) {
    return { symbol: family.symbol, version, color: family.tints[0], rank: family.rank };
  }
  const versions = versionsByFamily.get(family.name) ?? [];
  const index = versions.length ? versions.indexOf(version) : 0;
  const color = index >= 0 && index < family.tints.length ? family.tints[index] : NEUTRAL_COLOR;
  return { symbol: family.symbol, version, color, rank: family.rank };
}

function gptColor(slug) {
  const index = knownGpt.length ? knownGpt.indexOf(slug) : 0;
  return GPT_TINTS[index] ?? NEUTRAL_COLOR;
}

function unknownElement(slug, name, version, rank) {
  const letters = slug === UNKNOWN_MODEL ? '' : name.replace(/[^\p{L}]/gu, '').slice(0, 2);
  const symbol = letters ? letters[0].toUpperCase() + letters.slice(1).toLowerCase() : UNKNOWN_MODEL;
  return { symbol, version, color: NEUTRAL_COLOR, rank };
}

export function modelElement(slug) {
  const text = String(slug ?? ''), name = modelName(slug);
  const version = versionOf(name);
  const words = text.split(/[- ]/);
  if (text.includes(' ')) {
    const family = CLAUDE_FAMILIES_BY_NAME.get(words[0]);
    if (family) return claudeFamilyElement(family, version);
    return unknownElement(slug, name, version, CLAUDE_FAMILIES.length);
  }
  const rank = ANTIGRAVITY_ELEMENTS.findLastIndex(([[first, ...rest]]) => (
    words[0] === first && rest.every(word => words.includes(word))
  ));
  if (rank >= 0) {
    return {
      symbol: ANTIGRAVITY_ELEMENTS[rank][1],
      version,
      color: isGpt(text) ? gptColor(text) : ANTIGRAVITY_ELEMENTS[rank][2],
      rank,
    };
  }
  return unknownElement(slug, name, version, ANTIGRAVITY_ELEMENTS.length);
}

/**
 * Compares two model identifiers by family rank, then newest version first within a family.
 * @param {string} a first model identifier
 * @param {string} b second model identifier
 * @returns {number} comparison order
 */
export function compareModels(a, b) {
  const ea = modelElement(a), eb = modelElement(b);
  return ea.rank - eb.rank || compareVersions(eb.version, ea.version)
    || modelName(a).localeCompare(modelName(b), undefined, { numeric: true });
}

/**
 * Builds chart legend entries (one per color). Versions sharing a color merge under their common words
 * ("Sonnet"); in neutral grey, each model keeps its own entry.
 * @param {string[]} models ordered model identifiers
 * @returns {Array<{ color: string, name: string }>} legend items
 */
export function modelLegend(models) {
  const byColor = Map.groupBy(models, m => {
    const { color } = modelElement(m);
    return color === NEUTRAL_COLOR ? m : color;
  });
  return [...byColor.values()].map(group => {
    const names = group.map(m => modelName(m).split(' '));
    const common = names[0].filter(word => names.every(other => other.includes(word)));
    return { color: modelElement(group[0]).color, name: common.join(' ') || modelName(group[0]) };
  });
}
