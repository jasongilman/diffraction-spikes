#!/usr/bin/env node
// Checks the library build (run `npm run build:lib` first):
//  - dist/ contains exactly one JavaScript module and its source map;
//  - the bundle (including the inlined worker) does not load anything from the
//    network: no fetch(, XMLHttpRequest, importScripts(, dynamic import() or
//    src=/href= pointing at http(s) URLs, and no WebSocket/EventSource.
//    Plain URL strings (three.js has a few in comments and error messages) are
//    allowed; only loading patterns fail the check;
//  - the bundle imports in Node (no DOM): the pure exports (computePsf,
//    PRESETS, expectedSpikeCount, …) must be usable for SSR and Node tools;
//  - type declarations exist at the path package.json points to.
// Prints the raw and gzipped bundle size.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const failures = [];

function walk(dir) {
  let out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out = out.concat(walk(p));
    else out.push(relative(dist, p));
  }
  return out;
}

let files;
try {
  files = walk(dist);
} catch {
  console.error('dist/ not found: run `npm run build:lib` first.');
  process.exit(1);
}

// Type declarations, if ever emitted, are allowed alongside the bundle.
const isTypes = (f) => f.endsWith('.d.ts') || f.endsWith('.d.ts.map');
const js = files.filter((f) => f.endsWith('.js') && !isTypes(f));
const maps = files.filter((f) => f.endsWith('.js.map'));
const other = files.filter((f) => !js.includes(f) && !maps.includes(f) && !isTypes(f));

if (js.length !== 1) failures.push(`expected exactly one .js module in dist/, found ${js.length}: ${js.join(', ')}`);
if (maps.length !== 1 || (js[0] && maps[0] !== `${js[0]}.map`)) {
  failures.push(`expected exactly one source map (${js[0] ?? '?'}.map), found: ${maps.join(', ') || 'none'}`);
}
if (other.length) failures.push(`unexpected files in dist/: ${other.join(', ')}`);

if (js.length >= 1) {
  const file = join(dist, js[0]);
  const code = readFileSync(file, 'utf8');

  // The worker is inlined as an escaped string; check a decoded copy as well.
  let decoded = code;
  try {
    decoded += '\n' + code.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\'/g, "'");
  } catch {
    /* best effort */
  }

  const patterns = [
    [/\bfetch\s*\(/, 'fetch('],
    [/new\s+XMLHttpRequest\b/, 'new XMLHttpRequest'],
    [/importScripts\s*\(\s*["'`]https?:/, 'importScripts(http…)'],
    [/\bimport\s*\(\s*["'`]https?:/, 'import("http…")'],
    [/\bfrom\s*["'`]https?:/, 'import … from "http…"'],
    [/\bsrc\s*=\s*\\?["'`]https?:/, 'src="http…"'],
    [/\.src\s*=\s*["'`]https?:/, '.src = "http…"'],
    [/\bhref\s*=\s*\\?["'`]https?:/, 'href="http…"'],
    [/new\s+WebSocket\s*\(/, 'new WebSocket('],
    [/new\s+EventSource\s*\(/, 'new EventSource('],
    [/navigator\.sendBeacon\s*\(/, 'navigator.sendBeacon('],
    [/new\s+Worker\s*\(\s*["'`]https?:/, 'new Worker("http…")'],
  ];
  for (const [re, label] of patterns) {
    const m = re.exec(decoded);
    if (m) {
      const at = Math.max(0, m.index - 60);
      failures.push(`network pattern ${label} found: …${decoded.slice(at, m.index + 80).replace(/\s+/g, ' ')}…`);
    }
  }

  const raw = Buffer.byteLength(code);
  const gz = gzipSync(code, { level: 9 }).length;
  const kb = (n) => `${(n / 1024).toFixed(1)} KiB`;
  console.log(`bundle: dist/${js[0]}  ${kb(raw)} raw, ${kb(gz)} gzip`);
}

if (js.length === 1) {
  try {
    const mod = await import(pathToFileURL(join(dist, js[0])).href);
    for (const name of ['computePsf', 'PRESETS', 'expectedSpikeCount', 'SpikeTelescope', 'TAG_NAME']) {
      if (!(name in mod)) failures.push(`bundle does not export ${name}`);
    }
    if (typeof mod.expectedSpikeCount === 'function' && mod.expectedSpikeCount(mod.PRESETS.tri.config) !== 6) {
      failures.push('expectedSpikeCount(PRESETS.tri.config) !== 6 when imported in Node');
    }
  } catch (e) {
    failures.push(`importing the bundle in Node (no DOM) throws: ${e?.message ?? e}`);
  }
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const typesPath = pkg.exports?.['.']?.types ?? pkg.types;
if (typesPath && !existsSync(join(root, typesPath))) {
  failures.push(`package.json types path ${typesPath} does not exist (run \`npm run build:lib\`)`);
}

if (failures.length) {
  for (const f of failures) console.error(`FAIL: ${f}`);
  process.exit(1);
}
console.log('check-bundle: OK (one module + map + types, no network loading patterns, imports in Node)');
