#!/usr/bin/env node
// Antigravity CLI (`agy`) statusLine command for Sonar.
// Reads live session JSON on stdin (quota, cost, model, cwd, session_id) + local transcript + cached git status,
// logs quota changes when quotaLog is enabled, and prints sonar's ANSI-colored footer (and optional pace-gauge banner).
// Zero model tokens used.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildSonarView, estimateSessionCost, parseAgyTranscript, parseStatusLineQuota,
  renderAnsiStatusLine, selectActiveGroup,
} from '../lib/agy-data.mjs';
import {
  detectHostLocale, findTranscriptBySessionId, getDataDir, getGitRepoInfo, isMainModule,
  loadState, loadUserConfig, persistQuotaReading, readTranscriptFile, saveState,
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
} = {}) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const rawConfig = loadUserConfig(dataDir);
  const locale = detectHostLocale();

  const cwd = p.workspace?.current_dir || p.cwd;
  const model = typeof p.model === 'string' ? p.model : (p.model?.id || p.model?.display_name);
  const sessionId = p.session_id || p.conversation_id;

  const parsedQuota = parseStatusLineQuota(p.quota, now);
  const groups = parsedQuota?.groups ?? loadState(dataDir).usage?.groups ?? [];
  const quotasFetchedAt = parsedQuota ? now : loadState(dataDir).usage?.fetchedAt;

  // Share live CLI quota readings with Desktop App & optionally append to quota-log.jsonl.
  if (parsedQuota?.groups?.length) {
    saveState((cur) => ({ ...cur, usage: parsedQuota }), dataDir);
    const active = selectActiveGroup(parsedQuota.groups, model);
    if (active?.quotas?.length) {
      persistQuotaReading(active.quotas, now, rawConfig, dataDir, homeDir);
    }
  }

  const cliUsd = typeof p.cost?.total_usd === 'number' && Number.isFinite(p.cost.total_usd) && p.cost.total_usd > 0
    ? p.cost.total_usd
    : undefined;
  if (cliUsd !== undefined && sessionId) {
    saveState((cur) => ({ ...cur, lastCliCost: { sessionId, usd: cliUsd, at: now } }), dataDir);
  }

  const txPath = p.transcript_path || (sessionId ? findTranscriptBySessionId(sessionId, homeDir) : undefined);
  const txFile = readTranscriptFile(txPath);
  const tx = txFile ? parseAgyTranscript(txFile.text) : undefined;
  const costUsd = cliUsd ?? (tx ? estimateSessionCost(tx.totalsByModel, rawConfig.modelPricing)?.usd : undefined);

  const repo = skipGit ? undefined : await getGitRepoInfo(cwd, { useDiskCache: true, dataDir, now });
  const state = loadState(dataDir);

  const view = buildSonarView({
    groups,
    quotasFetchedAt,
    cachedReading: state.cachedReading,
    cache: tx?.lastResponse,
    inferredTtl: tx?.inferredTtl,
    ttlForced: rawConfig.ttlForced === '5m' || rawConfig.ttlForced === '1h' ? rawConfig.ttlForced : undefined,
    model: model || tx?.model,
    repo,
    costUsd,
    bannerOverride: typeof rawConfig.banner === 'boolean' ? rawConfig.banner : undefined,
    hidden: Boolean(rawConfig.hidden),
  }, now, rawConfig, locale);

  return renderAnsiStatusLine(view, { color });
}

if (isMainModule(import.meta.url)) {
  try {
    const raw = await readStdin();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    const out = await renderFromStatusLinePayload(payload);
    if (out) process.stdout.write(out + '\n');
  } catch { /* never crash statusLine */ }
}
