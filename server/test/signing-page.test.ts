/**
 * The phone signing page (deploy/signing/sign.html) in a real browser engine (headless Chromium, not a real phone): it makes a key file
 * locked with the passphrase, its public key and signature verify in Node exactly as the updater checks them, a wrong passphrase
 * signs nothing, and the page makes no network request.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const page = join(import.meta.dirname, '..', '..', 'deploy/signing/sign.html');

test('the signing page makes an encrypted key file and a signature that Node verifies; a wrong passphrase fails', async () => {
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ acceptDownloads: true });
    const p = await ctx.newPage();
    const requests: string[] = [];
    p.on('request', (r) => { if (!r.url().startsWith('file:') && !r.url().startsWith('blob:')) requests.push(r.url()); });
    await p.goto('file://' + page);
    const pass = 'سه کلمهٔ تصادفی و یک عدد ۴۷';
    await p.fill('#p1', pass);
    await p.fill('#p2', pass);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#make')]);
    const keyFile = await dl.path();
    const keyJson = JSON.parse(readFileSync(keyFile, 'utf8'));
    assert.equal(keyJson.tahatorSigningKey, 1);
    assert.ok(!JSON.stringify(keyJson).includes('PRIVATE'), 'the private key is only stored encrypted');
    const pubText = await p.textContent('#pub');
    const pem = /-----BEGIN PUBLIC KEY-----[\s\S]+-----END PUBLIC KEY-----/.exec(pubText!)![0];

    const sums = `${createHash('sha256').update('a').digest('hex')}  tahator-1.4.0.tar.gz\n${createHash('sha256').update('b').digest('hex')}  release-requires.json\n${createHash('sha256').update('c').digest('hex')}  NOTES.md\n`;
    const request = `TAHATOR-SIGN:${Buffer.from(sums).toString('base64')}`;
    await p.setInputFiles('#keyFile', keyFile);
    await p.fill('#req', request);
    await p.fill('#pass', 'wrong passphrase 123');
    await p.click('#sign');
    await p.locator('#signMsg', { hasText: 'رمز درست نیست' }).waitFor();
    await p.fill('#pass', pass);
    await p.click('#sign');
    await p.locator('#sigBox').waitFor({ state: 'visible' });
    const line = (await p.textContent('#sig'))!;
    const m = /^TAHATOR-SIG:1\.4\.0:([A-Za-z0-9+/=]+)$/.exec(line);
    assert.ok(m, line);
    assert.equal(verify(null, Buffer.from(sums), createPublicKey(pem), Buffer.from(m[1]!, 'base64')), true);
    assert.deepEqual(requests, [], 'no network request');
  } finally {
    await browser.close();
  }
}, 60_000);

test('the CI key: the private part only reaches the clipboard (never the screen or a download); it signs what the public line verifies', async () => {
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext();
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'null' }).catch(() => {});
    const p = await ctx.newPage();
    let downloads = 0;
    p.on('download', () => { downloads++; });
    await p.goto('file://' + page);
    // a stand-in clipboard that keeps what was copied (the browser engine here has no real one)
    await p.evaluate(`window.clip = ''; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.clip = t; } } });`);
    await p.click('#makeCi');
    await p.locator('#ciBox').waitFor({ state: 'visible' });
    assert.ok(!(await p.locator('body').innerText()).includes('PRIVATE KEY'), 'the private key is not shown on the page');
    await p.click('#copyCiPriv');
    const priv = (await p.evaluate('window.clip')) as string;
    assert.match(priv, /^-----BEGIN PRIVATE KEY-----/);
    const pubText = (await p.textContent('#ciPub'))!;
    assert.match(pubText, /^TAHATOR-PUBKEY ci [0-9a-f:]{23}/);
    const pem = /-----BEGIN PUBLIC KEY-----[\s\S]+-----END PUBLIC KEY-----/.exec(pubText)![0];
    const { sign, createPrivateKey } = await import('node:crypto');
    const data = Buffer.from('SHA256SUMS of a release');
    assert.equal(verify(null, data, createPublicKey(pem), sign(null, data, createPrivateKey(priv))), true);
    await p.click('#clearCi');
    assert.equal(await p.locator('#ciBox').isHidden(), true);
    assert.equal(downloads, 0);
  } finally {
    await browser.close();
  }
}, 60_000);

test('the CI key copies on a page opened from a file (no clipboard API, as on Android Chrome), and falls back to a long-press box', async () => {
  const browser = await chromium.launch();
  try {
    const p = await (await browser.newContext()).newPage();
    await p.goto('file://' + page);
    // no clipboard API; the old copy command copies the selected text into window.clip
    await p.evaluate(`Object.defineProperty(navigator, 'clipboard', { value: undefined }); window.clip = ''; document.execCommand = (c) => { if (c !== 'copy' || window.noCopy) return false; window.clip = String(getSelection()) || document.activeElement.value; return true; };`);
    await p.click('#makeCi');
    await p.click('#copyCiPriv');
    assert.match((await p.evaluate('window.clip')) as string, /^-----BEGIN PRIVATE KEY-----/);
    assert.equal(await p.locator('#ciPrivBox').isHidden(), true);
    await p.evaluate('window.noCopy = true');
    await p.click('#copyCiPriv');
    await p.locator('#ciPrivBox').waitFor({ state: 'visible' });
    assert.match(await p.inputValue('#ciPriv'), /^-----BEGIN PRIVATE KEY-----/);
    await p.click('#clearCi');
    assert.equal(await p.inputValue('#ciPriv'), '');
  } finally {
    await browser.close();
  }
}, 60_000);
