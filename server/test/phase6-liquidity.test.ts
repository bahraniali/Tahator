/**
 * Phase 6: liquidity requests and their three exits, investors' capital and exposure limits, the three intermediary shapes,
 * fractional mother and child cases, and matching.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { B, barterCase, cast, next, qualify, toExecution } from './scenario.ts';
import { advanceStage, getCase, openCase } from '../src/domain/board/cases.ts';
import { addLeg, balanceDeal, committeeDecide, createDeal, getDealForCase, addGuarantee, dealBalance } from '../src/domain/deals/deals.ts';
import { draftContract, signContract } from '../src/domain/contracts/contracts.ts';
import { obligationsForCase, reviewObligation, submitEvidence } from '../src/domain/execution/obligations.ts';
import { executeLiquidity, listLiquidity, makeOffer, requestLiquidity, startFullIntermediary } from '../src/domain/liquidity/liquidity.ts';
import { closePosition, contribute, investorsOverview, platformGuarantee, setLimit } from '../src/domain/liquidity/capital.ts';
import { createChildCase } from '../src/domain/board/fractional.ts';
import { createRequest } from '../src/domain/requests/requests.ts';
import { matchesFor } from '../src/domain/requests/matching.ts';
import { accountsSummary, dealBalances } from '../src/domain/ledger/ledger.ts';
import { createOffering } from '../src/domain/catalog/catalog.ts';

const key = () => crypto.randomUUID();

function deliverAllButTransfer(c: ReturnType<typeof cast>, caseId: number) {
  for (const o of obligationsForCase(c.w.deps, c.broker, caseId).obligations.filter((x) => x.kind !== 'transfer' && x.state !== 'accepted')) {
    const [s, r] = o.approverRole === 'finance' ? [c.finance1, c.finance2] : o.approverRole === 'legal' ? [c.legal1, c.legal2] : [c.inspector1, c.inspector2];
    submitEvidence(c.w.deps, s, o.id, { clientKey: key(), note: 'ok' });
    reviewObligation(c.w.deps, r, o.id, { decision: 'accept' });
  }
}

test('liquidity queue: a supplier asks from the portal, gets a suggested discount, and the builder buys back; the deal still nets to zero', () => {
  const c = cast();
  const { caseId, dealId } = toExecution(c);
  deliverAllButTransfer(c, caseId);
  const supplierUser = c.w.portal(c.supplier);
  const share = getDealForCase(c.w.deps, c.broker, caseId).shares[0]!;
  const id = requestLiquidity(c.w.deps, supplierUser, { shareId: share.id });
  assert.match(caught(() => requestLiquidity(c.w.deps, supplierUser, { shareId: share.id }))!.message, /درخواست باز/);
  const stranger = c.w.portal(c.w.party(['supplier']));
  assert.equal(caught(() => requestLiquidity(c.w.deps, stranger, { shareId: share.id }))?.name, 'NotFound');
  const row = listLiquidity(c.w.deps, c.broker)[0]!;
  assert.equal(row.expectedRials, 100 * B);
  assert.ok(row.suggestedDiscountBp >= 500 && row.suggestedDiscountBp <= 4000);
  makeOffer(c.w.deps, c.broker, id, { method: 'buyback', offerRials: 85 * B });
  executeLiquidity(c.w.deps, c.broker, id, 'buyback');
  const pay = obligationsForCase(c.w.deps, c.broker, caseId).obligations.find((o) => o.title.includes('بازخرید'))!;
  assert.equal(pay.valueRials, 85 * B);
  submitEvidence(c.w.deps, c.finance1, pay.id, { clientKey: key(), note: 'واریز' });
  reviewObligation(c.w.deps, c.finance2, pay.id, { decision: 'accept' });
  const left = dealBalances(c.w.deps, c.w.orgId, dealId).filter((b) => !b.account.startsWith('retention:') && b.rials !== 0);
  assert.deepEqual(left.map((b) => [b.account, b.rials]), [[`party:${c.supplier}`, -2 * B]], 'only the retention remains, released at settlement');
  assert.equal(c.w.deps.db.get<{ status: string }>('SELECT status FROM assets WHERE id = ?', c.unit)!.status, 'free');
});

test('transfer to a buyer needs the builder\'s consent; the claim moves in the ledger with the share', () => {
  const c = cast();
  const { caseId, dealId } = toExecution(c);
  deliverAllButTransfer(c, caseId);
  const buyer = c.w.party(['buyer'], 'خریدار واحد');
  const share = getDealForCase(c.w.deps, c.broker, caseId).shares[0]!;
  const id = requestLiquidity(c.w.deps, c.broker, { shareId: share.id, method: 'transfer' });
  makeOffer(c.w.deps, c.broker, id, { method: 'transfer', offerRials: 90 * B, buyerPartyId: buyer });
  assert.match(caught(() => executeLiquidity(c.w.deps, c.broker, id, 'transfer'))!.message, /رضایت/);
  executeLiquidity(c.w.deps, c.broker, id, 'transfer', { builderConsent: true });
  const shares = getDealForCase(c.w.deps, c.broker, caseId).shares;
  assert.deepEqual(shares.map((s) => [s.partyId, s.status]), [[c.supplier, 'transferred'], [buyer, 'provisional']]);
  const t = obligationsForCase(c.w.deps, c.broker, caseId).obligations.find((o) => o.kind === 'transfer')!;
  assert.equal(t.beneficiaryPartyId, buyer);
  submitEvidence(c.w.deps, c.legal1, t.id, { clientKey: key(), note: 'سند به نام خریدار' });
  reviewObligation(c.w.deps, c.legal2, t.id, { decision: 'accept' });
  assert.deepEqual(dealBalances(c.w.deps, c.w.orgId, dealId).filter((b) => !b.account.startsWith('retention:') && b.account !== `party:${c.supplier}`), []);
});

test('the platform buys a share (shape 1) only within limits and free capital; investors share the result', () => {
  const c = cast();
  const { caseId } = toExecution(c);
  deliverAllButTransfer(c, caseId);
  const inv1 = c.w.party(['investor'], 'سرمایه‌گذار یک');
  const inv2 = c.w.party(['investor'], 'سرمایه‌گذار دو');
  const share = getDealForCase(c.w.deps, c.broker, caseId).shares[0]!;
  const id = requestLiquidity(c.w.deps, c.broker, { shareId: share.id, method: 'intermediary' });
  makeOffer(c.w.deps, c.finance1, id, { method: 'intermediary', offerRials: 80 * B });
  assert.match(caught(() => executeLiquidity(c.w.deps, c.finance1, id, 'intermediary'))!.message, /سقف کل/);
  setLimit(c.w.deps, c.finance1, 'total', 0, 500 * B);
  setLimit(c.w.deps, c.finance1, 'builder', c.builder, 50 * B);
  contribute(c.w.deps, c.finance1, inv1, 60 * B);
  contribute(c.w.deps, c.finance1, inv2, 40 * B);
  assert.match(caught(() => executeLiquidity(c.w.deps, c.finance1, id, 'intermediary'))!.message, /سقف این سازنده/);
  setLimit(c.w.deps, c.finance1, 'builder', c.builder, 150 * B);
  const pos = executeLiquidity(c.w.deps, c.finance1, id, 'intermediary')!;
  const ov = investorsOverview(c.w.deps, c.finance1);
  assert.equal(ov.poolCashRials, 20 * B);
  const p = ov.positions.find((x) => x.id === pos)!;
  assert.deepEqual(p.allocations.map((a) => a.amountRials).sort((a, b) => a - b), [32 * B, 48 * B]);
  assert.equal(ov.investors.find((i) => i.id === inv1)!.freeRials, 12 * B);
  closePosition(c.w.deps, c.finance1, pos, { outcome: 'closed', proceedsRials: 100 * B, note: 'فروش واحد' });
  const after = investorsOverview(c.w.deps, c.finance1);
  assert.equal(after.feesRials, 4 * B, '20 % of the 20 profit');
  assert.equal(after.investors.find((i) => i.id === inv1)!.resultRials, 9_600_000_000);
  assert.equal(after.investors.find((i) => i.id === inv2)!.resultRials, 6_400_000_000);
  assert.equal(after.poolCashRials, 120 * B);
  assert.equal(accountsSummary(c.w.deps, c.finance1).balanced, true);
});

test('platform guarantee (shape 2) earns a fee and, on default, the loss falls on investors', () => {
  const c = cast();
  const { dealId } = toExecution(c);
  const inv = c.w.party(['investor'], 'سرمایه‌گذار');
  setLimit(c.w.deps, c.finance1, 'total', 0, 500 * B);
  contribute(c.w.deps, c.finance1, inv, 100 * B);
  const pos = platformGuarantee(c.w.deps, c.finance1, dealId, { supplierPartyId: c.supplier, amountRials: 30 * B, feeRials: B });
  let ov = investorsOverview(c.w.deps, c.finance1);
  assert.equal(ov.investors[0]!.resultRials, 800_000_000);
  assert.equal(ov.feesRials, 200_000_000);
  closePosition(c.w.deps, c.finance1, pos, { outcome: 'defaulted', lossRials: 10 * B });
  ov = investorsOverview(c.w.deps, c.finance1);
  assert.equal(ov.investors[0]!.resultRials, 800_000_000 - 10 * B);
  assert.equal(ov.poolCashRials, 91 * B);
});

test('full intermediary (shape 3): one balanced deal with the platform on both sides; its cash leg leaves the pool when accepted', () => {
  const c = cast();
  const inv = c.w.party(['investor'], 'سرمایه‌گذار');
  setLimit(c.w.deps, c.finance1, 'total', 0, 500 * B);
  contribute(c.w.deps, c.finance1, inv, 100 * B);
  const caseId = openCase(c.w.deps, c.broker, { kind: 'barter', title: 'واسط کامل', barterType: 'simple', parties: [{ partyId: c.builder, side: 'builder' }] });
  const dealId = startFullIntermediary(c.w.deps, c.finance1, caseId, { supplierPartyId: c.supplier, builderPartyId: c.builder, title: 'چیلر', valueRials: 70 * B, assetId: c.unit, shareBp: 8000 });
  assert.equal(dealBalance(c.w.deps, dealId).balanced, true);
  assert.equal(getCase(c.w.deps, c.w.admin, caseId).kind, 'intermediary');
  next(c, caseId); qualify(c, c.builder); qualify(c, c.supplier); next(c, caseId);
  next(c, caseId);
  committeeDecide(c.w.deps, c.committee, dealId, { decision: 'approve' });
  next(c, caseId);
  signContract(c.w.deps, c.legal2, draftContract(c.w.deps, c.legal1, dealId));
  addGuarantee(c.w.deps, c.finance1, dealId, { partyId: c.supplier, kind: 'cheque', amountRials: 70 * B });
  assert.equal(next(c, caseId), 'execution');
  const cash = obligationsForCase(c.w.deps, c.broker, caseId).obligations.find((o) => o.kind === 'payment')!;
  submitEvidence(c.w.deps, c.finance1, cash.id, { clientKey: key(), note: 'واریز از صندوق' });
  reviewObligation(c.w.deps, c.finance2, cash.id, { decision: 'accept' });
  assert.equal(investorsOverview(c.w.deps, c.finance1).poolCashRials, 30 * B);
});

test('fractional: one unit split between two suppliers in child cases; the cap holds across children; the mother waits for qualification', () => {
  const c = cast();
  const s2 = c.w.party(['supplier'], 'آسانسور البرز');
  const elevator = createOffering(c.w.deps, c.w.admin, { supplierPartyId: s2, category: 'آسانسور', title: 'دو دستگاه آسانسور', kind: 'goods', barterPriceRials: 40 * B });
  const mother = openCase(c.w.deps, c.broker, { kind: 'barter', title: 'واحد ۷ بین دو تأمین‌کننده', barterType: 'fractional', parties: [{ partyId: c.builder, side: 'builder' }] });
  assert.match(caught(() => createChildCase(c.w.deps, c.broker, barterCase(c), { supplierPartyId: s2 }))!.message, /چندطرفه/);
  const k1 = createChildCase(c.w.deps, c.broker, mother, { supplierPartyId: c.supplier });
  const k2 = createChildCase(c.w.deps, c.broker, mother, { supplierPartyId: s2 });
  assert.match(caught(() => createChildCase(c.w.deps, c.broker, mother, { supplierPartyId: s2 }))!.message, /زیرپرونده دارد/);
  assert.match(caught(() => createDeal(c.w.deps, c.broker, mother))!.message, /زیرپرونده/);
  qualify(c, c.builder); qualify(c, c.supplier); qualify(c, s2);
  next(c, mother); next(c, mother);
  assert.equal(getCase(c.w.deps, c.w.admin, mother).stageKey, 'structuring');
  assert.match(caught(() => next(c, mother))!.message, /اعتبارسنجی رد نشده/);
  for (const k of [k1, k2]) { next(c, k); next(c, k); }
  assert.equal(getCase(c.w.deps, c.w.admin, k1).stageKey, 'structuring');
  const d1 = createDeal(c.w.deps, c.broker, k1);
  addLeg(c.w.deps, c.broker, d1, { fromPartyId: c.supplier, toPartyId: c.builder, offeringId: c.pkg });
  addLeg(c.w.deps, c.broker, d1, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 6000, valueRials: 80 * B });
  const d2 = createDeal(c.w.deps, c.broker, k2);
  addLeg(c.w.deps, c.broker, d2, { fromPartyId: s2, toPartyId: c.builder, offeringId: elevator });
  addLeg(c.w.deps, c.broker, d2, { fromPartyId: c.builder, toPartyId: s2, kind: 'asset_share', assetId: c.unit, shareBp: 4000, valueRials: 40 * B });
  balanceDeal(c.w.deps, c.broker, d1);
  assert.equal(next(c, mother), 'committee');
  assert.match(caught(() => advanceStage(c.w.deps, c.broker, mother))!.message, /همه زیرپرونده‌ها/);
  for (const [k, d] of [[k1, d1], [k2, d2]] as const) { next(c, k); committeeDecide(c.w.deps, c.committee, d, { decision: 'approve' }); next(c, k); signContract(c.w.deps, c.legal2, draftContract(c.w.deps, c.legal1, d)); }
  assert.equal(c.w.deps.db.get<{ s: number }>("SELECT SUM(share_bp) s FROM asset_shares WHERE asset_id = ? AND status = 'provisional'", c.unit)!.s, 10000);
  assert.equal(next(c, mother), 'contract');
  const supplierUser = c.w.portal(s2);
  assert.ok(obligationsForCase(c.w.deps, supplierUser, mother).obligations.every((o) => o.obligorPartyId === s2 || o.beneficiaryPartyId === s2));
});

test('matching: a builder\'s need finds offers of the same category and region, best qualified first, with reasons', () => {
  const c = cast();
  qualify(c, c.supplier);
  const weak = c.w.party(['supplier'], 'تأسیسات ضعیف');
  createOffering(c.w.deps, c.w.admin, { supplierPartyId: weak, category: 'تأسیسات', title: 'موتورخانه ارزان', kind: 'goods', barterPriceRials: 80 * B });
  qualify(c, weak, 11);
  const need = createRequest(c.w.deps, c.broker, { partyId: c.builder, direction: 'need', category: 'تأسیسات', title: 'موتورخانه برج', estValueRials: 80 * B, region: 'تهران' });
  const m = matchesFor(c.w.deps, c.broker, need);
  assert.ok(m.length >= 2);
  assert.equal(m[0]!.partyId, c.supplier);
  assert.ok(m[0]!.why.includes('هم‌دسته'));
  assert.ok(m.some((x) => x.partyId === weak && x.why.includes('رتبه C')));
  const offer = createRequest(c.w.deps, c.broker, { partyId: c.supplier, direction: 'offer', category: 'تأسیسات', title: 'موتورخانه برای تهاتر', estValueRials: 90 * B });
  assert.ok(matchesFor(c.w.deps, c.broker, offer).some((x) => x.requestId === need || x.title.includes('واحد ۷')));
});
