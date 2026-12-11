/**
 * Deals inside an agreement (decision 0037): qualification at the terms gate, deal structure and balance, packages split into goods and
 * services, the committee, contracts (four eyes, brokerage contracts, frozen text, amendments), guarantees, asset locking that never
 * double-commits, the ledger, and a cash purchase approved by the commercial manager.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { B, barterCase, cast, likedOffer, mandates, next, qualify, toExecution } from './scenario.ts';
import { valueProperty } from '../src/domain/deals/mandates.ts';
import { gateBlockers, getCaseRow } from '../src/domain/board/cases.ts';
import { currentScore, scoreParty, partyProfile } from '../src/domain/qualification/qualification.ts';
import { addGuarantee, addLeg, balanceDeal, committeeDecide, dealBalance, dealOfCase, getDealForCase, lockAssets, removeLeg } from '../src/domain/deals/deals.ts';
import { amendContract, draftContract, registerContract, signContract } from '../src/domain/contracts/contracts.ts';
import { postJournal, accountsSummary } from '../src/domain/ledger/ledger.ts';
import { createAsset } from '../src/domain/projects/projects.ts';
import { createAgreement } from '../src/domain/work/agreements.ts';
import { approvePurchase, setCommitteeLimit } from '../src/domain/deals/approval.ts';

const stage = async (c: Awaited<ReturnType<typeof cast>>, id: number) => (await getCaseRow(c.w.deps, id)).stage_key;
const blockers = async (c: Awaited<ReturnType<typeof cast>>, id: number) => (await gateBlockers(c.w.deps, await getCaseRow(c.w.deps, id))).join(' ');

/** An agreement from a liked offer with unscored parties, its deal balanced with 100 % of the unit. */
async function balancedAgreement(c: Awaited<ReturnType<typeof cast>>, shareBp = 10000, value = 100 * B) {
  const { offerId } = await likedOffer(c);
  const id = await createAgreement(c.w.deps, c.broker, { offerIds: [offerId] });
  const dealId = (await dealOfCase(c.w.deps, id))!.id;
  await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp, valueRials: value });
  await balanceDeal(c.w.deps, c.broker, dealId);
  return { id, dealId };
}

test('qualification: every party needs a valid score that is not D before the terms are settled', async () => {
  const c = await cast();
  const { id } = await balancedAgreement(c);
  assert.equal(await stage(c, id), 'terms');
  assert.match((await caught(async () => await next(c, id)))!.message, /امتیاز اعتبارسنجی ندارد/);
  await scoreParty(c.w.deps, c.risk, c.builder, { axes: { legal: 10, financial: 8, technical: 9, history: 10, project: 9, delivery: 9 } });
  assert.equal((await currentScore(c.w.deps, c.builder))!.tier, 'D');
  await qualify(c, c.supplier);
  assert.match((await caught(async () => await next(c, id)))!.message, /رتبه D/);
  await qualify(c, c.builder, 15);
  assert.equal((await currentScore(c.w.deps, c.builder))!.tier, 'B');
  assert.equal(await next(c, id), 'approval', 'the committee limit is 0, so the committee decides');
  assert.equal((await caught(async () => await scoreParty(c.w.deps, c.broker, c.builder, { axes: {} })))?.name, 'Forbidden');
  assert.match((await caught(async () => await scoreParty(c.w.deps, c.risk, c.builder, { axes: { legal: 30 } })))!.message, /۰ تا ۲۰/);
  assert.equal((await partyProfile(c.w.deps, c.w.admin, c.builder)).cases.length, 1);
});

test('deal: the offer becomes a goods leg and a service leg; balance adds the cash difference; the gate explains imbalance', async () => {
  const c = await cast();
  const id = await barterCase(c);
  const dealId = (await dealOfCase(c.w.deps, id))!.id;
  const d1 = await getDealForCase(c.w.deps, c.broker, id);
  assert.deepEqual(d1.legs.map((l) => [l.kind, l.valueRials]), [['goods', 60 * B], ['service', 20 * B]], 'the whole offer is paid in property: no cash leg yet');
  assert.equal((await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, offeringId: c.pkg })).length, 2, 'a package offering still splits in two');
  for (const l of (await getDealForCase(c.w.deps, c.broker, id)).legs.slice(2)) await removeLeg(c.w.deps, c.broker, l.id);
  await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 10000, valueRials: 100 * B });
  assert.equal((await dealBalance(c.w.deps, dealId)).balanced, false);
  const msg = (await caught(async () => await next(c, id)))!.message;
  assert.match(msg, /تراز نیست/);
  assert.match(msg, /تأسیسات پارس/);
  assert.equal(await balanceDeal(c.w.deps, c.broker, dealId), 1);
  const cash = (await getDealForCase(c.w.deps, c.broker, id)).legs.find((l) => l.autoBalance)!;
  assert.equal(cash.kind, 'cash');
  assert.equal(cash.fromPartyId, c.supplier);
  assert.equal(cash.valueRials, 20 * B);
  assert.equal((await dealBalance(c.w.deps, dealId)).balanced, true);
  assert.equal(await balanceDeal(c.w.deps, c.broker, dealId), 1, 'balancing again replaces the old difference leg');
  assert.match((await caught(async () => await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 100, valueRials: B })))!.message, /کامل واگذار شده|آزاد است/);
  const outsider = await c.w.party(['supplier']);
  assert.match((await caught(async () => await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: outsider, toPartyId: c.builder, kind: 'goods', title: 'x', valueRials: B })))!.message, /در توافق نیست/);
});

test('committee: approve needs balance and a reason above the limit; revise sends back; deal freezes after approval', async () => {
  const c = await cast();
  await qualify(c, c.builder);
  await scoreParty(c.w.deps, c.risk, c.supplier, { axes: { legal: 13, financial: 13, technical: 13, history: 13, project: 13, capacity: 13 }, limitRials: 50 * B });
  const { id, dealId } = await balancedAgreement(c, 8000, 80 * B);
  assert.match((await caught(async () => await committeeDecide(c.w.deps, c.committee, dealId, { decision: 'approve' })))!.message, /«تأیید» نیست/);
  assert.equal(await next(c, id), 'approval');
  assert.equal((await caught(async () => await committeeDecide(c.w.deps, c.broker, dealId, { decision: 'approve' })))?.name, 'Forbidden');
  assert.match((await caught(async () => await committeeDecide(c.w.deps, c.committee, dealId, { decision: 'approve' })))!.message, /سقف اعتبار/);
  await committeeDecide(c.w.deps, c.committee, dealId, { decision: 'revise', conditions: 'سهم را ۷۰٪ کنید' });
  assert.equal(await stage(c, id), 'terms');
  await next(c, id);
  await committeeDecide(c.w.deps, c.committee, dealId, { decision: 'approve', conditions: 'ضمانت بانکی معادل ۱۰۰٪' });
  assert.equal(await stage(c, id), 'contract', 'the approval moves the agreement on by itself');
  assert.match((await caught(async () => await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, kind: 'goods', title: 'x', valueRials: B })))!.message, /تأیید شده/);
  assert.match((await caught(async () => await removeLeg(c.w.deps, c.broker, (await getDealForCase(c.w.deps, c.broker, id)).legs[0]!.id)))!.message, /تأیید شده/);
});

test('contract: brokerage contracts, four eyes, shares locked on signing, guarantee required, frozen text, amendment as a new version', async () => {
  const c = await cast();
  await qualify(c, c.builder); await qualify(c, c.supplier);
  const { id, dealId } = await balancedAgreement(c, 8000, 80 * B);
  assert.match((await caught(async () => await draftContract(c.w.deps, c.legal1, dealId)))!.message, /تأییدشده/);
  await next(c, id);
  await committeeDecide(c.w.deps, c.committee, dealId, { decision: 'approve' });
  const gate = await blockers(c, id);
  assert.match(gate, /امضا نشده/);
  assert.match(gate, /قفل نشده/);
  assert.match(gate, /ضمانتی/);
  const k = await draftContract(c.w.deps, c.legal1, dealId);
  const body = (await c.w.deps.db.get<{ body: string }>('SELECT body FROM contracts WHERE id = ?', k))!.body;
  assert.match(body, /تأیید وکیل/);
  assert.match(body, /خدمات موتورخانه/);
  assert.match((await caught(async () => await signContract(c.w.deps, c.legal2, k)))!.message, /قرارداد کارگزاری «ساختمان‌سازی نارون»، «تأسیسات پارس»/);
  await mandates(c);
  assert.match((await caught(async () => await signContract(c.w.deps, c.legal1, k)))!.message, /نفر دوم/);
  await signContract(c.w.deps, c.legal2, k);
  assert.equal(await stage(c, id), 'contract', 'without a guarantee the agreement waits at the contract stage');
  assert.equal((await c.w.deps.db.get<{ s: number }>("SELECT SUM(share_bp) s FROM asset_shares WHERE asset_id = ? AND status = 'provisional'", c.unit))!.s, 8000);
  await assert.rejects(async () => await c.w.deps.db.run("UPDATE contracts SET body = 'x' WHERE id = ?", k), /never rewritten/);
  await registerContract(c.w.deps, c.legal1, k, '۱۲۳۴۵');
  await addGuarantee(c.w.deps, c.finance1, dealId, { partyId: c.supplier, kind: 'promissory_note', amountRials: 80 * B });
  assert.equal(await stage(c, id), 'execution', 'the guarantee received after signing starts execution');
  const k2 = await amendContract(c.w.deps, c.legal1, k, 'تغییر سررسید');
  assert.match((await caught(() => signContract(c.w.deps, c.legal2, k2)))!.message, /پذیرفته نشده/, 'both sides accept an amendment first');
  const { decideAmendment } = await import('../src/domain/contracts/contracts.ts');
  const builderP = await c.w.portal(c.builder);
  assert.match((await caught(() => decideAmendment(c.w.deps, builderP, k2, false)))!.message, /دلیل/);
  await decideAmendment(c.w.deps, builderP, k2, true);
  assert.match((await caught(() => decideAmendment(c.w.deps, builderP, k2, true)))!.message, /قبلاً/);
  const outsider = await c.w.portal(await c.w.party(['builder'], 'بیرونی'));
  assert.equal((await caught(() => decideAmendment(c.w.deps, outsider, k2, true)))!.name, 'NotFound');
  await decideAmendment(c.w.deps, await c.w.portal(c.supplier), k2, true);
  await signContract(c.w.deps, c.legal2, k2);
  const rows = await c.w.deps.db.all<{ id: number; status: string }>('SELECT id, status FROM contracts WHERE deal_id = ? ORDER BY version', dealId);
  assert.deepEqual(rows.map((r) => r.status), ['void', 'signed']);
  assert.equal(await stage(c, id), 'execution', 'the signature opened the gate and moved the agreement on');
});

test('the same unit is never committed twice, even by two deals approved in parallel', async () => {
  const c = await cast();
  const first = await toExecution(c, { shareBp: 6000, unitValue: 60 * B });
  assert.ok(first.dealId);
  const agreementWith = async (name: string) => {
    const s = await c.w.party(['supplier'], name);
    const { offerId } = await likedOffer(c, { supplierPartyId: s });
    const id = await createAgreement(c.w.deps, c.broker, { offerIds: [offerId] });
    return { s, dealId: (await dealOfCase(c.w.deps, id))!.id };
  };
  const a2 = await agreementWith('آسانسور البرز');
  assert.match((await caught(async () => await addLeg(c.w.deps, c.broker, a2.dealId, { fromPartyId: c.builder, toPartyId: a2.s, kind: 'asset_share', assetId: c.unit, shareBp: 5000, valueRials: 50 * B })))!.message, /۴۰ درصد/);
  await addLeg(c.w.deps, c.broker, a2.dealId, { fromPartyId: c.builder, toPartyId: a2.s, kind: 'asset_share', assetId: c.unit, shareBp: 4000, valueRials: 40 * B });
  // a third deal also drafted 40 % before the second was locked: only one of them can lock
  const a3 = await agreementWith('نمای آریا');
  await addLeg(c.w.deps, c.broker, a3.dealId, { fromPartyId: c.builder, toPartyId: a3.s, kind: 'asset_share', assetId: c.unit, shareBp: 4000, valueRials: 40 * B });
  await c.w.deps.db.run("UPDATE deals SET status = 'approved' WHERE id IN (?, ?)", a2.dealId, a3.dealId); // both approved in parallel (shortcut for the test)
  await lockAssets(c.w.deps, c.broker, a2.dealId);
  assert.match((await caught(async () => await lockAssets(c.w.deps, c.broker, a3.dealId)))!.message, /کامل واگذار شده/);
  assert.equal((await c.w.deps.db.get<{ s: number }>("SELECT SUM(share_bp) s FROM asset_shares WHERE asset_id = ? AND status <> 'cancelled'", c.unit))!.s, 10000);
});

test('other assets than units: ready property and land can be bartered without a project', async () => {
  const c = await cast();
  const land = await createAsset(c.w.deps, c.w.admin, { ownerPartyId: c.builder, kind: 'land', title: 'زمین ۵۰۰ متری شهریار', uniqueId: 'L-1', areaM2: 500, baseValueRials: 80 * B });
  await valueProperty(c.w.deps, c.appraiser, { subjectType: 'asset', subjectId: land, valueRials: 80 * B, validUntil: '2099-01-01' });
  const id = await barterCase(c);
  const dealId = (await dealOfCase(c.w.deps, id))!.id;
  await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: land, valueRials: 80 * B });
  assert.equal((await dealBalance(c.w.deps, dealId)).balanced, true);
});

test('ledger: journals must balance, are written once per ref, and can never be edited', async () => {
  const c = await cast();
  await assert.rejects(async () => await postJournal(c.w.deps, c.w.admin, { kind: 'x', memo: 'x', lines: [{ account: 'pool', amount: 5 }, { account: `party:${c.builder}`, amount: -4 }] }), /does not balance/);
  const a = await postJournal(c.w.deps, c.w.admin, { kind: 'x', memo: 'x', ref: 'r1', lines: [{ account: 'pool', amount: 5 }, { account: `party:${c.builder}`, amount: -5 }] });
  const b = await postJournal(c.w.deps, c.w.admin, { kind: 'x', memo: 'x', ref: 'r1', lines: [{ account: 'pool', amount: 5 }, { account: `party:${c.builder}`, amount: -5 }] });
  assert.equal(a, b);
  await assert.rejects(async () => await c.w.deps.db.run('UPDATE postings SET amount_rials = 0'), /append-only/);
  await assert.rejects(async () => await c.w.deps.db.run('DELETE FROM journals'), /append-only/);
  assert.equal((await accountsSummary(c.w.deps, c.finance1)).balanced, true);
  assert.equal((await caught(async () => await accountsSummary(c.w.deps, c.broker)))?.name, 'Forbidden');
});

test('cash purchase: an offer without property becomes a purchase; below the limit the commercial manager approves; no guarantee needed', async () => {
  const c = await cast();
  await qualify(c, c.builder); await qualify(c, c.supplier);
  await setCommitteeLimit(c.w.deps, c.w.admin, 100 * B);
  const { offerId } = await likedOffer(c, { goodsRials: 55 * B, servicesRials: 15 * B, propertyBp: 0 });
  const id = await createAgreement(c.w.deps, c.broker, { offerIds: [offerId] });
  const row = await getCaseRow(c.w.deps, id);
  assert.equal(row.kind, 'purchase');
  assert.match(row.number, /^P-/);
  const dealId = (await dealOfCase(c.w.deps, id))!.id;
  assert.deepEqual((await getDealForCase(c.w.deps, c.broker, id)).legs.map((l) => [l.kind, l.valueRials]), [['goods', 55 * B], ['service', 15 * B], ['cash', 70 * B]]);
  assert.equal((await dealBalance(c.w.deps, dealId)).balanced, true);
  assert.equal(await next(c, id), 'approval', 'a purchase is never approved automatically');
  assert.equal((await caught(() => approvePurchase(c.w.deps, c.committee, id, { decision: 'approve' })))?.name, 'Forbidden');
  await committeeDecide(c.w.deps, c.committee, dealId, { decision: 'approve' });
  assert.equal(await stage(c, id), 'contract', 'the committee may always decide in place of the commercial manager');
  await mandates(c);
  const k = await draftContract(c.w.deps, c.legal1, dealId);
  await signContract(c.w.deps, c.legal2, k);
  assert.equal(await stage(c, id), 'execution', 'a purchase needs no guarantee');
});

test('purchase approval: the commercial manager below the limit (not the agreement owner); the committee above it', async () => {
  const c = await cast();
  await qualify(c, c.builder); await qualify(c, c.supplier);
  await setCommitteeLimit(c.w.deps, c.w.admin, 100 * B);
  const { offerId } = await likedOffer(c, { goodsRials: 55 * B, servicesRials: 15 * B, propertyBp: 0 });
  const id = await createAgreement(c.w.deps, c.broker, { offerIds: [offerId] });
  await next(c, id);
  const ownerCommercial = { ...c.commercial, userId: c.broker.userId };
  assert.match((await caught(() => approvePurchase(c.w.deps, ownerCommercial, id, { decision: 'approve' })))!.message, /نفر دوم/);
  assert.match((await caught(() => approvePurchase(c.w.deps, c.commercial, id, { decision: 'reject' })))!.message, /دلیل/);
  await approvePurchase(c.w.deps, c.commercial, id, { decision: 'revise', note: 'مدت تحویل کوتاه‌تر' });
  assert.equal(await stage(c, id), 'terms');
  await next(c, id);
  await approvePurchase(c.w.deps, c.commercial, id, { decision: 'approve' });
  assert.equal(await stage(c, id), 'contract');
  const row = await c.w.deps.db.q.selectFrom('committee_decisions').select(['by_role', 'decision']).where('case_id', '=', id).orderBy('id', 'desc').executeTakeFirstOrThrow();
  assert.deepEqual(row, { by_role: 'commercial', decision: 'approve' });
  // above the limit the commercial manager cannot approve
  await setCommitteeLimit(c.w.deps, c.w.admin, 50 * B);
  const s2 = await c.w.party(['supplier'], 'تأمین دوم');
  await qualify(c, s2);
  const big = await likedOffer(c, { supplierPartyId: s2, goodsRials: 55 * B, servicesRials: 15 * B, propertyBp: 0 }, 'تأسیسات برقی');
  const id2 = await createAgreement(c.w.deps, c.broker, { offerIds: [big.offerId] });
  await next(c, id2);
  assert.match((await caught(() => approvePurchase(c.w.deps, c.commercial, id2, { decision: 'approve' })))!.message, /کمیته تأیید می‌کند/);
});
