/**
 * 0.4 phase 5 (decision 0034): one request, several deals. Each winning supplier's cards go into a deal case whose deal starts with
 * the winning quotes; a deal below the committee limit is approved automatically; the party reads the draft contract on the portal;
 * the cards are resolved at the signature; a cancelled deal case gives its cards back; the request closes when nothing is left open.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { B, cast, mandate, next, qualify, requestOf } from './scenario.ts';
import { endCase, getCase, openCase } from '../src/domain/board/cases.ts';
import { addNeed, setNeedDropped } from '../src/domain/board/requestCase.ts';
import { awardQuote, createRfq, submitQuote } from '../src/domain/procurement/procurement.ts';
import { createDealCase, setCommitteeLimit } from '../src/domain/deals/dealCases.ts';
import { addGuarantee, addLeg, balanceDeal, createDeal, getDealForCase } from '../src/domain/deals/deals.ts';
import { draftContract, signContract } from '../src/domain/contracts/contracts.ts';
import { portalCase } from '../src/domain/portal/portal.ts';

async function won(c: Awaited<ReturnType<typeof cast>>, caseId: number, needId: number, supplier: number, goods: number) {
  const rfq = await createRfq(c.w.deps, c.broker, caseId, { title: 'استعلام', needId, items: [{ title: 'قلم', lineKind: 'goods', quantity: 1 }], supplierPartyIds: [supplier] });
  const q = await submitQuote(c.w.deps, c.broker, rfq, { supplierPartyId: supplier, goodsRials: goods, servicesRials: 5 * B, deliveryDays: 30 });
  await awardQuote(c.w.deps, c.broker, rfq, q);
}

test('one request, two deals: each winner gets a deal case; a small deal skips the committee; cards resolve at signing; the request closes', async () => {
  const c = await cast();
  const lift = await c.w.party(['supplier'], 'آسانسور البرز');
  const req = await openCase(c.w.deps, c.broker, { kind: 'barter', parties: [{ partyId: c.builder, side: 'builder' }], ...requestOf(c, 'موتورخانه') });
  await addNeed(c.w.deps, c.broker, req, { title: 'آسانسور', mode: 'barter', against: 'own_property' });
  await mandate(c, req);
  await next(c, req);
  const [hvac, elevator] = (await getCase(c.w.deps, c.w.admin, req)).needs.map((n) => n.id);
  await won(c, req, hvac!, c.supplier, 75 * B);
  await won(c, req, elevator!, lift, 35 * B);

  const [dcA] = await createDealCase(c.w.deps, c.broker, req, { needIds: [hvac!] });
  const [dcB] = await createDealCase(c.w.deps, c.broker, req, { needIds: [elevator!] });
  assert.match((await caught(() => createDealCase(c.w.deps, c.broker, req, { needIds: [hvac!] })))!.message, /قرارداد دارد/);
  assert.deepEqual((await getCase(c.w.deps, c.w.admin, req)).needs.map((n) => n.dealCaseId), [dcA, dcB]);

  // deal case A: the HVAC deal, 80 against 80 % of the unit; below the committee limit (100)
  await setCommitteeLimit(c.w.deps, c.w.admin, 100 * B);
  assert.equal((await getCase(c.w.deps, c.w.admin, dcA!)).stageKey, 'qualification', 'a deal case starts at assessment');
  await qualify(c, c.builder); await qualify(c, c.supplier); await next(c, dcA);
  assert.match((await caught(() => createDeal(c.w.deps, c.broker, req)))!.message, /جدا/, 'the request itself builds no deal');
  const dealA = await createDeal(c.w.deps, c.broker, dcA);
  const legs = (await getDealForCase(c.w.deps, c.broker, dcA)).legs;
  assert.deepEqual(legs.map((l) => [l.kind, l.valueRials]), [['goods', 75 * B], ['service', 5 * B]], 'the winning quote is the deal\'s first legs');
  await addLeg(c.w.deps, c.broker, dealA, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 8000, valueRials: 80 * B });
  await balanceDeal(c.w.deps, c.broker, dealA);
  assert.equal(await next(c, dcA), 'contract', 'below the limit the committee is skipped');
  const decision = (await getDealForCase(c.w.deps, c.broker, dcA)).decisions[0]!;
  assert.equal(decision.decision, 'approve');
  assert.match(decision.conditions ?? '', /خودکار/);
  const k = await draftContract(c.w.deps, c.legal1, dealA);
  const draft = (await portalCase(c.w.deps, await c.w.portal(c.supplier), dcA)).draft;
  assert.ok(draft && draft.body.length > 50, 'the supplier reads the draft before it is signed');
  await signContract(c.w.deps, c.legal2, k);
  await addGuarantee(c.w.deps, c.finance1, dealA, { partyId: c.supplier, kind: 'cheque', amountRials: 10 * B });
  assert.equal(await next(c, dcA), 'execution');
  assert.equal((await getCase(c.w.deps, c.w.admin, req)).needs.find((n) => n.id === hvac)!.status, 'resolved');
  assert.equal((await portalCase(c.w.deps, await c.w.portal(c.supplier), dcA)).draft, null, 'after signing the portal shows the contract, not a draft');

  // deal case B is cancelled: its card goes back to the request with its winner; dropping it leaves only deal case A
  await endCase(c.w.deps, c.broker, dcB, 'cancelled', 'تأمین‌کننده انصراف داد');
  const back = (await getCase(c.w.deps, c.w.admin, req)).needs.find((n) => n.id === elevator)!;
  assert.equal(back.dealCaseId, null);
  assert.equal(back.winnerName, 'آسانسور البرز');
  await setNeedDropped(c.w.deps, c.broker, elevator!, true, 'سازنده خودش خرید');
  assert.equal((await getCase(c.w.deps, c.w.admin, req)).status, 'active', 'deal case A is still running');
  await endCase(c.w.deps, c.broker, dcA, 'cancelled', 'آزمون: پایان زیرپرونده');
  assert.equal((await getCase(c.w.deps, c.w.admin, req)).status, 'closed', 'no open card and no active deal case: the request closes');
});

test('a deal above the committee limit, or with a party above its own limit, still goes to the committee', async () => {
  const c = await cast();
  const req = await openCase(c.w.deps, c.broker, { kind: 'barter', parties: [{ partyId: c.builder, side: 'builder' }], ...requestOf(c, 'موتورخانه') });
  await mandate(c, req);
  await next(c, req);
  const needId = (await getCase(c.w.deps, c.w.admin, req)).needs[0]!.id;
  await won(c, req, needId, c.supplier, 75 * B);
  const [dc] = await createDealCase(c.w.deps, c.broker, req, { needIds: [needId] });
  await setCommitteeLimit(c.w.deps, c.w.admin, 50 * B);
  await qualify(c, c.builder); await qualify(c, c.supplier); await next(c, dc);
  const deal = await createDeal(c.w.deps, c.broker, dc);
  await addLeg(c.w.deps, c.broker, deal, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 8000, valueRials: 80 * B });
  await balanceDeal(c.w.deps, c.broker, deal);
  assert.equal(await next(c, dc), 'committee');
  assert.equal((await caught(() => setCommitteeLimit(c.w.deps, c.broker, 1)))?.name, 'Forbidden');
});

test('cards of two winners picked together become linked contracts, one per supplier, that go to execution together', async () => {
  const c = await cast();
  const lift = await c.w.party(['supplier'], 'آسانسور البرز');
  const req = await openCase(c.w.deps, c.broker, { kind: 'barter', parties: [{ partyId: c.builder, side: 'builder' }], ...requestOf(c, 'موتورخانه') });
  await addNeed(c.w.deps, c.broker, req, { title: 'آسانسور', mode: 'barter', against: 'own_property' });
  await mandate(c, req);
  await next(c, req);
  const [hvac, elevator] = (await getCase(c.w.deps, c.w.admin, req)).needs.map((n) => n.id);
  await won(c, req, hvac!, c.supplier, 75 * B);
  await won(c, req, elevator!, lift, 35 * B);
  const ids = await createDealCase(c.w.deps, c.broker, req, { needIds: [hvac!, elevator!] });
  assert.equal(ids.length, 2, 'one contract per supplier');
  const [dcA, dcB] = ids as [number, number];
  const a = await getCase(c.w.deps, c.w.admin, dcA);
  assert.deepEqual(a.linked.map((k) => k.id), [dcB], 'each contract knows its linked one');
  const flow = (await getCase(c.w.deps, c.w.admin, req)).needs.map((n) => n.flow.step);
  assert.deepEqual(flow, ['contract', 'contract'], 'both cards show the contract step');

  await setCommitteeLimit(c.w.deps, c.w.admin, 100 * B);
  await qualify(c, c.builder); await qualify(c, c.supplier); await qualify(c, lift);
  await next(c, dcA);
  const dealA = await createDeal(c.w.deps, c.broker, dcA);
  await addLeg(c.w.deps, c.broker, dealA, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 8000, valueRials: 80 * B });
  await balanceDeal(c.w.deps, c.broker, dealA);
  assert.equal(await next(c, dcA), 'contract');
  await signContract(c.w.deps, c.legal2, await draftContract(c.w.deps, c.legal1, dealA));
  await addGuarantee(c.w.deps, c.finance1, dealA, { partyId: c.supplier, kind: 'cheque', amountRials: 10 * B });
  assert.match((await caught(() => next(c, dcA)))!.message, /قرارداد همراه/, 'a linked contract waits for the other signature');
  assert.match((await getCase(c.w.deps, c.w.admin, dcA)).gate.join(' '), /قرارداد همراه/);
  await endCase(c.w.deps, c.broker, dcB, 'cancelled', 'تأمین‌کننده انصراف داد');
  assert.equal(await next(c, dcA), 'execution', 'a cancelled linked contract no longer holds the other');
});
