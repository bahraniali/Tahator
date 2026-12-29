/**
 * deploy/bin/tahator-domain with stub commands (getent, hostname, certbot, nginx, systemctl, openssl) under a temporary root:
 * a domain that points elsewhere fails with the reason and changes nothing; one that points here gets the ACME folder in an old site file,
 * a certificate (www only when it points here too), server.crt/key as links with the self-signed pair kept, and an ok domain.json;
 * when Nginx refuses the new certificate the self-signed pair comes back. Real certbot, Let's Encrypt and Nginx are not run here.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(import.meta.dirname, '../../deploy/bin/tahator-domain');
const OLD_SITE = 'server {\n    listen 80 default_server;\n    server_name _;\n    location / { return 301 https://$host$request_uri; }\n}\nserver {\n    listen 443 ssl;\n    server_name _;\n}\n';

function box(hosts: Record<string, string>, opts: { nginxRefusesCert?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dom-'));
  const bin = join(root, 'bin');
  const tls = join(root, 'tls');
  const live = join(root, 'le');
  const log = join(root, 'log.txt');
  mkdirSync(bin); mkdirSync(tls);
  writeFileSync(join(tls, 'server.crt'), 'SELF-CRT'); writeFileSync(join(tls, 'server.key'), 'SELF-KEY');
  writeFileSync(join(root, 'site'), OLD_SITE);
  const stub = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\n${body}\n`, { mode: 0o755 });
  stub('hostname', 'echo "62.3.41.30 10.0.0.5"');
  stub('getent', `case "$2" in ${Object.entries(hosts).map(([h, ip]) => `${h}) echo "${ip}  STREAM $2" ;;`).join(' ')} *) exit 2 ;; esac`);
  stub('certbot', `mkdir -p "${live}/tahator"; echo C > "${live}/tahator/fullchain.pem"; echo K > "${live}/tahator/privkey.pem"`);
  stub('nginx', opts.nginxRefusesCert ? `[ -L "${tls}/server.crt" ] && exit 1; exit 0` : 'exit 0');
  stub('systemctl', 'exit 0');
  stub('apt-get', 'exit 0');
  stub('openssl', 'echo "notAfter=Mar 29 22:00:00 2027 GMT"');
  const run = (domain: string) => spawnSync('bash', [SCRIPT, domain], {
    encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, STATUS_DIR: join(root, 'status'), TLS_DIR: tls, NGINX_SITE: join(root, 'site'), ACME_ROOT: join(root, 'acme'), LE_LIVE: live, NOTIFY: '/nonexistent' },
  });
  const status = () => JSON.parse(readFileSync(join(root, 'status/domain.json'), 'utf8'));
  return { root, tls, live, log, run, status, site: () => readFileSync(join(root, 'site'), 'utf8'), calls: () => (existsSync(log) ? readFileSync(log, 'utf8') : '') };
}

test('a domain that does not point here fails with the reason and touches nothing; a bad name never reaches a command', () => {
  const b = box({ 'pollll.ir': '1.2.3.4' });
  const r = b.run('pollll.ir');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /62\.3\.41\.30/);
  assert.match(r.stderr, /1\.2\.3\.4/);
  assert.equal(b.status().ok, false);
  assert.equal(b.site(), OLD_SITE);
  assert.doesNotMatch(b.calls(), /certbot/);
  const bad = b.run('pollll.ir;reboot');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /درست نیست/);
});

test('pointing here: ACME folder added once, certificate for the domain (and www when it points here), links in place of the self-signed pair', () => {
  const b = box({ 'pollll.ir': '62.3.41.30', 'www.pollll.ir': '62.3.41.30' });
  const r = b.run('PoLLLL.ir');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'https://pollll.ir');
  assert.match(b.site(), /acme-challenge/);
  assert.equal(b.site().match(/acme-challenge/g)!.length, 1);
  assert.match(b.calls(), /certbot certonly --webroot -w \S+acme -d pollll\.ir -d www\.pollll\.ir --cert-name tahator/);
  assert.ok(lstatSync(join(b.tls, 'server.crt')).isSymbolicLink());
  assert.equal(readlinkSync(join(b.tls, 'server.crt')), join(b.live, 'tahator/fullchain.pem'));
  assert.equal(readlinkSync(join(b.tls, 'server.key')), join(b.live, 'tahator/privkey.pem'));
  assert.equal(readFileSync(join(b.tls, 'server-ip.crt'), 'utf8'), 'SELF-CRT');
  const s = b.status();
  assert.equal(s.ok, true);
  assert.equal(s.domain, 'pollll.ir');
  assert.equal(s.expires, '2027-03-29T22:00:00Z');
  const again = b.run('pollll.ir');
  assert.equal(again.status, 0, again.stderr);
  assert.equal(b.site().match(/acme-challenge/g)!.length, 1, 'a second run adds nothing twice');
  assert.equal(readFileSync(join(b.tls, 'server-ip.crt'), 'utf8'), 'SELF-CRT', 'the kept self-signed pair is not overwritten by a link');

  const plain = box({ 'pollll.ir': '62.3.41.30' });
  assert.equal(plain.run('pollll.ir').status, 0);
  assert.doesNotMatch(plain.calls(), /-d www\./, 'www is left out while it does not point here');
});

test('when Nginx refuses the new certificate the self-signed pair comes back and the reason is reported', () => {
  const b = box({ 'pollll.ir': '62.3.41.30' }, { nginxRefusesCert: true });
  const r = b.run('pollll.ir');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Nginx/);
  assert.equal(lstatSync(join(b.tls, 'server.crt')).isSymbolicLink(), false);
  assert.equal(readFileSync(join(b.tls, 'server.crt'), 'utf8'), 'SELF-CRT');
  assert.equal(readFileSync(join(b.tls, 'server.key'), 'utf8'), 'SELF-KEY');
  assert.equal(b.status().ok, false);
});
