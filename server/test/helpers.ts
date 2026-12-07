/**
 * Test helpers: a fresh database per test copied from a template migrated once per migration set, a movable clock and a fake notifier.
 *
 * Rules: every test gets its own database file in its own temp folder (no fixed paths), so parallel files never share state.
 * Never: talks to a real messenger or a real server.
 */
import { copyFileSync, existsSync, mkdtempSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Db } from '../src/db/db.ts';
import { migrate, migrationsHash } from '../src/db/migrate.ts';
import { deriveKeys } from '../src/lib/crypto.ts';
import type { Actor, Deps, Notifier, StaffRole } from '../src/domain/context.ts';
import { bootstrapOrg, createPartyUser, createStaffUser } from '../src/domain/auth/auth.ts';
import { ensureDefaultTemplates } from '../src/domain/board/templates.ts';
import { createParty, type PartyRole } from '../src/domain/parties/parties.ts';
import '../src/domain/register.ts';

async function templateFile(): Promise<string> {
  const file = join(tmpdir(), `tahator-template-${migrationsHash()}.sqlite`);
  if (!existsSync(file)) {
    const tmp = `${file}.${process.pid}.${Date.now()}`;
    const db = new Db(tmp);
    await migrate(db);
    await db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;');
    db.close();
    renameSync(tmp, file);
  }
  return file;
}

export class FakeNotifier implements Notifier {
  sent: { chatId: string; text: string }[] = [];
  async send(msg: { chatId: string; text: string }) {
    this.sent.push(msg);
  }
}

export interface World {
  deps: Deps;
  clock: { now: Date; advanceDays(n: number): void };
  notifier: FakeNotifier;
  orgId: number;
  admin: Actor;
  staff(roles: StaffRole[], name?: string): Promise<Actor>;
  party(roles: PartyRole[], name?: string, nationalId?: string): Promise<number>;
  portal(partyId: number): Promise<Actor>;
  dir: string;
}

let userSeq = 0;

/** A fresh organisation with an admin, on its own database. */
export async function world(orgName = 'مجموعه آزمون'): Promise<World> {
  const dir = mkdtempSync(join(tmpdir(), 'tahator-test-'));
  const dbFile = join(dir, 'test.sqlite');
  copyFileSync(await templateFile(), dbFile);
  const db = new Db(dbFile);
  await migrate(db);
  const clock = { now: new Date('2026-12-07T08:00:00Z'), advanceDays(n: number) { this.now = new Date(this.now.getTime() + n * 86_400_000); } };
  const notifier = new FakeNotifier();
  const deps: Deps = { db, keys: deriveKeys(Buffer.alloc(32, 7)), dataDir: dir, clock: () => clock.now, notifier };
  const { orgId, userId } = await bootstrapOrg(deps, orgName, { username: `admin${++userSeq}${process.pid}`, displayName: 'مدیر', password: 'admin-password-1' });
  await ensureDefaultTemplates(deps, orgId);
  const admin: Actor = { orgId, userId, kind: 'staff', roles: ['admin'], partyId: null, name: 'مدیر' };
  return {
    deps, clock, notifier, orgId, admin, dir,
    async staff(roles, name = roles.join('+')) {
      const id = await createStaffUser(deps, admin, { username: `u${++userSeq}x${process.pid}`, displayName: name, password: 'password-12345', roles });
      return { orgId, userId: id, kind: 'staff', roles, partyId: null, name };
    },
    async party(roles, name = `طرف ${++userSeq}`, nationalId) {
      return await createParty(deps, admin, { kind: 'company', name, roles, nationalId });
    },
    async portal(partyId) {
      const id = await createPartyUser(deps, admin, { partyId, username: `p${++userSeq}x${process.pid}`, displayName: 'کاربر طرف', password: 'password-12345' });
      return { orgId, userId: id, kind: 'party', roles: ['party'], partyId, name: 'کاربر طرف' };
    },
  };
}

/** Runs fn and returns the thrown error's class name and message (or null). */
export async function caught(fn: () => unknown): Promise<{ name: string; message: string } | null> {
  try {
    await fn();
    return null;
  } catch (e) {
    return { name: (e as Error).constructor.name, message: (e as Error).message };
  }
}
