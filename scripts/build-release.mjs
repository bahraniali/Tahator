/**
 * Builds a release folder from a clean checkout: runs the full gate, copies only what the server needs (server source, migrations,
 * the built client, package files), writes SHA256SUMS and release-requires.json, and smoke-starts the package on a free port.
 * Signing is a separate step (scripts/sign-release.mjs) done by whoever holds the private key; the server only verifies.
 *
 * Rules: the gate always runs; output goes to release-out/<version>/ and an existing version folder is never overwritten.
 * Never: includes data, keys, tests or dev tools; runs anything on the server.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { createServer } from 'node:net';

const root = process.cwd();
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim();
if (dirty) { console.error('working tree is not clean; commit first'); process.exit(1); }
const out = join(root, 'release-out', version);
if (existsSync(out)) { console.error(`release-out/${version} exists; bump the version`); process.exit(1); }
if (spawnSync('node', ['scripts/gate.mjs'], { stdio: 'inherit' }).status !== 0) process.exit(1);

mkdirSync(out, { recursive: true });
for (const p of ['server/src', 'server/migrations', 'shared', 'dist/client', 'package.json', 'deploy/release-keys.pem']) if (existsSync(p)) cpSync(p, join(out, p), { recursive: true });
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
writeFileSync(join(out, 'release-requires.json'), JSON.stringify({ version, commit, node: '>=22.13', migrations: readdirSync('server/migrations').sort() }, null, 2));
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const sums = walk(out).sort().map((f) => `${createHash('sha256').update(readFileSync(f)).digest('hex')}  ${relative(out, f).replaceAll('\\', '/')}`).join('\n') + '\n';
writeFileSync(join(out, 'SHA256SUMS'), sums);

// smoke start on the package itself
const port = await new Promise((r) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const data = mkdtempSync(join(tmpdir(), 'tahator-smoke-'));
const proc = spawn(process.execPath, ['--import', 'tsx', join(out, 'server/src/main.ts')], { cwd: out, env: { ...process.env, DATA_DIR: data, PORT: String(port), NO_WORKER: '1', STATIC_DIR: join(out, 'dist/client'), NODE_PATH: join(root, 'node_modules') }, stdio: 'ignore' });
let ok = false;
for (let i = 0; i < 40 && !ok; i++) { await new Promise((r) => setTimeout(r, 250)); try { const r = await fetch(`http://127.0.0.1:${port}/up`); ok = r.ok && r.headers.get('x-app-version') === version; } catch { /* starting */ } }
proc.kill('SIGTERM');
if (!ok) { console.error('smoke start failed'); process.exit(1); }
console.log(`release ${version} ready in release-out/${version} (unsigned); sign with: node scripts/sign-release.mjs ${version}`);
