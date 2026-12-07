/**
 * Checks a release folder before anything is installed: the Ed25519 signature over SHA256SUMS against the trusted public keys,
 * then the hash of every listed file, and that only the expected files are present. Shared by the updater and scripts/verify-release.mjs.
 *
 * Rules: plain Node, no packages (the updater runs as root from its own folder); a folder holds exactly
 * tahator-<version>.tar.gz, release-requires.json, NOTES.md, SHA256SUMS and SHA256SUMS.sig; a file name never contains «/» or «..».
 * Never: installs, runs or downloads anything; trusts a version number before the signature checks out.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const RELEASE_FILES = (version) => [`tahator-${version}.tar.gz`, 'release-requires.json', 'NOTES.md', 'SHA256SUMS', 'SHA256SUMS.sig'];
export const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

/** Splits a PEM file that may hold several public keys. */
export function publicKeys(pemText) {
  return pemText.match(/-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/g) ?? [];
}

/** Compares two versions (major.minor.patch); negative when a < b. */
export function compareVersions(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/**
 * Verifies a release folder. Returns { ok: true, version, requires, notes } or { ok: false, reason } with a reason a person can read.
 * expectVersion, when given, must match the version inside the signed release-requires.json.
 */
export function verifyRelease(dir, pemText, expectVersion) {
  try {
    if (!existsSync(join(dir, 'SHA256SUMS'))) return { ok: false, reason: 'SHA256SUMS نیست' };
    if (!existsSync(join(dir, 'SHA256SUMS.sig'))) return { ok: false, reason: 'نسخه امضا نشده است' };
    const sums = readFileSync(join(dir, 'SHA256SUMS'));
    const sig = Buffer.from(readFileSync(join(dir, 'SHA256SUMS.sig'), 'utf8').trim(), 'base64');
    const keys = publicKeys(pemText);
    if (!keys.length) return { ok: false, reason: 'هیچ کلید عمومی‌ای روی سرور نیست' };
    if (!keys.some((p) => verify(null, sums, createPublicKey(p), sig))) return { ok: false, reason: 'امضا با هیچ کلید مورد اعتمادی نمی‌خواند' };
    const listed = new Map();
    for (const line of sums.toString('utf8').trim().split('\n')) {
      const m = /^([0-9a-f]{64}) {2}([A-Za-z0-9._-]+)$/.exec(line);
      if (!m || m[2].includes('..')) return { ok: false, reason: `خط نادرست در SHA256SUMS: ${line.slice(0, 80)}` };
      listed.set(m[2], m[1]);
    }
    for (const [file, hash] of listed) {
      if (!existsSync(join(dir, file))) return { ok: false, reason: `فایل ${file} نیست` };
      if (createHash('sha256').update(readFileSync(join(dir, file))).digest('hex') !== hash) return { ok: false, reason: `هش ${file} نمی‌خواند` };
    }
    const requires = JSON.parse(readFileSync(join(dir, 'release-requires.json'), 'utf8'));
    const version = String(requires.version ?? '');
    if (!VERSION_RE.test(version)) return { ok: false, reason: 'شمارهٔ نسخه نادرست است' };
    if (expectVersion && expectVersion !== version) return { ok: false, reason: `پوشهٔ ${expectVersion} نسخهٔ ${version} را دارد` };
    const expected = RELEASE_FILES(version);
    for (const f of expected.slice(0, 3)) if (!listed.has(f)) return { ok: false, reason: `${f} در SHA256SUMS نیامده` };
    const extra = readdirSync(dir).filter((f) => !expected.includes(f));
    if (extra.length) return { ok: false, reason: `فایل اضافه: ${extra.join('، ')}` };
    return { ok: true, version, requires, notes: readFileSync(join(dir, 'NOTES.md'), 'utf8') };
  } catch (e) {
    return { ok: false, reason: `بررسی نشد: ${e.message}` };
  }
}
