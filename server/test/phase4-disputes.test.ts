/**
 * Phase 4: the dispute ladder, pause and freeze, repeat breach, the four outcomes with their ledger effects, the score penalty,
 * the evidence bundle and the owner's summary.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { B, cast, next, toExecution } from './scenario.ts';
import { getCase } from '../src/domain/board/cases.ts';
import { getDealForCase, releaseGuarantee } from '../src/domain/deals/deals.ts';
import { obligationsForCase, releaseRetention, reviewObligation, submitEvidence } from '../src/domain/execution/obligations.ts';
import { closeDispute, escalate, evidenceBundle, listDisputes, openDispute, recordBreach, resolveDispute, showDispute } from '../src/domain/disputes/disputes.ts';
import { currentScore } from '../src/domain/qualification/qualification.ts';
import { dealBalances } from '../src/domain/ledger/ledger.ts';
import { summary } from '../src/domain/reports/reports.ts';
import { todayInbox } from '../src/domain/board/inbox.ts';

const key = () => crypto.randomUUID();

function setup() {
  const c = cast();
  const r = toExecution(c);
  const obl = obligationsForCase(c.w.deps, c.broker, r.caseId).obligations;
  return { c, ...r, goods: obl.find((o) => o.kind === 'deliver_goods')!, service: obl.find((o) => o.kind === 'perform_service')!, cash: obl.find((o) => o.kind === 'payment')!, transfer: obl.find((o) => o.kind === 'transfer')! };
}

test('opening a dispute pauses the obligation, freezes the share, marks the case; the ladder has due days; a repeat breach jumps a step', () => {
  const { c, caseId, goods } = setup();
  const builderUser = c.w.portal(c.builder);
  const id = openDispute(c.w.deps, builderUser, goods.id, { summary: 'چیلر با مشخصات قرارداد نمی‌خواند' });
  const d = showDispute(c.w.deps, c.legal1, id);
  assert.equal(d.step, 1);
  assert.equal(d.stepDueDay, '2026-12-14');
  assert.equal(d.againstPartyId, c.supplier);
  assert.equal(getCase(c.w.deps, c.w.admin, caseId).disputed, true);
  assert.equal(getDealForCase(c.w.deps, c.broker, caseId).shares[0]!.status, 'blocked');
  assert.match(caught(() => submitEvidence(c.w.deps, c.inspector1, goods.id, { clientKey: key(), note: 'x' }))!.message, /اختلاف/);
  assert.match(caught(() => openDispute(c.w.deps, c.legal1, goods.id, { summary: 'دوباره' }))!.message, /اختلاف باز/);
  assert.ok(todayInbox(c.w.deps, c.legal1).some((i) => i.kind === 'dispute'));
  assert.match(caught(() => escalate(c.w.deps, c.legal1, id, ''))!.message, /بنویسید/);
  assert.equal(escalate(c.w.deps, c.legal1, id, 'اخطار بی‌پاسخ ماند'), 2);
  assert.equal(recordBreach(c.w.deps, c.legal1, id, 'دوباره کالای ناقص فرستاد'), 3);
  assert.equal(showDispute(c.w.deps, c.legal1, id).breachCount, 2);
  assert.equal(caught(() => escalate(c.w.deps, c.broker, id, 'x'))?.name, 'Forbidden');
  const stranger = c.w.portal(c.w.party(['supplier']));
  assert.equal(caught(() => showDispute(c.w.deps, stranger, id))?.name, 'NotFound');
  assert.equal(listDisputes(c.w.deps, c.legal1).length, 1);
  assert.equal(summary(c.w.deps, c.w.admin).disputes[0]!.step, 3);
});

test('settlement outcome: corrective obligation, new due day, penalty; the dispute closes only after the fix is accepted', () => {
  const { c, caseId, goods } = setup();
  const before = currentScore(c.w.deps, c.w.orgId, c.supplier)!.score;
  const id = openDispute(c.w.deps, c.legal1, goods.id, { summary: 'تأخیر تحویل' });
  resolveDispute(c.w.deps, c.legal1, id, { outcome: 'settlement', note: 'تحویل تا دو هفته با تعویض پمپ', correctiveTitle: 'تعویض پمپ معیوب', newDueDay: '2026-12-21' });
  assert.equal(currentScore(c.w.deps, c.w.orgId, c.supplier)!.score, before - 5);
  assert.equal(getCase(c.w.deps, c.w.admin, caseId).disputed, false);
  const obl = obligationsForCase(c.w.deps, c.broker, caseId).obligations;
  const corrective = obl.find((o) => o.kind === 'corrective')!;
  assert.equal(corrective.dueDay, '2026-12-21');
  assert.equal(obl.find((o) => o.id === goods.id)!.paused, false);
  assert.match(caught(() => closeDispute(c.w.deps, c.legal1, id))!.message, /اصلاحی/);
  submitEvidence(c.w.deps, c.inspector1, corrective.id, { clientKey: key(), note: 'پمپ تعویض شد' });
  reviewObligation(c.w.deps, c.inspector2, corrective.id, { decision: 'accept' });
  closeDispute(c.w.deps, c.legal1, id);
  assert.equal(showDispute(c.w.deps, c.legal1, id).status, 'closed');
});

test('compensation after acceptance: value goes to suspense, comes back, an adjustment and a payment keep the deal at zero', () => {
  const { c, caseId, dealId, goods, service, cash, transfer } = setup();
  for (const [o, s, r] of [[goods, c.inspector1, c.inspector2], [service, c.inspector1, c.inspector2], [cash, c.finance1, c.finance2]] as const) {
    submitEvidence(c.w.deps, s, o.id, { clientKey: key(), note: 'ok' });
    reviewObligation(c.w.deps, r, o.id, { decision: 'accept' });
  }
  const id = openDispute(c.w.deps, c.legal1, goods.id, { summary: 'نشتی در لوله‌کشی پس از تحویل' });
  assert.ok(dealBalances(c.w.deps, c.w.orgId, dealId).some((b) => b.account === `suspense:${id}` && b.rials === 60 * B));
  resolveDispute(c.w.deps, c.legal1, id, { outcome: 'compensation', note: 'کارشناس ۵٪ خسارت تعیین کرد', compensationRials: 3 * B });
  assert.ok(!dealBalances(c.w.deps, c.w.orgId, dealId).some((b) => b.account.startsWith('suspense:')));
  const pay = obligationsForCase(c.w.deps, c.broker, caseId).obligations.find((o) => o.title.includes('جبران'))!;
  assert.equal(pay.valueRials, 3 * B);
  assert.equal(pay.obligorPartyId, c.supplier);
  submitEvidence(c.w.deps, c.finance1, pay.id, { clientKey: key(), note: 'واریز شد' });
  reviewObligation(c.w.deps, c.finance2, pay.id, { decision: 'accept' });
  submitEvidence(c.w.deps, c.legal1, transfer.id, { clientKey: key(), note: 'سند' });
  reviewObligation(c.w.deps, c.legal2, transfer.id, { decision: 'accept' });
  next(c, caseId); // → handover
  for (const g of getDealForCase(c.w.deps, c.broker, caseId).guarantees) releaseGuarantee(c.w.deps, c.finance1, g.id);
  next(c, caseId); // → settlement
  releaseRetention(c.w.deps, c.finance1, dealId);
  assert.deepEqual(dealBalances(c.w.deps, c.w.orgId, dealId), [], 'after compensation the deal still nets to zero');
  assert.equal(next(c, caseId), 'closed');
});

test('replacement: the faulting supplier keeps what it earned, the rest of the share and the open work go to the new supplier', () => {
  const { c, caseId, goods, service } = setup();
  submitEvidence(c.w.deps, c.inspector1, goods.id, { clientKey: key(), note: 'ok' });
  reviewObligation(c.w.deps, c.inspector2, goods.id, { decision: 'accept' });
  const newcomer = c.w.party(['service_provider'], 'نصاب جایگزین');
  const id = openDispute(c.w.deps, c.legal1, service.id, { summary: 'نصب را رها کرد' });
  resolveDispute(c.w.deps, c.legal1, id, { outcome: 'replacement', note: 'نصب با پیمانکار جایگزین', replacementPartyId: newcomer });
  const shares = getDealForCase(c.w.deps, c.broker, caseId).shares.filter((s) => s.status !== 'cancelled');
  const old = shares.find((s) => s.partyId === c.supplier)!;
  const fresh = shares.find((s) => s.partyId === newcomer)!;
  assert.equal(old.shareBp + fresh.shareBp, 10000);
  assert.equal(old.shareBp, 6000, 'the old supplier keeps the 60 % it earned with the goods');
  const svc = obligationsForCase(c.w.deps, c.broker, caseId).obligations.find((o) => o.id === service.id)!;
  assert.equal(svc.obligorPartyId, newcomer);
  assert.ok(obligationsForCase(c.w.deps, c.broker, caseId).obligations.some((o) => o.kind === 'transfer' && o.beneficiaryPartyId === c.supplier && o.valueRials === 60 * B));
  assert.ok(currentScore(c.w.deps, c.w.orgId, c.supplier)!.penalty >= 15);
});

test('termination: unearned shares return, the faulting party\'s guarantee is seized, the case is cancelled, an evidence bundle can be printed', () => {
  const { c, caseId, dealId, goods } = setup();
  const id = openDispute(c.w.deps, c.legal1, goods.id, { summary: 'هیچ کالایی تحویل نشد' });
  for (const n of ['اخطار', 'میانجی', 'کارشناس']) escalate(c.w.deps, c.legal1, id, n);
  const html = evidenceBundle(c.w.deps, c.legal1, id);
  assert.match(html, /SHA-256/);
  assert.match(html, /چیلر/);
  assert.ok(!html.includes('<script'));
  resolveDispute(c.w.deps, c.legal1, id, { outcome: 'termination', note: 'رأی داور: فسخ' });
  assert.equal(getCase(c.w.deps, c.w.admin, caseId).status, 'cancelled');
  assert.equal(c.w.deps.db.get<{ status: string }>('SELECT status FROM assets WHERE id = ?', c.unit)!.status, 'free');
  assert.equal(c.w.deps.db.get<{ status: string }>('SELECT status FROM guarantees WHERE deal_id = ?', dealId)!.status, 'seized');
  assert.equal(currentScore(c.w.deps, c.w.orgId, c.supplier)!.tier, 'B', '90 − 25 = 65');
});
