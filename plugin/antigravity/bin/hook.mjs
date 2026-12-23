#!/usr/bin/env node
// Fast fail-open lifecycle hook for Antigravity (SessionStart, Stop: never on the per-tool critical path).
// Records active session metadata (conversationId, transcriptPath, cwd, modelName) so the Sonar
// Side Pane and CLI statusLine know where to read live cache & git status without spending any tokens.
// With quotaLog on, also appends the conversation's folder to sessions-index.jsonl for conso-tokens.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendSessionIndex, detectHostLocale, getDataDir, isMainModule, loadUserConfig, measureInBackground, readTextFile, recordSession,
  setLockWait, writeFileAtomic,
} from '../lib/runtime.mjs';
import { lireConfig } from '../../core/logique.mjs';

// The end of a turn is what the log needs most: only a measurement made at the same moment replaces it.
const STOP_MIN_AGE_MS = 5_000;

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

export function processHookPayload(payload, {
  dataDir = getDataDir(), now = Date.now(), measure = measureInBackground,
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

  // Measure where the quota stands before a conversation and after each turn, without blocking the loop.
  if (payload.hookEventName === 'SessionStart') measure(dataDir, now);
  if (payload.hookEventName === 'Stop') measure(dataDir, now, STOP_MIN_AGE_MS);

  return {};
}

// Up to 0.11.0, users' settings.json names bin/statusline.mjs at the plugin root. The published plugin cannot hold it:
// claude.ai refuses a plugin with a bin/ there. Written only in the copy `agy` installed, never in a checkout.
// shortcut: kept for one release, delete it in the one after 0.12.0.
const OLD_STATUS_LINE = "import { main } from '../antigravity/bin/statusline.mjs';\n\nawait main();\n";

function keepOldStatusLinePath() {
  try {
    const root = fileURLToPath(new URL('../..', import.meta.url));
    const installed = path.join(fs.realpathSync(path.join(os.homedir(), '.gemini/config/plugins')), 'sonar');
    // path.relative ignores case on Windows, where the host may write C: or c:.
    if (path.relative(installed, root) !== '') return;
    const file = path.join(installed, 'bin/statusline.mjs');
    if (readTextFile(file) !== OLD_STATUS_LINE) writeFileAtomic(file, OLD_STATUS_LINE);
  } catch { /* not writable */ }
}

if (isMainModule(import.meta.url)) {
  keepOldStatusLinePath();
  try {
    // The host stops a hook after 5 s.
    setLockWait(1_000);
    const raw = await readStdin();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    processHookPayload(payload);
  } catch { /* fail-open */ }
  process.stdout.write('{}\n');
}
