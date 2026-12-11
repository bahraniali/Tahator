/**
 * Roles and what they may do (Settings → «نقش‌ها»): the ready roles with their default permissions, changes to them, and new roles
 * made by ticking permissions, optionally copied from a ready role whose board tasks and approvals they then take.
 *
 * Rules: the system manager role is locked (it can do everything); only users.manage changes roles; a permission must be a known one;
 * every change is audited and applies at the person's next request (permissions are resolved per request, never cached in the browser);
 * a new role in use cannot be switched off; four eyes stays (a person never approves their own work, whatever the role).
 * Never: lets a new role be based on the system manager; keeps a permission the server does not know.
 */
import { ALL_PERMISSIONS, audit, nowIso, requirePerm, ROLE_PERMISSIONS, SENSITIVE_PERMISSIONS, type Actor, type Deps, type Permission, type Role, type StaffRole } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { sql } from 'kysely';
import { STAFF_ROLE_LABEL } from '../../../../shared/glossary.ts';

export const READY_ROLES: StaffRole[] = ['admin', 'broker', 'intake', 'risk', 'appraiser', 'committee', 'commercial', 'legal', 'finance', 'inspector', 'viewer'];

interface RoleRow { key: string; name: string; base_role: string | null; permissions: string; builtin: number; active: number }

async function roleRows(deps: Deps): Promise<RoleRow[]> {
  return await deps.db.q.selectFrom('roles').select(['key', 'name', 'base_role', 'permissions', 'builtin', 'active']).execute();
}

const parse = (json: string): Permission[] => (JSON.parse(json) as string[]).filter((p): p is Permission => (ALL_PERMISSIONS as string[]).includes(p));

/** What a set of role keys may do, and the roles it acts as for tasks and approvals (its own plus the bases of new roles). */
export async function resolveRoles(deps: Deps, keys: Role[]): Promise<{ permissions: Permission[]; roles: Role[]; names: string[] }> {
  const rows = new Map((await roleRows(deps)).map((r) => [r.key, r]));
  const names = keys.map((k) => { const r = rows.get(k); return r && !r.builtin ? r.name : STAFF_ROLE_LABEL[k] ?? k; });
  if (keys.includes('admin')) return { permissions: [...ALL_PERMISSIONS], roles: keys, names };
  const perms = new Set<Permission>();
  const acting = new Set<Role>(keys);
  for (const k of keys) {
    if (k === 'party') continue;
    const row = rows.get(k);
    if (row) {
      if (!row.active) continue;
      for (const p of parse(row.permissions)) perms.add(p);
      if (row.base_role) acting.add(row.base_role as Role);
    } else if ((READY_ROLES as string[]).includes(k)) for (const p of ROLE_PERMISSIONS[k as StaffRole]) perms.add(p);
  }
  return { permissions: [...perms], roles: [...acting], names };
}

/** The role keys a staff member may be given: every ready role and every active new role. */
export async function assignableRoles(deps: Deps): Promise<string[]> {
  const custom = (await roleRows(deps)).filter((r) => !r.builtin && r.active).map((r) => r.key);
  return [...READY_ROLES, ...custom];
}

/** Settings → «نقش‌ها»: every role, what it may do, how many active people hold it; plus the portal and the permission list. */
export async function rolesOverview(deps: Deps, actor: Actor) {
  requirePerm(actor, 'users.manage');
  const counts = await deps.db.q.selectFrom('user_roles as r').innerJoin('users as u', 'u.id', 'r.user_id')
    .select(['r.role', sql<number>`COUNT(*)`.as('n')]).where('u.active', '=', 1).groupBy('r.role').execute();
  const count = (role: string) => Number(counts.find((c) => c.role === role)?.n ?? 0);
  const rows = await roleRows(deps);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const ready = READY_ROLES.map((role) => {
    const row = byKey.get(role);
    return { role, name: null as string | null, builtin: true, changed: !!row, baseRole: null as string | null, active: true, locked: role === 'admin', people: count(role),
      permissions: role === 'admin' ? [...ALL_PERMISSIONS] : row ? parse(row.permissions) : [...ROLE_PERMISSIONS[role]] };
  });
  const custom = rows.filter((r) => !r.builtin).sort((a, b) => a.key.localeCompare(b.key)).map((r) => ({
    role: r.key, name: r.name, builtin: false, changed: false, baseRole: r.base_role, active: !!r.active, locked: false, people: count(r.key), permissions: parse(r.permissions),
  }));
  return { roles: [...ready, ...custom], portal: { people: count('party') }, all: ALL_PERMISSIONS, sensitive: SENSITIVE_PERMISSIONS, defaults: ROLE_PERMISSIONS };
}

function cleanPerms(perms: string[]): Permission[] {
  const out = [...new Set(perms)];
  ensure(out.every((p) => (ALL_PERMISSIONS as string[]).includes(p)), 'یکی از دسترسی‌ها را نمی‌شناسیم.', 'permissions');
  ensure(out.length > 0, 'دست‌کم یک دسترسی را تیک بزنید.', 'permissions');
  return out as Permission[];
}

/** Makes a new role (no key) or changes the permissions (and, for a new role, the name) of an existing one. Returns its key. */
export async function saveRole(deps: Deps, actor: Actor, key: string | null, input: { name?: string; permissions: string[]; baseRole?: string | null }): Promise<string> {
  requirePerm(actor, 'users.manage');
  const perms = cleanPerms(input.permissions);
  return deps.db.tx(async () => {
    const rows = await roleRows(deps);
    if (key && (READY_ROLES as string[]).includes(key)) {
      ensure(key !== 'admin', 'نقش مدیر سامانه قفل است و همهٔ کارها را دارد.', 'form');
      const exists = rows.find((r) => r.key === key);
      if (exists) await deps.db.q.updateTable('roles').set({ permissions: JSON.stringify(perms), updated_by: actor.userId, updated_at: nowIso(deps) }).where('key', '=', key).execute();
      else await deps.db.q.insertInto('roles').values({ key, name: `ready:${key}`, permissions: JSON.stringify(perms), builtin: 1, updated_by: actor.userId, updated_at: nowIso(deps) }).execute();
      await audit(deps, actor, 'role.change', 'role', null, { role: key, permissions: perms });
      return key;
    }
    const name = (input.name ?? '').trim();
    ensure(name.length >= 2 && name.length <= 60, 'نام نقش را بنویسید (۲ تا ۶۰ حرف).', 'name');
    ensure(!rows.some((r) => r.name === name && r.key !== key), 'نقشی با این نام هست.', 'name');
    const base = input.baseRole || null;
    ensure(!base || ((READY_ROLES as string[]).includes(base) && base !== 'admin'), 'نقش پایه باید یکی از نقش‌های آماده (جز مدیر سامانه) باشد.', 'baseRole');
    if (key) {
      const row = rows.find((r) => r.key === key && !r.builtin);
      if (!row) throw new NotFound('نقش پیدا نشد.');
      await deps.db.q.updateTable('roles').set({ name, base_role: base, permissions: JSON.stringify(perms), updated_by: actor.userId, updated_at: nowIso(deps) }).where('key', '=', key).execute();
      await audit(deps, actor, 'role.change', 'role', null, { role: key, permissions: perms });
      return key;
    }
    const n = rows.filter((r) => !r.builtin).length + 1;
    let k = `r${n}`;
    for (let i = n; rows.some((r) => r.key === k); i += 1) k = `r${i + 1}`;
    await deps.db.q.insertInto('roles').values({ key: k, name, base_role: base, permissions: JSON.stringify(perms), builtin: 0, updated_by: actor.userId, updated_at: nowIso(deps) }).execute();
    await audit(deps, actor, 'role.create', 'role', null, { role: k, name, permissions: perms });
    return k;
  });
}

/** Puts a ready role back to its default permissions. */
export async function resetRole(deps: Deps, actor: Actor, key: string): Promise<void> {
  requirePerm(actor, 'users.manage');
  ensure((READY_ROLES as string[]).includes(key), 'فقط نقش‌های آماده پیش‌فرض دارند.', 'form');
  await deps.db.q.deleteFrom('roles').where('key', '=', key).where('builtin', '=', 1).execute();
  await audit(deps, actor, 'role.reset', 'role', null, { role: key });
}

/** Switches a new role off (only when nobody holds it) or back on. */
export async function setRoleActive(deps: Deps, actor: Actor, key: string, active: boolean): Promise<void> {
  requirePerm(actor, 'users.manage');
  await deps.db.tx(async () => {
    const row = await deps.db.q.selectFrom('roles').select(['key', 'builtin']).where('key', '=', key).executeTakeFirst();
    if (!row || row.builtin) throw new NotFound('نقش پیدا نشد.');
    if (!active) {
      const held = await deps.db.q.selectFrom('user_roles').select('user_id').where('role', '=', key).executeTakeFirst();
      ensure(!held, 'این نقش را کسی دارد؛ اول آن را از کاربرانش بردارید.', 'form');
    }
    await deps.db.q.updateTable('roles').set({ active: active ? 1 : 0, updated_by: actor.userId, updated_at: nowIso(deps) }).where('key', '=', key).execute();
    await audit(deps, actor, active ? 'role.on' : 'role.off', 'role', null, { role: key });
  });
}
