/**
 * Phase 2: qualification, deal structure and balance, packages split into goods and services, valuation, the committee,
 * contracts (four eyes, frozen text, amendments), guarantees, asset locking that never double-commits, the ledger, and cash purchasing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { B, barterCase, cast, next, qualify, toExecution } from './scenario.ts';
import { advanceStage, getCase, openCase } from '../src/domain/board/cases.ts';
import { currentScore, scoreParty, partyProfile } from '../src/domain/qualification/qualification.ts';
import { addGuarantee, addLeg, balanceDeal, committeeDecide, createDeal, dealBalance, getDealForCase, lockAssets, removeLeg } from '../src/domain/deals/deals.ts';
import { amendContract, draftContract, registerContract, signContract } from '../src/domain/contracts/contracts.ts';
import { postJournal, accountsSummary } from '../src/domain/ledger/ledger.ts';
import { createAsset } from '../src/domain/projects/projects.ts';
import { awardQuote, createRfq, getRfq, submitQuote } from '../src/domain/procurement/procurement.ts';

test('qualification: score, tier, limit, gate and skip', () => {
  const c = cast();
  const id = barterCase(c);
  next(c, id);
  assert.equal(next(c, id) === 'structuring', false, 'without scores the qualification stage is not skipped');
  assert.match(caught(() => next(c, id))!.message, /امتیاز اعتبارسنجی ندارد/);
  scoreParty(c.w.deps, c.risk, c.builder, { axes: { legal: 10, financial: 8, technical: 9, history: 10, project: 9 } });
  assert.equal(currentScore(c.w.deps, c.w.orgId, c.builder)!.tier, 'D');
  qualify(c, c.supplier);
  assert.match(caught(() => next(c, id))!.message, /رتبه D/);
  qualify(c, c.builder, 15);
  assert.equal(currentScore(c.w.deps, c.w.orgId, c.builder)!.tier, 'B');
  assert.equal(getCase(c.w.deps, c.w.admin, id).tasks.find((t) => t.key === 'score')!.state, 'done', 'the score task ticks itself when every party has a score');
  assert.equal(next(c, id), 'structuring');
  assert.equal(caught(() => scoreParty(c.w.deps, c.broker, c.builder, { axes: {} }))?.name, 'Forbidden');
  assert.match(caught(() => scoreParty(c.w.deps, c.risk, c.builder, { axes: { legal: 30 } }))!.message, /۰ تا ۲۰/);
  assert.equal(partyProfile(c.w.deps, c.w.admin, c.builder).cases.length, 1);
});

test('deal: a package becomes a goods leg and a service leg; balance adds the cash difference; the gate explains imbalance', () => {
  const c = cast();
  const id = barterCase(c);
  next(c, id); qualify(c, c.builder); qualify(c, c.supplier); next(c, id);
  const dealId = createDeal(c.w.deps, c.broker, id);
  const pkgLegs = addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, offeringId: c.pkg });
  assert.equal(pkgLegs.length, 2);
  const d1 = getDealForCase(c.w.deps, c.broker, id);
  assert.deepEqual(d1.legs.map((l) => l.kind).sort(), ['goods', 'service']);
  addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 10000, valueRials: 100 * B });
  assert.equal(dealBalance(c.w.deps, dealId).balanced, false);
  const msg = caught(() => next(c, id))!.message;
  assert.match(msg, /تراز نیست/);
  assert.match(msg, /تأسیسات پارس/);
  assert.equal(balanceDeal(c.w.deps, c.broker, dealId), 1);
  const cash = getDealForCase(c.w.deps, c.broker, id).legs.find((l) => l.autoBalance)!;
  assert.equal(cash.kind, 'cash');
  assert.equal(cash.fromPartyId, c.supplier);
  assert.equal(cash.valueRials, 20 * B);
  assert.equal(dealBalance(c.w.deps, dealId).balanced, true);
  assert.equal(balanceDeal(c.w.deps, c.broker, dealId), 1, 'balancing again replaces the old difference leg');
  assert.match(caught(() => addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 100, valueRials: B }))!.message, /کامل واگذار شده|آزاد است/);
  const outsider = c.w.party(['supplier']);
  assert.match(caught(() => addLeg(c.w.deps, c.broker, dealId, { fromPartyId: outsider, toPartyId: c.builder, kind: 'goods', title: 'x', valueRials: B }))!.message, /در پرونده نیست/);
});

test('committee: approve needs balance and a reason above the limit; revise sends back; deal freezes after approval', () => {
  const c = cast();
  const id = barterCase(c);
  next(c, id);
  qualify(c, c.builder);
  scoreParty(c.w.deps, c.risk, c.supplier, { axes: { legal: 13, financial: 13, technical: 13, history: 13, project: 13 }, limitRials: 50 * B });
  next(c, id);
  const dealId = createDeal(c.w.deps, c.broker, id);
  addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, offeringId: c.pkg });
  addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 8000, valueRials: 80 * B });
  assert.equal(caught(() => committeeDecide(c.w.deps, c.committee, dealId, { decision: 'approve' }))?.message.includes('کمیته ریسک نیست'), true);
  next(c, id);
  assert.equal(caught(() => committeeDecide(c.w.deps, c.broker, dealId, { decision: 'approve' }))?.name, 'Forbidden');
  assert.match(caught(() => committeeDecide(c.w.deps, c.committee, dealId, { decision: 'approve' }))!.message, /سقف اعتبار/);
  committeeDecide(c.w.deps, c.committee, dealId, { decision: 'revise', conditions: 'سهم را ۷۰٪ کنید' });
  assert.equal(getCase(c.w.deps, c.w.admin, id).stageKey, 'structuring');
  next(c, id);
  committeeDecide(c.w.deps, c.committee, dealId, { decision: 'approve', conditions: 'ضمانت بانکی معادل ۱۰۰٪' });
  assert.match(caught(() => addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, kind: 'goods', title: 'x', valueRials: B }))!.message, /تأیید شده/);
  assert.match(caught(() => removeLeg(c.w.deps, c.broker, getDealForCase(c.w.deps, c.broker, id).legs[0]!.id))!.message, /تأیید شده/);
});

test('contract: four eyes, shares locked on signing, guarantee required, frozen text, amendment as a new version', () => {
  const c = cast();
  const id = barterCase(c);
  next(c, id); qualify(c, c.builder); qualify(c, c.supplier); next(c, id);
  const dealId = createDeal(c.w.deps, c.broker, id);
  addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, offeringId: c.pkg });
  addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 8000, valueRials: 80 * B });
  assert.match(caught(() => draftContract(c.w.deps, c.legal1, dealId))!.message, /تأییدشده/);
  next(c, id);
  committeeDecide(c.w.deps, c.committee, dealId, { decision: 'approve' });
  next(c, id);
  const gate = getCase(c.w.deps, c.w.admin, id).gate.join(' ');
  assert.match(gate, /امضا نشده/);
  assert.match(gate, /قفل نشده/);
  assert.match(gate, /ضمانتی/);
  const k = draftContract(c.w.deps, c.legal1, dealId);
  const body = c.w.deps.db.get<{ body: string }>('SELECT body FROM contracts WHERE id = ?', k)!.body;
  assert.match(body, /تأیید وکیل/);
  assert.match(body, /نصب و راه‌اندازی/);
  assert.match(caught(() => signContract(c.w.deps, c.legal1, k))!.message, /نفر دوم/);
  signContract(c.w.deps, c.legal2, k);
  assert.equal(c.w.deps.db.get<{ s: number }>("SELECT SUM(share_bp) s FROM asset_shares WHERE asset_id = ? AND status = 'provisional'", c.unit)!.s, 8000);
  assert.throws(() => c.w.deps.db.run("UPDATE contracts SET body = 'x' WHERE id = ?", k), /never rewritten/);
  registerContract(c.w.deps, c.legal1, k, '۱۲۳۴۵');
  addGuarantee(c.w.deps, c.finance1, dealId, { partyId: c.supplier, kind: 'promissory_note', amountRials: 80 * B });
  assert.deepEqual(getCase(c.w.deps, c.w.admin, id).gate.filter((g) => !g.includes('کار «')), []);
  const k2 = amendContract(c.w.deps, c.legal1, k, 'تغییر سررسید');
  signContract(c.w.deps, c.legal2, k2);
  const rows = c.w.deps.db.all<{ id: number; status: string }>('SELECT id, status FROM contracts WHERE deal_id = ? ORDER BY version', dealId);
  assert.deepEqual(rows.map((r) => r.status), ['void', 'signed']);
  assert.equal(next(c, id), 'execution');
});

test('the same unit is never committed twice, even by two deals approved in parallel', () => {
  const c = cast();
  const first = toExecution(c, { shareBp: 6000, unitValue: 60 * B });
  assert.ok(first.dealId);
  const s2 = c.w.party(['supplier'], 'آسانسور البرز');
  const id2 = openCase(c.w.deps, c.broker, { kind: 'barter', title: 'آسانسور', barterType: 'simple', parties: [{ partyId: c.builder, side: 'builder' }, { partyId: s2, side: 'supplier' }] });
  const d2 = createDeal(c.w.deps, c.broker, id2);
  assert.match(caught(() => addLeg(c.w.deps, c.broker, d2, { fromPartyId: c.builder, toPartyId: s2, kind: 'asset_share', assetId: c.unit, shareBp: 5000, valueRials: 50 * B }))!.message, /۴۰ درصد/);
  addLeg(c.w.deps, c.broker, d2, { fromPartyId: c.builder, toPartyId: s2, kind: 'asset_share', assetId: c.unit, shareBp: 4000, valueRials: 40 * B });
  // a third deal also drafted 40 % before the second was locked: only one of them can lock
  const s3 = c.w.party(['supplier'], 'نمای آریا');
  const id3 = openCase(c.w.deps, c.broker, { kind: 'barter', title: 'نما', barterType: 'simple', parties: [{ partyId: c.builder, side: 'builder' }, { partyId: s3, side: 'supplier' }] });
  const d3 = createDeal(c.w.deps, c.broker, id3);
  addLeg(c.w.deps, c.broker, d3, { fromPartyId: c.builder, toPartyId: s3, kind: 'asset_share', assetId: c.unit, shareBp: 4000, valueRials: 40 * B });
  c.w.deps.db.run("UPDATE deals SET status = 'approved' WHERE id IN (?, ?)", d2, d3); // both approved by the committee in parallel (shortcut for the test)
  lockAssets(c.w.deps, c.broker, d2);
  assert.match(caught(() => lockAssets(c.w.deps, c.broker, d3))!.message, /کامل واگذار شده/);
  assert.equal(c.w.deps.db.get<{ s: number }>("SELECT SUM(share_bp) s FROM asset_shares WHERE asset_id = ? AND status <> 'cancelled'", c.unit)!.s, 10000);
});

test('other assets than units: ready property and land can be bartered without a project', () => {
  const c = cast();
  const land = createAsset(c.w.deps, c.w.admin, { ownerPartyId: c.builder, kind: 'land', title: 'زمین ۵۰۰ متری شهریار', uniqueId: 'L-1', areaM2: 500, baseValueRials: 80 * B });
  const id = barterCase(c, 'simple');
  const dealId = createDeal(c.w.deps, c.broker, id);
  addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: land, valueRials: 80 * B });
  addLeg(c.w.deps, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, offeringId: c.pkg });
  assert.equal(dealBalance(c.w.deps, dealId).balanced, true);
});

test('ledger: journals must balance, are written once per ref, and can never be edited', () => {
  const c = cast();
  assert.throws(() => postJournal(c.w.deps, c.w.admin, { orgId: c.w.orgId, kind: 'x', memo: 'x', lines: [{ account: 'pool', amount: 5 }, { account: `party:${c.builder}`, amount: -4 }] }), /does not balance/);
  const a = postJournal(c.w.deps, c.w.admin, { orgId: c.w.orgId, kind: 'x', memo: 'x', ref: 'r1', lines: [{ account: 'pool', amount: 5 }, { account: `party:${c.builder}`, amount: -5 }] });
  const b = postJournal(c.w.deps, c.w.admin, { orgId: c.w.orgId, kind: 'x', memo: 'x', ref: 'r1', lines: [{ account: 'pool', amount: 5 }, { account: `party:${c.builder}`, amount: -5 }] });
  assert.equal(a, b);
  assert.throws(() => c.w.deps.db.run('UPDATE postings SET amount_rials = 0'), /append-only/);
  assert.throws(() => c.w.deps.db.run('DELETE FROM journals'), /append-only/);
  assert.equal(accountsSummary(c.w.deps, c.finance1).balanced, true);
  assert.equal(caught(() => accountsSummary(c.w.deps, c.broker))?.name, 'Forbidden');
});

test('cash purchase: request for quotes, quotes split into goods and services, award builds the deal, then the normal contract', () => {
  const c = cast();
  const buyer = c.w.party(['buyer', 'builder'], 'سازنده خریدار');
  const s2 = c.w.party(['supplier'], 'تأسیسات دوم');
  const caseId = openCase(c.w.deps, c.broker, { kind: 'purchase', title: 'خرید موتورخانه', parties: [{ partyId: buyer, side: 'buyer' }] });
  assert.equal(next(c, caseId), 'rfq');
  assert.match(caught(() => next(c, caseId))!.message, /استعلامی/);
  const rfq = createRfq(c.w.deps, c.broker, caseId, { title: 'موتورخانه', items: [{ title: 'چیلر', lineKind: 'goods', quantity: 1 }, { title: 'نصب', lineKind: 'service', quantity: 1 }], supplierPartyIds: [c.supplier, s2] });
  submitQuote(c.w.deps, c.broker, rfq, { supplierPartyId: c.supplier, goodsRials: 55 * B, servicesRials: 15 * B, deliveryDays: 40 });
  const supplierPortal = c.w.portal(s2);
  submitQuote(c.w.deps, supplierPortal, rfq, { goodsRials: 50 * B, servicesRials: 25 * B, deliveryDays: 20 });
  const outsider = c.w.portal(c.w.party(['supplier']));
  assert.equal(caught(() => submitQuote(c.w.deps, outsider, rfq, { goodsRials: B, servicesRials: 0, deliveryDays: 5 }))?.name, 'NotFound');
  assert.equal(getRfq(c.w.deps, supplierPortal, rfq).quotes.length, 1, 'a supplier sees only its own quote');
  const view = getRfq(c.w.deps, c.broker, rfq);
  assert.equal(view.quotes[0]!.supplierPartyId, c.supplier);
  assert.equal(view.quotes[0]!.cheapest, true);
  assert.equal(view.quotes[1]!.fastest, true);
  assert.equal(next(c, caseId), 'award');
  assert.match(caught(() => advanceStage(c.w.deps, c.broker, caseId))!.message, /انتخاب نشده/);
  const dealId = awardQuote(c.w.deps, c.broker, rfq, view.quotes[0]!.id);
  const legs = getDealForCase(c.w.deps, c.broker, caseId).legs;
  assert.deepEqual(legs.map((l) => [l.kind, l.valueRials]), [['goods', 55 * B], ['service', 15 * B], ['cash', 70 * B]]);
  assert.equal(dealBalance(c.w.deps, dealId).balanced, true);
  assert.equal(next(c, caseId), 'contract');
  const k = draftContract(c.w.deps, c.legal1, dealId);
  signContract(c.w.deps, c.legal2, k);
  assert.equal(next(c, caseId), 'execution', 'a purchase needs no guarantee');
});
