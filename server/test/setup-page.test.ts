/**
 * The phone server-setup page (deploy/setup/server-setup.html) and the first-boot script, without a real server: the page is current,
 * makes no network request, refuses a bad token and makes a user-data script that writes the expected files (run under a temporary
 * root, systemd not started); first boot's release check accepts a properly signed release and refuses a changed or badly signed one.
 * Headless Chromium and bash only: no real phone, provider panel, systemd or Bale.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const root = join(import.meta.dirname, '..', '..');
const page = join(root, 'deploy/setup/server-setup.html');
const firstBoot = join(root, 'deploy/setup/first-boot.sh');
const TOKEN = '1234567890:' + 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';

test('the setup page is built from the current first-boot script and keys', () => {
  execFileSync(process.execPath, [join(root, 'scripts/build-setup-page.mjs'), '--check'], { stdio: 'pipe' });
});

test('the page refuses a bad token, makes a fresh pairing word each time, and its text writes the first-boot files', async () => {
  const browser = await chromium.launch();
  let ud = '', word = '';
  try {
    const p = await browser.newPage();
    const requests: string[] = [];
    p.on('request', (r) => { if (!r.url().startsWith('file:')) requests.push(r.url()); });
    await p.goto('file://' + page);
    await p.fill('#token', 'not a token');
    await p.click('#make');
    assert.match(await p.textContent('#err') ?? '', /توکن/);
    assert.equal(await p.isVisible('#result'), false);
    await p.fill('#token', ` ${TOKEN}‌ `);
    await p.click('#make');
    word = (await p.textContent('#word')) ?? '';
    assert.match(word, /^tahator-[0-9]{6}$/);
    ud = await p.inputValue('#ud');
    await p.click('#make');
    assert.notEqual(await p.textContent('#word'), word, 'a new word on every press');
    assert.deepEqual(requests, []);
  } finally { await browser.close(); }

  assert.match(ud, /^[\t\n\x20-\x7e]+$/, 'plain ASCII only (ParsPack refuses other characters)');
  assert.ok(Buffer.byteLength(ud) < 16384, `user data fits the usual 16 KB limit (${Buffer.byteLength(ud)} bytes)`);
  assert.equal(spawnSync('bash', ['-n'], { input: ud }).status, 0);
  const r = mkdtempSync(join(tmpdir(), 'tahator-ud-'));
  const run = spawnSync('bash', ['-s'], { input: ud, env: { ...process.env, TAHATOR_ROOT: r } });
  assert.equal(run.status, 0, String(run.stderr));
  const env = readFileSync(join(r, 'etc/tahator/bootstrap.env'), 'utf8');
  assert.equal(env, `BALE_BOT_TOKEN='${TOKEN}'\nPAIR_WORD='${word}'\nREPO='bahraniali/tahator'\n`);
  assert.equal(statSync(join(r, 'etc/tahator/bootstrap.env')).mode & 0o777, 0o600);
  assert.equal(readFileSync(join(r, 'usr/local/sbin/tahator-first-boot'), 'utf8'), readFileSync(firstBoot, 'utf8'));
  assert.equal(statSync(join(r, 'usr/local/sbin/tahator-first-boot')).mode & 0o777, 0o755);
  assert.equal(readFileSync(join(r, 'etc/tahator/bootstrap-keys.pem'), 'utf8'), readFileSync(join(root, 'deploy/release-keys.pem'), 'utf8'));
  const unit = readFileSync(join(r, 'etc/systemd/system/tahator-first-boot.service'), 'utf8');
  assert.match(unit, /ConditionPathExists=!\/etc\/tahator\/first-boot.done/);
  assert.match(readFileSync(join(r, 'etc/systemd/system/tahator-first-boot.timer'), 'utf8'), /OnUnitInactiveSec=60s/);
});

test('first boot installs only a release signed by a trusted key whose hashes all match', () => {
  const work = mkdtempSync(join(tmpdir(), 'tahator-fb-'));
  const v = '0.1.0';
  const dir = join(work, v);
  mkdirSync(dir);
  const files: Record<string, string> = { [`tahator-${v}.tar.gz`]: 'pretend tarball', 'release-requires.json': '{}', 'NOTES.md': 'notes' };
  for (const [n, c] of Object.entries(files)) writeFileSync(join(dir, n), c);
  const sums = Object.entries(files).map(([n, c]) => `${createHash('sha256').update(c).digest('hex')}  ${n}`).join('\n') + '\n';
  writeFileSync(join(dir, 'SHA256SUMS'), sums);
  const trusted = generateKeyPairSync('ed25519');
  const other = generateKeyPairSync('ed25519');
  const keys = join(work, 'keys.pem');
  writeFileSync(keys, '# test\n' + other.publicKey.export({ type: 'spki', format: 'pem' }) + trusted.publicKey.export({ type: 'spki', format: 'pem' }));
  const verifyRun = () => spawnSync('bash', [firstBoot, '--verify', dir, keys], { env: { ...process.env, WORK: join(work, 'w'), ETC: join(work, 'etc') }, encoding: 'utf8' });

  writeFileSync(join(dir, 'SHA256SUMS.sig'), sign(null, Buffer.from(sums), trusted.privateKey).toString('base64'));
  const ok = verifyRun();
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.equal(ok.stdout.trim(), v);

  writeFileSync(join(dir, 'NOTES.md'), 'changed');
  assert.notEqual(verifyRun().status, 0, 'a changed file is refused');
  writeFileSync(join(dir, 'NOTES.md'), 'notes');

  writeFileSync(join(dir, 'SHA256SUMS.sig'), sign(null, Buffer.from(sums), generateKeyPairSync('ed25519').privateKey).toString('base64'));
  assert.notEqual(verifyRun().status, 0, 'an unknown key is refused');

  writeFileSync(join(dir, 'SHA256SUMS.sig'), sign(null, Buffer.from(sums), trusted.privateKey).toString('base64'));
  writeFileSync(join(dir, 'run-me.sh'), 'echo hi');
  assert.notEqual(verifyRun().status, 0, 'an extra file is refused');
});
