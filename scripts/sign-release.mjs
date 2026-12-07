/**
 * Signs a release's SHA256SUMS with the Ed25519 private key, run by the key holder on their own machine.
 * The key path comes from RELEASE_SIGNING_KEY; the key is never printed, copied into the repo or sent anywhere.
 * With --new-key <dir> it creates a key pair: the private key stays in <dir> (mode 600), the public key goes to deploy/release-keys.pem.
 *
 * Never: asks for the private key in chat or reads it from the repository.
 */
import { generateKeyPairSync, createPrivateKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
const [arg, dir] = process.argv.slice(2);
if (arg === '--new-key') {
  if (!dir) { console.error('usage: sign-release.mjs --new-key <private dir outside the repo>'); process.exit(2); }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  writeFileSync(join(dir, 'release-signing.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  appendFileSync('deploy/release-keys.pem', publicKey.export({ type: 'spki', format: 'pem' }));
  console.log('key pair created; public key appended to deploy/release-keys.pem');
} else {
  const keyPath = process.env.RELEASE_SIGNING_KEY;
  if (!arg || !keyPath) { console.error('usage: RELEASE_SIGNING_KEY=<path> sign-release.mjs <version>'); process.exit(2); }
  const sums = readFileSync(join('release-out', arg, 'SHA256SUMS'));
  const sig = sign(null, sums, createPrivateKey(readFileSync(keyPath)));
  writeFileSync(join('release-out', arg, 'SHA256SUMS.sig'), sig.toString('base64') + '\n');
  console.log(`signed release-out/${arg}/SHA256SUMS`);
}
