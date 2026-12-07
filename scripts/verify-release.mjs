/**
 * Verifies a release folder before install (run by the server's updater, as its own user): the signature over SHA256SUMS against
 * any key in release-keys.pem, then every file's hash. Exits non-zero on the first mismatch, so nothing unverified is installed.
 *
 * Rules: the key file must belong to root and not be writable by others when VERIFY_KEY_OWNER=1 (on servers).
 * Never: installs, runs or downloads anything.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
const [dir, keys = 'deploy/release-keys.pem'] = process.argv.slice(2);
if (!dir) { console.error('usage: verify-release.mjs <release dir> [keys.pem]'); process.exit(2); }
if (process.env.VERIFY_KEY_OWNER === '1') { const st = statSync(keys); if (st.uid !== 0 || (st.mode & 0o022)) { console.error('key file must be owned by root and not writable by others'); process.exit(1); } }
const sums = readFileSync(join(dir, 'SHA256SUMS'));
const sigFile = join(dir, 'SHA256SUMS.sig');
if (!existsSync(sigFile)) { console.error('release is not signed'); process.exit(1); }
const sig = Buffer.from(readFileSync(sigFile, 'utf8').trim(), 'base64');
const pems = readFileSync(keys, 'utf8').match(/-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/g) ?? [];
if (!pems.some((p) => verify(null, sums, createPublicKey(p), sig))) { console.error('signature does not match any release key'); process.exit(1); }
for (const line of sums.toString('utf8').trim().split('\n')) {
  const [hash, file] = line.split(/\s{2}/);
  if (createHash('sha256').update(readFileSync(join(dir, file))).digest('hex') !== hash) { console.error(`hash mismatch: ${file}`); process.exit(1); }
}
console.log('release verified');
