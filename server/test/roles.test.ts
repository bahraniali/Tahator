/**
 * Roles and accounts: the read-only «مدیرعامل» role sees but changes nothing; the roles page comes from the same permission table
 * that guards routes; turning an account off or giving a new password signs the person out at once; nobody does it to themselves;
 * there is always one active system manager.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught, world } from './helpers.ts';
import { actorFromSession, login, rolesOverview, setUserActive, setUserPassword } from '../src/domain/auth/auth.ts';
import { ALL_PERMISSIONS, can, ROLE_PERMISSIONS } from '../src/domain/context.ts';
import { PERMISSION_GROUPS, PERMISSION_LABEL, STAFF_ROLE_LABEL } from '../../shared/glossary.ts';

test('every permission has a label and exactly one group; every role has a label', () => {
  for (const p of ALL_PERMISSIONS) {
    assert.ok(PERMISSION_LABEL[p], p);
    assert.equal(PERMISSION_GROUPS.filter((g) => g.perms.includes(p)).length, 1, p);
  }
  for (const r of Object.keys(ROLE_PERMISSIONS)) assert.ok(STAFF_ROLE_LABEL[r], r);
});

test('the viewer reads cases, money and reports but writes nothing', async () => {
  const w = await world();
  const viewer = await w.staff(['viewer']);
  for (const p of ['cases.read', 'ledger.read', 'reports.read', 'parties.read', 'documents.read'] as const) assert.ok(can(viewer, p), p);
  for (const p of ALL_PERMISSIONS.filter((x) => !x.endsWith('.read'))) assert.ok(!can(viewer, p), p);
  assert.ok(!can(viewer, 'sealed.read'));
});

test('the roles page lists each role with its people and its permissions; only the system manager sees it', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  await w.staff(['broker', 'finance']);
  const r = await rolesOverview(w.deps, w.admin);
  assert.equal(r.roles.find((x) => x.role === 'broker')!.people, 2);
  assert.equal(r.roles.find((x) => x.role === 'admin')!.people, 1);
  assert.deepEqual(r.roles.find((x) => x.role === 'inspector')!.permissions, ROLE_PERMISSIONS.inspector);
  assert.deepEqual(r.roles.find((x) => x.role === 'admin')!.permissions, ALL_PERMISSIONS);
  assert.equal((await caught(() => rolesOverview(w.deps, broker)))?.name, 'Forbidden');
});

test('turning an account off signs the person out at once and can be undone; never yourself, never the last manager', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  const { username } = await w.deps.db.q.selectFrom('users').select('username').where('id', '=', broker.userId).executeTakeFirstOrThrow();
  const s = await login(w.deps, username, 'password-12345');
  await setUserActive(w.deps, w.admin, broker.userId, false);
  assert.equal((await caught(() => actorFromSession(w.deps, s.token)))?.name, 'Unauthenticated');
  assert.match((await caught(() => login(w.deps, username, 'password-12345')))!.message, /درست نیست/);
  await setUserActive(w.deps, w.admin, broker.userId, true);
  await login(w.deps, username, 'password-12345');

  assert.match((await caught(() => setUserActive(w.deps, w.admin, w.admin.userId, false)))!.message, /خودتان/);
  assert.equal((await caught(() => setUserActive(w.deps, broker, w.admin.userId, false)))?.name, 'Forbidden');
  const audit = await w.deps.db.q.selectFrom('audit_log').select('action').where('entity_id', '=', broker.userId).where('action', 'like', 'user.%activate').execute();
  assert.deepEqual(audit.map((a) => a.action), ['user.deactivate', 'user.activate']);
});

test('the last active manager cannot be turned off', async () => {
  const w = await world();
  const admin2 = await w.staff(['admin']);
  await setUserActive(w.deps, admin2, w.admin.userId, false);
  const admin3 = await w.staff(['admin']);
  await setUserActive(w.deps, admin3, admin2.userId, false);
  assert.match((await caught(() => setUserActive(w.deps, w.admin, admin3.userId, false)))?.message ?? '', /دست‌کم یک مدیر فعال/);
  const left = await w.deps.db.q.selectFrom('users').select('id').where('id', '=', admin3.userId).where('active', '=', 1).executeTakeFirst();
  assert.ok(left, 'admin3 still active');
});

test('a new password works at once and signs the person out everywhere; not your own', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  const { username } = await w.deps.db.q.selectFrom('users').select('username').where('id', '=', broker.userId).executeTakeFirstOrThrow();
  const s = await login(w.deps, username, 'password-12345');
  assert.match((await caught(() => setUserPassword(w.deps, w.admin, broker.userId, 'short')))!.message, /۱۰/);
  await setUserPassword(w.deps, w.admin, broker.userId, 'new-password-77');
  assert.equal((await caught(() => actorFromSession(w.deps, s.token)))?.name, 'Unauthenticated');
  await login(w.deps, username, 'new-password-77');
  assert.match((await caught(() => setUserPassword(w.deps, w.admin, w.admin.userId, 'whatever-12345')))!.message, /خودتان/);
});
