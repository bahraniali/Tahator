/**
 * One company, many parties: each party sees and touches only its own rows.
 * These tests replace the old «other organisation» tests (decision 0013): the boundary that matters now is between parties.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { cast, toExecution } from './scenario.ts';
import { portalCase, portalExport, portalHome } from '../src/domain/portal/portal.ts';
import { submitEvidence } from '../src/domain/execution/obligations.ts';
import { requestLiquidity } from '../src/domain/liquidity/liquidity.ts';
import { getParty } from '../src/domain/parties/parties.ts';
import { notify } from '../src/domain/context.ts';

test('a party outside a case gets 404 for its case, obligations, shares and parties, and its home and export stay empty', async () => {
  const c = await cast();
  const { caseId } = await toExecution(c);
  const supplierUser = await c.w.portal(c.supplier);
  const other = await c.w.party(['supplier'], 'تأمین‌کننده بیرونی');
  const outsider = await c.w.portal(other);

  const home = await portalHome(c.w.deps, supplierUser);
  const shareId = (home.shares[0] as { id: number }).id;
  const goods = (await portalCase(c.w.deps, supplierUser, caseId)).obligations.find((o) => o.kind === 'deliver_goods')!;

  assert.equal((await caught(async () => await portalCase(c.w.deps, outsider, caseId)))?.name, 'NotFound');
  assert.equal((await caught(async () => await submitEvidence(c.w.deps, outsider, goods.id, { clientKey: crypto.randomUUID(), note: 'x' })))?.name, 'NotFound');
  assert.equal((await caught(async () => await requestLiquidity(c.w.deps, outsider, { shareId })))?.name, 'NotFound');
  assert.equal((await caught(async () => await getParty(c.w.deps, outsider, c.supplier)))?.name, 'NotFound');

  await notify(c.w.deps, { partyId: c.supplier }, 'فقط برای تأمین‌کننده', 'متن');
  const mine = await portalHome(c.w.deps, outsider);
  assert.deepEqual([mine.cases.length, mine.todo.length, mine.shares.length, mine.liquidity.length, mine.notifications.length], [0, 0, 0, 0, 0]);
  const dump = JSON.stringify(await portalExport(c.w.deps, outsider));
  assert.ok(!dump.includes('فقط برای تأمین‌کننده'));
  assert.ok(!dump.includes(String(c.supplier) + ','), 'no row of the supplier leaks into the outsider export');
});
