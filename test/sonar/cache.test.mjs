import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TTL, inferTtl, cacheState, writtenTtl } from '../../plugin/core/cache.mjs';
import { H, T0 } from './helpers.mjs';

test('cache with known TTL: warm then cold, other model, nothing before a read/write', () => {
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

test('cache with unknown TTL: warm 5 min (at least), uncertain until 1 h, cold after', () => {
  const d = { at: T0, read: 90, written: 5, fresh: 5 };
  const c = cacheState(d, undefined, T0 + 60_000);
  assert.equal(c.state, 'warm');
  assert.equal(c.atLeast, true);
  assert.equal(c.expiresAt, T0 + 5 * 60_000);
  assert.equal(cacheState(d, undefined, T0 + 10 * 60_000).state, 'uncertain');
  assert.equal(cacheState(d, undefined, T0 + H).state, 'cold');
});

test('cache from the Claude Desktop record (time only): never "none", no rate', () => {
  const d = { at: T0, read: 0, written: 0, fresh: 0, approx: true };
  const c = cacheState(d, undefined, T0 + 60_000, 'claude-opus-5-5');
  assert.equal(c.state, 'warm');
  assert.equal(c.hitRate, undefined);
  assert.equal(c.atLeast, true);
  assert.equal(cacheState(d, undefined, T0 + 10 * 60_000).state, 'uncertain');
  assert.equal(cacheState(d, TTL['1h'], T0 + H).state, 'cold');
});

test('inferred TTL', () => {
  const before = { at: T0, read: 10, written: 10, fresh: 1, model: 'm' };
  assert.equal(inferTtl(before, { at: T0 + 10 * 60_000, read: 500, written: 2, fresh: 1, model: 'm' }), '1h');
  assert.equal(inferTtl(before, { at: T0 + 10 * 60_000, read: 0, written: 500, fresh: 1, model: 'm' }), '5m');
  assert.equal(inferTtl(before, { at: T0 + 4 * 60_000, read: 0, written: 500, fresh: 1, model: 'm' }), undefined); // too short
  assert.equal(inferTtl(before, { at: T0 + 2 * H, read: 0, written: 500, fresh: 1, model: 'm' }), undefined); // cold anyway
  assert.equal(inferTtl(before, { at: T0 + 2 * H, read: 500, written: 0, fresh: 1, model: 'm' }), undefined); // inconsistent, ignored
  assert.equal(inferTtl(before, { at: T0 + 10 * 60_000, read: 500, written: 2, fresh: 1, model: 'autre' }), undefined);
  assert.equal(inferTtl(undefined, before), undefined);
  // With no prior cache (neither read nor written), a write 10 min later does not prove a 5 min TTL.
  assert.equal(inferTtl({ at: T0, read: 0, written: 0, fresh: 50, model: 'm' }, { at: T0 + 10 * 60_000, read: 0, written: 500, fresh: 1, model: 'm' }), undefined);
  assert.equal(inferTtl({ at: T0, read: 10, written: 0, fresh: 1, model: 'm' }, { at: T0 + 10 * 60_000, read: 0, written: 500, fresh: 1, model: 'm' }), '5m');
});

test('writtenTtl: the lifetime an answer wrote, undefined when it wrote nothing or does not say', () => {
  assert.equal(writtenTtl({ ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 40 }), '1h');
  assert.equal(writtenTtl({ ephemeral_5m_input_tokens: 40, ephemeral_1h_input_tokens: 0 }), '5m');
  assert.equal(writtenTtl({ ephemeral_5m_input_tokens: 3, ephemeral_1h_input_tokens: 40 }), '1h');
  assert.equal(writtenTtl({ ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 }), undefined);
  assert.equal(writtenTtl({}), undefined);
  assert.equal(writtenTtl(undefined), undefined);
});
