import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  H, iso, withTempDir, callTool, bucket, useFakeHome,
} from './antigravity-helpers.mjs';
import { applyCommand, parseAgyCommand } from '../../plugin/antigravity/lib/commands.mjs';
import { resolveAgyQuotaLogPath } from '../../plugin/antigravity/lib/quota-log.mjs';
import {
  USAGE_FILE, detectHostLocale, loadState, loadUserConfig, saveState, saveUserConfig,
} from '../../plugin/antigravity/lib/store.mjs';
import { readConfig } from '../../plugin/core/config.mjs';

useFakeHome();

test('parseAgyCommand & resolveAgyQuotaLogPath', () => {
  assert.deepEqual(parseAgyCommand('banner'), { banner: true });
  assert.deepEqual(parseAgyCommand('bandeau off'), { banner: false });
  assert.deepEqual(parseAgyCommand('ttl 1h'), { ttl: '1h' });
  assert.deepEqual(parseAgyCommand('ttl'), { showTtl: true });
  assert.deepEqual(parseAgyCommand('lang fr'), { language: 'fr' });
  assert.deepEqual(parseAgyCommand('clock 12h'), { clock: '12h' });
  assert.deepEqual(parseAgyCommand('log on'), { quotaLog: true });
  assert.deepEqual(parseAgyCommand('journal off'), { quotaLog: false });
  assert.deepEqual(parseAgyCommand('refresh'), { refresh: true });
  assert.deepEqual(parseAgyCommand('dashboard'), { dashboard: true });
  assert.deepEqual(parseAgyCommand('tableau'), { dashboard: true });
  assert.equal(parseAgyCommand('bogus').error, 'bogus');

  assert.equal(resolveAgyQuotaLogPath('', '/Users/test', '/Users/test/.gemini/sonar'), '/Users/test/.gemini/sonar/quota-log.jsonl');
  assert.equal(resolveAgyQuotaLogPath('~/custom/q.jsonl', '/Users/test'), '/Users/test/custom/q.jsonl');
  assert.equal(resolveAgyQuotaLogPath('~\\custom\\q.jsonl', '/Users/test'), '/Users/test/custom/q.jsonl');
  const absolute = process.platform === 'win32' ? 'D:/tmp/q.jsonl' : '/var/tmp/q.jsonl';
  assert.equal(resolveAgyQuotaLogPath(absolute, '/Users/test'), absolute);
});

test('/sonar lang and clock: confirmed in the language now in use', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const say = async (args) => (await callTool('sonar_open', { args }, opts)).structuredContent;
    for (const [args, message] of [
      ['lang fr', 'Langue : français.'], ['clock 24h', 'Horloge : 24h.'], ['horloge auto', 'Horloge : automatique.'],
      ['lang en', 'Language: English.'], ['clock 12h', 'Clock: 12h.'], ['clock auto', 'Clock: automatic.'],
      // The model may leave the command's name in.
      ['/sonar clock 24h', 'Clock: 24h.'],
    ]) {
      assert.equal((await say(args)).message, message);
      const [name, value] = args.replace('/sonar ', '').split(' ');
      assert.equal(loadUserConfig(dir)[name === 'lang' ? 'language' : 'clock'], value);
    }
    assert.equal((await say('/sonar')).message, null);
    // Automatic: the machine's language, whatever was chosen before.
    for (const before of ['fr', 'en']) {
      await say(`lang ${before}`);
      const auto = await say('lang auto');
      assert.equal(auto.message, readConfig({}, detectHostLocale()).language === 'fr' ? 'Langue : automatique.' : 'Language: automatic.');
      assert.equal(loadUserConfig(dir).language, 'auto');
    }
  });
});

test('/sonar ttl alone: the lifetime in use and where it comes from, nothing saved', async () => {
  await withTempDir(async (dir) => {
    const [dataDir, transcript] = [path.join(dir, 'data'), path.join(dir, 'transcript.jsonl')];
    const opts = { dataDir, homeDir: dir, skipUsageFetch: true };
    // One turn per [minutes ago, tokens read from the cache].
    const session = (model, ...turns) => {
      fs.writeFileSync(transcript, turns.map(([min, read]) => JSON.stringify({
        type: 'PLANNER_RESPONSE', created_at: iso(Date.now() - min * 60_000), model, input_tokens: 1000, cache_read_tokens: read, output_tokens: 0,
      })).join('\n'));
      fs.writeFileSync(path.join(dataDir, 'sessions.json'), JSON.stringify([{ conversationId: 's1', transcriptPath: transcript, updatedAt: Date.now() }]));
    };
    const ask = async (args) => {
      const { content, structuredContent } = await callTool('sonar_open', { args, conversationId: 's1' }, opts);
      // The panel and the conversation get the same sentence.
      assert.ok(content[0].text.startsWith(`${structuredContent.message}\n`));
      return structuredContent.message;
    };
    const change = ' /sonar ttl 5m | 1h | auto to change it.';
    saveUserConfig({ language: 'en' }, dataDir);
    session('claude-opus-5-6', [1, 9000]);
    assert.equal(await ask('ttl'), `Cache lifetime: not known yet.${change}`);
    session('claude-opus-5-6', [40, 9000], [10, 9000]);
    assert.equal(await ask('/sonar ttl'), `Cache lifetime: 1h (detected).${change}`);
    session('gemini-4-neon-high', [1, 9000]);
    assert.equal(await ask('ttl'), 'Cache lifetime: not fixed for Gemini. /sonar ttl 5m | 1h to force it.');
    session('gemini-4-neon-high', [40, 9000], [10, 9000]);
    assert.equal(await ask('ttl'), 'Cache lifetime: not fixed for Gemini (already reused after 30 min). /sonar ttl 5m | 1h to force it.');
    assert.deepEqual(loadUserConfig(dataDir), { language: 'en' });
    await ask('ttl 5m');
    assert.equal(await ask('ttl'), `Cache lifetime: 5m (forced).${change}`);
    assert.match(await ask('ttl 10m'), /^unknown argument: "ttl 10m"/);

    await ask('lang fr');
    assert.equal(await ask('ttl'), 'Durée du cache : 5m (forcée). /sonar ttl 5m | 1h | auto pour la changer.');
    await ask('ttl auto');
    assert.equal(await ask('ttl'), 'Durée du cache : pas de durée fixe pour Gemini (déjà relu après 30 min). /sonar ttl 5m | 1h pour la forcer.');
  });
});

test('/sonar refresh: says so when the measurement failed, and only then', async () => {
  await withTempDir(async (dir) => {
    const cwd = process.cwd();
    const back = process.env.SONAR_AGY_BIN;
    process.env.SONAR_AGY_BIN = path.join(dir, 'no-such-agy');
    try {
      const refresh = async (opts) => (await callTool('sonar_open', { args: 'refresh' }, { dataDir: dir, homeDir: dir, ...opts })).structuredContent.message;
      saveUserConfig({ language: 'en' }, dir);
      assert.equal(await refresh(), 'Limits not refreshed: agy CLI not found.');
      // Older figures still on screen are not a success either.
      saveState({ usage: { groups: [{ id: 'gemini', quotas: [{ kind: 'five_hour', percentUsed: 30 }] }], fetchedAt: Date.now() - H } }, dir, USAGE_FILE);
      assert.equal(await refresh(), 'Limits not refreshed: agy CLI not found.');
      saveUserConfig({ language: 'fr' }, dir);
      assert.equal(await refresh(), 'Quotas non actualisés : commande agy introuvable.');
      // Switching language while the error is still in backoff translates the error immediately without re-running agy.
      assert.equal((await callTool('sonar_snapshot', {}, { dataDir: dir, homeDir: dir, skipUsageFetch: true })).structuredContent.usage.error, 'commande agy introuvable');
      saveUserConfig({ language: 'en' }, dir);
      assert.equal((await callTool('sonar_snapshot', {}, { dataDir: dir, homeDir: dir, skipUsageFetch: true })).structuredContent.usage.error, 'agy CLI not found');
      saveUserConfig({ language: 'fr' }, dir);
      // Other canonical agy usage errors also localize in French.
      for (const [raw, expected] of [
        ['agy usage timed out', 'délai dépassé pour agy usage'],
        ['agy usage failed (unreadable answer)', "échec d'agy usage (réponse illisible)"],
        ['agy not started: SONAR_AGY_BIN must name agy.exe, not a .cmd or .bat file', 'agy non lancé : SONAR_AGY_BIN doit désigner agy.exe, pas un fichier .cmd ni .bat'],
      ]) {
        saveState({ lastUsageError: raw, failedAt: Date.now() }, dir, USAGE_FILE);
        assert.equal((await callTool('sonar_snapshot', {}, { dataDir: dir, homeDir: dir, skipUsageFetch: true })).structuredContent.usage.error, expected);
      }
      // Then `agy` answers (Node running a file called `usage`), while another process holds the lock: the old error
      // cannot be erased, but this measurement went well.
      const measured = (pct) => fs.writeFileSync(path.join(dir, 'usage'), `console.log(${JSON.stringify(JSON.stringify({ data: { groups: [{ name: 'Gemini Models', buckets: [bucket('gemini-5h', pct, Date.now() + H)] }] } }))})`);
      process.env.SONAR_AGY_BIN = process.execPath;
      process.chdir(dir);
      measured(40);
      fs.writeFileSync(path.join(dir, '.lock'), '');
      assert.equal(await refresh(), 'Mesures actualisées.');
      fs.rmSync(path.join(dir, '.lock'));
      saveUserConfig({ language: 'en' }, dir);
      assert.equal(await refresh(), 'Readings refreshed.');
      // Measured again although the last figures are seconds old.
      measured(60);
      assert.equal(await refresh(), 'Readings refreshed.');
      assert.equal(loadState(dir, USAGE_FILE).usage.groups[0].quotas[0].percentUsed, 60);
    } finally {
      process.chdir(cwd);
      if (back === undefined) delete process.env.SONAR_AGY_BIN;
      else process.env.SONAR_AGY_BIN = back;
    }
  });
});

test('applyCommand: strips /sonar, /sonar:sonar and :sonar prefixes (agy CLI)', async () => {
  await withTempDir((dir) => {
    saveUserConfig({ language: 'fr' }, dir);
    assert.deepEqual(applyCommand('/sonar:sonar', dir, dir), { forceRefresh: false });
    assert.deepEqual(applyCommand(':sonar', dir, dir), { forceRefresh: false });

    const r1 = applyCommand('/sonar:sonar lang en', dir, dir);
    assert.equal(r1.message, 'Language: English.');
    assert.equal(loadUserConfig(dir).language, 'en');

    saveUserConfig({ language: 'fr' }, dir);
    const r2 = applyCommand(':sonar lang en', dir, dir);
    assert.equal(r2.message, 'Language: English.');
    assert.equal(loadUserConfig(dir).language, 'en');

    const r3 = applyCommand('/sonar:sonar banner', dir, dir);
    assert.equal(r3.message, 'Banner turned on in the CLI status line.');
    assert.equal(loadUserConfig(dir).banner, true);

    // Help wording uses the unified CLI status line name in both languages.
    const helpEn = applyCommand('unknown-cmd', dir, dir).message;
    assert.match(helpEn, /in the CLI status line/);
    assert.match(helpEn, /show the CLI status line/);
    assert.doesNotMatch(helpEn, /CLI statusLine/);
    saveUserConfig({ language: 'fr' }, dir);
    const helpFr = applyCommand('unknown-cmd', dir, dir).message;
    assert.match(helpFr, /dans la ligne d'état du CLI/);
    assert.match(helpFr, /affiche la ligne d'état du CLI/);
    assert.doesNotMatch(helpFr, /statusLine CLI|barre d'état/);
  });
});
