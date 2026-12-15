/**
 * Sign-in, sessions and users; what roles may do lives in roles.ts.
 *
 * Rules: sign-in never reveals whether a username exists (same work and same answer); five failures lock the account for 15 minutes;
 * session tokens are stored only as hashes; the system serves one company, created once at install; there is always at least one active admin;
 * nobody changes their own roles, turns themselves off or sets someone's password without users.manage; their own password
 * only with the current one; turning someone off or giving them a new password
 * ends all their sessions at once.
 * Never: stores or logs a password or a raw session token.
 */
import { enabledFeatures } from '../system/features.ts';
import type { Actor, Deps, Role, StaffRole } from '../context.ts';
import { audit, nowIso, requirePerm } from '../context.ts';
import { assignableRoles, resolveRoles } from './roles.ts';
import { DUMMY_HASH, hashPassword, sha256, token, verifyPassword } from '../../lib/crypto.ts';
import { DomainError, ensure, Forbidden, NotFound, Unauthenticated } from '../../lib/errors.ts';
import { mapAsync } from '../../lib/async.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';
import { foldForSearch } from '../../../../shared/persian.ts';

const SESSION_DAYS = 14;
const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;
const SEEN_WRITE_MS = 5 * 60_000;

interface UserRow { id: number; username: string; display_name: string; password_hash: string; kind: 'staff' | 'party'; party_id: number | null; active: number; failed_count: number; locked_until: string | null }

const USER_COLUMNS = ['id', 'username', 'display_name', 'password_hash', 'kind', 'party_id', 'active', 'failed_count', 'locked_until'] as const;

/** Creates the company (the platform party) and its first admin; used once at install by the CLI. Refuses a second run. */
export async function bootstrapCompany(deps: Deps, companyName: string, admin: { username: string; displayName: string; password: string }): Promise<{ userId: number; platformPartyId: number }> {
  ensure(companyName?.trim(), 'نام مجموعه را بنویسید.', 'name');
  return await deps.db.tx(async () => {
      const q = deps.db.q;
      ensure(!(await q.selectFrom('parties').select('id').where('is_platform', '=', 1).executeTakeFirst()), 'مجموعه قبلاً راه‌اندازی شده است.', 'form');
      const platformPartyId = idOf(await q.insertInto('parties').values({ kind: 'company', name: companyName.trim(), name_search: foldForSearch(companyName), is_platform: 1, created_at: nowIso(deps) }).executeTakeFirst());
      const u = await insertUser(deps, admin.username, admin.displayName, admin.password, 'staff', null);
      await q.insertInto('user_roles').values({ user_id: u, role: 'admin' }).execute();
      // The name typed here is also the name on every page header (Settings → «ظاهر» can change it later).
      await q.insertInto('app_settings').values({ k: 'company_name', v: companyName.trim(), updated_at: nowIso(deps), updated_by: u }).onDuplicateKeyUpdate({ v: companyName.trim() }).execute();
      await audit(deps, null, 'company.bootstrap', 'party', platformPartyId);
      return { userId: u, platformPartyId };
    });
}

/** True once the company has been created. */
export async function isBootstrapped(deps: Deps): Promise<boolean> {
  return !!(await deps.db.q.selectFrom('parties').select('id').where('is_platform', '=', 1).executeTakeFirst());
}

async function insertUser(deps: Deps, username: string, displayName: string, password: string, kind: 'staff' | 'party', partyId: number | null): Promise<number> {
  ensure(/^[a-z0-9._-]{3,40}$/.test(username), 'نام کاربری فقط حروف کوچک انگلیسی، عدد و نقطه باشد (۳ تا ۴۰ نویسه).', 'username');
  ensure(password.length >= 10, 'رمز دست‌کم ۱۰ نویسه باشد.', 'password');
  ensure(!(await deps.db.q.selectFrom('users').select('id').where('username', '=', username).executeTakeFirst()), 'این نام کاربری گرفته شده است.', 'username');
  return idOf(await deps.db.q.insertInto('users').values({
    username, display_name: displayName, password_hash: hashPassword(password), kind, party_id: partyId, created_at: nowIso(deps),
  }).executeTakeFirst());
}

async function addRoles(deps: Deps, userId: number, roles: Role[]): Promise<void> {
  if (roles.length) await deps.db.q.insertInto('user_roles').values(roles.map((role) => ({ user_id: userId, role }))).execute();
}

/** Adds a staff member with roles. */
export async function createStaffUser(deps: Deps, actor: Actor, input: { username: string; displayName: string; password: string; roles: StaffRole[] }): Promise<number> {
  requirePerm(actor, 'users.manage');
  const ok = await assignableRoles(deps);
  ensure(input.roles.length > 0 && input.roles.every((r) => ok.includes(r)), 'دست‌کم یک نقش درست انتخاب کنید.', 'roles');
  return await deps.db.tx(async () => {
      const id = await insertUser(deps, input.username, input.displayName, input.password, 'staff', null);
      await addRoles(deps, id, input.roles);
      await audit(deps, actor, 'user.create', 'user', id, { roles: input.roles });
      return id;
    });
}

/** Gives a builder or supplier a portal account bound to their party. */
export async function createPartyUser(deps: Deps, actor: Actor, input: { partyId: number; username: string; displayName: string; password: string }): Promise<number> {
  requirePerm(actor, 'parties.write');
  const p = await deps.db.q.selectFrom('parties').select('id').where('id', '=', input.partyId).where('is_platform', '=', 0).executeTakeFirst();
  ensure(p, 'طرف پیدا نشد.', 'partyId');
  return await deps.db.tx(async () => {
      const id = await insertUser(deps, input.username, input.displayName, input.password, 'party', input.partyId);
      await addRoles(deps, id, ['party']);
      await audit(deps, actor, 'user.create_party', 'user', id, { partyId: input.partyId });
      return id;
    });
}

/** Replaces a staff member's roles; never your own, and never removes the last active admin. */
export async function setRoles(deps: Deps, actor: Actor, userId: number, roles: StaffRole[]): Promise<void> {
  requirePerm(actor, 'users.manage');
  if (userId === actor.userId) throw new Forbidden('نقش خودتان را نمی‌توانید عوض کنید؛ از مدیر دیگری بخواهید.');
  const u = await deps.db.q.selectFrom('users').select('id').where('id', '=', userId).where('kind', '=', 'staff').executeTakeFirst();
  if (!u) throw new NotFound();
  const ok = await assignableRoles(deps);
  ensure(roles.length > 0 && roles.every((r) => ok.includes(r)), 'دست‌کم یک نقش درست انتخاب کنید.', 'roles');
  await deps.db.tx(async () => {
        await deps.db.q.deleteFrom('user_roles').where('user_id', '=', userId).execute();
        await addRoles(deps, userId, roles);
        if ((await activeAdmins(deps)) < 1) throw new DomainError('همیشه باید دست‌کم یک مدیر فعال بماند.', 'roles');
        await audit(deps, actor, 'user.roles', 'user', userId, { roles });
      });
}

async function activeAdmins(deps: Deps): Promise<number> {
  const { n } = await deps.db.q.selectFrom('users as u').innerJoin('user_roles as r', 'r.user_id', 'u.id')
    .select(sql<number>`COUNT(*)`.as('n')).where('u.active', '=', 1).where('r.role', '=', 'admin').executeTakeFirstOrThrow();
  return Number(n);
}

async function otherUser(deps: Deps, actor: Actor, userId: number, own: string): Promise<{ id: number; kind: string }> {
  requirePerm(actor, 'users.manage');
  if (userId === actor.userId) throw new Forbidden(own);
  const u = await deps.db.q.selectFrom('users').select(['id', 'kind']).where('id', '=', userId).executeTakeFirst();
  if (!u) throw new NotFound();
  return u;
}

/** Turns a person's account off (they are signed out everywhere at once) or on again; never your own, never the last active admin. */
export async function setUserActive(deps: Deps, actor: Actor, userId: number, active: boolean): Promise<void> {
  await otherUser(deps, actor, userId, 'حساب خودتان را نمی‌توانید خاموش کنید؛ از مدیر دیگری بخواهید.');
  await deps.db.tx(async () => {
    await deps.db.q.updateTable('users').set({ active: active ? 1 : 0, failed_count: 0, locked_until: null }).where('id', '=', userId).execute();
    if (!active) {
      await deps.db.q.deleteFrom('sessions').where('user_id', '=', userId).execute();
      if ((await activeAdmins(deps)) < 1) throw new DomainError('همیشه باید دست‌کم یک مدیر فعال بماند.', 'form');
    }
    await audit(deps, actor, active ? 'user.activate' : 'user.deactivate', 'user', userId);
  });
}

/** Gives someone a new password they will use from now on (they are signed out everywhere); never your own here. */
export async function setUserPassword(deps: Deps, actor: Actor, userId: number, password: string): Promise<void> {
  await otherUser(deps, actor, userId, 'رمز خودتان را از این‌جا نمی‌توانید عوض کنید.');
  ensure(password.length >= 10, 'رمز دست‌کم ۱۰ نویسه باشد.', 'password');
  await deps.db.tx(async () => {
    await deps.db.q.updateTable('users').set({ password_hash: hashPassword(password), failed_count: 0, locked_until: null }).where('id', '=', userId).execute();
    await deps.db.q.deleteFrom('sessions').where('user_id', '=', userId).execute();
    await audit(deps, actor, 'user.password', 'user', userId);
  });
}

/**
 * A signed-in person changes their own password (staff and party alike): the current one first (a wrong one counts toward the
 * same five-try lock as sign-in), the new one at least 10 characters and different; every other session of theirs ends.
 */
export async function changeOwnPassword(deps: Deps, actor: Actor, current: string, next: string, keepSessionRaw?: string): Promise<void> {
  ensure(next.length >= 10, 'رمز تازه دست‌کم ۱۰ نویسه باشد.', 'next');
  ensure(next !== current, 'رمز تازه با رمز فعلی یکی است.', 'next');
  const u = await deps.db.q.selectFrom('users').select(USER_COLUMNS).where('id', '=', actor.userId).where('active', '=', 1).executeTakeFirst() as UserRow | undefined;
  if (!u) throw new Unauthenticated();
  const now = deps.clock();
  if (u.locked_until && Date.parse(u.locked_until) > now.getTime()) throw new DomainError('چند تلاش ناموفق؛ چند دقیقه بعد دوباره امتحان کنید.', 'current');
  if (!verifyPassword(current, u.password_hash)) {
    const failed = u.failed_count + 1;
    const lock = failed >= LOCK_AFTER ? new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString() : null;
    await deps.db.q.updateTable('users').set({ failed_count: lock ? 0 : failed, locked_until: lock }).where('id', '=', u.id).execute();
    throw new DomainError('رمز فعلی درست نیست.', 'current');
  }
  await deps.db.tx(async () => {
    await deps.db.q.updateTable('users').set({ password_hash: hashPassword(next), failed_count: 0, locked_until: null }).where('id', '=', u.id).execute();
    let del = deps.db.q.deleteFrom('sessions').where('user_id', '=', u.id);
    if (keepSessionRaw) del = del.where('id_hash', '!=', sha256(keepSessionRaw));
    await del.execute();
    await audit(deps, actor, 'user.password.own', 'user', u.id);
  });
}

export interface LoginResult { token: string; csrf: string }

/** Checks a username and password and opens a session; the same generic error for every failure. */
export async function login(deps: Deps, username: string, password: string): Promise<LoginResult> {
  const generic = new DomainError('نام کاربری یا رمز درست نیست.', 'password');
  const u = await deps.db.q.selectFrom('users').select(USER_COLUMNS).where('username', '=', username.trim().toLowerCase()).executeTakeFirst() as UserRow | undefined;
  if (!u) {
    verifyPassword(password, DUMMY_HASH);
    throw generic;
  }
  const now = deps.clock();
  if (u.locked_until && Date.parse(u.locked_until) > now.getTime()) {
    verifyPassword(password, DUMMY_HASH);
    throw new DomainError('چند تلاش ناموفق؛ حساب چند دقیقه قفل است.', 'password');
  }
  if (!u.active || !verifyPassword(password, u.password_hash)) {
    if (u.active) {
      const failed = u.failed_count + 1;
      const lock = failed >= LOCK_AFTER ? new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString() : null;
      await deps.db.q.updateTable('users').set({ failed_count: lock ? 0 : failed, locked_until: lock }).where('id', '=', u.id).execute();
    }
    throw generic;
  }
  const raw = token();
  const csrf = token(18);
  await deps.db.tx(async () => {
        await deps.db.q.updateTable('users').set({ failed_count: 0, locked_until: null }).where('id', '=', u.id).execute();
        await deps.db.q.insertInto('sessions').values({
          id_hash: sha256(raw), user_id: u.id, csrf, created_at: now.toISOString(), last_seen_at: now.toISOString(),
          expires_at: new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString(),
        }).execute();
        await audit(deps, { userId: u.id, kind: u.kind, roles: [], partyId: u.party_id, name: u.display_name }, 'auth.login', 'user', u.id);
      });
  return { token: raw, csrf };
}

/** Resolves a session token to an Actor and its CSRF token; throws Unauthenticated when missing or expired. */
export async function actorFromSession(deps: Deps, raw: string | undefined): Promise<{ actor: Actor; csrf: string }> {
  if (!raw) throw new Unauthenticated();
  const s = await deps.db.q.selectFrom('sessions').select(['user_id', 'csrf', 'last_seen_at', 'expires_at']).where('id_hash', '=', sha256(raw)).executeTakeFirst();
  const now = deps.clock();
  if (!s || Date.parse(s.expires_at) < now.getTime()) throw new Unauthenticated();
  const u = await deps.db.q.selectFrom('users').select(USER_COLUMNS).where('id', '=', s.user_id).where('active', '=', 1).executeTakeFirst() as UserRow | undefined;
  if (!u) throw new Unauthenticated();
  if (now.getTime() - Date.parse(s.last_seen_at) > SEEN_WRITE_MS) {
    await deps.db.q.updateTable('sessions').set({ last_seen_at: now.toISOString() }).where('id_hash', '=', sha256(raw)).execute();
  }
  const keys = (await deps.db.q.selectFrom('user_roles').select('role').where('user_id', '=', u.id).execute()).map((r) => r.role as Role);
  if (u.kind !== 'staff') {
    const partyRoles = u.party_id ? (await deps.db.q.selectFrom('party_roles').select('role').where('party_id', '=', u.party_id).execute()).map((r) => r.role) : [];
    return { actor: { userId: u.id, kind: u.kind, roles: keys, partyId: u.party_id, name: u.display_name, partyRoles }, csrf: s.csrf };
  }
  const { permissions, roles, names } = await resolveRoles(deps, keys);
  return { actor: { userId: u.id, kind: u.kind, roles, partyId: u.party_id, name: u.display_name, permissions, roleNames: names, features: await enabledFeatures(deps) }, csrf: s.csrf };
}

/** Ends a session. */
export async function logout(deps: Deps, raw: string | undefined): Promise<void> {
  if (raw) await deps.db.q.deleteFrom('sessions').where('id_hash', '=', sha256(raw)).execute();
}

/** Lists staff and portal users (no hashes). */
export async function listUsers(deps: Deps, actor: Actor) {
  requirePerm(actor, 'users.manage');
  const users = await deps.db.q.selectFrom('users').select(['id', 'username', 'display_name', 'kind', 'party_id', 'active']).orderBy('id').execute();
  return (await mapAsync(users, async (u) => ({
    ...u, roles: (await deps.db.q.selectFrom('user_roles').select('role').where('user_id', '=', u.id).execute()).map((r) => r.role),
  })));
}
