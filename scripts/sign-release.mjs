/**
 * Signs a release, or attaches a signature made elsewhere. Three ways, all ending in release-out/<version>/SHA256SUMS.sig:
 *   --new-key <dir>                 creates a key pair on this machine: the private key stays in <dir> (mode 600), the public key is appended to deploy/release-keys.pem;
 *   <version>                       signs with the private key file named by RELEASE_SIGNING_KEY;
 *   <version> --signature <text>    attaches the signature that the phone signing page produced («TAHATOR-SIG:<version>:<base64>»
 *                                   or the bare base64); the private key never left the phone (decision 0014).
 * Every way checks the result against deploy/release-keys.pem before writing it.
 *
 * Never: asks for the private key in chat, prints it, or reads it from the repository.
 */
import { generateKeyPairSync, createPrivateKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { verifyRelease } from '../deploy/updater/release-lib.mjs';

const [arg, a2, a3] = process.argv.slice(2);
if (arg === '--new-key') {
  if (!a2) { console.error('usage: sign-release.mjs --new-key <private dir outside the repo>'); process.exit(2); }
  mkdirSync(a2, { recursive: true, mode: 0o700 });
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  writeFileSync(join(a2, 'release-signing.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  appendFileSync('deploy/release-keys.pem', publicKey.export({ type: 'spki', format: 'pem' }));
  console.log('key pair created; public key appended to deploy/release-keys.pem');
  process.exit(0);
}
if (!arg) { console.error('usage: sign-release.mjs <version> [--signature <base64>] | --new-key <dir>'); process.exit(2); }
const dir = join('release-out', arg);
let sig;
if (a2 === '--signature') {
  const m = /^(?:TAHATOR-SIG:([\d.]+):)?([A-Za-z0-9+/=]{86,90})$/.exec((a3 ?? '').replace(/\s/g, ''));
  if (!m) { console.error('paste the whole line the signing page showed (TAHATOR-SIG:…)'); process.exit(2); }
  if (m[1] && m[1] !== arg) { console.error(`this signature is for version ${m[1]}, not ${arg}`); process.exit(2); }
  sig = m[2];
} else {
  const keyPath = process.env.RELEASE_SIGNING_KEY;
  if (!keyPath) { console.error('set RELEASE_SIGNING_KEY=<path of the private key file>'); process.exit(2); }
  sig = sign(null, readFileSync(join(dir, 'SHA256SUMS')), createPrivateKey(readFileSync(keyPath))).toString('base64');
}
writeFileSync(join(dir, 'SHA256SUMS.sig'), sig + '\n');
const r = verifyRelease(dir, readFileSync('deploy/release-keys.pem', 'utf8'), arg);
if (!r.ok) { rmSync(join(dir, 'SHA256SUMS.sig')); console.error(`not attached: ${r.reason}`); process.exit(1); }
console.log(`release ${arg} signed and verified`);
