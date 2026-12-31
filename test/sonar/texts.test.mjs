import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textsFor } from '../../plugin/core/texts.mjs';

test('/sonar ttl alone: the duration and its origin, in French and English', () => {
  const said = (language) => [['1h', true], ['5m', false], [undefined, false], [undefined, true]].map((a) => textsFor(language).ttlState(...a).split('. /sonar ')[0]);
  assert.deepEqual(said('fr'), ['Durée du cache : 1h (forcée)', 'Durée du cache : 5m (détectée)', "Durée du cache : inconnue pour l'instant", "Durée du cache : inconnue pour l'instant"]);
  assert.deepEqual(said('en'), ['Cache lifetime: 1h (forced)', 'Cache lifetime: 5m (detected)', 'Cache lifetime: not known yet', 'Cache lifetime: not known yet']);
  assert.match(textsFor('fr').ttlState('1h', true), / \/sonar ttl 5m \| 1h \| auto pour la changer\.$/);
  assert.match(textsFor('en').ttlState('1h', true), / \/sonar ttl 5m \| 1h \| auto to change it\.$/);
});

test('state line: never says forced without a lifetime, and reports hidden state', () => {
  assert.equal(textsFor('fr').state(false, undefined, true), 'Sonar : pied, durée du cache inconnue.');
  assert.equal(textsFor('en').state(false, undefined, true), 'Sonar: footer, cache lifetime unknown.');
  assert.equal(textsFor('fr').state(true, '1h', true), 'Sonar : pied + bandeau, durée du cache 1h (forcée).');
  assert.equal(textsFor('en').state(true, '1h', true), 'Sonar: footer + banner, cache lifetime 1h (forced).');
  assert.equal(textsFor('fr').state(true, '1h', true, true), 'Sonar : masqué, durée du cache 1h (forcée).');
  assert.equal(textsFor('en').state(true, '1h', true, true), 'Sonar: hidden, cache lifetime 1h (forced).');
  assert.equal(textsFor('fr').state(false, undefined, true, true), 'Sonar : masqué, durée du cache inconnue.');
  assert.equal(textsFor('en').state(false, undefined, true, true), 'Sonar: hidden, cache lifetime unknown.');
});
