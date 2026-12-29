/**
 * The server's updater with a fake machine (systemctl, nginx, /up and Bale are fakes; git and tar are real): uploads are checked like
 * GitHub releases, an install backs up first and switches only after three good /up answers, a sick new version leaves the old one
 * serving, and rollback swaps back. Tested only with fakes: no real systemd, Nginx or server.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, createHash, sign, type KeyObject } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runOnce, type Cfg, type Sys } from '../../deploy/updater/updater-core.mjs';

function realRelease(dir: string, version: string, key: KeyObject, fill?: (app: string) => void): string {
  const app = mkdtempSync(join(tmpdir(), 'app-'));
  writeFileSync(join(app, 'package.json'), JSON.stringify({ version }));
  fill?.(app);
  mkdirSync(dir, { recursive: true });
  execFileSync('tar', ['-czf', join(dir, `tahator-${version}.tar.gz`), '-C', app, '.']);
  writeFileSync(join(dir, 'release-requires.json'), JSON.stringify({ version, commit: 'c'.repeat(40), migrations: ['0001_base.sql'] }));
  writeFileSync(join(dir, 'NOTES.md'), `تغییرهای ${version}`);
  const sums = [`tahator-${version}.tar.gz`, 'release-requires.json', 'NOTES.md'].map((f) => `${createHash('sha256').update(readFileSync(join(dir, f))).digest('hex')}  ${f}`).join('\n') + '\n';
  writeFileSync(join(dir, 'SHA256SUMS'), sums);
  writeFileSync(join(dir, 'SHA256SUMS.sig'), sign(null, Buffer.from(sums), key).toString('base64'));
  return dir;
}

function bundle(relDir: string, version: string, out: string, extra?: string): string {
  const files = [`tahator-${version}.tar.gz`, 'release-requires.json', 'NOTES.md', 'SHA256SUMS', 'SHA256SUMS.sig'];
  if (extra) { writeFileSync(join(relDir, extra), 'x'); files.push(extra); }
  execFileSync('tar', ['-cf', out, '-C', relDir, ...files]);
  return out;
}

function machine(opts: { healthy?: (slot: string, version: string) => boolean } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'upd-'));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const cfg: Cfg = {
    updateDir: join(base, 'updates'), storeDir: join(base, 'store'), appRoot: join(base, 'slots'), keysFile: join(base, 'keys.pem'), gitUrl: '',
    nginxUpstream: join(base, 'upstream.conf'), backupScript: '/opt/tahator/bin/tahator-backup', ports: { blue: 8301, green: 8302 }, upTimeoutMs: 20, upIntervalMs: 1,
  };
  writeFileSync(cfg.keysFile, publicKey.export({ type: 'spki', format: 'pem' }));
  mkdirSync(join(cfg.updateDir, 'inbox'), { recursive: true });
  mkdirSync(join(cfg.updateDir, 'requests'), { recursive: true });
  const log: string[] = [];
  const running = new Map<string, string>();
  const messages: string[] = [];
  let t = 0;
  const sys: Sys = {
    now: () => new Date(Date.UTC(2026, 11, 7, 12, 0, t)).toISOString(),
    clock: () => t++,
    sleep: async () => {},
    async run(cmd, args) {
      if (cmd === 'systemctl' || cmd === 'nginx' || cmd === cfg.backupScript) {
        log.push(`${cmd} ${args.join(' ')}`);
        const m = /^tahator@(blue|green)$/.exec(args[1] ?? '');
        if (m && args[0] === 'start') running.set(m[1]!, JSON.parse(readFileSync(join(cfg.appRoot, m[1]!, 'package.json'), 'utf8')).version);
        if (m && args[0] === 'stop') running.delete(m[1]!);
        return '';
      }
      return execFileSync(cmd, args, { encoding: 'utf8' });
    },
    async up(port) {
      const slot = port === 8301 ? 'blue' : 'green';
      const v = running.get(slot);
      if (!v || (opts.healthy && !opts.healthy(slot, v))) return { ok: false, version: null };
      return { ok: true, version: v };
    },
    async notify(text) { messages.push(text); },
  };
  const request = (action: 'install' | 'rollback', version?: string) =>
    writeFileSync(join(cfg.updateDir, 'requests', `${Date.now()}-${Math.random().toString(36).slice(2)}.json`), JSON.stringify({ id: 'r' + Math.random(), action, version, by: 'مدیر' }));
  const upload = (version: string, key = privateKey, extra?: string) =>
    bundle(realRelease(mkdtempSync(join(tmpdir(), 'r-')), version, key), version, join(cfg.updateDir, 'inbox', `${version}-${Math.random()}.release`), extra);
  return { cfg, sys, log, running, messages, request, upload, privateKey, base };
}

test('an uploaded bundle is verified like a GitHub release; a forged or padded one is refused and the inbox is emptied', async () => {
  const m = machine();
  m.upload('1.0.0');
  m.upload('1.0.1', generateKeyPairSync('ed25519').privateKey);
  m.upload('1.0.2', m.privateKey, 'run.sh');
  const s = await runOnce(m.sys, m.cfg);
  assert.deepEqual(s.available.map((a) => a.version), ['1.0.0']);
  assert.equal(s.available[0]!.source, 'upload');
  assert.equal(s.rejected.length, 2);
  assert.ok(s.rejected.some((r) => /امضا/.test(r.reason)));
  assert.ok(s.rejected.some((r) => /بستهٔ نسخه/.test(r.reason)));
  assert.deepEqual(readdirSync(join(m.cfg.updateDir, 'inbox')), []);
});

test('install: backup first, the new slot must answer /up three times, then Nginx switches and the old slot stops; rollback swaps back', async () => {
  const m = machine();
  m.upload('1.0.0');
  m.upload('1.1.0');
  await runOnce(m.sys, m.cfg);
  m.request('install', '1.0.0');
  let s = await runOnce(m.sys, m.cfg);
  assert.equal(s.history[0]!.result, 'installed');
  assert.deepEqual(s.running && [s.running.version, s.running.slot], ['1.0.0', 'blue']);
  assert.match(readFileSync(m.cfg.nginxUpstream, 'utf8'), /127\.0\.0\.1:8301/);
  assert.ok(m.log.indexOf(`${m.cfg.backupScript} --reason before-1.0.0`) < m.log.indexOf('systemctl start tahator@blue'), 'backup before start');
  assert.ok(m.log.includes('systemctl enable tahator@blue'), 'the live slot starts after a reboot');

  m.request('install', '1.1.0');
  s = await runOnce(m.sys, m.cfg);
  assert.deepEqual([s.running!.version, s.running!.slot, s.previous!.version], ['1.1.0', 'green', '1.0.0']);
  assert.match(readFileSync(m.cfg.nginxUpstream, 'utf8'), /:8302/);
  assert.deepEqual([...m.running.keys()], ['green'], 'the old slot is stopped after the switch');
  assert.ok(existsSync(join(m.cfg.appRoot, 'blue', 'package.json')), 'the old slot keeps its files for rollback');

  m.request('rollback');
  s = await runOnce(m.sys, m.cfg);
  assert.equal(s.history[0]!.result, 'rolled_back');
  assert.deepEqual([s.running!.version, s.running!.slot, s.previous!.version], ['1.0.0', 'blue', '1.1.0']);
  assert.match(readFileSync(m.cfg.nginxUpstream, 'utf8'), /:8301/);
  assert.ok(m.messages.some((x) => x.includes('به نسخهٔ 1.0.0 برگشت')), 'Bale gets the result');
});

test('a new version that does not come up healthy is stopped and the old one keeps serving', async () => {
  const m = machine({ healthy: (_slot, v) => v !== '2.0.0' });
  m.upload('1.0.0');
  m.upload('2.0.0');
  await runOnce(m.sys, m.cfg);
  m.request('install', '1.0.0');
  await runOnce(m.sys, m.cfg);
  m.request('install', '2.0.0');
  const s = await runOnce(m.sys, m.cfg);
  assert.equal(s.history[0]!.result, 'rolled_back');
  assert.match(s.history[0]!.message, /سالم بالا نیامد/);
  assert.equal(s.running!.version, '1.0.0');
  assert.match(readFileSync(m.cfg.nginxUpstream, 'utf8'), /:8301/);
  assert.deepEqual([...m.running.keys()], ['blue']);
  m.request('install', '9.9.9');
  assert.match((await runOnce(m.sys, m.cfg)).history[0]!.message, /روی سرور نیست/);
});

test('releases are fetched from the releases branch of a git remote and checked one by one', async () => {
  const m = machine();
  const remote = join(m.base, 'remote.git');
  execFileSync('git', ['init', '--quiet', '--bare', '-b', 'releases', remote]);
  const work = join(m.base, 'work');
  execFileSync('git', ['clone', '--quiet', remote, work], { stdio: 'pipe' });
  realRelease(join(work, '1.0.0'), '1.0.0', m.privateKey);
  const second = generateKeyPairSync('ed25519');
  realRelease(join(work, '1.0.1'), '1.0.1', second.privateKey);
  execFileSync('git', ['-C', work, 'checkout', '--quiet', '-b', 'releases']);
  execFileSync('git', ['-C', work, 'add', '-A']);
  execFileSync('git', ['-C', work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'r']);
  execFileSync('git', ['-C', work, 'push', '--quiet', 'origin', 'releases'], { stdio: 'pipe' });
  const s = await runOnce(m.sys, { ...m.cfg, gitUrl: remote });
  assert.equal(s.github?.ok, true);
  assert.deepEqual(s.available.map((a) => [a.version, a.source]), [['1.0.0', 'github']]);
  assert.ok(s.rejected.some((r) => r.name === 'github:1.0.1'));
  const again = await runOnce(m.sys, { ...m.cfg, gitUrl: remote });
  assert.equal(again.available.length, 1, 'a second run adds nothing twice');
  appendFileSync(m.cfg.keysFile, second.publicKey.export({ type: 'spki', format: 'pem' })); // the server learns a new key
  const learned = await runOnce(m.sys, { ...m.cfg, gitUrl: remote });
  assert.deepEqual(learned.available.map((a) => a.version), ['1.0.1', '1.0.0'], 'a release refused under the old keys is checked again');
  assert.equal(learned.rejected.some((r) => r.name === 'github:1.0.1'), false);
  execFileSync('rm', ['-rf', remote]); // GitHub cut off
  const cut = await runOnce(m.sys, { ...m.cfg, gitUrl: remote });
  assert.equal(cut.github?.ok, false);
  assert.deepEqual(cut.available.map((a) => a.version), ['1.0.1', '1.0.0'], 'what was verified stays installable');
});

test('after a healthy install the trusted keys and the root tools follow the release; a second key then verifies, a dropped key no longer does', async () => {
  const m = machine();
  m.cfg.updaterDir = join(m.base, 'opt-updater');
  m.cfg.binDir = join(m.base, 'opt-bin');
  mkdirSync(m.cfg.updaterDir, { recursive: true });
  mkdirSync(m.cfg.binDir, { recursive: true });
  const ci = generateKeyPairSync('ed25519');
  const pem = (k: KeyObject) => k.export({ type: 'spki', format: 'pem' }) as string;
  const oldPub = readFileSync(m.cfg.keysFile, 'utf8');
  const withDeploy = (keys: string) => (app: string) => {
    mkdirSync(join(app, 'deploy/updater'), { recursive: true });
    mkdirSync(join(app, 'deploy/bin'), { recursive: true });
    for (const f of ['release-lib.mjs', 'updater-core.mjs', 'tahator-updater.mjs']) writeFileSync(join(app, 'deploy/updater', f), `// ${f} of the new release`);
    writeFileSync(join(app, 'deploy/bin/tahator-backup'), '#!/bin/sh\necho new');
    writeFileSync(join(app, 'deploy/release-keys.pem'), keys);
  };
  const put = (version: string, key: KeyObject, keys: string) =>
    bundle(realRelease(mkdtempSync(join(tmpdir(), 'r-')), version, key, withDeploy(keys)), version, join(m.cfg.updateDir, 'inbox', `${version}.release`));

  put('2.0.0', m.privateKey, oldPub + pem(ci.publicKey));
  await runOnce(m.sys, m.cfg);
  m.request('install', '2.0.0');
  let s = await runOnce(m.sys, m.cfg);
  assert.equal(s.history[0]!.result, 'installed');
  assert.match(s.history[0]!.message, /کلیدهای مورد اعتماد: ۲/);
  assert.match(readFileSync(join(m.cfg.updaterDir, 'updater-core.mjs'), 'utf8'), /new release/);
  assert.match(readFileSync(join(m.cfg.binDir, 'tahator-backup'), 'utf8'), /new/);

  put('2.1.0', ci.privateKey, pem(ci.publicKey));
  s = await runOnce(m.sys, m.cfg);
  assert.ok(s.available.some((a) => a.version === '2.1.0'), 'signed by the CI key, trusted after 2.0.0');
  m.request('install', '2.1.0');
  s = await runOnce(m.sys, m.cfg);
  assert.equal(s.history[0]!.result, 'installed');
  put('2.2.0', m.privateKey, oldPub);
  s = await runOnce(m.sys, m.cfg);
  assert.ok(!s.available.some((a) => a.version === '2.2.0'), 'the phone key was left out of 2.1.0, so it is no longer trusted');

  put('2.3.0', ci.privateKey, '# no keys here\n');
  await runOnce(m.sys, m.cfg);
  m.request('install', '2.3.0');
  s = await runOnce(m.sys, m.cfg);
  assert.equal(s.history[0]!.result, 'installed');
  assert.match(readFileSync(m.cfg.keysFile, 'utf8'), /BEGIN PUBLIC KEY/, 'a release without keys never empties the trusted keys');
});

test('a domain request runs tahator-domain with the checked name only; a bad name or a missing script fails without running anything', async () => {
  const m = machine();
  const bin = join(m.base, 'bin');
  const cfg = { ...m.cfg, binDir: bin };
  const ask = (domain: string) => writeFileSync(join(cfg.updateDir, 'requests', `${Date.now()}-${Math.random().toString(36).slice(2)}.json`), JSON.stringify({ id: 'd' + Math.random(), action: 'domain', domain, version: null, by: 'مدیر' }));
  ask('pollll.ir');
  let s = await runOnce(m.sys, cfg);
  assert.equal(s.history[0]?.result, 'failed');
  assert.match(s.history[0]!.message, /نسخهٔ تازه/);
  mkdirSync(bin, { recursive: true });
  const args = join(m.base, 'args.txt');
  writeFileSync(join(bin, 'tahator-domain'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${args}"\n`, { mode: 0o755 });
  ask('pollll.ir;reboot');
  s = await runOnce(m.sys, cfg);
  assert.equal(s.history[0]?.result, 'failed');
  assert.equal(existsSync(args), false, 'the script never saw the bad name');
  ask('pollll.ir');
  s = await runOnce(m.sys, cfg);
  assert.equal(s.history[0]?.result, 'done');
  assert.equal(s.history[0]?.domain, 'pollll.ir');
  assert.equal(readFileSync(args, 'utf8'), 'pollll.ir\n');
  writeFileSync(join(bin, 'tahator-domain'), '#!/bin/sh\necho "رکورد A هنوز به این سرور اشاره نمی‌کند" >&2\nexit 1\n', { mode: 0o755 });
  ask('pollll.ir');
  s = await runOnce(m.sys, cfg);
  assert.equal(s.history[0]?.result, 'failed');
  assert.match(s.history[0]!.message, /رکورد A/);
  assert.equal(s.current, null);
});
