/**
 * The simple path from price to contract (decision 0041): the builder pays with part of a property by area and price per metre, the
 * difference is covered in one tap, the pricing expert approves, and the case expert can do every later step alone.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { B, cast, likedOffer, mandates } from './scenario.ts';
import { createAgreement } from '../src/domain/work/agreements.ts';
import { balanceDeal, dealBalance, dealOfCase, getDealForCase, addGuarantee } from '../src/domain/deals/deals.ts';
import { addPropertyPayment } from '../src/domain/deals/payments.ts';
import { approveTerms } from '../src/domain/deals/approval.ts';
import { getCaseRow } from '../src/domain/board/cases.ts';
import { draftContract, signContract } from '../src/domain/contracts/contracts.ts';
import { obligationsForCase, reviewObligation, submitEvidence } from '../src/domain/execution/obligations.ts';
import { confirmReceipt } from '../src/domain/execution/monitoring.ts';
import { createAsset } from '../src/domain/projects/projects.ts';

test('the builder pays with 60 metres of a 120-metre unit at a price per metre; the share and the appraisal follow', async () => {
  const c = await cast();
  const d = c.w.deps;
  const { offerId } = await likedOffer(c); // goods 60 + services 20
  const id = await createAgreement(d, c.broker, { offerIds: [offerId] });
  const dealId = (await dealOfCase(d, id))!.id;
  const other = await createAsset(d, c.w.admin, { ownerPartyId: c.supplier, kind: 'ready_property', title: 'مغازهٔ تأمین‌کننده', areaM2: 30, baseValueRials: 10 * B });
  assert.match((await caught(() => addPropertyPayment(d, c.broker, dealId, { assetId: other, areaM2: 10, pricePerM2Rials: B })))!.message, /مال سازندهٔ این توافق نیست/);
  assert.match((await caught(() => addPropertyPayment(d, c.broker, dealId, { assetId: c.unit, areaM2: 0, pricePerM2Rials: B })))!.message, /متراژ/);
  assert.match((await caught(() => addPropertyPayment(d, c.broker, dealId, { assetId: c.unit, areaM2: 200, pricePerM2Rials: B })))!.message, /۱۲۰ متر/);
  const legId = await addPropertyPayment(d, c.broker, dealId, { assetId: c.unit, areaM2: 60, pricePerM2Rials: B, appraiser: 'رضا کارشناس', appraisedOn: '2026-12-01' });
  const deal = await getDealForCase(d, c.broker, id);
  const leg = deal.legs.find((l) => l.id === legId)!;
  assert.deepEqual([leg.kind, leg.fromPartyId, leg.toPartyId, leg.shareBp, leg.areaM2x100, leg.valueRials], ['asset_share', c.builder, c.supplier, 5000, 6000, 60 * B]);
  assert.match(deal.valuations.find((v) => v.subjectType === 'leg' && v.subjectId === legId)!.note!, /رضا کارشناس/);
  // the builder pays 60 for 80: one tap covers the 20 with cash from the builder
  assert.equal((await dealBalance(d, dealId)).balanced, false);
  assert.equal(await balanceDeal(d, c.broker, dealId), 1);
  const cash = (await getDealForCase(d, c.broker, id)).legs.find((l) => l.autoBalance)!;
  assert.deepEqual([cash.fromPartyId, cash.valueRials], [c.builder, 20 * B]);
  await approveTerms(d, c.appraiser, id);
  assert.equal((await getCaseRow(d, id)).stage_key, 'contract');
});

test('the case expert alone: approves the terms, drafts and records the contract, the guarantee, accepts its own evidence and the receipt', async () => {
  const c = await cast();
  const d = c.w.deps;
  const { offerId } = await likedOffer(c);
  const id = await createAgreement(d, c.broker, { offerIds: [offerId] });
  const dealId = (await dealOfCase(d, id))!.id;
  await addPropertyPayment(d, c.broker, dealId, { assetId: c.unit, areaM2: 80, pricePerM2Rials: B });
  assert.equal((await dealBalance(d, dealId)).balanced, true, '80 metres at the price per metre pay exactly 80');
  await approveTerms(d, c.broker, id);
  await mandates(c);
  const k = await draftContract(d, c.broker, dealId);
  await signContract(d, c.broker, k);
  await addGuarantee(d, c.broker, dealId, { partyId: c.supplier, kind: 'cheque', amountRials: 20 * B });
  assert.equal((await getCaseRow(d, id)).stage_key, 'execution');
  const goods = (await obligationsForCase(d, c.broker, id)).obligations.find((o) => o.kind === 'deliver_goods')!;
  await submitEvidence(d, c.broker, goods.id, { clientKey: `k-${Date.now()}-abcdef`, note: 'تحویل در کارگاه، عکس در گروه' });
  await reviewObligation(d, c.broker, goods.id, { decision: 'accept' });
  await confirmReceipt(d, c.broker, goods.id);
  assert.match((await caught(() => confirmReceipt(d, c.broker, goods.id)))!.message, /قبلاً/);
});
