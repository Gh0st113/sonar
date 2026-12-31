// Antigravity aggregation and tables (#130), kept separate from Claude Code and never summed with it: donnees.json
// and its tables never depend on it. No cap calculation here; quotas come from quotas-antigravity.mjs. Pure: no disk
// access.
import { BUCKETS, bucketOf } from './aggregates.mjs';
import { priceReply, GEMINI_SOURCE } from './prices-antigravity.mjs';
import { parisHour, parisDay } from './time.mjs';

const TOKENS = ['entree', 'ecritureCache', 'lectureCache', 'sortie'];
/** Counter fields; `reflexion` is kept separate because nothing confirms whether `sortie` already includes it. */
export const COUNTERS = [...TOKENS, 'reflexion'];
export const TYPE_COSTS = ['coutEntree', 'coutEcriture', 'coutLecture', 'coutSortie'];
const COSTS = ['cout', ...TYPE_COSTS];
/** Replies by sent context size, as for Claude Code; `sansContexte` = unknown size. */
export const SIZES = [...BUCKETS, 'sansContexte'];
/** Required reply fields: missing any of these underestimates cost. */
const REQUIRED = ['entree', 'lectureCache', 'sortie'];
const CONTEXT_FIELDS = ['entree', 'ecritureCache', 'lectureCache'];
/**
 * Checks whether a priced reply has a cache-write count without a known price (e.g. Helium from 2027-01-12).
 * @param {Object} r priced reply
 * @returns {boolean} true if the reply has an unpriced cache write
 */
const unpricedWrite = r => r.unpriced === false && r.ecritureCache != null && r.coutEcriture === null;

/**
 * Adds a nullable counter where null means "not provided": stays null until at least one value is known (`null + 5`
 * is 5, while `null + null` stays null rather than 0, which would mean "zero tokens").
 * @param {number | null} sum running sum
 * @param {number | null | undefined} value value to add
 * @returns {number | null} updated sum
 */
const addNullable = (sum, value) => (value == null ? sum : (sum ?? 0) + value);
export const tokensOf = (v, fields = TOKENS) => fields.reduce((sum, field) => addNullable(sum, v[field]), null);

/**
 * Computes sent context size, or null when either `entree` or `lectureCache` is missing (summing the rest would
 * underestimate size). Missing cache writes never disqualify a reply.
 * @param {Object} reply reply counters
 * @returns {number | null} sent context tokens, or null if unknown
 */
const contextOf = reply => (
  reply.entree == null || reply.lectureCache == null ? null : tokensOf(reply, CONTEXT_FIELDS)
);
function sizeOf(reply) {
  const context = contextOf(reply);
  return context === null ? 'sansContexte' : BUCKETS[bucketOf(context)];
}

const empty = () => ({
  appels: 0, ...Object.fromEntries([...COUNTERS, ...COSTS].map(field => [field, null])),
  ...Object.fromEntries(SIZES.map(size => [size, 0])),
  coutSuppose: 0, appelsSansTarif: 0, appelsIncomplets: 0,
});
function addReply(acc, reply) {
  acc.appels++;
  acc[sizeOf(reply)]++;
  for (const field of [...COUNTERS, ...COSTS]) acc[field] = addNullable(acc[field], reply[field]);
  if (reply.assumed) acc.coutSuppose += reply.cout ?? 0;
  if (reply.unpriced) acc.appelsSansTarif++;
  if (REQUIRED.some(field => reply[field] == null) || unpricedWrite(reply)) acc.appelsIncomplets++;
}

function compare(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
// Total order: cost sums are bit-identical regardless of archive order
const sortKey = r => JSON.stringify([r.conversation, r.modele, ...COUNTERS.map(field => r[field])]);
const sortSteps = steps => [...steps]
  .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts) || compare(sortKey(a), sortKey(b)));

/**
 * Accumulates a reply into a keyed group inside a Map (Map rather than plain object because a folder can be named
 * `"constructor"`).
 * @param {Map} groups destination group Map
 * @param {string} key group key
 * @param {Object} identity key fields copied when creating a new group
 * @param {Object} reply reply counters to add
 * @returns {Object} updated group record
 */
function accumulate(groups, key, identity, reply) {
  let group = groups.get(key);
  if (!group) groups.set(key, group = { ...identity, ...empty() });
  addReply(group, reply);
  return group;
}

/**
 * Groups replies into sessions (main conversation and its subagents); each session takes the folder of its first main
 * reply.
 * @param {Object[]} replies sorted priced replies
 * @param {string} timeZone calendar day time zone
 * @returns {Object[]} per-session aggregates
 */
function groupSessions(replies, timeZone) {
  const sessions = new Map();
  for (const r of replies) {
    const s = accumulate(sessions, r.session, {
      session: r.session, projet: r.projet, main: false, debut: r.ts, fin: r.ts, ctxMax: null,
      hasSubagents: false, jetonsSousAgents: null, models: new Map(),
    }, r);
    s.fin = r.ts;
    s.models.set(r.modele, (s.models.get(r.modele) ?? 0) + 1);
    if (r.sousAgent) {
      s.hasSubagents = true;
      s.jetonsSousAgents = addNullable(s.jetonsSousAgents, tokensOf(r));
      continue;
    }
    if (!s.main) Object.assign(s, { main: true, projet: r.projet });
    const context = contextOf(r);
    if (context !== null) s.ctxMax = Math.max(s.ctxMax ?? 0, context);
  }
  return [...sessions.values()].map(({ main, hasSubagents, models, ...s }) => ({
    // 0: no subagent; null: their tokens were not provided
    ...s, jetonsSousAgents: hasSubagents ? s.jetonsSousAgents : 0,
    jour: parisDay(s.debut, timeZone), jourFin: parisDay(s.fin, timeZone),
    // Primary model: the one with the most replies
    modele: [...models].sort((a, b) => b[1] - a[1])[0][0],
  }));
}

/**
 * Aggregates Antigravity replies, compactions, and weekly quotas into `donnees-antigravity.json` content with
 * unrounded costs.
 * @param {Object} params aggregation inputs and settings
 * @param {Object[]} params.responses outputs of `attachConversations()` (`session`, `sousAgent`, `projet`)
 * @param {Object[]} [params.compactions=[]] `CHECKPOINT` steps (unpriced, excluded from all totals)
 * @param {Object[]} [params.quotas=[]] output of `weeklyQuotas()`, kept as-is
 * @param {Object} params.prices Claude Code price map from `loadPrices`
 * @param {Object} params.tiers Claude Code tier map from `loadPrices`
 * @param {string} [params.timeZone='Europe/Paris'] calendar day time zone
 * @returns {Object} aggregated dataset for `donnees-antigravity.json`
 */
export function aggregateAntigravity({
  responses, compactions = [], quotas = [], prices, tiers, timeZone = 'Europe/Paris',
}) {
  const priced = sortSteps(responses.map(r => priceReply(r, { prices, tiers })));
  const total = empty(), totalCompactions = empty();
  const days = new Map(), projects = new Map(), models = new Map(), hours = new Map(), compactionDays = new Map();
  for (const r of priced) {
    const day = parisDay(r.ts, timeZone), hour = parisHour(r.ts, timeZone);
    addReply(total, r);
    accumulate(days, day, { jour: day }, r);
    accumulate(projects, `${day} ${r.projet}`, { jour: day, projet: r.projet }, r);
    accumulate(models, `${day} ${r.modele}`, { jour: day, modele: r.modele }, r);
    accumulate(hours, `${day} ${hour} ${r.modele}`, { jour: day, heure: hour, modele: r.modele }, r);
  }
  for (const c of sortSteps(compactions)) {
    const day = parisDay(c.ts, timeZone);
    const noCost = { ...c, ...Object.fromEntries(COSTS.map(field => [field, null])) };
    addReply(totalCompactions, noCost);
    accumulate(compactionDays, day, { jour: day }, noCost);
  }
  const namesOf = filter => [...new Set(priced.filter(filter).map(r => r.modele))].sort();
  return {
    prix: { adresse: GEMINI_SOURCE.url, releveLe: GEMINI_SOURCE.recordedOn },
    sansTarif: namesOf(r => r.unpriced && r.modele !== null),
    supposes: namesOf(r => r.assumed),
    ecrituresSansTarif: priced.filter(unpricedWrite).length,
    total, compactages: totalCompactions,
    jours: [...days.values()], projets: [...projects.values()], modeles: [...models.values()],
    heures: [...hours.values()],
    sessions: groupSessions(priced, timeZone), joursCompactages: [...compactionDays.values()],
    quotas,
  };
}

export const SUFFIX = '_antigravity';
/**
 * Rounds to the millionth of a dollar (preserving null) rather than cents: a reply often costs less than a cent, and
 * row sums still match the total without guessing a rounding margin.
 * @param {number | null} n cost in USD, or null
 * @returns {number | null} rounded cost, or null
 */
const r6 = n => (n === null ? null : Math.round(n * 1e6) / 1e6);
const counters = v => Object.fromEntries(COUNTERS.map(field => [field, v[field]]));
const columns = v => ({
  cout: r6(v.cout), appels: v.appels, jetons: tokensOf(v), ...counters(v),
  coutSuppose: r6(v.coutSuppose), appelsSansTarif: v.appelsSansTarif, appelsIncomplets: v.appelsIncomplets,
});

/**
 * Extracts per-token-type costs and context sizes per day and model so they follow the page's period and model filter.
 * @param {Object} v day-model aggregate
 * @returns {Object} type cost and context bucket columns
 */
const detail = v => ({
  ...Object.fromEntries(TYPE_COSTS.map(field => [field, r6(v[field])])),
  ...Object.fromEntries(SIZES.map(size => [size, v[size]])),
});

/**
 * Builds the `..._antigravity` export tables from `donnees-antigravity.json`: codes and numbers only, with null for
 * not-provided or unknown values.
 * @param {Object} data contents of `donnees-antigravity.json`
 * @returns {Object} map of table name (with `_antigravity` suffix) to row arrays
 */
export function buildAntigravityTables(data) {
  const tables = {
    jours: data.jours.map(v => ({ jour: v.jour, ...columns(v) })),
    projets: data.projets.map(v => ({ jour: v.jour, projet: v.projet, ...columns(v) })),
    modeles: data.modeles.map(v => ({ jour: v.jour, modele: v.modele, ...columns(v), ...detail(v) })),
    heures: data.heures.map(v => ({ jour: v.jour, heure: v.heure, modele: v.modele, ...columns(v) })),
    sessions: [...data.sessions].sort((a, b) => (b.cout ?? 0) - (a.cout ?? 0)).map(s => ({
      session: s.session.slice(0, 8), projet: s.projet, jour: s.jour, jourFin: s.jourFin,
      debut: new Date(s.debut).toISOString().slice(0, 16).replace('T', ' '), modele: s.modele, ctxMax: s.ctxMax,
      sousAgents: s.jetonsSousAgents, ...columns(s),
    })),
    compactages: data.joursCompactages.map(v => ({
      jour: v.jour, appels: v.appels, jetons: tokensOf(v), ...counters(v),
    })),
    // Single row. Separate from "reglages": the Antigravity source must never alter Claude Code's tables
    reglages: [{ genereLe: data.genereLe ?? null }],
    // One official % per quota, as read: neither cost nor reply to sum
    quotas: data.quotas,
  };
  return Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name + SUFFIX, rows]));
}
