import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEFAULTS, SEGMENTS, hostLanguage, parseCommand, readConfig, systemLocale } from '../../plugin/core/config.mjs';
import { FR } from './helpers.mjs';

test('system language (LC_ALL, LC_MESSAGES, then LANG): Linux and macOS in a terminal', () => {
  assert.equal(systemLocale(undefined, undefined, 'fr_FR.UTF-8'), 'fr-FR');
  assert.equal(systemLocale('', '', 'en_US.UTF-8'), 'en-US');
  assert.equal(systemLocale('de_DE@euro', undefined, 'fr_FR.UTF-8'), 'de-DE'); // LC_ALL wins
  assert.equal(systemLocale(undefined, 'fr_FR.UTF-8', 'en_US.UTF-8'), 'fr-FR'); // then LC_MESSAGES
  assert.equal(systemLocale(undefined, undefined, 'fr'), 'fr');
  assert.equal(systemLocale(undefined, undefined, 'C.UTF-8'), ''); // "no language": keep Intl
  assert.equal(systemLocale('C', undefined, 'fr_FR.UTF-8'), ''); // LC_ALL=C imposes the neutral language
  assert.equal(systemLocale(undefined, undefined, 'POSIX'), '');
  assert.equal(systemLocale(undefined, undefined, undefined), ''); // Windows: nothing set
});

test('kept language: Intl, except en-US or none (Linux) where the system one wins', () => {
  assert.equal(hostLanguage('en-US', 'fr-FR'), 'fr-FR'); // Linux in French
  assert.equal(hostLanguage('fr-FR', 'en-US'), 'fr-FR'); // French Windows, LANG inherited from a terminal
  assert.equal(hostLanguage('en-US', ''), 'en-US'); // Linux in C.UTF-8
  assert.equal(hostLanguage('', 'fr-FR'), 'fr-FR');
  assert.equal(hostLanguage('de-DE', ''), 'de-DE');
  assert.equal(readConfig({}, hostLanguage('en-US', 'fr-FR')).language, 'fr');
  assert.equal(readConfig({}, hostLanguage('en-US', 'en-GB')).clock, '24h');
});

test('config: defaults, auto language from the locale, invalid values ignored', () => {
  assert.deepEqual(readConfig(), { ...DEFAULTS, language: 'en', clock: '24h' });
  assert.equal(readConfig({ language: 'auto' }, 'fr-FR').language, 'fr');
  assert.equal(readConfig({ language: 'auto' }, 'de-DE').language, 'en');
  assert.equal(readConfig({ language: 'auto' }, 'en-US').clock, '12h');
  assert.equal(readConfig({ language: 'auto' }, 'en-GB').clock, '24h');
  assert.equal(readConfig({ language: 'en', clock: '24h' }, 'en-US').clock, '24h');
  assert.deepEqual(readConfig({ quotaWarn: -5, quotaAlert: 90 }).quota, DEFAULTS.quota); // out of bounds
  assert.deepEqual(readConfig({ segments: 'depot,cout' }).segments, ['repo', 'cost']); // old names, still read
  assert.deepEqual(readConfig({ segments: 'rien' }).segments, SEGMENTS); // none recognized: all
  assert.deepEqual(readConfig({ protectedBranches: 'Main, develop' }).branches, ['main', 'develop']);
  assert.deepEqual(readConfig({ protectedBranches: '' }).branches, []);
  assert.equal(readConfig({ banner: true }).banner, true);
  assert.equal(readConfig({ banner: 'oui' }).banner, false);
  // Old `placement` option: no longer read, only `banner` decides.
  assert.equal(readConfig({ placement: 'banner' }).banner, false);
  assert.equal(readConfig({ placement: 'bandeau', banner: false }).banner, false);
  // Custom quotaLogPath stays available via logPath even when quotaLog is off.
  assert.equal(readConfig({ quotaLog: false, quotaLogPath: ' /custom/q.jsonl ' }).log, null);
  assert.equal(readConfig({ quotaLog: false, quotaLogPath: ' /custom/q.jsonl ' }).logPath, '/custom/q.jsonl');
  assert.equal(readConfig({ quotaLog: true, quotaLogPath: '/custom/q.jsonl' }).log, '/custom/q.jsonl');
  assert.equal(readConfig({ quotaLog: true, quotaLogPath: '/custom/q.jsonl' }).logPath, '/custom/q.jsonl');
  // Background dashboard refresh: on by default, `dashboardAuto: false` disables it, the interval is in minutes.
  assert.equal(readConfig().dashboardAuto, true);
  assert.equal(readConfig({ dashboardAuto: false }).dashboardAuto, false);
  assert.equal(readConfig({ dashboardEveryMin: 10 }).dashboardEveryMs, 600_000);
  assert.equal(readConfig({ dashboardEveryMin: 0 }).dashboardEveryMs, DEFAULTS.dashboardEveryMs); // out of bounds
  assert.equal(readConfig({ dashboardEveryMin: 1.5 }).dashboardEveryMs, DEFAULTS.dashboardEveryMs); // not whole
  assert.equal(readConfig({ dashboardEveryMin: 2000 }).dashboardEveryMs, DEFAULTS.dashboardEveryMs);
});

test('plugin options: the defaults declared, written under each field and used are the same', () => {
  const { userConfig } = JSON.parse(fs.readFileSync(new URL('../../plugin/.claude-plugin/plugin.json', import.meta.url), 'utf8'));
  const declared = Object.fromEntries(Object.entries(userConfig).map(([k, o]) => [k, o.default]));
  assert.deepEqual(declared, {
    language: 'auto', clock: 'auto', banner: DEFAULTS.banner, segments: SEGMENTS.join(','),
    paceWarn: DEFAULTS.pace.warn, paceAlert: DEFAULTS.pace.alert, quotaWarn: DEFAULTS.quota.warn, quotaAlert: DEFAULTS.quota.alert,
    protectedBranches: DEFAULTS.branches.join(','), quotaLog: false, quotaLogPath: DEFAULTS.logPath,
    dashboardAuto: DEFAULTS.dashboardAuto, dashboardEveryMin: DEFAULTS.dashboardEveryMs / 60_000,
  });
  for (const locale of ['', 'fr-FR', 'en-US']) assert.deepEqual(readConfig(declared, locale), readConfig({}, locale), locale);
  // The host leaves texts and numbers never set empty: the description is the only place where the user sees the default.
  for (const [key, o] of Object.entries(userConfig)) {
    const said = key === 'quotaLogPath' ? 'Default, when empty: ~/.claude/sonar/quota-log.jsonl' : `Default: ${o.default === false ? 'off' : o.default}`;
    assert.ok(o.description.endsWith(said), key);
  }
});

test('/sonar command, in French and English', () => {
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
  assert.deepEqual(parseCommand('dashboard'), { dashboard: true });
  assert.deepEqual(parseCommand('tableau'), { dashboard: true });
  assert.deepEqual(parseCommand('board'), { dashboard: true });
  assert.equal(parseCommand('ttl 10m').error, 'ttl 10m');
  assert.ok(parseCommand('pied bandeau').error);
});
