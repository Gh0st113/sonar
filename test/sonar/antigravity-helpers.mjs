// Shared fixtures for the Antigravity tests. Core suites keep their own helpers.mjs.
import { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { handleRpcMessage } from '../../plugin/antigravity/bin/mcp-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../..');
export const MANIFEST = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin/.antigravity-plugin/plugin.json'), 'utf8'));
export const H = 3_600_000;
export const D = 24 * H;
export const T0 = Date.parse('2026-12-08T13:00:00Z');
export const iso = (ms) => new Date(ms).toISOString();

// No test may reach the user's real ~/.gemini: sonar would read it, write logs there or take over its old settings.
export function useFakeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sonar-agy-home-'));
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  after(() => {
    const left = fs.readdirSync(home);
    fs.rmSync(home, { recursive: true, force: true });
    assert.deepEqual(left, [], 'a test used the default folder: pass dataDir and homeDir');
  });
}

export function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sonar-agy-test-'));
  return Promise.resolve()
    .then(() => fn(dir))
    // Async rm with maxRetries: on Windows a folder can stay locked (EBUSY) for a moment after a child process used it,
    // and only the async version retries on that error.
    .finally(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
}

// Runs code in its own process, with `home` as the user's folder: getDataDir() reads the real one otherwise.
const CONVERSATIONS_URL = pathToFileURL(path.join(REPO_ROOT, 'plugin/antigravity/lib/conversations.mjs')).href;
const IO_URL = pathToFileURL(path.join(REPO_ROOT, 'plugin/antigravity/lib/io.mjs')).href;
const STORE_URL = pathToFileURL(path.join(REPO_ROOT, 'plugin/antigravity/lib/store.mjs')).href;
export function inProcess(home, code, args = [], env = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !['SONAR_DATA_DIR', 'PLUGIN_DATA'].includes(k)));
  const imports = `import * as conversations from '${CONVERSATIONS_URL}'; import * as io from '${IO_URL}'; import * as store from '${STORE_URL}'; const rt = { ...conversations, ...io, ...store };`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', `${imports} const out = await (async () => { ${code} })(); console.log(JSON.stringify(out ?? null));`, '--', ...args],
    { cwd: home, env: { ...clean, HOME: home, USERPROFILE: home, ...env } });
  let out = '';
  let err = '';
  child.stdout.on('data', (x) => { out += x; });
  child.stderr.on('data', (x) => { err += x; });
  return new Promise((resolve, reject) => child.on('close', () => (out ? resolve(JSON.parse(out)) : reject(new Error(err)))));
}

export const callTool = async (name, args, opts) => (await handleRpcMessage({
  jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
}, opts)).result;

// What the old per-app folder leaves in `home` for one app; entries are { file: value }, a string being written as is.
export function oldApp(home, app, files) {
  const d = path.join(home, '.gemini', app, 'plugin_data', 'sonar');
  fs.mkdirSync(d, { recursive: true });
  for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(d, f), typeof v === 'string' ? v : JSON.stringify(v));
  return d;
}

export const quota = (kind, pct, resetsAt) => ({ id: kind, kind, percentUsed: pct, ...(resetsAt ? { resetsAt: iso(resetsAt) } : {}) });
export const agyAnswer = (groups) => async () => ({ stdout: JSON.stringify({ data: { groups } }) });
export const bucket = (id, used, resetsAt) => ({ id, remaining_fraction: (100 - used) / 100, reset_time: iso(resetsAt) });

// Antigravity's folders for one conversation. seen: the date it was last looked at; user: false for a sub-agent.
export function conversation(home, id, { app = 'antigravity', written = T0, seen, note = '', user = true } = {}) {
  const transcript = path.join(home, '.gemini', app, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  const system = { step_index: 0, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', content: 'quotes "type":"USER_INPUT"' };
  const steps = user === true ? [{ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT' }]
    : user === 'later' ? [system, { step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT' }] : [system];
  fs.writeFileSync(transcript, steps.map((s) => `${JSON.stringify(s)}\n`).join(''));
  fs.utimesSync(transcript, new Date(written), new Date(written));
  if (seen) {
    const notes = path.join(home, '.gemini', app, 'annotations');
    fs.mkdirSync(notes, { recursive: true });
    fs.writeFileSync(path.join(notes, `${id}.pbtxt`), `${note} last_user_view_time:{seconds:${seen / 1000} nanos:5}`);
  }
  return transcript;
}

// The panel page on a fake host: just enough of a browser for its buttons and for the fields of its Settings.
export async function mountPanel(opts, first) {
  const page = (await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'ui://sonar/app.html' } }, opts)).result.contents[0].text;
  assert.match(page, /<div id="settings" class="wrap"><\/div>/);
  const p = { sent: [], now: Date.now() };
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const element = () => {
    let html = '';
    let fields = [];
    return {
      get innerHTML() { return html; },
      set innerHTML(v) {
        html = v;
        fields = [...v.matchAll(/<select([^>]*)>([\s\S]*?)<\/select>|<input([^>]*)>/g)].map(([, select, options, input]) => {
          const attrs = select ?? input;
          const attr = (name, from = attrs) => new RegExp(`\\b${name}="([^"]*)"`).exec(from)?.[1];
          const dataset = Object.fromEntries([['cfg', 'data-cfg'], ['cfgNum', 'data-cfg-num'], ['cfgBool', 'data-cfg-bool'], ['seg', 'data-seg']]
            .map(([k, name]) => [k, attr(name)]).filter(([, value]) => value !== undefined));
          const value = select ? attr('value', /<option[^>]* selected>/.exec(options)?.[0] ?? options) : attr('value') ?? 'on';
          const field = { id: attr('id') ?? '', dataset, value, checked: / checked/.test(attrs), focus() { p.document.activeElement = field; } };
          return field;
        });
      },
      querySelectorAll: (sel) => (sel === 'input, select' ? fields : sel === '[data-seg]:checked' ? fields.filter((f) => f.dataset.seg && f.checked) : []),
      contains: (el) => fields.includes(el),
      addEventListener(type, fn) { this[type] = fn; },
    };
  };
  const [root, settings] = [element(), element()];
  const buttons = {};
  p.document = {
    documentElement: { style: {}, getBoundingClientRect: () => ({ height: 1 }) }, body: {}, visibilityState: 'visible', hasFocus: () => true,
    createElement: element,
    getElementById: (id) => ({ root, settings })[id] ?? settings.querySelectorAll('input, select').find((f) => f.id === id)
      ?? (root.innerHTML.includes(`id="${id}"`) ? { addEventListener: (type, fn) => { buttons[id] = fn; } } : null),
  };
  let onMessage;
  const parent = { postMessage: (msg) => p.sent.push(JSON.parse(JSON.stringify(msg))) };
  vm.runInNewContext(page.match(/<script>([\s\S]*)<\/script>/)[1], {
    window: { parent, innerWidth: 400, addEventListener: (type, fn) => { onMessage = fn; } }, document: p.document,
    Date: class extends Date { static now() { return p.now; } },
    requestAnimationFrame: (fn) => fn(), ResizeObserver: class { observe() {} },
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: (fn) => { p.poll = fn; },
  });
  const deliver = async (data) => { onMessage({ source: parent, data: { jsonrpc: '2.0', ...data } }); await settle(); };
  await deliver({ id: 1, result: {} });
  const { structuredContent: base } = await callTool('sonar_snapshot', {}, opts);
  p.snap = (config = {}, more = {}) => ({ structuredContent: { ...base, now: p.now, lang: 'en', ...more, config: { ...base.config, ...config } } });
  p.html = () => root.innerHTML;
  p.settings = settings;
  p.ask = () => deliver({ method: 'ui/notifications/tool-input', params: { arguments: {} } });
  p.result = (result) => deliver({ method: 'ui/notifications/tool-result', params: result });
  p.calls = () => p.sent.filter((m) => m.method === 'tools/call').map((m) => ({ id: m.id, name: m.params.name, args: m.params.arguments }));
  p.last = () => p.calls().at(-1);
  p.answer = (call, result) => deliver({ id: call.id, result });
  p.refuse = (call, text) => p.answer(call, { isError: true, content: [{ type: 'text', text }] });
  p.click = (id) => buttons[id]();
  p.pick = (value) => buttons['session-picker']({ target: { value } });
  p.field = (key) => settings.querySelectorAll('input, select').find((f) => f.id === key || f.dataset.seg === key || f.dataset.cfgBool === key);
  p.type = (id, value) => { p.field(id).focus(); p.field(id).value = value; };
  // What the browser does when a field is left or validated with Enter, or a box is clicked.
  p.change = (id) => { settings.change({ target: p.field(id) }); return p.last(); };
  p.toggle = (id) => { p.field(id).focus(); p.field(id).checked = !p.field(id).checked; return p.change(id); };
  await p.result(first ? first(p) : p.snap());
  return p;
}
