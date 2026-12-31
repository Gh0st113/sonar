// Bundles page/ and exported tables into a single self-contained dashboard.html (no HTTP server, no dependencies).
// The ES modules in page/ are wrapped in a small synchronous registry so they run over file:// without CORS.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const escapeScript = code => String(code).replace(/<\/script/gi, m => `<\\/${m.slice(2)}`);
const escapeStyle = css => String(css).replace(/<\/style/gi, m => `<\\/${m.slice(2)}`);
/**
 * Serializes a value to JSON while escaping `<` so no value (folder name, note, etc.) can close the `<script>` tag.
 * @param {*} value value to serialize
 * @returns {string} script-safe JSON text
 */
const serializeJson = value => JSON.stringify(value).replace(/</g, '\\u003c');

function parseBindings(list) {
  return list.split(',').map(s => s.trim()).filter(Boolean).map(item => {
    const m = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(item);
    if (!m) throw new Error(`bundle: unsupported ESM binding "${item}"`);
    return { source: m[1], target: m[2] ?? m[1] };
  });
}

/**
 * Converts a `page/` ES module into a factory body `(exports, req) => { ... }`.
 * Exported functions are attached at the top (JS hoisting) so cyclic modules already see each other's functions at
 * load time.
 * @param {string} code ESM source of the module
 * @returns {{ deps: string[], body: string }} relative dependencies and transformed body
 */
export function transformModule(code) {
  const deps = [];
  const functions = [];
  const constants = [];

  let out = String(code);

  // import { a, b as c } from './x.js';
  out = out.replace(
    /^import\s*\{([\s\S]*?)\}\s*from\s*['"]\.\/([^'"]+)['"]\s*;?/gm,
    (_, spec, dep) => {
      deps.push(dep);
      const bindings = parseBindings(spec)
        .map(({ source, target }) => (source === target ? source : `${source}: ${target}`))
        .join(', ');
      return `const { ${bindings} } = req(${JSON.stringify(dep)});`;
    },
  );

  // export { a, b as c } from './x.js';
  out = out.replace(
    /^export\s*\{([\s\S]*?)\}\s*from\s*['"]\.\/([^'"]+)['"]\s*;?/gm,
    (_, spec, dep) => {
      deps.push(dep);
      const pairs = parseBindings(spec).map(({ source, target }) => `${target}: _m.${source}`).join(', ');
      return `Object.assign(exports, ((_m) => ({ ${pairs} }))(req(${JSON.stringify(dep)})));`;
    },
  );

  // export [async] function name(
  out = out.replace(
    /^export\s+(async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/gm,
    (_, asyncKw = '', name) => {
      functions.push(name);
      return `${asyncKw}function ${name}(`;
    },
  );

  // export const|let|var name
  out = out.replace(
    /^export\s+(const|let|var)\s+([A-Za-z_$][\w$]*)\b/gm,
    (_, kw, name) => {
      constants.push({ source: name, target: name });
      return `${kw} ${name}`;
    },
  );

  // export { a, b as c };
  out = out.replace(
    /^export\s*\{([\s\S]*?)\}\s*;?/gm,
    (_, spec) => {
      constants.push(...parseBindings(spec));
      return '';
    },
  );

  const header = functions.map(name => `exports.${name} = ${name};`).join(' ');
  const footer = constants.map(({ source, target }) => `exports.${target} = ${source};`).join(' ');
  const body = [header, out, footer].filter(Boolean).join('\n');
  return { deps, body };
}

function collectModules(pageDir, entry = 'app.js') {
  const modules = new Map();
  const stack = [entry];
  while (stack.length) {
    const name = stack.pop();
    if (modules.has(name)) continue;
    const raw = readFileSync(join(pageDir, name), 'utf8');
    const { deps, body } = transformModule(raw);
    modules.set(name, body);
    for (const dep of deps) {
      if (!modules.has(dep)) stack.push(dep);
    }
  }
  return modules;
}

function assembleScript(modules, entry = 'app.js') {
  const entries = [...modules.entries()].map(
    ([name, body]) => `${JSON.stringify(name)}: function(exports, req) {\n${body}\n}`,
  );
  return `(() => {
'use strict';
const _mods = {
${entries.join(',\n')}
};
const _cache = Object.create(null);
function _req(id) {
  if (_cache[id]) return _cache[id];
  const fn = _mods[id];
  if (!fn) throw new Error('Module not found: ' + id);
  const exports = Object.create(null);
  _cache[id] = exports;
  fn(exports, _req);
  return exports;
}
_req(${JSON.stringify(entry)});
})();`;
}

/**
 * Builds the self-contained dashboard.html file from the `page/` directory and the exported tables.
 * @param {{ pageDir: string, tables: Record<string, unknown[]>, version?: string }} opts sources to bundle
 * @returns {string} standalone HTML document openable directly via `file://`
 */
export function buildStandaloneHtml({ pageDir, tables, version = '' }) {
  const html = readFileSync(join(pageDir, 'index.html'), 'utf8');
  const css = escapeStyle(readFileSync(join(pageDir, 'theme.css'), 'utf8'));
  const themeInit = escapeScript(readFileSync(join(pageDir, 'theme-init.js'), 'utf8'));
  const d3 = escapeScript(readFileSync(join(pageDir, 'vendor', 'd3.v7.min.js'), 'utf8'));
  const modules = collectModules(pageDir, 'app.js');
  const appBundle = escapeScript(assembleScript(modules, 'app.js'));
  const metaVersion = VERSION_RE.test(version) ? `  <meta name="conso-version" content="${version}">\n` : '';
  const dataBlock = `  <script id="conso-data" type="application/json">${serializeJson(tables)}</script>\n`;

  const replaceTag = (src, pattern, content, label) => {
    if (!pattern.test(src)) throw new Error(`bundle: ${label} tag not found in page/index.html`);
    return src.replace(pattern, () => content);
  };

  let out = html;
  out = replaceTag(out, /<link\s+rel="stylesheet"\s+href="theme\.css"\s*>/i, `<style>\n${css}\n</style>`, 'theme.css');
  out = replaceTag(
    out,
    /<script\s+src="theme-init\.js"\s*><\/script>/i,
    `<script>\n${themeInit}\n</script>`,
    'theme-init.js',
  );
  if (metaVersion) {
    out = replaceTag(out, /<\/head\s*>/i, `${metaVersion}</head>`, '</head>');
  }
  out = replaceTag(
    out,
    /<script\s+src="vendor\/d3\.v7\.min\.js"\s*><\/script>/i,
    `${dataBlock}  <script>\n${d3}\n</script>`,
    'd3.v7.min.js',
  );
  out = replaceTag(
    out,
    /<script\s+type="module"\s+src="app\.js"\s*><\/script>/i,
    `<script>\n${appBundle}\n</script>`,
    'app.js',
  );
  return out;
}
