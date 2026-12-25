import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, SEGMENTS, hostLanguage, parseCommand, readConfig, systemLocale } from '../core/config.mjs';
import { FR } from './helpers.mjs';

test('langue du système (LC_ALL, LC_MESSAGES, puis LANG) : Linux et macOS en terminal', () => {
  assert.equal(systemLocale(undefined, undefined, 'fr_FR.UTF-8'), 'fr-FR');
  assert.equal(systemLocale('', '', 'en_US.UTF-8'), 'en-US');
  assert.equal(systemLocale('de_DE@euro', undefined, 'fr_FR.UTF-8'), 'de-DE'); // LC_ALL l'emporte
  assert.equal(systemLocale(undefined, 'fr_FR.UTF-8', 'en_US.UTF-8'), 'fr-FR'); // puis LC_MESSAGES
  assert.equal(systemLocale(undefined, undefined, 'fr'), 'fr');
  assert.equal(systemLocale(undefined, undefined, 'C.UTF-8'), ''); // « pas de langue » : on garde Intl
  assert.equal(systemLocale('C', undefined, 'fr_FR.UTF-8'), ''); // LC_ALL=C impose la langue neutre
  assert.equal(systemLocale(undefined, undefined, 'POSIX'), '');
  assert.equal(systemLocale(undefined, undefined, undefined), ''); // Windows : rien de posé
});

test('langue retenue : Intl, sauf en-US ou rien (Linux) où celle du système l’emporte', () => {
  assert.equal(hostLanguage('en-US', 'fr-FR'), 'fr-FR'); // Linux en français
  assert.equal(hostLanguage('fr-FR', 'en-US'), 'fr-FR'); // Windows français, LANG héritée d'un terminal
  assert.equal(hostLanguage('en-US', ''), 'en-US'); // Linux en C.UTF-8
  assert.equal(hostLanguage('', 'fr-FR'), 'fr-FR');
  assert.equal(hostLanguage('de-DE', ''), 'de-DE');
  assert.equal(readConfig({}, hostLanguage('en-US', 'fr-FR')).language, 'fr');
  assert.equal(readConfig({}, hostLanguage('en-US', 'en-GB')).clock, '24h');
});

test('config : défauts, langue auto selon la locale, valeurs invalides ignorées', () => {
  assert.deepEqual(readConfig(), { ...DEFAULTS, language: 'en', clock: '24h' });
  assert.equal(readConfig({ language: 'auto' }, 'fr-FR').language, 'fr');
  assert.equal(readConfig({ language: 'auto' }, 'de-DE').language, 'en');
  assert.equal(readConfig({ language: 'auto' }, 'en-US').clock, '12h');
  assert.equal(readConfig({ language: 'auto' }, 'en-GB').clock, '24h');
  assert.equal(readConfig({ language: 'en', clock: '24h' }, 'en-US').clock, '24h');
  assert.deepEqual(readConfig({ quotaWarn: -5, quotaAlert: 90 }).quota, DEFAULTS.quota); // hors bornes
  assert.deepEqual(readConfig({ segments: 'depot,cout' }).segments, ['repo', 'cost']); // noms d'avant, toujours lus
  assert.deepEqual(readConfig({ segments: 'rien' }).segments, SEGMENTS); // aucun reconnu : tout
  assert.deepEqual(readConfig({ protectedBranches: 'Main, develop' }).branches, ['main', 'develop']);
  assert.deepEqual(readConfig({ protectedBranches: '' }).branches, []);
  assert.equal(readConfig({ banner: true }).banner, true);
  assert.equal(readConfig({ banner: 'oui' }).banner, false);
  // Ancienne option `placement` (d'avant la 0.8.0) : plus lue depuis la 0.9.0, seule `banner` décide.
  assert.equal(readConfig({ placement: 'banner' }).banner, false);
  assert.equal(readConfig({ placement: 'bandeau', banner: false }).banner, false);
});

test('commande /sonar, en français et en anglais', () => {
  assert.deepEqual(parseCommand(''), { help: true });
  assert.deepEqual(parseCommand(' Bandeau '), { banner: true });
  assert.deepEqual(parseCommand('banner'), { banner: true });
  assert.deepEqual(parseCommand('bandeau on'), { banner: true });
  assert.deepEqual(parseCommand('Banner OFF'), { banner: false });
  assert.deepEqual(parseCommand('bandeau off'), { banner: false });
  for (const a of ['pied', 'footer', 'indice', 'hint', 'ligne', 'status', 'bandeau non', 'bandeau off on']) assert.equal(parseCommand(a).error, a);
  assert.deepEqual(parseCommand('ttl 5m'), { ttl: '5m' });
  assert.deepEqual(parseCommand(' TTL '), { showTtl: true });
  assert.deepEqual(parseCommand('masquer'), { hidden: true });
  assert.deepEqual(parseCommand('hide'), { hidden: true });
  assert.deepEqual(parseCommand('show'), { hidden: false });
  assert.equal(parseCommand('ttl 10m').error, 'ttl 10m');
  assert.ok(parseCommand('pied bandeau').error);
});
