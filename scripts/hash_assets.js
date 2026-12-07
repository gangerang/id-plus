/* eslint-disable no-console */
// Gives each static file in dist/ a copy named for its content, such as iD.min.3f9a1c2b7d.js, and points
// index.html at those copies through iD's assetMap. The copies never change, so they can be cached for good,
// while index.html, which names them, is checked on every load. Run after `npm run all`, for deploying.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DIST = process.argv[2] || 'dist';
const STATIC = /\.(js|mjs|css|json|svg|png|gif|jpe?g|webp|woff2?)$/;
const HASHED = /\.[0-9a-f]{10}\.[a-z0-9]+$/;
const SKIP = new Set(['esbuild.json']);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : [path.relative(DIST, file).split(path.sep).join('/')];
  });
}

const assetMap = {};

function writeHashed(file, data) {
  const hash = crypto.createHash('sha256').update(data).digest('hex').slice(0, 10);
  const hashed = file.replace(/(\.[^./]+)$/, `.${hash}$1`);
  fs.writeFileSync(path.join(DIST, hashed), data);
  assetMap[file] = hashed;
}

const files = walk(DIST).filter(file => STATIC.test(file) && !HASHED.test(file) && !SKIP.has(file));

for (const file of files.filter(file => !file.endsWith('.css'))) {
  writeHashed(file, fs.readFileSync(path.join(DIST, file)));
}

// stylesheets last, pointing their relative url()s at the hashed copies
for (const file of files.filter(file => file.endsWith('.css'))) {
  const dir = path.posix.dirname(file);
  const css = fs.readFileSync(path.join(DIST, file), 'utf8').replace(/url\((['"]?)([^'")]+)\1\)/g, (match, quote, url) => {
    if (/^(data:|https?:|#|\/)/.test(url)) return match;
    const target = path.posix.normalize(path.posix.join(dir, url));
    if (!assetMap[target]) return match;
    return `url(${quote}${path.posix.relative(dir, assetMap[target])}${quote})`;
  });
  writeHashed(file, css);
}

let html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
if (html.includes('.assetMap(')) throw new Error('index.html already has an assetMap');
if (!html.includes('.assetPath(\'\')')) throw new Error('index.html has no .assetPath(\'\') to add the assetMap after');
// every quoted path of a hashed file: link hrefs, and the loader's script src
html = html.replace(/'([^'\s:]+)'/g, (match, url) => assetMap[url] ? `'${assetMap[url]}'` : match);
html = html.replace('.assetPath(\'\')', `.assetPath('')\n            .assetMap(${JSON.stringify(assetMap)})`);
fs.writeFileSync(path.join(DIST, 'index.html'), html);

console.log(`hashed ${Object.keys(assetMap).length} files`);
