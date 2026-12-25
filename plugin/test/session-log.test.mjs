import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TTL, inferTtl, cacheState } from '../core/cache.mjs';
import { SEND_MARGIN_MS, findLastResponse, projectFolder, recordResponse } from '../claude/session-log.mjs';
import { H, T0 } from './helpers.mjs';

// Journal de session tel que Claude Code l'écrit : une ligne JSON par événement, un bloc de réponse par ligne,
// la requête envoyée (`api-request`) reliée à sa réponse par `requestRef`.
const ts = (ms) => new Date(ms).toISOString();
const usage = (read, written, h1 = written, m5 = 0) => ({
  input_tokens: 4, cache_read_input_tokens: read, cache_creation_input_tokens: written, output_tokens: 9,
  cache_creation: { ephemeral_1h_input_tokens: h1, ephemeral_5m_input_tokens: m5 },
});
const resp = (id, a, u, extra = {}) => JSON.stringify({ type: 'assistant', isSidechain: false, requestRef: `r-${id}`, timestamp: ts(a), message: { id, model: 'claude-x', role: 'assistant', usage: u }, ...extra });
const req = (id, a) => JSON.stringify({ type: 'api-request', id: `r-${id}`, timestamp: ts(a), params: {} });
const userLine = (a, text = 'question') => JSON.stringify({ type: 'user', isSidechain: false, timestamp: ts(a), message: { role: 'user', content: text } });
const jsonl = (...l) => `${l.join('\n')}\n`;

test('recordResponse : lastActivityAt de la bonne session, envoi estimé ; sinon rien', () => {
  const record = (o) => JSON.stringify({ sessionId: 'local_x', cliSessionId: 's1', model: 'opus', completedTurns: 3, ...o });
  assert.deepEqual(recordResponse(record({ lastActivityAt: T0 - H }), 's1', T0),
    { at: T0 - H - SEND_MARGIN_MS, read: 0, written: 0, fresh: 0, approx: true });
  assert.equal(recordResponse(record({ lastActivityAt: T0 - H, completedTurns: 0 }), 's1', T0), undefined);
  assert.equal(recordResponse(record({ lastActivityAt: T0 - H, completedTurns: undefined }), 's1', T0), undefined);
  // Heure estimée : ne sert pas à déduire la durée de vie du cache.
  assert.equal(inferTtl({ at: T0, read: 0, written: 0, fresh: 0, approx: true }, { at: T0 + 10 * 60_000, read: 500, written: 2, fresh: 1 }), undefined);
  assert.equal(recordResponse(record({ lastActivityAt: T0 - H }), 's2', T0), undefined);
  assert.equal(recordResponse(record({ lastActivityAt: T0 + 1 }), 's1', T0), undefined);
  assert.equal(recordResponse(record({ lastActivityAt: '2026-10-27' }), 's1', T0), undefined);
  assert.equal(recordResponse('{"cliSessionId":"s1","lastAct', 's1', T0), undefined);
});

test('dossier du projet sous projects/ : le chemin, hors [A-Za-z0-9] remplacé par « - »', () => {
  assert.equal(projectFolder('C:\\Code\\projet-a'), 'C--Code-projet-a');
  assert.equal(projectFolder('/home/user/sonar'), '-home-user-sonar');
  assert.equal(projectFolder('D:/Données/été 2026'), 'D--Donn-es--t--2026');
  assert.equal(projectFolder(''), undefined);
  assert.equal(projectFolder(undefined), undefined);
});

test('session ouverte avant le mod : dernière réponse du fil principal lue dans son journal', () => {
  const t = jsonl(
    userLine(T0 - 3 * H), req('m1', T0 - 3 * H + 1000), resp('m1', T0 - 3 * H + 5000, usage(10, 90)),
    userLine(T0 - 2 * H), req('m2', T0 - 2 * H + 500),
    resp('m2', T0 - 2 * H + 3000, usage(900, 50)),
    // Un résultat d'outil s'intercale entre deux blocs de la même réponse.
    userLine(T0 - 2 * H + 4000, 'résultat'),
    resp('m2', T0 - 2 * H + 9000, usage(900, 50)),
    JSON.stringify({ type: 'system', subtype: 'turn_duration', timestamp: ts(T0 - 2 * H + 9500) }),
    // Un sous-agent plus récent : son cache n'est pas celui du fil principal.
    resp('s1', T0 - H, usage(5, 5), { isSidechain: true }),
    // Réponse « synthétique » (erreur d'API) : ignorée.
    JSON.stringify({ type: 'assistant', isSidechain: false, timestamp: ts(T0 - H), message: { id: 'x', model: '<synthetic>', usage: usage(0, 0) } }),
  );
  // L'heure retenue est celle de l'envoi de la requête : c'est de là que court le cache.
  assert.deepEqual(findLastResponse(t), { response: { at: T0 - 2 * H + 500, read: 900, written: 50, fresh: 4, model: 'claude-x' }, ttl: '1h' });
  // Sans ligne de requête : le 1er bloc, malgré le résultat d'outil intercalé, moins la marge de prudence.
  const withoutRequest = t.split('\n').filter((l) => !l.includes('"api-request"')).join('\n');
  assert.equal(findLastResponse(withoutRequest).response.at, T0 - 2 * H + 3000 - SEND_MARGIN_MS);
  // Une requête datée après la réponse (incohérente) est ignorée.
  assert.equal(findLastResponse(jsonl(resp('m', T0, usage(1, 1)), req('m', T0 + 5000))).response.at, T0 - SEND_MARGIN_MS);
  // Un message de l'utilisateur qui cite « "type":"assistant" » ne trompe pas la remontée.
  const trap = jsonl(resp('m2', T0 - 60_000, usage(1, 1)), userLine(T0 - 30_000, '"type":"assistant"'), req('m3', T0 - 12_000), resp('m3', T0 - 10_000, usage(7, 0, 0, 0)));
  assert.deepEqual(findLastResponse(trap), { response: { at: T0 - 12_000, read: 7, written: 0, fresh: 4, model: 'claude-x' } });
  // Écriture sur 5 min ; dernière ligne coupée (écriture en cours) ignorée ; fins de ligne Windows.
  assert.equal(findLastResponse(`${resp('m', T0, usage(0, 40, 0, 40))}\r\n{"type":"assis`).ttl, '5m');
  // Une compaction après la dernière réponse : l'ancien cache ne sert plus.
  assert.equal(findLastResponse(jsonl(resp('m', T0 - H, usage(1, 1)), JSON.stringify({ type: 'system', subtype: 'compact_boundary', timestamp: ts(T0) }))), undefined);
  // Une compaction plus ancienne ne gêne pas.
  assert.equal(findLastResponse(jsonl(JSON.stringify({ type: 'system', subtype: 'compact_boundary' }), userLine(T0 - H), resp('m', T0, usage(3, 0)))).response.read, 3);
  // Rien d'exploitable.
  assert.equal(findLastResponse(''), undefined);
  assert.equal(findLastResponse(undefined), undefined);
  assert.equal(findLastResponse(jsonl(userLine(T0), 'pas du json')), undefined);
  // Ce que la lecture donne s'affiche comme une réponse vue en direct.
  const { response } = findLastResponse(t);
  assert.equal(cacheState(response, TTL['1h'], T0 - 2 * H + 60_000).state, 'warm');
});
