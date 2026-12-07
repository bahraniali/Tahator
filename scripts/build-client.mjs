/**
 * Builds the browser app with Vite into dist/client, pre-compresses every file (br, gz), prints a report of every chunk,
 * and fails when the first load is above the budget.
 *
 * Rules: the first load (index.html + entry JS + its static imports + CSS, gzip) must stay under 220 KB; fonts are not counted
 * (they load with swap); the Vite manifest is moved out of the served folder.
 * Never: inlines scripts in index.html (the CSP allows only same-origin scripts).
 */
import { build } from 'vite';
import { readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist/client');
const BUDGET_GZIP = 220 * 1024;

await build({ configFile: join(root, 'vite.config.ts'), logLevel: 'warn' });
renameSync(join(out, 'manifest.json'), join(root, 'dist/client-manifest.json'));
const manifest = JSON.parse(readFileSync(join(root, 'dist/client-manifest.json'), 'utf8'));

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

// the entry and everything it imports statically, with their CSS
const first = new Set(['index.html']);
const visit = (key) => {
  const m = manifest[key];
  if (!m || first.has(m.file)) return;
  first.add(m.file);
  for (const c of m.css ?? []) first.add(c);
  for (const i of m.imports ?? []) visit(i);
};
visit(Object.keys(manifest).find((k) => manifest[k].isEntry));

const report = [];
for (const f of walk(out)) {
  if (/\.(br|gz|woff2)$/.test(f)) continue;
  const body = readFileSync(f);
  const gz = gzipSync(body, { level: 9 });
  writeFileSync(`${f}.gz`, gz);
  writeFileSync(`${f}.br`, brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }));
  report.push({ file: relative(out, f).replaceAll('\\', '/'), raw: body.length, gzip: gz.length });
}
const firstLoad = report.filter((r) => first.has(r.file)).reduce((s, r) => s + r.gzip, 0);
for (const r of report.sort((a, b) => b.gzip - a.gzip)) console.log(`${(first.has(r.file) ? '* ' : '  ') + r.file.padEnd(44)} ${String(r.raw).padStart(8)} B  gzip ${String(r.gzip).padStart(7)} B`);
console.log(`first load (gzip, * above): ${(firstLoad / 1024).toFixed(1)} KB of ${BUDGET_GZIP / 1024} KB budget`);
writeFileSync(join(root, 'dist/bundle-report.json'), JSON.stringify({ firstLoadGzip: firstLoad, budget: BUDGET_GZIP, files: report }, null, 2));
if (firstLoad > BUDGET_GZIP) {
  console.error('bundle budget exceeded');
  process.exit(1);
}
