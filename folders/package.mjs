import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';

const args = process.argv.slice(2);
if (args.length !== 1) throw new Error('Usage: node folders/package.mjs OUTPUT.html');
const destination = resolve(args[0]);
const inputs = ['index.html', 'folders.css', 'app.mjs', '../src/compare.mjs', '../src/folder.mjs', '../LICENSE']
  .map(name => new URL(name, import.meta.url));
if (inputs.some(input => fileURLToPath(input) === destination)) {
  throw new Error('Choose an output path separate from the source files.');
}
const [markup, css, app, comparison, folder, license] = await Promise.all(
  inputs.map(async input => (await readFile(input, 'utf8')).replace(/\r\n?/g, '\n')),
);

function replaceOne(source, pattern, replacement) {
  const matches = typeof pattern === 'string' ? source.split(pattern).length - 1 : [...source.matchAll(pattern)].length;
  if (matches !== 1) throw new Error(`Expected exactly one occurrence of ${pattern} in the source.`);
  return source.replace(pattern, replacement);
}

function inlineModule(source, names) {
  const body = source.replace(/^export (?=(?:async )?(?:const|function)\s)/gm, '').trimEnd();
  const bindings = `{ ${names.join(', ')} }`;
  return `const ${bindings} = (() => {\n${body}\nreturn ${bindings};\n})();`;
}

const comparisonNames = ['compareManifests', 'parseManifest'];
const folderNames = ['folderLimits', 'manifestFromFolder', 'serializeManifest'];
const comparisonCode = inlineModule(comparison, comparisonNames);
const folderBody = replaceOne(folder, "import { parseManifest } from './compare.mjs';\n", '');
const folderCode = inlineModule(folderBody, folderNames);
let appBody = replaceOne(app, `import { ${comparisonNames.join(', ')} } from '../src/compare.mjs';\n`, '');
appBody = replaceOne(appBody, `import { ${folderNames.join(', ')} } from '../src/folder.mjs';\n`, '');
const script = `\n(() => {\n'use strict';\n${comparisonCode}\n${folderCode}\n${appBody.trimEnd()}\n})();\n`;
const style = `\n${css.trimEnd()}\n`;
if (/<\/script/i.test(script) || /<\/style|@import\b|\burl\s*\(/i.test(style) || license.includes('-->')) {
  throw new Error('The inline source or license needs a safe representation before packaging.');
}
new Script(script, { filename: 'fileledger-folders.html' });

const canonical = markup.match(/<link rel="canonical" href="(https:\/\/[^"]+)">/)?.[1];
if (!canonical) throw new Error('The page needs an HTTPS canonical URL.');
let html = markup.replace(/^[ \t]*<a\b[^>]*\bdata-hosted-only(?=\s|>)[^>]*>[^<]*<\/a>[ \t]*\n?/gm, '');
if (/\bdata-hosted-only\b/.test(html)) throw new Error('Use a plain-text link for hosted-only content.');
html = html.replace(/<a\b[^>]*>/gi, tag => tag.replace(/\bhref="([^"]*)"/i, (attribute, href) => {
  if (href.startsWith('#')) return attribute;
  const target = new URL(href.replaceAll('&amp;', '&'), canonical);
  if (target.protocol !== 'https:') throw new Error('Offline navigation links must use HTTPS.');
  return `href="${target.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`;
}));
html = replaceOne(html, '<link rel="stylesheet" href="folders.css">', '');
html = replaceOne(html, '<script type="module" src="app.mjs"></script>', '');
if (/<(?:script|style|link\b(?! rel="canonical"))\b|http-equiv="refresh"|\s(?:src|srcset|poster)="[^"]*"/i.test(html)) {
  throw new Error('The offline template contains an unsupported resource.');
}

const hash = source => createHash('sha256').update(source).digest('base64');
const policy = [
  "default-src 'none'",
  `script-src 'sha256-${hash(script)}'`,
  `style-src 'sha256-${hash(style)}'`,
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');
html = replaceOne(html, /(<meta http-equiv="Content-Security-Policy" content=")[^"]*(">)/g,
  (_tag, start, end) => `${start}${policy}${end}`);
html = replaceOne(html, '</head>', () => `<style>${style}</style>\n</head>`);
html = replaceOne(html, '</body>', () => `<script>${script}</script>\n</body>`);

await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, `${html.trimEnd()}\n<!--\n${license.trim()}\n-->\n`);
console.log(destination);
