#!/usr/bin/env node
// Fails the build if the generated service worker precaches a URL that does
// not exist in the build output, still holds the placeholder, or references a
// macOS AppleDouble sidecar ("._name"). Optional argument: a web root to check
// instead of dist/public (e.g. the Capacitor Android assets/public copy).
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, '..', 'dist', 'public'));
const swPath = path.join(root, 'sw.js');
const fail = (msg) => { console.error(`verify-sw-precache: ${msg}`); process.exit(1); };
if (!fs.existsSync(swPath)) fail(`missing ${swPath}`);
const sw = fs.readFileSync(swPath, 'utf8');
if (sw.includes('"__PRECACHE_ASSETS__"')) fail('precache placeholder was not replaced');
const m = sw.match(/const PRECACHE_ASSETS = (\[[^\]]*\]);/);
if (!m) fail('PRECACHE_ASSETS array not found');
const shell = sw.match(/const SHELL_ASSETS = \[\.\.\.new Set\(\[([\s\S]*?)\]\)\];/);
if (!shell) fail('SHELL_ASSETS list not found');
const listed = [
  ...JSON.parse(m[1]),
  ...[...shell[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]),
];
const bad = [];
for (const url of listed) {
  const rel = url.replace(/^\.\//, '');
  if (path.basename(rel).startsWith('._')) bad.push(`AppleDouble entry ${url}`);
  else if (rel !== '' && !fs.existsSync(path.join(root, rel))) bad.push(`missing ${url}`);
}
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
for (const f of walk(root)) if (path.basename(f).startsWith('._')) bad.push(`AppleDouble file ${path.relative(root, f)}`);
if (bad.length) fail(bad.join('; '));
console.log(`verify-sw-precache: ok (${listed.length} URLs, ${root})`);
