/**
 * The server's shell scripts against the real local MariaDB: the backup makes a checked folder and a readable status file, the restore
 * drill loads it into a scratch database and finds the ledger balanced, the heartbeat notices a failed backup; every deploy script parses.
 * Systemd, Nginx and Bale are not run here (NOTIFY is a stub that records its lines).
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { world } from './helpers.ts';
import { serve } from './http-helpers.ts';

const BIN = join(import.meta.dirname, '../../deploy/bin');

test('every deploy shell script parses', () => {
  for (const f of [...readdirSync(BIN).map((n) => join(BIN, n)), join(BIN, '../install.sh')]) execFileSync('bash', ['-n', f]);
});

test('backup, restore drill and heartbeat on a real database', async () => {
  const w = await world();
  const cfg = w.deps.db.config;
  const root = mkdtempSync(join(tmpdir(), 'ops-'));
  const notified = join(root, 'notified.txt');
  const notify = join(root, 'notify.sh');
  writeFileSync(notify, `#!/bin/sh\necho "$1" >> "${notified}"\n`);
  chmodSync(notify, 0o755);
  writeFileSync(join(w.dir, 'app.key'), 'k');
  const env = {
    PATH: process.env.PATH, TAHATOR_APP_ENV: '/nonexistent', TAHATOR_UPDATER_ENV: '/nonexistent', NOTIFY: notify,
    BACKUP_DIR: join(root, 'backups'), STATUS_DIR: join(root, 'status'), DATA_DIR: w.dir,
    DB_HOST: cfg.host, DB_PORT: String(cfg.port), DB_USER: cfg.user, DB_PASSWORD: cfg.password, DB_DATABASE: cfg.database,
  };

  const folder = execFileSync(join(BIN, 'tahator-backup'), ['--reason', 'before-1.0.0'], { env, encoding: 'utf8' }).trim();
  assert.deepEqual(readdirSync(folder).sort(), ['SHA256SUMS', 'data.tar.gz', 'db.sql.gz']);
  const backup = JSON.parse(readFileSync(join(root, 'status/backup.json'), 'utf8'));
  assert.equal(backup.ok, true);
  assert.equal(backup.reason, 'before-1.0.0');
  assert.equal(statSync(join(root, 'status/backup.json')).mode & 0o777, 0o644, 'the app (another user) can read the status');
  assert.equal(statSync(folder).mode & 0o077, 0, 'the backup folder holds app.key and is owner-only');

  execFileSync(join(BIN, 'tahator-restore-drill'), { env });
  const drill = JSON.parse(readFileSync(join(root, 'status/restore-drill.json'), 'utf8'));
  assert.equal(drill.ok, true, drill.detail);
  assert.match(drill.detail, /دفتر تراز/);
  assert.match(readFileSync(notified, 'utf8'), /موفق/);
  const left = execFileSync('mariadb', [`-h${cfg.host}`, `-P${cfg.port}`, `-u${cfg.user}`, '-N', '-B', '-e', `SHOW DATABASES LIKE '${cfg.database}_restore_check'`],
    { env: { ...env, MYSQL_PWD: cfg.password }, encoding: 'utf8' }).trim();
  assert.equal(left, '', 'the scratch database is dropped');

  const app = await serve(w);
  try {
    const hb = { ...env, UP_URL: `${app.base}/up` };
    await promisify(execFile)(join(BIN, 'tahator-heartbeat'), { env: hb }); // async: the app answers /up from this same process
    let beat = JSON.parse(readFileSync(join(root, 'status/heartbeat.json'), 'utf8'));
    assert.equal(beat.ok, true, beat.problems);
    assert.ok(beat.version);

    writeFileSync(join(root, 'status/backup.json'), '{"ok":false}');
    await promisify(execFile)(join(BIN, 'tahator-heartbeat'), { env: hb }); // async: the app answers /up from this same process
    beat = JSON.parse(readFileSync(join(root, 'status/heartbeat.json'), 'utf8'));
    assert.equal(beat.ok, false);
    assert.match(beat.problems, /پشتیبان/);
    assert.match(readFileSync(notified, 'utf8'), /هشدار سرور تهاتر/);
  } finally {
    await app.close();
  }
});
