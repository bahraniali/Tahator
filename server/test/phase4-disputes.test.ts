/**
 * Phase 4: the dispute ladder, pause and freeze, repeat breach, the four outcomes with their ledger effects, the score penalty,
 * the evidence bundle and the owner's summary.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { B, cast, next, toExecution } from './scenario.ts';
import { getCaseRow } from '../src/domain/board/cases.ts';
import { getDealForCase, releaseGuarantee } from '../src/domain/deals/deals.ts';
import { obligationsForCase, releaseRetention, reviewObligation, submitEvidence } from '../src/domain/execution/obligations.ts';
import { closeDispute, disputeCandidates, escalate, evidenceBundle, listDisputes, openDispute, recordBreach, resolveDispute, showDispute } from '../src/domain/disputes/disputes.ts';
import { currentScore } from '../src/domain/qualification/qualification.ts';
import { dealBalances } from '../src/domain/ledger/ledger.ts';
import { summary } from '../src/domain/reports/reports.ts';
import { todayInbox } from '../src/domain/board/inbox.ts';

const key = () => crypto.randomUUID();

async function setup() {
  const c = await cast();
  const r = await toExecution(c);
  const obl = (await obligationsForCase(c.w.deps, c.broker, r.caseId)).obligations;
  return { c, ...r, goods: obl.find((o) => o.kind === 'deliver_goods')!, service: obl.find((o) => o.kind === 'perform_service')!, cash: obl.find((o) => o.kind === 'payment')!, transfer: obl.find((o) => o.kind === 'transfer')! };
}

test('opening a dispute pauses the obligation, freezes the share, marks the case; the ladder has due days; a repeat breach jumps a step', async () => {
  const { c, caseId, goods } = await setup();
  const builderUser = await c.w.portal(c.builder);
  const id = await openDispute(c.w.deps, builderUser, goods.id, { summary: 'چیلر با مشخصات قرارداد نمی‌خواند' });
  const d = await showDispute(c.w.deps, c.legal1, id);
  assert.equal(d.step, 1);
  assert.equal(d.stepDueDay, '2026-12-14');
  assert.equal(d.againstPartyId, c.supplier);
  assert.equal(!!(await getCaseRow(c.w.deps, caseId)).disputed, true);
  assert.equal((await getDealForCase(c.w.deps, c.broker, caseId)).shares[0]!.status, 'blocked');
  assert.match((await caught(async () => await submitEvidence(c.w.deps, c.inspector1, goods.id, { clientKey: key(), note: 'x' })))!.message, /اختلاف/);
  assert.match((await caught(async () => await openDispute(c.w.deps, c.legal1, goods.id, { summary: 'دوباره' })))!.message, /اختلاف باز/);
  assert.ok((await todayInbox(c.w.deps, c.legal1)).some((i) => i.kind === 'dispute'));
  assert.match((await caught(async () => await escalate(c.w.deps, c.legal1, id, '')))!.message, /بنویسید/);
  assert.equal(await escalate(c.w.deps, c.legal1, id, 'اخطار بی‌پاسخ ماند'), 2);
  assert.equal(await recordBreach(c.w.deps, c.legal1, id, 'دوباره کالای ناقص فرستاد'), 3);
  assert.equal((await showDispute(c.w.deps, c.legal1, id)).breachCount, 2);
  assert.equal((await caught(async () => await escalate(c.w.deps, c.broker, id, 'x')))?.name, 'Forbidden');
  const stranger = await c.w.portal(await c.w.party(['supplier']));
  assert.equal((await caught(async () => await showDispute(c.w.deps, stranger, id)))?.name, 'NotFound');
  assert.equal((await listDisputes(c.w.deps, c.legal1)).length, 1);
  assert.equal((await summary(c.w.deps, c.w.admin)).disputes[0]!.step, 3);
});

test('settlement outcome: corrective obligation, new due day, penalty; the dispute closes only after the fix is accepted', async () => {
  const { c, caseId, goods } = await setup();
  const before = (await currentScore(c.w.deps, c.supplier))!.score;
  const id = await openDispute(c.w.deps, c.legal1, goods.id, { summary: 'تأخیر تحویل' });
  await resolveDispute(c.w.deps, c.legal1, id, { outcome: 'settlement', note: 'تحویل تا دو هفته با تعویض پمپ', correctiveTitle: 'تعویض پمپ معیوب', newDueDay: '2026-12-21' });
  assert.equal((await currentScore(c.w.deps, c.supplier))!.score, before - 5);
  assert.equal(!!(await getCaseRow(c.w.deps, caseId)).disputed, false);
  const obl = (await obligationsForCase(c.w.deps, c.broker, caseId)).obligations;
  const corrective = obl.find((o) => o.kind === 'corrective')!;
  assert.equal(corrective.dueDay, '2026-12-21');
  assert.equal(obl.find((o) => o.id === goods.id)!.paused, false);
  assert.match((await caught(async () => await closeDispute(c.w.deps, c.legal1, id)))!.message, /اصلاحی/);
  await submitEvidence(c.w.deps, c.inspector1, corrective.id, { clientKey: key(), note: 'پمپ تعویض شد' });
  await reviewObligation(c.w.deps, c.inspector2, corrective.id, { decision: 'accept' });
  await closeDispute(c.w.deps, c.legal1, id);
  assert.equal((await showDispute(c.w.deps, c.legal1, id)).status, 'closed');
});

test('compensation after acceptance: value goes to suspense, comes back, an adjustment and a payment keep the deal at zero', async () => {
  const { c, caseId, dealId, goods, service, cash, transfer } = await setup();
  for (const [o, s, r] of [[goods, c.inspector1, c.inspector2], [service, c.inspector1, c.inspector2], [cash, c.finance1, c.finance2]] as const) {
    await submitEvidence(c.w.deps, s, o.id, { clientKey: key(), note: 'ok' });
    await reviewObligation(c.w.deps, r, o.id, { decision: 'accept' });
  }
  const id = await openDispute(c.w.deps, c.legal1, goods.id, { summary: 'نشتی در لوله‌کشی پس از تحویل' });
  assert.ok((await dealBalances(c.w.deps, dealId)).some((b) => b.account === `suspense:${id}` && b.rials === 60 * B));
  await resolveDispute(c.w.deps, c.legal1, id, { outcome: 'compensation', note: 'کارشناس ۵٪ خسارت تعیین کرد', compensationRials: 3 * B });
  assert.ok(!(await dealBalances(c.w.deps, dealId)).some((b) => b.account.startsWith('suspense:')));
  const pay = (await obligationsForCase(c.w.deps, c.broker, caseId)).obligations.find((o) => o.title.includes('جبران'))!;
  assert.equal(pay.valueRials, 3 * B);
  assert.equal(pay.obligorPartyId, c.supplier);
  await submitEvidence(c.w.deps, c.finance1, pay.id, { clientKey: key(), note: 'واریز شد' });
  await reviewObligation(c.w.deps, c.finance2, pay.id, { decision: 'accept' });
  await submitEvidence(c.w.deps, c.legal1, transfer.id, { clientKey: key(), note: 'سند' });
  await reviewObligation(c.w.deps, c.legal2, transfer.id, { decision: 'accept' }); // → settlement
  assert.equal((await getCaseRow(c.w.deps, caseId)).stage_key, 'settlement');
  for (const g of (await getDealForCase(c.w.deps, c.broker, caseId)).guarantees) await releaseGuarantee(c.w.deps, c.finance1, g.id);
  await releaseRetention(c.w.deps, c.finance1, dealId);
  assert.deepEqual(await dealBalances(c.w.deps, dealId), [], 'after compensation the deal still nets to zero');
  assert.equal(await next(c, caseId), 'closed');
});

test('replacement: the faulting supplier keeps what it earned, the rest of the share and the open work go to the new supplier', async () => {
  const { c, caseId, goods, service } = await setup();
  await submitEvidence(c.w.deps, c.inspector1, goods.id, { clientKey: key(), note: 'ok' });
  await reviewObligation(c.w.deps, c.inspector2, goods.id, { decision: 'accept' });
  const newcomer = await c.w.party(['service_provider'], 'نصاب جایگزین');
  const id = await openDispute(c.w.deps, c.legal1, service.id, { summary: 'نصب را رها کرد' });
  await resolveDispute(c.w.deps, c.legal1, id, { outcome: 'replacement', note: 'نصب با پیمانکار جایگزین', replacementPartyId: newcomer });
  const shares = (await getDealForCase(c.w.deps, c.broker, caseId)).shares.filter((s) => s.status !== 'cancelled');
  const old = shares.find((s) => s.partyId === c.supplier)!;
  const fresh = shares.find((s) => s.partyId === newcomer)!;
  assert.equal(old.shareBp + fresh.shareBp, 10000);
  assert.equal(old.shareBp, 6000, 'the old supplier keeps the 60 % it earned with the goods');
  const svc = (await obligationsForCase(c.w.deps, c.broker, caseId)).obligations.find((o) => o.id === service.id)!;
  assert.equal(svc.obligorPartyId, newcomer);
  assert.ok((await obligationsForCase(c.w.deps, c.broker, caseId)).obligations.some((o) => o.kind === 'transfer' && o.beneficiaryPartyId === c.supplier && o.valueRials === 60 * B));
  assert.ok((await currentScore(c.w.deps, c.supplier))!.penalty >= 15);
});

test('termination: unearned shares return, the faulting party\'s guarantee is seized, the case is cancelled, an evidence bundle can be printed', async () => {
  const { c, caseId, dealId, goods } = await setup();
  const id = await openDispute(c.w.deps, c.legal1, goods.id, { summary: 'هیچ کالایی تحویل نشد' });
  for (const n of ['اخطار', 'میانجی', 'کارشناس']) await escalate(c.w.deps, c.legal1, id, n);
  const html = await evidenceBundle(c.w.deps, c.legal1, id);
  assert.match(html, /SHA-256/);
  assert.match(html, /موتورخانه/);
  assert.ok(!html.includes('<script'));
  await resolveDispute(c.w.deps, c.legal1, id, { outcome: 'termination', note: 'رأی داور: فسخ' });
  assert.equal((await getCaseRow(c.w.deps, caseId)).status, 'cancelled');
  assert.equal((await c.w.deps.db.get<{ status: string }>('SELECT status FROM assets WHERE id = ?', c.unit))!.status, 'free');
  assert.equal((await c.w.deps.db.get<{ status: string }>('SELECT status FROM guarantees WHERE deal_id = ?', dealId))!.status, 'seized');
  assert.equal((await currentScore(c.w.deps, c.supplier))!.tier, 'B', '90 − 25 = 65');
});

test('staff record a dispute by hand from a call: the candidates list, the channel in the event, the obligation leaves the list; a party objects from the portal', async () => {
  const { c, goods, service } = await setup();
  assert.equal((await caught(async () => await disputeCandidates(c.w.deps, c.inspector1)))!.name, 'Forbidden');
  const before = await disputeCandidates(c.w.deps, c.legal1);
  assert.ok(before.some((o) => o.id === goods.id && o.obligorName && o.caseNumber));
  assert.match((await caught(async () => await openDispute(c.w.deps, c.legal1, goods.id, { summary: 'x', channel: 'portal' })))!.message, /راه رسیدن خبر/);
  const id = await openDispute(c.w.deps, c.legal1, goods.id, { summary: 'سازنده تلفنی گفت چیلر نرسیده', channel: 'phone' });
  assert.match((await showDispute(c.w.deps, c.legal1, id)).events[0]!.text, /ثبت دستی \(از راه تماس تلفنی\)/);
  assert.ok(!(await disputeCandidates(c.w.deps, c.legal1)).some((o) => o.id === goods.id));
  const supplierUser = await c.w.portal(c.supplier);
  const id2 = await openDispute(c.w.deps, supplierUser, service.id, { summary: 'کارگاه آماده نبود' });
  assert.match((await showDispute(c.w.deps, c.legal1, id2)).events[0]!.text, /اعتراض طرف از پرتال/);
});
