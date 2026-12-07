/**
 * Verifies a release folder from the command line (the same check the server's updater runs): signature over SHA256SUMS against
 * any key in release-keys.pem, every file's hash, and only the expected files. Exits non-zero on the first problem.
 *
 * Rules: the key file must belong to root and not be writable by others when VERIFY_KEY_OWNER=1 (on servers).
 * Never: installs, runs or downloads anything.
 */
import { readFileSync, statSync } from 'node:fs';
import { verifyRelease } from '../deploy/updater/release-lib.mjs';

const [dir, keys = 'deploy/release-keys.pem'] = process.argv.slice(2);
if (!dir) { console.error('usage: verify-release.mjs <release dir> [keys.pem]'); process.exit(2); }
if (process.env.VERIFY_KEY_OWNER === '1') { const st = statSync(keys); if (st.uid !== 0 || (st.mode & 0o022)) { console.error('key file must be owned by root and not writable by others'); process.exit(1); } }
const r = verifyRelease(dir, readFileSync(keys, 'utf8'));
if (!r.ok) { console.error(r.reason); process.exit(1); }
console.log(`release ${r.version} verified`);
