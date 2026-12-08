/**
 * 0.5 process review (decision 0036): one timeline per case, a flowchart per need card that says who it waits on,
 * the documents a case needs wherever they are kept, and the builder's portal view of its cards without supplier names.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { B, cast, mandate, next, requestOf } from './scenario.ts';
import { getCase, openCase } from '../src/domain/board/cases.ts';
import { createRfq, submitQuote, awardQuote } from '../src/domain/procurement/procurement.ts';
import { storeDocument } from '../src/domain/documents/documents.ts';
import { portalHome } from '../src/domain/portal/portal.ts';
import { createDealCase } from '../src/domain/deals/dealCases.ts';

test('a request has one timeline and each card its own flowchart, from the request to its contract', async () => {
  const c = await cast();
  const req = await openCase(c.w.deps, c.broker, { kind: 'barter', parties: [{ partyId: c.builder, side: 'builder' }], ...requestOf(c, 'آسانسور') });
  let k = await getCase(c.w.deps, c.w.admin, req);
  assert.deepEqual(k.timeline.map((s) => [s.key, s.state]), [['request', 'current'], ['mandate', 'todo'], ['supply', 'todo'], ['close', 'todo']]);
  const need = k.needs[0]!;
  assert.deepEqual([need.flow.step, need.flow.waitingOn, need.flow.next], ['rfq', 'کارشناس', 'فرستادن استعلام']);

  await mandate(c, req);
  await next(c, req);
  k = await getCase(c.w.deps, c.w.admin, req);
  assert.equal(k.timeline.find((s) => s.state === 'current')!.key, 'mandate', 'signed, but the builder is not assessed yet');
  assert.match(k.timeline[1]!.detail ?? '', /ارزیابی سازنده/);

  const rfq = await createRfq(c.w.deps, c.broker, req, { title: 'آسانسور', needId: need.id, items: [{ title: 'آسانسور', lineKind: 'goods', quantity: 1 }], supplierPartyIds: [c.supplier] });
  k = await getCase(c.w.deps, c.w.admin, req);
  assert.deepEqual([k.needs[0]!.flow.step, k.needs[0]!.flow.waitingOn], ['quotes', 'تأمین‌کننده‌ها'], 'no quote yet: waiting on the suppliers');
  const q = await submitQuote(c.w.deps, c.broker, rfq, { supplierPartyId: c.supplier, goodsRials: 40 * B, servicesRials: 0, deliveryDays: 30 });
  assert.equal((await getCase(c.w.deps, c.w.admin, req)).needs[0]!.flow.waitingOn, 'کارشناس', 'a quote came: the expert picks');

  const portal = await c.w.portal(c.builder);
  assert.equal((await portalHome(c.w.deps, portal)).needs[0]!.flow.step, 'quotes', 'the builder sees where its card is');

  await awardQuote(c.w.deps, c.broker, rfq, q);
  k = await getCase(c.w.deps, c.w.admin, req);
  assert.equal(k.needs[0]!.flow.step, 'winner');
  assert.match(k.needs[0]!.flow.next ?? '', /قرارداد با تأسیسات پارس/);
  const words = JSON.stringify((await portalHome(c.w.deps, portal)).needs);
  assert.ok(!words.includes('تأسیسات پارس'), 'the portal view of a card never names the supplier');

  const [contract] = await createDealCase(c.w.deps, c.broker, req, { needIds: [need.id] });
  k = await getCase(c.w.deps, c.w.admin, req);
  assert.deepEqual([k.needs[0]!.flow.step, k.needs[0]!.flow.waitingOn], ['contract', 'ارزیاب ریسک']);
  const kc = await getCase(c.w.deps, c.w.admin, contract!);
  assert.equal(kc.parent!.id, req);
  assert.deepEqual(kc.contractNeeds.map((n) => n.title), ['آسانسور']);
  assert.equal(kc.timeline[0]!.key, 'qualification', 'a contract\'s timeline starts after the request\'s intake');
  assert.equal(kc.timeline[0]!.state, 'current');
});

test('the documents a case needs are found on the case, its project or its builder; missing ones are listed', async () => {
  const c = await cast();
  const req = await openCase(c.w.deps, c.broker, { kind: 'barter', parties: [{ partyId: c.builder, side: 'builder' }], ...requestOf(c, 'نما') });
  const missing = () => getCase(c.w.deps, c.w.admin, req).then((k) => k.documents.filter((d) => !d.documentId).map((d) => d.kind));
  assert.deepEqual(await missing(), ['deed', 'permit', 'id_card']);
  const pdf = (name: string) => ({ name, data: Buffer.from('%PDF-1.4 x') });
  await storeDocument(c.w.deps, c.broker, { type: 'project', id: c.project }, { ...pdf('permit.pdf'), kind: 'permit' });
  await storeDocument(c.w.deps, c.broker, { type: 'party', id: c.builder }, { ...pdf('id.pdf'), kind: 'id_card' });
  await storeDocument(c.w.deps, c.broker, { type: 'case', id: req }, { ...pdf('deed.pdf'), kind: 'deed' });
  assert.deepEqual(await missing(), []);
  const purchase = await openCase(c.w.deps, c.broker, { kind: 'purchase', title: 'خرید سیمان', needs: [{ title: 'سیمان', mode: 'cash' }] });
  assert.deepEqual((await getCase(c.w.deps, c.w.admin, purchase)).timeline.map((s) => s.key), ['request', 'supply', 'close'], 'a purchase has no brokerage contract step');
});
