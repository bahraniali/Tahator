/**
 * 0.4 phase 4 (decision 0033): the builder's brokerage contract (four eyes, gates the deal, reveals the suppliers' names on the portal),
 * a property valuation that expires and gates an asset share, and the referrer's commission posted when the first contract is signed.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { B, cast, next, qualify, requestOf, signedScan, toExecution } from './scenario.ts';
import { openCase, getCase } from '../src/domain/board/cases.ts';
import { draftMandate, mandateOf, signMandate, validPropertyValuation, valueProperty } from '../src/domain/deals/mandates.ts';
import { addLeg, createDeal } from '../src/domain/deals/deals.ts';
import { createRfq, submitQuote } from '../src/domain/procurement/procurement.ts';
import { portalHome } from '../src/domain/portal/portal.ts';
import { createParty, updatePartyProfile } from '../src/domain/parties/parties.ts';
import { balance } from '../src/domain/ledger/ledger.ts';
import { createAsset } from '../src/domain/projects/projects.ts';

test('the brokerage contract: drafted by one, signed by another; no deal before it; then the builder sees who quoted', async () => {
  const c = await cast();
  const id = await openCase(c.w.deps, c.broker, { kind: 'barter', parties: [{ partyId: c.builder, side: 'builder' }], ...requestOf(c, 'آسانسور') });
  assert.match((await caught(() => draftMandate(c.w.deps, c.broker, id, { feeBp: 5000 })))!.message, /۲۰ درصد/);
  assert.equal((await caught(() => draftMandate(c.w.deps, c.inspector1, id, { feeBp: 300 })))?.name, 'Forbidden');
  await draftMandate(c.w.deps, c.broker, id, { feeBp: 300, scope: 'تأمین آسانسور' });
  await draftMandate(c.w.deps, c.broker, id, { feeBp: 250, scope: 'تأمین آسانسور' });
  assert.equal((await mandateOf(c.w.deps, id))!.feeBp, 250, 'a draft can change');

  await next(c, id);
  const needId = (await getCase(c.w.deps, c.w.admin, id)).needs[0]!.id;
  const rfq = await createRfq(c.w.deps, c.broker, id, { title: 'آسانسور', needId, items: [{ title: 'آسانسور', lineKind: 'goods', quantity: 1 }], supplierPartyIds: [c.supplier] });
  await submitQuote(c.w.deps, c.broker, rfq, { supplierPartyId: c.supplier, goodsRials: 40 * B, servicesRials: 0, deliveryDays: 30 });
  const builderPortal = await c.w.portal(c.builder);
  assert.equal((await portalHome(c.w.deps, builderPortal)).comparisons[0]!.quotes[0]!.label, 'پیشنهاد ۱');

  await qualify(c, c.builder);
  await next(c, id);
  assert.match((await caught(() => createDeal(c.w.deps, c.broker, id)))!.message, /قرارداد کارگزاری/);
  const drafter = (await mandateOf(c.w.deps, id))!.createdBy;
  assert.equal(drafter, c.broker.userId);
  const legalWhoDrafted = c.legal1;
  await draftMandate(c.w.deps, c.w.admin, id, { feeBp: 250 });
  const scan = await signedScan(c, id);
  assert.match((await caught(() => signMandate(c.w.deps, c.w.admin, id, scan)))!.message, /نفر دوم/);
  assert.match((await caught(() => signMandate(c.w.deps, legalWhoDrafted, id, { ...scan, documentId: 0 })))!.message, /فایل قرارداد/, 'no file, no signature');
  assert.match((await caught(() => signMandate(c.w.deps, legalWhoDrafted, id, { ...scan, signedOn: '2099-01-01' })))!.message, /بعد از امروز/);
  const elsewhere = await openCase(c.w.deps, c.broker, { kind: 'barter', parties: [{ partyId: c.builder, side: 'builder' }], ...requestOf(c) });
  const otherScan = await signedScan(c, elsewhere);
  assert.match((await caught(() => signMandate(c.w.deps, legalWhoDrafted, id, otherScan)))!.message, /فایل قرارداد/, 'a file of another case');
  await signMandate(c.w.deps, legalWhoDrafted, id, scan);
  const signed = (await mandateOf(c.w.deps, id))!;
  assert.equal(signed.signedDocumentId, scan.documentId);
  assert.equal(signed.signedOn, scan.signedOn);
  assert.match((await caught(() => draftMandate(c.w.deps, c.broker, id, { feeBp: 100 })))!.message, /امضا شده/);
  assert.equal((await portalHome(c.w.deps, builderPortal)).comparisons[0]!.quotes[0]!.label, 'تأسیسات پارس', 'names after the signature');
  assert.ok(await createDeal(c.w.deps, c.broker, id));
});

test('an asset share needs a valuation still valid today: its own or its project\'s', async () => {
  const c = await cast();
  const flat = await createAsset(c.w.deps, c.w.admin, { projectId: c.project, ownerPartyId: c.builder, kind: 'unit_under_construction', title: 'واحد ۹', floor: 4, baseValueRials: 90 * B });
  assert.equal(await validPropertyValuation(c.w.deps, flat), null);
  assert.match((await caught(() => valueProperty(c.w.deps, c.appraiser, { subjectType: 'project', subjectId: c.project, valueRials: 900 * B, validUntil: '2020-01-01' })))!.message, /بعد از امروز/);
  assert.equal((await caught(() => valueProperty(c.w.deps, c.broker, { subjectType: 'project', subjectId: c.project, valueRials: 900 * B, validUntil: '2099-01-01' })))?.name, 'Forbidden');
  const soon = new Date(c.w.clock.now.getTime() + 10 * 86_400_000).toISOString().slice(0, 10);
  await valueProperty(c.w.deps, c.appraiser, { subjectType: 'project', subjectId: c.project, valueRials: 900 * B, validUntil: soon });
  assert.equal((await validPropertyValuation(c.w.deps, flat))!.subjectType, 'project', 'the project\'s valuation covers its units');
  c.w.clock.advanceDays(11);
  assert.equal(await validPropertyValuation(c.w.deps, flat), null, 'expired');
  const { dealId } = await (async () => {
    const id = await openCase(c.w.deps, c.broker, { kind: 'barter', parties: [{ partyId: c.builder, side: 'builder' }, { partyId: c.supplier, side: 'supplier' }], ...requestOf(c) });
    await draftMandate(c.w.deps, c.broker, id, { feeBp: 300 }); await signMandate(c.w.deps, c.legal1, id, await signedScan(c, id));
    await next(c, id); await qualify(c, c.builder); await qualify(c, c.supplier); await next(c, id);
    return { dealId: await createDeal(c.w.deps, c.broker, id) };
  })();
  assert.match((await caught(() => addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: flat, valueRials: 90 * B })))!.message, /کارشناسی معتبر/);
});

test('the referrer is owed its commission on what the builder gives, once, when the first contract is signed', async () => {
  const c = await cast();
  const agent = await createParty(c.w.deps, c.w.admin, { kind: 'person', name: 'مشاور املاک کاج', roles: ['referrer'], commissionBp: 150 });
  await updatePartyProfile(c.w.deps, c.w.admin, c.builder, { referrerPartyId: agent });
  const { dealId } = await toExecution(c);
  assert.equal(await balance(c.w.deps, `party:${agent}`), BigInt(1.5 * B), '1.5 % of the unit (100) the builder gives');
  assert.equal(await balance(c.w.deps, 'platform:fees'), BigInt(-1.5 * B));
  const j = await c.w.deps.db.q.selectFrom('journals').select(['kind', 'ref']).where('deal_id', '=', dealId).where('kind', '=', 'referrer_commission').execute();
  assert.deepEqual(j, [{ kind: 'referrer_commission', ref: `referrer:${dealId}` }]);
});
