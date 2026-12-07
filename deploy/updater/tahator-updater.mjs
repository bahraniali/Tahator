#!/usr/bin/env node
/**
 * The server's updater, run as root every minute by tahator-updater.timer (never by the web app): wires updater-core to the machine
 * (git, tar, systemctl, nginx, the backup script, /up over HTTP, Bale) using /etc/tahator/updater.env.
 *   tahator-updater.mjs                   one run: fetch, take uploads, carry out one request
 *   tahator-updater.mjs --install-latest  queue an install of the newest verified version first (used by the installer)
 *
 * Rules: plain Node with no packages; settings come only from the environment file (root-owned, mode 600);
 * commands are run with arguments (never a shell string built from input) and a time limit.
 * Never: prints or sends the Bale token or the deploy key; listens on a port.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadState, runOnce } from './updater-core.mjs';

const env = process.env;
const cfg = {
  updateDir: env.UPDATE_DIR ?? '/var/lib/tahator/updates',
  storeDir: env.STORE_DIR ?? '/var/lib/tahator-updater',
  appRoot: env.APP_ROOT ?? '/opt/tahator/slots',
  keysFile: env.KEYS_FILE ?? '/etc/tahator/release-keys.pem',
  updaterDir: env.UPDATER_DIR ?? '/opt/tahator/updater',
  binDir: env.BIN_DIR ?? '/opt/tahator/bin',
  gitUrl: env.RELEASES_GIT_URL ?? '',
  nginxUpstream: env.NGINX_UPSTREAM ?? '/etc/nginx/tahator-upstream.conf',
  backupScript: env.BACKUP_SCRIPT ?? '/opt/tahator/bin/tahator-backup',
  ports: { blue: Number(env.PORT_BLUE ?? 8301), green: Number(env.PORT_GREEN ?? 8302) },
  upTimeoutMs: Number(env.UP_TIMEOUT_MS ?? 120_000),
  upIntervalMs: 2000,
};

const sys = {
  now: () => new Date().toISOString(),
  clock: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  run: (cmd, args) => new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 15 * 60_000, maxBuffer: 16 * 1024 * 1024, env: { PATH: env.PATH, GIT_SSH_COMMAND: env.GIT_SSH_COMMAND ?? '', HOME: '/root' } }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd} ${args[0] ?? ''}: ${String(stderr || err.message).trim().slice(0, 300)}`));
      else resolve(String(stdout));
    });
  }),
  up: async (port) => {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/up`, { signal: AbortSignal.timeout(3000) });
      return { ok: r.ok, version: r.headers.get('x-app-version') };
    } catch {
      return { ok: false, version: null };
    }
  },
  notify: async (text) => {
    if (!env.BALE_BOT_TOKEN || !env.BALE_CHAT_ID) return;
    try {
      await fetch(`https://tapi.bale.ai/bot${env.BALE_BOT_TOKEN}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: env.BALE_CHAT_ID, text }), signal: AbortSignal.timeout(10_000),
      });
    } catch { /* the page still shows the result */ }
  },
};

if (process.argv.includes('--install-latest')) {
  await runOnce(sys, { ...cfg, gitUrl: cfg.gitUrl }); // fetch first
  const newest = loadState(cfg).available[0];
  if (!newest) { console.error('no verified release is available yet'); process.exit(1); }
  const dir = join(cfg.updateDir, 'requests');
  mkdirSync(dir, { recursive: true });
  const id = randomUUID();
  writeFileSync(join(dir, `.${id}.tmp`), JSON.stringify({ id, action: 'install', version: newest.version, by: 'نصب‌کننده', at: sys.now() }));
  renameSync(join(dir, `.${id}.tmp`), join(dir, `${Date.now()}-${id}.json`));
}
const state = await runOnce(sys, cfg);
const last = state.history[0];
if (process.argv.includes('--install-latest')) {
  console.log(last?.message ?? 'nothing happened');
  process.exit(last?.result === 'installed' ? 0 : 1);
}
