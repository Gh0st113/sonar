#!/usr/bin/env node
// Antigravity CLI (`agy`) statusLine command for Sonar.
// Reads live session JSON on stdin (quota, cost, model, cwd, session_id) + local transcript + cached git status,
// starts a background measurement when quotaLog is enabled, and prints sonar's ANSI-colored footer (and optional pace-gauge banner).
// Zero model tokens used.
import os from 'node:os';

import {
  buildSonarView, estimateSessionCost, parseAgyTranscript, parseStatusLineQuota,
  renderAnsiStatusLine, selectActiveGroup,
} from '../lib/agy-data.mjs';
import { lireConfig } from '../../core/logique.mjs';
import {
  USAGE_FILE, detectHostLocale, findTranscriptBySessionId, getDataDir, getGitRepoInfo, isMainModule,
  keepReadings, loadState, loadUserConfig, measureInBackground, readTranscriptFile, saveState,
} from '../lib/runtime.mjs';

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

export async function renderFromStatusLinePayload(payload, {
  dataDir = getDataDir(),
  homeDir = os.homedir(),
  now = Date.now(),
  color = !process.env.NO_COLOR,
  skipGit = false,
  measure = measureInBackground,
} = {}) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const rawConfig = loadUserConfig(dataDir);
  const locale = detectHostLocale();

  const cwd = p.workspace?.current_dir || p.cwd;
  const sessionId = p.session_id || p.conversation_id;

  // Share these figures with the panel, beside its own measurement and not in its place: they may cover some pools only,
  // and `agy` does not say when they were measured. For that reason the log takes only real measurements.
  const parsedQuota = parseStatusLineQuota(p.quota, now);
  if (parsedQuota) {
    keepReadings(parsedQuota.groups.filter((g) => g.id !== 'default'), now, dataDir);
    saveState({ cliUsage: parsedQuota }, dataDir, USAGE_FILE);
  }
  if (lireConfig(rawConfig, locale).journal !== null) measure(dataDir, now);

  const cliUsd = typeof p.cost?.total_usd === 'number' && Number.isFinite(p.cost.total_usd) && p.cost.total_usd > 0
    ? p.cost.total_usd
    : undefined;
  if (cliUsd !== undefined && sessionId) {
    saveState((cur) => ({ ...cur, lastCliCost: { sessionId, usd: cliUsd, at: now } }), dataDir);
  }

  const txPath = p.transcript_path || (sessionId ? findTranscriptBySessionId(sessionId, homeDir) : undefined);
  const txFile = readTranscriptFile(txPath);
  const tx = txFile ? parseAgyTranscript(txFile.text, txFile.truncated) : undefined;
  const model = (typeof p.model === 'string' ? p.model : (p.model?.id || p.model?.display_name)) || tx?.model;
  // Figures that leave out the model's pool say nothing about it: use the latest that have it (none from the future: the
  // clock was set back).
  const { cliUsage, usage: measured } = loadState(dataDir, USAGE_FILE);
  const usage = [parsedQuota, cliUsage, measured].filter((u) => u?.fetchedAt <= Date.now() && selectActiveGroup(u.groups, model))
    .sort((a, b) => b.fetchedAt - a.fetchedAt)[0];
  const cost = cliUsd !== undefined ? { usd: cliUsd }
    : tx ? estimateSessionCost(tx.totalsByModel, rawConfig.modelPricing, tx.totals.partial) : undefined;

  const repo = skipGit ? undefined : await getGitRepoInfo(cwd, { useDiskCache: true, dataDir, now });
  const state = loadState(dataDir);

  const view = buildSonarView({
    groups: usage?.groups,
    quotasFetchedAt: usage?.fetchedAt,
    cachedReadings: state.cachedReadings,
    cache: tx?.lastResponse,
    inferredTtl: tx?.inferredTtl,
    reusedAfterMs: tx?.reusedAfterMs,
    ttlForced: rawConfig.ttlForced === '5m' || rawConfig.ttlForced === '1h' ? rawConfig.ttlForced : undefined,
    model,
    repo,
    costUsd: cost?.usd,
    costPartial: cost?.partial,
    bannerOverride: typeof rawConfig.banner === 'boolean' ? rawConfig.banner : undefined,
    hidden: Boolean(rawConfig.hidden),
  }, now, rawConfig, locale);

  return renderAnsiStatusLine(view, { color });
}

export async function main() {
  try {
    const raw = await readStdin();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    const out = await renderFromStatusLinePayload(payload);
    if (out) process.stdout.write(out + '\n');
  } catch { /* never crash statusLine */ }
}

if (isMainModule(import.meta.url)) await main();
