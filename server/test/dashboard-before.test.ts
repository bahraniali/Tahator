/**
 * 0.6.6 (owner 2026-12-14, decision 0045): the dashboard shows the work before an agreement. A portal request waits and is counted with
 * its age; once taken, its items are counted by where they stand; an item that has not moved for a week is listed with whose it is.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { cast } from './scenario.ts';
import { createRequest } from '../src/domain/requests/requests.ts';
import { takeRequest } from '../src/domain/work/needs.ts';
import { summary } from '../src/domain/reports/reports.ts';

test('requests waiting, needs by step and a need stuck for a week', async () => {
  const c = await cast();
  const d = c.w.deps;
  const before0 = (await summary(d, c.w.admin)).before;
  const id = await createRequest(d, await c.w.portal(c.builder), { modes: ['barter'], items: [{ categoryId: 11, qty: '40', unit: 'تن' }, { categoryId: 2, qty: '100', unit: 'کیسه' }] });
  c.w.clock.advanceDays(3);
  const b1 = (await summary(d, c.w.admin)).before;
  assert.equal(b1.newRequests.n, before0.newRequests.n + 1);
  assert.equal(b1.newRequests.oldestDays, 3);
  await takeRequest(d, c.broker, id);
  const b2 = (await summary(d, c.w.admin)).before;
  assert.equal(b2.newRequests.n, before0.newRequests.n);
  assert.equal(b2.funnel.pricing, before0.funnel.pricing + 2, 'both items wait for prices');
  assert.equal(b2.stuck.length, 0);
  c.w.clock.advanceDays(8);
  const b3 = (await summary(d, c.w.admin)).before;
  assert.ok(b3.stuck.length >= 2);
  assert.ok(b3.stuck.every((x) => x.days >= 7 && x.stepLabel));
});
