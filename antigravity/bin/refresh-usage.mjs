#!/usr/bin/env node
// Background zero-token usage refresh helper (invoked detached on Stop when quotaLog is enabled).
import {
  fetchAgyUsage, getDataDir, loadUserConfig, persistQuotaReading,
} from '../lib/runtime.mjs';
import { selectActiveGroup } from '../lib/agy-data.mjs';

const dataDir = getDataDir();
const rawConfig = loadUserConfig(dataDir);
const now = Date.now();
const usage = await fetchAgyUsage({ force: true, dataDir, now });
const active = selectActiveGroup(usage?.groups, undefined);
if (active?.quotas?.length && usage?.fetchedAt) {
  persistQuotaReading(active.quotas, usage.fetchedAt, rawConfig, dataDir);
}
