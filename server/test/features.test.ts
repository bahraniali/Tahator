/**
 * Switchable parts (decision 0037): liquidity, investors and the dispute ladder are off by default and answer «not found»;
 * only settings.write turns them on; the session carries what is on, for the menu.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught, world } from './helpers.ts';
import { enabledFeatures, setFeatures } from '../src/domain/system/features.ts';
import { listLiquidity } from '../src/domain/liquidity/liquidity.ts';
import { investorsOverview } from '../src/domain/liquidity/capital.ts';
import { actorFromSession, createStaffUser, login } from '../src/domain/auth/auth.ts';

test('switched-off parts answer not found until the system manager turns them on', async () => {
  const w = await world();
  assert.deepEqual(await enabledFeatures(w.deps), []);
  assert.equal((await caught(() => listLiquidity(w.deps, w.admin)))?.name, 'NotFound');
  assert.equal((await caught(() => investorsOverview(w.deps, w.admin)))?.name, 'NotFound');

  const broker = await w.staff(['broker']);
  assert.equal((await caught(() => setFeatures(w.deps, broker, ['liquidity'])))?.name, 'Forbidden');
  assert.match((await caught(() => setFeatures(w.deps, w.admin, ['nope'])))!.message, /وجود ندارد/);

  assert.deepEqual(await setFeatures(w.deps, w.admin, ['liquidity']), ['liquidity']);
  assert.equal(await caught(() => listLiquidity(w.deps, w.admin)), null);
  assert.equal((await caught(() => investorsOverview(w.deps, w.admin)))?.name, 'NotFound');
});

test('the session carries the parts that are on, for the menu', async () => {
  const w = await world();
  await createStaffUser(w.deps, w.admin, { username: 'feat-user', displayName: 'کارشناس', password: 'password-12345', roles: ['broker'] });
  await setFeatures(w.deps, w.admin, ['investors']);
  const { token } = await login(w.deps, 'feat-user', 'password-12345');
  const { actor } = await actorFromSession(w.deps, token);
  assert.deepEqual(actor.features, ['investors']);
});
