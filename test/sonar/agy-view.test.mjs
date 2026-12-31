import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { T0, REPO_ROOT, withTempDir, callTool, mountPanel, useFakeHome } from './antigravity-helpers.mjs';
import { saveUserConfig } from '../../plugin/antigravity/lib/store.mjs';
import { buildSonarView, formatUsageError } from '../../plugin/antigravity/lib/view.mjs';
import { RESOURCES, TOOLS } from '../../plugin/antigravity/bin/mcp-server.mjs';

useFakeHome();

test('Gemini cache in auto: warm 5 min, uncertain up to 3 h with what the session proved, then cold', () => {
  const at = (min, extra = {}) => {
    const model = extra.model ?? 'gemini-4-neon-high';
    const v = buildSonarView({ model, cache: { at: T0 - min * 60_000, read: 9000, written: 0, fresh: 1000, model: model }, reusedAfterMs: 25.9 * 60_000, ...extra }, T0, { language: 'en', clock: '24h', ...extra.cfg });
    const { value, detail } = v.allGauges.find((el) => el.key === 'cache');
    return [value, detail, v.footer[0].value];
  };
  assert.deepEqual([at(4)[0], at(4)[2]], ['warm', '🔥']);
  assert.match(at(4)[1], /^90% reused, at least until /);
  for (const min of [6, 59, 60, 179]) assert.deepEqual(at(min), ['uncertain', 'already reused after 25 min', '❔']);
  assert.deepEqual(at(180), ['cold', '', '❄️']);
  // Nothing proved past the 5 minutes it always lasts: nothing to add.
  assert.deepEqual(at(60, { reusedAfterMs: 5 * 60_000 }), ['uncertain', '', '❔']);
  assert.deepEqual(at(60, { reusedAfterMs: undefined }), ['uncertain', '', '❔']);
  assert.deepEqual(at(60, { cfg: { language: 'fr' } }).slice(0, 2), ['incertain', 'déjà relu après 25 min']);
  // A forced lifetime wins, and Claude keeps its own limit of one hour.
  assert.equal(at(60, { ttlForced: '1h' })[0], 'cold');
  // A lifetime deduced from turns that do not name their model is not Gemini's.
  assert.equal(at(20, { inferredTtl: '1h' })[0], 'uncertain');
  assert.deepEqual(at(59, { model: 'claude-opus-5-6' }), ['uncertain', '', '❔']);
  assert.equal(at(60, { model: 'claude-opus-5-6' })[0], 'cold');
});

test('Antigravity has no footer: no text shown there names one, the banner is in the CLI status line', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const seen = [];
    // Every string of an answer, whatever its key ("footer" is one).
    const collect = (v) => { if (typeof v === 'string') seen.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(collect); };
    const said = {};
    for (const lang of ['en', 'fr']) {
      saveUserConfig({ language: lang }, dir);
      // The unknown argument is answered with the help.
      for (const args of ['', 'bogus', 'banner', 'banner off', 'ttl', 'ttl 5m', 'ttl auto', 'hide', 'show', 'clock 24h', 'log on', 'log off', 'refresh', 'banner']) {
        const answer = await callTool('sonar_open', { args }, opts);
        collect(answer);
        (said[lang] ??= {})[args] = [answer.structuredContent.message, answer.structuredContent.stateLine];
      }
      collect(await callTool('sonar_set_config', { banner: true }, opts));
      collect(await callTool('sonar_set_config', { quotaLogPath: 'x.txt' }, opts));
      const p = await mountPanel(opts, (panel) => panel.snap({}, { lang }));
      p.click('btn-settings');
      const shown = (p.html() + p.settings.innerHTML).replace(/<[^>]*>/g, ' ');
      assert.ok(shown.includes(said[lang].banner[1]), 'the state line is at the bottom of the panel');
      seen.push(shown);
    }
    collect([TOOLS, RESOURCES]);
    // Every word of the panel, whatever its state, and what the main READMEs say of the CLI.
    const read = (file) => fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    seen.push(/^const STRINGS = [^]*?^};/m.exec(read('plugin/antigravity/ui/app.js'))[0]);
    for (const file of ['README.md', 'README.fr.md']) {
      const lines = read(file).split('\n').filter((l) => l.includes('Antigravity CLI'));
      assert.ok(lines.length > 0, file);
      seen.push(...lines);
    }
    for (const file of ['.antigravity-plugin/plugin.json', 'antigravity/skills/sonar/SKILL.md']) seen.push(read(`plugin/${file}`));
    // The plugin's own README also covers Claude, which has a footer.
    for (const file of ['README.md', 'README.fr.md']) {
      const part = read(`plugin/${file}`).replaceAll('\r', '').split('\n## Antigravity\n')[1];
      assert.ok(part, file);
      seen.push(part);
    }
    assert.deepEqual(seen.filter((s) => /\b(pied|footer)/i.test(s)), []);
    assert.deepEqual(seen.filter((s) => /barre d'état/i.test(s)), []);

    assert.deepEqual(said.fr.banner, ["Bandeau activé dans la ligne d'état du CLI.", 'Bandeau du CLI activé, durée du cache inconnue.']);
    assert.deepEqual(said.fr['banner off'], ["Bandeau retiré de la ligne d'état du CLI.", 'Bandeau du CLI désactivé, durée du cache inconnue.']);
    assert.equal(said.fr['ttl 5m'][1], 'Bandeau du CLI désactivé, durée du cache 5m (forcée).');
    assert.equal(said.fr.hide[1], "Ligne d'état du CLI masquée, durée du cache inconnue.");
    assert.equal(said.fr.show[1], 'Bandeau du CLI désactivé, durée du cache inconnue.');
    assert.deepEqual(said.en.banner, ['Banner turned on in the CLI status line.', 'CLI banner on, cache lifetime unknown.']);
    assert.deepEqual(said.en['banner off'], ['Banner removed from the CLI status line.', 'CLI banner off, cache lifetime unknown.']);
    assert.equal(said.en['ttl 5m'][1], 'CLI banner off, cache lifetime 5m (forced).');
    assert.equal(said.en.hide[1], 'CLI status line hidden, cache lifetime unknown.');
    assert.equal(said.en.show[1], 'CLI banner off, cache lifetime unknown.');
  });
});

test('buildSonarView: hidden status line overrides banner state line without losing banner setting', () => {
  const enHidden = buildSonarView({ bannerOverride: true, hidden: true, ttlForced: '1h' }, T0, { language: 'en' });
  assert.equal(enHidden.bannerOn, true);
  assert.equal(enHidden.hidden, true);
  assert.equal(enHidden.stateLine, 'CLI status line hidden, cache lifetime 1h (forced).');

  const enNoTtl = buildSonarView({ bannerOverride: false, hidden: true }, T0, { language: 'en' });
  assert.equal(enNoTtl.stateLine, 'CLI status line hidden, cache lifetime unknown.');

  const frHidden = buildSonarView({ bannerOverride: true, hidden: true, ttlForced: '5m' }, T0, { language: 'fr' });
  assert.equal(frHidden.bannerOn, true);
  assert.equal(frHidden.hidden, true);
  assert.equal(frHidden.stateLine, "Ligne d'état du CLI masquée, durée du cache 5m (forcée).");

  const frShown = buildSonarView({ bannerOverride: true, hidden: false, ttlForced: '5m' }, T0, { language: 'fr' });
  assert.equal(frShown.stateLine, 'Bandeau du CLI activé, durée du cache 5m (forcée).');
});

test('formatUsageError: localizes canonical agy usage errors and strips unsafe or legacy strings', () => {
  for (const empty of [undefined, null, '', 42]) {
    assert.equal(formatUsageError(empty, 'en'), undefined);
    assert.equal(formatUsageError(empty, 'fr'), undefined);
  }
  const cases = [
    [
      'agy not started: SONAR_AGY_BIN must name agy.exe, not a .cmd or .bat file',
      'agy not started: SONAR_AGY_BIN must name agy.exe, not a .cmd or .bat file',
      'agy non lancé : SONAR_AGY_BIN doit désigner agy.exe, pas un fichier .cmd ni .bat',
    ],
    ['agy CLI not found', 'agy CLI not found', 'commande agy introuvable'],
    ['agy usage timed out', 'agy usage timed out', 'délai dépassé pour agy usage'],
    ['agy usage failed (unreadable answer)', 'agy usage failed (unreadable answer)', "échec d'agy usage (réponse illisible)"],
    ['agy usage failed (1)', 'agy usage failed (1)', "échec d'agy usage (1)"],
    ['agy usage failed (EINVAL)', 'agy usage failed (EINVAL)', "échec d'agy usage (EINVAL)"],
    ['agy usage failed (EBUSY)', 'agy usage failed (EBUSY)', "échec d'agy usage (EBUSY)"],
    ['agy usage failed (error)', 'agy usage failed (error)', "échec d'agy usage (erreur)"],
    ['agy usage failed (Error)', 'agy usage failed (Error)', "échec d'agy usage (erreur)"],
    // Legacy or unsafe strings containing local paths must never pass through.
    ['Command failed: C:\\Users\\alice\\agy.exe usage --json', 'agy usage failed', "échec d'agy usage"],
    ['agy usage failed (C:\\Users\\alice\\agy.exe)', 'agy usage failed', "échec d'agy usage"],
    ['agy usage failed (/home/alice/bin/agy)', 'agy usage failed', "échec d'agy usage"],
    ['agy usage failed (foo bar)', 'agy usage failed', "échec d'agy usage"],
  ];
  for (const [raw, en, fr] of cases) {
    assert.equal(formatUsageError(raw, 'en'), en, `en: ${raw}`);
    assert.equal(formatUsageError(raw, 'fr'), fr, `fr: ${raw}`);
  }
});
