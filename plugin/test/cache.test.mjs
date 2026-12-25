import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TTL, inferTtl, cacheState } from '../core/cache.mjs';
import { H, T0 } from './helpers.mjs';

test('cache à durée connue : chaud puis froid, autre modèle, rien avant une lecture/écriture', () => {
  const d = { at: T0, read: 90, written: 5, fresh: 5, model: 'claude-opus-5-5' };
  const c = cacheState(d, TTL['1h'], T0 + H - 1, 'claude-opus-5-5');
  assert.equal(c.state, 'warm');
  assert.equal(c.hitRate, 0.9);
  assert.equal(cacheState(d, TTL['1h'], T0 + H, 'claude-opus-5-5').state, 'cold');
  assert.equal(cacheState(d, TTL['5m'], T0 + 5 * 60_000).state, 'cold');
  const other = cacheState(d, TTL['1h'], T0 + 1000, 'claude-haiku-5-5');
  assert.equal(other.state, 'cold');
  assert.equal(other.otherModel, true);
  assert.equal(cacheState({ at: T0, read: 0, written: 0, fresh: 0 }, TTL['1h'], T0).state, 'none');
  assert.equal(cacheState(undefined, TTL['1h'], T0), undefined);
});

test('cache à durée inconnue : chaud 5 min (au moins), incertain jusqu’à 1 h, froid ensuite', () => {
  const d = { at: T0, read: 90, written: 5, fresh: 5 };
  const c = cacheState(d, undefined, T0 + 60_000);
  assert.equal(c.state, 'warm');
  assert.equal(c.atLeast, true);
  assert.equal(c.expiresAt, T0 + 5 * 60_000);
  assert.equal(cacheState(d, undefined, T0 + 10 * 60_000).state, 'uncertain');
  assert.equal(cacheState(d, undefined, T0 + H).state, 'cold');
});

test('cache d’après la fiche de Claude Desktop (heure seule) : jamais « rien », pas de taux', () => {
  const d = { at: T0, read: 0, written: 0, fresh: 0, approx: true };
  const c = cacheState(d, undefined, T0 + 60_000, 'claude-opus-5-5');
  assert.equal(c.state, 'warm');
  assert.equal(c.hitRate, undefined);
  assert.equal(c.atLeast, true);
  assert.equal(cacheState(d, undefined, T0 + 10 * 60_000).state, 'uncertain');
  assert.equal(cacheState(d, TTL['1h'], T0 + H).state, 'cold');
});

test('durée de vie déduite', () => {
  const before = { at: T0, read: 10, written: 10, fresh: 1, model: 'm' };
  assert.equal(inferTtl(before, { at: T0 + 10 * 60_000, read: 500, written: 2, fresh: 1, model: 'm' }), '1h');
  assert.equal(inferTtl(before, { at: T0 + 10 * 60_000, read: 0, written: 500, fresh: 1, model: 'm' }), '5m');
  assert.equal(inferTtl(before, { at: T0 + 4 * 60_000, read: 0, written: 500, fresh: 1, model: 'm' }), undefined); // trop court
  assert.equal(inferTtl(before, { at: T0 + 2 * H, read: 0, written: 500, fresh: 1, model: 'm' }), undefined); // froid de toute façon
  assert.equal(inferTtl(before, { at: T0 + 2 * H, read: 500, written: 0, fresh: 1, model: 'm' }), undefined); // incohérent, ignoré
  assert.equal(inferTtl(before, { at: T0 + 10 * 60_000, read: 500, written: 2, fresh: 1, model: 'autre' }), undefined);
  assert.equal(inferTtl(undefined, before), undefined);
  // Sans cache préalable (ni lu ni écrit), une écriture 10 min plus tard ne prouve pas un TTL de 5 min.
  assert.equal(inferTtl({ at: T0, read: 0, written: 0, fresh: 50, model: 'm' }, { at: T0 + 10 * 60_000, read: 0, written: 500, fresh: 1, model: 'm' }), undefined);
  assert.equal(inferTtl({ at: T0, read: 10, written: 0, fresh: 1, model: 'm' }, { at: T0 + 10 * 60_000, read: 0, written: 500, fresh: 1, model: 'm' }), '5m');
});
