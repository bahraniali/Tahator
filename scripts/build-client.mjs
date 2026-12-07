/**
 * Builds the browser app into dist/client: esbuild bundles the React code with code splitting (rare pages in their own chunks),
 * Tailwind 4 compiles only the classes the code uses, file names carry a content hash, every file is pre-compressed (br, gz),
 * and the build fails when the first load is above the budget.
 *
 * Rules: the first load (index.html + entry JS + CSS, gzip) must stay under 220 KB; a report of every chunk is printed.
 * Never: inlines scripts in index.html (the CSP allows only same-origin scripts).
 */
import { build } from 'esbuild';
import { compile } from 'tailwindcss';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist/client');
const assets = join(out, 'assets');
const BUDGET_GZIP = 220 * 1024;

rmSync(out, { recursive: true, force: true });
mkdirSync(assets, { recursive: true });

// 1. JavaScript
const js = await build({
  entryPoints: [join(root, 'client/src/main.tsx')],
  bundle: true, splitting: true, format: 'esm', target: 'es2022', minify: true, sourcemap: false,
  outdir: assets, entryNames: '[name]-[hash]', chunkNames: 'chunk-[hash]', assetNames: '[name]-[hash]',
  jsx: 'automatic', loader: { '.css': 'empty' }, metafile: true, legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning',
});

// 2. CSS: Tailwind 4 from the token file, only the classes found in the sources
function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const sources = [...walk(join(root, 'client/src')), ...walk(join(root, 'shared'))].filter((f) => /\.(tsx?|css)$/.test(f));
const candidates = new Set();
for (const f of sources) for (const m of readFileSync(f, 'utf8').matchAll(/[^\s"'`{}<>()]+/g)) candidates.add(m[0]);
const twDir = dirname(fileURLToPath(import.meta.resolve('tailwindcss/package.json')));
const compiler = await compile(readFileSync(join(root, 'client/src/app.css'), 'utf8'), {
  base: join(root, 'client/src'),
  loadStylesheet: async (id, base) => {
    const file = id === 'tailwindcss' ? join(twDir, 'index.css') : id.startsWith('tailwindcss/') ? join(twDir, id.slice('tailwindcss/'.length)) : resolve(base, id);
    return { path: file, base: dirname(file), content: readFileSync(file, 'utf8') };
  },
});
// self-hosted Vazirmatn (SIL OFL): hashed copies, swap so text shows at once in the system font
const WEIGHTS = { Regular: 400, Medium: 500, SemiBold: 600, Bold: 700 };
let fontFaces = '';
for (const [name, weight] of Object.entries(WEIGHTS)) {
  const buf = readFileSync(join(root, `client/fonts/Vazirmatn-${name}.woff2`));
  const file = `vazirmatn-${weight}-${createHash('sha256').update(buf).digest('hex').slice(0, 10)}.woff2`;
  writeFileSync(join(assets, file), buf);
  fontFaces += `@font-face{font-family:Vazirmatn;font-style:normal;font-weight:${weight};font-display:swap;src:url(/assets/${file}) format("woff2")}`;
}
const cssRaw = fontFaces + compiler.build([...candidates]);
const { transform } = await import('esbuild');
const css = (await transform(cssRaw, { loader: 'css', minify: true })).code;
const cssName = `app-${createHash('sha256').update(css).digest('hex').slice(0, 10)}.css`;
writeFileSync(join(assets, cssName), css);

// 3. index.html
const entry = Object.entries(js.metafile.outputs).find(([, o]) => o.entryPoint?.endsWith('main.tsx'))[0];
const entryUrl = '/' + relative(out, join(root, entry)).replaceAll('\\', '/');
const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#1f5fbf">
<title>تهاتر ساختمانی</title>
<link rel="stylesheet" href="/assets/${cssName}">
<script type="module" src="${entryUrl}"></script>
</head>
<body><div id="app"></div><noscript>برای کار با سامانه، جاوااسکریپت مرورگر را روشن کنید.</noscript></body>
</html>
`;
writeFileSync(join(out, 'index.html'), html);

// 4. pre-compress and measure
const report = [];
for (const f of walk(out)) {
  if (/\.(br|gz|woff2)$/.test(f)) continue;
  const body = readFileSync(f);
  const gz = gzipSync(body, { level: 9 });
  writeFileSync(`${f}.gz`, gz);
  writeFileSync(`${f}.br`, brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }));
  report.push({ file: relative(out, f), raw: body.length, gzip: gz.length });
}
const firstLoad = report.filter((r) => r.file === 'index.html' || r.file === relative(out, join(root, entry)) || r.file.endsWith(cssName)).reduce((s, r) => s + r.gzip, 0);
// static imports of the entry chunk are also part of the first load
const entryImports = js.metafile.outputs[entry].imports.filter((i) => i.kind === 'import-statement').map((i) => relative(out, join(root, i.path)));
const firstLoadAll = firstLoad + report.filter((r) => entryImports.includes(r.file)).reduce((s, r) => s + r.gzip, 0);
for (const r of report.sort((a, b) => b.gzip - a.gzip)) console.log(`${r.file.padEnd(40)} ${String(r.raw).padStart(8)} B  gzip ${String(r.gzip).padStart(7)} B`);
console.log(`first load (gzip): ${(firstLoadAll / 1024).toFixed(1)} KB of ${BUDGET_GZIP / 1024} KB budget`);
writeFileSync(join(root, 'dist/bundle-report.json'), JSON.stringify({ firstLoadGzip: firstLoadAll, budget: BUDGET_GZIP, files: report }, null, 2));
if (firstLoadAll > BUDGET_GZIP) {
  console.error('bundle budget exceeded');
  process.exit(1);
}
