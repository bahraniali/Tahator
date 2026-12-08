/**
 * Phase 2: qualification, deal structure and balance, packages split into goods and services, valuation, the committee,
 * contracts (four eyes, frozen text, amendments), guarantees, asset locking that never double-commits, the ledger, and cash purchasing.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { B, barterCase, cast, mandate, next, qualify, requestOf, toAgreement, toExecution } from './scenario.ts';
import { valueProperty } from '../src/domain/deals/mandates.ts';
import { advanceStage, getCase, openCase } from '../src/domain/board/cases.ts';
import { currentScore, scoreParty, partyProfile } from '../src/domain/qualification/qualification.ts';
import { addGuarantee, addLeg, balanceDeal, committeeDecide, createDeal, dealBalance, getDealForCase, lockAssets, removeLeg } from '../src/domain/deals/deals.ts';
import { amendContract, draftContract, registerContract, signContract } from '../src/domain/contracts/contracts.ts';
import { postJournal, accountsSummary } from '../src/domain/ledger/ledger.ts';
import { createAsset } from '../src/domain/projects/projects.ts';
import { awardQuote, createRfq, getRfq, submitQuote } from '../src/domain/procurement/procurement.ts';

test('qualification: score, tier, limit, gate and skip', async () => {
  const c = await cast();
  const id = await barterCase(c);
  assert.equal(await next(c, id), 'qualification', 'the request goes to assessment; without scores it stays there');
  assert.match((await caught(async () => await next(c, id)))!.message, /امتیاز اعتبارسنجی ندارد/);
  await scoreParty(c.w.deps, c.risk, c.builder, { axes: { legal: 10, financial: 8, technical: 9, history: 10, project: 9, delivery: 9 } });
  assert.equal((await currentScore(c.w.deps, c.builder))!.tier, 'D');
  await qualify(c, c.supplier);
  assert.match((await caught(async () => await next(c, id)))!.message, /رتبه D/);
  await qualify(c, c.builder, 15);
  assert.equal((await currentScore(c.w.deps, c.builder))!.tier, 'B');
  assert.equal((await getCase(c.w.deps, c.w.admin, id)).tasks.find((t) => t.key === 'score')!.state, 'done', 'the score task ticks itself when every party has a score');
  assert.equal(await next(c, id), 'structuring');
  assert.equal((await caught(async () => await scoreParty(c.w.deps, c.broker, c.builder, { axes: {} })))?.name, 'Forbidden');
  assert.match((await caught(async () => await scoreParty(c.w.deps, c.risk, c.builder, { axes: { legal: 30 } })))!.message, /۰ تا ۲۰/);
  assert.equal((await partyProfile(c.w.deps, c.w.admin, c.builder)).cases.length, 1);
});

test('deal: a package becomes a goods leg and a service leg; balance adds the cash difference; the gate explains imbalance', async () => {
  const c = await cast();
  const id = await barterCase(c);
  await next(c, id); await qualify(c, c.builder); await qualify(c, c.supplier); await next(c, id);
  const dealId = await createDeal(c.w.deps, c.broker, id);
  const pkgLegs = await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, offeringId: c.pkg });
  assert.equal(pkgLegs.length, 2);
  const d1 = await getDealForCase(c.w.deps, c.broker, id);
  assert.deepEqual(d1.legs.map((l) => l.kind).sort(), ['goods', 'service']);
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
  assert.match((await caught(async () => await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: outsider, toPartyId: c.builder, kind: 'goods', title: 'x', valueRials: B })))!.message, /در پرونده نیست/);
});

test('committee: approve needs balance and a reason above the limit; revise sends back; deal freezes after approval', async () => {
  const c = await cast();
  const id = await barterCase(c);
  await next(c, id);
  await qualify(c, c.builder);
  await scoreParty(c.w.deps, c.risk, c.supplier, { axes: { legal: 13, financial: 13, technical: 13, history: 13, project: 13, capacity: 13 }, limitRials: 50 * B });
  await next(c, id);
  const dealId = await createDeal(c.w.deps, c.broker, id);
  await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, offeringId: c.pkg });
  await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 8000, valueRials: 80 * B });
  assert.equal((await caught(async () => await committeeDecide(c.w.deps, c.committee, dealId, { decision: 'approve' })))?.message.includes('کمیته ریسک نیست'), true);
  await next(c, id);
  assert.equal((await caught(async () => await committeeDecide(c.w.deps, c.broker, dealId, { decision: 'approve' })))?.name, 'Forbidden');
  assert.match((await caught(async () => await committeeDecide(c.w.deps, c.committee, dealId, { decision: 'approve' })))!.message, /سقف اعتبار/);
  await committeeDecide(c.w.deps, c.committee, dealId, { decision: 'revise', conditions: 'سهم را ۷۰٪ کنید' });
  assert.equal((await getCase(c.w.deps, c.w.admin, id)).stageKey, 'structuring');
  await next(c, id);
  await committeeDecide(c.w.deps, c.committee, dealId, { decision: 'approve', conditions: 'ضمانت بانکی معادل ۱۰۰٪' });
  assert.match((await caught(async () => await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, kind: 'goods', title: 'x', valueRials: B })))!.message, /تأیید شده/);
  assert.match((await caught(async () => await removeLeg(c.w.deps, c.broker, (await getDealForCase(c.w.deps, c.broker, id)).legs[0]!.id)))!.message, /تأیید شده/);
});

test('contract: four eyes, shares locked on signing, guarantee required, frozen text, amendment as a new version', async () => {
  const c = await cast();
  const id = await barterCase(c);
  await next(c, id); await qualify(c, c.builder); await qualify(c, c.supplier); await next(c, id);
  const dealId = await createDeal(c.w.deps, c.broker, id);
  await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, offeringId: c.pkg });
  await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 8000, valueRials: 80 * B });
  assert.match((await caught(async () => await draftContract(c.w.deps, c.legal1, dealId)))!.message, /تأییدشده/);
  await next(c, id);
  await committeeDecide(c.w.deps, c.committee, dealId, { decision: 'approve' });
  await next(c, id);
  const gate = (await getCase(c.w.deps, c.w.admin, id)).gate.join(' ');
  assert.match(gate, /امضا نشده/);
  assert.match(gate, /قفل نشده/);
  assert.match(gate, /ضمانتی/);
  const k = await draftContract(c.w.deps, c.legal1, dealId);
  const body = (await c.w.deps.db.get<{ body: string }>('SELECT body FROM contracts WHERE id = ?', k))!.body;
  assert.match(body, /تأیید وکیل/);
  assert.match(body, /نصب و راه‌اندازی/);
  assert.match((await caught(async () => await signContract(c.w.deps, c.legal1, k)))!.message, /نفر دوم/);
  await signContract(c.w.deps, c.legal2, k);
  assert.equal((await c.w.deps.db.get<{ s: number }>("SELECT SUM(share_bp) s FROM asset_shares WHERE asset_id = ? AND status = 'provisional'", c.unit))!.s, 8000);
  await assert.rejects(async () => await c.w.deps.db.run("UPDATE contracts SET body = 'x' WHERE id = ?", k), /never rewritten/);
  await registerContract(c.w.deps, c.legal1, k, '۱۲۳۴۵');
  await addGuarantee(c.w.deps, c.finance1, dealId, { partyId: c.supplier, kind: 'promissory_note', amountRials: 80 * B });
  assert.deepEqual((await getCase(c.w.deps, c.w.admin, id)).gate.filter((g) => !g.includes('کار «')), []);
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
  assert.equal(await next(c, id), 'execution');
});

test('the same unit is never committed twice, even by two deals approved in parallel', async () => {
  const c = await cast();
  const first = await toExecution(c, { shareBp: 6000, unitValue: 60 * B });
  assert.ok(first.dealId);
  const s2 = await c.w.party(['supplier'], 'آسانسور البرز');
  const id2 = await openCase(c.w.deps, c.broker, { kind: 'barter', title: 'آسانسور', barterType: 'simple', parties: [{ partyId: c.builder, side: 'builder' }, { partyId: s2, side: 'supplier' }], ...requestOf(c) });
  await mandate(c, id2); await next(c, id2); await qualify(c, s2); await next(c, id2);
  const d2 = await createDeal(c.w.deps, c.broker, id2);
  assert.match((await caught(async () => await addLeg(c.w.deps, c.broker, d2, { fromPartyId: c.builder, toPartyId: s2, kind: 'asset_share', assetId: c.unit, shareBp: 5000, valueRials: 50 * B })))!.message, /۴۰ درصد/);
  await addLeg(c.w.deps, c.broker, d2, { fromPartyId: c.builder, toPartyId: s2, kind: 'asset_share', assetId: c.unit, shareBp: 4000, valueRials: 40 * B });
  // a third deal also drafted 40 % before the second was locked: only one of them can lock
  const s3 = await c.w.party(['supplier'], 'نمای آریا');
  const id3 = await openCase(c.w.deps, c.broker, { kind: 'barter', title: 'نما', barterType: 'simple', parties: [{ partyId: c.builder, side: 'builder' }, { partyId: s3, side: 'supplier' }], ...requestOf(c) });
  await mandate(c, id3); await next(c, id3); await qualify(c, s3); await next(c, id3);
  const d3 = await createDeal(c.w.deps, c.broker, id3);
  await addLeg(c.w.deps, c.broker, d3, { fromPartyId: c.builder, toPartyId: s3, kind: 'asset_share', assetId: c.unit, shareBp: 4000, valueRials: 40 * B });
  await c.w.deps.db.run("UPDATE deals SET status = 'approved' WHERE id IN (?, ?)", d2, d3); // both approved by the committee in parallel (shortcut for the test)
  await lockAssets(c.w.deps, c.broker, d2);
  assert.match((await caught(async () => await lockAssets(c.w.deps, c.broker, d3)))!.message, /کامل واگذار شده/);
  assert.equal((await c.w.deps.db.get<{ s: number }>("SELECT SUM(share_bp) s FROM asset_shares WHERE asset_id = ? AND status <> 'cancelled'", c.unit))!.s, 10000);
});

test('other assets than units: ready property and land can be bartered without a project', async () => {
  const c = await cast();
  const land = await createAsset(c.w.deps, c.w.admin, { ownerPartyId: c.builder, kind: 'land', title: 'زمین ۵۰۰ متری شهریار', uniqueId: 'L-1', areaM2: 500, baseValueRials: 80 * B });
  await valueProperty(c.w.deps, c.appraiser, { subjectType: 'asset', subjectId: land, valueRials: 80 * B, validUntil: '2099-01-01' });
  const id = await barterCase(c, 'simple');
  await toAgreement(c, id);
  const dealId = await createDeal(c.w.deps, c.broker, id);
  await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: land, valueRials: 80 * B });
  await addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, offeringId: c.pkg });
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

test('cash purchase: request for quotes, quotes split into goods and services, award builds the deal, then the normal contract', async () => {
  const c = await cast();
  const buyer = await c.w.party(['buyer', 'builder'], 'سازنده خریدار');
  const s2 = await c.w.party(['supplier'], 'تأسیسات دوم');
  const caseId = await openCase(c.w.deps, c.broker, { kind: 'purchase', title: 'خرید موتورخانه', parties: [{ partyId: buyer, side: 'buyer' }], experts: [c.broker.userId], needs: [{ title: 'موتورخانه', mode: 'cash' }] });
  assert.equal(await next(c, caseId), 'rfq');
  assert.match((await caught(async () => await next(c, caseId)))!.message, /استعلامی/);
  const rfq = await createRfq(c.w.deps, c.broker, caseId, { title: 'موتورخانه', items: [{ title: 'چیلر', lineKind: 'goods', quantity: 1 }, { title: 'نصب', lineKind: 'service', quantity: 1 }], supplierPartyIds: [c.supplier, s2] });
  await submitQuote(c.w.deps, c.broker, rfq, { supplierPartyId: c.supplier, goodsRials: 55 * B, servicesRials: 15 * B, deliveryDays: 40 });
  const supplierPortal = await c.w.portal(s2);
  await submitQuote(c.w.deps, supplierPortal, rfq, { goodsRials: 50 * B, servicesRials: 25 * B, deliveryDays: 20 });
  const outsider = await c.w.portal(await c.w.party(['supplier']));
  assert.equal((await caught(async () => await submitQuote(c.w.deps, outsider, rfq, { goodsRials: B, servicesRials: 0, deliveryDays: 5 })))?.name, 'NotFound');
  assert.equal((await getRfq(c.w.deps, supplierPortal, rfq)).quotes.length, 1, 'a supplier sees only its own quote');
  const view = await getRfq(c.w.deps, c.broker, rfq);
  assert.equal(view.quotes[0]!.supplierPartyId, c.supplier);
  assert.equal(view.quotes[0]!.cheapest, true);
  assert.equal(view.quotes[1]!.fastest, true);
  assert.equal(await next(c, caseId), 'award');
  assert.match((await caught(async () => await advanceStage(c.w.deps, c.broker, caseId)))!.message, /انتخاب نشده/);
  const dealId = (await awardQuote(c.w.deps, c.broker, rfq, view.quotes[0]!.id))!;
  const legs = (await getDealForCase(c.w.deps, c.broker, caseId)).legs;
  assert.deepEqual(legs.map((l) => [l.kind, l.valueRials]), [['goods', 55 * B], ['service', 15 * B], ['cash', 70 * B]]);
  assert.equal((await dealBalance(c.w.deps, dealId)).balanced, true);
  assert.equal(await next(c, caseId), 'contract');
  const k = await draftContract(c.w.deps, c.legal1, dealId);
  await signContract(c.w.deps, c.legal2, k);
  assert.equal(await next(c, caseId), 'execution', 'a purchase needs no guarantee');
});
