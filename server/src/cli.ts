/**
 * Server-side commands for setting up an installation (run by whoever deploys, never from the web):
 *   bootstrap <org name> <admin username>   creates the organisation, the platform party, the admin and the default templates;
 *                                            the password is read from TAHATOR_ADMIN_PASSWORD or typed hidden at the prompt.
 *   migrate                                  applies pending migrations and prints them.
 *   check                                    prints migration state, ledger balance and job queue counts.
 *
 * Rules: the password never appears in arguments, logs or shell history; every command is safe to run twice.
 * Never: deletes data; prints a secret.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Db } from './db/db.ts';
import { migrate, listMigrations } from './db/migrate.ts';
import { deriveKeys, loadOrCreateAppKey } from './lib/crypto.ts';
import { bootstrapOrg } from './domain/auth/auth.ts';
import { ensureDefaultTemplates } from './domain/board/templates.ts';
import { ensureContractTemplates } from './domain/contracts/contracts.ts';
import { NoNotifier } from './worker/notifier.ts';
import type { Deps } from './domain/context.ts';
import './domain/register.ts';

const dataDir = process.env.DATA_DIR ?? join(process.cwd(), 'data');
mkdirSync(dataDir, { recursive: true });
const db = new Db(join(dataDir, process.env.DB_FILE ?? 'tahator.sqlite'));
const deps: Deps = { db, keys: deriveKeys(loadOrCreateAppKey(join(dataDir, 'app.key'))), dataDir, clock: () => new Date(), notifier: new NoNotifier() };

async function hiddenPrompt(question: string): Promise<string> {
  if (process.env.TAHATOR_ADMIN_PASSWORD) return process.env.TAHATOR_ADMIN_PASSWORD;
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const c of process.stdin) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString('utf8').trim();
  }
  process.stdout.write(question);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  let value = '';
  return new Promise((resolve) => {
    process.stdin.on('data', (b: Buffer) => {
      const ch = b.toString('utf8');
      if (ch === '\r' || ch === '\n') { process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write('\n'); resolve(value); }
      else if (ch === '\u0003') process.exit(1);
      else if (ch === '\u007f') value = value.slice(0, -1);
      else value += ch;
    });
  });
}

const [cmd, ...args] = process.argv.slice(2);
const ran = await migrate(db);
if (cmd === 'migrate') {
  console.log(ran.length ? `applied: ${ran.join(', ')}` : 'nothing to apply');
} else if (cmd === 'bootstrap') {
  const [orgName, username] = args;
  if (!orgName || !username) { console.error('usage: cli bootstrap <org name> <admin username>'); process.exit(2); }
  const existing = await db.get<{ id: number }>('SELECT id FROM orgs WHERE name = ?', orgName);
  if (existing) {
    await ensureDefaultTemplates(deps, existing.id);
    await ensureContractTemplates(deps, existing.id);
    console.log(`organisation already exists (id ${existing.id}); templates checked`);
  } else {
    const password = await hiddenPrompt('admin password (hidden): ');
    const { orgId } = await bootstrapOrg(deps, orgName, { username, displayName: 'مدیر سامانه', password });
    await ensureDefaultTemplates(deps, orgId);
    await ensureContractTemplates(deps, orgId);
    console.log(`organisation ${orgId} created with admin «${username}»`);
  }
} else if (cmd === 'check') {
  const total = await db.sumBig('SELECT COALESCE(SUM(amount_rials), 0) FROM postings');
  const jobs = await db.all<{ status: string; n: number }>('SELECT status, COUNT(*) n FROM jobs GROUP BY status');
  console.log(JSON.stringify({ migrations: listMigrations().length, ledgerZero: total === 0n, jobs }, null, 2));
} else {
  console.error('commands: bootstrap <org> <admin> | migrate | check');
  process.exit(2);
}
db.close();
