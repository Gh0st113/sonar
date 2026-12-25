#!/usr/bin/env node
// Background zero-token usage refresh helper (started by measureInBackground when quotaLog is enabled).
// Records every pool (Gemini, Claude/GPT…): the Stop payload does not say which one the turn used.
import { setLockWait } from '../lib/io.mjs';
import { persistQuotaReadings } from '../lib/quota-log.mjs';
import { getDataDir, loadUserConfig } from '../lib/store.mjs';
import { fetchAgyUsage } from '../lib/usage.mjs';

setLockWait(5_000);
const dataDir = getDataDir();
const rawConfig = loadUserConfig(dataDir);
const usage = await fetchAgyUsage({ force: true, dataDir, now: Date.now() });
if (usage?.groups?.length && usage.fetchedAt) {
  persistQuotaReadings(usage.groups, usage.fetchedAt, rawConfig, dataDir);
}
