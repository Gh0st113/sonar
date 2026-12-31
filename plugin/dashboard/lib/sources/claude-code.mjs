// Claude Code source: reads its logs (~/.claude/projects, plus Cowork for history) and stores their counters in
// the archive Maps.
// Only usage / model / timestamp / path fields are read from logs, never conversation content; from compaction lines
// (subtype compact_boundary), only time, trigger, and pre/post token counts; from api-request-shape lines (request
// shape: instructions and tools), only time and shapeHash.
// Sole exception: the "You've hit your ... limit · resets ..." banner on <synthetic> messages, for the reset time.
import { readdirSync, lstatSync, createReadStream } from 'node:fs';
import { join, basename, relative, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { recordEntry, scanFiles } from './scan.mjs';
import { DAY_MS } from '../time.mjs';

// Cowork (local Claude Desktop sessions on Windows): same log format as Claude Code. It no longer writes there since
// late October 2026 (its usage moved off-PC): the folder is only read for history.
export function coworkRoots(home) {
  const base = join(home, 'AppData', 'Local', 'Claude-Data');
  const isDir = p => {
    try {
      const info = lstatSync(p);
      return !info.isSymbolicLink() && info.isDirectory();
    } catch {
      return false;
    }
  };
  try {
    return readdirSync(base, { withFileTypes: true })
      .filter(e => !e.isSymbolicLink() && e.name.startsWith('claude_') && e.isDirectory())
      .map(e => join(base, e.name, 'local-agent-mode-sessions'))
      .filter(isDir);
  } catch {
    return [];
  }
}

// claude-opus-4-6, claude-opus-4-1-20250805 -> "Opus 4.6", "Opus 4.1"; old order claude-3-7-sonnet-20250219 ->
// "Sonnet 3.7"; suffix "[1m]" or ":..." ignored. Other forms: raw name (will be reported as unpriced).
export function modelFamily(model) {
  const id = model.replace(/\[.*\]$|:.*$/, '');
  const FAM = 'opus|sonnet|haiku|fable|mythos', VER = '\\d+(?:-\\d)?', DATE = '(?:-\\d{8})?$';
  let fam, ver, m;
  if ((m = id.match(new RegExp(`^claude-(${FAM})-(${VER})${DATE}`)))) [, fam, ver] = m;
  else if ((m = id.match(new RegExp(`^claude-(${VER})-(${FAM})${DATE}`)))) [, ver, fam] = m;
  else return model;
  return fam[0].toUpperCase() + fam.slice(1) + ' ' + ver.replaceAll('-', '.');
}

// 5 min / 1 h cache write breakdown. A reply with an advisor runs multiple "message" iterations: the top-level
// breakdown covers only the first, whereas the top-level total covers them all. Sum iterations when every one has a
// breakdown, otherwise fall back to the top-level breakdown (same rule as ccusage).
function writeBreakdown(u) {
  const steps = (Array.isArray(u.iterations) ? u.iterations : []).filter(e => e?.type === 'message');
  const isObject = v => v && typeof v === 'object';
  if (!steps.length || !steps.every(e => isObject(e.cache_creation))) return null;
  let fiveMin = 0, oneHour = 0;
  for (const { cache_creation: c } of steps) {
    fiveMin += c.ephemeral_5m_input_tokens || 0;
    oneHour += c.ephemeral_1h_input_tokens || 0;
  }
  return { fiveMin, oneHour };
}

// Counters from a usage object (top-level, or an advisor iteration). With no 5 min / 1 h breakdown, all cache writes
// are counted as 5 min; with a breakdown, a missing key is 0 (like ccusage). Missing total: sum of breakdown so
// tokens and cost stay aligned. Persisted archive field names are kept as-is.
function counters(v, breakdown) {
  const c = v.cache_creation && typeof v.cache_creation === 'object' ? v.cache_creation : null;
  const total = v.cache_creation_input_tokens;
  const write1h = breakdown?.oneHour ?? c?.ephemeral_1h_input_tokens ?? 0;
  const write5m = breakdown?.fiveMin ?? (c ? c.ephemeral_5m_input_tokens ?? 0 : total || 0);
  return {
    entree: v.input_tokens || 0,
    ecritureCache: typeof total === 'number' ? total : write1h + write5m,
    ecriture1h: write1h,
    ecriture5m: write5m,
    lectureCache: v.cache_read_input_tokens || 0,
    sortie: v.output_tokens || 0,
    reflexion: v.output_tokens_details?.thinking_tokens || 0,
  };
}

const identifier = v => (typeof v === 'string' && v.trim() && v.trim() !== 'undefined' ? v : null);

// Replies from an "assistant" line: the main model's (top-level usage counters), then one per advisor iteration
// (usage.iterations, type advisor_message), with its own model and ccusage's "<id>:advisor:<n>" key. "message"
// iterations are already in top-level counters: never added twice. Without a non-empty string identifier
// (message.id, requestId or uuid), returns [] so an undefined key is never created.
export function callsFromLine(o, { project, projectKey, session, subAgent, agent = null }) {
  const m = o?.message, u = m?.usage;
  if (!m || !u) return [];
  const id = identifier(m.id) ?? identifier(o.requestId) ?? identifier(o.uuid);
  if (!id) return [];
  // agent: sub-agent filename (24/11, tracks its cache thread); null for the main conversation.
  // cleProjet: raw folder key in ~/.claude/projects (null for Cowork), kept in the archive (#69)
  // so renameProjects and projectPattern stay retroactive and reversible.
  const base = {
    ts: o.timestamp, projet: project, ...(projectKey !== undefined ? { cleProjet: projectKey } : {}),
    session, sousAgent: subAgent || !!o.isSidechain, agent,
  };
  const calls = [[id, { ...base, modele: modelFamily(m.model), ...counters(u, writeBreakdown(u)) }]];
  const advisor = (Array.isArray(u.iterations) ? u.iterations : [])
    .filter(e => e?.type === 'advisor_message' && typeof e.model === 'string' && e.model);
  advisor.forEach((e, n) => {
    calls.push([`${id}:advisor:${n}`, { ...base, modele: modelFamily(e.model), ...counters(e, null) }]);
  });
  return calls;
}

const attachment = previous => ({
  ts: previous.ts, projet: previous.projet,
  ...(previous.cleProjet !== undefined ? { cleProjet: previous.cleProjet } : {}),
  session: previous.session, sousAgent: previous.sousAgent,
  ...(previous.agent !== undefined ? { agent: previous.agent } : {}),
});

// An archive from before #69 lacks `cleProjet`: fill it in when the re-read log belongs to the same session, but drop
// one from another folder (#14, session resumed elsewhere) so we do not hijack the original attachment.
// Same rule for `agent` (archive from before 24/11): a resumed session must not overwrite the sub-agent thread.
// Identity is by session, not project name: the archived name depends on the rules active then (renameProjects,
// projectPattern), whereas a session resumed elsewhere always carries a different session id.
function attach(call, previous) {
  const copy = { ...call, ...attachment(previous) };
  if (previous.cleProjet === undefined && !(previous.session === call.session && call.cleProjet)) {
    delete copy.cleProjet;
  }
  if (previous.agent === undefined && previous.session !== call.session) {
    delete copy.agent;
  }
  return copy;
}

// A reply split across multiple lines grows in output tokens; on equal output, a log still on disk corrects the
// archived counters (#14) without moving the original attachment (a resumed session copies lines)
function keep(calls, id, call) {
  const previous = calls.get(id);
  if (!previous || call.sortie > previous.sortie) return recordEntry(calls, id, call);
  if (call.sortie === previous.sortie) return recordEntry(calls, id, attach(call, previous));
  return false;
}

// Compaction line (type system, subtype compact_boundary) -> { ts, session, agent, declencheur, avant, apres }, or
// null. Only time, trigger (manual / auto) and pre/post sizes are kept. agent: sub-agent filename (sub-agents also
// compact, observed on 24/11), null for the main conversation.
export function compactionFromLine(o, session, agent = null) {
  if (o?.type !== 'system' || o.subtype !== 'compact_boundary' || !hasValidTimestamp(o)) return null;
  const m = o.compactMetadata && typeof o.compactMetadata === 'object' ? o.compactMetadata : {};
  const toNumber = v => (Number.isFinite(v) ? v : null);
  return {
    ts: o.timestamp, session, agent,
    declencheur: m.trigger === 'auto' || m.trigger === 'manual' ? m.trigger : 'inconnu',
    avant: toNumber(m.preTokens), apres: toNumber(m.postTokens),
  };
}

// api-request-shape line (shape of the sent request: instructions and tools, written by Claude Code since 20/10)
// -> { ts, session, agent, empreinte }, or null. Only time and shapeHash are read from the start of the line:
// the shape body (instruction text) is never read.
const SHAPE_PREFIX = '{"type":"api-request-shape"';
export function shapeFromLine(line, session, agent = null) {
  if (!line.startsWith(SHAPE_PREFIX)) return null;
  const head = line.slice(0, 400);
  const empreinte = head.match(/"shapeHash":"([0-9a-f]{8,128})"/)?.[1];
  const ts = head.match(/"timestamp":"([^"]{10,40})"/)?.[1];
  if (!empreinte || !Number.isFinite(Date.parse(ts))) return null;
  return { ts, session, agent, empreinte };
}

// <synthetic> rate-limit banner: session (5 h), all-models weekly or Fable weekly (optional date before the time)
const BANNER_MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const MONTH_PATTERN = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?'
  + '|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const LIMIT_RE = new RegExp(
  'hit your (session|weekly|fable(?:\\s+\\d+(?:\\.\\d+)?)?(?:\\s+weekly)?|weekly\\s+fable(?:\\s+\\d+(?:\\.\\d+)?)?)'
  + ` limit · resets (?:(${MONTH_PATTERN})\\.?\\s+(\\d{1,2}),?\\s+(?:at\\s+)?)?(\\d{1,2})(?::(\\d\\d))?(am|pm)`,
  'i',
);
const LIMIT_ARCHIVE_KEY = { '5h': 'session', hebdo: 'weekly', fable: 'fable' };
export function limitFromText(text, ts) {
  const lim = String(text ?? '').match(LIMIT_RE);
  if (!lim) return null;
  const name = lim[1].toLowerCase();
  let type = '5h';
  if (name.includes('fable')) type = 'fable';
  else if (name === 'weekly') type = 'hebdo';
  const mois = lim[2] ? BANNER_MONTHS[lim[2].slice(0, 3).toLowerCase()] : null;
  const jour = lim[3] ? +lim[3] : null;
  const h = (+lim[4] % 12) + (lim[6].toLowerCase() === 'pm' ? 12 : 0);
  const value = { ts, type, h, min: +(lim[5] || 0) };
  if (mois && jour >= 1 && jour <= 31) {
    value.mois = mois;
    value.jour = jour;
  }
  return { key: ts + LIMIT_ARCHIVE_KEY[type], value };
}
const hasValidTimestamp = o => Number.isFinite(Date.parse(o.timestamp));

// Reads one log file and updates the archive Maps:
// - calls: key = message id (a multi-block reply keeps the last one, with the largest output counter;
//   the advisor iteration follows its main reply's attachment);
// - limits: rate-limit banners, key = timestamp + type (avoids duplicates when resuming a session);
// - readings: % written by the app (rate_limit_event), key = uuid;
// - compactions: compact_boundary lines, main conversation and sub-agents, key = uuid;
// - shapes: api-request-shape lines (time + hash), key = session / agent / time.
async function readLogFile({ f, root, cowork }, state, projectName) {
  const { calls, limits, readings, compactions, shapes } = state;
  // Claude Code: <folder key>/<session>.jsonl (or <session>/subagents/...); Cowork: <account>/<org>/<session>/...
  const rel = relative(root, f).split(sep);
  const projectKey = cowork ? null : rel[0];
  const project = cowork ? 'Cowork' : projectName(projectKey);
  let session = basename(f, '.jsonl');
  if (cowork) session = 'cw-' + (rel[2]?.replace(/^local_/, '') ?? session);
  else if (rel.length > 2) session = rel[1];
  const subAgent = rel.includes('subagents');
  const agent = subAgent ? basename(f, '.jsonl') : null;

  let lines = 0;
  let unreadable = 0;
  let modified = false;
  const stream = createReadStream(f, 'utf8');
  stream.on('error', () => {});
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const l of rl) {
      if (l.includes('"rate_limit_event"')) {
        try {
          const o = JSON.parse(l), w = o.rate_limit_info?.unifiedWindows;
          if (o.type === 'rate_limit_event' && w && hasValidTimestamp(o)) {
            if (recordEntry(readings, o.uuid ?? o.timestamp, { ts: o.timestamp, w })) modified = true;
          }
        } catch { /* truncated line */ }
        continue;
      }
      // Request shape: never a counter line (its tool descriptions may mention "usage")
      if (l.startsWith(SHAPE_PREFIX)) {
        const shape = shapeFromLine(l, session, agent);
        if (shape && recordEntry(shapes, `${session}/${agent ?? ''}/${shape.ts}`, shape)) modified = true;
        continue;
      }
      // Exact unescaped form: a message quoting this token in its text will not match. A line that is not a
      // compaction continues to counter parsing.
      if (l.includes('"subtype":"compact_boundary"')) {
        let c = null, o;
        try {
          o = JSON.parse(l);
          c = compactionFromLine(o, session, agent);
        } catch { /* truncated line */ }
        if (c) {
          if (recordEntry(compactions, o.uuid ?? o.timestamp + session + (agent ?? ''), c)) modified = true;
          continue;
        }
      }
      if (!l.includes('"usage"')) continue;
      lines++;
      let o;
      try {
        o = JSON.parse(l);
      } catch {
        unreadable++;
        continue;
      }
      const m = o.message;
      if (m?.model === '<synthetic>') {
        if (!hasValidTimestamp(o)) continue; // without a timestamp, the reset time cannot be computed
        const text = (Array.isArray(m.content) ? m.content : []).map(c => String(c?.text ?? '')).join(' ');
        const lim = limitFromText(text, o.timestamp);
        if (lim && recordEntry(limits, lim.key, lim.value)) modified = true;
        continue;
      }
      if (o.type !== 'assistant' || !m?.usage || !m.model) continue;
      if (!hasValidTimestamp(o)) { // without a timestamp: neither day nor week
        unreadable++;
        continue;
      }
      const parsed = callsFromLine(o, { project, projectKey, session, subAgent, agent });
      if (!parsed.length) { // without an identifier: an undefined key would overwrite replies with each other
        unreadable++;
        continue;
      }
      const [[id, main], ...advisor] = parsed;
      if (keep(calls, id, main)) modified = true;
      const keptMain = calls.get(id);
      for (const [advisorId, call] of advisor) {
        if (keep(calls, advisorId, call)) modified = true;
        if (recordEntry(calls, advisorId, attach(calls.get(advisorId), keptMain))) modified = true;
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }
  return { lines, unreadable, modified };
}

// Signals a possible log format drift: matching exact text at the start of a line (`api-request-shape` and
// `compact_boundary`) protects privacy, but would go silent if Claude Code changed key order. Minimum threshold
// avoids noisy warnings on tiny test fixtures.
const DRIFT_REPLY_THRESHOLD = 50;
const DRIFT_DAYS = 14;
export function detectFormatDrift({
  calls, compactions = [], shapes = [], days = DRIFT_DAYS, threshold = DRIFT_REPLY_THRESHOLD,
  now = Date.now(),
}) {
  const values = x => (x instanceof Map ? [...x.values()] : [...(x ?? [])]);
  // Cowork stopped before api-request-shape existed: excluded from counts (including pre-#69 entries without cleProjet)
  const isCowork = a => a?.cleProjet === null || (a?.cleProjet === undefined && a?.projet === 'Cowork');
  const claudeCalls = values(calls).filter(a => !isCowork(a) && Number.isFinite(Date.parse(a?.ts)));
  if (claudeCalls.length < threshold) return null;
  const start = now - days * DAY_MS;
  let recent = 0;
  for (const a of claudeCalls) {
    const t = Date.parse(a.ts);
    if (t >= start && t <= now) recent++;
  }
  if (recent < threshold) return null;

  const shapeList = values(shapes);
  const inWindow = x => { const t = Date.parse(x?.ts); return t >= start && t <= now; };
  const recentShapes = shapeList.filter(inWindow).length;
  const recentCompactions = values(compactions).filter(inWindow).length;
  if (recentShapes === 0 && recentCompactions === 0) {
    return `WARNING: no api-request-shape or compact_boundary line in the last ${days} days `
      + `(${recent} replies): has the log format changed?`;
  }
  if (shapeList.length > 0 && recentShapes === 0) {
    return `WARNING: no api-request-shape line in the last ${days} days (${recent} replies) `
      + 'while the archive contains some: has the log format changed?';
  }
  return null;
}

const UNDEFINED_KEY = /^undefined(?::advisor:\d+)?$/;
function purgeUndefinedKeys(calls) {
  let purged = false;
  for (const key of calls.keys()) {
    if (key === undefined || (typeof key === 'string' && UNDEFINED_KEY.test(key))) {
      calls.delete(key);
      purged = true;
    }
  }
  return purged;
}

// Reads new or modified logs [{ f, root, cowork }] (via scanFiles) and updates the archive Maps (tables)
export async function readLogs(files, tables, projectName, { full = false, now = Date.now() } = {}) {
  const state = {
    calls: tables.calls,
    limits: tables.limits,
    readings: tables.readings,
    compactions: tables.compactions ?? new Map(),
    shapes: tables.shapes ?? new Map(),
    files: tables.files ?? new Map(),
  };
  const purged = purgeUndefinedKeys(state.calls);
  if (purged) state.files.clear(); // force re-reading cold logs to recompute unreadable (#210)
  const summary = await scanFiles(
    files, state.files, entry => readLogFile(entry, state, projectName), { full, now },
  );
  if (purged) summary.modified = true;
  const drift = detectFormatDrift({ ...state, now });
  if (drift) console.error(drift);
  return summary;
}
