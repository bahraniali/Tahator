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
    await p.waitForFunction(() => document.getElementById('signMsg')!.textContent!.includes('رمز درست نیست'));
    await p.fill('#pass', pass);
    await p.click('#sign');
    await p.waitForFunction(() => !document.getElementById('sigBox')!.hidden);
    const line = (await p.textContent('#sig'))!;
    const m = /^TAHATOR-SIG:1\.4\.0:([A-Za-z0-9+/=]+)$/.exec(line);
    assert.ok(m, line);
    assert.equal(verify(null, Buffer.from(sums), createPublicKey(pem), Buffer.from(m[1]!, 'base64')), true);
    assert.deepEqual(requests, [], 'no network request');
  } finally {
    await browser.close();
  }
}, 60_000);
