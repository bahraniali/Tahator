/**
 * 0.6.5 (owner 2026-12-14, decision 0043): a request is the one entry for everything incoming and a need is one item of it.
 * Several items in one request; a portal request waits for review with its items; dropping it drops them; a staff request starts open;
 * a need made on its own gets its own request; a supplier's offer joins its scope when accepted; «خرید نقدی» is a cash need.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { cast } from './scenario.ts';
import { createRequest, dropRequest, listRequests } from '../src/domain/requests/requests.ts';
import { createNeed, listNeeds, takeRequest } from '../src/domain/work/needs.ts';

const ITEMS = [
  { categoryId: 11, spec: 'سایز ۱۶', qty: '40', unit: 'تن' },
  { categoryId: 2, qty: '1200', unit: 'کیسه' },
  { categoryId: 55, spec: '۸ نفره', qty: '2', unit: 'دستگاه' },
];

test('a portal request holds several items that wait for review, then open together', async () => {
  const c = await cast();
  const d = c.w.deps;
  const id = await createRequest(d, await c.w.portal(c.builder), { modes: ['barter'], items: ITEMS, urgency: 'soon' });
  const [r] = (await listRequests(d, c.broker, 'new')).filter((x) => x.id === id);
  assert.ok(r, 'it waits as «تازه»');
  assert.equal(r.items.length, 3);
  assert.deepEqual(r.items.map((i) => i.status), ['new', 'new', 'new']);
  assert.equal(r.items[0]!.title, 'میلگرد سایز ۱۶');
  assert.equal(r.projectId, c.project, 'a builder with one project files for it');
  assert.match(r.title, /و ۲ قلم دیگر/);
  assert.ok(!(await listNeeds(d, c.broker)).some((n) => n.requestId === id), 'waiting items are not open needs yet');
  const { needId } = await takeRequest(d, c.broker, id);
  assert.equal(needId, r.items[0]!.id);
  const open = (await listNeeds(d, c.broker)).filter((n) => n.requestId === id);
  assert.equal(open.length, 3);
  assert.ok(open.every((n) => n.mode === 'barter' && n.projectId === c.project && n.step === 'ask'));
});

test('dropping a waiting request drops its items; a reviewed one is not dropped again', async () => {
  const c = await cast();
  const d = c.w.deps;
  const id = await createRequest(d, await c.w.portal(c.builder), { items: ITEMS.slice(0, 2) });
  assert.match((await caught(() => dropRequest(d, c.broker, id, ' ')))!.message, /چرا/);
  await dropRequest(d, c.broker, id, 'سازنده منصرف شد');
  const [r] = (await listRequests(d, c.broker, 'closed')).filter((x) => x.id === id);
  assert.equal(r!.closedNote, 'سازنده منصرف شد');
  assert.ok(r!.items.every((i) => i.status === 'dropped'));
  assert.match((await caught(() => takeRequest(d, c.broker, id)))!.message, /قبلاً/);
});

test('a staff request starts open; a lone need gets its own request; a cash purchase is a cash need; a bad item is named', async () => {
  const c = await cast();
  const d = c.w.deps;
  const id = await createRequest(d, c.broker, { partyId: c.builder, items: ITEMS.slice(0, 1), modes: ['cash', 'barter'] });
  assert.ok((await listRequests(d, c.broker, 'in_case')).some((x) => x.id === id && x.items[0]!.status === 'open' && x.items[0]!.mode === 'both'));
  const lone = await createNeed(d, c.broker, { builderPartyId: c.builder, categoryId: 40, qty: '1', unit: 'دستگاه' });
  const n = (await listNeeds(d, c.broker)).find((x) => x.id === lone)!;
  assert.ok(n.requestId, 'every need has its request');
  const cash = await createRequest(d, await c.w.portal(c.builder), { direction: 'purchase', title: 'کابل برق', categoryId: 47 });
  const [p] = (await listRequests(d, c.broker, 'new')).filter((x) => x.id === cash);
  assert.equal(p!.direction, 'need');
  assert.equal(p!.mode, 'cash');
  const bad = await caught(() => createRequest(d, c.broker, { partyId: c.builder, items: [ITEMS[0]!, { categoryId: 2, qty: 'زیاد', unit: 'کیسه' }] }));
  assert.match(bad!.message, /قلم ۲/);
  assert.match((await caught(() => createRequest(d, c.broker, { partyId: c.builder, items: [] })))!.message, /دست‌کم یک قلم/);
});

test('a supplier offering goods joins its activity scope when its request is accepted', async () => {
  const c = await cast();
  const d = c.w.deps;
  const id = await createRequest(d, await c.w.portal(c.supplier), { direction: 'offer', categoryId: 11, title: 'میلگرد ذوب‌آهن برای تهاتر' });
  assert.deepEqual(await takeRequest(d, c.broker, id), { needId: null });
  const [r] = (await listRequests(d, c.broker, 'closed')).filter((x) => x.id === id);
  assert.match(r!.closedNote ?? '', /حوزهٔ کار/);
  const scope = await d.db.q.selectFrom('party_categories').select('category_id').where('party_id', '=', c.supplier).execute();
  assert.ok(scope.some((s) => s.category_id === 11));
});
