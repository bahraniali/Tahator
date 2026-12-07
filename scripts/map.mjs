/**
 * Builds the code map in docs/map.md and docs/map/*.md from the code itself (parsed with the TypeScript compiler, never run):
 * one line per module (path — first sentence of its header block — exports), which controllers use each domain module,
 * which routes each controller registers and which pages call them, migrations, scripts and decisions by title.
 *
 * Rules: the output has no dates, so `--check` fails whenever map and code differ; the fix is to rebuild, never to hand-edit.
 * Never: executes the code it maps.
 */
import ts from 'typescript';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');
const walk = (d) => (existsSync(d) ? readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; }) : []);
const rel = (p) => relative(root, p).replaceAll('\\', '/');

function parse(file) {
  const text = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const header = /^\/\*\*([\s\S]*?)\*\//.exec(text.trimStart());
  let summary = null;
  if (header) {
    const body = header[1].split('\n').map((l) => l.replace(/^\s*\*\s?/, '')).join(' ').replace(/\s+/g, ' ').trim();
    summary = body.split(/(?<=[.:])\s/)[0].replace(/[.:]$/, '');
  }
  const exports = [];
  const imports = [];
  const routes = new Set();
  sf.forEachChild((n) => {
    const mods = ts.canHaveModifiers(n) ? ts.getModifiers(n) : undefined;
    const exported = mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) imports.push(n.moduleSpecifier.text);
    if (exported) {
      if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) && n.name) exports.push(n.name.text);
      if (ts.isVariableStatement(n)) for (const d of n.declarationList.declarations) if (ts.isIdentifier(d.name)) exports.push(d.name.text);
    }
  });
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ['on', 'get', 'post', 'href'].includes(n.expression.text)) {
      const a = n.arguments[0];
      if (a && ts.isStringLiteral(a) && /^[a-z]+\.[a-zA-Z]+$/.test(a.text)) routes.add(a.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { file: rel(file), summary, exports, imports: imports.map((i) => (i.startsWith('.') ? rel(resolve(dirname(file), i)) : i)), routes: [...routes].sort() };
}

const code = [...walk(join(root, 'server/src')), ...walk(join(root, 'client/src')), ...walk(join(root, 'shared'))].filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('.d.ts')).sort();
const mods = code.map(parse);
const missing = mods.filter((m) => !m.summary).map((m) => m.file);
const line = (m) => `- \`${m.file}\` — ${m.summary ?? '(no header)'}${m.exports.length ? ` — exports: ${m.exports.join(', ')}` : ''}`;

const files = {};
const section = (title, list) => `## ${title}\n\n${list.map(line).join('\n')}\n`;
files['server.md'] = `# Server modules\n\n${section('Domain', mods.filter((m) => m.file.startsWith('server/src/domain')))}\n${section('HTTP, database, worker, tools', mods.filter((m) => m.file.startsWith('server/src') && !m.file.startsWith('server/src/domain')))}`;
files['client.md'] = `# Client modules\n\n${mods.filter((m) => m.file.startsWith('client/') || m.file.startsWith('shared/')).map((m) => `${line(m)}${m.routes.length ? `\n  - calls: ${m.routes.join(', ')}` : ''}`).join('\n')}\n`;
const controllers = mods.filter((m) => m.file.startsWith('server/src/http/controllers/'));
const pages = mods.filter((m) => m.file.startsWith('client/src/'));
const httpLines = [];
for (const c of controllers) {
  httpLines.push(`## \`${c.file}\`\n`);
  for (const r of c.routes) {
    const users = pages.filter((p) => p.routes.includes(r)).map((p) => p.file.replace('client/src/', ''));
    httpLines.push(`- ${r}${users.length ? ` ← ${users.join(', ')}` : ''}`);
  }
  httpLines.push('');
}
const domainUse = mods.filter((m) => m.file.startsWith('server/src/domain')).map((d) => {
  const base = d.file.replace(/\.tsx?$/, '');
  const by = controllers.filter((c) => c.imports.some((i) => i.replace(/\.tsx?$/, '') === base)).map((c) => c.file.replace('server/src/http/controllers/', ''));
  return by.length ? `- \`${d.file}\` ← ${by.join(', ')}` : null;
}).filter(Boolean);
files['http.md'] = `# Routes by controller (← pages that call them)\n\n${httpLines.join('\n')}\n## Domain modules used by controllers\n\n${domainUse.join('\n')}\n`;
const firstComment = (f) => { const t = readFileSync(f, 'utf8'); const m = /\/\*\*?\s*\n?\s*\*?\s*([^\n]+)/.exec(t) ?? /^--\s*(.+)$/m.exec(t) ?? /^#\s*(.+)$/m.exec(t); return m ? m[1].replace(/^\*\s*/, '').trim() : '(no header)'; };
const ops = [
  '# Migrations, scripts, decisions\n', '## Migrations\n',
  ...walk(join(root, 'server/migrations')).sort().map((f) => `- \`${rel(f)}\` — ${firstComment(f)}`),
  '\n## Scripts\n',
  ...walk(join(root, 'scripts')).filter((f) => /\.(mjs|ts|sh)$/.test(f)).sort().map((f) => `- \`${rel(f)}\` — ${firstComment(f)}`),
  '\n## Decisions\n',
  ...walk(join(root, 'docs/decisions')).filter((f) => f.endsWith('.md')).sort().map((f) => `- \`${rel(f)}\` — ${readFileSync(f, 'utf8').split('\n')[0].replace(/^#\s*/, '')}`),
  '',
];
files['ops.md'] = ops.join('\n');
const index = `# Map\n\nBuilt by \`npm run map\` from the code; never edit by hand. grep here first.\n\n- [server modules](map/server.md) (${mods.filter((m) => m.file.startsWith('server/')).length})\n- [client and shared modules](map/client.md) (${mods.filter((m) => !m.file.startsWith('server/')).length})\n- [routes by controller and the pages that call them](map/http.md)\n- [migrations, scripts, decisions](map/ops.md)\n\n## Missing headers\n\n${missing.length ? missing.map((f) => `- \`${f}\``).join('\n') : '(none)'}\n`;

const outputs = { 'docs/map.md': index, ...Object.fromEntries(Object.entries(files).map(([k, v]) => [`docs/map/${k}`, v])) };
let stale = [];
for (const [p, content] of Object.entries(outputs)) {
  const full = join(root, p);
  if (check) { if (!existsSync(full) || readFileSync(full, 'utf8') !== content) stale.push(p); }
  else { mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, content); }
}
if (check && stale.length) { console.error(`map is stale: ${stale.join(', ')} — run npm run map`); process.exit(1); }
if (missing.length) { console.error(`modules without a header block: ${missing.join(', ')}`); process.exit(1); }
console.log(check ? 'map is current' : `map written: ${mods.length} modules`);
