/**
 * The party dashboard meeting (decision 0048): everyone changes their own password with the current one, a party has no settings
 * pages, and the rest of the owner's list for parties.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught, world } from './helpers.ts';
import { changeOwnPassword, login } from '../src/domain/auth/auth.ts';

async function usernameOf(w: Awaited<ReturnType<typeof world>>, userId: number) {
  return (await w.deps.db.q.selectFrom('users').select('username').where('id', '=', userId).executeTakeFirstOrThrow()).username;
}

test('a party changes its own password only with the current one; other sessions end, the current one stays', async () => {
  const w = await world();
  const p = await w.party(['builder']);
  const me = await w.portal(p);
  const name = await usernameOf(w, me.userId);
  const here = await login(w.deps, name, 'password-12345');
  await login(w.deps, name, 'password-12345');
  assert.match((await caught(() => changeOwnPassword(w.deps, me, 'wrong-password', 'new-password-123')))!.message, /رمز فعلی درست نیست/);
  assert.match((await caught(() => changeOwnPassword(w.deps, me, 'password-12345', 'short')))!.message, /۱۰ نویسه/);
  assert.match((await caught(() => changeOwnPassword(w.deps, me, 'password-12345', 'password-12345')))!.message, /یکی است/);
  await changeOwnPassword(w.deps, me, 'password-12345', 'new-password-123', here.token);
  const sessions = await w.deps.db.q.selectFrom('sessions').select('id_hash').where('user_id', '=', me.userId).execute();
  assert.equal(sessions.length, 1, 'only the session that made the change is left');
  assert.ok(await login(w.deps, name, 'new-password-123'));
  assert.match((await caught(() => login(w.deps, name, 'password-12345')))!.message, /درست نیست/);
  const a = await w.deps.db.q.selectFrom('audit_log').select('action').where('action', '=', 'user.password.own').execute();
  assert.equal(a.length, 1);
});

test('five wrong current passwords lock the account like sign-in does', async () => {
  const w = await world();
  const staff = await w.staff(['broker']);
  for (let i = 0; i < 5; i++) await caught(() => changeOwnPassword(w.deps, staff, 'nope-nope-nope', 'new-password-123'));
  assert.match((await caught(() => changeOwnPassword(w.deps, staff, 'password-12345', 'new-password-123')))!.message, /چند تلاش ناموفق/);
});
