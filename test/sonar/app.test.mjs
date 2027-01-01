import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import {
  D, H, MANIFEST, withTempDir, callTool, mountPanel, quota, useFakeHome,
} from './antigravity-helpers.mjs';
import {
  USAGE_FILE, loadUserConfig, saveState, saveUserConfig,
} from '../../plugin/antigravity/lib/store.mjs';
import { recordSession } from '../../plugin/antigravity/lib/conversations.mjs';
import { handleRpcMessage } from '../../plugin/antigravity/bin/mcp-server.mjs';

useFakeHome();

test('panel page: speaks the MCP Apps protocol with no SDK (handshake, theme, size, tool call, notifications, host requests)', async () => {
  await withTempDir(async (dir) => {
    // Temp home and a pinned language: the result must not depend on the machine's locale or real conversations.
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    saveUserConfig({ language: 'en' }, dir);
    const page = (await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'ui://sonar/app.html' } }, opts)).result.contents[0].text;
    // Plain source served inline: one script, nothing to fetch (the host CSP is `default-src 'none'`).
    assert.doesNotMatch(page, /\b(src|href)=|^\s*import\s/m);
    const script = page.match(/<script>([\s\S]*)<\/script>/)[1];

    // The smallest fake of the frame the host gives the page.
    const sent = [];
    const timers = [];
    let onMessage;
    const parent = { postMessage: (msg) => sent.push(msg) };
    const root = { innerHTML: '', querySelectorAll: () => [] };
    const html = { attrs: {}, style: { setProperty(k, v) { this[k] = v; } }, setAttribute(k, v) { this.attrs[k] = v; }, getBoundingClientRect: () => ({ height: 321 }) };
    vm.runInNewContext(script, {
      window: { parent, innerWidth: 400, addEventListener: (type, fn) => { if (type === 'message') onMessage = fn; } },
      document: { documentElement: html, body: {}, visibilityState: 'visible', getElementById: (id) => (id === 'root' ? root : id === 'settings' ? { addEventListener() {} } : null) },
      requestAnimationFrame: (fn) => fn(),
      ResizeObserver: class { observe() {} },
      setTimeout: (fn) => timers.push(fn),
      clearTimeout: () => {},
      setInterval: () => 0,
    });
    const deliver = async (data, source = parent) => {
      onMessage({ source, data });
      await new Promise((resolve) => setImmediate(resolve));
    };
    const last = () => JSON.parse(JSON.stringify(sent.at(-1)));

    // Handshake: ui/initialize, then initialized and the first size once the host answers.
    assert.deepEqual(last(), {
      jsonrpc: '2.0', id: 1, method: 'ui/initialize',
      params: { appInfo: { name: 'Sonar', version: MANIFEST.version }, appCapabilities: {}, protocolVersion: '2026-01-26' },
    });
    await deliver({ jsonrpc: '2.0', id: 1, result: {
      protocolVersion: '2026-01-26', hostInfo: { name: 'host', version: '1' }, hostCapabilities: {},
      hostContext: { theme: 'dark', styles: { variables: { '--color-text-primary': '#fff' } } },
    } });
    assert.deepEqual(sent.slice(1).map((m) => m.method), ['ui/notifications/initialized', 'ui/notifications/size-changed']);
    assert.deepEqual(last().params, { width: 400, height: 321 });
    assert.equal(html.attrs['data-theme'], 'dark');
    assert.equal(html.style.colorScheme, 'dark');
    assert.equal(html.style['--color-text-primary'], '#fff');

    // Mounted with no tool result: the fallback asks the server for a snapshot and renders the answer.
    timers.at(-1)();
    assert.deepEqual(last(), { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'sonar_snapshot', arguments: { forceRefresh: false } } });
    const snapshot = (await handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: last().params }, opts)).result;
    await deliver({ jsonrpc: '2.0', id: 2, result: snapshot });
    assert.match(root.innerHTML, /btn-refresh/);

    // Notifications: a tool result re-renders, a context change re-themes; other frames are ignored.
    const totals = { inputTokens: 1200, cacheReadTokens: 300, outputTokens: 50, turns: 2, cacheHitPct: 20 };
    const fr = { ...snapshot, structuredContent: { ...snapshot.structuredContent, lang: 'fr', session: { ...snapshot.structuredContent.session, totals } } };
    await deliver({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: fr }, {});
    assert.doesNotMatch(root.innerHTML, /Actualiser/);
    await deliver({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: fr });
    assert.match(root.innerHTML, /Actualiser/);
    // The token row is translated too.
    assert.match(root.innerHTML, />neufs</);
    assert.match(root.innerHTML, />sortie · /);
    // An estimate is "~", a minimum "≥", never both.
    const row = async (session, value) => {
      const gauges = [{ key: 'cost', label: 'coût', value, detail: '', level: 'ok' }];
      const structuredContent = { ...fr.structuredContent, gauges, session: { ...fr.structuredContent.session, costEstimated: true, ...session } };
      await deliver({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { ...fr, structuredContent } });
      return root.innerHTML.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
    };
    assert.match(await row({}, '1,23 $'), /Coût ~1,23 \$ \(estimé\) Jetons 1[^≥]*2 tours/);
    assert.match(await row({ costPartial: true, totals: { ...totals, partial: true } }, '≥ 1,23 $'), /Coût ≥ 1,23 \$ \(estimé\) Jetons ≥ 1.*≥ 300.*≥ 50 sortie · ≥ 2 tours/);
    await deliver({ jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { theme: 'light' } });
    assert.equal(html.attrs['data-theme'], 'light');

    // Requests from the host: ping and teardown get an empty result, anything else "method not found".
    await deliver({ jsonrpc: '2.0', id: 'h1', method: 'ping' });
    assert.deepEqual(last(), { jsonrpc: '2.0', id: 'h1', result: {} });
    await deliver({ jsonrpc: '2.0', id: 'h2', method: 'ui/resource-teardown', params: {} });
    assert.deepEqual(last(), { jsonrpc: '2.0', id: 'h2', result: {} });
    await deliver({ jsonrpc: '2.0', id: 'h3', method: 'tools/list' });
    assert.equal(last().error.code, -32601);
  });
});

test('panel page: escapes text, ignores inherited notification names, shows a refused setting', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    saveUserConfig({ language: 'en' }, dir);
    const page = (await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'ui://sonar/app.html' } }, opts)).result.contents[0].text;
    const sent = [];
    let onMessage;
    const parent = { postMessage: (msg) => sent.push(msg) };
    const input = { dataset: { cfgNum: 'paceWarn' }, value: '' };
    const settings = { addEventListener(type, fn) { this[type] = () => fn({ target: input }); } };
    const root = { innerHTML: '', querySelectorAll: () => [] };
    vm.runInNewContext(page.match(/<script>([\s\S]*)<\/script>/)[1], {
      window: { parent, addEventListener: (type, fn) => { onMessage = fn; } },
      document: { getElementById: (id) => ({ root, settings })[id] ?? null },
      setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0,
    });
    const deliver = async (data) => {
      onMessage({ source: parent, data: { jsonrpc: '2.0', ...data } });
      await new Promise((resolve) => setImmediate(resolve));
    };
    for (const method of ['__proto__', 'constructor', 'toString']) await deliver({ method, params: {} });

    const { structuredContent } = await callTool('sonar_snapshot', {}, opts);
    const evil = `"'><img src=x>`;
    const gauge = { key: 'five_hour', label: evil, value: evil, detail: evil, level: 'ok', color: evil, bars: [[evil, evil]] };
    const palette = Object.fromEntries(Object.keys(structuredContent.palette).map((name) => [name, evil]));
    // Two readings: the history curves take their colours from the palette too.
    const entries = [1, 2].map((pct) => ({ five_hour: { pct }, seven_day: { pct } }));
    const quotaLog = { enabled: true, path: evil, entries };
    await deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: { ...structuredContent, gauges: [gauge], message: evil, palette, quotaLog } } });
    assert.match(root.innerHTML, /<polyline/);
    assert.match(root.innerHTML, /width="&quot;&#39;&gt;&lt;img[^"]*" height="6" rx="3" fill="&quot;&#39;&gt;&lt;img/);
    assert.doesNotMatch(root.innerHTML, /<img|"'>/);

    // An emptied number field means "default", not 0.
    settings.change();
    assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1).params)), { name: 'sonar_set_config', arguments: { paceWarn: null } });
    await deliver({ id: sent.at(-1).id, result: { isError: true, content: [{ type: 'text', text: 'Refused <b>value</b>' }] } });
    assert.match(root.innerHTML, /Refused &lt;b&gt;value/);
    settings.change();
    await deliver({ id: sent.at(-1).id, error: { code: -32602, message: 'Refused by host' } });
    assert.match(root.innerHTML, /Refused by host/);
  });
});

test('panel page: "Auto" says what it follows, a choice stays until Auto or /sonar', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const page = (await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'ui://sonar/app.html' } }, opts)).result.contents[0].text;
    const sent = [];
    let onMessage;
    let poll;
    let every;
    let active;
    let focused = true;
    const parent = { postMessage: (msg) => sent.push(msg) };
    const control = () => ({ addEventListener(type, fn) { this[type] = fn; } });
    const picker = control();
    const settings = control();
    const root = { innerHTML: '', querySelectorAll: () => [] };
    vm.runInNewContext(page.match(/<script>([\s\S]*)<\/script>/)[1], {
      window: { parent, innerWidth: 400, addEventListener: (type, fn) => { onMessage = fn; } },
      document: {
        documentElement: { style: {}, getBoundingClientRect: () => ({ height: 1 }) }, body: {}, visibilityState: 'visible',
        get activeElement() { return active; }, hasFocus: () => focused,
        getElementById: (id) => ({ root, settings, 'session-picker': picker })[id] ?? null,
      },
      requestAnimationFrame: (fn) => fn(), ResizeObserver: class { observe() {} },
      setTimeout: () => 0, clearTimeout: () => {}, setInterval: (fn, ms) => { poll = fn; every = ms; },
      Date: class extends Date { static now() { return now; } },
    });
    const deliver = async (data) => {
      onMessage({ source: parent, data: { jsonrpc: '2.0', ...data } });
      await new Promise((resolve) => setImmediate(resolve));
    };
    await deliver({ id: 1, result: {} });

    const { structuredContent: base } = await callTool('sonar_snapshot', {}, opts);
    const now = new Date(2026, 11, 8, 20, 0).getTime();
    const snap = (id) => ({ structuredContent: { ...base, now, lang: 'en', clock: '24h', session: { ...base.session, conversationId: id, model: `model-${id}`, repoName: `repo-${id}`, updatedAt: now - 3 * 60_000 },
      sessions: [
        { conversationId: 'a', repoName: 'x&y', modelName: 'm', updatedAt: now, terminal: false },
        { conversationId: 'b', updatedAt: now - 2 * D, terminal: false },
        { conversationId: 't', repoName: 'term', terminal: true },
      ] } });
    const options = () => [...root.innerHTML.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)</g)].map((m) => `${m[2] ? '*' : ''}${m[1]}=${m[3]}`);
    const asked = () => JSON.parse(JSON.stringify(sent.at(-1).params.arguments));
    const answer = (id) => deliver({ id: sent.at(-1).id, result: snap(id) });
    const choose = (value) => picker.change({ target: { value } });

    await deliver({ method: 'ui/notifications/tool-input', params: { arguments: {} } });
    await deliver({ method: 'ui/notifications/tool-result', params: snap('a') });
    const [auto, a, b, t] = options();
    assert.deepEqual([auto, a, t], ['*=Auto · repo-a · 19:57', 'a=x&amp;y · m · 20:00', 't=term']);
    assert.match(b, /^b=b · .*6.* 20:00$/);
    assert.match(root.innerHTML, /<optgroup label="Desktop">.*b · .*<\/optgroup>\s*<optgroup label="Terminal">.*term/s);
    poll();
    assert.deepEqual(asked(), { forceRefresh: false });

    // Chosen while an answer is on its way: that answer is dropped and the chosen one asked for at once.
    choose('b');
    await answer('late');
    assert.doesNotMatch(root.innerHTML, /model-late/);
    assert.deepEqual(asked(), { conversationId: 'b', forceRefresh: false });
    await answer('b');
    assert.deepEqual(options().slice(0, 3).map((o) => o.split(' · ')[0]), ['=Auto', 'a=x&amp;y', '*b=b']);
    assert.equal(options()[0], '=Auto');
    poll();
    assert.deepEqual(asked(), { conversationId: 'b', forceRefresh: false });
    await answer('b');

    // Out of the recent ones: still in the list, still selected.
    choose('old');
    await answer('old');
    assert.equal(options()[1], '*old=repo-old · 19:57');

    // One conversation, an id from outside, the 12-hour clock; then nothing to list.
    const one = snap('a').structuredContent;
    const show = (given) => deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: { ...one, clock: '12h', ...given } } });
    await show({ sessions: [{ conversationId: '"><img>', repoName: 'x', updatedAt: now }] });
    assert.match(root.innerHTML, /value="&quot;&gt;&lt;img&gt;">x · 8:00 PM</);
    assert.doesNotMatch(root.innerHTML, /label="Terminal"/);
    await show({ sessions: [] });
    assert.doesNotMatch(root.innerHTML, /session-picker/);
    assert.match(page, /option, optgroup \{ background: Canvas; color: CanvasText; \}/);
    await deliver({ method: 'ui/notifications/tool-result', params: snap('a') });

    // A refresh that changes nothing leaves the page alone: drawing it again would close an open list.
    root.innerHTML += '<!-- open -->';
    poll();
    await answer('a');
    assert.match(root.innerHTML, /<!-- open -->/);
    poll();
    await answer('other');
    assert.match(root.innerHTML, /model-other/);
    assert.equal(every, 10_000);
    // Nor while the list is in use, even when figures change; the focus kept after a click elsewhere in the app does not count.
    active = { id: 'session-picker' };
    poll();
    await answer('later');
    assert.match(root.innerHTML, /model-other/);
    focused = false;
    poll();
    await answer('later');
    assert.match(root.innerHTML, /model-later/);
    active = undefined;

    // Back to Auto by hand, then by /sonar; a conversation named in the call is the one shown.
    choose('');
    assert.deepEqual(asked(), { forceRefresh: false });
    assert.equal(options()[0], '*=Auto');
    await answer('a');
    choose('b');
    await answer('b');
    await deliver({ method: 'ui/notifications/tool-input', params: { arguments: { args: '' } } });
    await deliver({ method: 'ui/notifications/tool-result', params: snap('a') });
    assert.equal(options()[0], '*=Auto · repo-a · 19:57');
    await deliver({ method: 'ui/notifications/tool-input', params: { arguments: { conversationId: 'b' } } });
    await deliver({ method: 'ui/notifications/tool-result', params: snap('b') });
    poll();
    assert.deepEqual(asked(), { conversationId: 'b', forceRefresh: false });
    await answer('b');
    await deliver({ method: 'ui/notifications/tool-input', params: {} });
    await deliver({ method: 'ui/notifications/tool-result', params: snap('a') });
    assert.match(options()[0], /^\*=Auto/);

    // A setting saved for one conversation, answered after another was chosen.
    settings.change({ target: { dataset: { cfgBool: 'banner' }, checked: true } });
    const saving = sent.at(-1);
    choose('b');
    await answer('b');
    await deliver({ id: saving.id, result: snap('a') });
    assert.match(root.innerHTML, /model-b/);
    assert.deepEqual([sent.at(-1).params.name, asked().conversationId], ['sonar_snapshot', 'b']);
  });
});

test('panel Settings: an update never touches what is being typed, a refused value never stays as if it were saved', async () => {
  await withTempDir(async (dir) => {
    const p = await mountPanel({ dataDir: dir, homeDir: dir, skipUsageFetch: true });
    assert.equal(p.settings.innerHTML, '');
    p.click('btn-settings');
    p.type('s-pw', '7');
    const saved = p.change('s-pw');
    assert.deepEqual(saved.args, { paceWarn: 7 });
    p.type('s-pa', '22');
    const typing = p.field('s-pa');
    await p.answer(saved, p.snap({ paceWarn: 8, protectedBranches: 'main' }));
    assert.equal(p.field('s-pa'), typing);
    assert.deepEqual([typing.value, p.document.activeElement], ['22', typing]);
    // The other fields show what was saved.
    assert.deepEqual([p.field('s-pw').value, p.field('s-branches').value], ['8', 'main']);

    // Refused after the field was left, then with Enter (the field is still in use).
    p.type('s-logpath', 'x.txt');
    let call = p.change('s-logpath');
    p.field('s-qa').focus();
    await p.refuse(call, 'REFUSED 1');
    assert.equal(p.field('s-logpath').value, '');
    assert.match(p.html(), /REFUSED 1/);
    p.type('s-logpath', 'y.txt');
    call = p.change('s-logpath');
    assert.doesNotMatch(p.html(), /y\.txt/);
    await p.refuse(call, 'REFUSED 2');
    assert.equal(p.field('s-logpath').value, '');
    // Typed again before the refusal: the new text stays.
    p.type('s-logpath', 'z.txt');
    call = p.change('s-logpath');
    p.type('s-logpath', 'z.jsonl');
    await p.refuse(call, 'REFUSED 3');
    assert.equal(p.field('s-logpath').value, 'z.jsonl');
    p.field('s-qa').focus();

    // The refusal of one setting shows even when another one is on its way, whose box is left alone.
    p.type('s-logpath', 'x.txt');
    call = p.change('s-logpath');
    const next = p.toggle('banner');
    assert.deepEqual(next.args, { banner: true });
    await p.refuse(call, 'REFUSED 4');
    assert.match(p.html(), /REFUSED 4/);
    assert.equal(p.field('banner').checked, true);
    await p.answer(next, p.snap({ banner: true }));
    assert.deepEqual([p.field('banner').checked, p.field('s-logpath').value], [true, '']);

    // Changed elsewhere, by /sonar: the boxes follow. The last segment cannot be cleared.
    await p.result(p.snap({ banner: false, quotaLog: true, segments: 'cost' }));
    assert.deepEqual(['banner', 'quotaLog', 'repo', 'cost'].map((k) => p.field(k).checked), [false, true, false, true]);
    const { id } = p.last();
    assert.equal(p.toggle('cost').id, id);
    // ...and the box is re-checked at once, not left visibly off until the next poll re-renders it.
    assert.equal(p.field('cost').checked, true);

    // Figures go on in the page while Settings is open; its labels follow the language, once nothing is being typed.
    p.poll();
    p.type('s-pa', '30');
    await p.answer(p.last(), p.snap({}, { lang: 'fr' }));
    assert.match(p.html(), /Actualiser/);
    assert.deepEqual([p.field('s-pa').value, /Durée du cache/.test(p.settings.innerHTML)], ['30', false]);
    p.field('s-lang').focus();
    p.field('s-lang').value = 'fr';
    await p.answer(p.change('s-lang'), p.snap({ language: 'fr' }, { lang: 'fr' }));
    assert.match(p.settings.innerHTML, /Durée du cache/);
    assert.deepEqual([p.document.activeElement, p.field('s-lang').value], [p.field('s-lang'), 'fr']);

    // A field that only has the focus is not being typed in: it follows /sonar, and a value sent before does not count as typed.
    await p.answer(p.change('s-ttl'), p.snap({ ttlForced: '5m' }, { lang: 'fr' }));
    await p.result(p.snap({ ttlForced: '1h' }, { lang: 'fr' }));
    p.field('s-ttl').focus();
    await p.result(p.snap({}, { lang: 'fr' }));
    assert.equal(p.field('s-ttl').value, 'auto');
    p.field('s-clock').focus();
    await p.result(p.snap({ clock: '12h' }));
    assert.match(p.settings.innerHTML, /Cache lifetime/);
    assert.equal(p.field('s-clock').value, '12h');
    p.type('s-pw', '');
    await p.answer(p.change('s-pw'), p.snap());
    assert.equal(p.field('s-pw').value, '5');
    p.type('s-pw', '');
    p.poll();
    await p.answer(p.last(), p.snap());
    assert.equal(p.field('s-pw').value, '');
    p.click('btn-settings');
    assert.equal(p.settings.innerHTML, '');
  });
});

test('panel Settings: the other quota pools and the quota history can be hidden, the log goes on for every pool', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    saveUserConfig({ quotaLog: true, language: 'en' }, dir);
    const start = Date.now() - 10 * 60_000;
    // A measurement of both pools, recorded in the log by the next snapshot.
    const measure = (n) => saveState({ usage: { fetchedAt: start + n * 60_000, groups: [
      { id: 'gemini', name: 'Gemini Models', quotas: [quota('five_hour', 10 * n, start + 4 * H)] },
      { id: '3p', name: 'Claude and GPT Models', quotas: [quota('five_hour', 20 * n, start + 4 * H)] },
    ] } }, dir, USAGE_FILE);
    const logged = () => fs.readFileSync(path.join(dir, 'quota-log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
      .map((o) => [o.pool, o.five_hour.pct]);
    measure(1);
    await callTool('sonar_snapshot', {}, opts);
    measure(2);
    // The hooks named the model: its pool is known before any response.
    recordSession({ conversationId: 'a', modelName: 'gemini-4-carbon-high' }, dir);
    const p = await mountPanel(opts);
    const cards = () => [/data-group="3p"/, /class="spark-svg"/].map((re) => re.test(p.html()));
    const boxes = () => ['otherPools', 'quotaHistory'].map((k) => p.field(k).checked);
    // What the browser sends goes to the real server, and its answer back to the page.
    const toggle = async (key) => {
      const call = p.toggle(key);
      await p.answer(call, await callTool(call.name, call.args, opts));
      return call.args;
    };

    // Never set: both shown.
    p.click('btn-settings');
    assert.deepEqual([cards(), boxes()], [[true, true], [true, true]]);
    assert.match(p.settings.innerHTML, /Visible cards[\s\S]*Other quota pools[\s\S]*Quota history/);

    // Each box hides its own card only; the active pool stays in the main card.
    assert.deepEqual(await toggle('otherPools'), { otherPools: false });
    assert.deepEqual([cards(), boxes()], [[false, true], [false, true]]);
    assert.match(p.html(), /Gemini Models[\s\S]*20%/);
    assert.deepEqual(await toggle('quotaHistory'), { quotaHistory: false });
    assert.deepEqual([cards(), boxes()], [[false, false], [false, false]]);
    assert.deepEqual([loadUserConfig(dir).otherPools, loadUserConfig(dir).quotaHistory, loadUserConfig(dir).quotaLog], [false, false, true]);

    // Display only: the next measurement of every pool is still logged.
    measure(3);
    p.poll();
    await p.answer(p.last(), await callTool('sonar_snapshot', {}, opts));
    assert.deepEqual(cards(), [false, false]);
    assert.deepEqual(logged(), [['gemini', 10], ['3p', 20], ['gemini', 20], ['3p', 40], ['gemini', 30], ['3p', 60]]);

    // Another model: its own pool takes the main card, and the Gemini one is now hidden.
    recordSession({ conversationId: 'a', modelName: 'claude-opus-5-6' }, dir);
    p.poll();
    await p.answer(p.last(), await callTool('sonar_snapshot', {}, opts));
    assert.match(p.html(), /Claude and GPT Models[\s\S]*60%/);
    assert.doesNotMatch(p.html(), /Gemini Models|data-group/);
    recordSession({ conversationId: 'a', modelName: 'gemini-4-carbon-high' }, dir);

    // A result from before these settings, shown again by the host after an update: nothing is hidden.
    await p.result(p.snap({ otherPools: undefined, quotaHistory: undefined }));
    assert.deepEqual([cards(), boxes()], [[true, true], [true, true]]);
    await p.result(p.snap({ otherPools: false, quotaHistory: false }));
    assert.deepEqual([cards(), boxes()], [[false, false], [false, false]]);

    // Unknown model, or no measurement of its pool: the other cards may hold the only useful figures, so they stay.
    const hiding = { otherPools: false, quotaHistory: false };
    const { session } = p.snap().structuredContent;
    await p.result(p.snap(hiding, { session: { ...session, model: null } }));
    assert.deepEqual([cards(), boxes()], [[true, false], [false, false]]);
    await p.result(p.snap(hiding, { activeGroup: null }));
    assert.deepEqual(cards(), [true, false]);
    await p.result(p.snap(hiding));
    assert.deepEqual(cards(), [false, false]);

    // Back on; then the French labels.
    await toggle('otherPools');
    assert.deepEqual([cards(), boxes()], [[true, false], [true, false]]);
    await toggle('quotaHistory');
    assert.deepEqual([cards(), boxes()], [[true, true], [true, true]]);
    await p.result(p.snap({}, { lang: 'fr' }));
    assert.match(p.settings.innerHTML, /Cartes affichées[\s\S]*Autres groupes de quotas[\s\S]*Historique des quotas/);
  });
});

test('panel page: a late answer never brings an old setting back', async () => {
  await withTempDir(async (dir) => {
    const p = await mountPanel({ dataDir: dir, homeDir: dir, skipUsageFetch: true });
    p.click('btn-settings');
    // A refresh asked before the change and answered after it: dropped, and the figures are asked for again.
    p.click('btn-refresh');
    const refresh = p.last();
    const save = p.toggle('banner');
    await p.answer(save, p.snap({ banner: true }));
    await p.answer(refresh, p.snap({ banner: false }));
    assert.equal(p.field('banner').checked, true);
    assert.deepEqual([p.last().name, p.last().args], ['sonar_snapshot', { forceRefresh: false }]);
    await p.answer(p.last(), p.snap({ banner: true }));
    assert.equal(p.field('banner').checked, true);

    // Two settings, answers the other way round.
    const [a, b] = [p.toggle('quotaLog'), p.toggle('banner')];
    await p.answer(b, p.snap({ quotaLog: true, banner: false }));
    await p.answer(a, p.snap({ quotaLog: true, banner: true }));
    assert.deepEqual([p.field('quotaLog').checked, p.field('banner').checked], [true, false]);

    // Three boxes cleared quickly, with an answer and a refresh in between: none comes back.
    p.poll();
    const poll = p.last();
    const first = p.toggle('cache');
    await p.answer(poll, p.snap());
    const second = p.toggle('repo');
    await p.answer(first, p.snap({ segments: 'quotas,repo,cost' }));
    const third = p.toggle('cost');
    assert.deepEqual(third.args, { segments: 'quotas' });
    await p.answer(second, p.snap({ segments: 'quotas,cost' }));
    await p.answer(third, p.snap({ segments: 'quotas' }));

    // The labels change language once every setting is saved: a box cleared meanwhile stays so.
    p.field('s-lang').value = 'fr';
    const lang = p.change('s-lang');
    const box = p.toggle('quotas');
    assert.equal(box.id, lang.id);
    const quotaLog = p.toggle('quotaLog');
    await p.answer(lang, p.snap({ language: 'fr', quotaLog: false }, { lang: 'fr' }));
    assert.deepEqual([p.field('quotaLog').checked, /Langue/.test(p.settings.innerHTML)], [true, false]);
    await p.answer(quotaLog, p.snap({ language: 'fr', quotaLog: true }, { lang: 'fr' }));
    assert.deepEqual([p.field('quotaLog').checked, /Langue/.test(p.settings.innerHTML)], [true, true]);

    // Closed and opened again while a setting is being saved.
    const slow = p.toggle('quotaLog');
    p.click('btn-settings');
    assert.equal(p.settings.innerHTML, '');
    p.click('btn-settings');
    assert.match(p.settings.innerHTML, /Langue/);
    await p.answer(slow, p.snap({ quotaLog: false }));
    assert.equal(p.field('quotaLog').checked, false);

    // /sonar was slow and something was changed since: its message shows, not its old settings nor its conversation.
    await p.ask();
    const since = p.toggle('banner');
    await p.answer(since, p.snap({ banner: true }));
    await p.result(p.snap({ banner: false }, { message: 'SLOW' }));
    assert.deepEqual([p.field('banner').checked, /SLOW/.test(p.html()), p.last().name], [true, true, 'sonar_snapshot']);
    await p.answer(p.last(), p.snap({ banner: true }, { sessions: [{ conversationId: 'b' }] }));
    await p.ask();
    p.pick('b');
    await p.answer(p.last(), p.snap());
    await p.result(p.snap());
    assert.equal(p.last().args.conversationId, 'b');
    await p.answer(p.last(), p.snap());
    // Nothing changed since: it goes back to Auto, and what was asked for before it is dropped.
    p.poll();
    const older = p.last();
    await p.ask();
    await p.result(p.snap({ banner: false }));
    await p.answer(older, p.snap({ banner: true }));
    assert.deepEqual([p.field('banner').checked, p.last().args.conversationId], [false, undefined]);
  });
});

test('panel page: a refresh asked for is never lost, a message can be read, an old result is not left on screen', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    // Shown again by the host at opening: refreshed at once, its message is over.
    const p = await mountPanel(opts, (page) => page.snap({}, { now: page.now - 61_000, message: 'OLD' }));
    assert.deepEqual([p.calls().length, /OLD/.test(p.html())], [1, false]);
    await p.answer(p.last(), p.snap());

    // Saved by an older version, with its French field names: not drawn, the panel waits for the refresh.
    const french = (now, lang) => ({ structuredContent: {
      now, lang, palette: { temps: '#5b8def', marge: '#3fa66b' }, footer: [],
      gauges: [{ cle: 'cache', etiquette: 'Cache', valeur: 'warm', detail: '', niveau: 'ok', part: 0.5, color: '#d9480f' }],
    } });
    const saved = await mountPanel(opts, (page) => french(page.now - 61_000, 'en'));
    assert.equal(saved.calls().length, 1);
    assert.match(saved.html(), /Sounding Antigravity/);
    assert.doesNotMatch(saved.html(), /telemetry/i);
    assert.doesNotMatch(saved.html(), /undefined|class="gauge"/);
    // The refresh too answers in that format: the server from before the update still runs. Until it is restarted.
    for (const [lang, text] of [['en', /Sonar was updated: restart Antigravity\./], ['fr', /redémarrez Antigravity\./]]) {
      await saved.answer(saved.last(), french(saved.now, lang));
      assert.match(saved.html(), text);
      saved.poll();
    }
    await saved.answer(saved.last(), saved.snap());
    assert.match(saved.html(), /id="btn-refresh"/);
    assert.doesNotMatch(saved.html(), /restart Antigravity|redémarrez/);

    const button = () => /id="btn-refresh"( disabled)?>([^<]*)</.exec(p.html()).slice(1);
    // Settings opened during a refresh do not leave the button greyed out.
    p.poll();
    p.click('btn-settings');
    assert.deepEqual(button(), [' disabled', 'Refreshing…']);
    await p.answer(p.last(), p.snap());
    assert.deepEqual(button(), [undefined, 'Refresh']);
    p.click('btn-settings');

    // Clicked during an automatic refresh: seen at once, and done after it, once.
    p.poll();
    p.click('btn-refresh');
    assert.deepEqual(button(), [' disabled', 'Refreshing…']);
    await p.answer(p.last(), p.snap());
    assert.deepEqual(p.last().args, { forceRefresh: true });
    const count = p.calls().length;
    await p.answer(p.last(), p.snap());
    assert.deepEqual([p.calls().length, ...button()], [count, undefined, 'Refresh']);

    // A command's message: not erased by the refresh on its way nor by the next ones, for a minute.
    const poll = async () => { p.poll(); await p.answer(p.last(), p.snap()); };
    p.poll();
    const before = p.last();
    await p.result(p.snap({}, { message: 'MSG 1' }));
    await p.answer(before, p.snap({}, { lang: 'fr' }));
    assert.match(p.html(), /MSG 1/);
    assert.equal(button()[1], 'Refreshing…');
    await p.answer(p.last(), p.snap());
    p.now += 59_000;
    await poll();
    assert.match(p.html(), /MSG 1/);
    p.now += 2_000;
    await poll();
    assert.doesNotMatch(p.html(), /MSG 1/);
    // Or until the next command, or the next action in the panel.
    await p.result(p.snap({}, { message: 'MSG 2' }));
    await p.result(p.snap());
    assert.doesNotMatch(p.html(), /MSG 2/);
    for (const act of [() => p.click('btn-refresh'), () => p.click('btn-settings'), () => p.toggle('banner'), () => p.pick('a')]) {
      await p.result(p.snap({}, { message: 'MSG 3', sessions: [{ conversationId: 'a' }] }));
      assert.match(p.html(), /MSG 3/);
      act();
      assert.doesNotMatch(p.html(), /MSG 3/);
      await p.answer(p.last(), p.snap());
      assert.doesNotMatch(p.html(), /MSG 3/);
    }

    // The estimate is "~" at the top too, alone or after the cache icon; a minimum or a real cost is not.
    const pill = async (value, session) => {
      const gauges = [{ key: 'cost', label: 'cost', value: '$0.99', detail: '', level: 'ok' }];
      await p.result(p.snap({}, { gauges, footer: [{ key: 'cache', label: '', value, level: 'ok' }, { key: 'repo', label: '⎇', value: 'main', level: 'ok' }], session }));
      return /footer-pill">(.*?)<\/div>/s.exec(p.html())[1].replace(/<[^>]*>/g, '').trim();
    };
    assert.equal(await pill('$0.99', { costEstimated: true }), '~$0.99·⎇ main');
    assert.equal(await pill('🔥 $0.99', { costEstimated: true }), '🔥 ~$0.99·⎇ main');
    assert.equal(await pill('🔥 $0.99', { costEstimated: false }), '🔥 $0.99·⎇ main');
    assert.equal(await pill('🔥 $0.99', { costEstimated: true, costPartial: true }), '🔥 $0.99·⎇ main');

    // Dashboard button invokes app-only sonar_dashboard tool and displays its status message.
    p.click('btn-dashboard');
    assert.equal(p.last().name, 'sonar_dashboard');
    assert.match(p.html(), /id="btn-dashboard" disabled>Opening…/);
    await p.answer(p.last(), { structuredContent: { ok: true, opened: true, message: 'Dashboard opened: ~/.conso-tokens/data/dashboard.html' } });
    assert.match(p.html(), /Dashboard opened: ~\/\.conso-tokens\/data\/dashboard\.html/);
    assert.match(p.html(), /id="btn-dashboard">Dashboard/);
  });
});

test('panel page: failed /sonar refresh shows one error notice (no duplicate), and CLI banner label uses unified wording', async () => {
  await withTempDir(async (dir) => {
    const opts = { dataDir: dir, homeDir: dir, skipUsageFetch: true };
    const p = await mountPanel(opts, (page) => page.snap({}, { lang: 'en', gauges: [] }));
    const notices = () => [...p.html().matchAll(/<div class="notice([^"]*)">([^<]*)<\/div>/g)].map((m) => [m[1].trim(), m[2]]);

    // Failed /sonar refresh with no bar gauges: one single error notice, not two.
    await p.result(p.snap({}, { lang: 'en', gauges: [], message: 'Limits not refreshed: agy CLI not found.', usage: { error: 'agy CLI not found' } }));
    assert.deepEqual(notices(), [['err', 'Limits not refreshed: agy CLI not found.']]);

    // After the 60 s command notice expires, the short usage.error takes over while no bar gauges exist.
    p.now += 61_000;
    p.poll();
    await p.answer(p.last(), p.snap({}, { lang: 'en', gauges: [], usage: { error: 'agy CLI not found' } }));
    assert.deepEqual(notices(), [['err', 'agy CLI not found']]);

    // Unrelated command notice + usage.error with no bar gauges: both banners remain visible.
    await p.result(p.snap({}, { lang: 'fr', gauges: [], message: 'Langue : français.', usage: { error: 'commande agy introuvable' } }));
    assert.deepEqual(notices(), [['', 'Langue : français.'], ['err', 'commande agy introuvable']]);

    // Failed /sonar refresh when bar gauges are present: one error notice for 60 s, then none.
    const bar = [{ key: 'five_hour', label: '5h limit', value: '20%', detail: '', level: 'ok', bars: [[20, '#5b8def']] }];
    await p.result(p.snap({}, { lang: 'en', gauges: bar, message: 'Limits not refreshed: agy CLI not found.', usage: { error: 'agy CLI not found' } }));
    assert.deepEqual(notices(), [['err', 'Limits not refreshed: agy CLI not found.']]);
    p.now += 61_000;
    p.poll();
    await p.answer(p.last(), p.snap({}, { lang: 'en', gauges: bar, usage: { error: 'agy CLI not found' } }));
    assert.deepEqual(notices(), []);

    // Clicking Refresh clears the command notice; if refresh fails with no bar gauges, only the short error banner renders.
    p.click('btn-refresh');
    await p.answer(p.last(), p.snap({}, { lang: 'en', gauges: [], usage: { error: 'agy CLI not found' } }));
    assert.deepEqual(notices(), [['err', 'agy CLI not found']]);

    // Settings checkbox uses "CLI status line" / "ligne d'état du CLI" (no "statusLine").
    p.click('btn-settings');
    assert.match(p.settings.innerHTML, /Show banner in the CLI status line/);
    assert.doesNotMatch(p.settings.innerHTML, /CLI statusLine/);
    await p.result(p.snap({}, { lang: 'fr', gauges: [] }));
    assert.match(p.settings.innerHTML, /Afficher le bandeau dans la ligne d&#39;état du CLI|Afficher le bandeau dans la ligne d'état du CLI/);
    assert.doesNotMatch(p.settings.innerHTML, /statusLine CLI/);
  });
});
