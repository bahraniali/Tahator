/**
 * Phase 5: the party portal sees only the party's own records (404 for anything else), sends evidence and requests,
 * shows the signed contract, and exports all of the party's data.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { cast, toExecution } from './scenario.ts';
import { portalCase, portalExport, portalHome } from '../src/domain/portal/portal.ts';
import { createRequest, listRequests } from '../src/domain/requests/requests.ts';
import { submitEvidence } from '../src/domain/execution/obligations.ts';
import { agreementDetail } from '../src/domain/work/agreements.ts';

test('portal: own cases only, signed contract visible, to-do list, evidence and requests from the phone, full export', async () => {
  const c = await cast();
  const { caseId } = await toExecution(c);
  const supplierUser = await c.w.portal(c.supplier);
  const builderUser = await c.w.portal(c.builder);
  const other = await c.w.party(['builder'], 'سازنده دیگر');
  const otherUser = await c.w.portal(other);

  const home = await portalHome(c.w.deps, supplierUser);
  assert.equal(home.cases.length, 1);
  assert.equal(home.cases[0]!.stageName, 'اجرا و تحویل');
  assert.ok(home.todo.some((t) => t.title.includes('موتورخانه')));
  assert.equal(home.shares.length, 1);
  assert.equal(home.score?.tier, 'A');

  const view = await portalCase(c.w.deps, supplierUser, caseId);
  assert.equal(view.contract?.status, 'signed');
  assert.match(view.contract!.body, /موتورخانه/);
  assert.ok(view.legs.length >= 3);
  assert.equal(JSON.stringify(view).includes('national'), false);

  assert.equal((await caught(async () => await portalCase(c.w.deps, otherUser, caseId)))?.name, 'NotFound');
  assert.equal((await caught(async () => await agreementDetail(c.w.deps, otherUser, caseId)))?.name, 'NotFound');
  assert.equal((await portalHome(c.w.deps, otherUser)).cases.length, 0);
  assert.equal((await caught(async () => await portalHome(c.w.deps, c.broker)))?.name, 'Forbidden');

  const goods = view.obligations.find((o) => o.kind === 'deliver_goods')!;
  await submitEvidence(c.w.deps, supplierUser, goods.id, { clientKey: crypto.randomUUID(), note: 'بارنامه شماره ۴۴۱' });
  assert.equal((await portalCase(c.w.deps, builderUser, caseId)).obligations.find((o) => o.id === goods.id)!.state, 'submitted');

  const reqId = await createRequest(c.w.deps, builderUser, { direction: 'need', category: 'آسانسور', title: 'دو آسانسور ۸ نفره', partyId: other });
  const req = (await listRequests(c.w.deps, c.broker)).find((r) => (r as { id: number }).id === reqId) as { partyId: number; source: string };
  assert.equal(req.partyId, c.builder, 'a party files only for itself, whatever it sends');
  assert.equal(req.source, 'portal');

  const dump = JSON.stringify(await portalExport(c.w.deps, supplierUser));
  assert.ok(dump.includes('تأسیسات پارس'));
  assert.ok(!dump.includes('سازنده دیگر'));
});
