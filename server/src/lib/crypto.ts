/**
 * Seals sensitive fields with AES-256-GCM, makes blind indexes for searching them, and hashes passwords.
 *
 * Rules: one app key per install, created once and never rotated after the first data; keys are derived with HKDF per purpose.
 * Never: logs a key, a plaintext sensitive value or a password; compares secrets in non-constant time.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';

export interface AppKeys { seal: Buffer; index: Buffer; files: Buffer }

/** Derives the per-purpose keys from the 32-byte app key. */
export function deriveKeys(appKey: Buffer): AppKeys {
  const d = (info: string) => Buffer.from(hkdfSync('sha256', appKey, Buffer.alloc(0), info, 32));
  return { seal: d('tahator-seal-v1'), index: d('tahator-index-v1'), files: d('tahator-files-v1') };
}

/** Reads the app key file, creating it (mode 600) on first start. The owner must keep a copy outside the server. */
export function loadOrCreateAppKey(path: string): Buffer {
  if (existsSync(path)) {
    const k = Buffer.from(readFileSync(path, 'utf8').trim(), 'base64');
    if (k.length !== 32) throw new Error('App key file is damaged; restore it from the copy kept outside the server.');
    return k;
  }
  mkdirSync(dirname(path), { recursive: true });
  const k = randomBytes(32);
  writeFileSync(path, k.toString('base64') + '\n', { mode: 0o600 });
  chmodSync(path, 0o600);
  return k;
}

/** Encrypts a UTF-8 string; output is "v1:" + base64(iv | tag | ciphertext). */
export function seal(keys: AppKeys, plaintext: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keys.seal, iv);
  const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}

/** Decrypts a sealed value; throws if it was tampered with. */
export function unseal(keys: AppKeys, sealed: string): string {
  if (!sealed.startsWith('v1:')) throw new Error('Unknown sealed format');
  const buf = Buffer.from(sealed.slice(3), 'base64');
  const d = createDecipheriv('aes-256-gcm', keys.seal, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
}

/** Encrypts file bytes with the file key. */
export function sealBytes(keys: AppKeys, data: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keys.files, iv);
  const ct = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}

/** Decrypts file bytes sealed by sealBytes. */
export function unsealBytes(keys: AppKeys, data: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', keys.files, data.subarray(0, 12));
  d.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([d.update(data.subarray(28)), d.final()]);
}

/** Normalises digits (Persian/Arabic to Latin) and strips spaces and dashes before indexing. */
export function normaliseForIndex(v: string): string {
  return toLatinDigits(v).replace(/[\s\-_.]/g, '').toLowerCase();
}

/** HMAC blind index so a sealed field can be searched by exact value without decrypting every row. */
export function blindIndex(keys: AppKeys, value: string): string {
  return createHmac('sha256', keys.index).update(normaliseForIndex(value)).digest('hex').slice(0, 32);
}

/** Converts Persian and Arabic-Indic digits to Latin digits. */
export function toLatinDigits(s: string): string {
  return s.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

const SCRYPT = { N: 16384, r: 8, p: 1 };

/** Hashes a password with scrypt and a random salt. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const h = scryptSync(password, salt, 32, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${h.toString('base64')}`;
}

/** A hash of a random password, used so unknown usernames cost the same time as known ones. */
export const DUMMY_HASH = hashPassword(randomBytes(12).toString('hex'));

/** Verifies a password in constant time. */
export function verifyPassword(password: string, stored: string): boolean {
  const [alg, saltB64, hashB64] = stored.split('$');
  if (alg !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const got = scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, SCRYPT);
  return timingSafeEqual(expected, got);
}

/** Constant-time string comparison for tokens. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Random URL-safe token. */
export function token(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** SHA-256 hex digest. */
export function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}
