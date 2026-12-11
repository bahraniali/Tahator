/**
 * Phase 3: obligations from legs, evidence with offline de-duplication, four-eyes review, staged release of the share,
 * retention, the handover and settlement gates, a zero ledger at the end, health colours and deadline alerts through Bale.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { B, cast, next, toExecution } from './scenario.ts';
import type { Cast } from './scenario.ts';
import { getCaseRow } from '../src/domain/board/cases.ts';
import { getDealForCase, releaseGuarantee } from '../src/domain/deals/deals.ts';
import { health, myInspections, obligationAlerts, obligationsForCase, releaseRetention, reviewObligation, submitEvidence } from '../src/domain/execution/obligations.ts';
import { storeDocument } from '../src/domain/documents/documents.ts';
import { dealBalances, accountsSummary } from '../src/domain/ledger/ledger.ts';
import { todayInbox } from '../src/domain/board/inbox.ts';
import { tick } from '../src/worker/worker.ts';
import { summary } from '../src/domain/reports/reports.ts';

const key = () => crypto.randomUUID();

async function accept(c: Cast, oblId: number, sender: typeof c.inspector1, reviewer: typeof c.inspector1) {
  await submitEvidence(c.w.deps, sender, oblId, { clientKey: key(), note: 'تحویل شد' });
  await reviewObligation(c.w.deps, reviewer, oblId, { decision: 'accept' });
}

test('a barter from execution to closing: obligations, staged release, retention, handover, zero ledger', async () => {
  const c = await cast();
  const { caseId, dealId } = await toExecution(c);
  const list = (await obligationsForCase(c.w.deps, c.broker, caseId)).obligations;
  assert.deepEqual(list.map((o) => o.kind).sort(), ['deliver_goods', 'payment', 'perform_service', 'transfer']);
  const goods = list.find((o) => o.kind === 'deliver_goods')!;
  const service = list.find((o) => o.kind === 'perform_service')!;
  const cash = list.find((o) => o.kind === 'payment')!;
  const transfer = list.find((o) => o.kind === 'transfer')!;
  assert.equal(service.retentionBp, 1000);
  assert.equal(cash.approverRole, 'finance');

  // offline phone sends the same evidence twice: recorded once
  const doc = await storeDocument(c.w.deps, c.inspector1, { type: 'obligation', id: goods.id }, { name: 'chiller.jpg', mime: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]) });
  const k = key();
  const e1 = await submitEvidence(c.w.deps, c.inspector1, goods.id, { clientKey: k, documentId: doc, lat: 35.7, lng: 51.4, takenAt: '2026-12-07T07:55:00Z' });
  const e2 = await submitEvidence(c.w.deps, c.inspector1, goods.id, { clientKey: k, documentId: doc });
  assert.equal(e1.id, e2.id);
  assert.equal(e2.duplicate, true);
  assert.equal((await myInspections(c.w.deps, c.inspector2)).filter((o) => o.canReview).length, 1);
  assert.ok((await todayInbox(c.w.deps, c.inspector2)).some((i) => i.kind === 'review'));
  assert.match((await caught(async () => await reviewObligation(c.w.deps, c.inspector1, goods.id, { decision: 'accept' })))!.message, /نفر دوم/);
  assert.equal((await caught(async () => await reviewObligation(c.w.deps, c.legal1, goods.id, { decision: 'accept' })))?.name, 'Forbidden');
  assert.match((await caught(async () => await reviewObligation(c.w.deps, c.inspector2, goods.id, { decision: 'reject' })))!.message, /چه چیزی کم است/);
  await reviewObligation(c.w.deps, c.inspector2, goods.id, { decision: 'reject', note: 'پلاک چیلر در عکس نیست' });
  assert.equal((await obligationsForCase(c.w.deps, c.broker, caseId)).obligations.find((o) => o.id === goods.id)!.health, 'red');
  await submitEvidence(c.w.deps, c.inspector1, goods.id, { clientKey: key(), note: 'عکس پلاک' });
  await reviewObligation(c.w.deps, c.inspector2, goods.id, { decision: 'accept' });

  // the supplier has delivered 60 of its 100 (goods 60, service 20, cash 20): its provisional share is released 60 %
  let share = (await getDealForCase(c.w.deps, c.broker, caseId)).shares[0]!;
  assert.equal(share.releasedBp, 6000);
  await accept(c, service.id, c.inspector1, c.inspector2);
  share = (await getDealForCase(c.w.deps, c.broker, caseId)).shares[0]!;
  assert.equal(share.releasedBp, 7800, '60 + 20 − 2 retention = 78 of 100');
  assert.match((await caught(async () => await next(c, caseId)))!.message, /تأیید نشده/);
  await accept(c, cash.id, c.finance1, c.finance2);
  assert.match((await caught(async () => await next(c, caseId)))!.message, /انتقال سند/, 'execution and handover are one stage: the transfer is still open');
  await accept(c, transfer.id, c.legal1, c.legal2);
  share = (await getDealForCase(c.w.deps, c.broker, caseId)).shares[0]!;
  assert.equal(share.status, 'final');
  assert.equal((await c.w.deps.db.get<{ status: string }>('SELECT status FROM assets WHERE id = ?', c.unit))!.status, 'transferred');
  assert.equal((await getCaseRow(c.w.deps, caseId)).stage_key, 'settlement', 'the last accepted obligation moved the agreement on');
  const fees = await c.w.deps.db.q.selectFrom('journals').select('ref').where('kind', '=', 'brokerage_fee').orderBy('ref').execute();
  assert.deepEqual(fees.map((f) => f.ref), [`fee:${dealId}:${c.builder}`, `fee:${dealId}:${c.supplier}`].sort(), 'the fee is taken after delivery from both sides');
  assert.equal((await c.w.deps.db.get<{ s: number }>("SELECT SUM(amount_rials) s FROM postings WHERE account = 'platform:fees'"))!.s, 6 * B, '3 % of 100 from each side');
  for (const g of (await getDealForCase(c.w.deps, c.broker, caseId)).guarantees) await releaseGuarantee(c.w.deps, c.finance1, g.id);
  assert.match((await caught(async () => await next(c, caseId)))!.message, /دفتر کل/);
  assert.deepEqual((await dealBalances(c.w.deps, dealId)).map((b) => b.account), [`retention:${c.supplier}`, `party:${c.supplier}`].sort());
  assert.equal(await releaseRetention(c.w.deps, c.finance1, dealId), 2 * B);
  assert.deepEqual(await dealBalances(c.w.deps, dealId), []);
  assert.equal(await next(c, caseId), 'closed');
  assert.equal((await c.w.deps.db.get<{ status: string }>('SELECT status FROM deals WHERE id = ?', dealId))!.status, 'settled');
  assert.equal((await accountsSummary(c.w.deps, c.finance1)).balanced, true);
  const ob = (await summary(c.w.deps, c.w.admin)).obligations;
  assert.equal(ob.accepted, 4);
  assert.equal(ob.accepted + ob.green + ob.yellow + ob.red, ob.total, "the bar parts add up: accepted work is not also counted as on time");
});

test('health colours and deadline alerts at 7, 3 and 1 days and late, once each, through the Bale queue', async () => {
  const c = await cast();
  const supplierUser = await c.w.portal(c.supplier);
  await c.w.deps.db.run("UPDATE users SET bale_chat_id = '123456' WHERE id = ?", supplierUser.userId);
  const { caseId } = await toExecution(c);
  await c.w.deps.db.run("UPDATE obligations SET due_day = '2026-12-20'");
  const t = '2026-12-07';
  assert.equal(health({ state: 'open', due_day: '2026-12-20', paused: 0 }, t), 'yellow');
  assert.equal(health({ state: 'open', due_day: '2027-02-20', paused: 0 }, t), 'green');
  assert.equal(health({ state: 'open', due_day: '2026-12-01', paused: 0 }, t), 'red');
  assert.equal(health({ state: 'accepted', due_day: '2026-12-01', paused: 0 }, t), 'green');
  assert.equal(await obligationAlerts(c.w.deps), 0, 'nothing 13 days ahead');
  await c.w.deps.db.run("UPDATE obligations SET due_day = '2026-12-14'");
  const n1 = await obligationAlerts(c.w.deps);
  assert.ok(n1 >= 3, '7 days before');
  assert.equal(await obligationAlerts(c.w.deps), 0, 'the same alert is never sent twice');
  c.w.clock.advanceDays(4);
  assert.ok((await obligationAlerts(c.w.deps)) >= 3, '3 days before');
  c.w.clock.advanceDays(2);
  assert.ok((await obligationAlerts(c.w.deps)) >= 3, '1 day before');
  c.w.clock.advanceDays(2);
  assert.ok((await obligationAlerts(c.w.deps)) >= 3, 'late');
  assert.equal(await obligationAlerts(c.w.deps), 0);
  assert.ok((await todayInbox(c.w.deps, c.broker)).some((i) => i.kind === 'late'));
  await tick(c.w.deps, 'test-worker');
  const toSupplier = c.w.notifier.sent.filter((m) => m.chatId === '123456');
  assert.ok(toSupplier.length >= 3, 'the supplier received the d7/d3/d1/late messages on Bale');
  assert.ok(toSupplier.every((m) => !/password|رمز/i.test(m.text)));
  assert.ok(caseId);
});

test('only the obligor or staff send evidence; a party never sees obligations of a case it is not in', async () => {
  const c = await cast();
  const { caseId } = await toExecution(c);
  const goods = (await obligationsForCase(c.w.deps, c.broker, caseId)).obligations.find((o) => o.kind === 'deliver_goods')!;
  const supplierUser = await c.w.portal(c.supplier);
  const builderUser = await c.w.portal(c.builder);
  const stranger = await c.w.portal(await c.w.party(['supplier']));
  assert.equal((await caught(async () => await submitEvidence(c.w.deps, builderUser, goods.id, { clientKey: key(), note: 'x' })))?.name, 'NotFound');
  assert.equal((await caught(async () => await submitEvidence(c.w.deps, stranger, goods.id, { clientKey: key(), note: 'x' })))?.name, 'NotFound');
  assert.equal((await caught(async () => await obligationsForCase(c.w.deps, stranger, caseId)))?.name, 'NotFound');
  await submitEvidence(c.w.deps, supplierUser, goods.id, { clientKey: key(), note: 'بارنامه پیوست شد' });
  await reviewObligation(c.w.deps, c.inspector1, goods.id, { decision: 'accept' });
  const seenByBuilder = (await obligationsForCase(c.w.deps, builderUser, caseId)).obligations;
  assert.ok(seenByBuilder.every((o) => o.obligorPartyId === c.builder || o.beneficiaryPartyId === c.builder));
});
