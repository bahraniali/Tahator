/**
 * Two-sided monitoring: the receiver confirms receipt, the giver reports progress, a health score, the monthly report (a party sees only
 * its own obligations) and the monthly notice once per case and month.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { cast, toExecution } from './scenario.ts';
import { caseHealth, confirmReceipt, healthScore, monthlyReport, monthlyReportNotices, monthRange, reportProgress } from '../src/domain/execution/monitoring.ts';

test('the health score: on time 1, late accepted 0.7, near due 0.8, late 0, paused 0.3, minus 10 per open dispute', () => {
  const t = '2026-12-07';
  assert.equal(healthScore([], t), null);
  assert.equal(healthScore([{ state: 'accepted', due_day: '2026-12-10', accepted_at: '2026-12-05T10:00:00Z', paused: 0 }], t), 100);
  assert.equal(healthScore([{ state: 'accepted', due_day: '2026-12-01', accepted_at: '2026-12-05T10:00:00Z', paused: 0 }], t), 70);
  assert.equal(healthScore([{ state: 'open', due_day: '2026-12-10', accepted_at: null, paused: 0 }, { state: 'open', due_day: '2026-12-01', accepted_at: null, paused: 0 }], t), 40);
  assert.equal(healthScore([{ state: 'open', due_day: '2027-12-10', accepted_at: null, paused: 1 }], t, 1), 20);
  assert.equal(healthScore([{ state: 'open', due_day: '2026-12-01', accepted_at: null, paused: 0 }], t, 3), 0);
  assert.deepEqual(monthRange('1405-09'), { from: '2026-11-22', to: '2026-12-21', name: 'آذر ۱۴۰۵' });
});

test('only the receiver confirms receipt; only the giver reports progress; the report and the score follow', async () => {
  const c = await cast();
  const { caseId } = await toExecution(c);
  const d = c.w.deps;
  const obs = await d.db.q.selectFrom('obligations').select(['id', 'obligor_party_id', 'beneficiary_party_id', 'title']).orderBy('id').execute();
  const toBuilder = obs.find((o) => o.beneficiary_party_id === c.builder && o.obligor_party_id === c.supplier)!;
  const builder = await c.w.portal(c.builder);
  const supplier = await c.w.portal(c.supplier);
  const outsider = await c.w.portal(await c.w.party(['builder'], 'بیرونی'));
  assert.equal((await caught(() => confirmReceipt(d, supplier, toBuilder.id)))!.name, 'NotFound', 'the giver cannot confirm its own delivery');
  assert.equal((await caught(() => confirmReceipt(d, outsider, toBuilder.id)))!.name, 'NotFound');
  assert.equal((await caught(() => confirmReceipt(d, c.inspector1, toBuilder.id)))!.name, 'Forbidden', 'staff who cannot act for a party cannot record it');
  await confirmReceipt(d, builder, toBuilder.id);
  assert.match((await caught(() => confirmReceipt(d, builder, toBuilder.id)))!.message, /قبلاً/);
  assert.equal((await caught(() => reportProgress(d, builder, toBuilder.id, 50)))!.name, 'NotFound', 'the receiver does not report the giver’s progress');
  assert.match((await caught(() => reportProgress(d, supplier, toBuilder.id, 150)))!.message, /۱۰۰/);
  await reportProgress(d, supplier, toBuilder.id, 60, 'نصب پمپ‌ها');
  await reportProgress(d, c.inspector1, toBuilder.id, 70);
  const h = await caseHealth(d, c.broker, caseId);
  assert.ok(h.score != null && h.score > 0 && h.score <= 100);
  assert.equal(h.received, 1);
  const r = await monthlyReport(d, supplier, caseId);
  assert.equal(r.month, '1405-09');
  assert.ok(r.obligations.every((o) => o.obligor === 'تأسیسات پارس' || o.beneficiary === 'تأسیسات پارس'), 'a party sees only its own obligations');
  assert.equal(r.obligations.find((o) => o.id === toBuilder.id)!.progress, 70);
  assert.ok(r.events.some((e) => e.text.includes('دریافت')));
  assert.equal((await caught(() => monthlyReport(d, outsider, caseId)))!.name, 'NotFound');
  assert.match((await caught(() => monthlyReport(d, c.broker, caseId, '1405-13')))!.message, /ماه/);
});

test('the monthly notice goes on the first days of a Persian month, once per case and month', async () => {
  const c = await cast();
  await toExecution(c);
  assert.equal(await monthlyReportNotices(c.w.deps), 0, '16 Azar is not the start of a month');
  c.w.clock.advanceDays(15); // 1 Dey 1405
  assert.equal(await monthlyReportNotices(c.w.deps), 1);
  assert.equal(await monthlyReportNotices(c.w.deps), 0);
  const n = await c.w.deps.db.q.selectFrom('notifications').select('link').where('link', 'like', '%/report?month=1405-09').execute();
  assert.ok(n.length >= 2, 'both parties are told');
});
