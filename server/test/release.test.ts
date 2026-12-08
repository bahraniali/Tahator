/**
 * Releases: a signed folder verifies; tampering, a foreign key, an extra file or a wrong version is refused; publishing appends a
 * folder to the releases branch, tags the source commit, refuses the same or a lower version, and never moves the branch backwards.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publicKeys, verifyRelease } from '../../deploy/updater/release-lib.mjs';

const repoRoot = join(import.meta.dirname, '..', '..');

/** Writes a release folder for `version` signed with `key` (a fake tarball: these tests never install it). */
export function makeRelease(dir: string, version: string, key: KeyObject, commit = 'f'.repeat(40)): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `tahator-${version}.tar.gz`), `fake tarball ${version}`);
  writeFileSync(join(dir, 'release-requires.json'), JSON.stringify({ version, commit, node: '>=22.13', migrations: [] }));
  writeFileSync(join(dir, 'NOTES.md'), `نسخهٔ ${version}`);
  const sums = [`tahator-${version}.tar.gz`, 'release-requires.json', 'NOTES.md']
    .map((f) => `${createHash('sha256').update(readFileSync(join(dir, f))).digest('hex')}  ${f}`).join('\n') + '\n';
  writeFileSync(join(dir, 'SHA256SUMS'), sums);
  writeFileSync(join(dir, 'SHA256SUMS.sig'), sign(null, Buffer.from(sums), key).toString('base64') + '\n');
  return dir;
}

test('a signed release verifies; tampering, a foreign key, an extra file or a wrong version is refused', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const dir = makeRelease(mkdtempSync(join(tmpdir(), 'rel-')), '1.2.3', privateKey);
  const ok = verifyRelease(dir, pem, '1.2.3');
  assert.equal(ok.ok, true);
  assert.equal(verifyRelease(dir, pem, '1.2.4').ok, false);
  const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();
  assert.match(String((verifyRelease(dir, other) as { reason: string }).reason), /امضا/);
  assert.equal(verifyRelease(dir, other + pem).ok, true, 'any trusted key may sign (key rotation)');
  writeFileSync(join(dir, 'extra.sh'), 'rm -rf /');
  assert.match(String((verifyRelease(dir, pem) as { reason: string }).reason), /اضافه/);
  const d2 = makeRelease(mkdtempSync(join(tmpdir(), 'rel-')), '1.2.3', privateKey);
  writeFileSync(join(d2, 'tahator-1.2.3.tar.gz'), 'changed');
  assert.match(String((verifyRelease(d2, pem) as { reason: string }).reason), /هش/);
});

test('sign-release attaches a signature from the phone only when it verifies', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const work = mkdtempSync(join(tmpdir(), 'sign-'));
  mkdirSync(join(work, 'deploy'));
  writeFileSync(join(work, 'deploy/release-keys.pem'), publicKey.export({ type: 'spki', format: 'pem' }));
  const dir = makeRelease(join(work, 'release-out/2.0.0'), '2.0.0', privateKey);
  const good = readFileSync(join(dir, 'SHA256SUMS.sig'), 'utf8').trim();
  const run = (sig: string) => { try { execFileSync(process.execPath, [join(repoRoot, 'scripts/sign-release.mjs'), '2.0.0', '--signature', sig], { cwd: work, stdio: 'pipe' }); return 'ok'; } catch (e) { return String((e as { stderr: Buffer }).stderr); } };
  const wrong = sign(null, Buffer.from('other'), privateKey).toString('base64');
  assert.match(run(wrong), /not attached/);
  assert.equal(existsSync(join(dir, 'SHA256SUMS.sig')), false, 'a bad signature is not left behind');
  assert.match(run(`TAHATOR-SIG:2.0.1:${good}`), /not 2\.0\.0/);
  assert.equal(run(`TAHATOR-SIG:2.0.0:${good}`), 'ok');
});

test('publish appends to the releases branch, tags the commit, and refuses the same or a lower version', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const base = mkdtempSync(join(tmpdir(), 'pub-'));
  const remote = join(base, 'remote.git');
  const g = (args: string[], cwd: string) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  execFileSync('git', ['init', '--quiet', '--bare', remote]);
  const repo = join(base, 'repo');
  execFileSync('git', ['init', '--quiet', '-b', 'main', repo]);
  mkdirSync(join(repo, 'deploy'));
  writeFileSync(join(repo, 'deploy/release-keys.pem'), publicKey.export({ type: 'spki', format: 'pem' }));
  writeFileSync(join(repo, '.gitignore'), 'release-out/\n');
  g(['config', 'user.name', 't'], repo); // the publish script tags and commits here; a CI runner has no global identity
  g(['config', 'user.email', 't@t'], repo);
  g(['add', '-A'], repo);
  g(['commit', '-qm', 'one'], repo);
  g(['remote', 'add', 'origin', remote], repo);
  g(['push', '-q', 'origin', 'main'], repo);
  const commit = g(['rev-parse', 'HEAD'], repo);
  const publish = (v: string) => { try { execFileSync(process.execPath, [join(repoRoot, 'scripts/publish-release.mjs'), v], { cwd: repo, stdio: 'pipe' }); return 'ok'; } catch (e) { return String((e as { stderr: Buffer }).stderr); } };

  makeRelease(join(repo, 'release-out/1.0.0'), '1.0.0', privateKey, commit);
  assert.equal(publish('1.0.0'), 'ok');
  makeRelease(join(repo, 'release-out/1.1.0'), '1.1.0', privateKey, commit);
  assert.equal(publish('1.1.0'), 'ok');
  assert.equal(g(['ls-tree', '--name-only', 'releases'], remote).split('\n').sort().join(','), '1.0.0,1.1.0,README.md');
  assert.equal(g(['rev-list', '--count', 'releases'], remote), '2');
  assert.equal(g(['rev-parse', 'v1.1.0^{commit}'], remote), commit);
  assert.ok(existsSync(join(repo, 'release-out/tahator-1.1.0.release')));
  assert.match(publish('1.1.0'), /exists/);
  makeRelease(join(repo, 'release-out/1.0.5'), '1.0.5', privateKey, commit);
  assert.match(publish('1.0.5'), /not above/);
  makeRelease(join(repo, 'release-out/1.2.0'), '1.2.0', generateKeyPairSync('ed25519').privateKey, commit);
  assert.match(publish('1.2.0'), /refused/);
  assert.equal(g(['rev-list', '--count', 'releases'], remote), '2', 'refusals leave the branch as it was');
});

test('the trusted keys in deploy/release-keys.pem are all Ed25519 public keys', () => {
  const keys = publicKeys(readFileSync(join(import.meta.dirname, '../../deploy/release-keys.pem'), 'utf8'));
  assert.ok(keys.length >= 1, 'the owner key is present');
  for (const k of keys) assert.equal(createPublicKey(k).asymmetricKeyType, 'ed25519');
});
