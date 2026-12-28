// Constants and quotas shared by the core/ and claude/ tests.
import { readConfig } from '../../plugin/core/config.mjs';

export const H = 3_600_000;
export const D = 24 * H;
export const T0 = Date.parse('2026-10-27T12:00:00Z');
export const iso = (ms) => new Date(ms).toISOString();
export const q7 = (used, leftMs) => ({ kind: 'seven_day', percentUsed: used, resetsAt: iso(T0 + leftMs) });
export const q5 = (used, leftMs) => ({ kind: 'five_hour', percentUsed: used, resetsAt: iso(T0 + leftMs) });
export const FR = readConfig({ language: 'fr' });
export const EN = readConfig({ language: 'en', clock: '24h' });
