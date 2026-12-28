// Assemble page/ et les tables exportées en un seul dashboard.html autonome (zéro serveur HTTP, zéro dépendance).
// Les modules ES de page/ sont enveloppés dans un petit registre synchrone pour fonctionner en file:// sans CORS.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MOTIF_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const echapperScript = code => String(code).replace(/<\/script/gi, m => `<\\/${m.slice(2)}`);
const echapperStyle = css => String(css).replace(/<\/style/gi, m => `<\\/${m.slice(2)}`);
// Échapper « < » dans le JSON empêche toute valeur (nom de dossier, note…) de fermer la balise <script>.
const serialiserJson = valeur => JSON.stringify(valeur).replace(/</g, '\\u003c');

function lireBindings(liste) {
  return liste.split(',').map(s => s.trim()).filter(Boolean).map(item => {
    const m = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(item);
    if (!m) throw new Error(`bundle : liaison ESM non prise en charge « ${item} »`);
    return { source: m[1], cible: m[2] ?? m[1] };
  });
}

/**
 * Convertit un module ES de `page/` en corps de fabrique `(exports, req) => { … }`.
 * Les fonctions exportées sont rattachées en tête (hoisting JS) pour que les cycles entre modules disposent déjà de
 * leurs fonctions au chargement.
 * @param {string} code source ESM du module
 * @returns {{ deps: string[], corps: string }} dépendances relatives et corps transformé
 */
export function transformerModule(code) {
  const deps = [];
  const fonctions = [];
  const constantes = [];

  let out = String(code);

  // import { a, b as c } from './x.js';
  out = out.replace(
    /^import\s*\{([\s\S]*?)\}\s*from\s*['"]\.\/([^'"]+)['"]\s*;?/gm,
    (_, spec, dep) => {
      deps.push(dep);
      const liaisons = lireBindings(spec)
        .map(({ source, cible }) => (source === cible ? source : `${source}: ${cible}`))
        .join(', ');
      return `const { ${liaisons} } = req(${JSON.stringify(dep)});`;
    },
  );

  // export { a, b as c } from './x.js';
  out = out.replace(
    /^export\s*\{([\s\S]*?)\}\s*from\s*['"]\.\/([^'"]+)['"]\s*;?/gm,
    (_, spec, dep) => {
      deps.push(dep);
      const pairs = lireBindings(spec).map(({ source, cible }) => `${cible}: _m.${source}`).join(', ');
      return `Object.assign(exports, ((_m) => ({ ${pairs} }))(req(${JSON.stringify(dep)})));`;
    },
  );

  // export [async] function nom(
  out = out.replace(
    /^export\s+(async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/gm,
    (_, asyncKw = '', nom) => {
      fonctions.push(nom);
      return `${asyncKw}function ${nom}(`;
    },
  );

  // export const|let|var nom
  out = out.replace(
    /^export\s+(const|let|var)\s+([A-Za-z_$][\w$]*)\b/gm,
    (_, kw, nom) => {
      constantes.push({ source: nom, cible: nom });
      return `${kw} ${nom}`;
    },
  );

  // export { a, b as c };
  out = out.replace(
    /^export\s*\{([\s\S]*?)\}\s*;?/gm,
    (_, spec) => {
      constantes.push(...lireBindings(spec));
      return '';
    },
  );

  const entete = fonctions.map(nom => `exports.${nom} = ${nom};`).join(' ');
  const pied = constantes.map(({ source, cible }) => `exports.${cible} = ${source};`).join(' ');
  const corps = [entete, out, pied].filter(Boolean).join('\n');
  return { deps, corps };
}

function collecterModules(dossierPage, entree = 'app.js') {
  const modules = new Map();
  const pile = [entree];
  while (pile.length) {
    const nom = pile.pop();
    if (modules.has(nom)) continue;
    const brut = readFileSync(join(dossierPage, nom), 'utf8');
    const { deps, corps } = transformerModule(brut);
    modules.set(nom, corps);
    for (const dep of deps) {
      if (!modules.has(dep)) pile.push(dep);
    }
  }
  return modules;
}

function assemblerScript(modules, entree = 'app.js') {
  const entrees = [...modules.entries()].map(
    ([nom, corps]) => `${JSON.stringify(nom)}: function(exports, req) {\n${corps}\n}`,
  );
  return `(() => {
'use strict';
const _mods = {
${entrees.join(',\n')}
};
const _cache = Object.create(null);
function _req(id) {
  if (_cache[id]) return _cache[id];
  const fn = _mods[id];
  if (!fn) throw new Error('Module introuvable : ' + id);
  const exports = Object.create(null);
  _cache[id] = exports;
  fn(exports, _req);
  return exports;
}
_req(${JSON.stringify(entree)});
})();`;
}

/**
 * Construit le fichier dashboard.html autonome à partir du dossier `page/` et des tables exportées.
 * @param {{ dossierPage: string, tables: Record<string, unknown[]>, version?: string }} opts sources à assembler
 * @returns {string} document HTML autonome ouvrable directement en `file://`
 */
export function construireHtmlAutonome({ dossierPage, tables, version = '' }) {
  const html = readFileSync(join(dossierPage, 'index.html'), 'utf8');
  const css = echapperStyle(readFileSync(join(dossierPage, 'theme.css'), 'utf8'));
  const themeInit = echapperScript(readFileSync(join(dossierPage, 'theme-init.js'), 'utf8'));
  const d3 = echapperScript(readFileSync(join(dossierPage, 'vendor', 'd3.v7.min.js'), 'utf8'));
  const modules = collecterModules(dossierPage, 'app.js');
  const appBundle = echapperScript(assemblerScript(modules, 'app.js'));
  const metaVersion = MOTIF_VERSION.test(version) ? `  <meta name="conso-version" content="${version}">\n` : '';
  const dataBlock = `  <script id="conso-data" type="application/json">${serialiserJson(tables)}</script>\n`;

  const remplacer = (src, motif, contenu, etiquette) => {
    if (!motif.test(src)) throw new Error(`bundle : balise ${etiquette} introuvable dans page/index.html`);
    return src.replace(motif, () => contenu);
  };

  let out = html;
  out = remplacer(out, /<link\s+rel="stylesheet"\s+href="theme\.css"\s*>/i, `<style>\n${css}\n</style>`, 'theme.css');
  out = remplacer(
    out,
    /<script\s+src="theme-init\.js"\s*><\/script>/i,
    `<script>\n${themeInit}\n</script>`,
    'theme-init.js',
  );
  if (metaVersion) {
    out = remplacer(out, /<\/head\s*>/i, `${metaVersion}</head>`, '</head>');
  }
  out = remplacer(
    out,
    /<script\s+src="vendor\/d3\.v7\.min\.js"\s*><\/script>/i,
    `${dataBlock}  <script>\n${d3}\n</script>`,
    'd3.v7.min.js',
  );
  out = remplacer(
    out,
    /<script\s+type="module"\s+src="app\.js"\s*><\/script>/i,
    `<script>\n${appBundle}\n</script>`,
    'app.js',
  );
  return out;
}
