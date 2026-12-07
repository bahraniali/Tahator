/**
 * Test helpers: the worker's real database emptied for each world, a movable clock and a fake notifier.
 *
 * Rules: each worker has its own database (test-db.ts); world() empties it, so tests in a file never see each other's rows.
 * Never: talks to a real messenger or a real server.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';
import { Db } from '../src/db/db.ts';
import { deriveKeys } from '../src/lib/crypto.ts';
import type { Actor, Deps, Notifier, StaffRole } from '../src/domain/context.ts';
import { bootstrapCompany, createPartyUser, createStaffUser } from '../src/domain/auth/auth.ts';
import { ensureDefaultTemplates } from '../src/domain/board/templates.ts';
import { createParty, type PartyRole } from '../src/domain/parties/parties.ts';
import { closeTestAdmin, resetDatabase, testConfig, workerDatabase } from './test-db.ts';
import '../src/domain/register.ts';

let sharedDb: Db | null = null;
afterAll(async () => {
  await sharedDb?.close();
  sharedDb = null;
  await closeTestAdmin();
});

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
  platformPartyId: number;
  admin: Actor;
  staff(roles: StaffRole[], name?: string): Promise<Actor>;
  party(roles: PartyRole[], name?: string, nationalId?: string): Promise<number>;
  portal(partyId: number): Promise<Actor>;
  dir: string;
}

let userSeq = 0;

/** The worker's emptied database with no company yet (a new server before first run). */
export async function emptyWorld(): Promise<{ deps: Deps; dir: string; clock: World['clock']; notifier: FakeNotifier }> {
  const dir = mkdtempSync(join(tmpdir(), 'tahator-test-'));
  const name = await workerDatabase();
  await resetDatabase(name);
  sharedDb ??= new Db(testConfig(name));
  const clock = { now: new Date('2026-12-07T08:00:00Z'), advanceDays(n: number) { this.now = new Date(this.now.getTime() + n * 86_400_000); } };
  const notifier = new FakeNotifier();
  return { deps: { db: sharedDb, keys: deriveKeys(Buffer.alloc(32, 7)), dataDir: dir, clock: () => clock.now, notifier }, dir, clock, notifier };
}

/** A fresh company with an admin, on the worker's emptied database. */
export async function world(companyName = 'مجموعه آزمون'): Promise<World> {
  const { deps, dir, clock, notifier } = await emptyWorld();
  const { userId, platformPartyId } = await bootstrapCompany(deps, companyName, { username: `admin${++userSeq}${process.pid}`, displayName: 'مدیر', password: 'admin-password-1' });
  await ensureDefaultTemplates(deps);
  const admin: Actor = { userId, kind: 'staff', roles: ['admin'], partyId: null, name: 'مدیر' };
  return {
    deps, clock, notifier, platformPartyId, admin, dir,
    async staff(roles, name = roles.join('+')) {
      const id = await createStaffUser(deps, admin, { username: `u${++userSeq}x${process.pid}`, displayName: name, password: 'password-12345', roles });
      return { userId: id, kind: 'staff', roles, partyId: null, name };
    },
    async party(roles, name = `طرف ${++userSeq}`, nationalId) {
      return await createParty(deps, admin, { kind: 'company', name, roles, nationalId });
    },
    async portal(partyId) {
      const id = await createPartyUser(deps, admin, { partyId, username: `p${++userSeq}x${process.pid}`, displayName: 'کاربر طرف', password: 'password-12345' });
      return { userId: id, kind: 'party', roles: ['party'], partyId, name: 'کاربر طرف' };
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
