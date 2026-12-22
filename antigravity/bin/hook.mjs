#!/usr/bin/env node
// Fast fail-open lifecycle hook for Antigravity (SessionStart, Stop: never on the per-tool critical path).
// Records active session metadata (conversationId, transcriptPath, cwd, modelName) so the Sonar
// Side Pane and CLI statusLine know where to read live cache & git status without spending any tokens.
// With quotaLog on, also appends the conversation's folder to sessions-index.jsonl for conso-tokens.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  USAGE_FILE, appendSessionIndex, detectHostLocale, getDataDir, isMainModule, loadState, loadUserConfig, recordSession, setLockWait,
} from '../lib/runtime.mjs';
import { lireConfig } from '../lib/logique.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REFRESH_MIN_AGE_MS = 60_000;

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

export function processHookPayload(payload, {
  dataDir = getDataDir(), now = Date.now(), spawnRefresh = true,
} = {}) {
  if (!payload || typeof payload !== 'object') return {};

  const cwd = payload.cwd || (Array.isArray(payload.workspacePaths) ? payload.workspacePaths[0] : undefined);
  recordSession({
    conversationId: payload.conversationId,
    transcriptPath: payload.transcriptPath,
    cwd,
    workspacePaths: Array.isArray(payload.workspacePaths) ? payload.workspacePaths : undefined,
    modelName: payload.modelName && payload.modelName !== 'auto' ? payload.modelName : undefined,
    event: payload.hookEventName,
    updatedAt: now,
  }, dataDir);

  const cfg = lireConfig(loadUserConfig(dataDir), detectHostLocale());
  if (cfg.journal === null) return {};
  appendSessionIndex({ conversationId: payload.conversationId, cwd, transcriptPath: payload.transcriptPath }, dataDir, now);

  // On Stop, if the cached reading is stale, refresh asynchronously without blocking the loop.
  if (spawnRefresh && payload.hookEventName === 'Stop') {
    const lastAt = loadState(dataDir, USAGE_FILE).usage?.fetchedAt ?? 0;
    if (now - lastAt >= REFRESH_MIN_AGE_MS) {
      try {
        const script = path.join(__dirname, 'refresh-usage.mjs');
        const child = spawn(process.execPath, [script, `--data-dir=${dataDir}`], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.unref();
      } catch { /* never fail hook */ }
    }
  }

  return {};
}

if (isMainModule(import.meta.url)) {
  try {
    // The host stops a hook after 5 s.
    setLockWait(1_000);
    const raw = await readStdin();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    processHookPayload(payload);
  } catch { /* fail-open */ }
  process.stdout.write('{}\n');
}
