// "Read Antigravity" toggle in the Settings menu, page side: states, confirmation, keyboard focus, lock, only
// tool, update in progress. The markup comes from the real page/index.html. Run: node --test
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bindUpdateButton } from '../../plugin/dashboard/page/app.js';
import { state } from '../../plugin/dashboard/page/context.js';
import { GLOSSARY } from '../../plugin/dashboard/page/glossary.js';
import { runUpdate } from '../../plugin/dashboard/page/data.js';
import {
  lockAntigravityToggle, bindAntigravityToggle, syncAntigravityToggle,
} from '../../plugin/dashboard/page/antigravity-toggle.js';
import { Node, createDocument } from './test-dom.mjs';

const html = readFileSync(new URL('../../plugin/dashboard/page/index.html', import.meta.url), 'utf8');
const DAYS = { status: 'ok', data: [{ jour: '2026-12-01' }] };
const TWO_TOOLS = { jours: DAYS, jours_antigravity: DAYS }, ANTIGRAVITY_ONLY = { jours_antigravity: DAYS };
let beforeDoc, beforeState;

// DOM tree of the [data-lecture] block, parsed up to the closing tag of its first <div>
function parseBlock() {
  const root = new Node('body');
  let parent = root;
  for (const [, close, name, attrs, text] of html.slice(html.indexOf('<div class="cc-lecture"'))
    .matchAll(/<(\/?)([a-z]+)([^>]*)>([^<]*)/g)) {
    if (close) parent = parent.parentNode;
    else {
      const n = new Node(name);
      for (const [, key, v = ''] of attrs.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)) n.setAttribute(key, v);
      n.hidden = n.hasAttribute('hidden');
      n.focus = () => { document.activeElement = n; };
      parent.append(n);
      parent = n;
    }
    if (parent === root) break;
    parent.text += text.replace(/\s+/g, ' ');
  }
  return root;
}

function createPage(metaTag) {
  const root = parseBlock();
  const metas = { 'conso-antigravity': metaTag, 'conso-local-api': '1' };
  globalThis.document = {
    ...createDocument(s => root.querySelectorAll(s)), querySelector: s => root.querySelector(s),
    getElementById: () => null, activeElement: null,
    head: {
      querySelector: s => {
        const content = metas[s.match(/name="(.*?)"/)[1]];
        return content ? { getAttribute: () => content } : null;
      },
    },
  };
  const one = s => root.querySelector(`[${s}]`);
  const [no, yes] = root.querySelectorAll('[data-lire]');
  return { root, block: one('data-lecture'), no, yes, cancel: one('data-lecture-annuler'),
    stop: one('data-lecture-arreter') };
}
const click = n => n.listeners.click({ currentTarget: n, target: n });
const isTrue = (attr, ...buttons) => buttons.map(b => b.getAttribute(attr) === 'true');
// [pressed buttons, disabled buttons, visible texts]
const read = ({ root, no, yes }) => [
  isTrue('aria-pressed', no, yes), isTrue('aria-disabled', no, yes),
  [...new Set(root.querySelectorAll('[data-lecture-texte]').filter(n => !n.hidden).map(n => n.dataset.lectureTexte))],
];
const NO = [true, false], YES = [false, true], FREE = [false, false], LOCKED = [true, true];
const UNREADABLE = [[false, false], LOCKED, ['illisible']];

// `responses`: state returned by the server for each click that reaches it
function bind(metaTag, responses = []) {
  const page = createPage(metaTag), sent = [];
  bindAntigravityToggle(async choice => {
    sent.push(choice);
    lockAntigravityToggle(true);
    await null;
    lockAntigravityToggle(false, responses.shift());
  });
  return { ...page, page, sent };
}
const done = () => new Promise(r => { setImmediate(r); });

beforeEach(() => {
  beforeDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  beforeState = { ...state };
  Object.assign(state, { loaded: true, raw: TWO_TOOLS });
});
afterEach(() => {
  Object.assign(state, beforeState);
  if (beforeDoc) Object.defineProperty(globalThis, 'document', beforeDoc);
  else delete globalThis.document;
});

test('states: off, on, locked; without meta tag (demo, static hosting), nothing on screen', () => {
  assert.deepEqual(read(bind('off').page), [NO, FREE, ['aide']]);
  assert.deepEqual(read(bind('on').page), [YES, FREE, ['aide']]);
  assert.deepEqual(read(bind('off locked').page), [NO, LOCKED, ['verrou']]);
  const { page, block, no, sent } = bind('on locked');
  assert.deepEqual([block.hidden, read(page)], [false, [YES, LOCKED, ['verrou']]]);
  click(no);
  assert.deepEqual([sent, read(page)[2]], [[], ['verrou']]);
  assert.equal(bind(null).block.hidden, true);
  // Unreadable config.local.json: server emits "unknown" (locked: false); both buttons stay aria-disabled
  for (const tag of ['unknown', 'unknown locked']) {
    const unknown = bind(tag);
    assert.deepEqual([unknown.block.hidden, read(unknown.page)], [false, UNREADABLE], tag);
    click(unknown.no);
    click(unknown.yes);
    assert.deepEqual([unknown.sent, read(unknown.page), document.activeElement], [[], UNREADABLE, null], tag);
  }
});

test('turn on: one click, and the displayed state is whatever the server returns', async () => {
  const on = { enabled: true, locked: false };
  const { page, no, yes, sent } = bind('off', [on]);
  click(no);
  assert.deepEqual([sent, read(page)[2]], [[], ['aide']], 'already off: no request or prompt');
  click(yes);
  await done();
  assert.deepEqual([sent, read(page)], [[{ antigravity: { enabled: true } }], [YES, FREE, ['aide']]]);
  // Refused: key added meanwhile, config became unreadable, another update running, server stopped
  for (const [response, expected] of [
    [{ enabled: false, locked: true }, [NO, LOCKED, ['verrou']]],
    [{ enabled: null, locked: true }, UNREADABLE],
    [{ enabled: false, locked: false }, [NO, FREE, ['aide']]],
    [undefined, [NO, FREE, ['aide']]],
  ]) {
    const attempt = bind('off', [response]);
    click(attempt.yes);
    await done();
    assert.deepEqual([attempt.block.hidden, read(attempt.page)], [false, expected]);
  }
});

test('turn off: prompt first, focus on Cancel; nothing sent without "Stop reading"', async () => {
  const { page, no, yes, cancel, stop, sent } = bind('on', [{ enabled: false, locked: false }]);
  const focus = () => document.activeElement;
  click(no);
  assert.deepEqual(read(page), [YES, LOCKED, ['confirmer']], 'stays on until confirmed');
  assert.equal(focus(), cancel, 'accidental Enter or Space does not turn it off');
  click(yes);
  click(cancel);
  await done();
  assert.deepEqual([sent, read(page), focus()], [[], [YES, FREE, ['aide']], no]);
  click(no);
  click(stop);
  assert.equal(focus(), no, 'clicked button disappears: focus is not lost');
  await done();
  assert.deepEqual([sent, read(page)], [[{ antigravity: { enabled: false } }], [NO, FREE, ['aide']]]);
});

test('Antigravity is the only tool with data: "No" disabled with reason; otherwise nothing disabled', () => {
  // The toggle is drawn before the page marks itself loaded: it must not depend on that
  Object.assign(state, { loaded: false, raw: ANTIGRAVITY_ONLY });
  const { page, no, sent } = bind('on');
  assert.deepEqual(read(page), [YES, [true, false], ['seul']]);
  click(no);
  assert.deepEqual([sent, read(page)[2]], [[], ['seul']]);
  assert.deepEqual(read(bind('off').page), [NO, FREE, ['aide']]);
  // Nothing loaded, or neither tool has data: turning on to check must remain reversible
  const EMPTY = { status: 'ok', data: [] }, ERROR = { status: 'error', data: [] };
  for (const raw of [
    undefined, {}, { jours: EMPTY, jours_antigravity: EMPTY },
    { jours: EMPTY, jours_antigravity: ERROR }, { jours: ERROR, jours_antigravity: DAYS },
  ]) {
    state.raw = raw;
    assert.deepEqual(read(bind('on').page), [YES, FREE, ['aide']]);
  }
});

test('real Refresh card: toggle locked during any update, no choice sent by Refresh', async t => {
  // The card timer would keep running if an assertion failed and hang the test
  t.mock.timers.enable({ apis: ['setInterval'] });
  const page = createPage('on'), { root, no, yes, stop } = page;
  const card = new Node('div'), refresh = new Node('button');
  card.className = 'cc-maj';
  refresh.setAttribute('data-maj', '');
  card.append(refresh);
  root.append(card);
  const sent = [];
  let respond;
  bindUpdateButton({
    runUpdateFn: (_, choice) => { sent.push(choice); return new Promise(r => { respond = r; }); },
  });
  // Prompt open, then Refresh: "Stop reading" waits for completion instead of being silently ignored
  click(no);
  click(refresh);
  assert.deepEqual([sent, isTrue('aria-disabled', no, yes, stop)], [[undefined], [true, true, true]]);
  click(stop);
  assert.deepEqual([sent.length, read(page)[2]], [1, ['confirmer']]);
  const busy = { ok: false, status: 409, body: { antigravity: { enabled: true, locked: false } } };
  respond(busy);
  await done();
  assert.deepEqual(isTrue('aria-disabled', stop), [false]);
  click(stop);
  assert.deepEqual([sent[1], read(page)[1]], [{ antigravity: { enabled: false } }, LOCKED]);
  // 409: nothing was written, toggle stays on Yes
  respond(busy);
  await done();
  assert.deepEqual(read(page), [YES, FREE, ['aide']]);
  // Key manually added meanwhile: a plain Refresh suffices to show it
  click(refresh);
  respond({ ...busy, body: { antigravity: { enabled: false, locked: true } } });
  await done();
  assert.deepEqual(read(page), [NO, LOCKED, ['verrou']]);
});

test('prompt open, then turned off or locked elsewhere: prompt disappears and does not return', () => {
  for (const elsewhere of [
    { enabled: false, locked: false }, { enabled: true, locked: true }, { enabled: null, locked: true },
  ]) {
    const { page, no } = bind('on');
    click(no);
    lockAntigravityToggle(false, elsewhere);
    assert.notDeepEqual(read(page)[2], ['confirmer']);
    lockAntigravityToggle(false, { enabled: true, locked: false });
    assert.deepEqual(read(page), [YES, FREE, ['aide']]);
  }
});

test('prompt open before data arrives: Antigravity only, prompt gives way to the reason', () => {
  state.raw = {};
  const { page, no, stop } = bind('on');
  click(no);
  assert.deepEqual(read(page)[2], ['confirmer']);
  state.raw = ANTIGRAVITY_ONLY;
  syncAntigravityToggle();
  assert.deepEqual([read(page), stop.parentNode.hidden], [[YES, [true, false], ['seul']], true]);
});

test('request body: empty for Refresh, choice object for the toggle', async () => {
  const bodies = [];
  const fetchFn = async (_, { body }) => {
    bodies.push(body);
    return { ok: true, status: 200, json: async () => ({}) };
  };
  await runUpdate(fetchFn);
  await runUpdate(fetchFn, { antigravity: { enabled: false } });
  assert.deepEqual(bodies, ['{}', '{"antigravity":{"enabled":false}}']);
});

test('texts: every state, prompt and button exist in French and English', () => {
  const { root, block, no, yes, cancel, stop } = createPage('on');
  const say = n => ['fr', 'en'].map(lang => (
    n.all().filter(e => e.getAttribute('lang') === lang).map(e => e.textContent).join('')
  ));
  const texts = Object.fromEntries(root.querySelectorAll('p').filter(p => p.dataset.lectureTexte)
    .map(p => [p.dataset.lectureTexte, say(p)]));
  assert.deepEqual(Object.keys(texts).sort(), ['aide', 'confirmer', 'illisible', 'seul', 'verrou']);
  assert.match(texts.confirmer[0], /L'historique déjà lu est gardé et revient si vous rallumez/);
  assert.match(texts.confirmer[1], /The history already read is kept and comes back if you turn it on again/);
  assert.deepEqual(texts.verrou.map(t => t.includes('config.local.json')), [true, true]);
  assert.deepEqual([say(cancel), say(stop)], [['Annuler', 'Cancel'], ['Arrêter la lecture', 'Stop reading']]);
  // On each button: if put on the group, the description would not be re-read when moving between buttons
  for (const b of [no, yes, cancel, stop]) assert.equal(b.getAttribute('aria-describedby'), 'lecture-textes');
  const group = block.querySelector('[role]');
  assert.deepEqual([group.getAttribute('aria-label'), GLOSSARY[group.dataset.tAria].en],
    ['Lire Antigravity', 'Read Antigravity']);
});
