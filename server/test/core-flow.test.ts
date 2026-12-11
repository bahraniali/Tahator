/**
 * The 0.6 core (decision 0037): needs, versioned offers, the builder's choice on its portal (anonymous until its brokerage contract is
 * signed), an agreement built from liked offers, automatic approval of a small barter, linked agreements held when one is cancelled,
 * and «کارهای من» computed from the records.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { B, cast, mandate, mandates, next, qualify, likedOffer, toContract } from './scenario.ts';
import {
  askForOffers, builderNeeds, createNeed, listNeeds, needDetail, recordOffer, respondToOffer, sendOffersToBuilder, setAccountOwner, setNeedDropped, supplierRequests, takeRequest, withdrawOffer,
} from '../src/domain/work/needs.ts';
import { agreementDetail, createAgreement, linkAgreements } from '../src/domain/work/agreements.ts';
import { createRequest } from '../src/domain/requests/requests.ts';
import { exitCase, getCaseRow } from '../src/domain/board/cases.ts';
import { addGuarantee, addLeg, balanceDeal, dealOfCase } from '../src/domain/deals/deals.ts';
import { setCommitteeLimit } from '../src/domain/deals/approval.ts';
import { todayInbox } from '../src/domain/board/inbox.ts';
import { draftContract, signContract } from '../src/domain/contracts/contracts.ts';

test('a need from a request goes to the builder\'s account owner; suppliers answer on the portal; a change is a new version', async () => {
  const c = await cast();
  const d = c.w.deps;
  await setAccountOwner(d, c.w.admin, c.builder, c.broker.userId);
  const builderP = await c.w.portal(c.builder);
  const reqId = await createRequest(d, builderP, { direction: 'need', category: 'تأسیسات مکانیکی', title: 'موتورخانه برج', estValueRials: 80 * B });
  const { needId } = await takeRequest(d, c.w.admin, reqId);
  assert.ok(needId);
  assert.match((await caught(() => takeRequest(d, c.w.admin, reqId)))!.message, /قبلاً/);
  let n = (await needDetail(d, c.broker, needId!)).need;
  assert.equal(n.ownerUserId, c.broker.userId, 'the builder\'s account owner gets the need');
  assert.equal(n.projectId, c.project, 'a builder with one project gets that project');
  assert.equal(n.step, 'ask');

  const supplierP = await c.w.portal(c.supplier);
  assert.equal((await caught(() => recordOffer(d, supplierP, needId!, { goodsRials: 60 * B, servicesRials: 20 * B, deliveryDays: 30 })))!.name, 'NotFound', 'a supplier answers only what it was asked');
  assert.equal(await askForOffers(d, c.broker, needId!, [c.supplier]), 1);
  assert.equal(await askForOffers(d, c.broker, needId!, [c.supplier]), 0, 'asking twice asks once');
  assert.equal((await needDetail(d, c.broker, needId!)).need.step, 'waiting_offers');
  const mine = await supplierRequests(d, supplierP);
  assert.equal(mine.length, 1);
  assert.ok(!JSON.stringify(mine).includes('نارون'), 'the supplier does not see the builder\'s name');
  const v1 = await recordOffer(d, supplierP, needId!, { goodsRials: 60 * B, servicesRials: 20 * B, propertyBp: 10000, deliveryDays: 30, scopeNote: 'چیلر ۱۲۰ تن' });
  assert.match((await caught(() => recordOffer(d, supplierP, needId!, { goodsRials: 55 * B, servicesRials: 20 * B, propertyBp: 10000, deliveryDays: 30 })))!.message, /چه چیزی عوض شد/);
  const v2 = await recordOffer(d, supplierP, needId!, { goodsRials: 55 * B, servicesRials: 20 * B, propertyBp: 10000, deliveryDays: 30, changeNote: 'تخفیف ۵' });
  const detail = await needDetail(d, c.broker, needId!);
  assert.deepEqual(detail.offers.map((o) => [o.id, o.version, o.state]), [[v2, 2, 'current'], [v1, 1, 'replaced']], 'the old version stays readable');
  assert.equal(detail.offers[1]!.source, 'portal');
  assert.equal(detail.need.step, 'send');
  // a second supplier's offer came by phone and is recorded by staff with its source
  const s2 = await c.w.party(['supplier'], 'تأسیسات دوم');
  const phone = await recordOffer(d, c.broker, needId!, { supplierPartyId: s2, goodsRials: 70 * B, servicesRials: 15 * B, deliveryDays: 20, source: 'phone' });
  assert.match((await caught(() => recordOffer(d, c.broker, needId!, { supplierPartyId: c.builder, goodsRials: B, servicesRials: 0, deliveryDays: 2 })))!.message, /سازنده/);

  // the builder sees what was sent, without names until its brokerage contract is signed
  assert.equal((await builderNeeds(d, builderP)).needs[0]!.offers.length, 0, 'nothing is shown before it is sent');
  assert.equal(await sendOffersToBuilder(d, c.broker, needId!, [v2, phone]), 2);
  n = (await needDetail(d, c.broker, needId!)).need;
  assert.equal(n.step, 'waiting_builder');
  let seen = await builderNeeds(d, builderP);
  assert.equal(seen.named, false);
  assert.deepEqual(seen.needs[0]!.offers.map((o) => o.supplier), ['پیشنهاددهندهٔ ۱', 'پیشنهاددهندهٔ ۲']);
  assert.ok(!JSON.stringify(seen).includes('تأسیسات'), 'no supplier name anywhere in the answer');
  await mandate(c, c.builder, 'builder');
  seen = await builderNeeds(d, builderP);
  assert.equal(seen.named, true);
  assert.ok(seen.needs[0]!.offers.some((o) => o.supplier === 'تأسیسات پارس'));
  const otherBuilder = await c.w.portal(await c.w.party(['builder'], 'سازنده دیگر'));
  assert.equal((await caught(() => respondToOffer(d, otherBuilder, v2, 'liked')))!.name, 'NotFound');
  assert.match((await caught(() => respondToOffer(d, builderP, phone, 'declined')))!.message, /چرا/);
  await respondToOffer(d, builderP, phone, 'declined', 'گران است');
  assert.equal((await caught(() => respondToOffer(d, builderP, v1, 'liked')))!.name, 'NotFound', 'the builder never saw the replaced version');
  await respondToOffer(d, builderP, v2, 'liked');
  assert.equal((await needDetail(d, c.broker, needId!)).need.step, 'agree');
  assert.ok((await todayInbox(d, c.broker)).some((i) => i.kind === 'need' && i.link === `/needs/${needId}` && !i.waiting), 'the owner is told to build the agreement');

  // an agreement only from liked current offers of one supplier
  assert.match((await caught(() => createAgreement(d, c.broker, { offerIds: [phone] })))!.message, /نپسندیده/);
  const id = await createAgreement(d, c.broker, { offerIds: [v2] });
  assert.equal((await needDetail(d, c.broker, needId!)).need.step, 'in_agreement');
  assert.match((await caught(() => recordOffer(d, c.broker, needId!, { supplierPartyId: s2, goodsRials: B, servicesRials: 0, deliveryDays: 2, changeNote: 'x' })))!.message, /دیگر پیشنهاد نمی‌گیرد/);
  assert.match((await caught(() => withdrawOffer(d, c.broker, v2)))!.message, /در توافق است/);
  assert.match((await caught(() => setNeedDropped(d, c.broker, needId!, true, 'نمی‌خواهد')))!.message, /در توافق است/);
  const a = await agreementDetail(d, c.broker, id);
  assert.equal(a.agreement.kind, 'barter');
  assert.equal(a.offers[0]!.version, 2, 'the agreed version is kept');
  assert.deepEqual(a.steps.map((s) => s.state), ['current', 'todo', 'todo', 'todo', 'todo']);
});

test('a barter below the committee limit skips approval and is approved automatically; the contract waits for both brokerage contracts', async () => {
  const c = await cast();
  const d = c.w.deps;
  await setCommitteeLimit(d, c.w.admin, 200 * B);
  await qualify(c, c.builder); await qualify(c, c.supplier);
  const { offerId } = await likedOffer(c);
  const id = await createAgreement(d, c.broker, { offerIds: [offerId] });
  const dealId = (await dealOfCase(d, id))!.id;
  await addLeg(d, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 10000, valueRials: 100 * B });
  await balanceDeal(d, c.broker, dealId);
  assert.equal(await next(c, id), 'contract');
  const decision = await d.db.q.selectFrom('committee_decisions').select(['automatic', 'by_role']).where('deal_id', '=', dealId).executeTakeFirstOrThrow();
  assert.deepEqual(decision, { automatic: 1, by_role: 'automatic' });
  const a = await agreementDetail(d, c.broker, id);
  assert.deepEqual(a.missingMandates, ['«ساختمان‌سازی نارون»', '«تأسیسات پارس»']);
  assert.ok((await todayInbox(d, c.broker)).some((i) => i.title.startsWith('تنظیم قرارداد کارگزاری')), 'the owner drafts the missing brokerage contracts');
  assert.ok((await todayInbox(d, c.legal1)).some((i) => i.title.startsWith('تنظیم متن قرارداد')), 'legal drafts the contract meanwhile');
  assert.ok(!(await todayInbox(d, c.legal1)).some((i) => i.title.startsWith('ثبت امضای قرارداد (نفر دوم)')), 'signing waits for the draft');
  await mandates(c);
  assert.deepEqual((await agreementDetail(d, c.broker, id)).missingMandates, []);
  assert.ok(await draftContract(d, c.legal1, dealId));
});

test('cancelling an agreement gives its needs back and holds the agreement linked to it until its expert decides', async () => {
  const c = await cast();
  const d = c.w.deps;
  const first = await likedOffer(c, {}, 'موتورخانه');
  const s2 = await c.w.party(['supplier'], 'آسانسور البرز');
  const second = await likedOffer(c, { supplierPartyId: s2 }, 'آسانسور');
  assert.match((await caught(() => createAgreement(d, c.broker, { offerIds: [first.offerId, second.offerId] })))!.message, /یک تأمین‌کننده/);
  const a1 = await createAgreement(d, c.broker, { offerIds: [first.offerId] });
  const a2 = await createAgreement(d, c.broker, { offerIds: [second.offerId] });
  assert.match((await caught(() => linkAgreements(d, c.broker, a1, a2, '')))!.message, /وابسته/);
  await linkAgreements(d, c.broker, a1, a2, 'آسانسور بدون موتورخانه نصب نمی‌شود');
  assert.equal((await agreementDetail(d, c.broker, a2)).links[0]!.id, a1);
  await exitCase(d, c.broker, a1, 'cancelled', 'سازنده منصرف شد');
  const held = await getCaseRow(d, a2);
  assert.equal(held.on_hold, 1);
  assert.match(held.on_hold_reason!, /کارشناس تصمیم بگیرد/);
  const n = (await needDetail(d, c.broker, first.needId)).need;
  assert.equal(n.agreementId, null);
  assert.equal(n.step, 'agree', 'the need is back with its liked offer');
  assert.ok((await todayInbox(d, c.broker)).some((i) => i.link === `/agreements/${a2}` && i.title.includes('متوقف')));
  const open = await listNeeds(d, c.broker, { mine: true });
  assert.ok(open.some((x) => x.id === first.needId));
});

test('a quick need needs only the builder and what it needs; another builder\'s project is refused', async () => {
  const c = await cast();
  const d = c.w.deps;
  assert.match((await caught(() => createNeed(d, c.broker, { title: 'سیمان' })))!.message, /سازنده/);
  const other = await c.w.party(['builder'], 'سازنده دیگر');
  assert.match((await caught(() => createNeed(d, c.broker, { builderPartyId: other, projectId: c.project, title: 'سیمان' })))!.message, /همین سازنده/);
  const id = await createNeed(d, c.broker, { builderPartyId: c.builder, title: 'سیمان' });
  assert.equal((await needDetail(d, c.broker, id)).need.ownerUserId, c.broker.userId, 'without an account owner the person who recorded it owns it');
  assert.equal((await caught(() => createNeed(d, c.inspector1, { builderPartyId: c.builder, title: 'x' })))!.name, 'Forbidden');
});

test('the agreement page and «کارهای من» read one work list: whose job each row is, four eyes, and execution starting once from the last record', async () => {
  const c = await cast();
  const d = c.w.deps;
  await qualify(c, c.builder);
  await qualify(c, c.supplier);
  // a cash purchase made from an offer is balanced at once: its owner sends it, and the commercial manager sees the approval as their job
  const { offerId } = await likedOffer(c, { propertyBp: 0 });
  const p = await createAgreement(d, c.broker, { offerIds: [offerId] });
  await setCommitteeLimit(d, c.w.admin, 1000 * B);
  let w = (await agreementDetail(d, c.broker, p)).work;
  assert.equal(w.find((r) => r.key === 'send')!.mine, true, 'the owner sends a balanced purchase for approval');
  assert.ok(w.filter((r) => r.early).every((r) => r.key.startsWith('mandate')), 'brokerage contracts show early, as parallel work');
  assert.equal(await next(c, p), 'approval');
  const mgr = await agreementDetail(d, c.commercial, p);
  assert.deepEqual(mgr.next, { mine: true, row: mgr.work.find((r) => r.key === 'approve') });
  assert.ok((await todayInbox(d, c.commercial)).some((i) => i.link === `/agreements/${p}` && /تأیید خرید نقدی/.test(i.title)), 'the same row is on «کارهای من»');
  assert.equal((await agreementDetail(d, c.broker, p)).work.find((r) => r.key === 'approve')!.canAct, false, 'the owner does not approve its own purchase');

  await setCommitteeLimit(d, c.w.admin, 0);
  // a barter in the contract stage: the drafter of the contract cannot record its signature; the guarantee arriving after signing starts execution
  const { caseId } = await toContract(c);
  w = (await agreementDetail(d, c.legal1, caseId)).work;
  assert.equal(w.find((r) => r.key === 'contract-sign')!.after, 'تنظیم متن قرارداد');
  const k = await draftContract(d, c.legal1, (await dealOfCase(d, caseId))!.id);
  assert.equal((await agreementDetail(d, c.legal1, caseId)).work.find((r) => r.key === 'contract-sign')!.canAct, false, 'four eyes: the drafter does not sign');
  assert.equal((await agreementDetail(d, c.legal2, caseId)).work.find((r) => r.key === 'contract-sign')!.canAct, true, 'legal may record it');
  const owner = (await getCaseRow(d, caseId)).owner_user_id;
  assert.equal(owner, c.broker.userId);
  assert.equal((await agreementDetail(d, c.broker, caseId)).work.find((r) => r.key === 'contract-sign')!.mine, true, 'recording both sides\' signature is the expert\'s job (0039)');
  await signContract(d, c.broker, k);
  assert.equal((await getCaseRow(d, caseId)).stage_key, 'contract', 'without a guarantee the barter waits');
  const fin = await agreementDetail(d, c.finance1, caseId);
  assert.equal(fin.next?.row.key, 'guarantee');
  assert.equal(fin.next?.mine, true);
  await addGuarantee(d, c.finance1, (await dealOfCase(d, caseId))!.id, { partyId: c.supplier, kind: 'cheque', amountRials: 30 * B });
  assert.equal((await getCaseRow(d, caseId)).stage_key, 'execution', 'the last record of the contract stage starts execution');
});
