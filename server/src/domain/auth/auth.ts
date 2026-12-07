/**
 * Sign-in, sessions, users and roles.
 *
 * Rules: sign-in never reveals whether a username exists (same work and same answer); five failures lock the account for 15 minutes;
 * session tokens are stored only as hashes; there is always at least one active admin; nobody changes their own roles.
 * Never: stores or logs a password or a raw session token.
 */
import type { Actor, Deps, Role, StaffRole } from '../context.ts';
import { audit, nowIso, requirePerm } from '../context.ts';
import { DUMMY_HASH, hashPassword, sha256, token, verifyPassword } from '../../lib/crypto.ts';
import { DomainError, ensure, Forbidden, NotFound, Unauthenticated } from '../../lib/errors.ts';

const SESSION_DAYS = 14;
const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;
const SEEN_WRITE_MS = 5 * 60_000;

export const STAFF_ROLES: StaffRole[] = ['admin', 'broker', 'risk', 'appraiser', 'committee', 'legal', 'finance', 'inspector'];

interface UserRow { id: number; org_id: number; username: string; display_name: string; password_hash: string; kind: 'staff' | 'party'; party_id: number | null; active: number; failed_count: number; locked_until: string | null }

/** Creates an organisation and its first admin; used once at install by the CLI. */
export function bootstrapOrg(deps: Deps, orgName: string, admin: { username: string; displayName: string; password: string }): { orgId: number; userId: number } {
  return deps.db.tx(() => {
    const org = deps.db.run('INSERT INTO orgs (name, created_at) VALUES (?, ?)', orgName, nowIso(deps));
    deps.db.run(
      'INSERT INTO parties (org_id, kind, name, is_platform, created_at) VALUES (?, ?, ?, 1, ?)',
      org.id, 'company', orgName, nowIso(deps),
    );
    const u = insertUser(deps, org.id, admin.username, admin.displayName, admin.password, 'staff', null);
    deps.db.run('INSERT INTO user_roles (user_id, role) VALUES (?, ?)', u, 'admin');
    audit(deps, null, 'org.bootstrap', 'org', org.id);
    return { orgId: org.id, userId: u };
  });
}

function insertUser(deps: Deps, orgId: number, username: string, displayName: string, password: string, kind: 'staff' | 'party', partyId: number | null): number {
  ensure(/^[a-z0-9._-]{3,40}$/.test(username), 'نام کاربری فقط حروف کوچک انگلیسی، عدد و نقطه باشد (۳ تا ۴۰ نویسه).', 'username');
  ensure(password.length >= 10, 'رمز دست‌کم ۱۰ نویسه باشد.', 'password');
  ensure(!deps.db.get('SELECT 1 FROM users WHERE username = ?', username), 'این نام کاربری گرفته شده است.', 'username');
  return deps.db.run(
    'INSERT INTO users (org_id, username, display_name, password_hash, kind, party_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    orgId, username, displayName, hashPassword(password), kind, partyId, nowIso(deps),
  ).id;
}

/** Adds a staff member with roles. */
export function createStaffUser(deps: Deps, actor: Actor, input: { username: string; displayName: string; password: string; roles: StaffRole[] }): number {
  requirePerm(actor, 'users.manage');
  ensure(input.roles.length > 0 && input.roles.every((r) => STAFF_ROLES.includes(r)), 'دست‌کم یک نقش درست انتخاب کنید.', 'roles');
  return deps.db.tx(() => {
    const id = insertUser(deps, actor.orgId, input.username, input.displayName, input.password, 'staff', null);
    for (const r of input.roles) deps.db.run('INSERT INTO user_roles (user_id, role) VALUES (?, ?)', id, r);
    audit(deps, actor, 'user.create', 'user', id, { roles: input.roles });
    return id;
  });
}

/** Gives a builder or supplier a portal account bound to their party. */
export function createPartyUser(deps: Deps, actor: Actor, input: { partyId: number; username: string; displayName: string; password: string }): number {
  requirePerm(actor, 'parties.write');
  ensure(deps.db.get('SELECT 1 FROM parties WHERE id = ? AND org_id = ? AND is_platform = 0', input.partyId, actor.orgId), 'طرف پیدا نشد.', 'partyId');
  return deps.db.tx(() => {
    const id = insertUser(deps, actor.orgId, input.username, input.displayName, input.password, 'party', input.partyId);
    deps.db.run('INSERT INTO user_roles (user_id, role) VALUES (?, ?)', id, 'party');
    audit(deps, actor, 'user.create_party', 'user', id, { partyId: input.partyId });
    return id;
  });
}

/** Replaces a staff member's roles; never your own, and never removes the last active admin. */
export function setRoles(deps: Deps, actor: Actor, userId: number, roles: StaffRole[]): void {
  requirePerm(actor, 'users.manage');
  if (userId === actor.userId) throw new Forbidden('نقش خودتان را نمی‌توانید عوض کنید؛ از مدیر دیگری بخواهید.');
  const u = deps.db.get<UserRow>('SELECT * FROM users WHERE id = ? AND org_id = ? AND kind = ?', userId, actor.orgId, 'staff');
  if (!u) throw new NotFound();
  ensure(roles.length > 0 && roles.every((r) => STAFF_ROLES.includes(r)), 'دست‌کم یک نقش درست انتخاب کنید.', 'roles');
  deps.db.tx(() => {
    deps.db.run('DELETE FROM user_roles WHERE user_id = ?', userId);
    for (const r of roles) deps.db.run('INSERT INTO user_roles (user_id, role) VALUES (?, ?)', userId, r);
    const admins = deps.db.get<{ n: number }>(
      "SELECT COUNT(*) n FROM users u JOIN user_roles r ON r.user_id = u.id WHERE u.org_id = ? AND u.active = 1 AND r.role = 'admin'", actor.orgId,
    )!.n;
    if (admins < 1) throw new DomainError('همیشه باید دست‌کم یک مدیر فعال بماند.', 'roles');
    audit(deps, actor, 'user.roles', 'user', userId, { roles });
  });
}

export interface LoginResult { token: string; csrf: string }

/** Checks a username and password and opens a session; the same generic error for every failure. */
export function login(deps: Deps, username: string, password: string): LoginResult {
  const generic = new DomainError('نام کاربری یا رمز درست نیست.', 'password');
  const u = deps.db.get<UserRow>('SELECT * FROM users WHERE username = ?', username.trim().toLowerCase());
  if (!u) {
    verifyPassword(password, DUMMY_HASH);
    throw generic;
  }
  const now = deps.clock();
  if (u.locked_until && Date.parse(u.locked_until) > now.getTime()) {
    verifyPassword(password, DUMMY_HASH);
    throw new DomainError('به‌خاطر چند تلاش ناموفق، این حساب چند دقیقه قفل است. کمی بعد دوباره امتحان کنید.', 'password');
  }
  if (!u.active || !verifyPassword(password, u.password_hash)) {
    if (u.active) {
      const failed = u.failed_count + 1;
      const lock = failed >= LOCK_AFTER ? new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString() : null;
      deps.db.run('UPDATE users SET failed_count = ?, locked_until = ? WHERE id = ?', lock ? 0 : failed, lock, u.id);
    }
    throw generic;
  }
  const raw = token();
  const csrf = token(18);
  deps.db.tx(() => {
    deps.db.run('UPDATE users SET failed_count = 0, locked_until = NULL WHERE id = ?', u.id);
    deps.db.run(
      'INSERT INTO sessions (id_hash, user_id, org_id, csrf, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      sha256(raw), u.id, u.org_id, csrf, now.toISOString(), now.toISOString(), new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString(),
    );
    audit(deps, { orgId: u.org_id, userId: u.id, kind: u.kind, roles: [], partyId: u.party_id, name: u.display_name }, 'auth.login', 'user', u.id);
  });
  return { token: raw, csrf };
}

/** Resolves a session token to an Actor and its CSRF token; throws Unauthenticated when missing or expired. */
export function actorFromSession(deps: Deps, raw: string | undefined): { actor: Actor; csrf: string } {
  if (!raw) throw new Unauthenticated();
  const s = deps.db.get<{ user_id: number; csrf: string; last_seen_at: string; expires_at: string }>(
    'SELECT user_id, csrf, last_seen_at, expires_at FROM sessions WHERE id_hash = ?', sha256(raw),
  );
  const now = deps.clock();
  if (!s || Date.parse(s.expires_at) < now.getTime()) throw new Unauthenticated();
  const u = deps.db.get<UserRow>('SELECT * FROM users WHERE id = ? AND active = 1', s.user_id);
  if (!u) throw new Unauthenticated();
  if (now.getTime() - Date.parse(s.last_seen_at) > SEEN_WRITE_MS) {
    deps.db.run('UPDATE sessions SET last_seen_at = ? WHERE id_hash = ?', now.toISOString(), sha256(raw));
  }
  const roles = deps.db.all<{ role: Role }>('SELECT role FROM user_roles WHERE user_id = ?', u.id).map((r) => r.role);
  return { actor: { orgId: u.org_id, userId: u.id, kind: u.kind, roles, partyId: u.party_id, name: u.display_name }, csrf: s.csrf };
}

/** Ends a session. */
export function logout(deps: Deps, raw: string | undefined): void {
  if (raw) deps.db.run('DELETE FROM sessions WHERE id_hash = ?', sha256(raw));
}

/** Lists staff and portal users of the organisation (no hashes). */
export function listUsers(deps: Deps, actor: Actor) {
  requirePerm(actor, 'users.manage');
  const users = deps.db.all<{ id: number; username: string; display_name: string; kind: string; party_id: number | null; active: number }>(
    'SELECT id, username, display_name, kind, party_id, active FROM users WHERE org_id = ? ORDER BY id', actor.orgId,
  );
  return users.map((u) => ({ ...u, roles: deps.db.all<{ role: string }>('SELECT role FROM user_roles WHERE user_id = ?', u.id).map((r) => r.role) }));
}
