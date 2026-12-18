// Bundles ui/src/app.js + @modelcontextprotocol/ext-apps into a single self-contained ui/app.html.
// Zero external scripts/styles (fully compliant with Antigravity's `default-src 'none'` CSP).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cssPath = path.join(__dirname, 'src', 'styles.css');
const entryPath = path.join(__dirname, 'src', 'app.js');
const outHtmlPath = path.join(__dirname, 'app.html');

const css = fs.readFileSync(cssPath, 'utf8');
const built = await esbuild.build({
  entryPoints: [entryPath],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022'],
  write: false,
});

const js = built.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sonar</title>
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<script>${js}</script>
</body>
</html>
`;

fs.writeFileSync(outHtmlPath, html, 'utf8');
console.log(`Built ${outHtmlPath} (${Buffer.byteLength(html, 'utf8')} bytes)`);
