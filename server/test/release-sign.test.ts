/**
 * Release signing: a signed SHA256SUMS verifies with the public key, and a changed file or a foreign key is refused.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const verifyScript = join(import.meta.dirname, '..', '..', 'scripts/verify-release.mjs');
const run = (dir: string, keys: string) => { try { execFileSync(process.execPath, [verifyScript, dir, keys], { stdio: 'pipe' }); return 'ok'; } catch (e) { return String((e as { stderr: Buffer }).stderr); } };

test('verify-release accepts a correctly signed folder and refuses tampering or a foreign key', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rel-'));
  mkdirSync(join(dir, 'server'));
  writeFileSync(join(dir, 'server/a.ts'), 'export {};\n');
  const sums = `${createHash('sha256').update('export {};\n').digest('hex')}  server/a.ts\n`;
  writeFileSync(join(dir, 'SHA256SUMS'), sums);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  writeFileSync(join(dir, 'SHA256SUMS.sig'), sign(null, Buffer.from(sums), privateKey).toString('base64'));
  const keys = join(dir, 'keys.pem');
  writeFileSync(keys, publicKey.export({ type: 'spki', format: 'pem' }));
  assert.equal(run(dir, keys), 'ok');
  const other = join(dir, 'other.pem');
  writeFileSync(other, generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }));
  assert.match(run(dir, other), /does not match/);
  writeFileSync(join(dir, 'server/a.ts'), 'export const x = 1;\n');
  assert.match(run(dir, keys), /hash mismatch/);
});
