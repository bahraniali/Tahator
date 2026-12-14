/**
 * Starts the web server and the background worker in one process.
 *
 * Rules: configuration comes from environment variables (DATA_DIR, PORT, NODE_ENV); migrations run at start, forward-only;
 * on SIGTERM the server stops taking requests and the worker returns unfinished jobs to the queue.
 * Never: builds code or runs commands on the server.
 */
import { createServer } from 'node:http';
import { join } from 'node:path';
import { Db, dbConfigFromEnv } from './db/db.ts';
import { migrate } from './db/migrate.ts';
import { deriveKeys, loadOrCreateAppKey } from './lib/crypto.ts';
import { createApp } from './http/app.ts';
import { log } from './lib/log.ts';
import { startWorker } from './worker/worker.ts';
import { notifierFromEnv } from './worker/notifier.ts';
import type { Deps } from './domain/context.ts';
import { APP_VERSION } from './version.ts';
import { ensureDefaultTemplates } from './domain/board/templates.ts';

const dataDir = process.env.DATA_DIR ?? join(process.cwd(), 'data');
const port = Number(process.env.PORT ?? 8300);
const db = new Db(dbConfigFromEnv());
const ran = await migrate(db.config);
if (ran.length) log('info', 'migrated', { ran });
// the browser test runs on a fixed calendar day (plus the time since it started) so its screenshots can be compared; only for an «_e2e» database
const e2eShift = process.env.E2E_NOW && /_e2e$/.test(db.config.database) ? Date.parse(process.env.E2E_NOW) - Number(process.env.E2E_START) : 0;
const deps: Deps = { db, keys: deriveKeys(loadOrCreateAppKey(join(dataDir, 'app.key'))), dataDir, clock: () => new Date(Date.now() + (e2eShift || 0)), notifier: notifierFromEnv() };
await ensureDefaultTemplates(deps); // a new board template version reaches an installed server with its update
const staticDir = process.env.STATIC_DIR ?? join(process.cwd(), 'dist', 'client');
const server = createServer(createApp(deps, { staticDir, secureCookies: process.env.NODE_ENV === 'production', serverTiming: process.env.SERVER_TIMING === '1' }));
const worker = process.env.NO_WORKER === '1' ? null : startWorker(deps);
server.listen(port, '127.0.0.1', () => log('info', 'listening', { port, version: APP_VERSION }));

function shutdown() {
  log('info', 'shutting_down');
  server.close();
  worker?.stop().then(() => { void db.close().then(() => process.exit(0)); });
  if (!worker) void db.close().then(() => process.exit(0));
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
