/**
 * Builds a release folder from a clean checkout of main: runs the full gate, packs what the server needs (server source, migrations,
 * shared, the built client, deploy/ (so the installer and updater travel with the release), package files and the production node_modules) into tahator-<version>.tar.gz, writes release-requires.json,
 * NOTES.md and SHA256SUMS, smoke-starts the packed app on a scratch database, and makes the one-file bundle for upload.
 * Signing is a separate step (scripts/sign-release.mjs or the phone signing page); publishing is scripts/publish-release.mjs.
 *
 * Rules: runs only when the owner said «نسخه بساز»; the gate always runs; an existing release-out/<version> is never overwritten;
 * the notes come from docs/releases/<version>.md (written for the owner, in Persian).
 * Never: includes data, keys, tests, dev tools or .env files; runs anything on the server.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import mysql from 'mysql2/promise';

const root = process.cwd();
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
if (git('status', '--porcelain')) { console.error('working tree is not clean; commit first'); process.exit(1); }
const out = join(root, 'release-out', version);
if (existsSync(out)) { console.error(`release-out/${version} exists; bump the version`); process.exit(1); }
const notesFile = join(root, 'docs/releases', `${version}.md`);
if (!existsSync(notesFile)) { console.error(`write docs/releases/${version}.md (what changed, for the owner) first`); process.exit(1); }
if (spawnSync('node', ['scripts/gate.mjs', '--e2e'], { stdio: 'inherit' }).status !== 0) process.exit(1);

// 1. stage the app and install production packages from the lock file
const stage = mkdtempSync(join(tmpdir(), `tahator-stage-${version}-`));
for (const p of ['server/src', 'server/migrations', 'shared', 'dist/client', 'deploy', 'package.json', 'package-lock.json']) cpSync(p, join(stage, p), { recursive: true });
execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: stage, stdio: 'inherit' });

// 2. smoke start the staged app on a scratch database
const dbName = `${process.env.DB_DATABASE ?? 'tahator'}_smoke`;
const dbPass = process.env.DB_PASSWORD ?? 'tahator-dev';
const admin = await mysql.createConnection({ host: process.env.DB_HOST ?? '127.0.0.1', user: process.env.DB_USER ?? 'tahator', password: dbPass });
await admin.query(`DROP DATABASE IF EXISTS \`${dbName}\``);
await admin.query(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
const port = await new Promise((r) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const data = mkdtempSync(join(tmpdir(), 'tahator-smoke-'));
const proc = spawn(process.execPath, ['--import', 'tsx', 'server/src/main.ts'], {
  cwd: stage, stdio: 'ignore',
  env: { PATH: process.env.PATH, DATA_DIR: data, PORT: String(port), NO_WORKER: '1', STATIC_DIR: join(stage, 'dist/client'), DB_DATABASE: dbName, DB_PASSWORD: dbPass, NODE_ENV: 'production' },
});
let ok = false;
for (let i = 0; i < 60 && !ok; i++) { await new Promise((r) => setTimeout(r, 250)); try { const r = await fetch(`http://127.0.0.1:${port}/up`); ok = r.ok && r.headers.get('x-app-version') === version; } catch { /* starting */ } }
proc.kill('SIGTERM');
await admin.query(`DROP DATABASE IF EXISTS \`${dbName}\``);
await admin.end();
rmSync(data, { recursive: true, force: true });
if (!ok) { rmSync(stage, { recursive: true, force: true }); console.error('smoke start of the packed app failed'); process.exit(1); }

// 3. the release folder
mkdirSync(out, { recursive: true });
const tarball = `tahator-${version}.tar.gz`;
chmodSync(stage, 0o755); // mkdtemp makes it 0700, and the archive's top folder becomes the slot folder the app user must enter
execFileSync('tar', ['--sort=name', '--owner=0', '--group=0', '--numeric-owner', '--mtime=@0', '-czf', join(out, tarball), '-C', stage, '.']);
rmSync(stage, { recursive: true, force: true });
const commit = git('rev-parse', 'HEAD');
writeFileSync(join(out, 'release-requires.json'), JSON.stringify({ version, commit, node: '>=22.13', mariadb: '>=10.11', migrations: readdirSync('server/migrations').sort() }, null, 2) + '\n');
writeFileSync(join(out, 'NOTES.md'), readFileSync(notesFile));
const sha = (f) => createHash('sha256').update(readFileSync(join(out, f))).digest('hex');
writeFileSync(join(out, 'SHA256SUMS'), [tarball, 'release-requires.json', 'NOTES.md'].map((f) => `${sha(f)}  ${f}`).join('\n') + '\n');
console.log(`release ${version} built in release-out/${version} (unsigned).`);
console.log('Send the owner this line for the phone signing page (deploy/signing/sign.html, decision 0014):');
console.log(`TAHATOR-SIGN:${readFileSync(join(out, 'SHA256SUMS')).toString('base64')}`);
console.log(`Then: node scripts/sign-release.mjs ${version} --signature '<the TAHATOR-SIG line the owner pasted back>'`);
